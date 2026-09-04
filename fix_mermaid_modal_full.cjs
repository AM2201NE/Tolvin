const fs = require('fs');
let content = fs.readFileSync('components/AiChatWindow.tsx', 'utf8');

const regex = /interface MermaidModalProps \{[\s\S]*?const MermaidModal: React\.FC<MermaidModalProps> = \(\{ chart, onClose \}\) => \{[\s\S]*?return \([\s\S]*?<\/AnimatePresence>\s*\);\s*\};/m;

const newModal = `interface MermaidModalProps {
  document: any | null;
  onClose: () => void;
}

const MermaidModal: React.FC<MermaidModalProps> = ({ document, onClose }) => {
  const [viewMode, setViewMode] = useState<'preview' | 'code'>('preview');
  const [copied, setCopied] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const ref = useRef<HTMLDivElement>(null);
  const chart = document?.canonicalCode || null;

  const handleCopy = async () => {
    if (!chart) return;
    try {
      await navigator.clipboard.writeText('\`\`\`mermaid\\n' + chart + '\\n\`\`\`');
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (err) {
      console.error('Failed to copy code:', err);
    }
  };

  const handleSaveImage = async (format: 'png' | 'svg' | 'jpeg', quality?: number) => {
    if (!ref.current || !containerRef.current || !document?.svg) return;
    const svgElement = ref.current.querySelector('svg');
    if (!svgElement) return;

    const foreignObjects = svgElement.querySelectorAll("foreignObject > div");
    foreignObjects.forEach(div => {
      if (!div.getAttribute("xmlns")) {
        div.setAttribute("xmlns", "http://www.w3.org/1999/xhtml");
      }
    });
    
    const svgString = svgElement.outerHTML;

    if (format === 'svg') {
      const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = window.document.createElement('a');
      a.href = url;
      a.download = 'diagram.svg';
      a.click();
      URL.revokeObjectURL(url);
      return;
    }

    const canvas = window.document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    const img = new Image();
    const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);

    img.onload = () => {
      // Calculate scaling for high-res output
      const pixelRatio = window.devicePixelRatio || 2;
      const baseWidth = img.width || 800;
      const baseHeight = img.height || 600;
      
      canvas.width = baseWidth * pixelRatio;
      canvas.height = baseHeight * pixelRatio;
      
      if (ctx) {
        ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
        
        // Fill background
        if (format === 'jpeg') {
          ctx.fillStyle = '#ffffff'; // White background for JPEG
        } else {
          // Transparent for PNG, or white if you prefer
          ctx.fillStyle = getComputedStyle(document.body).getPropertyValue('--background') || '#ffffff';
        }
        ctx.fillRect(0, 0, baseWidth, baseHeight);
        
        ctx.drawImage(img, 0, 0, baseWidth, baseHeight);
        
        const imgUrl = canvas.toDataURL(\`image/\${format}\`, quality);
        const a = window.document.createElement('a');
        a.href = imgUrl;
        a.download = \`diagram.\${format}\`;
        a.click();
      }
      URL.revokeObjectURL(url);
    };
    img.src = url;
  };

  useEffect(() => {
    if (document?.svg && ref.current) {
      ref.current.innerHTML = document.svg;
      
      // Removed KaTeX pass to comply with Part 11
    }
  }, [document?.svg]);

  if (!document) return null;

  return (
    <AnimatePresence>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4 md:p-6 lg:p-8"
        onClick={onClose}
      >
        <motion.div
          initial={{ opacity: 0, scale: 0.95, y: 10 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          exit={{ opacity: 0, scale: 0.95, y: 10 }}
          className="bg-card w-full max-w-6xl max-h-[90vh] flex flex-col rounded-2xl shadow-2xl overflow-hidden border border-border"
          onClick={e => e.stopPropagation()}
        >
          <div className="flex items-center justify-between p-4 border-b border-border bg-muted/30">
            <div className="flex items-center gap-2">
              <Button
                variant={viewMode === 'preview' ? 'default' : 'ghost'}
                size="sm"
                onClick={() => setViewMode('preview')}
                className="gap-2"
              >
                <Eye className="w-4 h-4" /> Preview
              </Button>
              <Button
                variant={viewMode === 'code' ? 'default' : 'ghost'}
                size="sm"
                onClick={() => setViewMode('code')}
                className="gap-2"
              >
                <Code2 className="w-4 h-4" /> View Code
              </Button>
            </div>
            <div className="flex items-center gap-2">
              {viewMode === 'preview' && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button variant="outline" size="sm" className="gap-2">
                      <Download className="w-4 h-4" /> Save As
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onClick={() => handleSaveImage('png')}>Save as PNG (High Res)</DropdownMenuItem>
                    <DropdownMenuItem onClick={() => handleSaveImage('jpeg', 0.9)}>Save as JPEG</DropdownMenuItem>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={() => handleSaveImage('svg')}>Save as SVG</DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
              {viewMode === 'code' && (
                <Button variant="outline" size="sm" onClick={handleCopy} className="gap-2">
                  {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                  {copied ? 'Copied' : 'Copy Code'}
                </Button>
              )}
              <Button variant="ghost" size="icon" onClick={onClose} className="rounded-full hover:bg-muted">
                <X className="w-5 h-5" />
              </Button>
            </div>
          </div>
          
          <div className="flex-1 overflow-auto bg-muted/10 relative" ref={containerRef}>
            {viewMode === 'code' ? (
              <pre className="p-6 text-sm font-mono text-muted-foreground whitespace-pre-wrap overflow-x-auto selection:bg-primary/20">
                {chart}
              </pre>
            ) : (
              <div className="min-h-full flex items-center justify-center p-8 bg-white dark:bg-transparent">
                  <div 
                    ref={ref} 
                    className="w-full flex justify-center items-center transition-opacity duration-300" 
                  />
              </div>
            )}
          </div>
        </motion.div>
      </motion.div>
    </AnimatePresence>
  );
};`;

// We use string indexOf to replace it properly
const startIndex = content.indexOf('interface MermaidModalProps {');
const endIndexStr = '</AnimatePresence>\n  );\n};';
const endIndex = content.indexOf(endIndexStr, startIndex);

if (startIndex !== -1 && endIndex !== -1) {
  content = content.substring(0, startIndex) + newModal + content.substring(endIndex + endIndexStr.length);
  fs.writeFileSync('components/AiChatWindow.tsx', content);
  console.log("Updated MermaidModal in AiChatWindow.tsx");
} else {
  console.log("Could not find MermaidModal in AiChatWindow.tsx", startIndex, endIndex);
}
