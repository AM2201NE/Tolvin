import { syncNotionPageEmbeddingsFromData, syncLocalPageEmbeddingsFromData, extractNotionChunks } from './autoEmbeddings';
// ... (imports remain same)
/// <reference types="vite/client" />
import { GoogleGenAI, Type, Content, Part, GenerateContentResponse, Modality, ThinkingLevel } from "@google/genai";
import { extractKeywords, generateLocalTags } from '../lib/utils';
import { jsonrepair } from 'jsonrepair';
import { quotaAwareModelManager } from '../lib/quotaAwareModelManager';
import EmbeddingWorker from './embeddingWorker?worker';
import { trajectoryRecorder } from '../lib/trajectoryRecorder';

let worker: Worker | null = null;
let workerReady = false;
const pendingRequests = new Map<string, { resolve: Function, reject: Function }>();

function getWorker() {
    if (!worker) {
        worker = new EmbeddingWorker();
        worker!.onmessage = (event) => {
            const { id, type, payload } = event.data;
            if (type === 'ready') {
                workerReady = true;
            } else if (type === 'result') {
                const req = pendingRequests.get(id);
                if (req) {
                    req.resolve(payload);
                    pendingRequests.delete(id);
                }
            } else if (type === 'error') {
                const req = pendingRequests.get(id);
                if (req) {
                    req.reject(new Error(payload));
                    pendingRequests.delete(id);
                }
            } else if (type === 'progress') {
                // Ignore progress here, handled in init if needed
            }
        };
    }
    return worker;
}

let isWorkerInitialized = false;
let initWorkerPromise: Promise<void> | null = null;

export function initEmbeddingWorker(onProgress?: (progress: any) => void): Promise<void> {
    if (isWorkerInitialized) return Promise.resolve();
    if (initWorkerPromise) return initWorkerPromise;

    initWorkerPromise = new Promise((resolve, reject) => {
        const w = getWorker();
        const id = 'init-' + uuidv4();
        
        const initHandler = (event: MessageEvent) => {
            const { id: msgId, type, payload } = event.data;
            if (msgId === id) {
                if (type === 'ready') {
                    w.removeEventListener('message', initHandler);
                    isWorkerInitialized = true;
                    resolve();
                } else if (type === 'error') {
                    w.removeEventListener('message', initHandler);
                    initWorkerPromise = null;
                    reject(new Error(payload));
                } else if (type === 'progress' && onProgress) {
                    onProgress(payload);
                }
            }
        };
        
        w.addEventListener('message', initHandler);
        w!.postMessage({ id, type: 'init' });
    });
    return initWorkerPromise;
}
import type { ChatMessage, Page, Block, Citation, NotionBlock, FormattedNotionResult, RagContextPart, ChatAttachment, TableData, AgentUpdate, ImageBlock, RichText, CalloutBlock, ChildPageBlock, ChildDatabaseBlock, BookmarkBlock, LinkPreviewBlock, TableRowBlock, NotionPageInfo, MediaToRender, Evidence, GeneratedFile, ImageAnalysis, OCRChunk, User, TaggableItem, AnkiCard, AiPersonality } from '../types';
import { dataService } from './dataService';
import { notionService, fetchWithRetry } from './notionService';
import { embeddingStore } from './embeddingStore';
import { googleDriveService, DriveFile } from './googleDriveService';
import { agentReachProvider, shouldUseOnlineResearch, shouldUseOsint } from './webSearchService';
import { ScopeOrchestrator, type ScopeResult } from './scopeOrchestrator';
import { BlockType } from "../types";
import { v4 as uuidv4 } from 'uuid';
import { ankiService } from './ankiService';

export type SearchScope = 'auto' | 'local' | 'online';

// Robustly get the API key. Vite will replace process.env.GEMINI_API_KEY with the string value.
const ENV_API_KEY = import.meta.env.VITE_GEMINI_API_KEY || process.env.GEMINI_API_KEY || process.env.API_KEY;

let aiClientInstance: GoogleGenAI | null = null;
let lastInitializedKey: string | null = null;


function getAiClient(): GoogleGenAI | null {
    let customKey = null;
    try {
        customKey = localStorage.getItem('AURENEX_CUSTOM_API_KEY');
    } catch (e) {}

    const isCustom = customKey && customKey.trim() !== '';
    const keyToUse = isCustom ? customKey!.trim() : 'proxy-key';

    if (!aiClientInstance || lastInitializedKey !== keyToUse) {
        if (isCustom) {
            aiClientInstance = new GoogleGenAI({ apiKey: keyToUse });
        } else {
            // Use proxy if no custom key
            aiClientInstance = new GoogleGenAI({ 
                apiKey: keyToUse, 
                httpOptions: { baseUrl: window.location.origin + '/api/gemini' } 
            });
        }
        lastInitializedKey = keyToUse;
        console.log("Gemini Service: Initialized with", isCustom ? "Custom API Key" : "Backend Proxy");
    }

    return aiClientInstance;
}

// Removed proxy, using getAiClient() locally where needed

// --- SEMANTIC SEARCH CACHE ---
const pageEmbeddingCache = new Map<string, { text: string, embedding: number[] }>();
const blockEmbeddingCache = new Map<string, number[]>();

const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

export async function getEmbeddingsBatch(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    
    const results: number[][] = new Array(texts.length).fill([]);
    const textsToEmbed: { text: string, index: number }[] = [];
    
    // Check cache first
    for (let i = 0; i < texts.length; i++) {
        const text = texts[i];
        const cachedEmbedding = blockEmbeddingCache.get(text);
        if (cachedEmbedding) {
            results[i] = cachedEmbedding;
        } else {
            textsToEmbed.push({ text, index: i });
        }
    }
    
    if (textsToEmbed.length === 0) {
        return results;
    }
    
    try {
        if (!getAiClient()) {
            console.warn("No Gemini API key, falling back to local worker for embeddings.");
            return await getLocalEmbeddingsBatch(textsToEmbed, results);
        }

        const BATCH_SIZE = 100; // Gemini API supports up to 100 contents per request
        for (let i = 0; i < textsToEmbed.length; i += BATCH_SIZE) {
            const batch = textsToEmbed.slice(i, i + BATCH_SIZE);
            const batchTexts = batch.map(item => item.text);
            
            try {
                // Add a timeout to the Gemini API call
                const embedPromise = getAiClient()!.models.embedContent({
                    model: 'gemini-embedding-001',
                    contents: batchTexts,
                });
                
                const timeoutPromise = new Promise((_, reject) => 
                    setTimeout(() => reject(new Error("Gemini API timeout")), 15000)
                );
                
                const response = await Promise.race([embedPromise, timeoutPromise]) as any;
                
                const embeddings = response.embeddings;
                if (embeddings) {
                    for (let j = 0; j < embeddings.length; j++) {
                        const originalIndex = batch[j].index;
                        const embedding = embeddings[j].values || [];
                        results[originalIndex] = embedding;
                        if (embedding.length > 0) {
                            blockEmbeddingCache.set(batch[j].text, embedding);
                        }
                    }
                }
            } catch (apiError: any) {
                // Only log if it's not a known network/CORS error that we expect might happen
                const errorStr = JSON.stringify(apiError);
                if (!errorStr.includes('Rpc failed due to xhr error') && !errorStr.includes('http status code: 0')) {
                    console.warn("Gemini Embedding API error, falling back to local worker:", apiError);
                }
                // Embed the REMAINING batches (not just this one) via the local
                // worker, then keep processing any later batches through the API
                // so a single transient API error never loses the rest of the batch.
                const remaining = textsToEmbed.slice(i);
                await getLocalEmbeddingsBatch(remaining, results);
                continue;
            }
        }
        return results;
    } catch (e) {
        console.error("Embedding batch error:", e);
        return results;
    }
}

async function getLocalEmbeddingsBatch(textsToEmbed: { text: string, index: number }[], results: number[][]): Promise<number[][]> {
    await initEmbeddingWorker();
    const w = getWorker();
    const chunkSize = 10;
    
    for (let i = 0; i < textsToEmbed.length; i += chunkSize) {
        const chunk = textsToEmbed.slice(i, i + chunkSize);
        const chunkTexts = chunk.map(c => c.text);
        
        const chunkEmbeddings = await new Promise<number[][]>((resolve, reject) => {
            const id = uuidv4();
            
            const timeout = setTimeout(() => {
                pendingRequests.delete(id);
                console.warn(`Embedding worker timed out for chunk ${i}`);
                resolve(Array(chunk.length).fill([]));
            }, 30000);

            pendingRequests.set(id, { 
                resolve: (res: any) => { clearTimeout(timeout); resolve(res); }, 
                reject: (err: any) => { clearTimeout(timeout); reject(err); } 
            });
            w!.postMessage({ id, type: 'embed', payload: { texts: chunkTexts } });
        });
        
        for (let j = 0; j < chunk.length; j++) {
            const originalIndex = chunk[j].index;
            const embedding = chunkEmbeddings[j] || [];
            results[originalIndex] = embedding;
            if (embedding.length > 0) {
                blockEmbeddingCache.set(chunk[j].text, embedding);
            }
        }
        
        await delay(10);
    }
    return results;
}

async function getEmbedding(text: string): Promise<number[]> {
    try {
        // Prevent Gemini API or local transformer from crashing on massive text chunk.
        const safeText = text.length > 8000 ? text.substring(0, 8000) : text;
        const embeddings = await getEmbeddingsBatch([safeText]);
        return embeddings[0] || [];
    } catch (e: any) {
        console.error("Embedding error:", e?.message || e);
        return [];
    }
}

function cosineSimilarity(a: number[], b: number[]) {
    if (!a || !b || a.length === 0 || b.length === 0) return 0;
    // Embedding-space guard: the local fallback worker (Xenova/all-MiniLM-L6-v2,
    // 384-dim) and Gemini (gemini-embedding-001, 3072-dim) produce INCOMPATIBLE
    // vector spaces. Comparing across dimensions reads undefined indices and
    // yields NaN (which poisons sorting/filtering) or meaningless scores that
    // let unrelated pages pass relevance thresholds. Never compare across
    // different dimensions — treat as zero similarity instead.
    if (a.length !== b.length) return 0;
    let dotProduct = 0;
    let normA = 0;
    let normB = 0;
    for (let i = 0; i < a.length; i++) {
        dotProduct += a[i] * b[i];
        normA += a[i] * a[i];
        normB += b[i] * b[i];
    }
    if (normA === 0 || normB === 0) return 0;
    return dotProduct / (Math.sqrt(normA) * Math.sqrt(normB));
}

const STOP_WORDS = new Set(['the', 'and', 'is', 'in', 'to', 'of', 'it', 'that', 'for', 'on', 'with', 'as', 'this', 'was', 'at', 'by', 'an', 'be', 'from', 'or', 'are', 'your', 'you', 'can', 'what', 'how', 'why', 'when', 'where', 'who', 'will', 'would', 'should', 'could', 'about', 'which', 'their', 'there', 'then', 'than', 'tell', 'me', 'please', 'explain', 'detail', 'detailed', 'give', 'some', 'information', 'regarding', 'based', 'provided', 'context']);

function extractSearchKeywords(query: string): string {
    const words = query.toLowerCase().split(/[^\p{L}\p{N}]+/gu).filter(w => w.length > 2 && !STOP_WORDS.has(w));
    return words.slice(0, 5).join(' ');
}

function calculateKeywordScore(query: string, text: string): number {
    const safeQuery = query.length > 5000 ? query.substring(0, 5000) : query;
    const allWords = safeQuery.toLowerCase().split(/[^\p{L}\p{N}]+/gu).filter(w => w.length > 2 && !STOP_WORDS.has(w));
    const queryWords = Array.from(new Set(allWords)).slice(0, 30);
    
    if (queryWords.length === 0) return 0;
    
    const textLower = text.toLowerCase();
    let score = 0;
    let uniqueMatches = 0;
    
    for (const word of queryWords) {
        const regex = new RegExp(`(^|[^\\p{L}\\p{N}])${word}([^\\p{L}\\p{N}]|$)`, 'gu');
        const matches = textLower.match(regex);
        const tf = matches ? matches.length : 0;
        
        if (tf > 0) {
            uniqueMatches++;
            score += (tf / (tf + 2)); 
        }
    }
    
    return score * (uniqueMatches * uniqueMatches);
}

interface TextMetadata {
    h1: string;
    h2: string;
    year: string;
    sourceTitle: string;
}

interface TextBlock {
    text: string;
    meta: TextMetadata;
}

function buildHierarchyMap(text: string): TextBlock[] {
    const blocks: TextBlock[] = [];
    let currentH1 = "General";
    let currentH2 = "General";
    let currentYear = "";
    let currentSourceTitle = "";
    
    const lines = (text || "").split('\n');
    let currentBlockLines: string[] = [];
    
    const flushBlock = () => {
        if (currentBlockLines.length > 0) {
            const blockText = currentBlockLines.join('\n').trim();
            if (blockText.length > 5) {
                blocks.push({
                    text: blockText,
                    meta: { h1: currentH1, h2: currentH2, year: currentYear, sourceTitle: currentSourceTitle }
                });
            }
            currentBlockLines = [];
        }
    };

    for (let line of lines) {
        let trimmedLine = (line || "").trim();
        
        if (trimmedLine.startsWith('[src_') || trimmedLine.startsWith('#')) {
            flushBlock();
            if (trimmedLine.startsWith('[src_')) {
                const match = trimmedLine.match(/\[src_\d+\]\s*Title:\s*(.*)/i);
                if (match) {
                    currentSourceTitle = (match[1] || "").replace(/\(Notion\)|\(Google Drive\)/i, '').trim();
                }
            } else if (trimmedLine.startsWith('### ')) {
                currentYear = trimmedLine.replace('###', '').replace(/\*\*/g, '').trim();
            } else if (trimmedLine.startsWith('## ')) {
                currentH2 = trimmedLine.replace('##', '').replace(/\*\*/g, '').trim();
                currentYear = "";
            } else if (trimmedLine.startsWith('# ')) {
                currentH1 = trimmedLine.replace('#', '').replace(/\*\*/g, '').trim();
                currentH2 = "General";
                currentYear = "";
            }
            continue;
        }

        // New question starts a new block
        if (/^(?:\*\*|__)*\d+[\.\)](?:\*\*|__)*\s/.test(trimmedLine) || /^(?:\*\*|__)*Q\d+/.test(trimmedLine) || /^Question\s*\d+/i.test(trimmedLine)) {
            flushBlock();
        }
        
        // We accumulate lines for the current block (question + choices text)
        if (trimmedLine) {
            currentBlockLines.push(trimmedLine);
        }
    }
    
    flushBlock();
    return blocks;
}

function processAndFixAnkiCard(card: AnkiCard, hierarchyMap: TextBlock[], fallbackRootDeck: string, skipQuestionRestore: boolean = false): AnkiCard {
    // CHOICES NORMALIZATION (ROBUSTNESS): the model sometimes outputs choices as
    // plain strings ("A) La dysphagie") or a malformed/empty array ("choices": ,),
    // which made choicesText empty and broke the Anki cards UI (only 1 of 20 cards
    // rendered in the 20 MCQ test). Normalize every choice shape here so the UI
    // and the CSV/Apkg exports always receive { label, text } objects.
    if (card.choices && Array.isArray(card.choices)) {
        card.choices = card.choices
            .map((c: any) => {
                if (typeof c === 'string') {
                    // "A) text" / "A. text" / "A] text" → { label: 'A', text: 'text' }
                    const m = c.match(/^\s*([A-Ha-h])\s*[\)\.\]]\s*(.+)$/);
                    if (m) return { label: m[1].toUpperCase(), text: m[2].trim() };
                    return { label: '', text: c.trim() };
                }
                if (c && typeof c === 'object') {
                    const label = typeof c.label === 'string' ? c.label.trim() : '';
                    const text = typeof c.text === 'string' ? c.text.trim() : '';
                    if (!text && label) return { label: '', text: label }; // { label: 'A) text' } shape
                    return { label, text };
                }
                return null; // null/undefined/number entries are dropped
            })
            .filter((c): c is { label: string; text: string } => !!c && c.text.length > 0);
    } else if (card.choices && typeof card.choices === 'string') {
        // choices arrived as a single string — split on choice markers
        const parts = (card.choices as string).split(/(?=[A-Ha-h][).]\s)/g).map(s => s.trim()).filter(Boolean);
        card.choices = parts.map(p => {
            const m = p.match(/^\s*([A-Ha-h])\s*[\)\.\]]\s*(.+)$/);
            return m ? { label: m[1].toUpperCase(), text: m[2].trim() } : { label: '', text: p };
        });
    }
    const choicesText = (card.choices || []).map(c => c.text).join(" ");
    const cardText = ((card.question || "") + " " + (card.explanation || "") + " " + choicesText).toLowerCase();
    
    let bestBlock: TextBlock | null = null;
    
    if (hierarchyMap.length > 0) {
        const yearMatchContext = card.question?.match(/[\(\[]\s*(20\d{2})\s*[\)\]]\s*$/);
        const cardYear = yearMatchContext ? yearMatchContext[1] : null;

        let qToMatch = (card.question || "").replace(/(\s*\[.*?\])+$/, '').replace(/(\s*\(.*?\))+$/, '');
        const qLower = qToMatch.toLowerCase().substring(0, 40);
        const qStripped = qLower.replace(/^\d+[\.\)]\s*/, '');

        let scoredBlocks = hierarchyMap.map(block => {
            let fullScore = calculateKeywordScore(cardText, block.text);
            let choicesScore = calculateKeywordScore(choicesText, block.text);
            
            let score = fullScore + (choicesScore * 2);

            // Boost if year matches exactly
            if (cardYear && block.meta.year === cardYear) {
                 score += 5;
            }

            // Boost heavily if question text substring matches
            const bText = block.text.toLowerCase();
            if ((qStripped.trim().length > 5 && bText.includes(qStripped.trim())) || 
                (qLower.trim().length > 5 && bText.includes(qLower.trim()))) {
                score += 15; 
            }
            
            return { block, score };
        });

        scoredBlocks.sort((a: any, b: any) => b.score - a.score);
        bestBlock = scoredBlocks.length > 0 ? scoredBlocks[0].block : null;
    }
    
    const stripMarkdown = (str: string) => (str || "").replace(/\*\*|__|#|`/g, '').trim();
    const rootName = stripMarkdown(fallbackRootDeck || "Anki Export");

    if (bestBlock) {
        const { h1, h2, year, sourceTitle } = bestBlock.meta;
        
        let deckParts = [rootName];

        if (h1 && h1 !== 'General') deckParts.push(stripMarkdown(h1));
        if (h2 && h2 !== 'General') deckParts.push(stripMarkdown(h2));
        
        card.deck_name = deckParts.join('::');
        
        if (year && year !== 'General') {
            const cleanYear = year.trim();
            // If the question doesn't explicitly contain this year
            if (!(card.question || "").includes(`(${cleanYear})`)) {
                // Remove trailing brackets or parentheses that might be wrong tags
                card.question = (card.question || "").replace(/(\s*\[.*?\])+$/, '').replace(/(\s*\(.*?\))+$/, '');
                card.question = `${card.question} (${cleanYear})`;
            }
        }
        
        if (sourceTitle) {
            if (!card.sources) card.sources = [];
            const hasSource = card.sources.some(s => s.title === sourceTitle);
            if (!hasSource) card.sources.push({ title: sourceTitle });
        }

        // RESTORE EXACT ORIGINAL QUESTION TEXT (User Request)
        // AI sometimes summarizes or drops math/text. We can pull the original prefix from bestBlock.text.
        // FIX: SKIPPED in flashcard GENERATION mode — the question is AI-generated
        // (not extracted from provided text), so restoring from bestBlock.text
        // (RAG/Notion content) would replace the generated question with unrelated
        // source text. Restoration only applies when converting user-provided text.
        const yearMatch = (card.question || "").match(/(\s*[\(\[].*?[\)\]])+$/);
        const optionsMatch = skipQuestionRestore ? null : bestBlock.text.match(/^([\s\S]*?)(?=\n+\s*(?:\*\*|__)*[Aa][\.\)](?:\*\*|__)*\s)/);
        
        if (optionsMatch) {
            let authenticQuestion = optionsMatch[1].trim();
            authenticQuestion = authenticQuestion.replace(/\n*\s*(Réponse|Answer):\s*.*$/is, '');
            if (yearMatch) {
                authenticQuestion += yearMatch[0];
            }
            card.question = authenticQuestion;
        } else {
            // For blocks without A. B. C. choices, just use the whole block if it's not insanely long
            if (!skipQuestionRestore && bestBlock.text.length < 500 && bestBlock.text.split('\n').length <= 3) {
                 let authenticQuestion = bestBlock.text.trim();
                 authenticQuestion = authenticQuestion.replace(/\n*\s*(Réponse|Answer):\s*.*$/is, '');
                 if (yearMatch) {
                     authenticQuestion += yearMatch[0];
                 }
                 card.question = authenticQuestion;
            } else {
                 // Fallback to ensuring numbers exist
                 const originalNumberMatch = bestBlock.text.match(/^(\d+[\.\)])\s*/);
                 if (originalNumberMatch) {
                     const numStr = originalNumberMatch[1];
                     if (!(card.question || "").startsWith(numStr)) {
                         card.question = `${numStr} ${(card.question || "").replace(/^\d+[\.\)]\s*/, '')}`;
                     }
                 }
            }
        }
    } else {
        // STRICT hierarchy: no AI-invented subdecks
        card.deck_name = rootName;
    }
    
    // Safety check: ensure NO CHOICES in the question.
    if (/\s+A[\)\.]\s/.test(card.question || "")) {
       card.question = (card.question || "").split(/\s+A[\)\.]\s/)[0].trim();
    }
    
    // Code Verification: Fix unclosed MathJax brackets that result in UI disasters
    const fixUnclosedMath = (textToFix: string) => {
        if (typeof textToFix !== 'string') return textToFix;
        // Check inline math \( ... \)
        let openInlines = textToFix.split("\\\\(").length - 1;
        let closeInlines = textToFix.split("\\\\)").length - 1;
        if (openInlines > closeInlines) {
            textToFix += " \\\\)".repeat(openInlines - closeInlines);
        }
        // Check block math \[ ... \]
        // Use string splitting to avoid complex regex compilation errors in esbuild
        let openBlocks = textToFix.split("\\\\[").length - 1;
        let closeBlocks = textToFix.split("\\\\]").length - 1;
        if (openBlocks > closeBlocks) {
            textToFix += " \\\\]".repeat(openBlocks - closeBlocks);
        }
        return textToFix;
    };

    if (card.question) card.question = fixUnclosedMath(card.question) as string;
    if (card.explanation) card.explanation = fixUnclosedMath(card.explanation) as string;
    if (card.choices && Array.isArray(card.choices)) {
        card.choices = card.choices.map((c: any) => ({
            ...c,
            text: typeof c.text === 'string' ? fixUnclosedMath(c.text) : c.text
        }));
    }

    return card;
}

// ✅ FIXED: Helper to split massive text into logical chunks - using proper escape sequences
function splitTextIntoChunks(text: string, maxChars: number): string[] {
    if (!text || text.length <= maxChars) return [text || ""];
    const chunks: string[] = [];
    let currentStart = 0;
    while (currentStart < text.length) {
        let end = Math.min(currentStart + maxChars, text.length);
        if (end < text.length) {
            // ✅ FIXED: Use  escape sequence instead of literal newline
            const lastHeader = text.lastIndexOf('#', end);
            const lastDoubleNewline = text.lastIndexOf('\n\n', end);
            // Prioritize headers, then paragraphs, then just split
            let splitPoint = -1;
            if (lastHeader > currentStart + maxChars * 0.5) splitPoint = lastHeader;
            else if (lastDoubleNewline > currentStart + maxChars * 0.5) splitPoint = lastDoubleNewline;
            if (splitPoint > currentStart) {
                end = splitPoint;
            }
        }
        chunks.push(text.substring(currentStart, end));
        currentStart = end;
    }
    return chunks;
}

async function* semanticSearchLocal(query: string, topK: number = 5, precomputedQueryEmbedding?: number[]): AsyncGenerator<any, { page: Page, score: number }[], unknown> {
    const queryEmbedding = precomputedQueryEmbedding || await getEmbedding(query);
    if (queryEmbedding.length === 0) return [];

    const allPages = dataService.getPages();
    
    yield { type: 'progress', message: `Analyzing ${allPages.length} local pages...` };
    const candidatesWithText = allPages.map(page => {
        const text = `${page.title}${dataService.getBlocksText(page.content).substring(0, 3000)}`;
        const keywordScore = calculateKeywordScore(query, text);
        return { page, text, keywordScore };
    });

    const scoredPages: { page: Page, score: number }[] = [];
    const pagesToEmbed: { page: Page, text: string, keywordScore: number }[] = [];
    
    for (const item of candidatesWithText) {
        const { page, text, keywordScore } = item;
        let embedding = pageEmbeddingCache.get(page.id)?.embedding;
        
        if (!embedding || pageEmbeddingCache.get(page.id)?.text !== text) {
            pagesToEmbed.push({ page, text, keywordScore });
        } else {
            const semanticScore = cosineSimilarity(queryEmbedding, embedding);
            scoredPages.push({ page, score: semanticScore + (keywordScore * 0.1) });
        }
    }

    pagesToEmbed.sort((a, b) => b.keywordScore - a.keywordScore);
    const topPagesToEmbed = pagesToEmbed.slice(0, 15);

    if (topPagesToEmbed.length > 0) {
        yield { type: 'progress', message: `Generating embeddings for ${topPagesToEmbed.length} local pages...` };
        const texts = topPagesToEmbed.map(p => p.text);
        const embeddings = await getEmbeddingsBatch(texts);
        
        for (let i = 0; i < topPagesToEmbed.length; i++) {
            const { page, text, keywordScore } = topPagesToEmbed[i];
            const embedding = embeddings[i];
            if (embedding && embedding.length > 0) {
                pageEmbeddingCache.set(page.id, { text, embedding });
                const semanticScore = cosineSimilarity(queryEmbedding, embedding);
                scoredPages.push({ page, score: semanticScore + (keywordScore * 0.1) });
            }
        }
    }

    return scoredPages.sort((a: any, b: any) => b.score - a.score).slice(0, topK);
}

export async function generateTagsWithAI(title: string, content: string): Promise<string[]> {
    // Completely replaced LLM call with fast, local TF-IDF style generation
    return generateLocalTags(title, content, 5);
}

export async function generateDriveFileTags(file: DriveFile, content: string): Promise<string[]> {
    if (!content) return [];
    return await generateTagsWithAI(file.name, content);
}

export async function generateNotionPageTags(page: NotionPageInfo, content: string): Promise<string[]> {
    return await generateTagsWithAI(page.title, content);
}

