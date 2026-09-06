const fs = require('fs');
let code = fs.readFileSync('services/geminiService.ts', 'utf8');

const target1 = `systemInstruction += "CRITICAL INSTRUCTION FOR IMAGES: If your source materials or search results contain image URLs (e.g., [Image: https://...]), you MUST embed them in your response using markdown syntax \`![alt](url)\` exactly. Do NOT just print the URL as text. NEVER describe images; embed them directly.";`;

const replacement1 = `systemInstruction += "CRITICAL INSTRUCTION FOR IMAGES: If your source materials or search results contain image URLs (e.g., [Image: https://...]), you MUST embed them in your response using markdown syntax \`![alt](url)\` exactly. Do NOT just print the URL as text. NEVER describe images; embed them directly. Additionally, for Agent Reach queries, actively search for and fetch relevant inline images from the internet and embed them naturally within your response using markdown.";
    systemInstruction += "\\n\\nDIAGRAM INSTRUCTION: You MUST decide when it is best to use a Mermaid flowchart (e.g., for standard workflows, hierarchies, relational connections) versus when it is best to use an ASCII diagram inside a text codeblock (e.g., for spatial layouts, specific chemical/mathematical formulas with variables like \$\\\\sigma\$, or when ASCII is explicitly requested).";
    systemInstruction += "\\n\\nCITATION INSTRUCTION: Whenever you use information from Agent Reach or external searches, YOU MUST include inline citations (e.g. [1], [2]) directly within your text linking to the source. Citations are MANDATORY.";`;

code = code.replace(target1, replacement1);
fs.writeFileSync('services/geminiService.ts', code);
