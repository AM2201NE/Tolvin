const fs = require('fs');
let code = fs.readFileSync('App.tsx', 'utf8');

if (!code.includes("import { smartSync } from './services/autoEmbeddings'")) {
    code = code.replace("import { dataService } from './services/dataService';", "import { dataService } from './services/dataService';\nimport { smartSync } from './services/autoEmbeddings';");
}

if (!code.includes("smartSync().catch")) {
    const target = "const keepAliveInterval = setInterval(() => {";
    const replacement = `
    // Background embedding sync on app load
    setTimeout(() => {
        smartSync().catch(console.error);
    }, 2000); // Small delay to prioritize UI render
    
    const keepAliveInterval = setInterval(() => {`;
    code = code.replace(target, replacement);
}

fs.writeFileSync('App.tsx', code);
