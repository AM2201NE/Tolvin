const fs = require('fs');
let content = fs.readFileSync('components/MarkdownRenderer.tsx', 'utf8');

// Change `onOpenModal: (chart: string) => void;` to `onOpenModal: (doc: any) => void;`
content = content.replace(/onOpenModal: \(chart: string\) => void;/g, 'onOpenModal: (doc: any) => void;');

// Change onClick={() => onOpenModal(document?.canonicalCode || chart)} to onClick={() => onOpenModal(document)}
content = content.replace(/onClick=\{\(\) => onOpenModal\(document\?\.canonicalCode \|\| chart\)\}/g, 'onClick={() => document && onOpenModal(document)}');

fs.writeFileSync('components/MarkdownRenderer.tsx', content);
