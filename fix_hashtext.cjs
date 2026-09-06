const fs = require('fs');
let code = fs.readFileSync('services/autoEmbeddings.ts', 'utf8');

const hashFunc = `
async function hashText(text: string): Promise<string> {
    const encoder = new TextEncoder();
    const data = encoder.encode(text);
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    const hashArray = Array.from(new Uint8Array(hashBuffer));
    return hashArray.map(b => b.toString(16).padStart(2, '0')).join('');
}
`;

if (!code.includes("async function hashText")) {
    code = code.replace("import { embeddingStore, ChangeDetectionResult } from './embeddingStore';", "import { embeddingStore, ChangeDetectionResult } from './embeddingStore';\n" + hashFunc);
}
fs.writeFileSync('services/autoEmbeddings.ts', code);
