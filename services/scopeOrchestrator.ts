/**
 * Auto Scope Orchestrator - Manages the 3-tier cascade for Auto search scope
 * 
 * Cascade Priority:
 * 1. Local Workspace (Notion/Google Drive per Auto Scope Preferences)
 *    - Inline clickable citations (open Notion block with highlights + auto-scroll)
 *    - Unlimited images (AI decides quantity per topic)
 * 2. Agent Reach (if Local yields no answer)
 *    - Inline clickable citations (open website/source)
 *    - Unlimited images (AI decides quantity per topic)
 * 3. AI Internal Knowledge (fallback)
 */

import type { ChatMessage, Evidence, MediaToRender } from '../types';
import { dataService } from './dataService';
import { agentReachProvider } from './webSearchService';
import { notionService } from './notionService';
import { googleDriveService } from './googleDriveService';
import { CitationCacheService, type CachedCitation, type CachedImage } from './citationCacheService';

export type SearchScope = 'auto' | 'local' | 'online';

export interface ScopeResult {
  success: boolean;
  evidence: Evidence[];
  mediaToRender: MediaToRender[];
  sourcesUsed: string[];
  hasAnswer: boolean;
  fallbackReason?: string;
}

export class ScopeOrchestrator {
  private static instance: ScopeOrchestrator;

  private constructor() {}

  static getInstance(): ScopeOrchestrator {
    if (!ScopeOrchestrator.instance) {
      ScopeOrchestrator.instance = new ScopeOrchestrator();
    }
    return ScopeOrchestrator.instance;
  }

  /**
   * Execute the Auto Scope cascade
   */
  async executeAutoCascade(
    query: string,
    userMessage: ChatMessage,
    abortSignal?: AbortSignal
  ): Promise<ScopeResult> {
    const integrations = dataService.getIntegrations();
    const autoScopePref = integrations.autoScopePreference || 'both';
    const prefersNotion = autoScopePref === 'both' || autoScopePref === 'notion';
    const prefersDrive = autoScopePref === 'both' || autoScopePref === 'drive';

    // Tier 1: Local Workspace (Notion/Google Drive)
    const localResult = await this.executeLocalScope(
      query,
      userMessage,
      prefersNotion,
      prefersDrive,
      abortSignal
    );

    if (localResult.hasAnswer && localResult.evidence.length > 0) {
      return localResult;
    }

    // Tier 2: Agent Reach (if Local yields no answer)
    const agentReachResult = await this.executeAgentReachScope(
      query,
      userMessage,
      abortSignal
    );

    if (agentReachResult.hasAnswer && agentReachResult.evidence.length > 0) {
      return agentReachResult;
    }

    // Tier 3: AI Internal Knowledge (fallback)
    return {
      success: true,
      evidence: [],
      mediaToRender: [],
      sourcesUsed: ['ai_internal_knowledge'],
      hasAnswer: false,
      fallbackReason: 'No relevant information found in Local workspace or Agent Reach'
    };
  }

