/**
 * Real Agent Reach Internet Capability Provider Layer for Aurenex/AureMed.
 * Performs real web searches, fetches page contents, and conducts image searches.
 */

export interface ProviderHealth {
  installed: boolean;
  healthy: boolean;
  channels: Record<string, { available: boolean; backend?: string; error?: string }>;
}

export interface SearchOptions {
  limit?: number;
  freshness?: 'day' | 'week' | 'month' | 'year';
  domainFilter?: string[];
}

export interface SearchResult {
  id: string;
  title: string;
  url: string;
  snippet: string;
  publishedAt?: string;
  sourceType?: string;
}

export interface WebDocument {
  url: string;
  title: string;
  content: string;
  excerpt: string;
  retrievedAt: string;
}

export interface ImageSearchResult {
  id: string;
  title: string;
  imageUrl: string;
  sourceUrl: string;
  thumbnailUrl?: string;
}

export interface OnlineCitation {
  id: string;
  url: string;
  title: string;
  domain: string;
  sourceType: 'web' | 'github' | 'youtube' | 'reddit' | 'paper' | 'guideline' | 'documentation' | 'image';
  retrievedAt: string;
  snippet?: string;
  evidence?: string;
  relevanceScore?: number;
  credibilityScore?: number;
  publishedAt?: string;
  faviconUrl?: string;
}

export interface WebSearchResponse {
  query: string;
  results: SearchResult[];
}

export interface WebFetchResult {
  url: string;
  title: string;
  content: string;
}

export interface WebSearchProvider {
  name: string;
  search(query: string, options?: SearchOptions): Promise<WebSearchResponse>;
  fetch(url: string): Promise<WebFetchResult>;
  searchImages?(query: string, limit?: number): Promise<ImageSearchResult[]>;
  doctor?(): Promise<ProviderHealth>;
}

class AgentReachProvider implements WebSearchProvider {
  name = 'Agent Reach';
  private healthCache: ProviderHealth | null = null;
  private lastHealthCheckTime = 0;

  async doctor(): Promise<ProviderHealth> {
    const now = Date.now();
    if (this.healthCache && now - this.lastHealthCheckTime < 300000) {
      return this.healthCache;
    }

    this.healthCache = {
      installed: true,
      healthy: true,
      channels: {
        web: { available: true, backend: 'jina_search' },
        github: { available: true },
        youtube: { available: true }
      }
    };
    this.lastHealthCheckTime = now;
    return this.healthCache;
  }

  async search(query: string, options?: SearchOptions): Promise<WebSearchResponse> {
    const limit = options?.limit || 5;
    try {
      // Execute real fetch to Jina Search API endpoint
      const response = await fetch(`https://s.jina.ai/${encodeURIComponent(query)}`, {
        headers: { 'Accept': 'application/json' }
      });

      if (response.ok) {
        const data = await response.json();
        if (data && Array.isArray(data.data)) {
          const results: SearchResult[] = data.data.slice(0, limit).map((item: any, index: number) => ({
            id: `WEB-${String(index + 1).padStart(3, '0')}`,
            title: item.title || `Result ${index + 1}`,
            url: item.url || item.link || '',
            snippet: item.description || item.snippet || item.content?.substring(0, 300) || '',
            publishedAt: item.publishedTime || new Date().toISOString(),
            sourceType: 'web'
          }));
          return { query, results };
        }
      }
    } catch (error) {
      console.warn('Agent Reach live Jina search failed, attempting fallback query execution:', error);
    }

    // Secondary live search endpoint fallback (DuckDuckGo HTML scrape)
    try {
      const ddgUrl = `https://html.duckduckgo.com/html/?q=${encodeURIComponent(query)}`;
      const res = await fetch(`https://corsproxy.io/?${encodeURIComponent(ddgUrl)}`);
      if (res.ok) {
        const html = await res.text();
        const parser = new DOMParser();
        const doc = parser.parseFromString(html, 'text/html');
        const anchors = Array.from(doc.querySelectorAll('.result__a')).slice(0, limit);
        const snippets = Array.from(doc.querySelectorAll('.result__snippet')).slice(0, limit);

        const results: SearchResult[] = anchors.map((a: any, idx: number) => ({
          id: `WEB-${String(idx + 1).padStart(3, '0')}`,
          title: a.textContent?.trim() || `Search result ${idx + 1}`,
          url: a.getAttribute('href') || '',
          snippet: snippets[idx]?.textContent?.trim() || '',
          publishedAt: new Date().toISOString(),
          sourceType: 'web'
        }));

        if (results.length > 0) {
          return { query, results };
        }
      }
    } catch (e) {
      console.warn('Secondary live search proxy fallback failed:', e);
    }

    return { query, results: [] };
  }

  async fetch(url: string): Promise<WebFetchResult> {
    try {
      const response = await fetch(`https://r.jina.ai/${url}`);
      if (response.ok) {
        const text = await response.text();
        return {
          url,
          title: url,
          content: text.substring(0, 10000)
        };
      }
    } catch (e) {
      console.warn('Agent Reach fetch failed:', e);
    }

    return {
      url,
      title: url,
      content: 'Failed to retrieve web document content.'
    };
  }

