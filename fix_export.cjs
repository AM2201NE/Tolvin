const fs = require('fs');
let code = fs.readFileSync('components/AiChatWindow.tsx', 'utf8');

const targetFunctionStart = `const handleSaveImage = async (format: 'png' | 'svg' | 'jpeg', quality?: number) => {`;

const newFunction = `const handleSaveImage = async (format: 'png' | 'svg' | 'jpeg', scaleRatio: number = 4, quality?: number) => {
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

    let baseWidth = clonedSvg.viewBox?.baseVal?.width;
    let baseHeight = clonedSvg.viewBox?.baseVal?.height;
    
    // If viewBox is not set, try to get exact bounding box of the contents
    if (!baseWidth || !baseHeight || baseWidth <= 0 || baseHeight <= 0) {
        try {
            const bbox = svgElement.getBBox();
            baseWidth = bbox.width + bbox.x * 2;
            baseHeight = bbox.height + bbox.y * 2;
            clonedSvg.setAttribute('viewBox', \`0 0 \${baseWidth} \${baseHeight}\`);
        } catch(e) {
            baseWidth = svgElement.getBoundingClientRect().width || 800;
            baseHeight = svgElement.getBoundingClientRect().height || 600;
        }
    }
    
    // Export margin (32px logical)
    const margin = 32;
    baseWidth += margin * 2;
    baseHeight += margin * 2;
    
    // Adjust viewBox to include margin
    const currentViewBox = clonedSvg.getAttribute('viewBox');
    if (currentViewBox) {
        const [x, y, w, h] = currentViewBox.split(' ').map(parseFloat);
        clonedSvg.setAttribute('viewBox', \`\${x - margin} \${y - margin} \${w + margin * 2} \${h + margin * 2}\`);
    }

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

    // Determine safe scale factor
    // Max safe dimension for typical browsers is around 16384
    const MAX_DIMENSION = 16000;
    let scaleFactor = scaleRatio;
    
    if (baseWidth * scaleFactor > MAX_DIMENSION) {
        scaleFactor = MAX_DIMENSION / baseWidth;
    }
    if (baseHeight * scaleFactor > MAX_DIMENSION) {
        scaleFactor = Math.min(scaleFactor, MAX_DIMENSION / baseHeight);
    }
    
    canvas.width = baseWidth * scaleFactor;
    canvas.height = baseHeight * scaleFactor;

    const img = new Image();
    const svgBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
    const dataUrl = URL.createObjectURL(svgBlob);

    const performExport = (imageToDraw) => {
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
        ctx.drawImage(imageToDraw, 0, 0, baseWidth, baseHeight);
        
        try {
            downloadUrl(canvas.toDataURL(\`image/\${format}\`, quality || 0.95), \`diagram.\${format}\`);
        } catch (err) {
            console.error("Canvas tainted, falling back to SVG export:", err);
            const fallbackBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
            downloadUrl(URL.createObjectURL(fallbackBlob), 'diagram.svg');
            alert("The diagram contains external resources or foreign objects that prevent image export due to browser security (tainted canvas). It has been exported as an SVG instead.");
        }
    };

    img.onload = () => {
      performExport(img);
      URL.revokeObjectURL(dataUrl);
    };

    img.onerror = (err) => {
      console.error("Error loading SVG into image for export:", err);
      URL.revokeObjectURL(dataUrl);
      const fallbackUrl = \`data:image/svg+xml;charset=utf-8,\${encodeURIComponent(svgString)}\`;
      const fallbackImg = new Image();
      fallbackImg.onload = () => {
         performExport(fallbackImg);
      };
      fallbackImg.src = fallbackUrl;
    };

    img.src = dataUrl;
  };`;

// Replace handleSaveImage
const regex = /const handleSaveImage = async \(format: 'png' \| 'svg' \| 'jpeg', quality\?: number\) => \{[\s\S]*?img\.src = dataUrl;\n  \};/;
code = code.replace(regex, newFunction);

// Add JPEG export button and fix export dropdown/buttons to include JPEG
const jpegBtn = `
                <button onClick={() => handleSaveImage('jpeg', 4)} className="px-3 py-1.5 text-sm font-medium rounded-md bg-secondary hover:bg-secondary/80 transition-colors flex items-center gap-1.5">
                  <DownloadIcon className="w-4 h-4" /> JPEG
                </button>`;

code = code.replace(
  /<button onClick=\{\(\) => handleSaveImage\('png'\)\}/,
  `<button onClick={() => handleSaveImage('png', 8)}`
);

if(!code.includes("JPEG")) {
    code = code.replace(
      /<button onClick=\{\(\) => handleSaveImage\('svg'\)\}.*?<\/button>/s,
      `$&${jpegBtn}`
    );
}

fs.writeFileSync('components/AiChatWindow.tsx', code);
console.log("Export fixed");
