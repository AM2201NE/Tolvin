const fs = require('fs');
let code = fs.readFileSync('lib/mermaid/document.ts', 'utf8');

const target = `const tokenizeScientificLabel = (text: string) => {
                let result = text;
                const masked: string[] = [];
                result = result.replace(/\\$\\$.*?\\$\\$/g, m => {
                    masked.push(m);
                    return \`__MATH_TOKEN_\${masked.length - 1}__\`;
                });
               
                const replacements: [RegExp, string][] = [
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
               
                result = result.replace(/__MATH_TOKEN_(\\d+)__/g, (_: string, i: string) => masked[parseInt(i, 10)]);
                return result;
            };`;

const replacement = `const tokenizeScientificLabel = (text: string) => {
                let result = text;
                // Normalize inline LaTeX like $...$ or \\(...\\) to $$...$$
                result = result.replace(/(?<!\\$)\\$([^\\$]+)\\$(?!\\$)/g, '$$$$$1$$$$');
                result = result.replace(/\\\\\\((.*?)\\\\\\)/g, '$$$$$1$$$$');
                
                // Normalize block LaTeX \\[...\\]
                result = result.replace(/\\\\\\[(.*?)\\\\\\]/g, '$$$$$1$$$$');
            
                const masked: string[] = [];
                result = result.replace(/\\$\\$.*?\\$\\$/g, m => {
                    masked.push(m);
                    return \`__MATH_TOKEN_\${masked.length - 1}__\`;
                });
            
                // Replace specific chemical and scientific formulas
                const replacements: [RegExp, string][] = [
                    [/\\bH\\+/g, '$$H^+$$'],
                    [/\\be-/g, '$$e^-$$'],
                    [/\\bCa2\\+/g, '$$Ca^{2+}$$$'],
                    [/\\bFe3\\+/g, '$$Fe^{3+}$$$'],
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
            
                result = result.replace(/__MATH_TOKEN_(\\d+)__/g, (_: string, i: string) => masked[parseInt(i, 10)]);
                return result;
            };`;

code = code.replace(target, replacement);
fs.writeFileSync('lib/mermaid/document.ts', code);
