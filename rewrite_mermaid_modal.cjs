const fs = require('fs');
let content = fs.readFileSync('components/AiChatWindow.tsx', 'utf8');

const lines = content.split('\n');

let startIndex = -1;
let endIndex = -1;

for (let i = 0; i < lines.length; i++) {
  if (lines[i].includes('interface MermaidModalProps {')) {
    startIndex = i;
  }
  if (lines[i].includes('// --- MEDIA RENDERER ---')) {
    endIndex = i;
    break;
  }
}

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
  
  const [scale, setScale] = useState(1);
  const [position, setPosition] = useState({ x: 0, y: 0 });
  const isPinching = useRef(false);
  const initialPinchDist = useRef(0);
  const lastScale = useRef(1);
  const isPanning = useRef(false);
  const lastPanPoint = useRef({ x: 0, y: 0 });
  const lastPosition = useRef({ x: 0, y: 0 });
  
  const chart = document?.canonicalCode || null;

  useEffect(() => {
    if (document?.svg && ref.current) {
      ref.current.innerHTML = document.svg;
    }
  }, [document?.svg, viewMode]);

  const handleCopy = async () => {
    if (!chart) return;
    try {
      await navigator.clipboard.writeText(chart);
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

    const clonedSvg = svgElement.cloneNode(true) as SVGSVGElement;
    clonedSvg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');

    const foreignObjects = clonedSvg.querySelectorAll("foreignObject");
    foreignObjects.forEach(fo => {
      const divs = fo.querySelectorAll("div");
      divs.forEach(div => {
        if (!div.getAttribute("xmlns")) {
          div.setAttribute("xmlns", "http://www.w3.org/1999/xhtml");
        }
      });
    });

    let baseWidth = clonedSvg.viewBox?.baseVal?.width || svgElement.getBoundingClientRect().width || 800;
    let baseHeight = clonedSvg.viewBox?.baseVal?.height || svgElement.getBoundingClientRect().height || 600;

    clonedSvg.setAttribute('width', \`\${baseWidth}px\`);
    clonedSvg.setAttribute('height', \`\${baseHeight}px\`);

    const svgString = clonedSvg.outerHTML
      .replace(/<br>/g, '<br/>')
      .replace(/<hr>/g, '<hr/>')
      .replace(/&nbsp;/g, '&#160;');

    if (format === 'svg') {
      const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
      downloadUrl(URL.createObjectURL(blob), 'diagram.svg');
      return;
    }

    const canvas = window.document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const scaleFactor = 3;
    canvas.width = baseWidth * scaleFactor;
    canvas.height = baseHeight * scaleFactor;

    const img = new Image();
    const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
    const dataUrl = URL.createObjectURL(svgBlob);

    img.onload = () => {
      ctx.setTransform(scaleFactor, 0, 0, scaleFactor, 0, 0);

      if (format === 'jpeg') {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, baseWidth, baseHeight);
      } else {
        const bgColor = window.getComputedStyle(containerRef.current!).backgroundColor;
        if (bgColor && bgColor !== 'rgba(0, 0, 0, 0)' && bgColor !== 'transparent') {
            ctx.fillStyle = bgColor;
            ctx.fillRect(0, 0, baseWidth, baseHeight);
        }
      }

      ctx.drawImage(img, 0, 0, baseWidth, baseHeight);
      downloadUrl(canvas.toDataURL(\`image/\${format}\`, quality || 0.95), \`diagram.\${format}\`);
      URL.revokeObjectURL(dataUrl);
    };

    img.onerror = (err) => {
      console.error("Error loading SVG into image for export:", err);
      URL.revokeObjectURL(dataUrl);
      const fallbackUrl = \`data:image/svg+xml;charset=utf-8,\${encodeURIComponent(svgString)}\`;
      const fallbackImg = new Image();
      fallbackImg.onload = () => {
         ctx.setTransform(scaleFactor, 0, 0, scaleFactor, 0, 0);
         if (format === 'jpeg') {
           ctx.fillStyle = '#ffffff';
           ctx.fillRect(0, 0, baseWidth, baseHeight);
         }
         ctx.drawImage(fallbackImg, 0, 0, baseWidth, baseHeight);
         downloadUrl(canvas.toDataURL(\`image/\${format}\`, quality || 0.95), \`diagram.\${format}\`);
      };
      fallbackImg.src = fallbackUrl;
    };

    img.src = dataUrl;
  };

  const getPinchDist = (e: React.TouchEvent | TouchEvent) => {
      if ('touches' in e) {
          return Math.hypot((e as TouchEvent).touches[0].pageX - (e as TouchEvent).touches[1].pageX, (e as TouchEvent).touches[0].pageY - (e as TouchEvent).touches[1].pageY);
      }
      return 0;
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (e.touches.length === 2) {
      e.preventDefault();
      isPinching.current = true;
      initialPinchDist.current = getPinchDist(e.nativeEvent);
      lastScale.current = scale;
    } else if (e.touches.length === 1) {
      isPanning.current = true;
      lastPanPoint.current = { x: e.touches[0].pageX, y: e.touches[0].pageY };
      lastPosition.current = position;
    }
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    if (isPinching.current && e.touches.length === 2) {
      e.preventDefault();
      const newDist = getPinchDist(e.nativeEvent);
      const scaleFactor = newDist / initialPinchDist.current;
      setScale(Math.max(0.2, Math.min(10, lastScale.current * scaleFactor)));
    } else if (isPanning.current && e.touches.length === 1) {
      const dx = e.touches[0].pageX - lastPanPoint.current.x;
      const dy = e.touches[0].pageY - lastPanPoint.current.y;
      setPosition({ x: lastPosition.current.x + dx, y: lastPosition.current.y + dy });
    }
  };

  const handleTouchEnd = () => {
    isPinching.current = false;
    isPanning.current = false;
  };

  const handleMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    e.preventDefault();
    isPanning.current = true;
    lastPanPoint.current = { x: e.pageX, y: e.pageY };
    lastPosition.current = position;
  };

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!isPanning.current) return;
    e.preventDefault();
    const dx = e.pageX - lastPanPoint.current.x;
    const dy = e.pageY - lastPanPoint.current.y;
    setPosition({ x: lastPosition.current.x + dx, y: lastPosition.current.y + dy });
  };

  const handleMouseUpOrLeave = () => { isPanning.current = false; };

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    e.preventDefault();
    const scaleAmount = -e.deltaY * 0.005;
    setScale(Math.max(0.2, Math.min(10, scale + scaleAmount)));
  };

  if (!document) return null;

  return typeof window !== "undefined" ? createPortal(
    <div onClick={onClose} className="fixed inset-0 bg-black/80 z-[120] flex items-center justify-center animate-fade-in-fast">
      <div onClick={e => e.stopPropagation()} className="bg-card rounded-lg shadow-2xl w-[90vw] h-[90vh] max-w-4xl flex flex-col overflow-hidden animate-scale-in">
        <header className="flex items-center justify-between p-2 border-b flex-shrink-0">
          <div className="flex items-center gap-2">
            <button onClick={() => setViewMode(v => v === 'preview' ? 'code' : 'preview')} className="px-3 py-1.5 text-sm font-medium rounded-md bg-secondary hover:bg-secondary/80 transition-colors">
              {viewMode === 'preview' ? 'View Code' : 'View Preview'}
            </button>
            {viewMode === 'code' && (
              <button onClick={handleCopy} className="px-3 py-1.5 text-sm font-medium rounded-md bg-secondary hover:bg-secondary/80 transition-colors flex items-center gap-1.5">
                <CopyIcon className="w-4 h-4" /> {copied ? 'Copied' : 'Copy'}
              </button>
            )}
          </div>
          <div className="flex items-center gap-2">
             {viewMode === 'preview' && (
              <>
                <button onClick={() => handleSaveImage('png')} className="px-3 py-1.5 text-sm font-medium rounded-md bg-secondary hover:bg-secondary/80 transition-colors flex items-center gap-1.5">
                  <DownloadIcon className="w-4 h-4" /> PNG
                </button>
                <button onClick={() => handleSaveImage('svg')} className="px-3 py-1.5 text-sm font-medium rounded-md bg-secondary hover:bg-secondary/80 transition-colors flex items-center gap-1.5">
                  <DownloadIcon className="w-4 h-4" /> SVG
                </button>
                
                <div className="w-px h-5 bg-border mx-1" />
                <button onClick={() => setScale(s => Math.max(0.2, s - 0.1))} className="p-1.5 rounded bg-secondary hover:bg-secondary/80">
                   <ZoomOutIcon className="w-4 h-4" />
                </button>
                <span className="text-sm font-medium w-12 text-center">{Math.round(scale * 100)}%</span>
                <button onClick={() => setScale(s => Math.min(10, s + 0.1))} className="p-1.5 rounded bg-secondary hover:bg-secondary/80">
                   <ZoomInIcon className="w-4 h-4" />
                </button>
                <button onClick={() => { setScale(1); setPosition({ x: 0, y: 0 }); }} className="px-3 py-1.5 text-sm font-medium rounded-md bg-secondary hover:bg-secondary/80">
                   Reset
                </button>
              </>
            )}
            <button onClick={onClose} className="p-1.5 rounded-full hover:bg-secondary transition-colors text-muted-foreground hover:text-foreground">
              <XIcon className="w-5 h-5" />
            </button>
          </div>
        </header>

        <main className="flex-1 overflow-hidden relative bg-background/50 flex flex-col">
          {viewMode === 'preview' ? (
            !document.svg ? (
              <div className="w-full h-full flex flex-col items-center justify-center p-8">
                 <p className="text-destructive font-medium text-lg mb-2">Diagram rendering failed</p>
                 <p className="text-muted-foreground text-sm max-w-md text-center">
                    The diagram could not be rendered due to a syntax issue. 
                 </p>
                 <button onClick={() => setViewMode('code')} className="mt-6 px-4 py-2 bg-primary text-primary-foreground rounded-md text-sm font-medium hover:bg-primary/90 transition-colors">
                    View Raw Code
                 </button>
              </div>
            ) : (
              <div 
                className="w-full h-full flex items-center justify-center overflow-hidden touch-none" 
                ref={containerRef}
                onWheel={handleWheel}
                onMouseDown={handleMouseDown}
                onMouseMove={handleMouseMove}
                onMouseUp={handleMouseUpOrLeave}
                onMouseLeave={handleMouseUpOrLeave}
                onTouchStart={handleTouchStart}
                onTouchMove={handleTouchMove}
                onTouchEnd={handleTouchEnd}
                onTouchCancel={handleTouchEnd}
              >
                <div
                  ref={ref}
                  className="mermaid"
                  style={{
                    transform: \`translate(\${position.x}px, \${position.y}px) scale(\${scale})\`,
                    transformOrigin: 'center',
                    transition: isPanning.current || isPinching.current ? 'none' : 'transform 0.1s ease-out',
                    cursor: isPanning.current ? 'grabbing' : 'grab',
                    maxWidth: '100%',
                    maxHeight: '100%',
                  }}
                />
              </div>
            )
          ) : (
            <pre className="text-sm font-mono text-foreground bg-muted/50 p-6 rounded-md h-full overflow-auto whitespace-pre-wrap selection:bg-primary/20">
              {chart}
            </pre>
          )}
        </main>
      </div>
    </div>,
    window.document.body
  ) : null;
};
`;

  const newLines = [
    ...lines.slice(0, startIndex),
    newModal,
    ...lines.slice(endIndex)
  ];
  
  fs.writeFileSync('components/AiChatWindow.tsx', newLines.join('\n'));
  console.log('Successfully replaced MermaidModal');
} else {
  console.log('Could not find start/end indices', startIndex, endIndex);
}
