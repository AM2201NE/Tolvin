import mermaid from "mermaid";
import elkLayoutModule from "@mermaid-js/layout-elk";

let initialized = false;

const AUREMED_MERMAID_CONFIG = {
    startOnLoad: false,
    securityLevel: "strict" as const,
    theme: "base" as const,
    themeVariables: {
        fontFamily: "Inter, ui-sans-serif, system-ui, sans-serif",
        fontSize: "16px",
        background: "#ffffff",
        textColor: "#333333",
        primaryTextColor: "#333333",
        lineColor: "#94a3b8",
        edgeLabelBackground: "#3f4248",
    },
    htmlLabels: false,
    flowchart: {
        defaultRenderer: "elk" as const,
        curve: "step" as const,
        useMaxWidth: true,
        wrappingWidth: 280,
        nodeSpacing: 70,
        rankSpacing: 90,
        padding: 20
    },
    forceLegacyMathML: true,
    suppressErrorRendering: true,
};

export function getMermaid() {
    if (!initialized) {
        if (mermaid.registerLayoutLoaders) {
            try {
                const loaders = (elkLayoutModule as any).default ?? elkLayoutModule;
                mermaid.registerLayoutLoaders(Array.isArray(loaders) ? loaders : [loaders]);
            } catch (e) {
                console.warn("[Mermaid Runtime] Could not register ELK layout loader:", e);
            }
        }
        mermaid.initialize(AUREMED_MERMAID_CONFIG);
        initialized = true;
    }
    return mermaid;
}

export function getMermaidRenderConfig(complexity: string, diagramType: string) {
    // Adaptive configuration based on complexity
    let wrappingWidth = 280;
    let nodeSpacing = 70;
    let rankSpacing = 90;

    switch (complexity) {
        case 'small':
            wrappingWidth = 240;
            nodeSpacing = 60;
            rankSpacing = 70;
            break;
        case 'medium':
            wrappingWidth = 280;
            nodeSpacing = 75;
            rankSpacing = 90;
            break;
        case 'large':
            wrappingWidth = 320;
            nodeSpacing = 90;
            rankSpacing = 110;
            break;
        case 'extremelyLarge':
        case 'huge':
            wrappingWidth = 360;
            nodeSpacing = 110;
            rankSpacing = 130;
            break;
    }

    return {
        ...AUREMED_MERMAID_CONFIG,
        flowchart: {
            ...AUREMED_MERMAID_CONFIG.flowchart,
            wrappingWidth,
            nodeSpacing,
            rankSpacing
        }
    };
}
