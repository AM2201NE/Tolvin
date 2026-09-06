const fs = require('fs');
let code = fs.readFileSync('components/AiChatWindow.tsx', 'utf8');

const target = `<title>AI Response Export</title>
          <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.8/dist/katex.min.css" crossorigin="anonymous">
          <style>
            body { font-family: system-ui, -apple-system, sans-serif; line-height: 1.6; color: #333; max-width: 800px; margin: 0 auto; padding: 2rem; }
            img { max-width: 100%; height: auto; border-radius: 8px; margin: 1rem 0; box-shadow: 0 4px 6px rgba(0,0,0,0.1); }
            pre { background: #f4f4f5; padding: 1rem; border-radius: 8px; overflow-x: auto; }
            code { font-family: monospace; }
            blockquote { border-left: 4px solid #e4e4e7; margin: 0; padding-left: 1rem; color: #52525b; }
            h1, h2, h3 { color: #18181b; }
          </style>`;

const replacement = `<title>AI Response Export</title>
          <link rel="stylesheet" href="https://cdn.jsdelivr.net/npm/katex@0.16.8/dist/katex.min.css" crossorigin="anonymous">
          <script src="https://cdn.tailwindcss.com"></script>
          <script>
            tailwind.config = {
              darkMode: 'class',
              theme: {
                extend: {
                  colors: {
                    background: '#ffffff',
                    foreground: '#09090b',
                    card: '#ffffff',
                    'card-foreground': '#09090b',
                    popover: '#ffffff',
                    'popover-foreground': '#09090b',
                    primary: '#18181b',
                    'primary-foreground': '#fafafa',
                    secondary: '#f4f4f5',
                    'secondary-foreground': '#18181b',
                    muted: '#f4f4f5',
                    'muted-foreground': '#71717a',
                    accent: '#f4f4f5',
                    'accent-foreground': '#18181b',
                    destructive: '#ef4444',
                    'destructive-foreground': '#fafafa',
                    border: '#e4e4e7',
                    input: '#e4e4e7',
                    ring: '#18181b',
                  }
                }
              }
            }
          </script>
          <style>
            body { font-family: system-ui, -apple-system, sans-serif; line-height: 1.6; max-width: 1200px; margin: 0 auto; padding: 2rem; }
            img { max-width: 100%; height: auto; border-radius: 8px; margin: 1rem 0; box-shadow: 0 4px 6px rgba(0,0,0,0.1); }
          </style>`;

code = code.replace(target, replacement);
fs.writeFileSync('components/AiChatWindow.tsx', code);
