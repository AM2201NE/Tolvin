const fs = require('fs');
let code = fs.readFileSync('services/geminiService.ts', 'utf8');

code = code.replace("const queryEmbedding = precomputedQueryEmbedding || await getEmbedding(query);\n    \n    // Embed top chunks", "// queryEmbedding already declared\n    \n    // Embed top chunks");

fs.writeFileSync('services/geminiService.ts', code);
