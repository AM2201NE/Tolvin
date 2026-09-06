const fs = require('fs');
let code = fs.readFileSync('components/MarkdownRenderer.tsx', 'utf8');

const oldCodeBlock = `export const CodeBlock: React.FC<CodeBlockProps> = ({ code, language }) => {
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
            <pre className="p-4 overflow-x-auto text-xs sm:text-sm font-mono leading-relaxed whitespace-pre w-full max-w-full">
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

const newCodeBlock = `export const CodeBlock: React.FC<CodeBlockProps> = ({ code, language }) => {
    const [copied, setCopied] = useState(false);
    const containerRef = useRef<HTMLDivElement>(null);
    const preRef = useRef<HTMLPreElement>(null);
    const [scale, setScale] = useState(1);
    
    const handleCopy = () => {
        navigator.clipboard.writeText(code);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
    };
    
    useEffect(() => {
        const resizeObserver = new ResizeObserver((entries) => {
            if (!containerRef.current || !preRef.current) return;
            const containerWidth = containerRef.current.clientWidth - 32; // 16px padding on each side
            const preWidth = preRef.current.scrollWidth;
            if (preWidth > containerWidth && preWidth > 0) {
                const newScale = Math.max(0.4, containerWidth / preWidth);
                setScale(newScale);
            } else {
                setScale(1);
            }
        });
        
        if (containerRef.current) {
            resizeObserver.observe(containerRef.current);
        }
        
        return () => resizeObserver.disconnect();
    }, [code]);

    const isText = language === 'text' || !language;
    return (
        <div ref={containerRef} className="relative group my-4 bg-muted rounded-md border border-border/50 overflow-hidden">
            {!isText && (
                <div className="flex justify-between items-center px-4 py-2 border-b border-border/50 bg-muted/50">
                    <span className="text-xs text-muted-foreground uppercase">{language}</span>
                    <button onClick={handleCopy} className="text-xs text-muted-foreground hover:text-foreground p-1 rounded hover:bg-background transition-colors" title="Copy Code">
                        {copied ? <CheckCircleIcon className="w-4 h-4 text-green-500" /> : <CopyIcon className="w-4 h-4" />}
                    </button>
                </div>
            )}
            <div className="overflow-x-auto custom-scrollbar p-4" style={{ display: 'flex', justifyContent: 'center' }}>
                <pre 
                    ref={preRef} 
                    className="text-xs sm:text-sm font-mono leading-relaxed whitespace-pre origin-top-left transition-transform duration-200"
                    style={{ transform: \`scale(\${scale})\`, width: 'max-content', transformOrigin: 'top left' }}
                >
                    <code>{isText ? renderTextWithKatex(code) : code}</code>
                </pre>
            </div>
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

if (code.includes(oldCodeBlock)) {
    code = code.replace(oldCodeBlock, newCodeBlock);
    fs.writeFileSync('components/MarkdownRenderer.tsx', code);
    console.log("Patched CodeBlock for scaling");
} else {
    console.log("Could not find oldCodeBlock");
}
