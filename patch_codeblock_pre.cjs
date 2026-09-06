const fs = require('fs');
let code = fs.readFileSync('components/MarkdownRenderer.tsx', 'utf8');

// Replace whitespace-pre-wrap with whitespace-pre for CodeBlock
const target = `<pre className="p-4 overflow-x-auto text-sm font-mono leading-relaxed whitespace-pre-wrap">`;
const replacement = `<pre className="p-4 overflow-x-auto text-xs sm:text-sm font-mono leading-relaxed whitespace-pre w-full max-w-full">`;

if (code.includes(target)) {
    code = code.replace(target, replacement);
    fs.writeFileSync('components/MarkdownRenderer.tsx', code);
    console.log('Patched CodeBlock pre class');
} else {
    console.log('Target not found in MarkdownRenderer.tsx');
}
