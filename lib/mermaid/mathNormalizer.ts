export function tokenizeScientificLabel(text: string): string {
    if (!text || typeof text !== 'string') return '';
    
    let result = text;
    
    // First, normalize inline LaTeX like $...$ or \(...\) to $$...$$
    // Be careful with newlines and escaped dollars
    result = result.replace(/(?<!\$)\$([^\$]+)\$(?!\$)/g, '$$$$$1$$$$');
    result = result.replace(/\\\((.*?)\\\)/g, '$$$$$1$$$$');
    
    // Normalize block LaTeX \[...\]
    result = result.replace(/\\\[(.*?)\\\]/g, '$$$$$1$$$$');

    const masked: string[] = [];
    result = result.replace(/\$\$.*?\$\$/g, match => {
        masked.push(match);
        return `__MATH_TOKEN_${masked.length - 1}__`;
    });

    // Replace specific chemical and scientific formulas
    const replacements: [RegExp, string][] = [
        [/\bH\+/g, '$$H^+$$'],
        [/\be-/g, '$$e^-$$'],
        [/\bCa2\+/g, '$$Ca^{2+}$$'],
        [/\bFe3\+/g, '$$Fe^{3+}$$'],
        [/\bSO4\^?2-/g, '$$SO_4^{2-}$$'],
        [/\bH2O\b/g, '$$H_2O$$'],
        [/\bCO2\b/g, '$$CO_2$$'],
        [/\bO2\b/g, '$$O_2$$'],
        [/\bNa\+/g, '$$Na^+$$'],
        [/\bCl-/g, '$$Cl^-$$'],
    ];

    for (const [regex, replacement] of replacements) {
        result = result.replace(regex, replacement);
    }

    // Unmask
    result = result.replace(/__MATH_TOKEN_(\d+)__/g, (_, i) => masked[parseInt(i, 10)]);

    return result;
}

export function normalizeScientificMath(text: string): string {
    return tokenizeScientificLabel(text);
}
