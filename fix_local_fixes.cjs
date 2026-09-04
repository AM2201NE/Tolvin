const fs = require('fs');
let content = fs.readFileSync('lib/mermaid/document.ts', 'utf8');

const regex = /private applyLocalFixes[\s\S]*?return fixed;\s*\}/;
const newFunction = `private applyLocalFixes(code: string, error?: MermaidDiagnostic): string {
        let fixed = code;
        
        fixed = fixed.replace(/^\\\`\\\`\\\`mermaid\\s*\\n?/i, '');
        fixed = fixed.replace(/\\n\\\`\\\`\\\`\\s*$/gm, '');
        
        // Remove dangerous broad replacements.
        // Stage 1: lexical cleanup
        fixed = fixed.replace(/--- \\s*>/g, '-->');
        fixed = fixed.replace(/=== \\s*>/g, '==>');
        fixed = fixed.replace(/\\.\\.\\. \\s*>/g, '..>');
        fixed = fixed.replace(/-\\.-/g, '-.->');
        fixed = fixed.replace(/-\\.->>/g, '-.->');
        
        // Stage 2: Deduplicate init
        fixed = fixed.replace(/(%%\\{init:[\\s\\S]*?\\}\\%%\\s*)+/g, '$1');
        
        // Trim trailing spaces
        fixed = fixed.replace(/[^\\S\\n]+$/gm, '');
        
        const subgraphCount = (fixed.match(/\\bsubgraph\\b/gi) || []).length;
        const endCount = (fixed.match(/\\bend\\b/gi) || []).length;
        if (subgraphCount > endCount) {
            for (let i = 0; i < subgraphCount - endCount; i++) {
                fixed += '\\nend';
            }
        }
        
        fixed = fixed.replace(/([^\\n])\\s*\\bend\\b/g, '$1\\nend');
        
        // Stage 3: Style protection
        fixed = fixed.replace(/(\\\\w+\\s*:\\s*)"(#[0-9a-fA-F]{3,8})"/gi, '$1$2');
        fixed = fixed.replace(/(\\\\w+\\s*:\\s*)"([0-9a-fA-F]{3,8})"/gi, '$1#$2');
        fixed = fixed.replace(/(,\\s*)"(#[0-9a-fA-F]{3,8})"/gi, '$1$2');
        fixed = fixed.replace(/(,\\s*)"([0-9a-fA-F]{3,8})"/gi, '$1#$2');
        
        return fixed;
    }`;

content = content.replace(regex, newFunction);
fs.writeFileSync('lib/mermaid/document.ts', content);