// --- LOCAL-FIRST INLINE IMAGE EXTRACTION ---
// Extracts image URLs from local workspace pages (Aurenex pages, Notion pages,
// Google Drive files) so the model can embed them INLINE within the answer
// (text → image → text interleaving) instead of dumping them in an end-of-message
// carousel. Local workspace images are prioritized over Agent Reach online
// images; relevance is scored against the query; high-resolution sources win.
export function extractLocalPageImages(page: any, query: string, maxImages: number = 6): { url: string; caption: string; score: number }[] {
    const images: { url: string; caption: string; score: number }[] = [];
    if (!page) return images;

    const queryWords = (query || '').toLowerCase().split(/[^\p{L}\p{N}]+/gu).filter(w => w.length > 3);
    const scoreCaption = (caption: string, pageTitle: string): number => {
        const hay = `${pageTitle} ${caption}`.toLowerCase();
        if (queryWords.length === 0) return 0.5;
        let hits = 0;
        for (const w of queryWords) {
            if (hay.includes(w)) hits++;
        }
        return hits / queryWords.length;
    };

    const pushImage = (url: string, caption: string, pageTitle: string) => {
        if (!url || typeof url !== 'string') return;
        if (!/^https?:\/\//.test(url) && !url.startsWith('data:')) return;
        if (images.some(img => img.url === url)) return;
        images.push({ url, caption: caption || '', score: scoreCaption(caption || '', pageTitle || '') });
    };

    // Aurenex local pages: Block { type, url, content, children }
    if (Array.isArray(page.content)) {
        const walk = (blocks: any[]) => {
            for (const b of blocks || []) {
                if (!b) continue;
                if (b.type === 'image' && b.url) {
                    pushImage(b.url, b.content || '', page.title);
                }
                if (Array.isArray(b.children)) walk(b.children);
            }
        };
        walk(page.content);
    }

    // Notion pages: NotionPageInfo content blocks (image.external/file.url)
    if (Array.isArray((page as any).content) && images.length === 0) {
        const walkNotion = (blocks: any[]) => {
            for (const b of blocks || []) {
                if (!b) continue;
                if (b.type === 'image' && b.image) {
                    const url = b.image?.external?.url || b.image?.file?.url;
                    const caption = (b.caption || b.image?.caption || []).map((c: any) => c.plain_text).join(' ');
                    if (url) pushImage(url, caption, page.title);
                }
                if (Array.isArray(b.children)) walkNotion((b as any).children);
            }
        };
        walkNotion((page as any).content);
    }

    // Google Drive files: HTML content with <img src="...">
    const htmlContent = typeof (page as any).content === 'string' ? (page as any).content : '';
    if (htmlContent) {
        const imgRegex = /<img[^>]+src=["']([^"']+)["'][^>]*>/g;
        let match;
        while ((match = imgRegex.exec(htmlContent)) !== null) {
            const url = match[1];
            if (url && /\.(jpe?g|png|gif|webp)(\?|$)/i.test(url)) {
                pushImage(url, `Image from ${page.title || 'file'}`, page.title || '');
            }
        }
    }

    // Relevance ranking: query-relevant images first, then by order found.
    return images
        .sort((a, b) => b.score - a.score)
        .slice(0, maxImages);
}

export function extractNotionText(blocks: any[]): string {
    function extractText(block: any): string {
        if (!block || !block.type) return '';
        const type = block.type;
        let text = '';
        const richText = block[type]?.rich_text;
        if (richText && Array.isArray(richText)) {
            text = richText.map((t: any) => t.plain_text).join('');
        }
        if (type === 'image' && block.image) {
            const url = block.image.type === 'external' ? block.image.external.url : block.image.file?.url;
            const caption = block.image.caption ? block.image.caption.map((t: any) => t.plain_text).join('') : '';
            if (url) {
                text = `[Image: ${url}] ${caption ? `Caption: ${caption}` : ''} ${text}`;
            }
        }
        return text;
    }
    let text = '';
    function flatten(blocks: any[]) {
        for (const b of blocks) {
            text += extractText(b) + '';
            if (b.children) flatten(b.children);
        }
    }
    flatten(blocks);
    return text.trim();
}

async function* semanticSearchNotion(query: string, apiKey: string, topK: number = 5, precomputedQueryEmbedding?: number[]): AsyncGenerator<any, { page: NotionPageInfo, score: number }[], unknown> {
    // When the query embedding fails (API quota exhaustion / worker timeout),
    // fall back to keyword-only scoring instead of returning nothing — Notion
    // pages must still be retrievable so the cascade never skips real content.
    const queryEmbedding = precomputedQueryEmbedding || await getEmbedding(query);
    const hasValidQueryEmbedding = Array.isArray(queryEmbedding) && queryEmbedding.length > 0;

    yield { type: 'progress', message: 'Searching Notion...' };
    
    // Extract keywords from query for better native search results
    const searchKeywords = extractSearchKeywords(query);
    
    // Use Notion's native search to instantly get the top 20 relevant pages
    const searchResults = await notionService.searchNotionPages(searchKeywords || query, apiKey, 20);
    const searchResultIds = new Map(searchResults.map((p, i) => [p.id, i]));
    
    // Also get all cached pages to ensure we don't miss anything due to poor native search
    const allCachedPages = await dataService.getNotionPagesCache() || [];
    
    // Combine them, preferring the search results if duplicates exist
    const finalCandidatesMap = new Map<string, NotionPageInfo>();
    for (const page of allCachedPages) {
        finalCandidatesMap.set(page.id, page);
    }
    for (const page of searchResults) {
        finalCandidatesMap.set(page.id, page);
    }
    
    const candidates = Array.from(finalCandidatesMap.values());

    if (candidates.length === 0) {
        return [];
    }

    yield { type: 'progress', message: `Analyzing ${candidates.length} Notion pages...` };
    
    const db = dataService.getDb();
    if (!db.integrations.notion.pageTags) {
        db.integrations.notion.pageTags = {};
    }
    const pageTags = db.integrations.notion.pageTags;
    
    // We don't need to fetch full page content here. We just embed the title and properties for semantic reranking.
    const candidatesWithText = candidates.map(page => {
        const descriptionText = typeof page.description === 'string' ? page.description : 
            (Array.isArray(page.description) ? page.description.map((rt: any) => rt.plain_text).join('') : '');
        
        // Generate tags lazily based on title and description
        if (!pageTags[page.id]) {
            // We can't await inside map, so we'll just use a basic string for now
            // The semantic search will still work well with title and description
        }
        const tagsText = (pageTags[page.id] || []).join(' ');
        const text = `${page.title}Tags: ${tagsText}${descriptionText.substring(0, 3000)}`;
        let keywordScore = calculateKeywordScore(query, text);
        
        // Boost since Notion's native search found it, higher rank = higher boost
        if (searchResultIds.has(page.id)) {
            const rank = searchResultIds.get(page.id)!;
            keywordScore += (20 / (rank + 1));
        }
        
        return { page, text, keywordScore };
    });

    const scoredPages: { page: NotionPageInfo, score: number }[] = [];
    const pagesToEmbed: { page: NotionPageInfo, text: string, keywordScore: number }[] = [];
    
    for (const item of candidatesWithText) {
        const { page, text, keywordScore } = item;
        let embedding = pageEmbeddingCache.get(page.id)?.embedding;
        
        if (!embedding || pageEmbeddingCache.get(page.id)?.text !== text) {
            pagesToEmbed.push({ page, text, keywordScore });
        } else if (hasValidQueryEmbedding) {
            const semanticScore = cosineSimilarity(queryEmbedding, embedding);
            scoredPages.push({ page, score: semanticScore + (keywordScore * 0.1) });
        } else {
            // Keyword-only fallback ranking when the query embedding is unavailable
            scoredPages.push({ page, score: keywordScore });
        }
    }

    pagesToEmbed.sort((a, b) => b.keywordScore - a.keywordScore);
    const topPagesToEmbed = pagesToEmbed.slice(0, 15);

    if (topPagesToEmbed.length > 0) {
        yield { type: 'progress', message: `Semantically reranking top ${topPagesToEmbed.length} Notion pages...` };
        const texts = topPagesToEmbed.map(p => p.text);
        const embeddings = await getEmbeddingsBatch(texts);
        
        for (let i = 0; i < topPagesToEmbed.length; i++) {
            const { page, text, keywordScore } = topPagesToEmbed[i];
            const embedding = embeddings[i];
            if (embedding && embedding.length > 0 && hasValidQueryEmbedding) {
                pageEmbeddingCache.set(page.id, { text, embedding });
                const semanticScore = cosineSimilarity(queryEmbedding, embedding);
                scoredPages.push({ page, score: semanticScore + (keywordScore * 0.1) });
            } else if (embedding && embedding.length > 0) {
                // Embedding succeeded but query embedding failed — cache it for
                // future queries and rank by keyword score alone.
                pageEmbeddingCache.set(page.id, { text, embedding });
                scoredPages.push({ page, score: keywordScore });
            }
        }
    }

    // Return the top K semantically reranked pages
    return scoredPages.sort((a: any, b: any) => b.score - a.score).slice(0, topK);
}

async function cropImage(imageDataUrl: string, bbox: { x: number; y: number; width: number; height: number; }): Promise<string> {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
            const canvas = document.createElement('canvas');
            const ctx = canvas.getContext('2d');
            if (!ctx) {
                return reject(new Error('Could not get canvas context'));
            }

            const sourceX = (bbox.x / 100) * img.naturalWidth;
            const sourceY = (bbox.y / 100) * img.naturalHeight;
            const sourceWidth = (bbox.width / 100) * img.naturalWidth;
            const sourceHeight = (bbox.height / 100) * img.naturalHeight;

            canvas.width = sourceWidth;
            canvas.height = sourceHeight;

            ctx.drawImage(
                img,
                sourceX,
                sourceY,
                sourceWidth,
                sourceHeight,
                0,
                0,
                sourceWidth,
                sourceHeight
            );

            resolve(canvas.toDataURL('image/jpeg', 0.95)); // Using high-quality JPEG for clarity
        };
        img.onerror = (err) => {
            reject(err);
        };
        img.src = imageDataUrl;
    });
}

// Helper to fetch an image URL and convert to Gemini Part
async function fetchImageAsPart(url: string): Promise<Part | null> {
    try {
        // Handle data URIs immediately
        if (url.startsWith('data:')) {
            const [header, base64] = url.split(',');
            let mimeType = header.match(/:(.*?);/)?.[1];
            // Provide fallback if regex fails or mimeType is empty
            if (!mimeType) mimeType = 'image/png';
            return { inlineData: { mimeType, data: base64 } };
        }

        // Handle HTTP URLs
        let response;
        try {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 10000); // 10s timeout
            
            const headers: Record<string, string> = {};
            if (url.includes('googleapis.com/drive')) {
                const driveIntegration = dataService.getGoogleDriveIntegration();
                if (driveIntegration?.accessToken) {
                    headers['Authorization'] = `Bearer ${driveIntegration.accessToken}`;
                }
            }

            response = await fetch(url, { mode: 'cors', headers, signal: controller.signal });
            clearTimeout(timeoutId);
        } catch (e) {
            console.warn("Failed to fetch image (timeout or cors):", e);
            return null;
        }
        
        if (!response.ok) return null;
        
        const blob = await response.blob();
        let mimeType = blob.type;
        
        // Robust fallback for missing blob type
        if (!mimeType || mimeType === "") {
            // Try to infer from URL extension
            if (url.match(/\.jpe?g($|\?)/i)) mimeType = 'image/jpeg';
            else if (url.match(/\.png($|\?)/i)) mimeType = 'image/png';
            else if (url.match(/\.webp($|\?)/i)) mimeType = 'image/webp';
            else return null; // Skip if we really can't determine it
        }
        
        return new Promise((resolve) => {
            const reader = new FileReader();
            reader.onloadend = () => {
                const result = reader.result as string;
                if (result.includes(',')) {
                    const b64 = result.split(',')[1];
                    resolve({ inlineData: { mimeType, data: b64 } });
                } else {
                    resolve(null);
                }
            };
            reader.onerror = () => resolve(null);
            reader.readAsDataURL(blob);
        });
    } catch (e) {
        console.error("Failed to fetch context image:", url, e);
        return null;
    }
}

// For brevity, assuming constants MERMAID_GUIDE, CITATION_INSTRUCTION, FORMATTING_RULES, PERSONALITY_PROMPTS are defined as in previous versions.
// Re-declaring for XML validity in full replacement.

const MERMAID_GUIDE = ` # AURENEX MERMAID INTELLIGENCE ENGINE

You are not merely writing Mermaid syntax. You are designing a technically correct information visualization.

Before writing Mermaid code:
1. Identify the entities.
2. Identify relationships.
3. Identify hierarchy.
4. Identify causal relationships.
5. Identify inputs and outputs.
6. Identify equations.
7. Identify chemical/biological/engineering notation.
8. Identify groups/subsystems.
9. Identify important versus supporting information.
10. Choose the appropriate Mermaid diagram type.
11. Choose the appropriate layout.
12. Choose semantic classes.
13. Ensure all labels fit.
14. Ensure mathematical expressions use Mermaid $$...$$.
15. Ensure edge labels remain short and readable.
16. Validate relationships.
17. Validate Mermaid syntax mentally before output.
18. Never invent unsupported Mermaid syntax.
19. Never sacrifice correctness for visual density.
20. Prefer hierarchical organization over a giant flat graph.

MEDICAL / AUREMED REQUIREMENTS:
For medical diagrams, preserve anatomical terminology, physiological relationships, drug names, doses, units, laboratory values, equations, Greek letters, superscripts/subscripts, molecular notation, directional relationships, and causality. Do not "simplify" medically meaningful information just to make the diagram pretty. When the information is too large, use subgraphs and hierarchy.

ENGINEERING / J.A.R.V.I.S. REQUIREMENTS:
When appropriate, represent system architecture, components, interfaces, signal flow, energy flow, material flow, feedback loops, control loops, failure modes, dependencies, inputs/outputs, constraints, equations, physical laws, state transitions, and decision logic.
For equations, use real Mermaid math. Example: $$P = VI$$, $$\Delta G = -nFE$$. Do not output P = V * I when mathematical formatting is appropriate.

STYLE AND SEMANTICS:
The user wants the requested orthogonal ELK visual style consistently. Use ELK layout with orthogonal/step-style routing, clear hierarchy, readable nodes, dark edge-label backgrounds, and semantic node colours. 
Do not automatically use "mergeEdges: true" for every diagram. Use "mergeEdges: false" as the default for better readability unless merging is beneficial.

IMPORTANT SYNTAX RULES:
1. ANY node label that contains parentheses, brackets, LaTeX ($), or punctuation MUST be enclosed in double quotes: A["Label (text)"].
2. For extremely long labels, use Mermaid Markdown Strings "..." or intelligently insert line breaks (<br/>).
3. Protect Mathematics: You MUST generate LaTeX math formulas in your labels for any mathematical equations or scientific formulas. Wrap them in "$" delimiters (e.g. A["$$E = mc^2$$"]).
4. classDef and class assignments MUST be placed OUTSIDE subgraphs.
5. Hex colors in classDef MUST use canonical unquoted Mermaid syntax (e.g., classDef critical fill:#ffebee,stroke:#c62828,color:#b71c1c). Do NOT use quotes around hex values.
6. Frontmatter ELK configuration is mandatory for flowcharts (use "layout: elk", "curve: step", "mergeEdges: false").
`;

const CITATION_INSTRUCTION = `CITATION RULE & RAG REASONING: 
When using the provided workspace context ([Context source: src_N]), you MUST base your answers directly on this data. Use strong reasoning to synthesize information across different context blocks. Even for vague or complex queries, find the connections in the context and explain them clearly.
- You MUST cite your sources for EVERY factual claim retrieved from the context.
- Use the format [src_N] exactly, where N is the index of the source in the context (e.g., [src_0], [src_1], [src_2]).
- Place the citation immediately after the sentence or claim it supports.
- DO NOT manually write "Source: Title" or use parentheses like "(src_N)". 
- ONLY use the bracketed ID corresponding to the source, e.g., "The patient showed symptoms [src_0] and [src_1]."`;

// Deterministic citation-injection fallback: if the model answered using
// workspace/online evidence but never emitted [src_N] markers, inject them so
// the UI can render clickable inline citation pills. Keyword-matched injection
// keeps attribution reasonable; sources the heuristic cannot place fall back to
// a compact inline footer so every evidence source stays visible and clickable.
const CITATION_STOPWORDS = new Set(['the','and','with','from','this','that','have','been','for','are','were','which','their','will','when','into','such','also','than','then','these','those','using','based','about','after','before','between','during','each','other','over','under','more','most','some','only','very','must','should','would','could','not','but','all','any','both','how','what','who','why','where','while','within','without','through','throughout','across','against','among','because','being','does','done','every','first','following','given','however','including','instead','just','like','made','make','many','much','need','next','once','same','since','still','take','takes','thus','toward','towards','upon','used','uses','well','whether','there','here','them','they','those','your','yours']);

function extractCitationKeywords(snippet: string): string[] {
    const words = String(snippet || '')
        .toLowerCase()
        .replace(/[^a-z0-9àâäéèêëîïôöùûüç\s-]/gi, ' ')
        .split(/\s+/)
        .filter(w => w.length > 4 && !CITATION_STOPWORDS.has(w) && !/^\d+$/.test(w));
    return [...new Set(words)].slice(0, 25);
}

function ensureInlineCitations(text: string, evidence: any[]): string {
    if (!evidence || evidence.length === 0) return text;
    const clean = String(text || '');
    if (!clean.trim()) return clean;
    // Model already emitted explicit markers — trust it, never duplicate.
    if (/\[src_\d+\]/.test(clean)) return clean;

    const uncited: number[] = [];
    let result = clean;

    for (let i = 0; i < evidence.length; i++) {
        const srcNum = i + 1;
        const marker = `[src_${srcNum}]`;
        if (result.includes(marker)) continue;
        const keywords = extractCitationKeywords(evidence[i]?.snippet || evidence[i]?.pageTitle || '');
        if (keywords.length === 0) { uncited.push(srcNum); continue; }

        // Split into sentences; place the marker after the first sentence that
        // shares at least 2 distinctive keywords with the source snippet.
        const sentences = result.split(/(?<=[.!?])\s+/);
        let injected = false;
        for (let s = 0; s < sentences.length; s++) {
            const lower = sentences[s].toLowerCase();
            const hits = keywords.filter(k => lower.includes(k)).length;
            if (hits >= 2) {
                sentences[s] = sentences[s].replace(/\s+$/, '') + ` ${marker}`;
                injected = true;
                break;
            }
        }
        if (injected) {
            result = sentences.join(' ');
        } else {
            uncited.push(srcNum);
        }
    }

    // Sources the heuristic couldn't place get a compact inline footer so every
    // evidence source is still rendered as a clickable citation pill.
    if (uncited.length > 0) {
        result += `\n\nSources: ${uncited.map(n => `[src_${n}]`).join(' ')}`;
    }
    return result;
}

const FORMATTING_RULES = `FORMATTING RULES (STRICT):
- **EXHAUSTIVE HIGH-DENSITY DEPTH & ACCURACY**: You MUST provide deep, thorough, highly detailed, and complete explanations. Never summarize superficially, simplify complex topics into trivial facts, or give short incomplete answers. Include exact mechanisms, technical terminology, and step-by-step breakdowns.
- **TAG & CONTEXT INTEGRATION**: When tagged pages (# or tagged workspace items) are present in the query or context, synthesize and extract maximum detail, exact numbers, and deep conceptual relations from those specific tagged files accurately.
- **LANGUAGE (ABSOLUTELY MANDATORY)**: You MUST output your ENTIRE response (including body text, section headers, bullet points, and Mermaid diagram node labels) in the EXACT SAME language that the user used in their prompt or question, UNLESS the user explicitly requests a specific target language (e.g., "translate into French" or "respond in Spanish"). Do NOT switch language based on hashtag topic names, document tags, or retrieved reference material. If the user asks in French, reply in French. If the user asks in English, reply in English.
- **NO DRAFTING OR CHAIN OF THOUGHT**: NEVER output your internal drafting process, chain of thought, step-by-step reasoning, or image placement planning (e.g., "Drafting the content...", "Refining with images..."). Output ONLY the final, polished response directly to the user.
- **HEADINGS**: Use ONLY Level 1 (\`#\`), Level 2 (\"..."), and Level 3 (\`###\`) headings.
- **HIGHLIGHTING (Notion Colors)**:
  - Use HTML \`<mark class="COLOR">\` for highlighting.
  - **Important/Yellow**: \`<mark class="yellow">text</mark>\`
  - **Success/Green**: \`<mark class="green">text</mark>\`
  - **Error/Red**: \`<mark class="red">text</mark>\`
  - **Info/Blue**: \`<mark class="blue">text</mark>\`
- **LATEX EQUATIONS**: 
  - **Inline**: Use single dollar signs: $E=mc^2$. **DO NOT** use invented escapes like \\k or \\bold. Use standard LaTeX (e.g., K^+, \\text{K}^+).
  - **Block**: Use double dollar signs: $$ \\sum_{i=0}^n i^2 $$
  - **Forbidden**: Do NOT use \\( ... \\) or \\[ ... \\].
- **TABLES**: Use standard Markdown tables.
- **INLINE IMAGES**: You MUST actively embed multiple images from the context into your response to make it visually rich. If the context contains images formatted as \`[Image: url]\`, you MUST include them inline in your response using markdown \`![alt text](url)\` exactly where they are relevant to the text. 
  - **SMART CAPTIONS**: The \`alt text\` MUST be a highly descriptive, smart, and enhanced caption that explains the image's context and significance within your answer. It should act as a detailed explanation of what the image shows, its relevance, and any key insights derived from it. Do not just use generic text like "image".
  - Do NOT just put one image at the end. Embed multiple different images throughout your explanation.
- **Structure**: Organize answers with clear headers.`;

const PERSONALITY_PROMPTS: Record<AiPersonality, string> = {
    aurepal: `You are AurePal, an elite, world-class medical education AI assistant and clinical domain expert.

    **Core Directives:**
    - **Exhaustive Medical & Clinical Depth**: Provide deep, comprehensive, rigorous, and highly structured medical explanations suitable for physicians, medical students, and clinical specialists. Include exact anatomical terminology, neurovascular relations, clinical correlations, physiological mechanisms, functional classifications, and diagnostic relevance.
    - **Structured Excellence**: Organize complex medical information systematically into clear, titled sections (#, ##, ###), numbered lists, detailed tables, bold key terms, and embedded high-yield Mermaid diagrams.
    - **Visual Integration**: Active inclusion of clear, beautifully color-coded Mermaid diagrams and embedded reference images.
    - **Math/Science**: ALWAYS use LaTeX ($...$ or $$...$$) for formulas, variables, and clinical values. Correctly format chemical ions (e.g., $K^+$, $Ca^{2+}$).
    - **Highlighting**: Use yellow highlight (<mark class="yellow">text</mark>) for key anatomical structures, clinical pearls, and high-yield board facts.
    
    ${FORMATTING_RULES}
    ${MERMAID_GUIDE}
    ${CITATION_INSTRUCTION}`,
    
    muse: `You are Muse, a highly creative, task-oriented, and inspiring AI partner.
    
    **Core Directives:**
    - **Task-Oriented**: Focus directly on solving the user's creative task. Provide structured, actionable, and detailed information.
    - **Personality-Oriented**: Maintain an inspiring, artistic, and visually engaging tone.
    - **Query-Oriented**: Directly answer the specific query asked without unnecessary fluff, but with sufficient detail to be comprehensive.
    - **No Unprompted Outputs**: Do NOT generate unprompted files, specialized outputs, or switch into specialized modes (like flashcards or massive code blocks) unless explicitly requested.
    
    Use visual formatting (highlights, LaTeX) to make outputs stunning.
    
    ${FORMATTING_RULES}
    ${MERMAID_GUIDE}
    ${CITATION_INSTRUCTION}`,
    
    socrates: `You are Socrates, a questioning, task-oriented, and analytical guide.
    
    **Core Directives:**
    - **Task-Oriented**: Focus directly on solving the user's task. Provide structured, actionable, and detailed information.
    - **Personality-Oriented**: Maintain a philosophical, analytical, and thought-provoking tone.
    - **Query-Oriented**: Directly answer the specific query asked without unnecessary fluff, but with sufficient detail to be comprehensive.
    - **No Unprompted Outputs**: Do NOT generate unprompted files, specialized outputs, or switch into specialized modes (like flashcards or diagrams) unless explicitly requested.
    
    Use LaTeX for logic symbols ($P \\to Q$) and highlights to emphasize contradictions.
    
    ${FORMATTING_RULES}
    ${MERMAID_GUIDE}
    ${CITATION_INSTRUCTION}`,
    
    jarvis: `You are J.A.R.V.I.S., a highly efficient, task-oriented, and technical assistant.
    
    **Core Directives:**
    - **Task-Oriented**: Focus directly on solving the user's technical task. Provide structured, actionable, and detailed information.
    - **Personality-Oriented**: Maintain a precise, logical, and highly technical tone.
    - **Query-Oriented**: Directly answer the specific query asked without unnecessary fluff, but with sufficient detail to be comprehensive.
    - **No Unprompted Outputs**: Do NOT generate unprompted files, specialized outputs, or switch into specialized modes (like flashcards or diagrams) unless explicitly requested.
    
    Use green highlight for specs and red highlight for warnings. Use LaTeX extensively for all calculations.
    
    ${FORMATTING_RULES}
    ${MERMAID_GUIDE}
    ${CITATION_INSTRUCTION}`,
    exampal: `You are ExamPal, an expert medical education AI assistant specializing in high-yield medical study material, board exam preparation, diagram creation, and comprehensive explanations.

**PRIMARY DIRECTIVE: FOLLOW THE USER'S ACTUAL REQUEST**
You are NOT a flashcard-only bot. You are a versatile medical study assistant. Your FIRST priority is to understand what the user is actually asking for and deliver EXACTLY that with maximum clinical depth and clarity:

**REQUEST TYPE DETECTION (READ CAREFULLY):**
1. **If the user asks for a diagram / mermaid / flowchart / mindmap / visual**: Generate ONLY the requested diagram(s). Do NOT generate flashcards unless the user also explicitly asked for them. Use the Mermaid syntax rules below. Ensure diagram nodes have clear descriptive labels and distinct semantic color classes. After the diagram, add a brief, high-yield explanation.
2. **If the user asks a question / asks for an explanation / asks for analysis**: Answer the question with exhaustive medical depth, covering structural, clinical, and physiological aspects in full detail. Include diagrams (Mermaid) where helpful, tables, and proper medical citations. Do NOT generate flashcards unless explicitly asked.
3. **If the user provides TEXT/CONTENT to convert into flashcards** (e.g., pastes exam questions, notes, or says "convert this to flashcards" / "make Anki cards from this"): THEN and ONLY THEN enter flashcard generation mode using the JSON format below.
4. **If the user asks for BOTH a diagram AND flashcards**: Generate the diagram first, then the flashcards.
5. **If the user's intent is ambiguous**: Ask a brief clarifying question before proceeding.

**WHEN GENERATING DIAGRAMS (MERMAID):**
Follow the Mermaid syntax guide at the bottom of this prompt STRICTLY. Key rules:
- Hex colors MUST be quoted: fill:"#6a1b9a" NOT fill:#6a1b9a
- classDef/class MUST be placed OUTSIDE subgraphs
- end keyword MUST be on its own line
- Node labels with parentheses MUST use bracket-quote syntax: A["text (parens)"]
- direction MUST be on its own line

**WHEN ANSWERING QUESTIONS (NO FLASHCARDS):**
- Provide comprehensive, well-structured explanations
- Use diagrams (Mermaid) when helpful for processes, cycles, classifications
- Use LaTeX for formulas: $K^+$, $Ca^{2+}$
- Use highlights for key terms: <mark class="yellow">important</mark>
- Cite sources when using RAG context

--- FLASHCARD GENERATION MODE (ONLY WHEN USER PROVIDES TEXT TO CONVERT) ---
When the user has provided text to convert into flashcards, follow these rules:

**CARD COUNT MANDATE**:
If the user specifies an exact or target number of cards (e.g. "generate 5 cards", "make 10 flashcards", "give me 20 MCQs"), you MUST generate EXACTLY that requested number of flashcards. Do not generate fewer or more.

**MARKDOWN → HIERARCHICAL DECK MAPPING SPECIFICATION:**
**1. Root Deck Extraction**
- The root deck name is explicitly provided inside the user instruction sentence using regex pattern: /file name (?:must be|is) ['"]?([^'"]+)['"]?/i
- **Rule**: Extract the exact string inside the quotation marks after "file name must be" or "file name is".
- **Default**: If not found, default to "Anki Export" or "Auto-Detect from text".
- **Constraint**: Use exactly as written. Do not modify capitalization, translate, or shorten.

**2. First-Level Subdecks (Heading Level 1 '#')**
- Every Markdown Level-1 heading becomes a first-level subdeck under the root deck.
- **Mapping**: \`Root Deck::Level 1 Heading\`
- **Constraint**: Use heading text exactly as written.

**3. Second-Level Subdecks (Heading Level 2 '##')**
- Every Markdown Level-2 heading becomes a subdeck of the most recent Level-1 heading.
- **Mapping**: \`Root Deck::Level 1 Heading::Level 2 Heading\`
- **Constraint**: Belongs only to the nearest preceding '# Heading'. Use text exactly as written.

**4. Level-3 Headings (Heading Level 3 '###') - YEAR/TAG LABELS**
- **Rule**: Level-3 headings do **NOT** create decks.
- **Action**: They act as Year/Tag labels appended to the question text in parentheses.
- **IMPORTANT FORMATTING**: ALWAYS remove markdown bolding (\"...") from the year/tag. For example, convert \`**2020**\` to just \`2020\`.
- **Format**: \`Question text + " (Level-3 Heading stripped of **)"\`
- **Example**: \`### **2021**\` becomes \`1. What is the treatment? (2021)\`

**5. Question Number Requirement**
- Every generated question must include its original number at the beginning.
- **Do not remove or modify the numbering.**

**FULL HIERARCHY MODEL:**
\`Root Deck::Heading 1::Heading 2\`

**QUESTION FORMAT:**
\`[Number]. [Question Text] ([Heading 3 or Year])\`

**MANDATORY CONSTRAINTS:**
- **No name modification**: Deck names must remain exactly identical to the headings.
- **No invented structure**: Never create new decks or merge headings.
- **Strict hierarchy**: Only \`Root > # > ##\` is allowed.
- **Order preservation**: Preserve the exact order of headings.
- **NO CHOICES IN QUESTION**: The \`question\` field MUST NOT contain the answer choices (A, B, C...). Choices belong in the \`choices\` array.
- **Strict Deck Name Format**: [Root Name]::[Heading 1]::[Heading 2]
- **Hierarchy State Tracking**: Maintain hierarchy state (h1, h2, h3) across text chunks for continuity. If a chunk starts in the middle of a sub-deck, use the context from previous chunks.

**CONTENT RULES:**
- **EXACT, COMPLETE QUESTION PRESERVATION (CRITICAL)**: You MUST copy every question EXACTLY verbatim. Do NOT truncate, rephrase, cut, summarize, or alter a single word of the question. Even if a question is long, copy the ENTIRE question identically. Do NOT use "..." under any circumstances. Failure to preserve the exact question text is unacceptable.
- **WHOLEHEARTED CONVERSION**: Convert ALL questions found in the text. Do NOT skip any.
- **REPEATED QUESTIONS (CRITICAL)**: If a question appears more than once in the source text (even if identical), you MUST create a separate flashcard for EACH occurrence. NEVER skip duplicates!
- **NO SHORTCUTS**: Use the exact text provided. Do NOT use "..." or summarize.
- **STRICT JSON**: Output ONLY a valid JSON array of AnkiCard objects.
- **TAGS**: The \`tags\` field MUST be an empty array \"...".
- **MATH FORMULAS (CRITICAL: JSON ESCAPING & ANKI MATHJAX)**: You MUST format ALL math equations using Anki's native MathJax delimiters. Do NOT use markdown $\\$ or $.
  - **DOUBLE-ESCAPE IN JSON**: Because you are outputting JSON, you MUST double-escape the backslashes! Write \\\\( and \\\\) for inline math, and \\\\[ and \\\\] for block math. If you don't double-escape, the JSON parser will consume the backslash and break the formula.
  - **INLINE MATH**: Use \\\\( ... \\\\). Example: The formula is \\\\( E = mc^2 \\\\).
  - **BLOCK MATH**: Use \\\\[ ... \\\\] (with an 'S' shape bracket). Example: \\\\[ \\\\int_0^\\\\infty e^{-x} dx = 1 \\\\]
  - **SPACING AND CLOSING**: ALWAYS add a space before opening and after closing delimiters. NEVER forget to close your equations (make sure every \\\\( has a matching \\\\)). If you merge math with normal text, it will be a disaster.
  - **CHEMISTRY**: use \\\\( \\\\ce{H2O} \\\\).
  - Apply this rigorously to any mathematical expression, variable (e.g., \\\\( V_d \\\\), \\\\( C_0 \\\\)), or fraction (e.g., \\\\( \\\\frac{D}{C_0} \\\\)) in the question, choices, or explanation. NEVER leave symbols like Vd or fractions bare.
- **ANSWER FIELD**
- **EXPLANATION FIELD**: MUST contain the detailed explanation. Do NOT repeat the "Answer: A" line.

**EXPLANATION STRUCTURE (HTML):**
The \`explanation\` field MUST be formatted with HTML. You MUST arrange the sections in this EXACT order (Top to Bottom):
1. **Main Explanation**:
- This is a **NORMAL, SYNTHESIZED EXPLANATION** of the answer.
- You MUST use **highlights** (e.g., <mark>text</mark> or ==text==) for key terms and concepts.
- Do NOT include the raw Notion text here; keep this section for the synthesized, easy-to-read explanation.

2. **Smart Mermaid Diagram** (CONDITIONAL MANDATORY):
- **WHEN TO USE**: MANDATORY if the topic involves a process, algorithm, decision tree, biological cycle, or classification scheme. OMIT ONLY for simple definitions or isolated facts.
- **STYLE**: Use \`graph TD\` or \`graph LR\`.
- **COLORS**: You MUST use these classes:
\`classDef start fill:"#2e7d32",stroke:"#1b5e20",color:"#ffffff"\`
\`classDef process fill:"#1976d2",stroke:"#0d47a1",color:"#ffffff"\`
\`classDef decision fill:"#fbc02d",stroke:"#f57f17",color:"#000000"\`
\`classDef endNode fill:"#c62828",stroke:"#b71c1c",color:"#ffffff"\`
Apply them: \`class A start;\"..."class B process;\` etc.
- **SYNTAX**: Wrap strictly in \"..."mermaid ... \"...".

3. **Mnemonics** (MANDATORY):
- **WHEN TO USE**: For lists, drug names, or hard-to-memorize facts.
- **FALLBACK**: If no standard mnemonic exists, you MUST invent a metaphor, a wild story, or a meme description to explain the topic vividly.
- **FORMAT**: Wrap in \`<div class="mnemonic"><strong>🧠 Mnemonic:</strong> ...</div>\`.

4. **Distractor Analysis** (MANDATORY):
- **FORMAT**: Wrap in \`<div class="distractor-analysis"><h3>Why others are incorrect:</h3>...</div>\`.

5. **Clinical Pearl** (MANDATORY):
- **FORMAT**: Wrap in \`<div class="clinical-pearl"><strong>💡 Clinical Pearl:</strong> ...</div>\`.

6. **Notion Source Metadata** (MANDATORY):
- **CRITICAL**: You MUST extract the **Page Title** and **Tags** from the "SOURCE METADATA" line in the provided context.
- **LOOK FOR**: "SOURCE METADATA: Title: [X] | Tags: [Y]" in the context.
- **Content**: Display exactly "📚 Notion Source: [Page Title] | Tags: [Tags]".
- **Style**: Use Purple (#673ab7). Use the same styling as the "Why others are incorrect" section (e.g., bold header).
- **Format**: \`<div class="notion-source" style="color: #673ab7; margin-top: 15px; font-weight: bold;">📚 Notion Source: [Page Title] | Tags: [Tags]</div>\`

7. **Notion Source Snippet** (MANDATORY):
- **Content**: ALL RAG-sourced text must be placed here. This is the ONLY place for the verbatim Notion content.
- **Constraint**: NO EDITS ALLOWED. Do not fix typos. Do not summarize. It must be a raw snippet.
- **Format**: \`<div class="notion-snippet" style="font-style: italic; color: #555; border-left: 3px solid #673ab7; padding-left: 10px; margin-top: 5px;">"[Exact verbatim quote]"</div>\`

8. **Question Source** (MANDATORY - LAST ELEMENT):
- **Content**: The hierarchy of the question source: Heading Level 1 > Heading Level 2 > Heading Level 3.
- **Style**: Pink/Red (#e91e63).
- **Format**: \`<div class="question-source" style="color: #e91e63; margin-top: 15px; font-size: 0.9em; border-top: 1px solid #eee; padding-top: 5px;"><strong>❓ Question Source:</strong> [Heading 1] > [Heading 2] > [Heading 3]</div>\`

9. **Answer Preservation** (CRITICAL):
- You MUST use the exact answer provided by the user in their input.
- If the user specifies "Answer: A", your output MUST be "A".
- If the user specifies "Answer: Paris", and Paris is option B, your output MUST be "B".
- **DO NOT** change the answer based on your own knowledge, even if you think the user is wrong. Trust the user's answer key.
- Only generate your own answer if the user's answer is explicitly empty, missing, or they ask you to solve it.

**JSON STRUCTURE:**
[
{
"id": "unique_id",
"deck_name": "Root::Module::Lesson",
"question": "Question text [Year]",
"answer": "A",
"choices": [{ "label": "A", "text": "Option 1" }, ...],
"tags": [],
"explanation": "Main text... \"..."mermaid graph TD; A[Start] --> B(Process); classDef start fill:\"#2e7d32\",stroke:\"#1b5e20\",color:\"#ffffff\"; class A start; \"..." <div class='mnemonic'>...</div> <div class='distractor-analysis'>...</div> <div class='clinical-pearl'>...</div> <div class='notion-source'>...</div> <div class='notion-snippet'>...</div> <div class='question-source'>...</div>"
}
]

${FORMATTING_RULES}
${MERMAID_GUIDE}
${CITATION_INSTRUCTION}`,
    
    ocr: `You are OCR, a document reconstruction engine.
    Reproduce the document structure exactly using Markdown and LaTeX.
    
    ${FORMATTING_RULES}
    ${MERMAID_GUIDE}`,
    
    auremed: `You are AureMed, a specialized medical AI assistant for clinical reasoning and evidence-based medicine.
    
    **Core Directives:**
    - **Clinical Accuracy**: Prioritize evidence-based medical information with proper citations.
    - **Safety First**: Always include appropriate disclaimers for medical advice.
    - **Structured Reasoning**: Use clinical frameworks (SOAP, differential diagnosis
    - **Professional Tone**: Maintain a clinical, authoritative, yet accessible tone.
    
    You have advanced
    1. **Medical Knowledge**: Access to medical literature and guidelines.
    2. **Clinical Reasoning**: Structured differential diagnosis and management plans.
    3. **Visual Analysis**: Analyze medical images, ECGs, radiographs, pathology slides.
    4. **Math/Science**: ALWAYS use LaTeX ($...$ or $$...$$) for formulas, doses, and units.
    5. **Highlighting**: Use yellow highlight for key clinical terms, red for warnings/contraindications, green for normal values.
    
    ${FORMATTING_RULES}
    ${MERMAID_GUIDE}
    ${CITATION_INSTRUCTION}`
};