  /**
   * Execute Local Workspace scope (Notion and/or Google Drive)
   */
  private async executeLocalScope(
    query: string,
    userMessage: ChatMessage,
    prefersNotion: boolean,
    prefersDrive: boolean,
    abortSignal?: AbortSignal
  ): Promise<ScopeResult> {
    const evidence: Evidence[] = [];
    const mediaToRender: MediaToRender[] = [];
    const sourcesUsed: string[] = [];
    const chatId = userMessage.id || 'default';

    try {
      const notionApiKey = dataService.getNotionApiKey();
      const driveIntegration = dataService.getGoogleDriveIntegration();

      // Search Notion
      if (prefersNotion && notionApiKey) {
        const notionResults = await this.fetchWithRetry(
          () => notionService.searchNotionPages(query, notionApiKey, 10),
          'Notion search',
          2,
          500
        );
        
        if (notionResults.length > 0) {
          sourcesUsed.push('notion');

          // Fetch full pages and extract relevant blocks with images
          for (const page of notionResults.slice(0, 3)) {
            try {
              const pageContent = await this.fetchWithRetry(
                () => notionService.getNotionObject(page.id, notionApiKey, 2),
                `Notion page ${page.id}`,
                2,
                500
              );
              
              if (pageContent && pageContent.content) {
                // Extract image blocks
                const images = this.extractNotionImages(pageContent.content);

                // Cache citations and images
                const cachedCitations: CachedCitation[] = [];
                const cachedImages: CachedImage[] = [];

                for (const block of pageContent.content) {
                  if (block.type === 'paragraph' || block.type === 'heading_1' || block.type === 'heading_2' || block.type === 'heading_3' || block.type === 'bulleted_list_item' || block.type === 'numbered_list_item' || block.type === 'to_do' || block.type === 'toggle' || block.type === 'quote') {
                    const snippet = notionService.notionBlocksToText([block]);
                    if (snippet && snippet.trim().length > 0) {
                      const cachedCitation: CachedCitation = {
                        evidence_id: `notion_${page.id}_${block.id}`,
                        source_type: 'notion_block',
                        source_ref: block.id,
                        page_id: page.id,
                        source_deeplink: page.url || '',
                        snippet: snippet,
                        confidence: 0.9,
                        pageTitle: page.title,
                        clickableUrl: page.url || '',
                        formattedCitation: `[${evidence.length + 1}] ${page.title} (Notion)`,
                        citationType: 'workspace',
                        metadata: {
                          blockId: block.id,
                          score: 0.9,
                          sourceType: 'notion',
                          pageId: page.id
                        },
                        cachedAt: Date.now(),
                        compressed: false
                      };
                      cachedCitations.push(cachedCitation);
                      evidence.push({
                        evidence_id: cachedCitation.evidence_id,
                        source_type: cachedCitation.source_type as Evidence['source_type'],
                        source_ref: cachedCitation.source_ref,
                        page_id: cachedCitation.page_id,
                        source_deeplink: cachedCitation.source_deeplink,
                        snippet: cachedCitation.snippet,
                        confidence: cachedCitation.confidence,
                        pageTitle: cachedCitation.pageTitle,
                        clickableUrl: cachedCitation.clickableUrl,
                        formattedCitation: cachedCitation.formattedCitation,
                        citationType: cachedCitation.citationType as Evidence['citationType'],
                        metadata: cachedCitation.metadata
                      });
                    }
                  }
                }

                // Cache images
                for (const img of images) {
                  const cachedImage: CachedImage = {
                    cid: `notion_${page.id}_${img.blockId}`,
                    type: 'image',
                    caption: img.caption || '',
                    previewUrl: img.url,
                    source: {
                      pageTitle: page.title,
                      blockId: img.blockId,
                      notionUrl: page.url
                    },
                    cachedAt: Date.now(),
                    compressed: false
                  };
                  cachedImages.push(cachedImage);
                  mediaToRender.push({
                    cid: cachedImage.cid,
                    type: cachedImage.type,
                    caption: cachedImage.caption,
                    previewUrl: cachedImage.previewUrl,
                    source: {
                      pageTitle: cachedImage.source.pageTitle,
                      blockId: cachedImage.source.blockId || cachedImage.cid,
                      notionUrl: cachedImage.source.notionUrl
                    }
                  });
                }

                // Cache to service
                CitationCacheService.cacheCitations(chatId, cachedCitations);
                CitationCacheService.cacheImages(chatId, cachedImages);
              }
            } catch (e) {
              console.warn(`Failed to fetch page content for ${page.id}:`, e);
            }
          }
        }
      }

      // Search Google Drive
      if (prefersDrive && driveIntegration?.accessToken && driveIntegration.selectedFiles.length > 0) {
        sourcesUsed.push('google_drive');

        for (const file of driveIntegration.selectedFiles.slice(0, 3)) {
          try {
            const fileContent = await this.fetchWithRetry(
              () => googleDriveService.getFileContent(file.id, file.mimeType, driveIntegration.accessToken!),
              `Google Drive file ${file.id}`,
              2,
              500
            );
            
            if (fileContent) {
              // Extract images from Drive files
              const images = this.extractDriveImages(fileContent, file);
              for (const img of images) {
                mediaToRender.push({
                  cid: `drive_${file.id}_${img.id}`,
                  type: 'image',
                  caption: img.caption || '',
                  previewUrl: img.url,
                  source: {
                    pageTitle: file.name,
                    blockId: img.id,
                    notionUrl: `https://drive.google.com/file/d/${file.id}/view`
                  }
                });
              }

              // Add evidence for text content
              if (fileContent.length > 100) {
                evidence.push({
                  evidence_id: crypto.randomUUID(),
                  source_type: 'drive_file',
                  source_ref: `block_${Date.now()}`,
                  page_id: file.id,
                  source_deeplink: `https://drive.google.com/file/d/${file.id}/view`,
                  snippet: fileContent.substring(0, 500),
                  confidence: 0.85,
                  pageTitle: file.name,
                  clickableUrl: `https://drive.google.com/file/d/${file.id}/view`,
                  formattedCitation: `[${evidence.length + 1}] ${file.name} (Google Drive)`,
                  citationType: 'workspace',
                  metadata: {
                    sourceType: 'google_drive',
                    fileId: file.id,
                    mimeType: file.mimeType
                  }
                });
              }
            }
          } catch (e) {
            console.warn(`Failed to fetch Drive file ${file.id}:`, e);
          }
        }
      }

      return {
        success: true,
        evidence,
        mediaToRender,
        sourcesUsed,
        hasAnswer: evidence.length > 0
      };
    } catch (error) {
      console.error('[ScopeOrchestrator] Local scope error:', error);
      return {
        success: false,
        evidence: [],
        mediaToRender: [],
        sourcesUsed: [],
        hasAnswer: false,
        fallbackReason: `Local scope failed: ${error instanceof Error ? error.message : String(error)}`
      };
    }
  }

