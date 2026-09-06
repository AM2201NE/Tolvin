const fs = require('fs');
let code = fs.readFileSync('lib/mermaid/document.ts', 'utf8');

code = code.replace(/\\n    private detectDiagramType/g, '\n    private detectDiagramType');

fs.writeFileSync('lib/mermaid/document.ts', code);
