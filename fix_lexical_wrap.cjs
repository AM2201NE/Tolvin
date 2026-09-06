const fs = require('fs');
let code = fs.readFileSync('lib/mermaid/document.ts', 'utf8');

const oldNormalize = 'private normalizeLexical(code: string): string {';
const newNormalize = `private normalizeLexical(code: string): string {
        if (!code || code.trim() === '') return '';
        let clean = code.trim();
        clean = clean.replace(/^\\uFEFF/, '');
        clean = clean.replace(/[\\u200B-\\u200D\\uFEFF]/g, '');
        clean = clean.replace(/[\\x00-\\x08\\x0B\\x0C\\x0E-\\x1F\\x7F]/g, '');
        
        // Normalize scientific math inside quotes (Mermaid labels) and intelligently wrap long labels
        clean = clean.replace(/(\\[\\"|\\|\\"|\\(\\"|\\")([^\\"]+?)(\\"\\]|\\"\\||\\"\\)|\\")/g, (match, open, label, close) => {
            const tokenizeScientificLabel = (text) => {
                let result = text;
                const masked = [];
                result = result.replace(/\\$\\$.*?\\$\\$/g, m => {
                    masked.push(m);
                    return \`__MATH_TOKEN_\${masked.length - 1}__\`;
                });
                result = result.replace(/\\$[^$]+\\$/g, m => {
                    masked.push(m);
                    return \`__MATH_TOKEN_\${masked.length - 1}__\`;
                });
            
                const replacements = [
                    [/\\bH\\+/g, '$H^+$'],
                    [/\\be-/g, '$e^-$'],
                    [/\\bCa2\\+/g, '$Ca^{2+}$'],
                    [/\\bFe3\\+/g, '$Fe^{3+}$'],
                    [/\\bSO4\\^?2-/g, '$SO_4^{2-}$'],
                    [/\\bH2O\\b/g, '$H_2O$'],
                    [/\\bCO2\\b/g, '$CO_2$'],
                    [/\\bO2\\b/g, '$O_2$'],
                    [/\\bNa\\+/g, '$Na^+$'],
                    [/\\bCl-/g, '$Cl^-$'],
                ];
            
                for (const [regex, r] of replacements) {
                    result = result.replace(regex, r);
                }
                
                // Intelligent label wrapping for very long labels (avoid splitting words or math tokens)
                // Assuming ~25 chars per line is safe for most nodes
                let lines = [];
                let currentLine = '';
                const words = result.split(' ');
                for (const word of words) {
                    if ((currentLine.length + word.length) > 25 && currentLine.length > 0) {
                        lines.push(currentLine);
                        currentLine = word;
                    } else {
                        currentLine = currentLine.length > 0 ? currentLine + ' ' + word : word;
                    }
                }
                if (currentLine) lines.push(currentLine);
                result = lines.join('<br/>');

                result = result.replace(/__MATH_TOKEN_(\\d+)__/g, (_, i) => masked[parseInt(i, 10)]);
                return result;
            };
            return open + tokenizeScientificLabel(label) + close;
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

// Replace the implementation of normalizeLexical
let startIndex = code.indexOf(oldNormalize);
if (startIndex !== -1) {
    let endIndex = code.indexOf('private detectDiagramType', startIndex);
    if (endIndex !== -1) {
        code = code.substring(0, startIndex) + newNormalize + "\\n    " + code.substring(endIndex);
        fs.writeFileSync('lib/mermaid/document.ts', code);
        console.log("Updated normalizeLexical successfully");
    } else {
        console.log("End index not found");
    }
} else {
    console.log("Start index not found");
}
