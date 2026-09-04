const fs = require('fs');
let content = fs.readFileSync('components/MarkdownRenderer.tsx', 'utf8');

// We want to remove the useEffect that calls renderMathInElement for mermaid.
// It's probably `useEffect(() => { ... if (document?.svg && svgContainerRef.current) ... })`
const regex = /useEffect\(\(\) => \{\s*if \(document\?.svg && svgContainerRef\.current\) \{[\s\S]*?\}, \[document\?\.svg\]\);/g;

content = content.replace(regex, '');
fs.writeFileSync('components/MarkdownRenderer.tsx', content);
