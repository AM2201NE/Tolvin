const fs = require('fs');
let doc = fs.readFileSync('lib/mermaid/document.ts', 'utf8');
doc = doc.replace(/const replacements = \[/, 'const replacements: [RegExp, string][] = [');
fs.writeFileSync('lib/mermaid/document.ts', doc);

let run = fs.readFileSync('lib/mermaid/mermaidRuntime.ts', 'utf8');
run = run.replace(/defaultRenderer: "elk",/, 'defaultRenderer: "elk" as const,');
fs.writeFileSync('lib/mermaid/mermaidRuntime.ts', run);
console.log("Fixed more TS errors");
