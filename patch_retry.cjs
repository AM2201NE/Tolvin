const fs = require('fs');
let content = fs.readFileSync('components/MarkdownRenderer.tsx', 'utf8');

// Add retryCount state
content = content.replace(
    'const [copied, setCopied] = useState(false);',
    'const [copied, setCopied] = useState(false);\n    const [retryCount, setRetryCount] = useState(0);'
);

// Add retryCount to useEffect dependencies
content = content.replace(
    '}, [chart, isProcessing]);',
    '}, [chart, isProcessing, retryCount]);'
);

// Fix onClick for the Retry button
const oldRetry = `onClick={() => { /* Trigger re-process by changing chart slightly */ }}`;
const newRetry = `onClick={(e) => { e.stopPropagation(); setRetryCount(c => c + 1); }}`;
content = content.replace(oldRetry, newRetry);

// Fix onClick on the container so it doesn't open modal if there's an error
const oldContainerClick = `onClick={() => document && onOpenModal(document)}`;
const newContainerClick = `onClick={() => !error && document && onOpenModal(document)}`;
content = content.replace(oldContainerClick, newContainerClick);

fs.writeFileSync('components/MarkdownRenderer.tsx', content);
