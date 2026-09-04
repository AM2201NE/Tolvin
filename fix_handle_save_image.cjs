const fs = require('fs');
let content = fs.readFileSync('components/AiChatWindow.tsx', 'utf8');

const oldHandleSaveImageStart = "const handleSaveImage = async (format: 'png' | 'svg' | 'jpeg', quality?: number) => {";
const handlePinchDistStart = "const getPinchDist = (e: React.TouchEvent | TouchEvent) => {";

const startIndex = content.indexOf(oldHandleSaveImageStart);
const endIndex = content.indexOf(handlePinchDistStart);

if (startIndex !== -1 && endIndex !== -1) {
  const newHandleSaveImage = `const handleSaveImage = async (format: 'png' | 'svg' | 'jpeg', quality?: number) => {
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
  };

  `;
  
  content = content.substring(0, startIndex) + newHandleSaveImage + content.substring(endIndex);
  fs.writeFileSync('components/AiChatWindow.tsx', content);
  console.log('Fixed handleSaveImage successfully');
}
