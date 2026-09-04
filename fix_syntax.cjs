const fs = require('fs');
let content = fs.readFileSync('services/geminiService.ts', 'utf8');

content = content.replace(
  'const textToEmbed = snippetText ? `${file.name}Tags: ${tagsText}${snippetText}"..."${file.name}Tags: ${tagsText}`;',
  'const textToEmbed = snippetText ? `${file.name}\\nTags: ${tagsText}\\n${snippetText}` : `${file.name}\\nTags: ${tagsText}`;'
);

fs.writeFileSync('services/geminiService.ts', content);
