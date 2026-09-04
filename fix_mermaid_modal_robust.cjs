const fs = require('fs');
let content = fs.readFileSync('components/AiChatWindow.tsx', 'utf8');

const startIndex = content.indexOf('interface MermaidModalProps');
const endIndex = content.indexOf('interface ImageModalProps');

if (startIndex !== -1 && endIndex !== -1) {
  const newModal = `interface MermaidModalProps {
  document: any | null;
  onClose: () => void;
}

const MermaidModal: React.FC<MermaidModalProps> = ({ document, onClose }) => {
  const [viewMode, setViewMode] = useState<'preview' | 'code'>('preview');
  const [copied, setCopied] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const ref = useRef<HTMLDivElement>(null);
  
  // Use the document's canonical code directly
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

  const downloadUrl = (url: string, fileName: string) => {
    const a = window.document.createElement('a');
    a.href = url;
    a.download = fileName;
    window.document.body.appendChild(a);
    a.click();
    window.document.body.removeChild(a);
    URL.revokeObjectURL(url);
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
      downloadUrl(URL.createObjectURL(blob), 'diagram.svg');
      return;
    }

    const canvas = window.document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const img = new Image();
    const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(svgBlob);

    img.onload = () => {
      const pixelRatio = window.devicePixelRatio || 2;
      const baseWidth = svgElement.viewBox?.baseVal?.width || svgElement.getBoundingClientRect().width || 800;
      const baseHeight = svgElement.viewBox?.baseVal?.height || svgElement.getBoundingClientRect().height || 600;
      
      canvas.width = baseWidth * pixelRatio;
      canvas.height = baseHeight * pixelRatio;
      
      ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
      
      if (format === 'jpeg') {
        ctx.fillStyle = '#ffffff'; 
      } else {
        ctx.fillStyle = window.getComputedStyle(window.document.body).getPropertyValue('--background') || '#ffffff';
      }
      ctx.fillRect(0, 0, baseWidth, baseHeight);
      ctx.drawImage(img, 0, 0, baseWidth, baseHeight);
      
      const imgUrl = canvas.toDataURL(\`image/\${format}\`, quality);
      downloadUrl(imgUrl, \`diagram.\${format}\`);
      URL.revokeObjectURL(url);
    };
    img.src = url;
  };

  useEffect(() => {
    if (document?.svg && ref.current) {
      ref.current.innerHTML = document.svg;
      // No extra KaTeX rendering pass!
    }
  }, [document?.svg]);

  if (!document) return null;

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/50 backdrop-blur-sm p-4" onClick={onClose}>
      <div className="bg-card w-full max-w-6xl max-h-[90vh] flex flex-col rounded-2xl shadow-2xl overflow-hidden border border-border" onClick={e => e.stopPropagation()}>
        <div className="flex items-center justify-between p-4 border-b border-border bg-muted/30">
          <div className="flex items-center gap-2">
            <Button variant={viewMode === 'preview' ? 'default' : 'ghost'} size="sm" onClick={() => setViewMode('preview')}>
              <Eye className="w-4 h-4 mr-2" /> Preview
            </Button>
            <Button variant={viewMode === 'code' ? 'default' : 'ghost'} size="sm" onClick={() => setViewMode('code')}>
              <Code2 className="w-4 h-4 mr-2" /> View Code
            </Button>
          </div>
          <div className="flex items-center gap-2">
            {viewMode === 'preview' && (
              <Button variant="outline" size="sm" onClick={() => handleSaveImage('png')}>
                <Download className="w-4 h-4 mr-2" /> Save as PNG
              </Button>
            )}
            {viewMode === 'code' && (
              <Button variant="outline" size="sm" onClick={handleCopy}>
                {copied ? <Check className="w-4 h-4 mr-2" /> : <Copy className="w-4 h-4 mr-2" />}
                {copied ? 'Copied' : 'Copy'}
              </Button>
            )}
            <Button variant="ghost" size="icon" onClick={onClose}><X className="w-5 h-5" /></Button>
          </div>
        </div>
        
        <div className="flex-1 overflow-auto bg-muted/10 relative" ref={containerRef}>
          {viewMode === 'code' ? (
            <pre className="p-6 text-sm font-mono text-muted-foreground whitespace-pre-wrap">{chart}</pre>
          ) : (
            <div className="min-h-full flex items-center justify-center p-8 bg-white dark:bg-transparent">
                <div ref={ref} className="w-full flex justify-center items-center" />
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

`;

  content = content.substring(0, startIndex) + newModal + content.substring(endIndex);
  fs.writeFileSync('components/AiChatWindow.tsx', content);
  console.log("Updated MermaidModal in AiChatWindow.tsx successfully");
} else {
  console.log("Could not find boundaries", startIndex, endIndex);
}
