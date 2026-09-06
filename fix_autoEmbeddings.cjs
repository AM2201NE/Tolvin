const fs = require('fs');
let code = fs.readFileSync('services/autoEmbeddings.ts', 'utf8');

const helpers = `
function extractNotionChunks(blocks: any[], pageId: string): { blockId: string, snippet: string }[] {
    let chunks: { blockId: string, snippet: string }[] = [];
    let currentChunkText = "";
    let currentChunkBlockIds: string[] = [];

    function extractText(block: any): string {
        if (!block || !block.type) return '';
        const type = block.type;
        let text = '';
        const richText = block[type]?.rich_text;
        if (richText && Array.isArray(richText)) {
            text = richText.map((t: any) => t.plain_text).join('');
        }
        if (type === 'image' && block.image) {
            const url = block.image.type === 'external' ? block.image.external.url : block.image.file?.url;
            const caption = block.image.caption ? block.image.caption.map((t: any) => t.plain_text).join('') : '';
            if (url) {
                text = \`[Image: \${url}] \${caption ? \`Caption: \${caption}\` : ''} \${text}\`;
            }
        }
        return text;
    }

    function flatten(bks: any[]) {
        for (const b of bks) {
            const text = extractText(b);
            if (text.trim().length > 0) {
                currentChunkBlockIds.push(b.id);
                currentChunkText += text.trim() + " ";
                if (currentChunkText.length > 1000) {
                    chunks.push({ blockId: currentChunkBlockIds.join(','), snippet: currentChunkText.trim() });
                    currentChunkText = "";
                    currentChunkBlockIds = [];
                }
            }
            if (b.children) flatten(b.children);
            else if (b.type && b[b.type] && b[b.type].children) flatten(b[b.type].children);
        }
    }

    if (blocks) flatten(blocks);
    if (currentChunkText.trim().length > 0) {
        chunks.push({ blockId: currentChunkBlockIds.length > 0 ? currentChunkBlockIds.join(',') : pageId, snippet: currentChunkText.trim() });
    }
    return chunks;
}

function extractLocalChunks(blocks: any[], pageId: string): { blockId: string, snippet: string }[] {
    let chunks: { blockId: string, snippet: string }[] = [];
    let currentChunkText = "";
    let currentChunkBlockIds: string[] = [];

    function flatten(bks: any[]) {
        for (const b of bks) {
            let text = (b.content || '').replace(/<[^>]*>?/gm, '');
            if (b.type === 'image' && b.url) {
                const captionMatch = b.content?.match(/<figcaption[^>]*>(.*?)<\\/figcaption>/i);
                const caption = captionMatch ? captionMatch[1].replace(/<[^>]*>?/gm, '') : '';
                text = \`[Image: \${b.url}] \${caption ? \`Caption: \${caption}\` : ''} \${text}\`;
            } else if (b.tableData) {
                b.tableData.rows.forEach((row: any) => 
                    row.cells.forEach((cell: any) => { 
                        text += (cell.content || '').replace(/<[^>]*>?/gm, '') + ' '; 
                    })
                );
            }
            
            if (text.trim().length > 0) {
                currentChunkBlockIds.push(b.id);
                currentChunkText += text.trim() + " ";
                if (currentChunkText.length > 1000) {
                    chunks.push({ blockId: currentChunkBlockIds.join(','), snippet: currentChunkText.trim() });
                    currentChunkText = "";
                    currentChunkBlockIds = [];
                }
            }
            if (b.children) flatten(b.children);
        }
    }

    if (blocks) flatten(blocks);
    if (currentChunkText.trim().length > 0) {
        chunks.push({ blockId: currentChunkBlockIds.length > 0 ? currentChunkBlockIds.join(',') : pageId, snippet: currentChunkText.trim() });
    }
    return chunks;
}
`;

if (!code.includes('function extractNotionChunks')) {
    code = code.replace("export async function generateNotionPageEmbeddings", helpers + "\nexport async function generateNotionPageEmbeddings");
}

fs.writeFileSync('services/autoEmbeddings.ts', code);
