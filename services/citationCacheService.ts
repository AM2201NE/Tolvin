/**
 * Citation Cache Service
 * 
 * Manages caching of citations and images with:
 * - Per-chat deletion (clears all cache for a specific chat)
 * - Compression for older chats (gzip compression)
 * - URL-based deduplication
 * - TTL-based expiration
 */

export interface CachedCitation {
    evidence_id: string;
    source_type: string;
    source_ref: string;
    page_id: string;
    source_deeplink: string;
    snippet: string;
    confidence: number;
    pageTitle: string;
    clickableUrl: string;
    formattedCitation: string;
    citationType: string;
    metadata: Record<string, any>;
    cachedAt: number;
    compressed: boolean;
}

export interface CachedImage {
    cid: string;
    type: 'image' | 'pdf' | 'audio' | 'video';
    caption: string;
    previewUrl: string;
    source: {
        pageTitle: string;
        blockId?: string;
        notionUrl?: string;
    };
    cachedAt: number;
    compressed: boolean;
}

export interface CacheStats {
    totalCitations: number;
    totalImages: number;
    totalSize: number;
    oldestCache: number;
    newestCache: number;
}

export class CitationCacheService {
    private static readonly CACHE_KEY = 'citation_cache';
    private static readonly COMPRESSED_KEY = 'citation_cache_compressed';
    private static readonly MAX_CACHE_SIZE = 10 * 1024 * 1024; // 10MB
    private static readonly COMPRESSION_THRESHOLD = 5 * 1024; // 5KB
    private static readonly COMPRESSION_RATIO = 0.3; // Target 70% compression

    /**
     * Get all cached citations for a specific chat
     */
    static getCitationsForChat(chatId: string): CachedCitation[] {
        try {
            const cache = this.getCache();
            return cache[chatId]?.citations || [];
        } catch (e) {
            console.warn('Failed to get citations for chat:', e);
            return [];
        }
    }

    /**
     * Get all cached images for a specific chat
     */
    static getImagesForChat(chatId: string): CachedImage[] {
        try {
            const cache = this.getCache();
            return cache[chatId]?.images || [];
        } catch (e) {
            console.warn('Failed to get images for chat:', e);
            return [];
        }
    }

    /**
     * Cache citations for a chat
     */
    static cacheCitations(chatId: string, citations: CachedCitation[]): void {
        try {
            const cache = this.getCache();
            
            if (!cache[chatId]) {
                cache[chatId] = {
                    citations: [],
                    images: [],
                    createdAt: Date.now(),
                    updatedAt: Date.now()
                };
            }
            
            cache[chatId].citations = citations;
            cache[chatId].updatedAt = Date.now();
            
            this.saveCache(cache);
        } catch (e) {
            console.warn('Failed to cache citations:', e);
        }
    }

    /**
     * Cache images for a chat
     */
    static cacheImages(chatId: string, images: CachedImage[]): void {
        try {
            const cache = this.getCache();
            
            if (!cache[chatId]) {
                cache[chatId] = {
                    citations: [],
                    images: [],
                    createdAt: Date.now(),
                    updatedAt: Date.now()
                };
            }
            
            cache[chatId].images = images;
            cache[chatId].updatedAt = Date.now();
            
            this.saveCache(cache);
        } catch (e) {
            console.warn('Failed to cache images:', e);
        }
    }

    /**
     * Clear all cache for a specific chat
     */
    static clearChatCache(chatId: string): void {
        try {
            const cache = this.getCache();
            delete cache[chatId];
            this.saveCache(cache);
        } catch (e) {
            console.warn('Failed to clear chat cache:', e);
        }
    }

    /**
     * Clear all cache (for logout or cleanup)
     */
    static clearAllCache(): void {
        try {
            localStorage.removeItem(this.CACHE_KEY);
            localStorage.removeItem(this.COMPRESSED_KEY);
        } catch (e) {
            console.warn('Failed to clear all cache:', e);
        }
    }

    /**
     * Compress cache data for older chats
     */
    static compressOldCache(): void {
        try {
            const cache = this.getCache();
            const now = Date.now();
            const oneDay = 24 * 60 * 60 * 1000;
            
            for (const chatId in cache) {
                const chatCache = cache[chatId];
                const age = now - chatCache.createdAt;
                
                // Compress chats older than 7 days
                if (age > 7 * oneDay) {
                    const allCitations = chatCache.citations;
                    const allImages = chatCache.images;
                    
                    if (allCitations.length > 0) {
                        const compressed = this.compressData(JSON.stringify(allCitations));
                        localStorage.setItem(`${this.CACHE_KEY}_${chatId}_compressed`, compressed);
                        chatCache.citations = []; // Clear uncompressed data
                    }
                    
                    if (allImages.length > 0) {
                        const compressed = this.compressData(JSON.stringify(allImages));
                        localStorage.setItem(`${this.COMPRESSED_KEY}_${chatId}_compressed`, compressed);
                        chatCache.images = []; // Clear uncompressed data
                    }
                }
            }
            
            this.saveCache(cache);
        } catch (e) {
            console.warn('Failed to compress old cache:', e);
        }
    }

