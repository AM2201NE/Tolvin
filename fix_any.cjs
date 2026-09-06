const fs = require('fs');
let code = fs.readFileSync('services/geminiService.ts', 'utf8');

code = code.replace(/syncedChunks\.map\(emb => \(\{/g, "syncedChunks.map((emb: any) => ({");
code = code.replace(/\.sort\(\(a, b\) => b\.score - a\.score\)/g, ".sort((a: any, b: any) => b.score - a.score)");

fs.writeFileSync('services/geminiService.ts', code);