  /**
   * Execute Agent Reach scope (online search)
   */
  private async executeAgentReachScope(
    query: string,
    userMessage: ChatMessage,
    abortSignal?: AbortSignal
  ): Promise<ScopeResult> {
    const evidence: Evidence[] = [];
    const mediaToRender: MediaToRender[] = [];
    const sourcesUsed: string[] = [];
    const chatId = userMessage.id || 'default';

    try {
      const searchRes = await this.fetchWithRetry(
        () => agentReachProvider.search(query, { limit: 5 }),
        'Agent Reach search',
        2,
        500
      );
      
      if (searchRes && searchRes.results && searchRes.results.length > 0) {
        sourcesUsed.push('agent_reach');

        // Cache citations
        const cachedCitations: CachedCitation[] = [];

        for (const res of searchRes.results) {
          const evidenceIndex = evidence.length + 1;
          const cachedCitation: CachedCitation = {
            evidence_id: `web_${res.id}`,
            source_type: 'external_webpage',
            source_ref: res.id,
            page_id: res.id,
            source_deeplink: res.url,
            snippet: res.snippet,
            confidence: 0.9,
            pageTitle: res.title,
            clickableUrl: res.url,
            formattedCitation: `[${evidenceIndex}] ${res.title} (Web)`,
            citationType: 'web',
            metadata: {
              score: 0.9,
              sourceType: 'web',
              url: res.url
            },
            cachedAt: Date.now(),
            compressed: false
          };
          cachedCitations.push(cachedCitation);
          evidence.push({
            evidence_id: cachedCitation.evidence_id,
            source_type: cachedCitation.source_type as Evidence['source_type'],
            source_ref: cachedCitation.source_ref,
            page_id: cachedCitation.page_id,
            source_deeplink: cachedCitation.source_deeplink,
            snippet: cachedCitation.snippet,
            confidence: cachedCitation.confidence,
            pageTitle: cachedCitation.pageTitle,
            clickableUrl: cachedCitation.clickableUrl,
            formattedCitation: cachedCitation.formattedCitation,
            citationType: cachedCitation.citationType as Evidence['citationType'],
            metadata: cachedCitation.metadata
          });
        }

        // Cache to service
        CitationCacheService.cacheCitations(chatId, cachedCitations);

        // Fetch images for top results
        try {
          const imageResults = await this.fetchWithRetry(
            () => agentReachProvider.searchImages(query, 5),
            'Agent Reach images',
            2,
            500
          );
          
          if (imageResults && imageResults.length > 0) {
            const cachedImages: CachedImage[] = [];
            
            for (const img of imageResults) {
              const cachedImage: CachedImage = {
                cid: `web_image_${img.id}`,
                type: 'image',
                caption: img.title || '',
                previewUrl: img.imageUrl,
                source: {
                  pageTitle: img.title || 'Web Image',
                  blockId: img.id,
                  notionUrl: img.sourceUrl
                },
                cachedAt: Date.now(),
                compressed: false
              };
              cachedImages.push(cachedImage);
              mediaToRender.push({
                cid: cachedImage.cid,
                type: cachedImage.type,
                caption: cachedImage.caption,
                previewUrl: cachedImage.previewUrl,
                source: {
                  pageTitle: cachedImage.source.pageTitle,
                  blockId: cachedImage.source.blockId || cachedImage.cid,
                  notionUrl: cachedImage.source.notionUrl
                }
              });
            }
            
            CitationCacheService.cacheImages(chatId, cachedImages);
          }
        } catch (e) {
          console.warn('Failed to fetch Agent Reach images:', e);
        }
      }

      return {
        success: true,
        evidence,
        mediaToRender,
        sourcesUsed,
        hasAnswer: evidence.length > 0
      };
    } catch (error) {
      console.error('[ScopeOrchestrator] Agent Reach scope error:', error);
      return {
        success: false,
        evidence: [],
        mediaToRender: [],
        sourcesUsed: [],
        hasAnswer: false,
        fallbackReason: `Agent Reach failed: ${error instanceof Error ? error.message : String(error)}`
      };
    }
  }