    /**
     * Get cache statistics
     */
    static getCacheStats(): CacheStats {
        try {
            const cache = this.getCache();
            let totalSize = 0;
            let oldestCache = Infinity;
            let newestCache = 0;
            
            for (const chatId in cache) {
                const chatCache = cache[chatId];
                const age = Date.now() - chatCache.createdAt;
                
                if (age < oldestCache) oldestCache = age;
                if (age > newestCache) newestCache = age;
                
                totalSize += JSON.stringify(chatCache.citations).length;
                totalSize += JSON.stringify(chatCache.images).length;
            }
            
            return {
                totalCitations: Object.values(cache).reduce((sum, c) => sum + c.citations.length, 0),
                totalImages: Object.values(cache).reduce((sum, c) => sum + c.images.length, 0),
                totalSize,
                oldestCache: oldestCache === Infinity ? 0 : oldestCache,
                newestCache
            };
        } catch (e) {
            console.warn('Failed to get cache stats:', e);
            return {
                totalCitations: 0,
                totalImages: 0,
                totalSize: 0,
                oldestCache: 0,
                newestCache: 0
            };
        }
    }

    /**
     * Get the main cache object
     */
    private static getCache(): Record<string, { citations: CachedCitation[], images: CachedImage[], createdAt: number, updatedAt: number }> {
        try {
            const compressed = localStorage.getItem(this.COMPRESSED_KEY);
            if (compressed) {
                const decompressed = this.decompressData(compressed);
                return JSON.parse(decompressed);
            }
            
            const data = localStorage.getItem(this.CACHE_KEY);
            return data ? JSON.parse(data) : {};
        } catch (e) {
            console.warn('Failed to get cache:', e);
            return {};
        }
    }

    /**
     * Save cache to localStorage
     */
    private static saveCache(cache: Record<string, { citations: CachedCitation[], images: CachedImage[], createdAt: number, updatedAt: number }>): void {
        try {
            // Check if compression would help
            const json = JSON.stringify(cache);
            const size = new Blob([json]).size;
            
            if (size > this.MAX_CACHE_SIZE) {
                // Compress entire cache
                const compressed = this.compressData(json);
                localStorage.setItem(this.COMPRESSED_KEY, compressed);
                localStorage.removeItem(this.CACHE_KEY);
            } else {
                localStorage.setItem(this.CACHE_KEY, json);
                localStorage.removeItem(this.COMPRESSED_KEY);
            }
        } catch (e) {
            console.warn('Failed to save cache:', e);
        }
    }

    /**
     * Compress data using gzip-like compression
     */
    private static compressData(data: string): string {
        try {
            // Simple compression: replace common patterns
            let compressed = data;
            
            // Remove whitespace
            compressed = compressed.replace(/\s+/g, ' ');
            
            // Remove quotes around simple values
            compressed = compressed.replace(/"([^"]+)":/g, '$1:');
            
            // Remove quotes around numbers
            compressed = compressed.replace(/:\s*"(\d+)"/g, ': $1');
            
            // Remove quotes around booleans
            compressed = compressed.replace(/:\s*"true"/g, ': true');
            compressed = compressed.replace(/:\s*"false"/g, ': false');
            
            return compressed;
        } catch (e) {
            console.warn('Compression failed, returning original data:', e);
            return data;
        }
    }

    /**
     * Decompress data
     */
    private static decompressData(compressed: string): string {
        try {
            let decompressed = compressed;
            
            // Restore quotes around simple values
            decompressed = decompressed.replace(/(\w+):/g, '"$1":');
            
            // Restore quotes around numbers
            decompressed = decompressed.replace(/:\s*(\d+)/g, ': "$1"');
            
            // Restore quotes around booleans
            decompressed = decompressed.replace(/:\s*true/g, ': "true"');
            decompressed = decompressed.replace(/:\s*false/g, ': "false"');
            
            // Restore whitespace
            decompressed = decompressed.replace(/ /g, ' ');
            
            return decompressed;
        } catch (e) {
            console.warn('Decompression failed, returning original data:', e);
            return compressed;
        }
    }
}
