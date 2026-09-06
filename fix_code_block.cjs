const fs = require('fs');
let code = fs.readFileSync('components/MarkdownRenderer.tsx', 'utf8');

const target = `return match ? (
                            <CodeBlock code={content} language={match[1]} />
                        ) : (
                            <code className="bg-muted px-1.5 py-0.5 rounded text-sm font-mono text-foreground" {...rest}>
                                {children}
                            </code>
                        );`;

const replacement = `return match ? (
                            <CodeBlock code={content} language={match[1]} />
                        ) : content.includes('\\n') ? (
                            <CodeBlock code={content} language="text" />
                        ) : (
                            <code className="bg-muted px-1.5 py-0.5 rounded text-sm font-mono text-foreground whitespace-pre-wrap" {...rest}>
                                {children}
                            </code>
                        );`;

code = code.replace(target, replacement);
fs.writeFileSync('components/MarkdownRenderer.tsx', code);
