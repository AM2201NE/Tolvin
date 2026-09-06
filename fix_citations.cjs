const fs = require('fs');
let code = fs.readFileSync('components/MarkdownRenderer.tsx', 'utf8');

const target = `return <a className="text-primary underline underline-offset-4 decoration-primary/30 hover:decoration-primary transition-all font-medium" target="_blank" rel="noopener noreferrer" {...props}>{children}</a>;`;

const replacement = `const isCitationText = /^\\s*\\[?\\d+\\]?\\s*$/.test(String(children)) || /^PMID|^DOI|^NCT/i.test(String(children));
                        const notionBlueClass = 'bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800';
                        
                        return (
                            <span className="relative group/citation inline-flex mx-0.5">
                                <a 
                                    href={href}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className={\`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-sm font-medium border transition-all \${notionBlueClass}\`}
                                    onClick={(e) => { e.stopPropagation(); }}
                                    {...props}
                                >
                                    <span className="text-[12px]">🔗</span>
                                    {children}
                                </a>
                            </span>
                        );`;

code = code.replace(target, replacement);
fs.writeFileSync('components/MarkdownRenderer.tsx', code);
