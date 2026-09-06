const fs = require('fs');
let code = fs.readFileSync('services/embeddingStore.ts', 'utf8');
code = code.replace("lastEditedTime?: string; // Notion's last_edited_time", "lastEditedTime?: string; // Notion's last_edited_time\n        blockId?: string;");
fs.writeFileSync('services/embeddingStore.ts', code);
