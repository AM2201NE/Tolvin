const fs = require('fs');
let content = fs.readFileSync('components/AiChatWindow.tsx', 'utf8');

const toDataUrlLine = 'downloadUrl(canvas.toDataURL(`image/${format}`, quality || 0.95), `diagram.${format}`);';

const safeToDataUrl = `try {
        downloadUrl(canvas.toDataURL(\`image/\${format}\`, quality || 0.95), \`diagram.\${format}\`);
      } catch (err) {
        console.error("Canvas tainted, falling back to SVG export:", err);
        const fallbackBlob = new Blob([svgString], { type: 'image/svg+xml;charset=utf-8' });
        downloadUrl(URL.createObjectURL(fallbackBlob), 'diagram.svg');
        alert("The diagram contains external resources or foreign objects that prevent image export due to browser security (tainted canvas). It has been exported as an SVG instead.");
      }`;

// It appears twice, in img.onload and fallbackImg.onload
content = content.replace(toDataUrlLine, safeToDataUrl);
content = content.replace(toDataUrlLine, safeToDataUrl);

fs.writeFileSync('components/AiChatWindow.tsx', content);
