const fs = require('fs');
let code = fs.readFileSync('services/geminiService.ts', 'utf8');
code = code.replace(/worker\.onmessage/g, 'worker!.onmessage');
code = code.replace(/w\.onmessage/g, 'w!.onmessage');
code = code.replace(/w\.onerror/g, 'w!.onerror');
code = code.replace(/w\.terminate/g, 'w!.terminate');
code = code.replace(/w\.postMessage/g, 'w!.postMessage');
fs.writeFileSync('services/geminiService.ts', code);
