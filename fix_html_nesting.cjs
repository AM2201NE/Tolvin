const fs = require('fs');
let content = fs.readFileSync('components/MarkdownRenderer.tsx', 'utf8');

// Replace citation tooltip 1
content = content.replace(
    /<div className="absolute bottom-full left-1\/2 -translate-x-1\/2 mb-2 w-64 p-3 bg-popover text-popover-foreground text-xs rounded-lg shadow-xl border border-border opacity-0 invisible group-hover\/citation:opacity-100 group-hover\/citation:visible transition-all z-50 pointer-events-none">\s*<div className="font-semibold mb-1 truncate">\{type === 'web' \? citation.web\?\.title : citation.pageTitle \|\| 'Unknown Source'\}<\/div>\s*<div className="line-clamp-4 text-muted-foreground">\{type === 'web' \? citation.web\?\.uri : citation.snippet \|\| 'No preview available'\}<\/div>\s*<div className="absolute -bottom-1 left-1\/2 -translate-x-1\/2 w-2 h-2 bg-popover border-b border-r border-border rotate-45"><\/div>\s*<\/div>/g,
    `<span className="block absolute bottom-full left-1/2 -translate-x-1/2 mb-2 w-64 p-3 bg-popover text-popover-foreground text-xs rounded-lg shadow-xl border border-border opacity-0 invisible group-hover/citation:opacity-100 group-hover/citation:visible transition-all z-50 pointer-events-none">
                                            <span className="block font-semibold mb-1 truncate">{type === 'web' ? citation.web?.title : citation.pageTitle || 'Unknown Source'}</span>
                                            <span className="block line-clamp-4 text-muted-foreground">{type === 'web' ? citation.web?.uri : citation.snippet || 'No preview available'}</span>
                                            <span className="block absolute -bottom-1 left-1/2 -translate-x-1/2 w-2 h-2 bg-popover border-b border-r border-border rotate-45"></span>
                                        </span>`
);

// Replace citation tooltip 2 & 3
content = content.replace(
    /<div className="absolute bottom-full left-1\/2 -translate-x-1\/2 mb-2 w-80 p-3 bg-popover text-popover-foreground text-xs rounded-lg shadow-xl border border-border opacity-0 invisible group-hover\/citation:opacity-100 group-hover\/citation:visible transition-all z-50 pointer-events-none">\s*<div className="font-semibold mb-1 truncate">\{matchingCitation.web\?\.title \|\| children\}<\/div>\s*<div className="line-clamp-4 text-muted-foreground">\{matchingCitation.web\?\.uri\}<\/div>\s*<div className="absolute -bottom-1 left-1\/2 -translate-x-1\/2 w-2 h-2 bg-popover border-b border-r border-border rotate-45"><\/div>\s*<\/div>/g,
    `<span className="block absolute bottom-full left-1/2 -translate-x-1/2 mb-2 w-80 p-3 bg-popover text-popover-foreground text-xs rounded-lg shadow-xl border border-border opacity-0 invisible group-hover/citation:opacity-100 group-hover/citation:visible transition-all z-50 pointer-events-none">
                                                <span className="block font-semibold mb-1 truncate">{matchingCitation.web?.title || children}</span>
                                                <span className="block line-clamp-4 text-muted-foreground">{matchingCitation.web?.uri}</span>
                                                <span className="block absolute -bottom-1 left-1/2 -translate-x-1/2 w-2 h-2 bg-popover border-b border-r border-border rotate-45"></span>
                                            </span>`
);

fs.writeFileSync('components/MarkdownRenderer.tsx', content);
