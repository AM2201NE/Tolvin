const fs = require('fs');
let content = fs.readFileSync('components/AiChatWindow.tsx', 'utf8');

content = content.replace(
    /const svgString = svgElement\.outerHTML;/,
    `// Inject xmlns to foreignObject divs for canvas rendering
    const foreignObjects = svgElement.querySelectorAll('foreignObject > div');
    foreignObjects.forEach(div => {
      if (!div.getAttribute('xmlns')) {
        div.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
      }
    });
    const svgString = svgElement.outerHTML;`
);

fs.writeFileSync('components/AiChatWindow.tsx', content);
