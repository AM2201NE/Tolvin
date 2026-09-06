const fs = require('fs');
let code = fs.readFileSync('lib/mermaid/document.ts', 'utf8');

if (!code.includes("import { tokenizeScientificLabel } from './mathNormalizer';")) {
    code = code.replace("import { cleanMermaidOutput } from './sanitizer';", "import { cleanMermaidOutput } from './sanitizer';\nimport { tokenizeScientificLabel } from './mathNormalizer';");
}

const targetRegex = /const tokenizeScientificLabel = \(text: string\) => \{[\s\S]+?return result;\s*\};\s*return open \+ tokenizeScientificLabel\(label\) \+ close;/;
code = code.replace(targetRegex, "return open + tokenizeScientificLabel(label) + close;");

fs.writeFileSync('lib/mermaid/document.ts', code);
