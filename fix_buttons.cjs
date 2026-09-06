const fs = require('fs');
let code = fs.readFileSync('components/AiChatWindow.tsx', 'utf8');

// I need to be careful with the regex to match the broken part.
// The broken part looks like:
// <DownloadIcon className="w-4 h-4" /> PNG
//                <button onClick={() => handleSaveImage('jpeg)} className="px-3 py-1.5 text-sm font-medium rounded-md bg-secondary hover:bg-secondary/80 transition-colors flex items-center gap-1.5">
//                  <DownloadIcon className="w-4 h-4" /> JPEG
//                </button>
//                </button>
//                <button onClick={() => handleSaveImage('svg')} className="px-3 py-1.5 text-sm font-medium rounded-md bg-secondary hover:bg-secondary/80 transition-colors flex items-center gap-1.5">
//                  <DownloadIcon className="w-4 h-4" /> SVG
//                </button>

code = code.replace(
    /<DownloadIcon className="w-4 h-4" \/> PNG\s*<button onClick=\{\(\) => handleSaveImage\('jpeg\)\} className="[^"]*">\s*<DownloadIcon className="w-4 h-4" \/> JPEG\s*<\/button>\s*<\/button>\s*<button onClick=\{\(\) => handleSaveImage\('svg'\)\} className="[^"]*">\s*<DownloadIcon className="w-4 h-4" \/> SVG\s*<\/button>/g,
    `<DownloadIcon className="w-4 h-4" /> PNG
                </button>
                <button onClick={() => handleSaveImage('jpeg')} className="px-3 py-1.5 text-sm font-medium rounded-md bg-secondary hover:bg-secondary/80 transition-colors flex items-center gap-1.5">
                  <DownloadIcon className="w-4 h-4" /> JPEG
                </button>
                <button onClick={() => handleSaveImage('svg')} className="px-3 py-1.5 text-sm font-medium rounded-md bg-secondary hover:bg-secondary/80 transition-colors flex items-center gap-1.5">
                  <DownloadIcon className="w-4 h-4" /> SVG
                </button>`
);
fs.writeFileSync('components/AiChatWindow.tsx', code);
