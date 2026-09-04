const fs = require('fs');
let content = fs.readFileSync('lib/mermaid/document.ts', 'utf8');

const replacement = `private normalizeLexical(code: string): string {
        if (!code || code.trim() === '') return '';
        let clean = code.trim();
        clean = clean.replace(/^\\uFEFF/, '');
        clean = clean.replace(/[\\u200B-\\u200D\\uFEFF]/g, '');
        clean = clean.replace(/[\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F\\x7F]/g, '');
        
        // Normalize scientific math inside quotes (Mermaid labels)
        // Match things like A["Label"] or A|"Label"| or A("Label")
        clean = clean.replace(/(\\["|\\"|\\("|\\|")])([^\\[\\]]+?)\\1/g, (match, sep, label) => {
            const tokenizeScientificLabel = (text) => {
                let result = text;
                const masked = [];
                result = result.replace(/\\$\\$.*?\\$\\$/g, m => {
                    masked.push(m);
                    return \`__MATH_TOKEN_\${masked.length - 1}__\`;
                });
            
                const replacements = [
                    [/\\bH\\+/g, '$$H^+$$'],
                    [/\\be-/g, '$$e^-$$'],
                    [/\\bCa2\\+/g, '$$Ca^{2+}$$'],
                    [/\\bFe3\\+/g, '$$Fe^{3+}$$'],
                    [/\\bSO4\\^?2-/g, '$$SO_4^{2-}$$'],
                    [/\\bH2O\\b/g, '$$H_2O$$'],
                    [/\\bCO2\\b/g, '$$CO_2$$'],
                    [/\\bO2\\b/g, '$$O_2$$'],
                    [/\\bNa\\+/g, '$$Na^+$$'],
                    [/\\bCl-/g, '$$Cl^-$$'],
                ];
            
                for (const [regex, r] of replacements) {
                    result = result.replace(regex, r);
                }
            
                result = result.replace(/__MATH_TOKEN_(\\d+)__/g, (_, i) => masked[parseInt(i, 10)]);
                return result;
            };
            return sep + tokenizeScientificLabel(label) + sep;
        });

        const lines = clean.split('\\n');
        clean = lines.map(line => {
            if (/^\\s*%%/.test(line)) return '';
            return line;
        }).join('\\n');
        
        clean = clean.replace(/\\r\\n/g, '\\n').replace(/\\r/g, '\\n');
        clean = clean.replace(/\\n{4,}/g, '\\n\\n\\n');
        return clean.trim();
    }`;

const regex = /private normalizeLexical[\s\S]*?return clean\.trim\(\);\s*\}/;
content = content.replace(regex, replacement);
fs.writeFileSync('lib/mermaid/document.ts', content);
