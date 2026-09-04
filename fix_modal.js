const fs = require('fs');
let content = fs.readFileSync('components/AiChatWindow.tsx', 'utf8');
content = content.replace(
    /document\.body\n\s*\);\n\};/,
    "document.body\n  ) : null;\n};"
);
fs.writeFileSync('components/AiChatWindow.tsx', content);
