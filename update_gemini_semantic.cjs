const fs = require('fs');
let code = fs.readFileSync('services/geminiService.ts', 'utf8');

if (!code.includes("syncNotionPageEmbeddingsFromData")) {
    code = code.replace(
        "import { generateEmbeddings, getEmbedding, getEmbeddingsBatch, cosineSimilarity } from './embeddings';",
        "import { generateEmbeddings, getEmbedding, getEmbeddingsBatch, cosineSimilarity } from './embeddings';\nimport { syncNotionPageEmbeddingsFromData, syncLocalPageEmbeddingsFromData } from './autoEmbeddings';"
    );
}

const notionTarget = /async function getSemanticRelevantNotionBlock[\s\S]+?return chunksWithScores\.sort\(\(a, b\) => b\.score - a\.score\)\.slice\(0, 10\);\s*\}/;
const notionReplacement = `async function getSemanticRelevantNotionBlock(page: NotionPageInfo, query: string, precomputedQueryEmbedding?: number[]): Promise<{ blockId: string, snippet: string, score: number }[]> {
    const queryEmbedding = precomputedQueryEmbedding || await getEmbedding(query);
    
    // Perform an extremely fast incremental sync using local cache + block hashing!
    // This perfectly handles changes to Notion pages with zero delay.
    const syncedChunks = await syncNotionPageEmbeddingsFromData(page, page.id);
    
    if (syncedChunks && syncedChunks.length > 0) {
        return syncedChunks.map(emb => ({
            blockId: (emb.metadata && emb.metadata.blockId) ? emb.metadata.blockId : (page.id + '-chunk-' + emb.chunkIndex),
            snippet: emb.text,
            score: cosineSimilarity(queryEmbedding, emb.embedding)
        })).sort((a, b) => b.score - a.score).slice(0, 10);
    }
    
    return [];
}`;
code = code.replace(notionTarget, notionReplacement);

const localTarget = /async function getSemanticRelevantLocalBlock[\s\S]+?return chunksToEmbed\.sort\(\(a, b\) => b\.score - a\.score\)\.slice\(0, 10\);\s*\}/;
const localReplacement = `async function getSemanticRelevantLocalBlock(page: Page, query: string, precomputedQueryEmbedding?: number[]): Promise<{ blockId: string, snippet: string, score: number }[]> {
    const queryEmbedding = precomputedQueryEmbedding || await getEmbedding(query);
    
    // Fast incremental sync using local cache + block hashing!
    const syncedChunks = await syncLocalPageEmbeddingsFromData(page, page.id);
    
    if (syncedChunks && syncedChunks.length > 0) {
        return syncedChunks.map(emb => ({
            blockId: (emb.metadata && emb.metadata.blockId) ? emb.metadata.blockId : (page.id + '-chunk-' + emb.chunkIndex),
            snippet: emb.text,
            score: cosineSimilarity(queryEmbedding, emb.embedding)
        })).sort((a, b) => b.score - a.score).slice(0, 10);
    }
    
    return [];
}`;
code = code.replace(localTarget, localReplacement);

fs.writeFileSync('services/geminiService.ts', code);
