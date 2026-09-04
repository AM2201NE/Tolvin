const fs = require('fs');
let content = fs.readFileSync('components/AiChatWindow.tsx', 'utf8');

const regex = /useEffect\(\(\) => \{\s*if \(mermaidDoc\?\.svg && ref\.current\) \{[\s\S]*?\}, \[mermaidDoc\?\.svg\]\);/g;
content = content.replace(regex, '');
fs.writeFileSync('components/AiChatWindow.tsx', content);