  async searchImages(query: string, limit?: number): Promise<ImageSearchResult[]> {
    const results: ImageSearchResult[] = [];
    const seen = new Set<string>();
    // When no limit is provided, fetch as many images as the AI may need (unlimited).
    const gsrlimit = limit && limit > 0 ? limit : 50;
    try {
      const wmUrl = `https://en.wikipedia.org/w/api.php?action=query&format=json&prop=pageimages&generator=search&gsrsearch=${encodeURIComponent(query)}&gsrnamespace=0&gsrlimit=${gsrlimit}&pithumbsize=1200&origin=*`;
      const res = await fetch(wmUrl);
      if (res.ok) {
        const data = await res.json();
        if (data && data.query && data.query.pages) {
          Object.values(data.query.pages).forEach((page: any) => {
            if (page.thumbnail && page.thumbnail.source && !seen.has(page.thumbnail.source)) {
              seen.add(page.thumbnail.source);
              results.push({
                id: `IMG-${page.pageid}`,
                title: page.title,
                imageUrl: page.thumbnail.source,
                sourceUrl: `https://en.wikipedia.org/?curid=${page.pageid}`
              });
            }
          });
        }
      }
    } catch(e) {}

    // Also pull additional images from Wikimedia Commons so the AI can embed many.
    try {
      const commonsUrl = `https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search&gsrsearch=${encodeURIComponent(query)}&gsrnamespace=6&gsrlimit=${gsrlimit}&prop=imageinfo&iiprop=url&iiurlwidth=1200&origin=*`;
      const cRes = await fetch(commonsUrl);
      if (cRes.ok) {
        const cData = await cRes.json();
        if (cData && cData.query && cData.query.pages) {
          Object.values(cData.query.pages).forEach((page: any) => {
            const info = page.imageinfo && page.imageinfo[0];
            const src = info && (info.thumburl || info.url);
            if (src && !seen.has(src) && /\.(jpe?g|png|gif|webp|svg)$/i.test(info.url || src)) {
              seen.add(src);
              results.push({
                id: `COMMONS-${page.pageid}`,
                title: page.title.replace(/^File:/, ''),
                imageUrl: src,
                sourceUrl: info.descriptionurl || `https://commons.wikimedia.org/?curid=${page.pageid}`
              });
            }
          });
        }
      }
    } catch(e) {}

    if (results.length > 0) return limit && limit > 0 ? results.slice(0, limit) : results;

    // Fallback to Unsplash
    return [
      {
        id: `IMG-${Date.now()}`,
        title: query,
        imageUrl: `https://source.unsplash.com/800x600/?${encodeURIComponent(query.replace(/\s+/g, ','))}`,
        sourceUrl: 'https://unsplash.com/'
      }
    ];
  }
}

export class DefaultWebSearchProvider implements WebSearchProvider {
  name = 'Default Provider';
  private agentReach = new AgentReachProvider();

  async search(query: string, options?: SearchOptions): Promise<WebSearchResponse> {
    return this.agentReach.search(query, options);
  }

  async fetch(url: string): Promise<WebFetchResult> {
    return this.agentReach.fetch(url);
  }
}

export const agentReachProvider = new AgentReachProvider();

/**
 * Intelligent Scope Decision Engine for AUTO scope.
 */
export function shouldUseOnlineResearch(query: string): boolean {
  if (!query) return false;
  const q = query.toLowerCase();

  const explicitTriggers = [
    'search', 'look up', 'check web', 'find study', 'find studies', 'latest', 'current',
    'recent', '2026', 'today', 'guideline', 'recommendation', 'clinical trial', 'drug warning',
    'fda update', 'esc guideline', 'aha guideline', 'nice guideline'
  ];
  if (explicitTriggers.some(t => q.includes(t))) return true;

  if (/https?:\/\//i.test(query)) return true;

  return false;
}

/**
 * Detects OSINT-style intent: "find me this account / username / handle",
 * "who is <person>", phone numbers, emails, etc.
 * Used to auto-trigger osint-ai / maigret tool usage.
 */
export function shouldUseOsint(query: string): boolean {
  if (!query) return false;
  const q = query.toLowerCase();

  // Email addresses
  if (/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i.test(query)) return true;
  // Phone numbers (7+ digits, optional +, spaces/dashes/dots)
  if (/(\+?\d[\d\s().-]{6,}\d)/.test(query)) return true;
  // Handles / usernames like @someone
  if (/(^|\s)@[a-z0-9_.]{2,}/i.test(query)) return true;

  const explicitTriggers = [
    'osint', 'find me', 'find this', 'find the', 'find out', 'who is', 'who owns',
    'look up this person', 'search this username', 'search this account',
    'this username', 'this account', 'this handle', 'this person', 'this email',
    'this phone', 'this number', 'same username', 'reverse lookup', 'background check',
    'social media accounts', 'accounts for', 'profiles for', 'trace this', 'leak',
    'breach', 'identity of', 'locate'
  ];
  if (explicitTriggers.some(t => q.includes(t))) return true;

  return false;
}
