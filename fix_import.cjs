const fs = require('fs');
let code = fs.readFileSync('services/geminiService.ts', 'utf8');
if (!code.includes("import { syncNotionPageEmbeddingsFromData")) {
    code = code.replace("import { generateEmbeddings, getEmbedding, getEmbeddingsBatch, cosineSimilarity } from './embeddings';", "import { generateEmbeddings, getEmbedding, getEmbeddingsBatch, cosineSimilarity } from './embeddings';\nimport { syncNotionPageEmbeddingsFromData, syncLocalPageEmbeddingsFromData } from './autoEmbeddings';");
}
fs.writeFileSync('services/geminiService.ts', code);
