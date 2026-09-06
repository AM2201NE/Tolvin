const fs = require('fs');
let code = fs.readFileSync('tsconfig.json', 'utf8');
code = code.replace('"types": [\n      "node"\n    ]', '"types": [\n      "node",\n      "vite/client"\n    ]');
fs.writeFileSync('tsconfig.json', code);
