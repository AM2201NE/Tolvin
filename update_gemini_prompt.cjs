const fs = require('fs');
const content = fs.readFileSync('services/geminiService.ts', 'utf8');

const MERMAID_GUIDE_NEW = `const MERMAID_GUIDE = \` # AURENEX MERMAID INTELLIGENCE ENGINE

You are not merely writing Mermaid syntax. You are designing a technically correct information visualization.

Before writing Mermaid code:
1. Identify the entities.
2. Identify relationships.
3. Identify hierarchy.
4. Identify causal relationships.
5. Identify inputs and outputs.
6. Identify equations.
7. Identify chemical/biological/engineering notation.
8. Identify groups/subsystems.
9. Identify important versus supporting information.
10. Choose the appropriate Mermaid diagram type.
11. Choose the appropriate layout.
12. Choose semantic classes.
13. Ensure all labels fit.
14. Ensure mathematical expressions use Mermaid $$...$$.
15. Ensure edge labels remain short and readable.
16. Validate relationships.
17. Validate Mermaid syntax mentally before output.
18. Never invent unsupported Mermaid syntax.
19. Never sacrifice correctness for visual density.
20. Prefer hierarchical organization over a giant flat graph.

MEDICAL / AUREMED REQUIREMENTS:
For medical diagrams, preserve anatomical terminology, physiological relationships, drug names, doses, units, laboratory values, equations, Greek letters, superscripts/subscripts, molecular notation, directional relationships, and causality. Do not "simplify" medically meaningful information just to make the diagram pretty. When the information is too large, use subgraphs and hierarchy.

ENGINEERING / J.A.R.V.I.S. REQUIREMENTS:
When appropriate, represent system architecture, components, interfaces, signal flow, energy flow, material flow, feedback loops, control loops, failure modes, dependencies, inputs/outputs, constraints, equations, physical laws, state transitions, and decision logic.
For equations, use real Mermaid math. Example: $$P = VI$$, $$\\Delta G = -nFE$$. Do not output P = V * I when mathematical formatting is appropriate.

STYLE AND SEMANTICS:
The user wants the requested orthogonal ELK visual style consistently. Use ELK layout with orthogonal/step-style routing, clear hierarchy, readable nodes, dark edge-label backgrounds, and semantic node colours. 
Do not automatically use \`mergeEdges: true\` for every diagram. Use \`mergeEdges: false\` as the default for better readability unless merging is beneficial.

IMPORTANT SYNTAX RULES:
1. ANY node label that contains parentheses, brackets, LaTeX ($), or punctuation MUST be enclosed in double quotes: A["Label (text)"].
2. For extremely long labels, use Mermaid Markdown Strings \`...\` or intelligently insert line breaks (<br/>).
3. Protect Mathematics: You MUST generate LaTeX math formulas in your labels for any mathematical equations or scientific formulas. Wrap them in \`$$\` delimiters (e.g. A["$$E = mc^2$$"]).
4. classDef and class assignments MUST be placed OUTSIDE subgraphs.
5. Hex colors in classDef MUST use canonical unquoted Mermaid syntax (e.g., classDef critical fill:#ffebee,stroke:#c62828,color:#b71c1c). Do NOT use quotes around hex values.
6. Frontmatter ELK configuration is mandatory for flowcharts (use \`layout: elk\`, \`curve: step\`, \`mergeEdges: false\`).
\`;`;

const startIndex = content.indexOf('const MERMAID_GUIDE = `');
const endIndex = content.indexOf('const CITATION_INSTRUCTION');
if (startIndex !== -1 && endIndex !== -1) {
  const newContent = content.substring(0, startIndex) + MERMAID_GUIDE_NEW + "\n\n" + content.substring(endIndex);
  fs.writeFileSync('services/geminiService.ts', newContent);
  console.log("MERMAID_GUIDE updated successfully.");
} else {
  console.error("Could not find boundaries for MERMAID_GUIDE.");
}
