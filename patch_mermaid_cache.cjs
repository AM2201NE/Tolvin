const fs = require('fs');

// Patch index.ts
let index = fs.readFileSync('lib/mermaid/index.ts', 'utf8');
index = index.replace(
    'options?: { maxHealingRounds?: number; expectedLabels?: string[] }',
    'options?: { maxHealingRounds?: number; expectedLabels?: string[]; forceRetry?: boolean }'
);
fs.writeFileSync('lib/mermaid/index.ts', index);

// Patch document.ts
let doc = fs.readFileSync('lib/mermaid/document.ts', 'utf8');
doc = doc.replace(
    'export interface MermaidPipelineOptions {',
    'export interface MermaidPipelineOptions {\n    forceRetry?: boolean;'
);
doc = doc.replace(
    'const { code, maxHealingRounds = 3, expectedLabels = [] } = options;',
    'const { code, maxHealingRounds = 3, expectedLabels = [], forceRetry = false } = options;'
);
doc = doc.replace(
    'const cached = this.documentCache.get(cacheKey);',
    'if (forceRetry) this.documentCache.delete(cacheKey);\n        const cached = this.documentCache.get(cacheKey);'
);
fs.writeFileSync('lib/mermaid/document.ts', doc);

// Patch MarkdownRenderer.tsx
let mr = fs.readFileSync('components/MarkdownRenderer.tsx', 'utf8');
mr = mr.replace(
    'const document = await createMermaidDocument(rawChartCode, { maxHealingRounds: 3 });',
    'const document = await createMermaidDocument(rawChartCode, { maxHealingRounds: 3, forceRetry: retryCount > 0 });'
);
fs.writeFileSync('components/MarkdownRenderer.tsx', mr);

console.log('Patched mermaid cache');
