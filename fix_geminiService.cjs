const fs = require('fs');
let code = fs.readFileSync('services/geminiService.ts', 'utf8');

const target1 = `    if (cachedEmbeddings && cachedEmbeddings.length > 0) {
        return cachedEmbeddings.map(emb => ({
            blockId: page.id + '-chunk-' + emb.chunkIndex,
            snippet: emb.text,
            score: cosineSimilarity(queryEmbedding, emb.embedding)
        })).sort((a, b) => b.score - a.score).slice(0, 10);
    }`;
    
const repl1 = `    if (cachedEmbeddings && cachedEmbeddings.length > 0) {
        return cachedEmbeddings.map(emb => ({
            blockId: (emb.metadata && emb.metadata.blockId) ? emb.metadata.blockId : (page.id + '-chunk-' + emb.chunkIndex),
            snippet: emb.text,
            score: cosineSimilarity(queryEmbedding, emb.embedding)
        })).sort((a, b) => b.score - a.score).slice(0, 10);
    }`;

code = code.replace(target1, repl1);

const target2 = `    if (cachedEmbeddings && cachedEmbeddings.length > 0) {
        return cachedEmbeddings.map(emb => ({
            blockId: page.id + '-chunk-' + emb.chunkIndex,
            snippet: emb.text,
            score: cosineSimilarity(queryEmbedding, emb.embedding)
        })).sort((a, b) => b.score - a.score).slice(0, 10);
    }`;

const repl2 = `    if (cachedEmbeddings && cachedEmbeddings.length > 0) {
        return cachedEmbeddings.map(emb => ({
            blockId: (emb.metadata && emb.metadata.blockId) ? emb.metadata.blockId : (page.id + '-chunk-' + emb.chunkIndex),
            snippet: emb.text,
            score: cosineSimilarity(queryEmbedding, emb.embedding)
        })).sort((a, b) => b.score - a.score).slice(0, 10);
    }`;

// Since getSemanticRelevantLocalBlock also has the same code, we just replace all occurrences of this pattern.
// wait, we can just use regex.
const regex = /if\s*\(cachedEmbeddings\s*&&\s*cachedEmbeddings\.length\s*>\s*0\)\s*\{\s*return\s*cachedEmbeddings\.map\(emb\s*=>\s*\(\{\s*blockId:\s*page\.id\s*\+\s*'-chunk-'\s*\+\s*emb\.chunkIndex,\s*snippet:\s*emb\.text,\s*score:\s*cosineSimilarity\(queryEmbedding,\s*emb\.embedding\)\s*\}\)\)\.sort\(\(a,\s*b\)\s*=>\s*b\.score\s*-\s*a\.score\)\.slice\(0,\s*10\);\s*\}/g;

code = code.replace(regex, `if (cachedEmbeddings && cachedEmbeddings.length > 0) {
        return cachedEmbeddings.map(emb => ({
            blockId: (emb.metadata && emb.metadata.blockId) ? emb.metadata.blockId : (page.id + '-chunk-' + emb.chunkIndex),
            snippet: emb.text,
            score: cosineSimilarity(queryEmbedding, emb.embedding)
        })).sort((a, b) => b.score - a.score).slice(0, 10);
    }`);

fs.writeFileSync('services/geminiService.ts', code);
