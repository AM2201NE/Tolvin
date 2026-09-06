const fs = require('fs');
let code = fs.readFileSync('services/geminiService.ts', 'utf8');

code = "import { syncNotionPageEmbeddingsFromData, syncLocalPageEmbeddingsFromData } from './autoEmbeddings';\n" + code;
fs.writeFileSync('services/geminiService.ts', code);
