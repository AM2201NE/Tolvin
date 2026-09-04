const fs = require('fs');
let content = fs.readFileSync('components/AiChatWindow.tsx', 'utf8');

const regex = /const handleSaveImage = async \([\s\S]*?img\.src = dataUrl;\n  \};/m;

const newHandleSave = `const handleSaveImage = async (format: 'png' | 'svg' | 'jpeg', quality?: number) => {
    if (!ref.current || !containerRef.current || !mermaidDoc?.svg) return;
    const svgElement = ref.current.querySelector('svg');
    if (!svgElement) return;

    // Clone the SVG element so we can modify it without affecting the live DOM
    const clonedSvg = svgElement.cloneNode(true) as SVGSVGElement;
    clonedSvg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');

    // Ensure all foreignObjects and their children are proper XML
    const foreignObjects = clonedSvg.querySelectorAll("foreignObject");
    foreignObjects.forEach(fo => {
      // Sometimes Mermaid adds divs directly inside foreignObject
      const divs = fo.querySelectorAll("div");
      divs.forEach(div => {
        if (!div.getAttribute("xmlns")) {
          div.setAttribute("xmlns", "http://www.w3.org/1999/xhtml");
        }
      });
    });

    // Get true width/height
    let baseWidth = clonedSvg.viewBox?.baseVal?.width || svgElement.getBoundingClientRect().width || 800;
    let baseHeight = clonedSvg.viewBox?.baseVal?.height || svgElement.getBoundingClientRect().height || 600;

    // Set absolute width and height on the SVG to prevent clipping issues during rendering
    clonedSvg.setAttribute('width', \`\${baseWidth}px\`);
    clonedSvg.setAttribute('height', \`\${baseHeight}px\`);

    const svgString = clonedSvg.outerHTML
      // Fix potential unclosed break tags from mermaid HTML labels
      .replace(/<br>/g, '<br/>')
      .replace(/<hr>/g, '<hr/>')
      .replace(/&nbsp;/g, '&#160;');

    if (format === 'svg') {
      const blob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
      downloadUrl(URL.createObjectURL(blob), 'diagram.svg');
      return;
    }

    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // A more reasonable scale factor (e.g. 3x for high-res PNG, similar to a retina display)
    const scaleFactor = 3;
    canvas.width = baseWidth * scaleFactor;
    canvas.height = baseHeight * scaleFactor;

    const img = new Image();
    
    // We must use Blob and URL.createObjectURL or encodeURIComponent. 
    // btoa is safer for foreignObject in Safari, but encodeURIComponent is fine if well-formed.
    // Let's use Blob as it handles larger strings well.
    const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
    const dataUrl = URL.createObjectURL(svgBlob);

    img.onload = () => {
      ctx.setTransform(scaleFactor, 0, 0, scaleFactor, 0, 0);

      // Background color handling
      if (format === 'jpeg') {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, baseWidth, baseHeight);
      } else {
        // Find computed background color of the container, default to transparent for PNG
        const bgColor = window.getComputedStyle(containerRef.current!).backgroundColor;
        // if bgColor is something like rgba(0,0,0,0) we might want a solid fallback for dark mode?
        // Actually, users might prefer transparent backgrounds for PNGs, but let's keep the container's background to match preview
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
      // Fallback: try data URI if blob fails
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
  };`;

content = content.replace(regex, newHandleSave);
fs.writeFileSync('components/AiChatWindow.tsx', content);
console.log("Updated handleSaveImage");
