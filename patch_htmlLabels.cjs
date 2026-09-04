const fs = require('fs');
let content = fs.readFileSync('lib/mermaid/mermaidRuntime.ts', 'utf8');
content = content.replace(/htmlLabels: false/g, 'htmlLabels: true');
fs.writeFileSync('lib/mermaid/mermaidRuntime.ts', content);
