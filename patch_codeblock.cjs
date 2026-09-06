const fs = require('fs');
let code = fs.readFileSync('components/MarkdownRenderer.tsx', 'utf8');

const importTarget = `import rehypeKatex from 'rehype-katex';`;
const importReplacement = `import rehypeKatex from 'rehype-katex';\nimport katex from 'katex';`;

if (!code.includes("import katex from 'katex';")) {
    code = code.replace(importTarget, importReplacement);
}

const functionToInject = `function renderTextWithKatex(text: string) {
    const regex = /\\$\\$([\\s\\S]+?)\\$\\$|\\$([^\\$\\n]+?)\\$|\\\\\\((.*?)\\\\\\)|\\\\\\[([\\s\\S]+?)\\\\\\]/g;
    const parts = [];
    let lastIndex = 0;
    let match;
    while ((match = regex.exec(text)) !== null) {
        if (match.index > lastIndex) {
            parts.push(text.substring(lastIndex, match.index));
        }
        const mathStr = match[1] || match[2] || match[3] || match[4];
        const isDisplay = !!(match[1] || match[4]);
        try {
            const html = katex.renderToString(mathStr, { throwOnError: false, displayMode: isDisplay });
            parts.push(<span key={match.index} dangerouslySetInnerHTML={{ __html: html }} />);
        } catch (e) {
            parts.push(<span key={match.index} className="text-destructive">{match[0]}</span>);
        }
        lastIndex = regex.lastIndex;
    }
    if (lastIndex < text.length) {
        parts.push(text.substring(lastIndex));
    }
    return parts;
}`;

const codeBlockTarget = `export const CodeBlock: React.FC<CodeBlockProps> = ({ code, language }) => {
    const [copied, setCopied] = useState(false);
    const handleCopy = () => {
        navigator.clipboard.writeText(code);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
    };
    return (
        <div className="relative group my-4 bg-muted rounded-md border border-border/50">
            <div className="flex justify-between items-center px-4 py-2 border-b border-border/50 bg-muted/50">
                <span className="text-xs text-muted-foreground uppercase">{language}</span>
                <button onClick={handleCopy} className="text-xs text-muted-foreground hover:text-foreground p-1 rounded hover:bg-background transition-colors">
                    {copied ? <CheckCircleIcon className="w-4 h-4 text-green-500" /> : <CopyIcon className="w-4 h-4" />}
                </button>
            </div>
            <pre className="p-4 overflow-x-auto text-sm font-mono leading-relaxed">
                <code>{code}</code>
            </pre>
        </div>
    );
};`;

const codeBlockReplacement = `${functionToInject}

export const CodeBlock: React.FC<CodeBlockProps> = ({ code, language }) => {
    const [copied, setCopied] = useState(false);
    const handleCopy = () => {
        navigator.clipboard.writeText(code);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
    };
    const isText = language === 'text' || !language;
    return (
        <div className="relative group my-4 bg-muted rounded-md border border-border/50">
            {!isText && (
                <div className="flex justify-between items-center px-4 py-2 border-b border-border/50 bg-muted/50">
                    <span className="text-xs text-muted-foreground uppercase">{language}</span>
                    <button onClick={handleCopy} className="text-xs text-muted-foreground hover:text-foreground p-1 rounded hover:bg-background transition-colors" title="Copy Code">
                        {copied ? <CheckCircleIcon className="w-4 h-4 text-green-500" /> : <CopyIcon className="w-4 h-4" />}
                    </button>
                </div>
            )}
            <pre className="p-4 overflow-x-auto text-sm font-mono leading-relaxed whitespace-pre-wrap">
                <code>{isText ? renderTextWithKatex(code) : code}</code>
            </pre>
            {isText && (
                 <div className="absolute top-2 right-2 opacity-0 group-hover:opacity-100 transition-opacity">
                    <button onClick={handleCopy} className="text-xs text-muted-foreground hover:text-foreground p-1.5 rounded-md bg-background/80 backdrop-blur-sm border shadow-sm transition-colors" title="Copy Text">
                        {copied ? <CheckCircleIcon className="w-4 h-4 text-green-500" /> : <CopyIcon className="w-4 h-4" />}
                    </button>
                 </div>
            )}
        </div>
    );
};`;

code = code.replace(codeBlockTarget, codeBlockReplacement);
fs.writeFileSync('components/MarkdownRenderer.tsx', code);