  /**
   * Extract image blocks from Notion content
   */
  private extractNotionImages(content: any[]): { url: string; blockId: string; caption: string }[] {
    const images: { url: string; blockId: string; caption: string }[] = [];

    for (const block of content) {
      if (block.type === 'image') {
        const image = block.image;
        const url = image?.external?.url || image?.file?.url;

        if (url) {
          images.push({
            url,
            blockId: block.id,
            caption: (block as any).caption?.map((c: any) => c.plain_text).join(' ') || image?.caption?.map((c: any) => c.plain_text).join(' ') || ''
          });
        }
      }
    }

    return images;
  }

  /**
   * Extract images from Google Drive content
   */
  private extractDriveImages(content: any, file: any): { id: string; url: string; caption: string }[] {
    const images: { id: string; url: string; caption: string }[] = [];

    // Extract images from HTML content
    const htmlContent = typeof content === 'string' ? content : JSON.stringify(content);
    const imgRegex = /<img[^>]+src=["']([^"']+)["'][^>]*>/g;
    let match;

    while ((match = imgRegex.exec(htmlContent)) !== null) {
      const url = match[1];
      if (url && (url.endsWith('.jpg') || url.endsWith('.jpeg') || url.endsWith('.png') || url.endsWith('.gif') || url.endsWith('.webp'))) {
        images.push({
          id: `img_${images.length}`,
          url,
          caption: `Image from ${file.name}`
        });
      }
    }

    return images;
  }

  /**
   * Extract text blocks from content
   */
  private extractTextBlocks(content: any[]): any[] {
    const textBlocks: any[] = [];

    for (const block of content) {
      if (block.type === 'paragraph' || block.type === 'heading' || block.type === 'list_item' || block.type === 'todo' || block.type === 'toggle' || block.type === 'quote') {
        textBlocks.push({
          id: block.id,
          text: block.text?.map((t: any) => t.plain_text).join(' ') || ''
        });
      }
    }

    return textBlocks;
  }

  private async fetchWithRetry<T>(
    fn: () => Promise<T>,
    context: string,
    maxRetries: number = 3,
    baseDelay: number = 1000
  ): Promise<T> {
    let lastError: Error | null = null;
    
    for (let attempt = 0; attempt < maxRetries; attempt++) {
      try {
        return await fn();
      } catch (error) {
        lastError = error as Error;
        const isRateLimit = error instanceof Error && 
          (error.message.includes('rate limit') || error.message.includes('429'));
        
        if (attempt < maxRetries - 1) {
          // Exponential backoff with jitter
          const delay = baseDelay * Math.pow(2, attempt) + Math.random() * 500;
          console.log(`[ScopeOrchestrator] ${context} failed (attempt ${attempt + 1}/${maxRetries}), retrying in ${Math.round(delay)}ms...`);
          await new Promise(resolve => setTimeout(resolve, delay));
        } else if (isRateLimit) {
          console.warn(`[ScopeOrchestrator] ${context} rate limit exceeded after ${maxRetries} retries. Skipping this source.`);
          throw new Error(`Rate limit exceeded for ${context}. Please try again later.`);
        } else {
          throw error;
        }
      }
    }
    
    throw lastError || new Error(`Failed to ${context} after ${maxRetries} retries`);
  }
}
