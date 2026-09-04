const fs = require('fs');
let content = fs.readFileSync('components/MarkdownRenderer.tsx', 'utf8');

// Add isRetrying state
content = content.replace(
    'const [retryCount, setRetryCount] = useState(0);',
    'const [retryCount, setRetryCount] = useState(0);\n    const [isRetrying, setIsRetrying] = useState(false);'
);

// Update onClick
content = content.replace(
    'onClick={(e) => { e.stopPropagation(); setRetryCount(c => c + 1); }}',
    'onClick={(e) => { e.stopPropagation(); setIsRetrying(true); setRetryCount(c => c + 1); }}'
);

// Change processChart to unset isRetrying
content = content.replace(
    'const processChart = async () => {',
    'const processChart = async () => {\n            if (retryCount > 0) setIsRetrying(true);'
);

content = content.replace(
    'setDocument({',
    'setIsRetrying(false);\n                    setDocument({'
);

content = content.replace(
    'setDocument(result.document);',
    'setIsRetrying(false);\n                        setDocument(result.document);'
);

// Show loading state if isRetrying
const retryConditionStr = `{aiHealing || error?.includes("Auto-fixing") || error?.includes("healing") || error?.includes("Drawing") ? (`;
const newRetryConditionStr = `{isRetrying || aiHealing || error?.includes("Auto-fixing") || error?.includes("healing") || error?.includes("Drawing") ? (`;
content = content.replace(retryConditionStr, newRetryConditionStr);

fs.writeFileSync('components/MarkdownRenderer.tsx', content);
