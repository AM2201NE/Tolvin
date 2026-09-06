const fs = require('fs');
let code = fs.readFileSync('components/AiChatWindow.tsx', 'utf8');

const mmdBtn = `
                <button onClick={() => downloadUrl(URL.createObjectURL(new Blob([document?.canonicalCode || ''], {type: 'text/plain'})), 'diagram.mmd')} className="px-3 py-1.5 text-sm font-medium rounded-md bg-secondary hover:bg-secondary/80 transition-colors flex items-center gap-1.5">
                  <DownloadIcon className="w-4 h-4" /> MMD
                </button>`;

if(!code.includes("diagram.mmd")) {
    code = code.replace(
      /<button onClick=\{\(\) => handleSaveImage\('jpeg', 4\)\}.*?<\/button>/s,
      `$&${mmdBtn}`
    );
    fs.writeFileSync('components/AiChatWindow.tsx', code);
    console.log("Added MMD download");
}