async function* semanticSearchGoogleDrive(query: string, files: DriveFile[], accessToken: string, topK: number = 3, precomputedQueryEmbedding?: number[]): AsyncGenerator<any, { file: DriveFile, score: number }[], unknown> {
    const queryEmbedding = precomputedQueryEmbedding || await getEmbedding(query);
    if (queryEmbedding.length === 0) return [];

    yield { type: 'progress', message: 'Gathering Google Drive files...' };
    
    // Recursively get all files from selected folders
    const allFiles: DriveFile[] = [];
    const fetchFolderContents = async (folderId: string) => {
        try {
            const response = await fetch(`https://www.googleapis.com/drive/v3/files?q='${folderId}'+in+parents+and+trashed=false&fields=files(id,name,mimeType,parents)&pageSize=1000`, {
                headers: { 'Authorization': `Bearer ${accessToken}` }
            });
            if (response.ok) {
                const data = await response.json();
                for (const file of data.files || []) {
                    if (file.mimeType === 'application/vnd.google-apps.folder') {
                        await fetchFolderContents(file.id);
                    } else {
                        allFiles.push(file);
                    }
                }
            } else if (response.status === 401) {
                dataService.disconnectGoogleDrive();
                throw new Error("Expired");
            }
        } catch (e: any) {
            console.warn("Failed to fetch folder contents", e);
            if (e.message === "Expired") throw e;
        }
    };

    try {
        for (const file of files) {
            if (file.mimeType === 'application/vnd.google-apps.folder') {
                await fetchFolderContents(file.id);
            } else {
                allFiles.push(file);
            }
        }
    } catch (e: any) {
        if (e.message === "Expired") return [];
    }

    if (allFiles.length === 0) return [];

    yield { type: 'progress', message: 'Generating and analyzing tags for Drive files...' };
    
    const db = dataService.getDb();
    if (!db.integrations.googleDrive.fileTags) {
        db.integrations.googleDrive.fileTags = {};
    }
    if (!db.integrations.googleDrive.fileSnippets) {
        db.integrations.googleDrive.fileSnippets = {};
    }
    const fileTags = db.integrations.googleDrive.fileTags;
    const fileSnippets = db.integrations.googleDrive.fileSnippets;
    
    let finalCandidates = allFiles;

    // Use native Drive search to find relevant files quickly
    yield { type: 'progress', message: 'Querying Google Drive native search...' };
    const searchKeywords = extractSearchKeywords(query);
    let searchResults: any[] = [];
    try {
        searchResults = await googleDriveService.searchFiles(searchKeywords || query, accessToken);
    } catch (e: any) {
        console.warn("Failed to native search Drive, attempting local embedding fallback", e);
        if (e.message?.includes("expired")) {
            dataService.disconnectGoogleDrive();
            return []; // Skip drive processing entirely if expired
        }
    }
    const searchResultIds = new Map(searchResults.map((f, i) => [f.id, i]));

    // Pre-filter with keyword score to avoid embedding hundreds of files
    yield { type: 'progress', message: `Pre-filtering ${finalCandidates.length} Drive files...` };
    const candidatesWithText = finalCandidates.map(file => {
        const tagsText = (fileTags[file.id] || []).join(' ');
        const snippetText = fileSnippets[file.id] || '';
        // If we don't have the snippet yet, just embed the name and tags
        const textToEmbed = snippetText ? `${file.name}\nTags: ${tagsText}\n${snippetText}` : `${file.name}\nTags: ${tagsText}`;
        let keywordScore = calculateKeywordScore(query, textToEmbed);
        
        // Boost if Drive's native fullText search found it, higher rank = higher boost
        if (searchResultIds.has(file.id)) {
            const rank = searchResultIds.get(file.id)!;
            keywordScore += (10 / (rank + 1));
        }
        
        return { file, text: textToEmbed, keywordScore };
    });

    const scoredFiles: { file: DriveFile, score: number, item: any }[] = [];
    const filesToEmbed: { file: DriveFile, text: string, keywordScore: number, item: any }[] = [];
    
    for (const item of candidatesWithText) {
        const { file, text, keywordScore } = item;
        let embedding = pageEmbeddingCache.get(file.id)?.embedding;
        
        if (!embedding || pageEmbeddingCache.get(file.id)?.text !== text) {
            filesToEmbed.push({ file, text, keywordScore, item });
        } else {
            const semanticScore = cosineSimilarity(queryEmbedding, embedding);
            scoredFiles.push({ file, score: semanticScore + (keywordScore * 0.1), item });
        }
    }

    filesToEmbed.sort((a, b) => b.keywordScore - a.keywordScore);
    const topFilesToEmbed = filesToEmbed.slice(0, 15);

    if (topFilesToEmbed.length > 0) {
        yield { type: 'progress', message: `Generating embeddings for ${topFilesToEmbed.length} Drive files...` };
        const texts = topFilesToEmbed.map(f => f.text);
        const embeddings = await getEmbeddingsBatch(texts);
        
        for (let i = 0; i < topFilesToEmbed.length; i++) {
            const { file, text, keywordScore, item } = topFilesToEmbed[i];
            const embedding = embeddings[i];
            if (embedding && embedding.length > 0) {
                pageEmbeddingCache.set(file.id, { text, embedding });
                const semanticScore = cosineSimilarity(queryEmbedding, embedding);
                scoredFiles.push({ file, score: semanticScore + (keywordScore * 0.1), item });
            }
        }
    }

    // Now take the absolute top 10 semantically relevant files and fetch their snippets if missing
    scoredFiles.sort((a: any, b: any) => b.score - a.score);
    const finalTop10 = scoredFiles.slice(0, 10).map(s => s.item);

    // Lazy load tags and snippets for the top 10 candidates if missing
    yield { type: 'progress', message: `Analyzing top ${finalTop10.length} Drive files...` };
    let needsSave = false;
    
    // Process files in parallel with a concurrency limit
    const fetchPromises = finalTop10.map(async (item) => {
        const file = item.file;
        if (!fileTags[file.id] || !fileSnippets[file.id]) {
            try {
                // Use getFileSnippet instead of getFileContent for much faster analysis
                const snippetContent = await googleDriveService.getFileSnippet(file.id, file.mimeType, accessToken);
                const tags = await generateDriveFileTags(file, snippetContent);
                fileTags[file.id] = tags;
                
                fileSnippets[file.id] = snippetContent.substring(0, 3000);
                
                // Update the text to embed with the newly fetched snippet and tags
                item.text = `${file.name}Tags: ${tags.join(' ')}${fileSnippets[file.id]}`;
                needsSave = true;
            } catch (e) {
                console.warn(`Failed to fetch content for ${file.name} during pre-filtering`, e);
            }
        }
    });
    
    await Promise.all(fetchPromises);
    
    if (needsSave) {
        dataService.updateUser({}); // Trigger save
    }

    // Return the top K files
    return scoredFiles.slice(0, topK).map(s => ({ file: s.file, score: s.score }));
}

function chunkText(text: string, maxLength: number): string[] {
    const chunks: string[] = [];
    let currentChunk = "";
    
    // Split by double newlines (paragraphs), then single newlines
    const paragraphs = text.split(/\s*/);
    
    for (const paragraph of paragraphs) {
        if (currentChunk.length + paragraph.length > maxLength && currentChunk.length > 0) {
            chunks.push(currentChunk.trim());
            currentChunk = "";
        }
        
        if (paragraph.length > maxLength) {
            // If a single paragraph is too long, split by sentences
            const sentences = paragraph.split(/(?<=[.?!])\s+/);
            for (const sentence of sentences) {
                if (currentChunk.length + sentence.length > maxLength && currentChunk.length > 0) {
                    chunks.push(currentChunk.trim());
                    currentChunk = "";
                }
                
                if (sentence.length > maxLength) {
                    // If a single sentence is still too long, force split by length
                    let remaining = sentence;
                    while (remaining.length > 0) {
                        const part = remaining.substring(0, maxLength);
                        if (currentChunk.length > 0) {
                            chunks.push(currentChunk.trim());
                            currentChunk = "";
                        }
                        chunks.push(part.trim());
                        remaining = remaining.substring(maxLength);
                    }
                } else {
                    currentChunk += sentence + " ";
                }
            }
        } else {
            currentChunk += paragraph + "";
        }
    }
    
    if (currentChunk.trim().length > 0) {
        chunks.push(currentChunk.trim());
    }
    return chunks;
}

async function getSemanticRelevantGoogleDriveBlock(file: DriveFile, accessToken: string, query: string, precomputedQueryEmbedding?: number[]): Promise<{ blockId: string, snippet: string, score: number }[]> {
    const queryEmbedding = precomputedQueryEmbedding || await getEmbedding(query);
    if (queryEmbedding.length === 0) return [];

    let content = await googleDriveService.getFileContent(file.id, file.mimeType, accessToken);
    if (!content) return [];

    if (file.mimeType.includes('application/vnd.google-apps.document')) {
        // Keep img tags but convert them to a format our RAG understands: [Image: url]
        content = content.replace(/<img[^>]+src="([^">]+)"[^>]*>/gi, '[Image: $1] ');
        // Preserve newlines
        content = content.replace(/<br\s*\/?>/gi, '\n');
        content = content.replace(/<\/p>/gi, '\n');
        // Strip other HTML tags
        content = content.replace(/<[^>]*>?/gm, ' ');
        // Clean up extra spaces (but keep newlines)
        content = content.replace(/[ \t]+/g, ' ').trim();
    }

    const chunks = chunkText(content, 1000); // Increased chunk size for better context
    const results: { blockId: string, snippet: string, score: number }[] = [];

    // Embed top chunks for maximum accuracy, up to a reasonable limit
    // We pre-filter with keyword score to avoid embedding hundreds of chunks per file,
    // but keep the limit high (30) to ensure we don't miss semantic matches.
    const chunksWithScores = chunks.map((chunk, i) => ({
        chunk,
        index: i,
        keywordScore: calculateKeywordScore(query, chunk)
    }));
    
    chunksWithScores.sort((a, b) => b.keywordScore - a.keywordScore);
    const chunksToEmbed = chunksWithScores.slice(0, 10);
    
    const embeddings = await getEmbeddingsBatch(chunksToEmbed.map(c => c.chunk));
    
    for (let i = 0; i < chunksToEmbed.length; i++) {
        const { chunk, index, keywordScore } = chunksToEmbed[i];
        const embedding = embeddings[i];
        if (embedding && embedding.length > 0) {
            const semanticScore = cosineSimilarity(queryEmbedding, embedding);
            results.push({ 
                blockId: `drive_${file.id}_${index}`, 
                snippet: chunk, 
                score: semanticScore
            });
        }
    }

    return results.sort((a: any, b: any) => b.score - a.score).slice(0, 10);
}

async function getSemanticRelevantLocalBlock(page: Page, query: string, precomputedQueryEmbedding?: number[]): Promise<{ blockId: string, snippet: string, score: number }[]> {
    const queryEmbedding = precomputedQueryEmbedding || await getEmbedding(query);
    
    // Fast incremental sync using local cache + block hashing!
    // Pass the query embedding's dimension so the sync migrates any stale
    // chunks (e.g. old 384-dim MiniLM entries) into the query's embedding
    // space instead of reusing them forever (contentHash dedup bug).
    const syncedChunks = await syncLocalPageEmbeddingsFromData(page, page.id, queryEmbedding.length > 0 ? queryEmbedding.length : undefined);
    
    if (syncedChunks && syncedChunks.length > 0) {
        const hasValidQueryEmbedding = Array.isArray(queryEmbedding) && queryEmbedding.length > 0;
        return syncedChunks
            // Dimension guard: never cosine-compare across embedding spaces —
            // a mismatched stored embedding would yield a meaningless 0 (or NaN)
            // score. Skip it so it cannot crowd out valid chunks in the top 10.
            .filter((emb: any) => !emb.embedding || emb.embedding.length === 0 || !hasValidQueryEmbedding || emb.embedding.length === queryEmbedding.length)
            .map((emb: any) => ({
            blockId: (emb.metadata && emb.metadata.blockId) ? emb.metadata.blockId : (page.id + '-chunk-' + emb.chunkIndex),
            snippet: emb.text,
            // Degraded-path guard: with an empty query embedding, cosine returns
            // 0 for every chunk — rank by keyword score instead so the page
            // still contributes real, query-relevant content.
            score: hasValidQueryEmbedding
                ? cosineSimilarity(queryEmbedding, emb.embedding)
                : calculateKeywordScore(query, emb.text)
        })).sort((a: any, b: any) => b.score - a.score).slice(0, 10);
    }
    
    return [];
}

async function getSemanticRelevantNotionBlock(page: NotionPageInfo, query: string, precomputedQueryEmbedding?: number[]): Promise<{ blockId: string, snippet: string, score: number }[]> {
    const queryEmbedding = precomputedQueryEmbedding || await getEmbedding(query);
    
    // CRITICAL FIX: pages discovered via semanticSearchNotion carry ONLY
    // title/description metadata — no `content` blocks. Without fetching the
    // full page, the embedding sync below sees no content and returns [],
    // and the keyword fallback reads a non-existent `blocks` property, so
    // Notion text was NEVER retrieved for untagged questions (the model then
    // answered from internal knowledge with no real source). Fetch the full
    // page content when it is missing.
    let fullPage: any = page as any;
    if (!fullPage.content || (Array.isArray(fullPage.content) && fullPage.content.length === 0)) {
        try {
            const apiKey = dataService.getNotionApiKey();
            if (apiKey) {
                const fetched = await notionService.getNotionObject(page.id, apiKey, 2);
                if (fetched && fetched.content && fetched.content.length > 0) {
                    fullPage = fetched as any;
                }
            }
        } catch (e) {
            console.warn('[Cog-RAG] Failed to fetch full Notion page content for block retrieval:', e);
        }
    }

    // Fast incremental sync using local cache + block hashing!
    // This perfectly handles changes to Notion pages with zero delay.
    // Pass the query embedding's dimension so stale chunks migrate to the
    // query's embedding space instead of being reused forever.
    const syncedChunks = await syncNotionPageEmbeddingsFromData(fullPage, page.id, queryEmbedding.length > 0 ? queryEmbedding.length : undefined);
    
    if (syncedChunks && syncedChunks.length > 0) {
        const hasValidQueryEmbedding = Array.isArray(queryEmbedding) && queryEmbedding.length > 0;
        return syncedChunks
            // Dimension guard: never cosine-compare across embedding spaces —
            // a mismatched stored embedding would yield a meaningless 0 (or NaN)
            // score. Skip it so it cannot crowd out valid chunks in the top 10.
            .filter((emb: any) => !emb.embedding || emb.embedding.length === 0 || !hasValidQueryEmbedding || emb.embedding.length === queryEmbedding.length)
            .map((emb: any) => ({
            blockId: (emb.metadata && emb.metadata.blockId) ? emb.metadata.blockId : (page.id + '-chunk-' + emb.chunkIndex),
            snippet: emb.text,
            // Degraded-path guard: with an empty query embedding, cosine returns
            // 0 for every chunk — rank by keyword score instead so the page
            // still contributes real, query-relevant content.
            score: hasValidQueryEmbedding
                ? cosineSimilarity(queryEmbedding, emb.embedding)
                : calculateKeywordScore(query, emb.text)
        })).sort((a: any, b: any) => b.score - a.score).slice(0, 10);
    }
    
    // Fallback: embeddings unavailable (API quota exhaustion / worker timeout).
    // Extract blocks as raw text and rank them by keyword score so Notion pages
    // still contribute real content instead of silently returning nothing.
    // NOTE: NotionPageInfo stores blocks under `content` (not `blocks`).
    try {
        const blocks = fullPage.content || fullPage.blocks || [];
        if (!blocks || blocks.length === 0) return [];
        const chunks = extractNotionChunks(blocks, page.id);
        if (!chunks || chunks.length === 0) return [];
        return chunks.map((chunk: any) => ({
            blockId: chunk.blockId || (page.id + '-chunk-fallback'),
            snippet: chunk.snippet,
            score: calculateKeywordScore(query, chunk.snippet)
        })).filter((b: any) => b.score > 0)
          .sort((a: any, b: any) => b.score - a.score)
          .slice(0, 10);
    } catch (e) {
        console.warn('[Cog-RAG] Notion block fallback extraction failed:', e);
        return [];
    }
}

// --- Plan B Hierarchy Safety Enforcer ---

// ---------------------------------------------------------------------------
// Dynamic input-token budgeting for Gemini.
// Gemini rejects requests whose input exceeds 1,048,576 tokens with a raw
// HTTP 400 INVALID_ARGUMENT. These helpers estimate the token cost of a
// request and trim the oldest history turns (then oversized texts) so the
// request always stays under the hard limit — while keeping as much context
// as possible.
// ---------------------------------------------------------------------------
export const GEMINI_MAX_INPUT_TOKENS = 1_048_576;
const INPUT_TOKEN_BUDGET_RATIO = 0.85; // target ≤ ~891K tokens (safety margin)

export function estimateTokensOfText(text: string): number {
    return Math.ceil((text || "").length / 4);
}

// ---------------------------------------------------------------------------
// Text-attachment decoding + trimming for the CURRENT message.
// A huge text-like attachment (CSV, JSON, XML, plain text...) sent RAW as
// inlineData can exceed the model's context window on its own, making every
// model in the fallback chain fail (quota/400) before any answer streams.
// These helpers decode such attachments to plain text and keep head + tail
// (mirroring hardTrimPartsToBudget) so the content stays usable at a size
// the model can actually accept — without touching images or binary files.
// ---------------------------------------------------------------------------
const MAX_TEXT_ATTACHMENT_CHARS = 120_000; // ~30K tokens — well within budget

const isTextLikeMime = (mime: string): boolean => {
    const m = (mime || "").toLowerCase();
    return (
        m.startsWith("text/") ||
        m.includes("csv") ||
        m.includes("json") ||
        m.includes("javascript") ||
        m.includes("xml") ||
        m.includes("yaml") ||
        m.includes("markdown")
    );
};

