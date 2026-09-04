const fs = require('fs');
let content = fs.readFileSync('services/geminiService.ts', 'utf8');

content = content.replace(/`mergeEdges: true`/g, '"mergeEdges: true"');
content = content.replace(/`mergeEdges: false`/g, '"mergeEdges: false"');
content = content.replace(/`layout: elk`/g, '"layout: elk"');
content = content.replace(/`curve: step`/g, '"curve: step"');
content = content.replace(/`...`/g, '"..."');
content = content.replace(/`\$\$`/g, '"$$"');

fs.writeFileSync('services/geminiService.ts', content);
