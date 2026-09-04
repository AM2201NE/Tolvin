const fs = require('fs');
let content = fs.readFileSync('components/AiChatWindow.tsx', 'utf8');

// 1. Change state type
content = content.replace(
  /const \[showMermaidModal, setShowMermaidModal\] = useState<string \| null>\(null\);/,
  'const [showMermaidModal, setShowMermaidModal] = useState<any | null>(null);'
);

// 2. Change ChatBubbleContent props interface
content = content.replace(
  /onOpenMermaidModal: \(chart: string\) => void;/g,
  'onOpenMermaidModal: (doc: any) => void;'
);

// 3. Change MermaidModal prop
content = content.replace(
  /<MermaidModal chart=\{showMermaidModal\} onClose=\{\(\) => setShowMermaidModal\(null\)\} \/>/g,
  '<MermaidModal document={showMermaidModal} onClose={() => setShowMermaidModal(null)} />'
);

// Now we need to find MermaidModal definition inside AiChatWindow.tsx and rewrite it.
// It starts with `const MermaidModal = ({ chart, onClose }:`
const mermaidModalStart = /const MermaidModal = \(\{ chart, onClose \}: \{ chart: string \| null; onClose: \(\) => void \}\) => \{/;
const mermaidModalNewStart = `const MermaidModal = ({ document, onClose }: { document: any; onClose: () => void }) => {
  const chart = document?.canonicalCode || null;`;

content = content.replace(mermaidModalStart, mermaidModalNewStart);

// We should also remove the healing and parsing logic inside MermaidModal.
// Let's find it.
fs.writeFileSync('components/AiChatWindow.tsx', content);