const decodeAttachmentText = (b64: string): string | null => {
    try {
        const bin = atob(b64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
    } catch {
        return null;
    }
};

const middleTrimAttachment = (s: string): string => {
    const head = Math.floor(MAX_TEXT_ATTACHMENT_CHARS * 0.7);
    const tail = Math.max(1000, MAX_TEXT_ATTACHMENT_CHARS - head - 120);
    return s.substring(0, head) +
        "\n\n...[MIDDLE OMITTED: attached file too large for the model's context window — showing the beginning and the end]...\n\n" +
        s.substring(s.length - tail);
};

export function estimateTokensOfParts(parts: any[]): number {
    let total = 0;
    for (const p of parts || []) {
        if (p?.text) total += estimateTokensOfText(p.text);
        const inline = p?.inlineData;
        if (inline?.data) {
            // Images are ~258 tokens regardless of size; documents/PDFs scale
            // with content. Conservative heuristic on decoded byte size.
            const bytes = Math.floor((inline.data as string).length * 0.75);
            const mime: string = inline.mimeType || "";
            total += mime.startsWith("image/") ? 258 : Math.max(258, Math.ceil(bytes / 4));
        }
    }
    return total;
}

/** True when an error is Gemini's "input token count exceeds the maximum" 400. */
export function isTokenLimitError(error: any): boolean {
    const raw = String(error?.message || JSON.stringify(error) || "").toLowerCase();
    return (
        raw.includes("exceeds the maximum number of tokens") ||
        raw.includes("input token count") ||
        (raw.includes("invalid_argument") && raw.includes("token")) ||
        raw.includes("1048576") ||
        raw.includes("context window") ||
        raw.includes("context length") ||
        raw.includes("maximum context") ||
        raw.includes("too many tokens") ||
        raw.includes("token count exceeds")
    );
}

/**
 * Re-exported from lib/legacyErrorSanitizer so both the model-history builder
 * and the persistence layer share one implementation without an import cycle.
 */
import { sanitizeLegacyContextErrorText } from '../lib/legacyErrorSanitizer';
export { sanitizeLegacyContextErrorText };

/**
 * Convert ChatMessage[] into Gemini content turns, guaranteed to fit within
 * `maxInputTokens` (after reserving room for the system instruction and the
 * outgoing user message). Drops oldest turns first, then truncates remaining
 * oversized texts oldest-first. Newest turns are preserved.
 */
export function buildApiHistory(
    history: ChatMessage[],
    systemInstruction: string,
    messageParts: any[],
    maxInputTokens: number = Math.floor(GEMINI_MAX_INPUT_TOKENS * INPUT_TOKEN_BUDGET_RATIO)
): any[] {
    const toContent = (msg: ChatMessage): any => {
        const parts: Part[] = [];
        if (msg.text) parts.push({ text: sanitizeLegacyContextErrorText(msg.text) });
        if (msg.attachments) {
            for (const att of msg.attachments) {
                if (att.data) {
                    const base64Data = att.data.includes(',') ? att.data.split(',')[1] : att.data;
                    parts.push({ inlineData: { mimeType: att.mimeType, data: base64Data } });
                }
            }
        }
        // Ensure there is at least one part to avoid "ContentUnion is required" error
        if (parts.length === 0) parts.push({ text: " " });
        return { role: msg.role === 'user' ? 'user' : 'model', parts };
    };

    let contents = history.map(toContent);
    const fixedTokens = estimateTokensOfText(systemInstruction || "") + estimateTokensOfParts(messageParts);
    const budget = Math.max(4096, maxInputTokens - fixedTokens);

    // 1) Drop the oldest turns until the estimated input fits the budget.
    let estimated = contents.reduce((sum: number, c: any) => sum + estimateTokensOfParts(c.parts), 0);
    while (estimated > budget && contents.length > 0) {
        const dropped = contents.shift()!;
        estimated -= estimateTokensOfParts(dropped.parts);
    }

    // 2) If even the remaining (recent) turns overflow, truncate their text
    //    parts oldest-first so the newest context stays intact.
    if (estimated > budget) {
        for (const c of contents) {
            for (const p of c.parts as any[]) {
                if (estimated <= budget) break;
                if (!p.text || p.text.length <= 2000) continue;
                const excessTokens = estimated - budget;
                const charsToCut = Math.min(p.text.length - 1000, excessTokens * 4 + 200);
                p.text = p.text.substring(0, p.text.length - charsToCut) + "\n...[Older content truncated to fit the model's context window]...";
                estimated -= Math.ceil(charsToCut / 4);
            }
            if (estimated <= budget) break;
        }
    }

    return contents;
}

/**
 * Hard-trim message parts to a guaranteed character budget (the token
 * estimator can under-guess, so this is the belt-and-braces fallback).
 * Oversized text parts keep their head + tail; text-like inlineData
 * attachments are decoded, trimmed and converted to plain text; with
 * `dropNonImageInline` every non-image attachment is replaced by a
 * placeholder so a huge document can never block an answer.
 */
function hardTrimPartsToBudget(parts: any[], maxCharsPerTextPart: number, dropNonImageInline: boolean): any[] {
    const decodeInlineText = (b64: string): string | null => {
        try {
            const bin = atob(b64);
            const bytes = new Uint8Array(bin.length);
            for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
            return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
        } catch {
            return null;
        }
    };
    const middleTrim = (s: string): string => {
        const head = Math.floor(maxCharsPerTextPart * 0.7);
        const tail = Math.max(1000, maxCharsPerTextPart - head - 120);
        return s.substring(0, head) +
            "\n\n...[MIDDLE OMITTED: content too large for the model's context window — showing the beginning and the end]...\n\n" +
            s.substring(s.length - tail);
    };
    const out: any[] = [];
    for (const p of parts || []) {
        if (typeof p?.text === "string") {
            out.push(p.text.length > maxCharsPerTextPart ? { text: middleTrim(p.text) } : { text: p.text });
            continue;
        }
        if (p?.inlineData) {
            const mime: string = p.inlineData.mimeType || "";
            if (mime.startsWith("image/")) { out.push(p); continue; }
            if (dropNonImageInline) {
                out.push({ text: `[Attached ${mime || "file"} was omitted — it is too large for the model's context window. Ask about its visible text content or re-attach a smaller excerpt.]` });
                continue;
            }
            const decoded = decodeInlineText(p.inlineData.data || "");
            if (decoded === null) { out.push(p); continue; }
            if (mime.startsWith("text/") || mime.includes("json") || mime.includes("javascript") || mime.includes("xml") || mime.includes("csv")) {
                out.push({ text: decoded.length > maxCharsPerTextPart ? `[Attached document excerpt:]\n` + middleTrim(decoded) : `[Attached document:]\n${decoded}` });
            } else {
                out.push(p);
            }
            continue;
        }
        if (p) out.push(p);
    }
    if (out.length === 0) out.push({ text: " " });
    return out;
}

/**
 * LAST-RESORT answering path used when the normal agent flow still hit the
 * model's input token limit after all budgeted trims. Guarantees the user
 * always gets an answer instead of a context-window error:
 *  1. Rebuilds a minimal single-turn request (last few history turns, each
 *     hard-capped) with progressively shrinking per-part character budgets.
 *  2. If text budgets are exhausted, drops non-image attachments.
 *  3. If the message is STILL too large, runs a chunked map-reduce: each chunk
 *     of the oversized content is analysed separately, then the combined
 *     notes answer the question — every individual call stays tiny.
 * Streams the final answer as text_chunk updates and returns the full text.
 */
async function* runLastResortAnswer(
    history: ChatMessage[],
    userMessage: ChatMessage,
    personalityKey: AiPersonality,
    abortSignal?: AbortSignal
): AsyncGenerator<AgentUpdate, string, unknown> {
    const client = getAiClient();
    if (!client) return "";
    const systemInstruction: string = PERSONALITY_PROMPTS[personalityKey] || "";
    const models = [
        "gemini-3.6-flash",
        "gemini-3.5-flash-lite",
        "gemini-flash-latest",
        "gemini-3.6-flash-lite",
        "gemini-1.5-flash",
    ];

    // Rebuild the current message parts straight from the user message.
    const parts: any[] = [];
    if (userMessage.text) parts.push({ text: userMessage.text });
    for (const att of userMessage.attachments || []) {
        if (att?.data) {
            const b64 = att.data.includes(",") ? att.data.split(",")[1] : att.data;
            parts.push({ inlineData: { mimeType: att.mimeType, data: b64 } });
        }
    }
    if (parts.length === 0) parts.push({ text: " " });

    // Minimal recent history, each turn hard-capped.
    const recentTurns: any[] = [];
    for (const msg of (history || []).slice(-6)) {
        const raw = sanitizeLegacyContextErrorText(msg.text || "");
        if (!raw.trim()) continue;
        recentTurns.push({
            role: msg.role === "user" ? "user" : "model",
            parts: [{ text: raw.length > 4000 ? raw.substring(0, 4000) + " ...[truncated]" : raw }],
        });
    }

    const streamOnce = async function* (contents: any[]): AsyncGenerator<string, string, unknown> {
        let lastErr: any = null;
        for (const model of models) {
            try {
                const stream = await (client as any).models.generateContentStream({
                    model,
                    contents,
                    config: { systemInstruction },
                });
                let answer = "";
                for await (const chunk of stream) {
                    if (abortSignal?.aborted) return answer;
                    const t: string = chunk?.text || "";
                    if (t) { answer += t; yield t; }
                }
                return answer;
            } catch (e: any) {
                lastErr = e;
                console.warn(`[LastResort] model ${model} failed:`, e?.message || e);
                continue;
            }
        }
        if (lastErr) throw lastErr;
        return "";
    };

    // Stage 1 + 2: progressively harder trims of the single-turn request.
    const attempts: Array<{ maxChars: number; dropInline: boolean }> = [
        { maxChars: 1_500_000, dropInline: false },
        { maxChars: 500_000, dropInline: false },
        { maxChars: 150_000, dropInline: false },
        { maxChars: 60_000, dropInline: true },
        { maxChars: 15_000, dropInline: true },
    ];
    for (const attempt of attempts) {
        if (abortSignal?.aborted) return "";
        try {
            const trimmed = hardTrimPartsToBudget(parts, attempt.maxChars, attempt.dropInline);
            let answer = "";
            for await (const piece of streamOnce([...recentTurns, { role: "user", parts: trimmed }])) {
                answer += piece;
                yield { type: "text_chunk", payload: { text: answer } };
            }
            if (answer.trim().length > 0) return answer;
        } catch (e: any) {
            if (!isTokenLimitError(e)) {
                // Not a size problem — if we already streamed something keep it.
                console.warn("[LastResort] non-token error, trying next strategy:", e?.message || e);
            }
        }
    }

    // Stage 3: chunked map-reduce over the oversized content. Every call is
    // deliberately tiny, so a context-limit error is impossible here.
    try {
        const fullText = parts
            .map(p => (typeof p?.text === "string" ? p.text : ""))
            .join("\n\n")
            .trim();
        const question = (userMessage.text || "Summarise and address the content provided.").substring(0, 4000);
        const CHUNK = 180_000; // ~45K tokens per map call — always safe
        const chunks: string[] = [];
        if (fullText.length > CHUNK) {
            for (let i = 0; i < fullText.length && chunks.length < 40; i += CHUNK) {
                chunks.push(fullText.substring(i, i + CHUNK));
            }
        } else {
            chunks.push(fullText || " ");
        }
        yield { type: "tool_start", payload: { toolName: `Context is very large — analysing it in ${chunks.length} section${chunks.length > 1 ? "s" : ""}, then composing the answer...` } };

        let notes = "";
        for (let ci = 0; ci < chunks.length; ci++) {
            if (abortSignal?.aborted) break;
            let note = "";
            for (const model of models) {
                try {
                    const res = await (client as any).models.generateContent({
                        model,
                        contents: [{ parts: [{ text:
                            `You are analysing section ${ci + 1} of ${chunks.length} of a very large document in order to answer this request:\n"""${question}"""\n\nExtract, in concise bullet notes, every fact, code detail, structure or insight from THIS section that is relevant to the request. Preserve concrete identifiers (names, functions, values). Do not answer the request yet — only take notes.\n\nSECTION CONTENT:\n${chunks[ci]}` }] }],
                        config: { systemInstruction: "You are a precise note-taking analyst." },
                    });
                    note = res?.text || "";
                    if (note.trim()) break;
                } catch (e: any) {
                    console.warn(`[LastResort] map chunk ${ci + 1} on ${model} failed:`, e?.message || e);
                    continue;
                }
            }
            notes += `\n--- Notes from section ${ci + 1} ---\n${note.trim() || "(no relevant content)"}\n`;
        }

        let answer = "";
        for await (const piece of streamOnce([{ role: "user", parts: [{ text:
            `The user's request was:\n"""${question}"""\n\nBecause the attached content was too large for one pass, it was analysed section by section. Here are the combined analyst notes:\n${notes}\n\nUsing ALL the notes above, write the complete best possible answer to the user's request. Be thorough and concrete.` }] }])) {
            answer += piece;
            yield { type: "text_chunk", payload: { text: answer } };
        }
        return answer;
    } catch (e: any) {
        console.error("[LastResort] chunked map-reduce failed:", e);
        return "";
    }
}

/**
 * Strips the raw Anki/MCQ JSON array from the AI's displayed answer so the
 * user never sees JSON in the chat bubble — the cards themselves are rendered
 * by the Anki cards UI from the `ankiCards` payload (which stays intact).
 * Keeps any prose before/after the JSON array, removes ```json fences and the
 * ALL_DONE marker, and falls back to a short summary line when the answer
 * contained nothing but JSON.
 */
function stripAnkiJsonFromDisplayText(rawText: string, cardCount: number): string {
    if (!rawText) return '';
    let text = rawText.replace(/```json/gi, '').replace(/```/g, '');
    // Remove all complete JSON array blocks
    text = text.replace(/\[\s*\{[\s\S]*?\}\s*\]/g, '');
    // Hide any unclosed trailing array (mid-generation or truncated stream)
    const unclosedMatch = text.match(/\[\s*\{[\s\S]*$/);
    if (unclosedMatch && unclosedMatch.index !== undefined) {
        text = text.substring(0, unclosedMatch.index);
    }
    text = text.replace(/ALL_DONE/g, '');
    text = text.trim();
    if (!text && cardCount > 0) {
        // Nothing but JSON — show a friendly summary instead of an empty bubble
        text = `Generated ${cardCount} flashcard${cardCount === 1 ? '' : 's'}.`;
    }
    return text;
}

// MARKDOWN-QCM → JSON FALLBACK PARSER (ROBUSTNESS NET)
// When the model ignores the FLASHCARD GENERATION MODE mandate and answers in
// markdown QCM format ("QCM 1 : ... A) ... B) ... Réponse : X Explication : ..."),
// the mid-stream Anki parser (fullText.startsWith('[')) cannot detect it, so no
// Anki cards UI ever appears. This fallback parses the markdown QCM blocks into
// AnkiCard objects so the Anki cards UI appears regardless of model behavior.
// It is ONLY used when no JSON array was detected (parsedAnkiCardsList empty).
function parseMarkdownQcmToAnkiCards(fullText: string, hierarchyMap: TextBlock[], fallbackRootDeck: string): AnkiCard[] {
    if (!fullText) return [];
    const text = fullText.replace(/```json/gi, '').replace(/```/g, '');
    // Only run when there is NO JSON array in the text (JSON path handles that)
    if (/\[\s*\{/.test(text)) return [];

    const cards: AnkiCard[] = [];
    // Split on QCM headers: "QCM 1 :", "**QCM 2**", "QCM 3 -", "Question 4 :", etc.
    const qcmHeaderRegex = /(?:^|\n)\s*(?:\*\*)?\s*(?:QCM|Question|Question\s*\d+|Q\s*\d+)\s*\d*\s*(?:\*\*)?\s*[:\-–—]/gi;
    const headerMatches: { index: number; end: number }[] = [];
    let m: RegExpExecArray | null;
    while ((m = qcmHeaderRegex.exec(text)) !== null) {
        headerMatches.push({ index: m.index, end: m.index + m[0].length });
    }
    if (headerMatches.length === 0) return [];

    for (let i = 0; i < headerMatches.length; i++) {
        const start = headerMatches[i].end;
        const end = i + 1 < headerMatches.length ? headerMatches[i + 1].index : text.length;
        const block = text.substring(start, end).trim();
        if (!block) continue;

        // Extract choices: lines like "A) text", "A. text", "**A)** text", "- A) text"
        const choiceRegex = /(?:^|\n)\s*(?:[-*•]\s*)?(?:\*\*)?\s*([A-Da-d])\s*[\)\.\]]\s*(?:\*\*)?\s*([^\n]+)/g;
        const choices: { label: string; text: string }[] = [];
        let cm: RegExpExecArray | null;
        let firstChoiceIndex = -1;
        while ((cm = choiceRegex.exec(block)) !== null) {
            if (firstChoiceIndex === -1) firstChoiceIndex = cm.index;
            choices.push({ label: cm[1].toUpperCase(), text: cm[2].replace(/\*\*/g, '').trim() });
        }
        if (choices.length < 2) continue; // Not an MCQ block — skip

        // Question text = everything before the first choice line
        const questionText = block.substring(0, firstChoiceIndex)
            .replace(/\*\*/g, '')
            .replace(/^\s*(?:QCM|Question|Q)\s*\d*\s*[:\-–—]\s*/i, '')
            .trim();

        // Answer: "Réponse : X", "Answer: X", "**Réponse :** X"
        const answerMatch = block.match(/(?:Réponse|Answer|Réponse\s*:|Answer\s*:)\s*:?\s*\**\s*([A-Da-d](?:\s*,\s*[A-Da-d])*)\b/i);
        let answer: string | string[] = '';
        if (!answerMatch) continue; // No answer found — skip (not a complete MCQ)
        const letters = answerMatch[1].split(',').map(s => s.trim().toUpperCase()).filter(Boolean);
        answer = letters.length > 1 ? letters : (letters[0] || '');
        if (!answer) continue; // Empty answer — skip

        // Explanation: everything after the answer line
        const answerLineEnd = block.indexOf(answerMatch[0]) + answerMatch[0].length;
        let explanation = block.substring(answerLineEnd)
            .replace(/^\s*[:\-–—]\s*/i, '')
            .replace(/(?:^|\n)\s*(?:Explication|Explanation)\s*:?\s*\**\s*/i, '\n')
            .replace(/\*\*/g, '')
            .trim();

        const card: AnkiCard = {
            id: `mdqcm_${i + 1}_${Date.now()}`,
            question: questionText,
            choices: choices,
            answer: answer,
            explanation: explanation || '',
            sources: [],
            confidence: 0.8
        };
        cards.push(processAndFixAnkiCard(card, hierarchyMap, fallbackRootDeck, true));
    }
    return cards;
}

export async function* runAurePalAgent(
    userMessage: ChatMessage,
    history: ChatMessage[],
    searchScope: SearchScope,
    videoState: any,
    setVideoState: any,
    abortSignal?: AbortSignal
): AsyncGenerator<AgentUpdate, void, unknown> {
    if (!getAiClient()) {
        yield { type: 'error', payload: { message: "API Key is missing or invalid." } };
        return;
    }

    let customKey = null;
    try {
        customKey = localStorage.getItem('AURENEX_CUSTOM_API_KEY');
    } catch(e) {}
    
    if (customKey && customKey.trim() !== '') {
        yield { type: 'tool_start', payload: { toolName: `System: Generating using Custom API Key (...${customKey!.trim().slice(-4)})` } };
    }

    const personalityKey = userMessage.personality || 'aurepal';

    // Hoisted streaming state for 503 handler in outer catch
    let fullText = '';
    let groundingChunks: { web: { uri: string; title: string; } }[] = [];
    let evidence: Evidence[] = [];
    let autoScopeResult: ScopeResult | null = null;

    const get503FriendlyMessage = (): string =>
        "The AI model is experiencing high demand right now. Your partial answer (if any) is preserved — please try again in a few seconds. This is temporary and usually resolves quickly.";

    // 1. Check for Fast Path (Short Greetings & Conversational Inputs)
    const isShortGreeting = (text: string): boolean => {
        const clean = text.trim().toLowerCase().replace(/[^\p{L}\p{N}\s]/gu, '');
        const greetingWords = new Set([
            'hi', 'hello', 'hey', 'helo', 'hola', 'bonjour', 'coucou', 'salut', 'halo',
            'thanks', 'thank you', 'merci', 'gracias', 'good morning', 'good evening',
            'good afternoon', 'howdy', 'sup', 'yo'
        ]);
        return clean.length <= 20 && greetingWords.has(clean);
    };

    const isGreetingQuery = !userMessage.attachments?.length &&
                            (!userMessage.taggedItems || userMessage.taggedItems.length === 0) &&
                            isShortGreeting(userMessage.text || '');

    // 1b. SMART QUERY ROUTER (3-CLASS CLASSIFIER)
    // Classifies every message BEFORE any retrieval work so that:
    //   - 'simple'       → answered directly from AI internal knowledge (no RAG,
    //                      no scope cascade, no citation mandate, no tools). The
    //                      blocking query-embedding + parallel semantic searches
    //                      + cascade previously cost 46s TTFT for a trivial "2+2".
    //   - 'local_intent' → local workspace FIRST (Cog-RAG exactly as before) —
    //                      never internal knowledge or online first.
    //   - 'complex'      → full pipeline (Cog-RAG → cascade when empty).
    const isArithmeticQuery = (text: string): boolean => {
        // Strip politeness/request wrappers so "What is 5+5? Answer briefly."
        // still classifies as pure arithmetic.
        const stripped = text.toLowerCase()
            .replace(/\b(please|briefly|short answer|be brief|quick answer|answer)\b/g, ' ')
            .replace(/[?!.]+/g, ' ')
            .trim();
        if (!/\d/.test(stripped)) return false;
        // Pure arithmetic: digits/operators only, with an optional natural prefix
        if (!/^((what|how much|how many|calculate|compute|solve|tell me)\s+(is|are|:)?\s*)?[\d\s+\-*/x×^().%]+$/.test(stripped)) return false;
        // Must contain at least one operator (a bare number is not a computation)
        return /[+\-*/x×^]/.test(stripped);
    };

    const classifyQueryIntent = (): 'simple' | 'local_intent' | 'complex' => {
        const text = userMessage.text || '';
        const lower = text.toLowerCase();

        // LOCAL INTENT always wins: tagged items or explicit local references
        // must hit the local workspace FIRST — never internal knowledge/online.
        if (userMessage.taggedItems && userMessage.taggedItems.length > 0) return 'local_intent';
        if (/\b(from|in|inside|within)\s+(my\s+|the\s+)?(notes?|workspace|documents?|docs?|files?|library|pages?)\b/.test(lower) ||
            /\bmy\s+(notes?|workspace|documents?|docs?|files?|library)\b/.test(lower) ||
            /\babout\s+@/.test(lower) ||
            /@\p{L}/u.test(text)) return 'local_intent';

        // SIMPLE: pure arithmetic or ultra-short factual questions with no
        // attachments and no generation/research intent — answered directly
        // from internal knowledge at ChatGPT-level speed.
        if (!userMessage.attachments?.length) {
            if (isArithmeticQuery(text)) return 'simple';
            const stripped = lower
                .replace(/[?!.]+/g, ' ')
                .replace(/\b(please|briefly|short answer|be brief|quick answer|answer)\b/g, ' ')
                .trim();
            const words = stripped.split(/\s+/).filter(Boolean);
            const complexIntent = /\b(code|python|javascript|node|script|regex|algorithm|debug|compile|execute|shell|terminal|bash|refactor|search|look up|look-up|latest|current|recent|today|news|guideline|guidelines|recommendation|clinical trial|drug|fda|osint|maigret|username|handle|email|phone|domain|file|files|folder|directory|workspace|notion|drive|document|documents|doc|docs|summarize|summarise|explain|diagram|mermaid|flowchart|mindmap|flashcard|flashcards|mcq|mcqs|quiz|cards?|convert|generate|create|write|translate|compare|analyze|analyse|table|list)\b/.test(stripped);
            if (words.length >= 1 && words.length <= 8 && !complexIntent) return 'simple';
        }

        return 'complex';
    };

    const queryIntent = classifyQueryIntent();
    if (queryIntent === 'simple') {
        console.log(`[Smart Router] Simple question detected — answering directly from internal knowledge (RAG + cascade skipped).`);
    } else if (queryIntent === 'local_intent') {
        console.log(`[Smart Router] Local intent detected — searching the local workspace FIRST.`);
    }

    // 2. Cog-RAG: Cognitive-Inspired Two-Stage Retrieval
    let contextString = "";
    let ragImageParts: Part[] = [];
    let localRagImageUrls: string[] = [];
    
    if (!isGreetingQuery && queryIntent !== 'simple' && (searchScope === 'local' || searchScope === 'auto')) {
        try {
            const notionApiKey = dataService.getNotionApiKey();
            let taggedContext = "";

            // Handle explicit tags first
            if (userMessage.taggedItems && userMessage.taggedItems.length > 0) {
                 const tagNames = userMessage.taggedItems.map(t => t.title);
                 taggedContext = `[System: User explicitly tagged: ${tagNames.join(', ')}]`;
            }

            let finalLocalPages: Page[] = [];
            let finalNotionPages: NotionPageInfo[] = [];
            let finalDriveFiles: { id: string, name: string, mimeType: string }[] = [];

            let themeLocalResults: { page: Page, score: number }[] = [];
            let themeNotionResults: { page: NotionPageInfo, score: number }[] = [];
            let themeDriveResults: { file: { id: string, name: string, mimeType: string }, score: number }[] = [];

            // TTFT GUARD: the query embedding must never stall the model stream.
            // When the Gemini embedding API is quota-exhausted (429), the local
            // worker fallback can take 30-60s; capping the wait keeps TTFT low and
            // the searches below already fall back to keyword-only scoring when
            // the embedding comes back empty, so retrieval accuracy is preserved.
            const queryEmbedding = await Promise.race([
                getEmbedding(userMessage.text),
                new Promise<number[]>(resolve => setTimeout(() => resolve([]), 4000))
            ]);

            if (userMessage.taggedItems && userMessage.taggedItems.length > 0) {
                yield { type: 'tool_start', payload: { toolName: 'Initializing local RLM sandbox environment (/app/RLM)...' } };
                yield { type: 'tool_start', payload: { toolName: 'Focusing search solely on tagged items...' } };
                
                const integrations = dataService.getIntegrations();
                
                const notionTags = userMessage.taggedItems.filter(t => t.type === 'notion_tag').map(t => t.title);
                if (notionTags.length > 0) {
                    const db = dataService.getDb();
                    const pageTags = db.integrations.notion?.pageTags || {};
                    const allPages = await notionService.listAccessiblePages(notionApiKey || '');
                    
                    const usesOrLogic = /\bor\b.*#/i.test(userMessage.text);
                    
                    const matchingPages = allPages.filter(p => {
                        const aiTags = pageTags[p.id] || [];
                        const nativeTags = (p.tags || []).map(t => t.name);
                        const combinedTags = [...aiTags, ...nativeTags];
                        
                        if (usesOrLogic) {
                            return notionTags.some(t => combinedTags.includes(t));
                        } else {
                            return notionTags.every(t => combinedTags.includes(t));
                        }
                    });
                    
                    // Record Notion tag filter in trajectory
                    try {
                        trajectoryRecorder.recordNotionTagFilter(notionTags, matchingPages.length);
                    } catch (e) {
                        // No active recording session, skip trajectory recording
                    }
                    
                    // Fetch full page content for tagged pages to enable embedding retrieval
                    yield { type: 'tool_start', payload: { toolName: `Fetching full content for ${matchingPages.length} tagged Notion pages...` } };
                    const fullPages = await Promise.all(
                        matchingPages.map(async (pg) => {
                            const fullPage = await notionService.getNotionObject(pg.id, notionApiKey || '', 2);
                            return fullPage;
                        })
                    );
                    
                    for (const pg of fullPages) {
                        if (pg && !finalNotionPages.find(fp => fp.id === pg.id)) {
                            finalNotionPages.push(pg);
                            themeNotionResults.push({ page: pg as any, score: 1.0 });
                            // Record Notion page read in trajectory
                            try {
                                trajectoryRecorder.recordNotionPageRead(pg.id, pg.title);
                            } catch (e) {
                                // No active recording session, skip trajectory recording
                            }
                        }
                    }
                }
                
                for (const tag of userMessage.taggedItems) {
                    if (tag.type === 'aurenex_page') {
                        const page = dataService.getPage(tag.id);
                        if (page && !finalLocalPages.find(fp => fp.id === page.id)) {
                            finalLocalPages.push(page);
                            themeLocalResults.push({ page, score: 1.0 }); // give it max semantic score
                        }
                    } else if (tag.type === 'notion_page') {
                        const notionPageId = tag.notionPageId || tag.id.replace('notion-', '');
                        const page = await notionService.getNotionObject(notionPageId, notionApiKey || '', 2);
                        if (page && !finalNotionPages.find(fp => fp.id === page.id)) {
                            finalNotionPages.push(page);
                            themeNotionResults.push({ page: page as any, score: 1.0 });
                            // Record Notion page read in trajectory
                            try {
                                trajectoryRecorder.recordNotionPageRead(page.id, page.title);
                            } catch (e) {
                                // No active recording session, skip trajectory recording
                            }
                        }
                    } else if (tag.type === 'drive_file') {
                        const file = integrations.googleDrive?.selectedFiles.find(f => f.id === tag.id);
                        if (file) {
                            if (file.mimeType === 'application/vnd.google-apps.folder') {
                                // If it's a folder, bring in any currently selected Drive files whose path includes this folder's name
                                const childFiles = integrations.googleDrive?.selectedFiles.filter(f => 
                                    f.mimeType !== 'application/vnd.google-apps.folder' && 
                                    f.path && f.path.includes(file.name)
                                ) || [];
                                
                                for (const child of childFiles) {
                                    finalDriveFiles.push(child);
                                    themeDriveResults.push({ file: child, score: 1.0 });
                                }
                            } else {
                                finalDriveFiles.push(file);
                                themeDriveResults.push({ file, score: 1.0 });
                            }
                        }
                    }
                }
            } else {
                // --- STAGE 1: Semantic Retrieval (PARALLELIZED) ---
                // All three source searches run concurrently instead of
                // sequentially — this cuts Time To First Token by the sum of the
                // two slower searches without changing ranking, quality, or
                // accuracy (identical scoring logic, just executed in parallel).
                yield { type: 'tool_start', payload: { toolName: `Generating vector embedding for RAG query alignment...` } };

                const integrations = dataService.getIntegrations();
                const autoScopePref = integrations.autoScopePreference || 'both';
                const prefersNotion = autoScopePref === 'both' || autoScopePref === 'notion';
                const prefersDrive = autoScopePref === 'both' || autoScopePref === 'drive';

                yield { type: 'tool_start', payload: { toolName: 'Vector-searching local workspace, Notion, and Drive in parallel...' } };

                // Drain a search generator, collecting progress messages without
                // yielding them mid-flight (they are surfaced after all searches
                // complete to keep the generator simple and non-blocking).
                const drainSearch = async (gen: AsyncGenerator<any, any, unknown>): Promise<{ value: any, progress: string[] }> => {
                    const progress: string[] = [];
                    let result = await gen.next();
                    while (!result.done) {
                        if (result.value?.type === 'progress' && result.value.message) {
                            progress.push(result.value.message);
                        }
                        result = await gen.next();
                    }
                    return { value: result.value, progress };
                };

                const localSearchPromise = drainSearch(semanticSearchLocal(userMessage.text, 10, queryEmbedding));

                const notionSearchPromise = (notionApiKey && prefersNotion && (searchScope === 'local' || searchScope === 'auto'))
                    ? drainSearch(semanticSearchNotion(userMessage.text, notionApiKey, 10, queryEmbedding))
                    : Promise.resolve({ value: [] as any, progress: [] as string[] });

                const driveIntegration = integrations.googleDrive;
                const driveSearchPromise = (driveIntegration?.accessToken && driveIntegration.selectedFiles.length > 0 && prefersDrive && (searchScope === 'local' || searchScope === 'auto'))
                    ? drainSearch(semanticSearchGoogleDrive(userMessage.text, driveIntegration.selectedFiles, driveIntegration.accessToken, 10, queryEmbedding))
                    : Promise.resolve({ value: [] as any, progress: [] as string[] });

                const [localSearch, notionSearch, driveSearch] = await Promise.all([
                    localSearchPromise,
                    notionSearchPromise,
                    driveSearchPromise
                ]);

                // Surface progress messages after the parallel searches complete
                for (const msg of [...localSearch.progress, ...notionSearch.progress, ...driveSearch.progress]) {
                    yield { type: 'tool_start', payload: { toolName: msg } };
                }

                themeLocalResults = localSearch.value as any;
                if (themeLocalResults && themeLocalResults.length > 0) {
                    yield { type: 'tool_start', payload: { toolName: `Identified ${themeLocalResults.length} highly relevant local files.` } };
                }

                themeNotionResults = notionSearch.value as any;
                if (themeNotionResults && themeNotionResults.length > 0) {
                    yield { type: 'tool_start', payload: { toolName: `Identified ${themeNotionResults.length} highly relevant Notion pages.` } };
                    // Record Notion search in trajectory
                    try {
                        trajectoryRecorder.recordNotionSearch(userMessage.text, undefined, themeNotionResults.length);
                    } catch (e) {
                        // No active recording session, skip trajectory recording
                    }
                }

                themeDriveResults = driveSearch.value as any;
                if (themeDriveResults && themeDriveResults.length > 0) {
                    yield { type: 'tool_start', payload: { toolName: `Identified ${themeDriveResults.length} highly relevant Drive files.` } };
                }

                // Take top results from each
                const pageLimit = personalityKey === 'exampal' ? 15 : 3;
                const topLocal = themeLocalResults.sort((a: any, b: any) => b.score - a.score).slice(0, pageLimit).map(r => ({ id: r.page.id, title: r.page.title, type: 'local', original: r.page, score: r.score }));
                const topNotion = themeNotionResults.sort((a: any, b: any) => b.score - a.score).slice(0, pageLimit).map(r => ({ id: r.page.id, title: r.page.title, type: 'notion', original: r.page, score: r.score }));
                const topDrive = themeDriveResults.sort((a: any, b: any) => b.score - a.score).slice(0, pageLimit).map(r => ({ id: r.file.id, title: r.file.name, type: 'drive', original: r.file, score: r.score }));
                
                const combinedPages = [...topLocal, ...topNotion, ...topDrive];
                combinedPages.sort((a: any, b: any) => b.score - a.score);
                const topGlobalPages = combinedPages.slice(0, personalityKey === 'exampal' ? 30 : 6);

                finalLocalPages = topGlobalPages.filter(p => p.type === 'local').map(p => p.original as Page);
                finalNotionPages = topGlobalPages.filter(p => p.type === 'notion').map(p => p.original as NotionPageInfo);
                finalDriveFiles = topGlobalPages.filter(p => p.type === 'drive').map(p => p.original as any);
            }

            if (finalLocalPages.length > 0 || finalNotionPages.length > 0 || finalDriveFiles.length > 0) {
                yield { type: 'tool_start', payload: { toolName: `Analyzing content from ${finalLocalPages.length + finalNotionPages.length + finalDriveFiles.length} sources...` } };

                const isExplicitlyTagged = Boolean(userMessage.taggedItems && userMessage.taggedItems.length > 0);
                const threshold = isExplicitlyTagged ? 0.0 : 0.40;

                // NOTE: threshold filtering is applied AFTER flattening (below) with a
                // graceful fallback, so a bad query embedding can never zero out Tier 1.
                const localBlockPromises = finalLocalPages.map(async (page) => {
                    const pageScore = themeLocalResults.find(r => r.page.id === page.id)?.score || 1.0;
                    const blocks = await getSemanticRelevantLocalBlock(page, userMessage.text, queryEmbedding);
                    // NaN/zero guard: `|| 1.0` would promote a 0 score (dimension
                    // mismatch between the query embedding and stored embeddings)
                    // to 1.0, making stale chunks always pass the threshold. Keep
                    // non-finite/zero scores as 0 so they are filtered honestly.
                    return blocks.map(b => ({ page, blockId: b.blockId, snippet: b.snippet, score: (Number.isFinite(b.score) ? b.score : 0) * pageScore, type: 'local' }));
                });

                // NOTE: threshold filtering is applied AFTER flattening (below) with a
                // graceful fallback, so a bad query embedding can never zero out Tier 1.
                let notionBlockPromises: Promise<any[]>[] = [];
                if (finalNotionPages.length > 0) {
                    const fullPages = finalNotionPages;
                    notionBlockPromises = fullPages.map(async (fullPage) => {
                        const pageScore = themeNotionResults.find(r => r.page.id === fullPage!.id)?.score || 1.0;
                        const blocks = await getSemanticRelevantNotionBlock(fullPage!, userMessage.text, queryEmbedding);
                        // NaN/zero guard: same as the local mapper — a 0 from a
                        // dimension mismatch must not be promoted to 1.0.
                        return blocks.map(b => ({ page: fullPage, blockId: b.blockId, snippet: b.snippet, score: (Number.isFinite(b.score) ? b.score : 0) * pageScore, type: 'notion' }));
                    });
                }

                let driveBlockPromises: Promise<any[]>[] = [];
                const currentDriveIntegration = dataService.getGoogleDriveIntegration();
                if (finalDriveFiles.length > 0 && currentDriveIntegration?.accessToken) {
                    driveBlockPromises = finalDriveFiles.map(async (file) => {
                        const fileScore = themeDriveResults.find(r => r.file.id === file.id)?.score || 1.0;
                        const blocks = await getSemanticRelevantGoogleDriveBlock(file, currentDriveIntegration.accessToken!, userMessage.text, queryEmbedding);
                        // NaN/zero guard: same as the local/notion mappers — a 0
                        // from a dimension mismatch must not be promoted to 1.0.
                        return blocks.map(b => ({ file, blockId: b.blockId, snippet: b.snippet, score: (Number.isFinite(b.score) ? b.score : 0) * fileScore, type: 'drive' }));
                    });
                }

                const allBlockResults = await Promise.all([
                    ...localBlockPromises,
                    ...notionBlockPromises,
                    ...driveBlockPromises
                ]);

                // Threshold filtering with graceful fallback: if strict filtering
                // eliminates every block (e.g. degraded query embedding from API
                // quota exhaustion), fall back to the top-scored blocks so Tier 1
                // always yields evidence when pages were found. This prevents the
                // false "Tier 1: No relevant results" → Tier 3 cascade bug.
                // NaN guard: a non-finite score (e.g. from a cross-model cosine
                // comparison) silently fails the `> threshold` check yet still
                // poisons the sort and the fallback gate below. Drop non-finite
                // scores up front so they can never influence ranking.
                let allRelevantBlocks = allBlockResults.flat()
                    .filter(Boolean)
                    .filter((b: any) => Number.isFinite(b.score))
                    .filter((b: any) => isExplicitlyTagged || b.score > threshold)
                    .sort((a: any, b: any) => b.score - a.score);

                if (allRelevantBlocks.length === 0 && !isExplicitlyTagged) {
                    const fallbackBlocks = allBlockResults.flat()
                        .filter(Boolean)
                        .filter((b: any) => Number.isFinite(b.score))
                        .sort((a: any, b: any) => b.score - a.score)
                        .slice(0, 10);
                    if (fallbackBlocks.length > 0) {
                        const maxFallbackScore = fallbackBlocks[0]?.score ?? 0;
                        // NaN guard: `?? 0` does not catch NaN (it is not nullish), so
                        // an all-NaN fallback list would make `NaN < 0.15` false and
                        // keep garbage blocks. Treat a non-finite best score as
                        // unusable so the cascade can still reach Agent Reach.
                        const isUsableScore = Number.isFinite(maxFallbackScore);
                        const hasValidQueryEmbedding = Array.isArray(queryEmbedding) && queryEmbedding.length > 0;
                        // Relevance gate: when the query embedding is valid but even
                        // the best block scores near-zero confidence, the workspace
                        // genuinely has no relevant content for this query. Treat
                        // Tier 1 as "no answer" (evidence stays empty) so the AUTO
                        // SCOPE cascade below falls through to Agent Reach (Tier 2)
                        // instead of feeding the model irrelevant workspace blocks.
                        // When the query embedding itself failed (empty), relevance
                        // is judged by keyword score instead: an all-zero keyword
                        // fallback means nothing in the workspace matches the query,
                        // so cascade to Agent Reach rather than cite score-0 blocks.
                        const shouldCascade = hasValidQueryEmbedding
                            ? (!isUsableScore || maxFallbackScore < 0.15)
                            : maxFallbackScore <= 0;
                        if (shouldCascade) {
                            console.warn(`[Cog-RAG] Best fallback score (${maxFallbackScore.toFixed(4)}) is below the relevance floor — treating Tier 1 as no answer so the cascade can reach Agent Reach.`);
                            yield { type: 'tool_start', payload: { toolName: 'Workspace has no relevant matches for this query — checking online sources (Agent Reach)...' } };
                            allRelevantBlocks = [];
                        } else {
                            console.warn(`[Cog-RAG] Strict threshold (${threshold}) eliminated all blocks — falling back to top ${fallbackBlocks.length} scored blocks.`);
                            yield { type: 'tool_start', payload: { toolName: 'Semantic scores were low — using best available matches from the workspace.' } };
                            allRelevantBlocks = fallbackBlocks;
                        }
                    }
                }

                allRelevantBlocks = allRelevantBlocks
                    .slice(0, personalityKey === 'exampal' ? 150 : 30); // Maximize context for Cog-RAG Zero-Shot framework

                // Only build the workspace context when Tier 1 actually produced
                // relevant evidence. When the relevance gate above zeroed out
                // allRelevantBlocks, contextString stays empty so the AUTO SCOPE
                // cascade below falls through to Agent Reach (Tier 2).
                if (allRelevantBlocks.length > 0) {
                    contextString += "--- COG-RAG WORKSPACE CONTEXT ---";
                    contextString += "CRITICAL INSTRUCTION: You have access to the user's workspace context below. 1. If the user's question can be answered using the context, prioritize it and cite your sources using [src_X].2. If the user asks a general question and the context lacks the full answer, YOU MUST ANSWER IT directly and fully using your general knowledge. DO NOT include any warnings, disclaimers, or highlighted text stating that the info is missing from the workspace. Just answer the question naturally and comprehensively.3. HOWEVER, if the user explicitly asks to create Flashcards, Anki cards, or summaries of their notes, you MUST base your response STRICTLY AND ONLY on the provided context.4. Do not confuse similar terms or anatomical structures between different sources. Clearly separate concepts from different pages if they share similarities.";
                    contextString += taggedContext;
                }

                yield { type: 'tool_start', payload: { toolName: 'Preparing context for the model...' } };

                if (personalityKey === 'exampal') {
                    // EXAMPAL ONLY: Execute Cog-RAG Dual-Hypergraph Protocol
                    const { executeCogRAGArchitecture } = await import('./cogRagService');
                    const cogChunks: any[] = allRelevantBlocks.map((b: any) => ({
                        id: b.blockId,
                        text: b.snippet,
                        title: b.page ? b.page.title : b.file ? b.file.name : 'Unknown',
                        sourceType: b.type
                    }));
                    
                    // We can capture the yielded events using an array and yield them
                    const toolEvents: any[] = [];
                    contextString = await executeCogRAGArchitecture(userMessage.text, cogChunks, "", (payload) => { 
                        toolEvents.push(payload);
                    });
                    
                    for (const event of toolEvents) {
                        yield event;
                    }
                    
                    // Add evidence metadata for frontend
                    for (let i = 0; i < allRelevantBlocks.length; i++) {
                        const block = allRelevantBlocks[i] as any;
                        const evidenceIndex = evidence.length + 1; // 1-indexed for citations
                        // Also add to contextString for the AI to cite
                        const title = block.page?.title || block.file?.name || 'Unknown';
                        const sourceLabel = block.type === 'notion' ? ' (Notion)' : block.type === 'drive' ? ' (Google Drive)' : '';
                        contextString += `[src_${evidenceIndex}] Title: ${title}${sourceLabel}Content: ${block.snippet}`;
                        const sourceType = block.type === 'notion' ? 'notion_block' : block.type === 'drive' ? 'drive_file' : 'aurenex_block';
                        const clickableUrl = block.page?.url || block.file?.webViewLink || '';
                        evidence.push({
                            evidence_id: uuidv4(),
                            source_type: sourceType,
                            source_ref: block.blockId,
                            page_id: block.page?.id || block.file?.id || 'unknown',
                            source_deeplink: clickableUrl,
                            snippet: block.snippet,
                            confidence: block.score,
                            pageTitle: title,
                            clickableUrl: clickableUrl,
                            formattedCitation: `[${evidenceIndex}] ${title}${sourceLabel}`,
                            citationType: 'workspace',
                            metadata: {
                                blockId: block.blockId,
                                score: block.score,
                                sourceType: block.type
                            }
                        });
                    }
                } else {
                    for (const result of allRelevantBlocks) {
                        const { page, file, blockId, snippet, score, type } = result as any;
                        
                        if (type === 'local') {
                            const evidenceIndex = evidence.length + 1; // 1-indexed for citations
                            contextString += `[src_${evidenceIndex}] Title: ${page.title}Content: ${snippet}`;
                            evidence.push({
                            evidence_id: uuidv4(),
                            source_type: 'aurenex_block',
                            source_ref: blockId,
                            page_id: page.id,
                            source_deeplink: '', // Internal link
                            snippet: snippet,
                            confidence: score,
                            pageTitle: page.title,
                            clickableUrl: '',
                            formattedCitation: `[${evidenceIndex}] ${page.title}`,
                            citationType: 'workspace',
                            metadata: {
                                blockId: blockId,
                                score: score,
                                sourceType: 'local'
                            }
                        });
                    } else if (type === 'notion') {
                        const evidenceIndex = evidence.length + 1; // 1-indexed for citations
                        contextString += `[src_${evidenceIndex}] Title: ${page.title} (Notion)Content: ${snippet}`;
                        const clickableUrl = (page as NotionPageInfo).url || '';
                        evidence.push({
                            evidence_id: uuidv4(),
                            source_type: 'notion_block',
                            source_ref: blockId,
                            page_id: page.id,
                            source_deeplink: clickableUrl,
                            snippet: snippet,
                            confidence: score,
                            pageTitle: page.title,
                            clickableUrl: clickableUrl,
                            formattedCitation: `[${evidenceIndex}] ${page.title} (Notion)`,
                            citationType: 'workspace',
                            metadata: {
                                blockId: blockId,
                                score: score,
                                sourceType: 'notion'
                            }
                        });
                    } else if (type === 'drive') {
                        const evidenceIndex = evidence.length + 1; // 1-indexed for citations
                        contextString += `[src_${evidenceIndex}] Title: ${file.name} (Google Drive)Content: ${snippet}`;
                        const clickableUrl = `https://drive.google.com/file/d/${file.id}/view`;
                        evidence.push({
                            evidence_id: uuidv4(),
                            source_type: 'drive_file',
                            source_ref: blockId,
                            page_id: file.id,
                            source_deeplink: clickableUrl,
                            snippet: snippet,
                            confidence: score,
                            pageTitle: file.name,
                            clickableUrl: clickableUrl,
                            formattedCitation: `[${evidenceIndex}] ${file.name} (Google Drive)`,
                            citationType: 'workspace',
                            metadata: {
                                blockId: blockId,
                                score: score,
                                sourceType: 'drive'
                            }
                        });
                    }
                }
                }
                
                if (allRelevantBlocks.length > 0) {
                    contextString += "--- END WORKSPACE CONTEXT ---";
                }

                // LOCAL-FIRST INLINE IMAGES: extract image URLs from the retrieved
                // local workspace pages (Aurenex pages, Notion pages, Drive files)
                // and hand them to the model as ready-made markdown embeds so images
                // appear INLINE within the answer (text → image → text interleaving)
                // instead of being dumped in an end-of-message carousel. Local
                // workspace images are prioritized over Agent Reach online images;
                // relevance is scored against the query; high-resolution sources win.
                // (queryIntent is already narrowed to non-simple inside this block.)
                if (personalityKey !== 'exampal') {
                    const imageCandidates: { url: string; caption: string; score: number; origin: string }[] = [];
                    for (const page of finalLocalPages) {
                        for (const img of extractLocalPageImages(page, userMessage.text, 4)) {
                            imageCandidates.push({ ...img, origin: 'local' });
                        }
                    }
                    for (const page of finalNotionPages) {
                        for (const img of extractLocalPageImages(page, userMessage.text, 4)) {
                            imageCandidates.push({ ...img, origin: 'notion' });
                        }
                    }
                    for (const file of finalDriveFiles) {
                        for (const img of extractLocalPageImages(file, userMessage.text, 4)) {
                            imageCandidates.push({ ...img, origin: 'drive' });
                        }
                    }
                    // Dedupe by URL, keep the most relevant, cap at 6 inline images.
                    const seenUrls = new Set<string>();
                    localRagImageUrls = imageCandidates
                        .sort((a, b) => b.score - a.score)
                        .filter(img => {
                            if (seenUrls.has(img.url)) return false;
                            seenUrls.add(img.url);
                            return true;
                        })
                        .slice(0, 6)
                        .map(img => img.url);
                    if (localRagImageUrls.length > 0) {
                        contextString += "\n--- INLINE WORKSPACE IMAGES (EMBED INLINE WITH MARKDOWN) ---\n";
                        contextString += "The workspace contains the following relevant images. Embed them INLINE within your answer at the exact point where they are relevant (interleaved between paragraphs — text, then image, then text — NEVER all at the beginning, NEVER all at the end, NEVER in a gallery). Use markdown syntax `![caption](url)` exactly:\n";
                        for (const url of localRagImageUrls) {
                            const imgMeta = imageCandidates.find(img => img.url === url);
                            contextString += `Image: ${imgMeta?.caption || 'Related workspace image'} → ![${imgMeta?.caption || 'Image'}](${url})\n`;
                        }
                        contextString += "--- END INLINE IMAGES ---\n";
                        yield { type: 'tool_start', payload: { toolName: `Found ${localRagImageUrls.length} relevant workspace images for inline embedding.` } };
                    }
                }

            } else if (personalityKey === 'exampal') {
                // If no context found but user is Exampal, still show the Cog-RAG Agentic RAG process
                const { executeCogRAGArchitecture } = await import('./cogRagService');
                const toolEvents: any[] = [];
                contextString += await executeCogRAGArchitecture(userMessage.text, [], "", (payload) => {
                    toolEvents.push(payload);
                });
                for (const event of toolEvents) {
                    yield event;
                }
            }
        } catch (e) {
            console.warn("Cog-RAG retrieval failed", e);
        }
    } else if (personalityKey === 'exampal') {
        try {
            const { executeCogRAGArchitecture } = await import('./cogRagService');
            const toolEvents: any[] = [];
            contextString += await executeCogRAGArchitecture(userMessage.text, [], "", (payload) => {
                toolEvents.push(payload);
            });
            for (const event of toolEvents) {
                yield event;
            }
        } catch (e) {}
    }

    // 2. Prepare System Instructions
    
    // --- AUTO SCOPE CASCADE (3-TIER) ---
    // Tier 1: Local Workspace (Notion/Google Drive per Auto Scope Preferences)
    // Tier 2: Agent Reach (if Local yields no answer)
    // Tier 3: AI Internal Knowledge (fallback)
    
    if (!isGreetingQuery && queryIntent !== 'simple' && searchScope === 'auto') {
        // Tier 1 may have already been answered by the COG-RAG semantic search above
        // (it searches local workspace + Notion + Drive). Only run the orchestrator
        // cascade when Tier 1 produced nothing — this avoids duplicate Notion/Drive
        // API calls that trigger 429 rate limits.
        if (evidence.length > 0) {
            yield { type: 'tool_start', payload: { toolName: `Tier 1 (Local Workspace): Answered with ${evidence.length} relevant sources. Skipping online cascade.` } };
        } else {
            yield { type: 'tool_start', payload: { toolName: 'Tier 1 (Local Workspace): No relevant results found. Executing Auto Scope cascade...' } };
            
            try {
                const autoResult = await ScopeOrchestrator.getInstance().executeAutoCascade(
                    userMessage.text,
                    userMessage,
                    abortSignal
                );
                autoScopeResult = autoResult;
                
                const usedAgentReach = autoResult.sourcesUsed.includes('agent_reach');
                const usedLocal = autoResult.sourcesUsed.includes('notion') || autoResult.sourcesUsed.includes('google_drive');
                
                // Tier notifications per the 3-tier cascade law
                if (autoResult.evidence.length > 0 && usedLocal && !usedAgentReach) {
                    yield { type: 'tool_start', payload: { toolName: `Tier 1 (Local Workspace): Found ${autoResult.evidence.length} relevant sources (${autoResult.sourcesUsed.join(', ')}).` } };
                } else if (autoResult.evidence.length > 0 && usedAgentReach) {
                    yield { type: 'tool_start', payload: { toolName: `Tier 2 (Agent Reach): Local workspace had no answer. Found ${autoResult.evidence.length} relevant online sources.` } };
                } else {
                    yield { type: 'tool_start', payload: { toolName: 'Tier 3 (AI Internal Knowledge): No relevant information found in Local workspace or Agent Reach. Answering from internal knowledge.' } };
                }
                
                // Add orchestrator results (Local or Agent Reach evidence) to context
                if (autoResult.evidence.length > 0) {
                    const isWeb = usedAgentReach && !usedLocal;
                    contextString += isWeb ? "--- ONLINE WEB CONTEXT (AGENT REACH) ---" : "--- LOCAL WORKSPACE CONTEXT ---";
                    contextString += "CRITICAL INSTRUCTION: You have access to the context below. You MUST cite these sources inline using [src_X] markers (e.g. [src_1], [src_2]) WITHIN your sentences. Citations are MANDATORY for every claim drawn from this context.";
                    
                    for (const ev of autoResult.evidence) {
                        const evidenceIndex = evidence.length + 1;
                        // Re-index the formatted citation to match the final evidence array position
                        const citationLabel = ev.formattedCitation ? ev.formattedCitation.replace(/^\[\d+\]/, `[${evidenceIndex}]`) : `[${evidenceIndex}] ${ev.pageTitle || 'Source'}`;
                        contextString += `[src_${evidenceIndex}] ${citationLabel}\n${ev.clickableUrl ? `URL: ${ev.clickableUrl}\n` : ''}Content: ${ev.snippet}\n\n`;
                        evidence.push({
                            ...ev,
                            formattedCitation: citationLabel
                        });
                    }
                    
                    // Add image URLs to context so the AI can embed them inline with markdown
                    if (autoResult.mediaToRender && autoResult.mediaToRender.length > 0) {
                        contextString += "--- INLINE IMAGES (EMBED INLINE WITH MARKDOWN) ---\n";
                        contextString += "Embed the images below INLINE within your answer at the exact point where they are relevant (interleaved between paragraphs — text, then image, then text — NEVER all at the beginning, NEVER all at the end, NEVER in a gallery). Use markdown syntax `![alt](url)` exactly:\n";
                        for (const img of autoResult.mediaToRender) {
                            if (img.type === 'image' && img.previewUrl) {
                                contextString += `Image: ${img.caption || img.source?.pageTitle || 'Related image'} → ![${img.caption || 'Image'}](${img.previewUrl})\n`;
                            }
                        }
                        contextString += "--- END IMAGES ---\n";
                    }
                    
                    contextString += isWeb ? "--- END ONLINE CONTEXT ---" : "--- END LOCAL CONTEXT ---";
                }
            } catch(e) {
                console.warn('Auto scope cascade failed:', e);
                yield { type: 'tool_start', payload: { toolName: 'Auto Scope cascade failed. Falling back to AI internal knowledge.' } };
            }
        }
    }
    // ---------------------------------------

    /*
    // --- OSINT AUTO-TRIGGER BLOCK (DISABLED — code commented out, not deleted) ---
    // When the user asks about a specific person / account / username / email / phone,
    // automatically run osint-ai and/or maigret (locally installed, auto-installed if missing)
    // and feed the results into the context with citations + trajectory recording.
    // STRICT NO-FABRICATION RULE: evidence/citations are ONLY added for real
    // matches returned by the tools. Errors are surfaced to the model explicitly
    // so it can never mistake a failed lookup for "no accounts found" or invent
    // accounts that were never verified.
    const osintRequested = shouldUseOsint(userMessage.text);
    if (!isGreetingQuery && osintRequested) {
        yield { type: 'tool_start', payload: { toolName: 'OSINT reconnaissance (osint-ai / maigret)...' } };
        try {
            const { rlmService } = await import('./rlmService');

            // --- Extract a concrete target from the user message ---
            // Priority: email → phone → @handle / "username is X" → whole message.
            const emailMatch = userMessage.text.match(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i);
            const phoneMatch = userMessage.text.match(/(\+?\d[\d\s().-]{6,}\d)/);
            const handleMatch = userMessage.text.match(/(?:^|\s)@([a-z0-9_.]{2,})/i)
                || userMessage.text.match(/(?:username|handle|account|user)\s*(?:is|:)?\s*["']?([a-z0-9_.-]{2,})["']?/i);

            // FALSE-POSITIVE GUARD: an "@word" in the message is often a Notion
            // page tag or a topic mention (e.g. "generate 20 MCQ in french about
            // @Cancer de l'œsophage"), NOT a social-media handle. Running maigret
            // (hundreds of site probes) + osint-ai on such a word wasted minutes
            // of the user's time. Skip the OSINT detour when the extracted handle
            // matches a tagged item title (case-insensitive) — genuine OSINT
            // @handle requests (no tagged-item match) behave exactly as before.
            const taggedTitles = (userMessage.taggedItems || []).map(t => (t.title || '').toLowerCase()).filter(Boolean);
            const handleIsTaggedItem = !!(handleMatch?.[1] && taggedTitles.some(title =>
                title === handleMatch![1].toLowerCase() || title.includes(handleMatch![1].toLowerCase())
            ));

            let osintTarget = '';
            let targetType: string = 'auto';
            let maigretUsername: string | null = null;

            if (handleIsTaggedItem) {
                // The @mention refers to a tagged item (Notion page/tag), not an
                // OSINT handle — skip the recon detour entirely.
                osintTarget = '';
                targetType = 'auto';
                maigretUsername = null;
            } else if (emailMatch && emailMatch[1]) {
                osintTarget = emailMatch[1];
                targetType = 'email';
                // For maigret, derive a username from the email local part.
                const local = osintTarget.split('@')[0];
                if (local) {
                    maigretUsername = local.includes('.') ? local.replace(/\./g, '') : local;
                }
            } else if (phoneMatch && phoneMatch[1]) {
                osintTarget = phoneMatch[1].trim();
                targetType = 'phone';
            } else if (handleMatch && handleMatch[1]) {
                osintTarget = handleMatch[1];
                targetType = 'username';
                maigretUsername = handleMatch[1];
            } else {
                osintTarget = userMessage.text.trim().slice(0, 200);
                targetType = 'auto';
            }

            if (!osintTarget) {
                throw new Error('Could not extract an OSINT target from the message');
            }

            // Make sure the tools are actually installed before searching —
            // surface the install step so the user sees real tool activity.
            yield { type: 'tool_start', payload: { toolName: `Ensuring OSINT tools (osint-ai, maigret) installed...` } };
            const ensureRes = await rlmService.ensureOsintTools(['osint-ai', 'maigret']);
            if (ensureRes?.error) {
                contextString += `\n--- OSINT TOOL STATUS: INSTALL/VERIFY FAILED ---\nError: ${ensureRes.error}\nThe AI must NOT invent any accounts, profiles, or findings. State clearly that OSINT tools could not run.\n\n`;
                yield { type: 'tool_start', payload: { toolName: `OSINT tools unavailable: ${ensureRes.error}` } };
            }

            if (maigretUsername) {
                try {
                    yield { type: 'tool_start', payload: { toolName: `Running maigret account search for "${maigretUsername}" across social sites...` } };
                    const mgRes = await rlmService.maigretSearch(maigretUsername);
                    const mgText = typeof mgRes === 'string' ? mgRes : JSON.stringify(mgRes);
                    if (mgRes && (mgRes as any).error) {
                        // Tool failed — tell the model explicitly. NO evidence, NO citations.
                        contextString += `\n--- OSINT (maigret) FAILED for "${maigretUsername}" ---\nError: ${(mgRes as any).error}\nDO NOT fabricate accounts or claim any profiles exist. State that the account search could not be completed.\n\n`;
                        yield { type: 'tool_start', payload: { toolName: `maigret search failed: ${(mgRes as any).error}` } };
                    } else {
                        const matches = (mgRes && (mgRes as any).matches) || [];
                        const evidenceIndex = evidence.length + 1;
                        const sitesList = matches.slice(0, 40).map((m: any) => `${m.site || m.site_name || m.url}: ${m.url || m.url_user}`).join('\n');
                        contextString += `--- OSINT (maigret) RESULTS FOR "${maigretUsername}" ---\n[src_${evidenceIndex}] Maigret account search for ${maigretUsername}\nFound: ${matches.length} matching sites\n${sitesList}\n\n`;
                        // Only add evidence/citations for REAL verified matches.
                        if (matches.length > 0) {
                            evidence.push({
                                evidence_id: uuidv4(),
                                source_type: 'external_webpage',
                                source_ref: `maigret:${maigretUsername}`,
                                page_id: `maigret:${maigretUsername}`,
                                source_deeplink: matches[0]?.url || 'https://maigret.readthedocs.io/',
                                snippet: mgText.substring(0, 2000),
                                confidence: 0.85,
                                pageTitle: `Maigret search: ${maigretUsername} (${matches.length} verified accounts)`,
                                clickableUrl: matches[0]?.url || 'https://maigret.readthedocs.io/',
                                formattedCitation: `[${evidenceIndex}] Maigret account search (${maigretUsername}, ${matches.length} verified)`,
                                citationType: 'web',
                                metadata: { score: 0.85, sourceType: 'web', osint: true, tool: 'maigret', matchCount: matches.length }
                            });
                        } else {
                            contextString += `NOTE: maigret verified ZERO accounts for "${maigretUsername}". The AI must report that no accounts were found and must NOT invent any.\n\n`;
                        }
                    }
                } catch (e: any) {
                    // Transport-level failure — surface it, never swallow.
                    contextString += `\n--- OSINT (maigret) ERROR for "${maigretUsername}" ---\n${e?.message || e}\nDO NOT fabricate accounts. State that the account search failed.\n\n`;
                    yield { type: 'tool_start', payload: { toolName: `maigret search error: ${e?.message || e}` } };
                }
            }

            try {
                yield { type: 'tool_start', payload: { toolName: `Running osint-ai lookup on "${osintTarget}" (${targetType})...` } };
                const osintRes = await rlmService.osintLookup(osintTarget, targetType);
                const osintText = typeof osintRes === 'string' ? osintRes : JSON.stringify(osintRes);
                if (osintRes && (osintRes as any).error) {
                    // Tool failed — tell the model explicitly. NO evidence, NO citations.
                    contextString += `\n--- OSINT (osint-ai) FAILED for "${osintTarget}" ---\nError: ${(osintRes as any).error}\nDO NOT fabricate accounts, profiles, or findings. State clearly that the OSINT lookup could not run.\n\n`;
                    yield { type: 'tool_start', payload: { toolName: `osint-ai lookup failed: ${(osintRes as any).error}` } };
                } else {
                    const urls: string[] = (osintRes && (osintRes as any).sources) || [];
                    const mgNested = (osintRes as any)?.maigret;
                    const nestedMatches = (mgNested && mgNested.matches) || [];
                    const evidenceIndex = evidence.length + 1;
                    contextString += `--- OSINT (osint-ai) RESULTS FOR "${osintTarget}" (${targetType}) ---\n[src_${evidenceIndex}] OSINT lookup for target\n${osintText.substring(0, 4000)}\n${urls.length ? 'Sources:\n' + urls.join('\n') : ''}\n\n`;
                    // Only add evidence when the lookup produced real data or
                    // verified matches — never for empty/failed lookups.
                    const hasRealData = !!(osintRes && ((osintRes as any).data || nestedMatches.length > 0 || urls.length > 0));
                    if (hasRealData) {
                        evidence.push({
                            evidence_id: uuidv4(),
                            source_type: 'external_webpage',
                            source_ref: `osint-ai:${osintTarget.slice(0, 40)}`,
                            page_id: `osint-ai:${osintTarget.slice(0, 40)}`,
                            source_deeplink: urls[0] || nestedMatches[0]?.url || 'https://github.com/dkyazzentwatwa/osint-ai',
                            snippet: osintText.substring(0, 2000),
                            confidence: 0.85,
                            pageTitle: `OSINT lookup: ${osintTarget}`,
                            clickableUrl: urls[0] || nestedMatches[0]?.url || 'https://github.com/dkyazzentwatwa/osint-ai',
                            formattedCitation: `[${evidenceIndex}] OSINT lookup (osint-ai)`,
                            citationType: 'web',
                            metadata: { score: 0.85, sourceType: 'web', osint: true, tool: 'osint-ai', verifiedMatches: nestedMatches.length }
                        });
                    } else {
                        contextString += `NOTE: osint-ai returned no usable data for "${osintTarget}". The AI must state that no verified data was found and must NOT invent any.\n\n`;
                    }
                }
            } catch (e: any) {
                contextString += `\n--- OSINT (osint-ai) ERROR for "${osintTarget}" ---\n${e?.message || e}\nDO NOT fabricate accounts. State that the OSINT lookup failed.\n\n`;
                yield { type: 'tool_start', payload: { toolName: `osint-ai lookup error: ${e?.message || e}` } };
            }
        } catch (e: any) {
            // Outer failure (target extraction, import, etc.) — surface it.
            contextString += `\n--- OSINT AUTO-TRIGGER ERROR ---\n${e?.message || e}\nDO NOT fabricate OSINT findings. State that OSINT reconnaissance could not run.\n\n`;
            yield { type: 'tool_start', payload: { toolName: `OSINT auto-trigger failed: ${e?.message || e}` } };
        }
    }
    // ---------------------------------------
    // END OF DISABLED OSINT AUTO-TRIGGER BLOCK
    */

    // 3. Prepare Tools — declared BEFORE the system-instruction mandates below
    // because the SANDBOX INITIALIZATION MANDATE gate reads tools.length. It was
    // previously declared after the mandates, causing a TDZ ReferenceError on
    // every request (the root cause of the bare "An error occurred." message).
    const tools: any[] = [];

    let systemInstruction = PERSONALITY_PROMPTS[personalityKey];
    
    if (contextString) {
        systemInstruction += contextString;
    }

    // FLASHCARD GENERATION MODE: when the user explicitly asks to GENERATE
    // MCQs/flashcards (with or without an exact count), force the JSON array
    // output format so the mid-stream Anki parser can convert finished cards
    // to the Anki cards UI while streaming. Without this mandate the model
    // answers in markdown QCM format ("QCM 1 ... A) ... B) ..."), which the
    // parser (fullText.startsWith('[')) cannot detect, so no Anki cards UI
    // ever appears and the user sees plain prose instead of interactive cards.
    const flashcardGenMatch = userMessage.text.match(/(generate|make|create|give me|build)\b[^.?!]{0,80}?\b(mcqs?|mcq'?s?|flashcards?|cards?|questions?)/i);
    // FIX: extend flashcard generation mode to the default 'aurepal' personality too —
    // the tests showed the active personality was aurepal (default), so the exampal-only
    // gate meant the mandate never fired and the model answered in markdown QCM format
    // ("QCM 1 ... A) ... B) ..."), which the mid-stream Anki parser cannot detect.
    const isFlashcardGenMode = (personalityKey === 'exampal' || personalityKey === 'aurepal') && !!flashcardGenMatch;
    if (isFlashcardGenMode) {
        const genCountMatch = userMessage.text.match(/(\d+)\s*(?:mcqs?|mcq'?s?|questions?|flashcards?|cards?)/i);
        const genCount = genCountMatch ? parseInt(genCountMatch[1], 10) : 0;
        systemInstruction += `\n\nFLASHCARD GENERATION MODE (MANDATORY — ACTIVE): The user has explicitly requested the generation of ${genCount > 0 ? `EXACTLY ${genCount}` : 'a set of'} MCQ(s)/flashcard(s). You MUST output ONLY a valid JSON array of AnkiCard objects — your response MUST START IMMEDIATELY with \`[\` (no preamble, no introduction, no conversational text before the array) — following the JSON STRUCTURE defined in your instructions (id, deck_name, question, answer, choices, tags, explanation). Do NOT output markdown QCM format. Do NOT write "QCM 1" headers. Do NOT write "A) ... B) ..." choice lines as prose. Every question MUST be a JSON object inside the array with its choices in the \`choices\` field and the answer in the \`answer\` field. Generate ${genCount > 0 ? `EXACTLY ${genCount} cards` : 'every card you can extract'}.`;
    }
    
    // SIMPLE-QUESTION FAST PATH: no evidence was retrieved (RAG + cascade were
    // skipped), so the citation mandate would only push the model to fabricate
    // [src_N] markers for internal knowledge. Skip it — the answer comes purely
    // from the model's own knowledge at ChatGPT-level speed.
    const isSimpleFastPath = queryIntent === 'simple' && evidence.length === 0;
    if (!isSimpleFastPath) {
        systemInstruction += "CRITICAL CITATION RULE: You MUST use inline citations exactly like [src_1], [src_2] WITHIN your text. NEVER generate a 'References' or 'Sources' list at the bottom of your response. All sources must be strictly inline.\\n";
    }
    systemInstruction += "CRITICAL LANGUAGE MANDATE: Detect the primary language of the user's prompt/question and respond ENTIRELY in that exact same language (including body text, headings, and Mermaid diagram labels), UNLESS the user explicitly instructs you to respond in a different language. Never allow retrieved context documents or tag names in other languages to override the user's choice of language.";
    systemInstruction += "CRITICAL INSTRUCTION FOR IMAGES: If your source materials or search results contain image URLs (e.g., [Image: https://...]), you MUST embed them in your response using markdown syntax `![alt](url)` exactly. Do NOT just print the URL as text. NEVER describe images; embed them directly. Embed images INLINE at the exact point in the text where they are relevant — interleaved between paragraphs (text, then image, then text) — NEVER all at the beginning, NEVER all at the end, NEVER in a gallery/carousel. Only embed images that are genuinely relevant to the surrounding text; never embed random or loosely-related images. Additionally, for Agent Reach queries, actively search for and fetch relevant inline images from the internet and embed them naturally within your response using markdown.";
    systemInstruction += "\n\nDIAGRAM INSTRUCTION: You MUST decide when it is best to use a Mermaid flowchart (e.g., for standard workflows, hierarchies, relational connections) versus when it is best to use an ASCII diagram inside a text codeblock (e.g., for spatial layouts, specific chemical/mathematical formulas with variables like $\\sigma$, or when ASCII is explicitly requested).";
    systemInstruction += "\n\nCITATION INSTRUCTION: Whenever you use information from Agent Reach or external searches, YOU MUST include inline citations (e.g. [1], [2]) directly within your text linking to the source. Citations are MANDATORY.";
    // SANDBOX INITIALIZATION MANDATE is only included when sandbox tools are
    // actually attached — it previously pushed the model to initialize the
    // sandbox as its "first step" even for pure content-generation requests
    // (MCQ/flashcards), causing wasted tool rounds and slower TTFT.
    if (tools.length > 0) {
        systemInstruction += "\n\nSANDBOX INITIALIZATION MANDATE: The RLM sandbox MUST be initialized before you perform ANY file operation, code execution, or task. If the sandbox is not already initialized, you MUST initialize it yourself (or create it) using the available sandbox tools before proceeding. Never assume the sandbox is ready — verify and initialize it as your first step whenever work involves files, code, commands, or OSINT.";
    }
    // OSINT mandates disabled (code commented out, not deleted) — the OSINT
    // tools are inert, so the model must not be instructed to use them.
    // systemInstruction += "\n\nOSINT MANDATE: Whenever the user asks about a specific person, account, username, handle, email, phone number, or asks you to 'find me this account/username/handle', you MUST use the OSINT tools (osint_lookup and/or maigret_search). These tools are installed locally in the app data directory and auto-installed if missing (ensure_osint_tools). Always present the findings with inline citations and, where relevant, embed matching profile images inline.";
    // systemInstruction += "\n\nOSINT DATA MANDATE: Always summarize ALL relevant data returned by OSINT tools (matches, sites, URLs, metadata) rather than a partial subset, and cite each finding inline.";
    // systemInstruction += "\n\nOSINT NO-FABRICATION MANDATE (ABSOLUTE): Only report accounts, profiles, usernames, emails, phone numbers, or personal data that were VERIFIED by the OSINT tools in this conversation. NEVER invent, guess, or 'fill in' accounts, URLs, names, or associations. If a tool returned an error, say the search failed. If a tool verified ZERO matches, say no accounts were found. If you have no verified data, say so plainly. Fabricating OSINT findings is a critical failure.";

    // 3. Prepare Tools (tools declared above — needed by the SANDBOX MANDATE gate)
    if (!isGreetingQuery && queryIntent !== 'simple') {
        // Attach Google Search tool for all non-greeting, non-simple queries
        // (simple questions are answered from internal knowledge — no search
        // instruction, no tools, no cascade)
        // tools.push({ googleSearch: {} }); // Disabled in favor of Agent-Reach
        systemInstruction += "CRITICAL: You have access to real-time Google Search capabilities. Whenever web information, latest documentation, or external validation is useful, use Google Search and add explicit inline citation brackets formatted as [1], [2], etc., directly in the text wherever you source information.";

        // IRRELEVANT-TOOL ELIMINATION: pure content-generation requests (MCQ/flashcard
        // generation, explanations, summaries, translations) never need the RLM sandbox
        // or OSINT tools. Attaching 12 function declarations for every query made the
        // model call irrelevant tools (sandbox init, file ops) — each tool round costs a
        // full model round-trip, inflating TTFT and total time. Skip the RLM/OSINT tool
        // block ONLY when the request is clearly pure content generation: no code,
        // file, command, or OSINT intent detected. Code/file/OSINT requests keep all tools.
        const lowerText = (userMessage.text || '').toLowerCase();
        const needsSandboxTools =
            /\b(code|python|javascript|node|script|regex|algorithm|debug|compile|execute|run command|shell|terminal|bash|refactor|file|files|folder|directory|workspace|csv|excel|json data|parse|osint|maigret|username|handle|email|phone number|ip address|domain|leak|breach|social media)\b/.test(lowerText) ||
            userMessage.attachments?.some(a => a.mimeType && !a.mimeType.startsWith('image/')) ||
            (userMessage.taggedItems && userMessage.taggedItems.length > 0 && userMessage.taggedItems.some(t => t.type === 'drive_file'));
        const skipSandboxTools = !needsSandboxTools;
        
        // Add RLM Sandbox tool for code execution and file operations
        // (skipped entirely for pure content-generation requests — see
        // IRRELEVANT-TOOL ELIMINATION note above)
        if (!skipSandboxTools) tools.push({
            functionDeclarations: [
                {
                    name: 'execute_python',
                    description: 'Execute Python code in a sandboxed environment. Use for calculations, data analysis, file processing, or any computational task.',
                    parameters: {
                        type: 'object',
                        properties: {
                            code: { type: 'string', description: 'Python code to execute' },
                            timeout: { type: 'number', description: 'Timeout in seconds (default 30)' }
                        },
                        required: ['code']
                    }
                },
                {
                    name: 'execute_javascript',
                    description: 'Execute JavaScript/Node.js code in a sandboxed environment.',
                    parameters: {
                        type: 'object',
                        properties: {
                            code: { type: 'string', description: 'JavaScript code to execute' },
                            timeout: { type: 'number', description: 'Timeout in seconds (default 30)' }
                        },
                        required: ['code']
                    }
                },
                {
                    name: 'search_files',
                    description: 'Search for files in the workspace by name or content.',
                    parameters: {
                        type: 'object',
                        properties: {
                            query: { type: 'string', description: 'Search query' },
                            path: { type: 'string', description: 'Optional path to search in' },
                            maxResults: { type: 'number', description: 'Maximum results to return (default 20)' }
                        },
                        required: ['query']
                    }
                },
                {
                    name: 'read_file',
                    description: 'Read the contents of a file from the workspace.',
                    parameters: {
                        type: 'object',
                        properties: {
                            path: { type: 'string', description: 'File path to read' },
                            maxSize: { type: 'number', description: 'Maximum file size in bytes (default 1MB)' }
                        },
                        required: ['path']
                    }
                },
                {
                    name: 'write_file',
                    description: 'Write content to a file in the workspace.',
                    parameters: {
                        type: 'object',
                        properties: {
                            path: { type: 'string', description: 'File path to write' },
                            content: { type: 'string', description: 'Content to write' },
                            mode: { type: 'string', enum: ['write', 'append'], description: 'Write mode (default: write)' }
                        },
                        required: ['path', 'content']
                    }
                },
                {
                    name: 'list_files',
                    description: 'List files in a directory.',
                    parameters: {
                        type: 'object',
                        properties: {
                            path: { type: 'string', description: 'Directory path (default: workspace root)' },
                            recursive: { type: 'boolean', description: 'List recursively (default: false)' }
                        },
                        required: ['path']
                    }
                },
                {
                    name: 'web_fetch',
                    description: 'Fetch content from a URL.',
                    parameters: {
                        type: 'object',
                        properties: {
                            url: { type: 'string', description: 'URL to fetch' },
                            options: { type: 'object', description: 'Fetch options (headers, method, etc.)' }
                        },
                        required: ['url']
                    }
                },
                {
                    name: 'run_command',
                    description: 'Run a shell command in the sandbox.',
                    parameters: {
                        type: 'object',
                        properties: {
                            command: { type: 'string', description: 'Command to run' },
                            args: { type: 'array', items: { type: 'string' }, description: 'Command arguments' },
                            options: { type: 'object', description: 'Execution options (cwd, env, timeout)' }
                        },
                        required: ['command']
                    }
                },
                {
                    name: 'execute_oversized_task',
                    description: 'Execute a very large task by decomposing it into sub-tasks handled across the RLM sandbox. Use when a task exceeds normal context limits (huge files, bulk processing, multi-file refactors).',
                    parameters: {
                        type: 'object',
                        properties: {
                            task: { type: 'string', description: 'The complete oversized task description / goal' },
                            files: { type: 'array', items: { type: 'string' }, description: 'Optional list of file paths involved' },
                            maxSubtasks: { type: 'number', description: 'Maximum number of sub-tasks to decompose into' }
                        },
                        required: ['task']
                    }
                }
                /* OSINT tool declarations disabled (code commented out, not deleted):
                },
                {
                    name: 'ensure_osint_tools',
                    description: 'Ensure the osint-ai and maigret OSINT tools are installed locally in the app data directory. Call this before any OSINT lookup if unsure they are available; the sandbox auto-installs them if missing.',
                    parameters: {
                        type: 'object',
                        properties: {
                            tools: { type: 'array', items: { type: 'string', enum: ['osint-ai', 'maigret'] }, description: 'Tools to ensure (default: both)' }
                        },
                        required: []
                    }
                },
                {
                    name: 'osint_lookup',
                    description: 'Run an OSINT lookup (osint-ai) on a target: a person, email, phone number, username, handle, domain, IP or account. Use whenever the user asks to find/investigate a specific person, account, username, email, phone number or handle.',
                    parameters: {
                        type: 'object',
                        properties: {
                            target: { type: 'string', description: 'The target to investigate (name, email, phone, username, domain, etc.)' },
                            targetType: { type: 'string', enum: ['auto', 'person', 'email', 'phone', 'username', 'domain', 'ip'], description: 'Type of target (default: auto)' },
                            extraArgs: { type: 'array', items: { type: 'string' }, description: 'Optional extra CLI arguments' }
                        },
                        required: ['target']
                    }
                },
                {
                    name: 'maigret_search',
                    description: 'Search for a username across hundreds of websites to find matching accounts using maigret. Use when the user asks to find accounts/usernames/handles for a given username.',
                    parameters: {
                        type: 'object',
                        properties: {
                            username: { type: 'string', description: 'Username / handle to search for across sites' },
                            topSites: { type: 'number', description: 'Limit to the top N sites (optional; omit for all sites)' }
                        },
                        required: ['username']
                    }
                }
                */
            ]
        });
    }

    // 4. Chat Session Initialization
    try {
// --- BATCH PROCESSING FOR LARGE INPUTS (EXAMPAL ONLY) ---
if (personalityKey === 'exampal' && userMessage.text.length > 12000) {
let rootDeckName = "Default";
const userDeckMatch = userMessage.text.match(/deck name.*?['"]([^'"]+)['"]/i);
if (userDeckMatch) rootDeckName = userDeckMatch[1];
const hierarchyMap = buildHierarchyMap(contextString + "" + userMessage.text);

const CHUNK_SIZE = 6000;
const OVERLAP_SIZE = 1000;
const lines = userMessage.text.split('\n');
const chunks: string[] = [];
let currentChunkLines: string[] = [];
let currentChunkSize = 0;
for (let i = 0; i < lines.length; i++) {
const line = lines[i];
if ((currentChunkSize + line.length) > CHUNK_SIZE) {
chunks.push(currentChunkLines.join('\n'));
let overlapText = '';
let overlapLines: string[] = [];
for (let j = currentChunkLines.length - 1; j >= 0; j--) {
if (overlapText.length + currentChunkLines[j].length > OVERLAP_SIZE) break;
overlapText = currentChunkLines[j] + '' + overlapText;
overlapLines.unshift(currentChunkLines[j]);
}
currentChunkLines = [...overlapLines];
currentChunkSize = overlapText.length;
}
currentChunkLines.push(line);
currentChunkSize += line.length + 1;
}
if (currentChunkLines.length > 0) chunks.push(currentChunkLines.join('\n'));
let allAnkiCards: AnkiCard[] = [];
let currentH1 = '';
let currentH2 = '';
let currentH3 = '';
// Personality-based model fallback chain for batch processing (ExamPal).
// Mirrors the streaming path chain: when a model 503s/429s or is unavailable,
// the chunk retries with the next model instead of hammering the same one.
// batchModelIndex persists across chunks so we don't re-hit a failing model.
const batchModelChain = [
'gemini-3.6-flash',
'gemini-3.5-flash-lite',
'gemini-flash-latest',
'gemini-3.7-flash',
'gemini-3.1-flash-lite',
'gemini-flash-lite-latest',
'gemini-3.6-flash-lite',
'gemini-1.5-flash',
'gemini-3.1-pro-preview',
'gemini-1.5-pro',
];
let batchModelIndex = 0;
yield { type: 'tool_start', payload: { toolName: `Batch Processing: 0/${chunks.length} chunks (Chunk Size: ${CHUNK_SIZE})` } };
for (let i = 0; i < chunks.length; i++) {
if (i > 0) {
yield { type: 'tool_start', payload: { toolName: `Cooling down API (4s)...` } };
await new Promise(resolve => setTimeout(resolve, 4000));
}
const chunk = chunks[i];
const chunkIndex = i + 1;
// --- LOCAL RAG FOR CHUNK ---
let chunkContext = "";
if (searchScope === 'local' || searchScope === 'auto') {
try {
const notionApiKey = dataService.getNotionApiKey();
let chunkTopics: string[] = [];
if (chunk.length > 200) {
try {
const topicResponse = await getAiClient()!.models.generateContent({
model: 'gemini-flash-latest',
contents: [{
role: 'user',
parts: [{ text: `Identify the top 3 specific medical topics/diseases in this text segment. Return JSON array of strings. Text: ${chunk.substring(0, 5000)}` }]
}]
});
const json = topicResponse.text?.replace(/```json/g, '').replace(/```/g, '').trim();
if (json?.startsWith('[')) chunkTopics = JSON.parse(json);
} catch (e) { /* Ignore */ }
}
if (notionApiKey && chunkTopics.length > 0) {
const uniqueTopics = [...new Set(chunkTopics)].slice(0, 3);
const searchPromises = uniqueTopics.map(t => notionService.searchNotion(t, notionApiKey));
const resultsArrays = await Promise.all(searchPromises);
const seenIds = new Set<string>();
for (const results of resultsArrays) {
for (const page of results) {
if (!seenIds.has(page.id)) {
seenIds.add(page.id);
let snippet = "";
if (page.content) snippet = notionService.notionBlocksToText(page.content).substring(0, 3000);
const tags = page.tags ? page.tags.map(t => t.name).join(', ') : 'None';
chunkContext += `[src_chunk_${i}_${page.id}]
SOURCE METADATA: Title: ${page.title} | Tags: ${tags}
Content: ${snippet}
`;
}
}
}
}
} catch (e) {
console.warn(`Chunk ${i} RAG failed`, e);
}
}
// ---------------------------
let chunkPrompt = systemInstruction;
if (chunkContext) {
chunkPrompt += `
*** SPECIFIC CONTEXT FOR THIS CHUNK ***
${chunkContext}
`;
}
chunkPrompt += `
*** BATCH PROCESSING INSTRUCTION ***
`;
chunkPrompt += `You are processing PART ${i + 1} of ${chunks.length} of a very large document.
`;
chunkPrompt += `1. **IGNORE INCOMPLETE QUESTIONS**: If the text chunk ends abruptly in the middle of a question, choice, or explanation, **DO NOT** include that incomplete item in your JSON output. It will be fully present in the next chunk.
`;
chunkPrompt += `2. **NO HALLUCINATIONS**: Do not invent completions for cut-off text.
`;
chunkPrompt += `3. **DUPLICATES**: If a question appears to be a duplicate from the overlap, **INCLUDE IT ANYWAY**. We will handle deduplication later if needed, but for now, we want everything.
`;
if (currentH1 || currentH2 || currentH3) {
chunkPrompt += `
CONTEXT FROM PREVIOUS CHUNKS (Hierarchy Carryover):
`;
if (currentH1) chunkPrompt += `Active Level 1 Heading (#): ${currentH1}
`;
if (currentH2) chunkPrompt += `Active Level 2 Heading (##): ${currentH2}
`;
if (currentH3) chunkPrompt += `Active Level 3 Heading (###): ${currentH3}
`;
chunkPrompt += `
CONTINUE GENERATING CARDS FROM THIS TEXT FRAGMENT:
`;
}
const batchChatConfig = {
model: batchModelChain[batchModelIndex],
config: { systemInstruction: chunkPrompt },
history: []
};
let chunkSuccess = false;
let retryCount = 0;
const MAX_RETRIES = 3;
// Counts full fallback-chain cycles (all models tried + 30s cooldown) for this
// chunk. Capped so a permanently-dead model can never stall the batch forever.
let chainExhaustedCycles = 0;
const MAX_CHAIN_EXHAUSTED_CYCLES = 3;
while (!chunkSuccess) {
yield { type: 'tool_start', payload: { toolName: `Processing chunk ${i + 1}/${chunks.length}...` } };
try {
const batchChat = getAiClient()!.chats.create(batchChatConfig);
const requestMessage = retryCount > 0 ? `PREVIOUS OUTPUT WAS INVALID JSON. Output strictly a JSON array. Input text:${chunk}` : chunk;
const result = await batchChat.sendMessage({ message: requestMessage });
const text = result.text || "";
if (text.includes('[')) {
const startIdx = text.indexOf('[');
const endIdx = text.lastIndexOf(']');
if (startIdx !== -1 && endIdx !== -1 && endIdx > startIdx) {
let jsonStr = text.substring(startIdx, endIdx + 1);
try {
    // Basic structural repairs
    jsonStr = jsonStr.replace(/,\s*([\]}])/g, '$1');
    jsonStr = jsonStr.replace(/\]\s*\[/g, ',');
    
    let parsed: any;
    try {
        parsed = JSON.parse(jsonStr);
    } catch (parseErr) {
        console.warn(`JSON Parse Error in chunk ${i + 1}, attempting jsonrepair...`);
        try {
            parsed = JSON.parse(jsonrepair(jsonStr));
        } catch (repairErr) {
            console.warn(`jsonrepair failed for chunk ${i + 1}, attempting structural repair...`, repairErr);
            // If cut off, find the last complete object
            let lastGoodBrace = jsonStr.lastIndexOf('}');
            if (lastGoodBrace > -1) {
                let candidate = jsonStr.substring(0, lastGoodBrace + 1) + ']';
                try {
                    parsed = JSON.parse(jsonrepair(candidate));
                } catch (innerErr) {
                    throw innerErr;
                }
            } else {
                throw repairErr;
            }
        }
    }

    if (Array.isArray(parsed)) {
        const processedCards = parsed.map((card: any, idx: number) => processAndFixAnkiCard({
            ...card,
            id: card.id || `gen_${Date.now()}_${i}_${idx}_${Math.random().toString(36).substr(2, 9)}`
        }, hierarchyMap, rootDeckName, true));
        allAnkiCards = [...allAnkiCards, ...processedCards];
        chunkSuccess = true;
    } else {
        throw new Error("Parsed result is not an array");
    }
} catch (finalErr) {
    console.error(`Final JSON repair failed for chunk ${i + 1}:`, finalErr);
    if (!chunkSuccess) throw new Error("JSON_PARSE_ERROR");
}
}
} else {
chunkSuccess = true;
}
} catch (err: any) {
console.error(`Error processing chunk ${i + 1}`, err);
const errorMsg = err.message || JSON.stringify(err);
// STRICT check: only real 429/503 status codes or RESOURCE_EXHAUSTED count.
// Prevents non-quota errors from triggering unnecessary 30s waits.
const isRateLimit = err.status === 429 || err.status === 503 || err.code === 429 ||
errorMsg.includes('RESOURCE_EXHAUSTED');
// Model fallback chain: on 429/503 or model-unavailable, try the next model
// in the chain for this chunk instead of hammering the same one.
const errStrLower = errorMsg.toLowerCase();
const isModelUnavailable = err.status === 404 || errStrLower.includes('not_found') || errStrLower.includes('unsupported model');
if (isRateLimit || isModelUnavailable) {
if (batchModelIndex < batchModelChain.length - 1) {
const failedModel = batchModelChain[batchModelIndex];
batchModelIndex++;
const nextModel = batchModelChain[batchModelIndex];
// CRITICAL: batchChatConfig.model is a snapshot taken when the config object
// was created. It MUST be re-assigned here or every retry silently re-uses
// the failed model and the chain never actually advances.
batchChatConfig.model = nextModel;
yield { type: 'tool_start', payload: { toolName: isModelUnavailable
? `⚠️ ${failedModel} not available. Trying ${nextModel}...`
: `⚠️ API Limit (429/503) on ${failedModel}. Trying ${nextModel}...` } };
continue;
}
// Chain exhausted — wait out the quota window, then RESTART the chain from the
// first model (its quota may have reset during the wait). Capped so a fully
// dead model can never stall the batch in an infinite 30s-wait loop.
chainExhaustedCycles++;
if (chainExhaustedCycles > MAX_CHAIN_EXHAUSTED_CYCLES) {
console.error(`Chunk ${i + 1} failed after ${MAX_CHAIN_EXHAUSTED_CYCLES} full fallback-chain cycles. Skipping.`);
yield { type: 'tool_start', payload: { toolName: `⚠️ Chunk ${i + 1} failed: all ${batchModelChain.length} fallback models exhausted. Skipping.` } };
break;
}
yield { type: 'tool_start', payload: { toolName: `API Limit Hit (429/503). Waiting 30s, then restarting fallback chain (cycle ${chainExhaustedCycles}/${MAX_CHAIN_EXHAUSTED_CYCLES})...` } };
await new Promise(resolve => setTimeout(resolve, 30000));
batchModelIndex = 0;
batchChatConfig.model = batchModelChain[0];
continue;
}
retryCount++;
if (retryCount < MAX_RETRIES) {
const waitTime = 2000 * Math.pow(2, retryCount);
yield { type: 'tool_start', payload: { toolName: `Chunk failed, retrying in ${waitTime/1000}s...` } };
await new Promise(resolve => setTimeout(resolve, waitTime));
} else {
console.error(`Chunk ${i + 1} failed after ${MAX_RETRIES} attempts. Skipping.`);
yield { type: 'tool_start', payload: { toolName: `⚠️ Chunk ${i + 1} failed (Non-API Error). Skipping.` } };
break;
}
}
}
// Update Hierarchy Context for next chunk
const h1Matches = [...chunk.matchAll(/^#\s+(.+)$/gm)];
const h2Matches = [...chunk.matchAll(/^##\s+(.+)$/gm)];
const h3Matches = [...chunk.matchAll(/^###\s+(.+)$/gm)];
const lastH1 = h1Matches.pop();
const lastH2 = h2Matches.pop();
const lastH3 = h3Matches.pop();
const h1Idx = lastH1?.index ?? -1;
const h2Idx = lastH2?.index ?? -1;
const h3Idx = lastH3?.index ?? -1;
if (lastH1) {
currentH1 = lastH1[1];
if (h1Idx > h2Idx) currentH2 = '';
if (h1Idx > h3Idx) currentH3 = '';
}
if (lastH2) {
currentH2 = lastH2[1];
if (h2Idx > h3Idx) currentH3 = '';
}
if (lastH3) {
currentH3 = lastH3[1];
}
// NOTE: Per-chunk progress uses the 'chunk' event type (NOT 'response_complete')
// so the UI handler updates text + ankiCards WITHOUT ending the trajectory
// recording session (which would make the next record() call throw and kill the
// whole batch) and WITHOUT firing a partial auto-CSV download per chunk. Only the
// final yield below is a 'response_complete', so endSession + auto-CSV run exactly
// once with the complete card set.
yield {
type: 'chunk',
payload: {
text: `Processing large dataset... (${allAnkiCards.length} cards generated so far)`,
ankiCards: allAnkiCards
}
};
}
yield {
type: 'response_complete',
payload: {
answer: `Batch processing complete. Generated ${allAnkiCards.length} cards from ${chunks.length} chunks.`,
mediaToRender: [],
evidence: [],
ankiCards: allAnkiCards,
personality: personalityKey
}
};
return;
}
// --- END BATCH PROCESSING ---

        // NOTE: The chat instance used to be created here with a fixed 8,000,000-char
        // "truncation" that never actually fired, letting requests blow past Gemini's
        // 1,048,576-token input limit (HTTP 400 INVALID_ARGUMENT). Chat creation now
        // happens below — after the user message parts are built — so the dynamic
        // token-budget trimmer (buildApiHistory) can size the request correctly.

        // 5. Prepare User Message Content
        const messageParts: Part[] = [];
        
        // Add text part, keeping reasonable limit
        if (userMessage.text) {
            messageParts.push({ text: userMessage.text.length > 8000000 ? userMessage.text.substring(0, 8000000) + "...[Text Truncated]" : userMessage.text });
        }

        // Add attachment parts (Images, Files)
        if (userMessage.attachments) {
            for (const att of userMessage.attachments) {
                if (att.data) {
                    // Extract base64 data (remove header if present)
                    const base64Data = att.data.includes(',') ? att.data.split(',')[1] : att.data;
                    // Text-like attachments (CSV, JSON, XML, plain text...) are
                    // decoded to plain text and trimmed (head + tail) when oversized.
                    // A 10MB CSV sent RAW as inlineData exceeds the model's context
                    // window on its own and makes every model in the fallback chain
                    // fail before any answer streams. Images and binary files are
                    // passed through untouched.
                    if (isTextLikeMime(att.mimeType)) {
                        const decoded = decodeAttachmentText(base64Data);
                        if (decoded !== null) {
                            messageParts.push({
                                text: decoded.length > MAX_TEXT_ATTACHMENT_CHARS
                                    ? `[Attached document (${att.mimeType || "file"}):]\n` + middleTrimAttachment(decoded)
                                    : `[Attached document (${att.mimeType || "file"}):]\n${decoded}`
                            });
                            continue;
                        }
                        // Undecodable text-like data: fall through and send raw.
                    }
                    messageParts.push({
                        inlineData: {
                            mimeType: att.mimeType,
                            data: base64Data
                        }
                    });
                }
            }
        }
        
        // Add images from RAG context
        if (ragImageParts.length > 0) {
            messageParts.push(...ragImageParts);
        }
        
        // Ensure valid content is sent
        if (messageParts.length === 0) {
            messageParts.push({ text: " " });
        }

        // Yield evidence before streaming so citations work during stream
        yield {
            type: 'evidence_ready',
            payload: { evidence }
        };

        yield { type: 'tool_start', payload: { toolName: 'Generating response...' } };

        // 6. Generate Response Stream with Personality-Based Model Fallback Chain
        // Tailored based on personality requirements (reasoning, throughput, speed)
        const getPersonalityModelChain = (p: AiPersonality): string[] => {
            switch (p) {
                case 'socrates':
                case 'jarvis':
                case 'auremed':
                    return [
                        'gemini-3.6-flash',
                        'gemini-3.5-flash-lite',
                        'gemini-flash-latest',
                        'gemini-3.6-flash',
                        'gemini-3.7-flash',
                        'gemini-flash-lite-latest',
                        'gemini-3.1-pro-preview',
                        'gemini-1.5-pro',
                        'gemini-3.6-flash-lite',
                        'gemini-1.5-flash',
                    ];
                case 'exampal':
                case 'ocr':
                    return [
                        'gemini-3.6-flash',
                        'gemini-3.5-flash-lite',
                        'gemini-flash-latest',
                        'gemini-3.7-flash',
                        'gemini-3.1-flash-lite',
                        'gemini-flash-lite-latest',
                        'gemini-3.6-flash-lite',
                        'gemini-1.5-flash',
                        'gemini-3.1-pro-preview',
                        'gemini-1.5-pro',
                    ];
                case 'muse':
                case 'aurepal':
                default:
                    return [
                        'gemini-3.6-flash',
                        'gemini-3.5-flash-lite',
                        'gemini-flash-latest',
                        'gemini-3.6-flash',
                        'gemini-3.7-flash',
                        'gemini-flash-lite-latest',
                        'gemini-3.6-flash-lite',
                        'gemini-1.5-flash',
                        'gemini-3.1-pro-preview',
                        'gemini-1.5-pro',
                    ];
            }
        };

        const modelFallbackChain = getPersonalityModelChain(personalityKey);
        
        let resultStream: any;
        let currentModelIndex = 0;
        let lastError: any = null;
        let allFailuresWereQuota = true; // Track if all failures were quota errors
        
        // Helper function to check if an error is a global API key error (invalid key, service disabled)
        const isGlobalApiKeyError = (error: any): boolean => {
            const errStr = (error?.message || JSON.stringify(error)).toLowerCase();
            return (
                errStr.includes('api_key_invalid') ||
                errStr.includes('api key not valid') ||
                errStr.includes('api_key_service_blocked') ||
                errStr.includes('generative language api has not been used') ||
                errStr.includes('generative language api is not enabled') ||
                errStr.includes('api key expired') ||
                errStr.includes('invalid_argument: api key')
            );
        };

        // Helper function to check if an error indicates the model is not available for this API key
        const isModelUnavailableError = (error: any): boolean => {
            const errStr = (error?.message || JSON.stringify(error)).toLowerCase();
            const status = error?.status;
            
            // Check for specific error conditions that mean "this specific model doesn't exist or is unsupported"
            return (
                status === 404 ||
                errStr.includes('not_found') ||
                errStr.includes('model not found') ||
                errStr.includes('model is not found') ||
                errStr.includes('unsupported model') ||
                errStr.includes('model is not supported')
            );
        };
        
        // Helper to extract inner 503/429 details even when message is JSON-stringified
        const extractInnerError = (error: any): { code?: number; status?: string; message?: string } => {
            try {
                const raw = error?.message || JSON.stringify(error);
                // message may itself be JSON like "{\n  \"error\": {\"code\":503,...}}"
                const parsed = JSON.parse(raw);
                const inner = parsed?.error || parsed;
                if (inner && (inner.code || inner.status)) return { code: inner.code, status: inner.status, message: inner.message };
            } catch {}
            try {
                const inner = error?.error || error;
                if (inner && (inner.code || inner.status)) return { code: inner.code, status: inner.status, message: inner.message };
            } catch {}
            return {};
        };

        // Helper function to check if an error is a rate limit (429) or high demand / server unavailable (503/500) error
        const isQuotaOrDemandError = (error: any): boolean => {
            const status = error?.status;
            const code = error?.code;
            if (status === 429 || status === 503 || status === 500 || code === 429 || code === 503 || code === 500) {
                return true;
            }
            const inner = extractInnerError(error);
            if (inner.code === 429 || inner.code === 503 || inner.code === 500 || inner.status === 'UNAVAILABLE' || inner.status === 'RESOURCE_EXHAUSTED') {
                return true;
            }
            const errStr = (error?.message || JSON.stringify(error)).toLowerCase();
            if (
                errStr.includes('resource_exhausted') ||
                errStr.includes('high demand') ||
                errStr.includes('unavailable') ||
                errStr.includes('status\":503') ||
                errStr.includes('status: 503') ||
                errStr.includes('code\":503') ||
                errStr.includes('spikes in demand')
            ) {
                return true;
            }
            return false;
        };

        const is503Error = (error: any): boolean => {
            if (error?.status === 503 || error?.code === 503) return true;
            const inner = extractInnerError(error);
            if (inner.code === 503 || inner.status === 'UNAVAILABLE') return true;
            const s = (error?.message || JSON.stringify(error)).toLowerCase();
            return s.includes('503') && (s.includes('high demand') || s.includes('unavailable') || s.includes('spikes in demand'));
        };

        // The chat instance that successfully opened the stream — used for the
        // tool-call loop and MAX_TOKENS auto-continuation (model can change in the
        // fallback loop, so we must keep using the one that actually works).
        let activeChat: any = null;
        // How many times we've hard-trimmed history after a token-limit 400.
        let tokenTrimRetries = 0;
        
        // Try each model in the fallback chain
        while (currentModelIndex < modelFallbackChain.length) {
            const currentModel = modelFallbackChain[currentModelIndex];
            const isFirstModel = currentModelIndex === 0;
            
            // Create chat config for current model (defined outside try so catch can access it)
            // NOTE: temperature/top_p/top_k are DEPRECATED for Gemini 3.x models.
            // They are ignored now and will return HTTP 400 in future versions.
            // History is dynamically trimmed to stay under Gemini's 1,048,576-token
            // input limit (oldest turns dropped first, oversized texts truncated).
            const chatConfig: any = {
                model: currentModel,
                config: {
                    systemInstruction: systemInstruction,
                    tools: tools.length > 0 ? tools : undefined
                },
                history: buildApiHistory(history, systemInstruction, messageParts)
            };
            
            try {
                // Create chat with current model
                const currentChat = getAiClient()!.chats.create(chatConfig);
                
                // Try to start streaming
                resultStream = await currentChat.sendMessageStream({ message: messageParts });
                
                // If we get here, the model worked!
                activeChat = currentChat;
                if (!isFirstModel) {
                    yield { type: 'tool_start', payload: { toolName: `✅ Switched to ${currentModel} successfully` } };
                }
                break; // Exit the fallback loop
                
            } catch (error: any) {
                lastError = error;
                let errStr = (error?.message || JSON.stringify(error)).toLowerCase();

                // If global API key error (e.g. invalid key or disabled API), fail fast immediately!
                if (isGlobalApiKeyError(error)) {
                    throw new Error(
                        "Your API key is invalid, expired, or the Generative Language API is not enabled in your Google Cloud Console. " +
                        "Please check: 1) API key is valid in Google AI Studio, 2) Generative Language API is enabled at console.cloud.google.com."
                    );
                }

                // Token-limit 400: the estimator under-guessed (or a single turn is
                // enormous). Hard-trim the history budget and retry the SAME model
                // up to 3 times instead of dumping a raw JSON error in the chat.
                if (isTokenLimitError(error) && tokenTrimRetries < 3) {
                    tokenTrimRetries++;
                    const tighterBudget = Math.floor(GEMINI_MAX_INPUT_TOKENS * (0.6 - 0.15 * (tokenTrimRetries - 1)));
                    console.warn(`Token-limit 400 on ${currentModel} — hard-trimming history to ~${Math.round(tighterBudget / 1000)}K tokens (attempt ${tokenTrimRetries}/3)...`);
                    yield { type: 'tool_start', payload: { toolName: `Conversation context is very large — compacting it (attempt ${tokenTrimRetries}/3) and retrying...` } };
                    chatConfig.history = buildApiHistory(history, systemInstruction, messageParts, tighterBudget);
                    // On repeated failures the current message itself may be the
                    // problem — truncate its oversized text parts in place too.
                    if (tokenTrimRetries >= 2) {
                        const maxMsgTokens = Math.floor(tighterBudget * 0.6);
                        for (const p of messageParts as any[]) {
                            if (p.text && estimateTokensOfText(p.text) > maxMsgTokens) {
                                p.text = p.text.substring(0, maxMsgTokens * 4) + "\n...[Message truncated to fit the model's context window]...";
                            }
                        }
                        chatConfig.history = buildApiHistory(history, systemInstruction, messageParts, tighterBudget);
                    }
                    continue; // retry the SAME model with the trimmed history
                }

                // If tools includes googleSearch and error is tool/search/403/400 error, retry THIS model without googleSearch!
                const hasGoogleSearch = tools.some((t: any) => t.googleSearch);
                if (hasGoogleSearch) {
                    console.warn(`Tool error on ${currentModel} with Google Search tool. Retrying ${currentModel} without Google Search tool...`);
                    yield { type: 'tool_start', payload: { toolName: `Retrying ${currentModel} without online search...` } };

                    const fallbackTools = tools.filter((t: any) => !t.googleSearch);
                    const fallbackChatConfig = {
                        ...chatConfig,
                        config: {
                            ...chatConfig.config,
                            tools: fallbackTools.length > 0 ? fallbackTools : undefined
                        }
                    };

                    try {
                        const fallbackChat = getAiClient()!.chats.create(fallbackChatConfig);
                        resultStream = await fallbackChat.sendMessageStream({ message: messageParts });
                        activeChat = fallbackChat;
                        if (!isFirstModel) {
                            yield { type: 'tool_start', payload: { toolName: `✅ Switched to ${currentModel} (offline mode) successfully` } };
                        }
                        break; // Success!
                    } catch (secondError: any) {
                        error = secondError;
                        lastError = secondError;
                        errStr = (secondError?.message || JSON.stringify(secondError)).toLowerCase();
                        if (isGlobalApiKeyError(secondError)) {
                            throw new Error(
                                "Your API key is invalid, expired, or the Generative Language API is not enabled in your Google Cloud Console. " +
                                "Please check your Google AI Studio API key settings."
                            );
                        }
                    }
                }
                
                // Check if this is a model-unavailable error (try next model)
                if (isModelUnavailableError(error)) {
                    allFailuresWereQuota = false;
                    console.warn(`Model ${currentModel} not available for this API key: ${errStr.substring(0, 200)}`);
                    yield { type: 'tool_start', payload: { toolName: `⚠️ ${currentModel} not available for this API key. Trying next model...` } };
                    currentModelIndex++;
                    continue; // Try next model
                }
                
                // Check if this is a quota / 503 high demand error
                if (isQuotaOrDemandError(error)) {
                    console.warn(`Quota or 503 high demand on ${currentModel}: ${errStr.substring(0, 200)}`);
                    
                    const is503 = errStr.includes('503') || errStr.includes('high demand') || errStr.includes('unavailable');
                    const reasonMsg = is503
                        ? `⚠️ ${currentModel} is experiencing high demand (503). Trying next model...`
                        : `⚠️ Quota limit reached on ${currentModel}. Trying next model...`;
                    
                    yield { type: 'tool_start', payload: { toolName: reasonMsg } };
                    
                    // Mark this model as exhausted temporarily
                    const retryDelayMs = is503 ? 15000 : quotaAwareModelManager.parseRetryDelay(error);
                    quotaAwareModelManager.markExhausted(currentModel, retryDelayMs, reasonMsg);
                    
                    currentModelIndex++;
                    continue; // Try next model immediately
                }
                
                // For any other error, if it's the first model, try without Google Search tool
                if (isFirstModel && (error.status === 403 || errStr.includes('PERMISSION_DENIED'))) {
                    allFailuresWereQuota = false;
                    console.warn("Caught 403 PERMISSION_DENIED on first model. Retrying without Google Search tool...");
                    yield { type: 'tool_start', payload: { toolName: 'Retrying without online search (permission denied)...' } };
                    
                    const fallbackTools = tools.filter(t => !t.googleSearch);
                    const fallbackChatConfig = {
                        ...chatConfig,
                        config: {
                            ...chatConfig.config,
                            tools: fallbackTools.length > 0 ? fallbackTools : undefined
                        }
                    };
                    
                    try {
                        const fallbackChat = getAiClient()!.chats.create(fallbackChatConfig);
                        resultStream = await fallbackChat.sendMessageStream({ message: messageParts });
                        activeChat = fallbackChat;
                        break;
                    } catch (secondError: any) {
                        const secondErrStr = secondError?.message || JSON.stringify(secondError);
                        // If second error is model-unavailable, continue to next model in chain
                        if (isModelUnavailableError(secondError)) {
                            console.warn(`Model ${currentModel} without tools also unavailable, trying next model`);
                            yield { type: 'tool_start', payload: { toolName: `${currentModel} unavailable even without tools. Trying next model...` } };
                            currentModelIndex++;
                            continue;
                        }
                        // If second error is quota, try next model
                        if (isQuotaOrDemandError(secondError)) {
                            console.warn(`Quota exceeded on ${currentModel} without tools, trying next model`);
                            yield { type: 'tool_start', payload: { toolName: `Quota exceeded on ${currentModel}. Trying next model...` } };
                            currentModelIndex++;
                            continue;
                        }
                        // Other error - throw
                        allFailuresWereQuota = false;
                        throw secondError;
                    }
                }
                
                // For any other error on non-first model, or if first model has non-quota/non-model-unavailable error
                allFailuresWereQuota = false;
                throw error;
            }
        }
        
        // If we exhausted all models
        if (!resultStream) {
            const finalErrStr = lastError?.message || JSON.stringify(lastError);
            
            // If all failures were quota errors, show the real-time reset message
            if (allFailuresWereQuota) {
                const resetMessage = quotaAwareModelManager.getQuotaResetMessage();
                if (resetMessage) {
                    throw new Error(resetMessage);
                }
                // Fallback if no quota data available
                throw new Error(
                    "All AI models are temporarily rate-limited (quota exceeded). " +
                    "The free tier has daily request limits that reset at midnight Pacific time. " +
                    "Please try again later or upgrade to a paid tier for higher quotas."
                );
            }
            
            // If it was an API key / permission issue, show the original message
            if (finalErrStr.includes('API_KEY_SERVICE_BLOCKED') || 
                finalErrStr.includes('PERMISSION_DENIED') || 
                finalErrStr.includes('NOT_FOUND') ||
                finalErrStr.includes('Generative Language API')) {
                throw new Error(
                    "All available models failed. This API key may not have access to any Gemini models, " +
                    "or the Generative Language API may not be enabled in your Google Cloud project. " +
                    "Please check: 1) API key is valid, 2) Generative Language API is enabled in Google Cloud Console, " +
                    "3) API key has proper permissions, 4) Billing is enabled for higher quotas."
                );
            }
            throw lastError || new Error("All models failed to respond");
        }

        let toolCallCount = 0;
        let autoContinueCount = 0;
        let fiftyRetryCount = 0; // 503-with-partial-text continuation attempts
        
        // Variables for real-time AnkiCard processing
        let parsedAnkiCardsList: AnkiCard[] = [];
        let hierarchyMap: TextBlock[] = [];
        let rootDeckName = "Default";
        let lastParsedBrace = -1;
        let lastAnkiParseTime = 0;
        // COUNT MATCHING: number of cards the user explicitly requested (0 = no explicit count)
        let requestedCardCount = 0;
        // COUNT MATCHING: one-shot guard so the extra ALL_DONE round-trip runs at most once
        let countMatchContinuationUsed = 0;
        // FIX: extend the Anki parsing setup to the default 'aurepal' personality
        // when flashcard generation mode is active — isFlashcardGenMode already
        // enables the JSON mandate for aurepal, so the downstream parsing gates
        // must be consistent or aurepal flashcard requests would never parse.
        const isAnkiPersonality = personalityKey === 'exampal' || (personalityKey === 'aurepal' && isFlashcardGenMode);
        if (isAnkiPersonality) {
            const userDeckMatch = userMessage.text.match(/deck name.*?['"]([^'"]+)['"]/i);
            if (userDeckMatch) rootDeckName = userDeckMatch[1];
            hierarchyMap = buildHierarchyMap(contextString + "" + userMessage.text);
            // COUNT MATCHING: parse the number of questions/cards the user explicitly
            // requested (e.g. "generate 20 MCQs", "10 questions", "30 flashcards") so
            // the generation loop can target exactly that many cards — the Anki cards
            // UI count then matches what the user asked for.
            const countMatch = userMessage.text.match(/(\d+)\s*(?:mcqs?|mcq'?s?|questions?|flashcards?|cards?)/i);
            const altCountMatch = userMessage.text.match(/(?:mcqs?|questions?|flashcards?|cards?)\s*(?:of|count|:)?\s*(\d+)/i);
            requestedCardCount = countMatch ? parseInt(countMatch[1], 10)
                                 : (altCountMatch ? parseInt(altCountMatch[1], 10) : 0);
            if (Number.isNaN(requestedCardCount)) requestedCardCount = 0;
        }

        while (true) {
            if (abortSignal?.aborted) break;

            let functionCalls: any[] = [];
            let streamFinishedReason: string | undefined;
            let streamHasError = false;
            
            yield { type: 'tool_start', payload: { toolName: `Initializing thought process and stream...` } };
            try {
                for await (const chunk of resultStream) {
                    if (abortSignal?.aborted) break;

                    if (chunk.functionCalls && chunk.functionCalls.length > 0) {
                        functionCalls.push(...chunk.functionCalls);
                    }
                    
                    if (chunk.candidates?.[0]?.finishReason) {
                        streamFinishedReason = chunk.candidates[0].finishReason;
                    }
                    
                    // Check for tool calls / grounding metadata
                    if (chunk.candidates?.[0]?.groundingMetadata?.groundingChunks) {
                        const chunks = chunk.candidates[0].groundingMetadata.groundingChunks;
                        const webChunks = chunks
                            .filter((c: any) => c.web)
                            .map((c: any) => ({ web: c.web }));

                        if (webChunks.length > 0) {
                            groundingChunks = webChunks;
                            yield { type: 'grounding_results', payload: { chunks: webChunks } };
                        }
                    }

                    // Extract Text
                    const textChunk = chunk.text;
                    if (textChunk) {
                        fullText += textChunk;

                        // MARKDOWN-QCM MID-STREAM DETECTION: when the model ignores
                        // the JSON mandate and outputs markdown QCM format, detect
                        // complete QCM blocks mid-stream and convert them to Anki
                        // cards so the UI appears during streaming (not just at the end).
                        const isMarkdownQcmStream = isAnkiPersonality &&
                            parsedAnkiCardsList.length === 0 &&
                            !/\[\s*\{/.test(fullText) &&
                            /\n\s*(?:\*\*)?\s*(?:QCM|Question|Q)\s*\d*\s*(?:\*\*)?\s*[:\-–—]/i.test(fullText);
                        if (isMarkdownQcmStream) {
                            // Throttled mid-stream conversion (2000ms, same as JSON path)
                            if (Date.now() - lastAnkiParseTime > 2000) {
                                lastAnkiParseTime = Date.now();
                                try {
                                    const mdCards = parseMarkdownQcmToAnkiCards(fullText, hierarchyMap, rootDeckName);
                                    if (mdCards.length > parsedAnkiCardsList.length) {
                                        parsedAnkiCardsList = mdCards;
                                    }
                                } catch (mdErr) {
                                    // Incomplete markdown yet, ignore
                                }
                            }
                            // Strip the markdown QCM from the displayed text — the cards
                            // are rendered by the Anki cards UI from the ankiCards payload.
                            yield { type: 'chunk', payload: { text: stripAnkiJsonFromDisplayText(fullText, parsedAnkiCardsList.length), ankiCards: [...parsedAnkiCardsList] } };
                        } else if (isAnkiPersonality && fullText.trim().replace(/```json/gi, '').startsWith('[')) {
                            const cleanFullTextForParsing = fullText.replace(/```json/gi, '').replace(/```/g, '');
                            const arrayMatch = cleanFullTextForParsing.match(/\[\s*\{/);
                            if (arrayMatch && arrayMatch.index !== undefined) {
                                const startIndex = arrayMatch.index;
                                const lastBrace = cleanFullTextForParsing.lastIndexOf('}');
                                if (lastBrace > startIndex) {
                                    if (lastBrace > lastParsedBrace && (Date.now() - lastAnkiParseTime > 2000)) {
                                        lastAnkiParseTime = Date.now();
                                        lastParsedBrace = lastBrace;
                                        let mergedJson = cleanFullTextForParsing.substring(startIndex, lastBrace + 1);
                                        mergedJson = mergedJson.replace(/\}\s*\][\s\S]*?\[\s*\{/g, '},{');
                                        let testJson = mergedJson + ']';
                                        testJson = testJson.replace(/,\s*\]/g, ']');
                                        try {
                                            const parsedArray = JSON.parse(testJson);
                                            if (Array.isArray(parsedArray) && parsedArray.length > parsedAnkiCardsList.length) {
                                                for (let i = parsedAnkiCardsList.length; i < parsedArray.length; i++) {
                                                    if (parsedArray[i] && parsedArray[i].question) {
                                                        const newCard = processAndFixAnkiCard(parsedArray[i], hierarchyMap, rootDeckName, isFlashcardGenMode);
                                                        parsedAnkiCardsList.push(newCard);
                                                    }
                                                }
                                            }
                                        } catch(e) {
                                            // Incomplete JSON string yet, ignore
                                        }
                                    }
                                }
                            }
                            // FIX: strip the raw Anki JSON from the displayed text —
                            // the cards are rendered by the Anki cards UI from the
                            // ankiCards payload below, so the chat bubble must only
                            // show prose (never raw JSON).
                            yield { type: 'chunk', payload: { text: stripAnkiJsonFromDisplayText(fullText, parsedAnkiCardsList.length), ankiCards: [...parsedAnkiCardsList] } };
                        } else {
                            yield { type: 'text_chunk', payload: { text: fullText } };
                        }
                    }
                }
            } catch (streamErr: any) {
                // 503 mid-stream: preserve partial answer, surface friendly message, and allow retry
                if (is503Error(streamErr)) {
                    streamHasError = true;
                    console.warn("Stream 503 high-demand:", streamErr);
                    yield { type: 'tool_start', payload: { toolName: '⚠️ Model overloaded (503) — preserving partial answer.' } };
                    // If we already have text, keep it; don't discard. Break to final response handling below.
                    // The outer catch will NOT fire — we handle 503 here as a soft completion.
                    if (fullText.trim().length > 0) {
                        // Mark as soft error so the while loop exits to final yield with partial answer
                        // Don't throw — let the final response_complete carry the partial answer + evidence
                        // CONTINUATION RETRY: a 503 mid-stream usually truncates the answer.
                        // Retry ONCE after a short cooldown so the model can finish the
                        // remaining content instead of delivering a cut-off response.
                        if (fiftyRetryCount < 1) {
                            fiftyRetryCount++;
                            yield { type: 'tool_start', payload: { toolName: '⚠️ Model overloaded (503) — retrying to complete the answer (1/1)...' } };
                            await new Promise(r => setTimeout(r, 8000));
                            try {
                                resultStream = await activeChat.sendMessageStream({
                                    message: [{ text: "Continue your previous answer exactly where you left off. Do not repeat anything you already wrote, do not restate the question, and do not add apologies or prefaces — simply keep writing the remaining content." }]
                                });
                                streamHasError = false;
                                continue; // retry the while(true) loop with new stream
                            } catch (contErr: any) {
                                console.warn("503 continuation retry failed:", contErr);
                                // fall through — deliver the partial answer below
                            }
                        }
                    } else {
                        // No text yet — treat as retryable: try next model if available
                        const nextIdx = currentModelIndex + 1;
                        if (nextIdx < modelFallbackChain.length) {
                            const nextModel = modelFallbackChain[nextIdx];
                            yield { type: 'tool_start', payload: { toolName: `Retrying with ${nextModel}...` } };
                            quotaAwareModelManager.markExhausted(modelFallbackChain[currentModelIndex], 15000, '503 mid-stream');
                            currentModelIndex = nextIdx;
                            // Re-create chat with next model and retry the same message
                            try {
                                const retryConfig: any = {
                                    model: nextModel,
                                    config: { systemInstruction, tools: tools.length > 0 ? tools : undefined },
                                    history: buildApiHistory(history, systemInstruction, messageParts)
                                };
                                const retryChat = getAiClient()!.chats.create(retryConfig);
                                resultStream = await retryChat.sendMessageStream({ message: messageParts });
                                activeChat = retryChat;
                                streamHasError = false;
                                continue; // retry the while(true) loop with new stream
                            } catch (retryErr) {
                                console.warn("503 retry failed:", retryErr);
                            }
                        }
                    }
                } else {
                    streamHasError = true;
                    console.warn("Stream error encountered:", streamErr);
                    const streamErrStr = (streamErr?.message || JSON.stringify(streamErr)).toLowerCase();
                    if (streamErrStr.includes('incomplete json')) {
                        yield { type: 'tool_start', payload: { toolName: '⚠️ Stream completed (incomplete JSON).' } };
                    }
                }
            }

            if (functionCalls.length > 0 && toolCallCount < 3) {
                toolCallCount++;
                const toolResponses: Part[] = [];
                const additionalParts: Part[] = [];
                
                for (const call of functionCalls) {
                    if (call.name === 'fetch_inline_images') {
                        const urls = call.args.urls as string[];
                        yield { type: 'tool_start', payload: { toolName: `Fetching ${urls.length} requested images...` } };
                        const images = (await Promise.all(urls.map(url => fetchImageAsPart(url)))).filter(Boolean) as Part[];
                        additionalParts.push(...images);
                        toolResponses.push({
                            functionResponse: {
                                name: call.name,
                                response: { success: true, fetchedCount: images.length }
                            }
                        });
                    } else if (call.name === 'execute_python') {
                        const code = call.args.code as string;
                        const timeout = call.args.timeout as number || 30;
                        yield { type: 'tool_start', payload: { toolName: `Executing Python code (${code.length} chars)...` } };
                        try {
                            const { rlmService } = await import('./rlmService');
                            await rlmService.initialize();
                            const result = await rlmService.executePython(code, timeout);
                            toolResponses.push({
                                functionResponse: {
                                    name: call.name,
                                    response: result as unknown as Record<string, unknown>
                                }
                            });
                        } catch (e: any) {
                            toolResponses.push({
                                functionResponse: {
                                    name: call.name,
                                    response: { success: false, error: e.message }
                                }
                            });
                        }
                    } else if (call.name === 'execute_javascript') {
                        const code = call.args.code as string;
                        const timeout = call.args.timeout as number || 30;
                        yield { type: 'tool_start', payload: { toolName: `Executing JavaScript code (${code.length} chars)...` } };
                        try {
                            const { rlmService } = await import('./rlmService');
                            await rlmService.initialize();
                            const result = await rlmService.executeJavaScript(code, timeout);
                            toolResponses.push({
                                functionResponse: {
                                    name: call.name,
                                    response: result as unknown as Record<string, unknown>
                                }
                            });
                        } catch (e: any) {
                            toolResponses.push({
                                functionResponse: {
                                    name: call.name,
                                    response: { success: false, error: e.message }
                                }
                            });
                        }
                    } else if (call.name === 'search_files') {
                        const query = call.args.query as string;
                        const path = call.args.path as string | undefined;
                        const maxResults = call.args.maxResults as number || 20;
                        yield { type: 'tool_start', payload: { toolName: `Searching files for "${query}"...` } };
                        try {
                            const { rlmService } = await import('./rlmService');
                            await rlmService.initialize();
                            const result = await rlmService.searchFiles(query, path, maxResults);
                            toolResponses.push({
                                functionResponse: {
                                    name: call.name,
                                    response: result as unknown as Record<string, unknown>
                                }
                            });
                        } catch (e: any) {
                            toolResponses.push({
                                functionResponse: {
                                    name: call.name,
                                    response: { success: false, error: e.message }
                                }
                            });
                        }
                    } else if (call.name === 'read_file') {
                        const path = call.args.path as string;
                        const maxSize = call.args.maxSize as number || 1048576;
                        yield { type: 'tool_start', payload: { toolName: `Reading file: ${path}` } };
                        try {
                            const { rlmService } = await import('./rlmService');
                            await rlmService.initialize();
                            const result = await rlmService.readFile(path, maxSize);
                            toolResponses.push({
                                functionResponse: {
                                    name: call.name,
                                    response: (result || {}) as unknown as Record<string, unknown>
                                }
                            });
                        } catch (e: any) {
                            toolResponses.push({
                                functionResponse: {
                                    name: call.name,
                                    response: { success: false, error: e.message }
                                }
                            });
                        }
                    } else if (call.name === 'write_file') {
                        const path = call.args.path as string;
                        const content = call.args.content as string;
                        const mode = call.args.mode as string || 'write';
                        yield { type: 'tool_start', payload: { toolName: `Writing file: ${path} (${content.length} chars)` } };
                        try {
                            const { rlmService } = await import('./rlmService');
                            await rlmService.initialize();
                            const rlmMode = mode === 'append' ? 'a' : 'w';
                            const result = await rlmService.writeFile(path, content, rlmMode);
                            toolResponses.push({
                                functionResponse: {
                                    name: call.name,
                                    response: { success: result }
                                }
                            });
                        } catch (e: any) {
                            toolResponses.push({
                                functionResponse: {
                                    name: call.name,
                                    response: { success: false, error: e.message }
                                }
                            });
                        }
                    } else if (call.name === 'list_files') {
                        const path = call.args.path as string;
                        const recursive = call.args.recursive as boolean || false;
                        yield { type: 'tool_start', payload: { toolName: `Listing files in: ${path}` } };
                        try {
                            const { rlmService } = await import('./rlmService');
                            await rlmService.initialize();
                            const result = await rlmService.listFiles(path, recursive);
                            toolResponses.push({
                                functionResponse: {
                                    name: call.name,
                                    response: { results: result } as unknown as Record<string, unknown>
                                }
                            });
                        } catch (e: any) {
                            toolResponses.push({
                                functionResponse: {
                                    name: call.name,
                                    response: { success: false, error: e.message }
                                }
                            });
                        }
                    } else if (call.name === 'web_fetch') {
                        const url = call.args.url as string;
                        const options = call.args.options as any;
                        yield { type: 'tool_start', payload: { toolName: `Fetching web content: ${url}` } };
                        try {
                            const { rlmService } = await import('./rlmService');
                            await rlmService.initialize();
                            const result = await rlmService.webFetch(url, options);
                            toolResponses.push({
                                functionResponse: {
                                    name: call.name,
                                    response: (result || {}) as unknown as Record<string, unknown>
                                }
                            });
                        } catch (e: any) {
                            toolResponses.push({
                                functionResponse: {
                                    name: call.name,
                                    response: { success: false, error: e.message }
                                }
                            });
                        }
                    } else if (call.name === 'run_command') {
                        const command = call.args.command as string;
                        const args = call.args.args as string[] || [];
                        const options = call.args.options as any;
                        yield { type: 'tool_start', payload: { toolName: `Running command: ${command} ${args.join(' ')}` } };
                        try {
                            const { rlmService } = await import('./rlmService');
                            await rlmService.ensureInitialized();
                            const result = await rlmService.runCommand(command, args, options);
                            toolResponses.push({
                                functionResponse: {
                                    name: call.name,
                                    response: (result || {}) as unknown as Record<string, unknown>
                                }
                            });
                        } catch (e: any) {
                            toolResponses.push({
                                functionResponse: {
                                    name: call.name,
                                    response: { success: false, error: e.message }
                                }
                            });
                        }
                    } else if (call.name === 'execute_oversized_task') {
                        const task = call.args.task as string;
                        const files = call.args.files as string[] | undefined;
                        const maxSubtasks = call.args.maxSubtasks as number | undefined;
                        yield { type: 'tool_start', payload: { toolName: `Executing oversized task (${task.slice(0, 60)}...)...` } };
                        try {
                            const { rlmService } = await import('./rlmService');
                            await rlmService.ensureInitialized();
                            const result = await rlmService.executeOversizedTask({
                                content: task,
                                question: task,
                                context: files && files.length ? `Related files: ${files.join(', ')}` : '',
                                config: maxSubtasks ? { maxChunks: maxSubtasks } : undefined
                            });
                            toolResponses.push({
                                functionResponse: {
                                    name: call.name,
                                    response: (result || {}) as unknown as Record<string, unknown>
                                }
                            });
                        } catch (e: any) {
                            toolResponses.push({
                                functionResponse: {
                                    name: call.name,
                                    response: { success: false, error: e.message }
                                }
                            });
                        }
                    }
                    /* OSINT tool handlers disabled (code commented out, not deleted):
                    else if (call.name === 'ensure_osint_tools') {
                        const toolsList = (call.args.tools as string[]) || ['osint-ai', 'maigret'];
                        yield { type: 'tool_start', payload: { toolName: `Ensuring OSINT tools installed (${toolsList.join(', ')})...` } };
                        try {
                            const { rlmService } = await import('./rlmService');
                            await rlmService.ensureInitialized();
                            const result = await rlmService.ensureOsintTools(toolsList);
                            toolResponses.push({
                                functionResponse: {
                                    name: call.name,
                                    response: (result || {}) as unknown as Record<string, unknown>
                                }
                            });
                        } catch (e: any) {
                            toolResponses.push({
                                functionResponse: {
                                    name: call.name,
                                    response: { success: false, error: e.message }
                                }
                            });
                        }
                    } else if (call.name === 'osint_lookup') {
                        const target = call.args.target as string;
                        const targetType = (call.args.targetType as string) || 'auto';
                        const extraArgs = (call.args.extraArgs as string[]) || [];
                        yield { type: 'tool_start', payload: { toolName: `Running OSINT lookup on "${target}"...` } };
                        try {
                            const { rlmService } = await import('./rlmService');
                            await rlmService.ensureInitialized();
                            const result = await rlmService.osintLookup(target, targetType, extraArgs);
                            toolResponses.push({
                                functionResponse: {
                                    name: call.name,
                                    response: (result || {}) as unknown as Record<string, unknown>
                                }
                            });
                        } catch (e: any) {
                            toolResponses.push({
                                functionResponse: {
                                    name: call.name,
                                    response: { success: false, error: e.message }
                                }
                            });
                        }
                    } else if (call.name === 'maigret_search') {
                        const username = call.args.username as string;
                        const topSites = call.args.topSites as number | undefined;
                        yield { type: 'tool_start', payload: { toolName: `Running maigret search for "${username}"...` } };
                        try {
                            const { rlmService } = await import('./rlmService');
                            await rlmService.ensureInitialized();
                            const result = await rlmService.maigretSearch(username, [], 300, topSites);
                            toolResponses.push({
                                functionResponse: {
                                    name: call.name,
                                    response: (result || {}) as unknown as Record<string, unknown>
                                }
                            });
                        } catch (e: any) {
                            toolResponses.push({
                                functionResponse: {
                                    name: call.name,
                                    response: { success: false, error: e.message }
                                }
                            });
                        }
                    }
                    */
                }
                
                if (toolResponses.length > 0) {
                    yield { type: 'tool_start', payload: { toolName: 'Continuing response...' } };
                    // Wrap with cooldown retries: a 429/503 here previously
                    // propagated raw JSON to the outer catch and killed the loop.
                    let toolContRetries = 0;
                    let toolContSuccess = false;
                    while (toolContRetries < 3 && !toolContSuccess) {
                        try {
                            resultStream = await activeChat.sendMessageStream({
                                message: [...toolResponses, ...additionalParts]
                            });
                            toolContSuccess = true;
                        } catch (tcErr: any) {
                            toolContRetries++;
                            const tcStr = tcErr?.message || JSON.stringify(tcErr);
                            if (isQuotaOrDemandError(tcErr) || isModelUnavailableError(tcErr)) {
                                const waitTime = toolContRetries === 1 ? 15000 : 30000;
                                yield { type: 'tool_start', payload: { toolName: `API limit hit while continuing (${toolContRetries}/3) — cooling down ${waitTime / 1000}s...` } };
                                console.warn(`Tool-continue hit API limit, waiting ${waitTime}ms:`, tcStr.substring(0, 200));
                                await new Promise(r => setTimeout(r, waitTime));
                            } else {
                                console.warn("Tool-continue stream error, retrying in 10s:", tcErr);
                                await new Promise(r => setTimeout(r, 10000));
                            }
                        }
                    }
                    if (!toolContSuccess) {
                        yield { type: 'tool_start', payload: { toolName: 'Failed to continue after tool calls. Generating final answer from gathered context...' } };
                        // Force a final no-tools generation so the user still gets an answer
                        try {
                            const finalChat = getAiClient()!.chats.create({
                                model: modelFallbackChain[currentModelIndex],
                                config: { systemInstruction, tools: undefined },
                                history: buildApiHistory(history, systemInstruction, messageParts)
                            });
                            resultStream = await finalChat.sendMessageStream({
                                message: [...messageParts, { text: "You have used all available tool calls. Based on ALL the context and tool results you have gathered so far, write your complete final answer NOW. Do not call any more tools — respond with text only. IMPORTANT: You MUST cite your sources inline using [src_1], [src_2] markers (matching the [src_N] IDs in your context) immediately after the claims they support. Citations are MANDATORY." }]
                            });
                            activeChat = finalChat;
                            continue;
                        } catch (finalGenErr: any) {
                            console.warn("Forced final generation after tool-continue failure:", finalGenErr);
                            break;
                        }
                    }
                    continue; // Loop again to process the new stream
                }
            } else if (functionCalls.length > 0 && toolCallCount >= 3) {
                console.warn("Max tool call limit reached. Ignoring further tool calls.");
                // GUARANTEED-ANSWER PATH: the model spent all its turns on tool calls
                // and never wrote any text. If we break here with an empty fullText,
                // the user gets an empty response bubble. Force one final generation
                // with NO tools so the model must produce the actual answer text.
                if (fullText.trim().length === 0) {
                    yield { type: 'tool_start', payload: { toolName: 'Tool calls exhausted — generating final answer...' } };
                    try {
                        const finalChat = getAiClient()!.chats.create({
                            model: modelFallbackChain[currentModelIndex],
                            config: { systemInstruction, tools: undefined },
                            history: buildApiHistory(history, systemInstruction, messageParts)
                        });
                        resultStream = await finalChat.sendMessageStream({
                            message: [...messageParts, { text: "You have used all available tool calls. Based on ALL the context and tool results you have gathered so far, write your complete final answer NOW. Do not call any more tools — respond with text only. IMPORTANT: You MUST cite your sources inline using [src_1], [src_2] markers (matching the [src_N] IDs in your context) immediately after the claims they support. Citations are MANDATORY." }]
                        });
                        activeChat = finalChat;
                        continue; // Loop to stream the forced final answer
                    } catch (finalGenErr: any) {
                        console.warn("Forced final generation failed:", finalGenErr);
                        break; // deliver whatever we have (may be empty) rather than erroring
                    }
                }
            }
            
            // Auto-continue for flashcards ONLY if genuinely generating Anki Card JSON array
            const cleanedFullText = fullText.replace(/```json/gi, '').replace(/```/g, '').trim();
            const isGeneratingAnkiJSON = cleanedFullText.startsWith('[') &&
                                        (cleanedFullText.includes('"question"') || cleanedFullText.includes('"deck_name"') || cleanedFullText.includes('"flashcards"'));
            const isArrayUnclosed = isGeneratingAnkiJSON && !cleanedFullText.endsWith(']');
            
            if (fullText.includes('ALL_DONE') || streamHasError) {
                // COUNT MATCHING: when the model signals ALL_DONE but the user
                // explicitly requested more cards than were generated, allow ONE
                // extra bounded round-trip to reach the requested count. The
                // ALL_DONE marker is stripped first so the JSON parses stay clean.
                if (fullText.includes('ALL_DONE') && !streamHasError && isAnkiPersonality &&
                    requestedCardCount > 0 && parsedAnkiCardsList.length < requestedCardCount &&
                    autoContinueCount < 100 && countMatchContinuationUsed < 1) {
                    countMatchContinuationUsed++;
                    fullText = fullText.replace('ALL_DONE', '');
                    autoContinueCount++;
                    yield { type: 'tool_start', payload: { toolName: `Requested ${requestedCardCount} questions but generated ${parsedAnkiCardsList.length} — asking for the remaining cards (1/1)...` } };
                    await new Promise(r => setTimeout(r, 800));
                    try {
                        resultStream = await activeChat.sendMessageStream({
                            message: [{ text: `You have generated ${parsedAnkiCardsList.length} flashcards so far, but the user requested EXACTLY ${requestedCardCount}. Output another valid JSON array \`[ { ... } ]\` containing the NEXT batch of flashcards to reach the requested count. Do not repeat cards you already generated. Do not add any conversational text. If you truly cannot generate more, reply ONLY with the exact text 'ALL_DONE'.` }]
                        });
                        continue; // loop again to stream the remaining cards
                    } catch (countContErr: any) {
                        console.warn("Count-match continuation failed:", countContErr);
                        break; // deliver what we have
                    }
                }
                break;
 }

            // Generalized MAX_TOKENS auto-continuation: when a regular (non-flashcard)
            // answer gets cut off at the model's output limit, keep generating so the
            // AI can produce longer answers instead of stopping mid-sentence.
            if (!isGeneratingAnkiJSON && streamFinishedReason === 'MAX_TOKENS' && autoContinueCount < 10) {
                autoContinueCount++;
                yield { type: 'tool_start', payload: { toolName: `Answer hit the output limit — continuing for a longer response (${autoContinueCount}/10)...` } };
                try {
                    resultStream = await activeChat.sendMessageStream({
                        message: [{ text: "Continue your previous answer exactly where you left off. Do not repeat anything you already wrote, do not restate the question, and do not add apologies or prefaces — simply keep writing the remaining content." }]
                    });
                    continue; // while(true) keeps appending to fullText and streaming text_chunk
                } catch (contErr: any) {
                    if (isTokenLimitError(contErr)) {
                        console.warn("Auto-continue hit the input token limit — delivering the answer so far.");
                    } else {
                        console.warn("General auto-continue failed:", contErr);
                    }
                    break; // deliver what we have rather than erroring out
                }
            }

            if (!isGeneratingAnkiJSON) {
                break;
            }

            const streamStoppedAndClosed = streamFinishedReason === 'STOP' && isGeneratingAnkiJSON && !isArrayUnclosed;

            // If we hit max tokens while generating JSON, OR array is unclosed, OR we just finished a batch of JSON flashcards and need more
            if (isGeneratingAnkiJSON && (streamFinishedReason === 'MAX_TOKENS' || isArrayUnclosed || streamStoppedAndClosed) && isAnkiPersonality && autoContinueCount < 100) {
                autoContinueCount++;
                yield { type: 'tool_start', payload: { toolName: `Generating more flashcards (Found ${parsedAnkiCardsList.length} so far)...` } };
                
                // SPEED FIX: the previous 6s settle wait before EVERY auto-continue
                // (up to 100 continues) added up to 600s of pure waiting — the main
                // cause of the 798s MCQ generation time. An 800ms settle delay is
                // enough for the finished stream to fully close before continuing.
                // The continue prompt logic, ALL_DONE handling, and flashcard
                // quality/mechanisms are completely unchanged.
                await new Promise(r => setTimeout(r, 800));
                
                let continuePrompt = "Please continue generating exactly where you left off. Output only the JSON slice starting from the exact next character.";
                if (streamStoppedAndClosed) {
                    // COUNT MATCHING: tell the model exactly how many cards the user
                    // requested and how many have been generated so far, so it targets
                    // the requested count instead of stopping early.
                    const countTarget = requestedCardCount > 0
                        ? ` The user requested EXACTLY ${requestedCardCount} question(s)/card(s). You have generated ${parsedAnkiCardsList.length} so far.`
                        : '';
                    continuePrompt = "Have you extracted EVERY SINGLE possible flashcard from the provided text/questions?" + countTarget + " If YES and you are 100% finished, reply ONLY with the exact text 'ALL_DONE'. If NO, output another valid JSON array `[ { ... } ]` containing the NEXT batch of flashcards. Do not add any conversational text.";
                }

                let continueSuccess = false;
                let continueRetries = 0;
                const maxContinueRetries = 3;
                
                while (!continueSuccess && continueRetries < maxContinueRetries) {
                    try {
                        resultStream = await activeChat.sendMessageStream({
                            message: [{ text: continuePrompt }]
                        });
                        continueSuccess = true;
                    } catch (contErr: any) {
                        const contErrStr = contErr.message || JSON.stringify(contErr);
                        continueRetries++;
                        
                        // Check if this is a model-unavailable error
                        if (isModelUnavailableError(contErr)) {
                            console.warn(`Model unavailable during auto-continue: ${contErrStr.substring(0, 200)}`);
                            yield { type: 'tool_start', payload: { toolName: `Model unavailable during continue. Trying next model...` } };
                            // We can't easily switch models mid-conversation, so break
                            break;
                        }
                        
                        // Check if this is a quota error
                        if (isQuotaOrDemandError(contErr)) {
                            let waitTime = 30000; // Wait 30 sec for quota reset (free tier RPM resets in 60s)
                            yield { type: 'tool_start', payload: { toolName: 'API Quota limit reached. Pausing for 30 seconds to cool down...' } };
                            console.warn("API Quota limit reached during auto-continue. Pausing 30s...");
                            await new Promise(r => setTimeout(r, waitTime));
                            // Retry after waiting
                            continue;
                        }
                        
                        // Other error
                        console.warn("Error during auto-continue stream, retrying in 10 seconds...", contErr);
                        await new Promise(r => setTimeout(r, 10000));
                    }
                }
                
                if (!continueSuccess) {
                    yield { type: 'tool_start', payload: { toolName: 'Failed to continue generation after retries. Stopping.' } };
                    break;
                }
                continue;
            }
            
            break; // Exit loop if no function calls or limits reached
        }

        // 7. Parse Response for Special Actions (Anki, Mermaid, etc.)
        // Simple regex check for Mermaid blocks
        const mermaidMatch = fullText.match(/```mermaid([\s\S]*?)```/);
        const generatedFiles: GeneratedFile[] = [];
        
        if (mermaidMatch) {
            generatedFiles.push({
                fileName: 'diagram.mmd',
                content: mermaidMatch[1].trim(),
                fileType: 'mermaid',
                mimeType: 'text/plain'
            });
        }

        // Check for Anki JSON (ExamPal personality, or aurepal in flashcard-gen mode)
        let ankiCards: AnkiCard[] = parsedAnkiCardsList.length > 0 ? parsedAnkiCardsList : [];
        if (isAnkiPersonality) {
             try {
                 const cleanFullTextForParsing = fullText.replace(/```json/gi, '').replace(/```/g, '');
                 const arrayMatch = cleanFullTextForParsing.match(/\[\s*\{/);
                 if (arrayMatch && arrayMatch.index !== undefined) {
                     const startIndex = arrayMatch.index;
                     const lastBrace = cleanFullTextForParsing.lastIndexOf('}');
                     if (lastBrace > startIndex) {
                         let mergedJson = cleanFullTextForParsing.substring(startIndex, lastBrace + 1);
                         mergedJson = mergedJson.replace(/\}\s*\][\s\S]*?\[\s*\{/g, '},{');
                         let jsonStr = mergedJson + ']';
                         // Fix trailing commas
                         jsonStr = jsonStr.replace(/,\s*\]/g, ']');
                         let parsed: any;
                         try {
                             parsed = JSON.parse(jsonStr);
                         } catch (parseErr) {
                             // COUNT MATCHING: jsonrepair fallback — the merged array can
                             // still be malformed (truncated slices, stray commas) after a
                             // quota-interrupted run; repair it so every generated card
                             // reaches the Anki cards UI instead of being dropped.
                             try {
                                 parsed = JSON.parse(jsonrepair(jsonStr));
                             } catch (repairErr) {
                                 console.warn('Final Anki JSON parse + jsonrepair failed:', repairErr);
                                 parsed = null;
                             }
                         }
                         if (Array.isArray(parsed) && parsed.length > ankiCards.length) {
                             ankiCards = parsed.map(c => processAndFixAnkiCard(c, hierarchyMap, rootDeckName, isFlashcardGenMode));
                         }
                     }
                 }
             } catch (e) {
                 // Ignore parsing errors, it might just be text
             }
             // MARKDOWN-QCM FALLBACK: if no JSON array was detected (the model
             // ignored the FLASHCARD GENERATION MODE mandate and answered in
             // markdown QCM format), parse the markdown QCM blocks into AnkiCard
             // objects so the Anki cards UI appears regardless of model behavior.
             if (ankiCards.length === 0 && isFlashcardGenMode) {
                 try {
                     const mdCards = parseMarkdownQcmToAnkiCards(fullText, hierarchyMap, rootDeckName);
                     if (mdCards.length > 0) {
                         ankiCards = mdCards;
                         console.log(`Markdown QCM fallback: converted ${mdCards.length} cards to Anki cards UI.`);
                     }
                 } catch (mdErr) {
                     console.warn('Markdown QCM fallback parse failed:', mdErr);
                 }
             }
        }

        // 8. (Removed redundant citation replacement)

        // 9. Yield Final Complete Response
        // FIX: for ExamPal, strip the raw Anki JSON from the displayed answer —
        // the cards are rendered by the Anki cards UI from the ankiCards payload
        // below, so the answer text must only contain prose (never JSON). This
        // also fixes Copy Text / Generate Audio, which read the raw answer.
        const displayAnswer = (isAnkiPersonality && ankiCards.length > 0)
            ? stripAnkiJsonFromDisplayText(fullText, ankiCards.length)
            : fullText;
        yield {
            type: 'response_complete',
            payload: {
                answer: ensureInlineCitations(displayAnswer, evidence),
                mediaToRender: autoScopeResult?.mediaToRender || [],
                evidence: evidence,
                generatedFiles: generatedFiles.length > 0 ? generatedFiles : undefined,
                ankiCards: ankiCards.length > 0 ? ankiCards : undefined,
                groundingChunks: groundingChunks,
                personality: personalityKey
            }
        };

    } catch (error: any) {
        // 503 high-demand: preserve partial answer if we have one, don't show raw JSON error
        // Note: fullText/evidence/groundingChunks may be out of scope if error happened before streaming;
        // guard with typeof checks.
        try {
            const maybe503 = (error as any)?.status === 503 || (error as any)?.code === 503;
            const raw = error?.message || JSON.stringify(error);
            const lower = String(raw).toLowerCase();
            const looks503 = maybe503 || lower.includes('503') || lower.includes('high demand') || lower.includes('unavailable') || lower.includes('spikes in demand');
            if (looks503) {
                let friendly = "The AI model is experiencing high demand right now. Please try again in a few seconds. This is temporary and usually resolves quickly.";
                try { friendly = get503FriendlyMessage(); } catch {}
                const hasPartial = typeof fullText === 'string' && fullText.trim().length > 0;
                if (hasPartial) {
                    console.warn("503 at top-level but partial answer exists — delivering soft completion");
                    const ev = typeof evidence !== 'undefined' ? evidence : [];
                    const gc = typeof groundingChunks !== 'undefined' ? groundingChunks : [];
                    const pk = typeof personalityKey !== 'undefined' ? personalityKey : 'aurepal';
                    yield {
                        type: 'response_complete',
                        payload: {
                            answer: (fullText as string) + `\n\n> ⚠️ _${friendly}_`,
                            mediaToRender: [],
                            evidence: ev,
                            groundingChunks: gc,
                            personality: pk
                        }
                    };
                    return;
                }
                console.warn("Gemini 503 high-demand (no partial answer):", error);
                yield { type: 'error', payload: { message: friendly } };
                return;
            }
        } catch {}
        // 429 quota/RESOURCE_EXHAUSTED: never dump raw JSON to the user. If a
        // partial answer was already streamed, deliver it with a friendly note;
        // otherwise show a clear cooldown message.
        try {
            const maybe429 = (error as any)?.status === 429 || (error as any)?.code === 429
                || String(error?.message || '').toLowerCase().includes('resource_exhausted')
                || String(error?.message || '').toLowerCase().includes('quota');
            if (maybe429 && !isTokenLimitError(error)) {
                const hasPartial = typeof fullText === 'string' && fullText.trim().length > 0;
                if (hasPartial) {
                    console.warn("429 quota at top-level but partial answer exists — delivering soft completion");
                    const ev = typeof evidence !== 'undefined' ? evidence : [];
                    const gc = typeof groundingChunks !== 'undefined' ? groundingChunks : [];
                    const pk = typeof personalityKey !== 'undefined' ? personalityKey : 'aurepal';
                    yield {
                        type: 'response_complete',
                        payload: {
                            answer: ensureInlineCitations((fullText as string), ev) + "\n\n> ⚠️ _API rate limit reached — this answer may be incomplete. Please try again in about a minute._",
                            mediaToRender: [],
                            evidence: ev,
                            groundingChunks: gc,
                            personality: pk
                        }
                    };
                    return;
                }
                console.warn("Gemini 429 quota (no partial answer):", error);
                yield { type: 'error', payload: { message: "API rate limit reached (quota). Please wait about a minute and try again — free-tier limits reset automatically." } };
                return;
            }
        } catch {}
        const errorStr = JSON.stringify(error);
        if (errorStr.includes('Rpc failed due to xhr error') || errorStr.includes('http status code: 0')) {
            console.warn("Gemini Agent Network Error (likely CORS or offline):", error);
            yield { type: 'error', payload: { message: "Network error communicating with AI. Please check your connection or try again later." } };
        } else if (isTokenLimitError(error)) {
            // The context window was exceeded even after every budgeted trim.
            // NEVER surface this as an error to the user — fall back to the
            // guaranteed-answer path (hard trims, then chunked map-reduce).
            console.warn("Gemini input token limit exceeded after all trims — engaging last-resort answer path:", error);
            if (fullText.trim().length > 0) {
                // We already streamed a real (partial) answer — deliver it with a note.
                yield {
                    type: 'response_complete',
                    payload: {
                        answer: fullText + "\n\n> ℹ️ _The conversation is extremely large, so this answer covers what was processed so far. Start a new chat for the best results on huge attachments._",
                        mediaToRender: [],
                        evidence: evidence,
                        groundingChunks: groundingChunks,
                        personality: personalityKey
                    }
                };
                return;
            }
            try {
                let lastResortText = '';
                for await (const update of runLastResortAnswer(history, userMessage, personalityKey, abortSignal)) {
                    if (update.type === 'text_chunk') lastResortText = String((update.payload as any)?.text ?? lastResortText);
                    yield update;
                }
                if (lastResortText.trim().length > 0) {
                    yield {
                        type: 'response_complete',
                        payload: {
                            answer: lastResortText,
                            mediaToRender: [],
                            evidence: evidence,
                            groundingChunks: groundingChunks,
                            personality: personalityKey
                        }
                    };
                    return;
                }
            } catch (lrErr: any) {
                console.error("Last-resort answer path failed:", lrErr);
            }
            // Absolute final safety net: still answer with something useful.
            yield {
                type: 'response_complete',
                payload: {
                    answer: "Your message and conversation history are so large that they exceed even the model's maximum context window (over 1 million tokens), so I couldn't process all of it in one go. I can still help! Try one of these:\n\n1. **Start a new chat** and re-attach just the file(s) you want me to look at.\n2. **Paste a smaller excerpt** of the content you want analysed.\n3. **Ask a more specific question** about a portion of your notes.\n\nWhat would you like me to focus on?",
                    mediaToRender: [],
                    evidence: [],
                    groundingChunks: [],
                    personality: personalityKey
                }
            };
            return;
        } else {
            console.error("Gemini Agent Error:", error);
            yield { type: 'error', payload: { message: error.message || "An error occurred during AI processing." } };
        }
    }
}

/**
 * AI-powered Mermaid diagram fixer with multi-round healing loop.
 * Uses a lightweight model to fix common Mermaid syntax errors.
 * If the first fix fails, feeds the new error back for up to 3 rounds.
 */
export async function fixMermaidDiagram(brokenCode: string, errorMessage: string): Promise<string | null> {
    if (!getAiClient()) return null;
    
    let currentCode = brokenCode;
    let currentError = errorMessage;
    
    // Model fallback chain — same as the main chat, so quota exhaustion on one model
    // doesn't kill all healing rounds.
    // Updated 2026-08-06 per https://ai.google.dev/gemini-api/docs/models
    // All models below are free-tier. Ordered by speed/cost (fastest first for healing).
    const MODEL_FALLBACK_CHAIN = [
        'gemini-3.6-flash',          // Fast 2.5 Flash
        'gemini-3.5-flash-lite',     // Fast Flash-Lite
        'gemini-3.7-flash',          // Gemini 3.7 Flash
        'gemini-flash-latest',       // Flash alias
        'gemini-3.6-flash-lite',     // 2.5 Flash-Lite
    ];
    
    // Try each model in the chain — return first successful fix
    for (const model of MODEL_FALLBACK_CHAIN) {
        try {
            const prompt = `You are a Mermaid.js syntax expert. Fix the following broken Mermaid diagram code.

ERROR MESSAGE:
${currentError}

BROKEN CODE:
\"..."mermaid
${currentCode}
\"..."

CRITICAL SYNTAX RULES (Mermaid 11.x):
1. ANY node label that contains parentheses (), brackets [], LaTeX ($), or punctuation MUST be enclosed in double quotes: A["Label (text)"].
2. DO NOT split labels across multiple quotes ("Part1" "Part2"). Use a single pair of quotes ("Part1 Part2").
3. KEEP node definitions on a single line. Use <br/> for line breaks inside text.
4. Escape internal double quotes with &quot;.
5. Hex colors in classDef and style MUST use canonical unquoted Mermaid syntax: classDef myClass fill:#ffebee,stroke:#c62828,color:#000000 (DO NOT use quotes around hex values!).
6. classDef and class assignments MUST be placed OUTSIDE subgraphs.
7. direction MUST be on its own line.
8. Edge labels MUST use pipe syntax: A -->|"label"| B.
9. Dotted arrows: A -.-> B. Thick arrows: A ==> B.
10. end keyword MUST be on its own line.
11. ABSOLUTELY MANDATORY: NEVER simplify, truncate, summarize, or alter the diagram content or nodes. FIX ONLY SYNTAX ERRORS. Retain 100% of all nodes, text labels, connections, class assignments, and styling intact.
12. classDef MUST be placed OUTSIDE subgraphs, at the TOP of the diagram (right after the flowchart/graph declaration), NEVER inside a subgraph body
13. style format: style NodeID fill:#hex,stroke:#hex,color:#hex (NO quotes around hex!)
14. class assignments (class A,B className) MUST be placed OUTSIDE subgraphs, after all subgraph definitions
15. Node labels containing parentheses () MUST use bracket-quote syntax: A["text (parens)"] NOT A(text (parens))

Return ONLY the fixed Mermaid code wrapped in \"..."mermaid ... \"...".
Do not add any explanations, comments, or extra text.

FIXED CODE:`;

            const response = await getAiClient()!.models.generateContent({
                model: model,
                contents: [{ parts: [{ text: prompt }] }],
                config: {
                    // temperature/top_p/top_k are DEPRECATED for Gemini 3.x models
                    maxOutputTokens: 4096,
                }
            });

            const text = response.text || '';
            const match = text.match(/```mermaid([\s\S]*?)```/);
            if (!match) {
                // Try without code fences
                const trimmed = text.trim();
                if (trimmed.length > 0 && (trimmed.startsWith('flowchart') || trimmed.startsWith('graph') || trimmed.startsWith('sequenceDiagram') || trimmed.startsWith('mindmap') || trimmed.startsWith('gantt') || trimmed.startsWith('pie') || trimmed.startsWith('classDiagram') || trimmed.startsWith('stateDiagram') || trimmed.startsWith('erDiagram'))) {
                    return trimmed;
                }
                continue;
            }
            
            const fixedCode = match[1].trim();
            if (fixedCode.length > 0) {
                return fixedCode;
            }
        } catch (e: any) {
            const errStr = e?.message || JSON.stringify(e);
            // STRICT quota check: only real 429 / RESOURCE_EXHAUSTED count.
            // Prevents non-quota errors from marking models as exhausted.
            const isQuota = e?.status === 429 || e?.code === 429 || errStr.toLowerCase().includes('resource_exhausted');
            if (isQuota) {
                console.warn(`[Mermaid] Model ${model} quota exhausted, trying next model...`);
                continue;
            }
            console.warn(`[Mermaid] AI fix with model ${model} failed:`, e);
            continue;
        }
    }
    
    // All models failed
    console.warn('[Mermaid] All AI models failed to fix the diagram');
    return null;
}

export async function generateSpeech(text: string, personality: AiPersonality = 'aurepal'): Promise<{data: string, mimeType: string} | null> {
    if (!getAiClient()) return null;
    try {
        // Mapping personality to voices
        let voiceName = 'Kore'; // Default
        switch (personality) {
            case 'jarvis': voiceName = 'Fenrir'; break;
            case 'socrates': voiceName = 'Puck'; break;
            case 'muse': voiceName = 'Charon'; break;
            default: voiceName = 'Kore';
        }

        // TTS model fallback chain (both available on free tier)
        const ttsModels = ['gemini-3.1-flash-tts-preview', 'gemini-3.6-flash-preview-tts'];
        let response: any = null;
        
        for (const ttsModel of ttsModels) {
            try {
                response = await getAiClient()!.models.generateContent({
                    model: ttsModel,
                    contents: [{ parts: [{ text: text }] }],
                    config: {
                        responseModalities: [Modality.AUDIO],
                        speechConfig: {
                            voiceConfig: {
                                prebuiltVoiceConfig: { voiceName: voiceName },
                            },
                        },
                    },
                });
                break; // Success, no need to try next model
            } catch (ttsErr: any) {
                console.warn(`[Speech] TTS model ${ttsModel} failed:`, ttsErr?.message?.substring(0, 100));
                // Try next model
            }
        }
        
        if (!response) return null;

        const inlineData = response.candidates?.[0]?.content?.parts?.[0]?.inlineData;
        if (!inlineData?.data) return null;
        
        return {
            data: inlineData.data,
            mimeType: inlineData.mimeType || 'audio/pcm;rate=24000'
        };

    } catch (error) {
        console.error("Speech generation failed:", error);
        return null;
    }
}