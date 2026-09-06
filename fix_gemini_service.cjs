const fs = require('fs');
let code = fs.readFileSync('services/geminiService.ts', 'utf8');

// Fix queryEmbedding removal mistake
code = code.replace("// queryEmbedding already declared\n    \n    // Embed top chunks", "const queryEmbedding = precomputedQueryEmbedding || await getEmbedding(query);\n    \n    // Embed top chunks");

// Fix emb.vector to emb.embedding
code = code.replace("score: cosineSimilarity(queryEmbedding, emb.vector)", "score: cosineSimilarity(queryEmbedding, emb.embedding)");

fs.writeFileSync('services/geminiService.ts', code);
