const fs = require('fs');
let content = fs.readFileSync('services/geminiService.ts', 'utf8');

content = content.replace(
    /6\. Protect Mathematics: Mermaid math is supported through KaTeX \(\`\$\$E = mc\^2\$\$\`\)\. Preserve LaTeX backslashes and formulas intact inside labels\./,
    "6. Protect Mathematics: You MUST generate LaTeX math formulas in your labels for any mathematical equations or scientific formulas. Wrap them in `$$` delimiters (e.g. `A_1[\"$$ E = mc^2 $$\"]`)."
);

fs.writeFileSync('services/geminiService.ts', content);
