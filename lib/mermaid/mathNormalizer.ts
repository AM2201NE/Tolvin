export function tokenizeScientificLabel(text: string): string {
    if (!text || typeof text !== 'string') return '';
    
    // We want to avoid modifying already protected math or non-math prose.
    // Let's implement a rudimentary math-aware tokenizer/replacer.
    let result = text;
    
    // If it's already a full math string like `$$...$$`, we leave it.
    // However, if there are mixed tokens, we only replace non-protected ones.
    
    // For simplicity in this regex-based tokenization: 
    // We'll temporarily mask existing $$...$$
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
