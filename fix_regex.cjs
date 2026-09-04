const fs = require('fs');
let content = fs.readFileSync('lib/mermaid/document.ts', 'utf8');

// The broken line: clean = clean.replace(/(\\["|\\"|\\("|\\|")])([^\\[\\]]+?)\\1/g, (match, sep, label) => {
// We want to match things inside ["..."] or |"..."| or ("...") or just "..."
// We can use a simpler regex for quoted strings.
content = content.replace(
  /\/(\\\\["|\\\\"|\\\\("|\\\\|")])\(\[\^\\\\\\[\\\\\\]\]\+\?\)\\\\1/g,
  '/(\\["|\\|"|\\("|")([^\\]")]+?)\\1/g'
);
// Actually, it's easier to just use string replace for that exact line.
const badLine = 'clean = clean.replace(/(\\["|\\"|\\("|\\|")])([^\\[\\]]+?)\\1/g, (match, sep, label) => {';
const goodLine = 'clean = clean.replace(/(\\[\\"|\\|\\"|\\(\\"|\\")([^\\]\\")]+?)(\\"\]|\\"\\||\\"\\)|\\")/g, (match, open, label, close) => {';
content = content.replace(badLine, goodLine);

// Because we changed capturing groups, we need to update the callback signature too.
const badCallbackBody = 'return sep + tokenizeScientificLabel(label) + sep;';
const goodCallbackBody = 'return open + tokenizeScientificLabel(label) + close;';
content = content.replace(badCallbackBody, goodCallbackBody);

fs.writeFileSync('lib/mermaid/document.ts', content);
