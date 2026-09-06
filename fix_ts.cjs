const fs = require('fs');

// AiChatWindow.tsx
let aiChat = fs.readFileSync('components/AiChatWindow.tsx', 'utf8');
aiChat = aiChat.replace(/const performExport = \(imageToDraw\) => \{/, "const performExport = (imageToDraw: HTMLImageElement) => {");
fs.writeFileSync('components/AiChatWindow.tsx', aiChat);

// lib/mermaid/document.ts
let doc = fs.readFileSync('lib/mermaid/document.ts', 'utf8');
doc = doc.replace(/const tokenizeScientificLabel = \(text\) => \{/, "const tokenizeScientificLabel = (text: string) => {");
doc = doc.replace(/const masked = \[\];/, "const masked: string[] = [];");
doc = doc.replace(/result = result.replace\(\/\\$\\$\\.\*\\?\\$\\$\/g, m => \{/, "result = result.replace(/\\$\\$.*?\\$\\$/g, (m: string) => {");
doc = doc.replace(/result = result.replace\(\/\\\$\[\^\$\]\+\\\$\/g, m => \{/, "result = result.replace(/\\$[^$]+\\$/g, (m: string) => {");
doc = doc.replace(/result = result\.replace\(\/__MATH_TOKEN_\(\\d\+\)__\/g, \(_, i\) => masked\[parseInt\(i, 10\)\]\);/, "result = result.replace(/__MATH_TOKEN_(\\d+)__/g, (_: string, i: string) => masked[parseInt(i, 10)]);");
fs.writeFileSync('lib/mermaid/document.ts', doc);

// lib/mermaid/mermaidRuntime.ts
let run = fs.readFileSync('lib/mermaid/mermaidRuntime.ts', 'utf8');
run = run.replace(/curve: "step",/, 'curve: "step" as const,');
fs.writeFileSync('lib/mermaid/mermaidRuntime.ts', run);

console.log("Fixed TS errors");
