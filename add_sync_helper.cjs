const fs = require('fs');
let code = fs.readFileSync('services/autoEmbeddings.ts', 'utf8');

const target = `export async function generateNotionPageEmbeddings(`;

const replacement = `export async function syncNotionPageEmbeddingsFromData(
    pageData: any,
    pageId: string
): Promise<StoredEmbedding[]> {
    try {
        if (!pageData || !pageData.content) return [];
        
        const chunksData = extractNotionChunks(pageData.content, pageId);
        if (chunksData.length === 0) return [];
        
        const existingEmbeddings = await embeddingStore.getEmbeddingsForPage('notion', pageId);
        const existingByHash = new Map<string, StoredEmbedding>();
        if (existingEmbeddings) {
            existingEmbeddings.forEach(e => existingByHash.set(e.contentHash, e));
        }

        const embeddings: StoredEmbedding[] = [];
        const chunksToEmbed: { index: number, snippet: string, hash: string, blockId: string }[] = [];
        
        for (let j = 0; j < chunksData.length; j++) {
            const hash = await hashText(chunksData[j].snippet);
            if (existingByHash.has(hash)) {
                const existing = existingByHash.get(hash)!;
                embeddings.push({
                    ...existing,
                    id: existing.id || \`\${pageId}_chunk_\${j}\`,
                    chunkIndex: j,
                    totalChunks: chunksData.length
                });
            } else {
                chunksToEmbed.push({ index: j, snippet: chunksData[j].snippet, hash, blockId: chunksData[j].blockId });
            }
        }
        
        if (chunksToEmbed.length > 0) {
            const chunkEmbeddings = await getEmbeddingsBatch(chunksToEmbed.map(c => c.snippet));
            for (let i = 0; i < chunksToEmbed.length; i++) {
                const c = chunksToEmbed[i];
                if (chunkEmbeddings[i] && chunkEmbeddings[i].length > 0) {
                    embeddings.push({
                        id: \`\${pageId}_chunk_\${c.index}\`,
                        sourceType: 'notion',
                        title: pageData.title || '',
                        text: c.snippet,
                        embedding: chunkEmbeddings[i],
                        createdAt: Date.now(),
                        updatedAt: Date.now(),
                        contentHash: c.hash,
                        pageId,
                        chunkIndex: c.index,
                        totalChunks: chunksData.length,
                        metadata: {
                            lastEditedTime: pageData.last_edited_time,
                            sectionHeader: c.snippet.split('\\n')[0].slice(0, 100),
                            blockId: c.blockId
                        }
                    });
                }
            }
            // Save the newly synchronized page to the local embedding store so future queries are fast!
            await embeddingStore.updatePageEmbeddings('notion', pageId, embeddings);
        }
        
        return embeddings;
    } catch (error) {
        console.warn(\`Failed to sync Notion embeddings for page \${pageId}:\`, error);
        return [];
    }
}

export async function generateNotionPageEmbeddings(`;

if (!code.includes('export async function syncNotionPageEmbeddingsFromData')) {
    code = code.replace(target, replacement);
}

// Ensure generateNotionPageEmbeddings uses it!
const generateNotionRegex = /export async function generateNotionPageEmbeddings[\s\S]+?return embeddings;\s*\} catch \(error\) \{[\s\S]+?return \[\];\s*\}\s*\}/;

const generateNotionReplacement = `export async function generateNotionPageEmbeddings(
    pageId: string,
    apiKey: string,
    onProgress?: ProgressCallback
): Promise<StoredEmbedding[]> {
    try {
        const pageData = await notionService.getNotionObject(pageId, apiKey);
        if (!pageData || !pageData.content) return [];
        return await syncNotionPageEmbeddingsFromData(pageData, pageId);
    } catch (error) {
        console.warn(\`Failed to generate embeddings for Notion page \${pageId}:\`, error);
        return [];
    }
}`;
code = code.replace(generateNotionRegex, generateNotionReplacement);

// Do the same for Local!
const localTarget = `export async function generateLocalPageEmbeddings(`;
const localReplacement = `export async function syncLocalPageEmbeddingsFromData(
    page: any,
    pageId: string
): Promise<StoredEmbedding[]> {
    try {
        if (!page) return [];
        
        const chunksData = extractLocalChunks(page.content, pageId);
        if (chunksData.length === 0) return [];
        
        const existingEmbeddings = await embeddingStore.getEmbeddingsForPage('local', pageId);
        const existingByHash = new Map<string, StoredEmbedding>();
        if (existingEmbeddings) {
            existingEmbeddings.forEach(e => existingByHash.set(e.contentHash, e));
        }

        const embeddings: StoredEmbedding[] = [];
        const chunksToEmbed: { index: number, snippet: string, hash: string, blockId: string }[] = [];
        
        for (let j = 0; j < chunksData.length; j++) {
            const hash = await hashText(chunksData[j].snippet);
            if (existingByHash.has(hash)) {
                const existing = existingByHash.get(hash)!;
                embeddings.push({
                    ...existing,
                    id: existing.id || \`\${pageId}_chunk_\${j}\`,
                    chunkIndex: j,
                    totalChunks: chunksData.length
                });
            } else {
                chunksToEmbed.push({ index: j, snippet: chunksData[j].snippet, hash, blockId: chunksData[j].blockId });
            }
        }
        
        if (chunksToEmbed.length > 0) {
            const chunkEmbeddings = await getEmbeddingsBatch(chunksToEmbed.map(c => c.snippet));
            for (let i = 0; i < chunksToEmbed.length; i++) {
                const c = chunksToEmbed[i];
                if (chunkEmbeddings[i] && chunkEmbeddings[i].length > 0) {
                    embeddings.push({
                        id: \`\${pageId}_chunk_\${c.index}\`,
                        sourceType: 'local',
                        title: page.title,
                        text: c.snippet,
                        embedding: chunkEmbeddings[i],
                        createdAt: Date.now(),
                        updatedAt: Date.now(),
                        contentHash: c.hash,
                        pageId,
                        chunkIndex: c.index,
                        totalChunks: chunksData.length,
                        metadata: {
                            lastEditedTime: page.updatedAt?.toString(),
                            sectionHeader: c.snippet.split('\\n')[0].slice(0, 100),
                            blockId: c.blockId
                        }
                    });
                }
            }
            await embeddingStore.updatePageEmbeddings('local', pageId, embeddings);
        }
        
        return embeddings;
    } catch (error) {
        console.warn(\`Failed to sync local embeddings for page \${pageId}:\`, error);
        return [];
    }
}

export async function generateLocalPageEmbeddings(`;

if (!code.includes('export async function syncLocalPageEmbeddingsFromData')) {
    code = code.replace(localTarget, localReplacement);
}

const generateLocalRegex = /export async function generateLocalPageEmbeddings[\s\S]+?return embeddings;\s*\} catch \(error\) \{[\s\S]+?return \[\];\s*\}\s*\}/;
const generateLocalReplacement = `export async function generateLocalPageEmbeddings(
    pageId: string,
    onProgress?: ProgressCallback
): Promise<StoredEmbedding[]> {
    try {
        const page = dataService.getPage(pageId);
        if (!page) return [];
        return await syncLocalPageEmbeddingsFromData(page, pageId);
    } catch (error) {
        console.warn(\`Failed to generate embeddings for local page \${pageId}:\`, error);
        return [];
    }
}`;
code = code.replace(generateLocalRegex, generateLocalReplacement);

fs.writeFileSync('services/autoEmbeddings.ts', code);
