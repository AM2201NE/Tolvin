const fs = require('fs');
let content = fs.readFileSync('components/AiChatWindow.tsx', 'utf8');

// The props were: `const MermaidModal: React.FC<MermaidModalProps> = ({ chart, onClose }) => {`
// Let's change `chart` to `document`
content = content.replace(
  /const MermaidModal: React\.FC<MermaidModalProps> = \(\{ chart, onClose \}\) => \{/,
  `const MermaidModal: React.FC<MermaidModalProps> = ({ document, onClose }: { document: any, onClose: () => void }) => {
    const chart = document?.canonicalCode || '';
    const [mermaidDoc, setMermaidDoc] = useState(document);
    useEffect(() => { setMermaidDoc(document); }, [document]);`
);

// We need to delete the `useEffect` that calls `createMermaidDocument`.
const useEffStart = content.indexOf('useEffect(() => {', content.indexOf('const MermaidModal'));
const processChartEnd = content.indexOf('return () => { cancelled = true; };\n  }, [chart]);', useEffStart);

if (useEffStart !== -1 && processChartEnd !== -1) {
  content = content.substring(0, useEffStart) + content.substring(processChartEnd + 'return () => { cancelled = true; };\n  }, [chart]);'.length);
  fs.writeFileSync('components/AiChatWindow.tsx', content);
  console.log("Removed createMermaidDocument from MermaidModal");
} else {
  console.log("Could not find useEffect in MermaidModal");
}
