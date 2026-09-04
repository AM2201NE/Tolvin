const fs = require('fs');
let content = fs.readFileSync('lib/mermaid/document.ts', 'utf8');

const regex = /private enforceEdgeLabelContrast[\s\S]*?return '<div style="display: inline-block;">' \+ styleInjection \+ svg \+ '<\/div>';\s*\}/;
const newFunction = `private enforceEdgeLabelContrast(svg: string): string {
        const styleInjection = '<style>.edgeLabel rect { fill: #3f4248 !important; } .edgeLabel text, .edgeLabel tspan { fill: #ffffff !important; } .edgeLabel span, .edgeLabel div { color: #ffffff !important; background: #3f4248 !important; }</style>';
        
        if (svg.includes('<svg')) {
            return svg.replace('<svg', styleInjection + '<svg');
        }
        return '<div style="display: inline-block;">' + styleInjection + svg + '</div>';
    }`;

content = content.replace(regex, newFunction);
fs.writeFileSync('lib/mermaid/document.ts', content);
