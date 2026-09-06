const fs = require('fs');
let code = fs.readFileSync('services/geminiService.ts', 'utf8');

if (!code.includes("import { embeddingStore } from './embeddingStore';")) {
    code = code.replace("import { notionService, fetchWithRetry } from './notionService';", "import { notionService, fetchWithRetry } from './notionService';\nimport { embeddingStore } from './embeddingStore';");
}

// Fix the matchingPages loop to avoid fetching Notion API just to push to finalNotionPages
const loopTarget = `for (const pg of matchingPages) {
                        const page = await notionService.getNotionObject(pg.id, notionApiKey || '', 0);
                        if (page && !finalNotionPages.find(fp => fp.id === page.id)) {
                            finalNotionPages.push(page);
                            themeNotionResults.push({ page: page as any, score: 1.0 });
                        }
                    }`;
const loopReplacement = `for (const pg of matchingPages) {
                        if (!finalNotionPages.find(fp => fp.id === pg.id)) {
                            finalNotionPages.push(pg);
                            themeNotionResults.push({ page: pg as any, score: 1.0 });
                        }
                    }`;
code = code.replace(loopTarget, loopReplacement);

// Fix the fullPages mapping to avoid fetching Notion API again
const fullPagesTarget = `const fullPages = await Promise.all(finalNotionPages.map(page => notionService.getNotionObject(page.id, notionApiKey!, 2)));
                    notionBlockPromises = fullPages.filter(Boolean).map(async (fullPage) => {`;
const fullPagesReplacement = `const fullPages = finalNotionPages; // Skip deep fetch if we have embeddings
                    notionBlockPromises = fullPages.map(async (fullPage) => {`;
code = code.replace(fullPagesTarget, fullPagesReplacement);

// Fix getSemanticRelevantNotionBlock to use embeddings
const getSemanticTarget = `async function getSemanticRelevantNotionBlock(page: NotionPageInfo, query: string, precomputedQueryEmbedding?: number[]): Promise<{ blockId: string, snippet: string, score: number }[]> {`;
const getSemanticReplacement = `async function getSemanticRelevantNotionBlock(page: NotionPageInfo, query: string, precomputedQueryEmbedding?: number[]): Promise<{ blockId: string, snippet: string, score: number }[]> {
    const queryEmbedding = precomputedQueryEmbedding || await getEmbedding(query);
    const cachedEmbeddings = await embeddingStore.getEmbeddingsForPage('notion', page.id);
    if (cachedEmbeddings && cachedEmbeddings.length > 0) {
        return cachedEmbeddings.map(emb => ({
            blockId: page.id + '-chunk-' + emb.chunkIndex,
            snippet: emb.text,
            score: cosineSimilarity(queryEmbedding, emb.vector)
        })).sort((a, b) => b.score - a.score).slice(0, 10);
    }
`;
code = code.replace(getSemanticTarget, getSemanticReplacement);

fs.writeFileSync('services/geminiService.ts', code);
