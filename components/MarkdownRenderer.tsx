import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { CopyIcon, CheckCircleIcon, ExternalLinkIcon, ImageIcon, Loader2Icon } from './icons';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import rehypeKatex from 'rehype-katex';
import katex from 'katex';
import rehypeRaw from 'rehype-raw';
// Import KaTeX CSS from npm to ensure version matches rehype-katex's bundled katex
import 'katex/dist/katex.min.css';

import { createMermaidDocument, MermaidDocument } from '../lib/mermaid/document';

// Multiple CORS proxy fallbacks — tried in order until one works
// images.weserv.nl is a dedicated image proxy that's very reliable for medical images
const CORS_PROXY_URLS = [
    (url: string) => `https://images.weserv.nl/?url=${encodeURIComponent(url.replace(/^https?:\/\//, ''))}&output=webp&we`,
    (url: string) => `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`,
    (url: string) => `https://corsproxy.io/?url=${encodeURIComponent(url)}`,
    (url: string) => `https://api.codetabs.com/v1/proxy/?quest=${encodeURIComponent(url)}`,
    // Additional fallback proxies
    (url: string) => `https://cors-anywhere.herokuapp.com/${url}`,
    (url: string) => `https://proxy.duckduckgo.com/iu/?u=${encodeURIComponent(url)}`,
];

// Known image hosts that often block direct hotlinking — skip direct and go straight to proxy
const PROXY_FIRST_HOSTS = [
    'wikimedia.org',
    'upload.wikimedia.org',
    'wikipedia.org',
    'pubmed.ncbi.nlm.nih.gov',
    'ncbi.nlm.nih.gov',
    'mayoclinic.org',
    'clevelandclinic.org',
    'msdmanuals.com',
    'medscape.com',
    'uptodate.com',
    'radiopaedia.org',
    'teachmeanatomy.info',
    'kenhub.com',
    'anatomytool.org',
    'imaios.com',
    'webmd.com',
    'healthline.com',
    'medlineplus.gov',
    'openstax.org',
    'teachmeanatomy.info',
    'anatomy.net',
    'getbodysmart.com',
    'innerbody.com',
    'ivyroses.com',
    'ebmconsult.com',
    'fr.wikipedia.org',
    'en.wikipedia.org',
    'commons.wikimedia.org',
];

function shouldSkipDirectUrl(url: string): boolean {
    // Hosts that block direct hotlinking (wikimedia, medical sites) must skip
    // the direct attempt entirely — a direct load either fails (hotlink block)
    // or wastes time before the proxy chain kicks in.
    if (!url || url.startsWith('data:')) return false;
    try {
        const hostname = new URL(url).hostname.toLowerCase();
        return PROXY_FIRST_HOSTS.some(host => hostname === host || hostname.endsWith('.' + host));
    } catch {
        return false;
    }
}

// Tailwind-based highlight color mapping for copy-paste compatibility
// Each color has a semantic meaning:
//   yellow  = key point / important term
//   green   = correct / confirmed / positive result
//   blue    = reference / definition / context
//   red     = warning / error / negative result
//   pink    = emphasis / critical attention
//   orange  = caution / borderline
//   gray    = neutral / background info
const getHighlightClassName = (color?: string) => {
    if (!color) return '';
    const normalized = color.toLowerCase();
    if (normalized.includes('yellow') || normalized.includes('ffdc4d') || normalized.includes('255,212,0') || normalized.includes('253,245,178')) return 'bg-yellow-200/70 dark:bg-yellow-900/40';
    if (normalized.includes('green') || normalized.includes('55,197,63') || normalized.includes('22c55e') || normalized.includes('221,253,204')) return 'bg-green-200/70 dark:bg-green-900/40';
    if (normalized.includes('red') || normalized.includes('255,85,85') || normalized.includes('ef4444') || normalized.includes('255,226,221')) return 'bg-red-200/70 dark:bg-red-900/40';
    if (normalized.includes('blue') || normalized.includes('35,131,226') || normalized.includes('3b82f6') || normalized.includes('208,235,255')) return 'bg-blue-200/70 dark:bg-blue-900/40';
    if (normalized.includes('pink') || normalized.includes('233,30,99') || normalized.includes('255,219,238')) return 'bg-pink-200/70 dark:bg-pink-900/40';
    if (normalized.includes('orange') || normalized.includes('251,191,36')) return 'bg-orange-200/70 dark:bg-orange-900/40';
    if (normalized.includes('gray') || normalized.includes('grey') || normalized.includes('156,163,175') || normalized.includes('94a3b8')) return 'bg-slate-200/70 dark:bg-slate-800/60';
    return 'bg-yellow-200/70 dark:bg-yellow-900/40';
};

// Portal-based citation tooltip
// Renders into document.body so it is NEVER clipped by overflow-hidden
// ancestors and always sits on the topmost layer (z-index 9999).
// - Dynamic size: fills small screens, capped at max dimensions on large ones
// - Super-large text scrolls inside a modern slim scrollbar
// ---------------------------------------------------------------------------
const CITATION_TOOLTIP_MAX_W = 560; // px — max width on any screen
const CITATION_TOOLTIP_MAX_H = 420; // px — max content height on any screen

const CitationTooltip: React.FC<{
    open: boolean;
    anchorEl: HTMLElement | null;
    title: string;
    badge: string;
    content: string;
    onMouseEnter?: () => void;
    onMouseLeave?: () => void;
}> = ({ open, anchorEl, title, badge, content, onMouseEnter, onMouseLeave }) => {
    const [pos, setPos] = useState<{ left: number; top: number; placement: 'top' | 'bottom'; arrowLeft: number } | null>(null);

    useEffect(() => {
        if (!open || !anchorEl) { setPos(null); return; }
        const update = () => {
            const rect = anchorEl.getBoundingClientRect();
            const margin = 12;
            const vw = window.innerWidth;
            const vh = window.innerHeight;
            const width = Math.min(CITATION_TOOLTIP_MAX_W, vw - margin * 2);
            const maxHeight = Math.min(CITATION_TOOLTIP_MAX_H, vh - margin * 2);
            // Horizontal clamp: keep the tooltip fully inside the viewport
            let left = rect.left + rect.width / 2 - width / 2;
            left = Math.max(margin, Math.min(left, vw - width - margin));
            // Vertical: prefer the side with more space so it is never cut off
            const spaceAbove = rect.top - margin;
            const spaceBelow = vh - rect.bottom - margin;
            const placement: 'top' | 'bottom' = spaceAbove >= spaceBelow ? 'top' : 'bottom';
            const top = placement === 'top' ? rect.top - 10 : rect.bottom + 10;
            const arrowLeft = Math.max(18, Math.min(rect.left + rect.width / 2 - left, width - 18));
            setPos({ left, top, placement, arrowLeft });
        };
        update();
        window.addEventListener('resize', update);
        window.addEventListener('scroll', update, true);
        return () => {
            window.removeEventListener('resize', update);
            window.removeEventListener('scroll', update, true);
        };
    }, [open, anchorEl]);

    if (!open || !pos) return null;

    return createPortal(
        <div
            role="tooltip"
            className="citation-tooltip fixed z-[9999] overflow-hidden rounded-xl border border-border/80 bg-popover text-popover-foreground shadow-2xl"
            style={{
                left: pos.left,
                top: pos.top,
                width: `min(${CITATION_TOOLTIP_MAX_W}px, calc(100vw - 24px))`,
                maxHeight: `min(${CITATION_TOOLTIP_MAX_H}px, calc(100vh - 24px))`,
                transform: pos.placement === 'top' ? 'translateY(-100%)' : 'none',
            }}
            onMouseEnter={onMouseEnter}
            onMouseLeave={onMouseLeave}
        >
            <div className="px-4 pt-3 pb-2">
                <div className="text-sm font-semibold leading-snug break-words line-clamp-2">{title}</div>
                <div className="mt-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground/80">{badge}</div>
            </div>
            <div className="citation-tooltip-scroll modern-scroll mx-2 mb-3 overflow-y-auto rounded-lg border border-border/40 bg-muted/40 px-3 py-2 text-xs leading-relaxed text-muted-foreground whitespace-pre-wrap break-words"
                style={{ maxHeight: `min(${CITATION_TOOLTIP_MAX_H - 90}px, calc(100vh - 160px))` }}
            >
                {content}
            </div>
            <span
                className="absolute h-2.5 w-2.5 rotate-45 border border-border/80 bg-popover"
                style={pos.placement === 'top'
                    ? { bottom: -6, left: pos.arrowLeft, borderTop: 'none', borderLeft: 'none' }
                    : { top: -6, left: pos.arrowLeft, borderBottom: 'none', borderRight: 'none' }}
            />
        </div>,
        document.body
    );
};

// Hover wrapper that pairs a citation trigger (button/anchor) with its portal
// tooltip. A short close-grace lets the pointer travel into the tooltip so its
// scrollable content can be read and scrolled.
const CitationWithTooltip: React.FC<{
    title: string;
    badge: string;
    content: string;
    enabled?: boolean;
    className?: string;
    children: React.ReactNode;
}> = ({ title, badge, content, enabled = true, className = '', children }) => {
    const [open, setOpen] = useState(false);
    const [anchor, setAnchor] = useState<HTMLSpanElement | null>(null);
    const closeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

    useEffect(() => () => { if (closeTimer.current) clearTimeout(closeTimer.current); }, []);

    const openNow = useCallback(() => {
        if (closeTimer.current) { clearTimeout(closeTimer.current); closeTimer.current = null; }
        setOpen(true);
    }, []);
    const closeSoon = useCallback(() => {
        if (closeTimer.current) clearTimeout(closeTimer.current);
        closeTimer.current = setTimeout(() => setOpen(false), 180);
    }, []);

    const anchorRef = useCallback((node: HTMLSpanElement | null) => setAnchor(node), []);

    return (
        <span
            ref={anchorRef}
            className={`relative inline-block mx-0.5 ${className}`}
            onMouseEnter={enabled ? openNow : undefined}
            onMouseLeave={enabled ? closeSoon : undefined}
        >
            {children}
            {enabled && (
                <CitationTooltip
                    open={open}
                    anchorEl={anchor}
                    title={title}
                    badge={badge}
                    content={content}
                    onMouseEnter={openNow}
                    onMouseLeave={closeSoon}
                />
            )}
        </span>
    );
};

// Smart image component with error handling and CORS proxy fallback
const SmartImage: React.FC<{ src?: string; alt?: string; onOpenImageModal?: (url: string) => void }> = ({ src, alt, onOpenImageModal }) => {
    const [status, setStatus] = useState<'loading' | 'loaded' | 'error'>('loading');
    const [currentSrc, setCurrentSrc] = useState<string | null>(null);
    const [proxyIndex, setProxyIndex] = useState(-1); // -1 = direct, 0+ = proxy index
    const isMountedRef = useRef(true);
    const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    // Refs to track current values inside setTimeout closures (avoids stale closures)
    const statusRef = useRef(status);
    const proxyIndexRef = useRef(proxyIndex);
    statusRef.current = status;
    proxyIndexRef.current = proxyIndex;

    // Initialize currentSrc based on whether we should skip direct URL
    useEffect(() => {
        if (!src) return;
        const skipDirect = shouldSkipDirectUrl(src);
        if (skipDirect && CORS_PROXY_URLS.length > 0) {
            setProxyIndex(0);
            setCurrentSrc(CORS_PROXY_URLS[0](src));
        } else {
            setProxyIndex(-1);
            setCurrentSrc(src);
        }
    }, [src]);

    // Final fallback: fetch the image as a blob through weserv.nl proxy and convert to blob URL
    // weserv.nl is the only proxy that returns proper CORS headers with actual image data
    // Using mode: 'no-cors' produces opaque 0-byte blobs that can't be displayed
    // Must be a function declaration (not const) so it's hoisted and usable in closures above
    function tryFetchAsBlob(imageUrl: string) {
        // First attempt: try loading directly with referrerPolicy: no-referrer
        // This works for most images that don't have strict CORS policies
        const directImg = new Image();
        directImg.referrerPolicy = 'no-referrer';
        let directResolved = false;
        
        const directTimeout = setTimeout(() => {
            if (!directResolved && isMountedRef.current) {
                directResolved = true;
                tryProxyChain();
            }
        }, 2000);
        
        directImg.onload = () => {
            if (!isMountedRef.current || directResolved) return;
            directResolved = true;
            clearTimeout(directTimeout);
            // Direct load worked! Use the original URL
            setCurrentSrc(imageUrl);
            setStatus('loading');
            statusRef.current = 'loading';
        };
        directImg.onerror = () => {
            if (!isMountedRef.current || directResolved) return;
            directResolved = true;
            clearTimeout(directTimeout);
            tryProxyChain();
        };
        directImg.src = imageUrl;
        
        function tryProxyChain() {
            // Build weserv.nl proxy URL (same as CORS_PROXY_URLS[0])
            const proxyUrl = `https://images.weserv.nl/?url=${encodeURIComponent(imageUrl.replace(/^https?:\/\//, ''))}`;
            fetch(proxyUrl, { mode: 'cors' })
            .then(res => {
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                return res.blob();
            })
            .then(blob => {
                if (!isMountedRef.current) return;
                if (blob.size === 0) throw new Error('Empty blob');
                const blobUrl = URL.createObjectURL(blob);
                setCurrentSrc(blobUrl);
                setStatus('loading');
                statusRef.current = 'loading';
            })
            .catch(() => {
                if (!isMountedRef.current) return;
                // Try allorigins as a second blob fallback
                const altProxyUrl = `https://api.allorigins.win/raw?url=${encodeURIComponent(imageUrl)}`;
                fetch(altProxyUrl, { mode: 'cors' })
                    .then(res => {
                        if (!res.ok) throw new Error(`HTTP ${res.status}`);
                        return res.blob();
                    })
                    .then(blob => {
                        if (!isMountedRef.current) return;
                        if (blob.size === 0) throw new Error('Empty blob');
                        const blobUrl = URL.createObjectURL(blob);
                        setCurrentSrc(blobUrl);
                        setStatus('loading');
                        statusRef.current = 'loading';
                    })
                    .catch(() => {
                        if (!isMountedRef.current) return;
                        // Final fallback: try corsproxy.io as blob
                        const corsProxyUrl = `https://corsproxy.io/?url=${encodeURIComponent(imageUrl)}`;
                        fetch(corsProxyUrl, { mode: 'cors' })
                            .then(res => {
                                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                                return res.blob();
                            })
                            .then(blob => {
                                if (!isMountedRef.current) return;
                                if (blob.size === 0) throw new Error('Empty blob');
                                const blobUrl = URL.createObjectURL(blob);
                                setCurrentSrc(blobUrl);
                                setStatus('loading');
                                statusRef.current = 'loading';
                            })
                            .catch(() => {
                                if (isMountedRef.current) setStatus('error');
                            });
                    });
            });
        } // end tryProxyChain
    } // end tryFetchAsBlob

    useEffect(() => {
        isMountedRef.current = true;
        setStatus('loading');
        statusRef.current = 'loading';
        
        // Safety timeout: if image doesn't load in 2.5s, try next proxy or show error
        if (timeoutRef.current) clearTimeout(timeoutRef.current);
        if (src && !src.startsWith('data:')) {
            timeoutRef.current = setTimeout(() => {
                if (!isMountedRef.current) return;
                if (statusRef.current !== 'loading') return;
                // Try next proxy if available
                const curIdx = proxyIndexRef.current;
                if (curIdx + 1 < CORS_PROXY_URLS.length) {
                    const nextIdx = curIdx + 1;
                    setProxyIndex(nextIdx);
                    setCurrentSrc(CORS_PROXY_URLS[nextIdx](src));
                    statusRef.current = 'loading';
                    proxyIndexRef.current = nextIdx;
                } else {
                    // All proxies timed out — try fetch+blob as final fallback
                    tryFetchAsBlob(src);
                }
            }, 2500);
        }
        
        return () => {
            isMountedRef.current = false;
            if (timeoutRef.current) clearTimeout(timeoutRef.current);
        };
    // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [src]);

    const handleError = () => {
        if (!isMountedRef.current) return;
        // If direct URL or current proxy fails, try next proxy
        if (src && !src.startsWith('data:')) {
            const nextIdx = proxyIndexRef.current + 1;
            if (nextIdx < CORS_PROXY_URLS.length) {
                setProxyIndex(nextIdx);
                setCurrentSrc(CORS_PROXY_URLS[nextIdx](src));
                setStatus('loading');
                proxyIndexRef.current = nextIdx;
                statusRef.current = 'loading';
            } else if (proxyIndexRef.current !== -1) {
                // All proxies failed — try fetch+blob as final fallback
                tryFetchAsBlob(src);
            } else {
                // Direct URL failed — try proxies
                if (CORS_PROXY_URLS.length > 0) {
                    setProxyIndex(0);
                    setCurrentSrc(CORS_PROXY_URLS[0](src));
                    setStatus('loading');
                    proxyIndexRef.current = 0;
                    statusRef.current = 'loading';
                } else {
                    tryFetchAsBlob(src);
                }
            }
        } else {
            setStatus('error');
        }
    };

    const handleLoad = () => {
        if (isMountedRef.current) {
            if (timeoutRef.current) clearTimeout(timeoutRef.current);
            setStatus('loaded');
        }
    };

    if (!src) return null;

    // Data URIs load instantly — skip loading state
    const isDataUri = src.startsWith('data:');
    if (isDataUri && status === 'loading') {
        setStatus('loaded');
    }

    if (status === 'error') {
        return (
            <span className="block my-4">
                <div className="max-w-full flex flex-col items-center justify-center bg-muted/30 rounded-xl border border-border/60 p-4 text-center">
                    <div className="w-10 h-10 rounded-full bg-secondary/80 flex items-center justify-center mb-2">
                        <svg className="w-5 h-5 text-muted-foreground" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z" />
                        </svg>
                    </div>
                    {alt && <p className="text-xs font-medium text-foreground/80 max-w-md mb-2 line-clamp-2">{alt}</p>}
                    <button
                        onClick={() => {
                            setStatus('loading');
                            statusRef.current = 'loading';
                            setProxyIndex(-1);
                            proxyIndexRef.current = -1;
                            setCurrentSrc(src!);
                        }}
                        className="text-xs font-semibold px-3 py-1.5 bg-primary/10 hover:bg-primary/20 text-primary rounded-lg transition-colors"
                    >
                        Reload Image
                    </button>
                </div>
            </span>
        );
    }

    return (
        <span className="block my-4">
            {status === 'loading' && (
                <div className="max-w-full h-48 bg-muted animate-pulse rounded-lg border border-border/50" />
            )}
            <img
                src={currentSrc || src}
                alt={alt}
                referrerPolicy="no-referrer"
                loading="eager"
                decoding="async"
                className={`max-w-full h-auto rounded-lg shadow-md border border-border/50 cursor-zoom-in transition-opacity duration-300 ${status === 'loaded' ? 'opacity-100' : 'opacity-0 absolute'}`}
                onClick={() => status === 'loaded' && src && onOpenImageModal?.(src)}
                onLoad={handleLoad}
                onError={handleError}
            />
            {alt && <span className="block text-center text-xs text-muted-foreground mt-2">{alt}</span>}
        </span>
    );
};

// Inline image fetcher component - fetches and displays images inline with loading states
const InlineImageFetcher: React.FC<{ 
    src: string; 
    alt?: string; 
    onOpenImageModal?: (url: string) => void;
    maxWidth?: string;
    maxHeight?: string;
}> = ({ src, alt, onOpenImageModal, maxWidth = '100%', maxHeight = '400px' }) => {
    const [status, setStatus] = useState<'loading' | 'loaded' | 'error'>('loading');
    const [currentSrc, setCurrentSrc] = useState<string | null>(null);
    const [proxyIndex, setProxyIndex] = useState(-1);
    const isMountedRef = useRef(true);
    const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const statusRef = useRef(status);
    const proxyIndexRef = useRef(proxyIndex);
    statusRef.current = status;
    proxyIndexRef.current = proxyIndex;

    // Initialize currentSrc based on whether we should skip direct URL
    useEffect(() => {
        if (!src) return;
        const skipDirect = shouldSkipDirectUrl(src);
        if (skipDirect && CORS_PROXY_URLS.length > 0) {
            setProxyIndex(0);
            setCurrentSrc(CORS_PROXY_URLS[0](src));
        } else {
            setProxyIndex(-1);
            setCurrentSrc(src);
        }
    }, [src]);

    // Final fallback: fetch the image as a blob through weserv.nl proxy and convert to blob URL
    function tryFetchAsBlob(imageUrl: string) {
        const directImg = new Image();
        directImg.referrerPolicy = 'no-referrer';
        let directResolved = false;
        
        const directTimeout = setTimeout(() => {
            if (!directResolved && isMountedRef.current) {
                directResolved = true;
                tryProxyChain();
            }
        }, 2000);
        
        directImg.onload = () => {
            if (!isMountedRef.current || directResolved) return;
            directResolved = true;
            clearTimeout(directTimeout);
            setCurrentSrc(imageUrl);
            setStatus('loading');
            statusRef.current = 'loading';
        };
        directImg.onerror = () => {
            if (!isMountedRef.current || directResolved) return;
            directResolved = true;
            clearTimeout(directTimeout);
            tryProxyChain();
        };
        directImg.src = imageUrl;
        
        function tryProxyChain() {
            const proxyUrl = `https://images.weserv.nl/?url=${encodeURIComponent(imageUrl.replace(/^https?:\/\//, ''))}`;
            fetch(proxyUrl, { mode: 'cors' })
            .then(res => {
                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                return res.blob();
            })
            .then(blob => {
                if (!isMountedRef.current) return;
                if (blob.size === 0) throw new Error('Empty blob');
                const blobUrl = URL.createObjectURL(blob);
                setCurrentSrc(blobUrl);
                setStatus('loading');
                statusRef.current = 'loading';
            })
            .catch(() => {
                if (!isMountedRef.current) return;
                const altProxyUrl = `https://api.allorigins.win/raw?url=${encodeURIComponent(imageUrl)}`;
                fetch(altProxyUrl, { mode: 'cors' })
                    .then(res => {
                        if (!res.ok) throw new Error(`HTTP ${res.status}`);
                        return res.blob();
                    })
                    .then(blob => {
                        if (!isMountedRef.current) return;
                        if (blob.size === 0) throw new Error('Empty blob');
                        const blobUrl = URL.createObjectURL(blob);
                        setCurrentSrc(blobUrl);
                        setStatus('loading');
                        statusRef.current = 'loading';
                    })
                    .catch(() => {
                        if (!isMountedRef.current) return;
                        const corsProxyUrl = `https://corsproxy.io/?url=${encodeURIComponent(imageUrl)}`;
                        fetch(corsProxyUrl, { mode: 'cors' })
                            .then(res => {
                                if (!res.ok) throw new Error(`HTTP ${res.status}`);
                                return res.blob();
                            })
                            .then(blob => {
                                if (!isMountedRef.current) return;
                                if (blob.size === 0) throw new Error('Empty blob');
                                const blobUrl = URL.createObjectURL(blob);
                                setCurrentSrc(blobUrl);
                                setStatus('loading');
                                statusRef.current = 'loading';
                            })
                            .catch(() => {
                                if (isMountedRef.current) setStatus('error');
                            });
                    });
            });
        } // end tryProxyChain
    } // end tryFetchAsBlob

    useEffect(() => {
        isMountedRef.current = true;
        setStatus('loading');
        statusRef.current = 'loading';
        
        if (timeoutRef.current) clearTimeout(timeoutRef.current);
        if (src && !src.startsWith('data:')) {
            timeoutRef.current = setTimeout(() => {
                if (!isMountedRef.current) return;
                if (statusRef.current !== 'loading') return;
                const curIdx = proxyIndexRef.current;
                if (curIdx + 1 < CORS_PROXY_URLS.length) {
                    const nextIdx = curIdx + 1;
                    setProxyIndex(nextIdx);
                    setCurrentSrc(CORS_PROXY_URLS[nextIdx](src));
                    statusRef.current = 'loading';
                    proxyIndexRef.current = nextIdx;
                } else {
                    tryFetchAsBlob(src);
                }
            }, 2500);
        }
        
        return () => {
            isMountedRef.current = false;
            if (timeoutRef.current) clearTimeout(timeoutRef.current);
        };
    }, [src]);

    const handleError = () => {
        if (!isMountedRef.current) return;
        if (src && !src.startsWith('data:')) {
            const nextIdx = proxyIndexRef.current + 1;
            if (nextIdx < CORS_PROXY_URLS.length) {
                setProxyIndex(nextIdx);
                setCurrentSrc(CORS_PROXY_URLS[nextIdx](src));
                setStatus('loading');
                proxyIndexRef.current = nextIdx;
                statusRef.current = 'loading';
            } else if (proxyIndexRef.current !== -1) {
                tryFetchAsBlob(src);
            } else {
                if (CORS_PROXY_URLS.length > 0) {
                    setProxyIndex(0);
                    setCurrentSrc(CORS_PROXY_URLS[0](src));
                    setStatus('loading');
                    proxyIndexRef.current = 0;
                    statusRef.current = 'loading';
                } else {
                    tryFetchAsBlob(src);
                }
            }
        } else {
            setStatus('error');
        }
    };

    const handleLoad = () => {
        if (isMountedRef.current) {
            if (timeoutRef.current) clearTimeout(timeoutRef.current);
            setStatus('loaded');
        }
    };

    if (!src) return null;

    const isDataUri = src.startsWith('data:');
    if (isDataUri && status === 'loading') {
        setStatus('loaded');
    }

    if (status === 'error') {
        return (
            <span className="block my-4">
                <div className="max-w-full flex flex-col items-center justify-center bg-muted/30 rounded-xl border border-border/60 p-4 text-center" style={{ maxWidth, maxHeight }}>
                    <div className="w-10 h-10 rounded-full bg-secondary/80 flex items-center justify-center mb-2">
                        <ImageIcon className="w-5 h-5 text-muted-foreground" />
                    </div>
                    {alt && <p className="text-xs font-medium text-foreground/80 max-w-md mb-2 line-clamp-2">{alt}</p>}
                    <button
                        onClick={() => {
                            setStatus('loading');
                            statusRef.current = 'loading';
                            setProxyIndex(-1);
                            proxyIndexRef.current = -1;
                            setCurrentSrc(src!);
                        }}
                        className="text-xs font-semibold px-3 py-1.5 bg-primary/10 hover:bg-primary/20 text-primary rounded-lg transition-colors"
                    >
                        Reload Image
                    </button>
                </div>
            </span>
        );
    }

    return (
        <span className="block my-4">
            {status === 'loading' && (
                <div className="max-w-full h-48 bg-muted animate-pulse rounded-lg border border-border/50 flex items-center justify-center" style={{ maxWidth, maxHeight }}>
                    <Loader2Icon className="w-8 h-8 text-muted-foreground animate-spin" />
                </div>
            )}
            <img
                src={currentSrc || src}
                alt={alt}
                referrerPolicy="no-referrer"
                loading="eager"
                decoding="async"
                className={`max-w-full h-auto rounded-lg shadow-md border border-border/50 cursor-zoom-in transition-opacity duration-300 ${status === 'loaded' ? 'opacity-100' : 'opacity-0 absolute'}`}
                style={{ maxWidth, maxHeight }}
                onClick={() => status === 'loaded' && src && onOpenImageModal?.(src)}
                onLoad={handleLoad}
                onError={handleError}
            />
            {alt && <span className="block text-center text-xs text-muted-foreground mt-2">{alt}</span>}
        </span>
    );
};

export function getMermaidErrorMessage(e: unknown): string {
    const visited = new Set();

    function safeStringify(obj: any): string {
        const visitedInThisCall = new Set();
        try {
            return JSON.stringify(obj, (key, value) => {
                if (typeof value === 'object' && value !== null) {
                    if (visitedInThisCall.has(value)) return '[Circular Reference]';
                    visitedInThisCall.add(value);
                }
                if (typeof value === 'function') return '[Function]';
                return value;
            }, 2);
        } catch {
            return '[Unserializable Object]';
        }
    }

    function extract(err: any): string | null {
        if (err === null || typeof err !== 'object' || visited.has(err)) return String(err);
        visited.add(err);
        if (err instanceof Error) return err.message;
        if (typeof err.message === 'string' && err.message.trim()) return err.message;
        if (typeof err.str === 'string' && err.str.trim()) return err.str;
        if (err.hash && typeof err.hash === 'object') {
            const { line, text, expected } = err.hash;
            let details = 'Parse error';
            if (line) details += ` on line ${line}`;
            if (text) details += ` near "${String(text).slice(0, 50)}..."`;
            if (Array.isArray(expected)) details += `. Expected one of: ${expected.slice(0, 5).join(', ')}`;
            return details;
        }
        if (err.error) return extract(err.error);
        if (err.err) return extract(err.err);
        const strRepresentation = err.toString();
        if (strRepresentation !== '[object Object]') return strRepresentation;
        return null;
    }

    if (e == null) return 'An unknown error occurred (null/undefined error).';
    const message = extract(e);
    if (message) return message;
    const serialized = safeStringify(e);
    if (serialized && serialized !== '{}') return `An unknown error occurred. Raw error data: ${serialized}`;
    return 'An unknown error occurred. The diagram syntax is likely invalid.';
}

interface MermaidProps {
    chart: string;
    onOpenModal: (doc: any) => void;
    viewOnly?: boolean;
    isProcessing?: boolean;
}

export const Mermaid: React.FC<MermaidProps> = ({ chart, onOpenModal, viewOnly, isProcessing }) => {
    const [document, setDocument] = useState<MermaidDocument | null>(null);
    const [copied, setCopied] = useState(false);
    const [retryCount, setRetryCount] = useState(0);
    const [isRetrying, setIsRetrying] = useState(false);
    const svgContainerRef = useRef<HTMLDivElement>(null);
    
    // Use the new canonical Mermaid pipeline
    useEffect(() => {
        let cancelled = false;
        const timer = setTimeout(async () => {
            if (cancelled) return;
            const processChart = async () => {
            if (retryCount > 0) setIsRetrying(true);
            if (!chart || chart.trim() === '') return;
            
            // Strip trailing HTML artifacts (e.g., <br><br><div...>) that may be appended
            // after the Mermaid code by the AI output processor.
            const rawChartCode = chart.replace(/<br><br>\s*<div[\s\S]*$/, '');
            
            try {
                const doc = await createMermaidDocument(rawChartCode, {
                    maxHealingRounds: isProcessing ? 0 : 3,
                });
                
                if (!cancelled) {
                    setDocument(doc);
                }
            } catch (e) {
                if (!cancelled) {
                    const errorMsg = getMermaidErrorMessage(e);
                    setIsRetrying(false);
                    setDocument({
                        id: 'error',
                        originalCode: rawChartCode,
                        canonicalCode: rawChartCode,
                        diagramType: 'flowchart',
                        svg: null,
                        validation: { valid: false, error: errorMsg },
                        healing: { attempted: false, changed: false, rounds: 0, source: 'none' },
                        math: { detected: false, validated: false },
                        theme: { background: '#1b1e24', textColor: '#ffffff', edgeLabelBackground: '#3f4248' },
                        generatedAt: Date.now()
                    });
                }
            }
        };
            processChart();
        }, isProcessing ? 500 : 0);
        return () => { cancelled = true; clearTimeout(timer); };
    }, [chart, isProcessing, retryCount]);

    // After SVG is rendered, call KaTeX to render any LaTeX inside the diagram nodes
    

    const handleCopyCode = (e: React.MouseEvent) => {
        e.stopPropagation();
        const codeToCopy = `\`\`\`mermaid\n${document?.canonicalCode || chart}\n\`\`\``;
        navigator.clipboard.writeText(codeToCopy).then(() => {
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        });
    };

    const error = document?.validation.error;
    const svg = document?.svg;
    const aiHealing = document?.healing.attempted && document?.healing.source === 'ai';
    
    if (viewOnly) {
        return (
            <div className="mermaid-container w-full h-full flex items-center justify-center overflow-auto p-2">
                {error ? (
                    <div className="absolute bottom-4 left-4 right-4 p-4 bg-destructive/10 text-destructive text-sm rounded-md border border-destructive/20">
                        <p className="font-bold">Rendering Error:</p>
                        <pre className="whitespace-pre-wrap mt-1 text-xs">{error}</pre>
                    </div>
                ) : (
                    <div ref={svgContainerRef} className="mermaid w-full max-w-full overflow-x-auto bg-transparent" data-processed="true" dangerouslySetInnerHTML={{ __html: svg || '' }} />
                )}
            </div>
        );
    }

    return (
      <div 
        className="my-4 border rounded-lg overflow-hidden bg-card/50 shadow-sm transition-all hover:shadow-md border-border cursor-pointer group relative select-none not-prose"
        data-mermaid-code={encodeURIComponent(document?.canonicalCode || chart)}
      >
        <div className="relative min-h-[150px] bg-white dark:bg-black/20 flex justify-center p-6 overflow-x-auto backdrop-blur-sm" onClick={() => !error && document && onOpenModal(document)}>
            {error ? (
                <div className="flex flex-col items-center justify-center gap-3 py-8">
                    {isRetrying || aiHealing || error?.includes("Auto-fixing") || error?.includes("healing") || error?.includes("Drawing") ? (
                        <div className="flex flex-col items-center gap-2 px-6 py-4 rounded-xl bg-primary/5 border border-primary/20 shadow-sm animate-pulse">
                            <div className="flex items-center gap-2 text-primary font-medium text-xs">
                                <svg className="w-4 h-4 animate-spin text-primary" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                                </svg>
                                <span>{error}</span>
                            </div>
                            <p className="text-[11px] text-muted-foreground">AI is refining diagram structure and syntax...</p>
                        </div>
                    ) : (
                        <>
                            <div className="flex items-center gap-2 text-muted-foreground">
                                <span className="text-sm font-medium">Diagram rendering failed</span>
                            </div>
                            <pre className="whitespace-pre-wrap mt-1 text-xs text-destructive max-h-32 overflow-y-auto px-4">{error}</pre>
                            <button
                                onClick={(e) => { e.stopPropagation(); setIsRetrying(true); setRetryCount(c => c + 1); }}
                                className="px-3 py-1.5 text-xs font-medium rounded-md bg-primary/10 text-primary border border-primary/20 hover:bg-primary/20 transition-colors flex items-center gap-1.5"
                            >
                                <span>↻</span>
                                <span>Retry</span>
                            </button>
                        </>
                    )}
                </div>
            ) : (
                <>
            {/* Render SVG via dangerouslySetInnerHTML to keep React happy */}
            <div ref={svgContainerRef} className="mermaid flex w-full max-w-full justify-center overflow-x-auto bg-transparent" dangerouslySetInnerHTML={{ __html: svg || '' }} />
                </>
            )}
            
            <div className="pointer-events-none absolute inset-x-0 bottom-2 flex justify-center">
                <span className="rounded-full bg-background/80 px-2.5 py-1 text-[11px] font-medium text-muted-foreground shadow-sm sm:hidden">
                    Tap to expand
                </span>
            </div>
            
            <div className="absolute top-2 right-2 flex gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                <button
                    onClick={handleCopyCode}
                    className="p-1.5 bg-background/80 backdrop-blur-md border rounded-md shadow-sm text-muted-foreground hover:text-foreground transition-colors"
                    title="Copy Code for Notion"
                >
                    {copied ? <CheckCircleIcon className="w-4 h-4 text-green-500" /> : <CopyIcon className="w-4 h-4" />}
                </button>
            </div>
        </div>
      </div>
    );
}

interface CodeBlockProps {
    code: string;
    language: string;
}

function renderTextWithKatex(text: string) {
    const regex = /\$\$([\s\S]+?)\$\$|\$([^\$\n]+?)\$|\\\((.*?)\\\)|\\\[([\s\S]+?)\\\]/g;
    const parts = [];
    let lastIndex = 0;
    let match;
    while ((match = regex.exec(text)) !== null) {
        if (match.index > lastIndex) {
            parts.push(text.substring(lastIndex, match.index));
        }
        const mathStr = match[1] || match[2] || match[3] || match[4];
        const isDisplay = !!(match[1] || match[4]);
        try {
            const html = katex.renderToString(mathStr, { throwOnError: false, displayMode: isDisplay });
            parts.push(<span key={match.index} dangerouslySetInnerHTML={{ __html: html }} />);
        } catch (e) {
            parts.push(<span key={match.index} className="text-destructive">{match[0]}</span>);
        }
        lastIndex = regex.lastIndex;
    }
    if (lastIndex < text.length) {
        parts.push(text.substring(lastIndex));
    }
    return parts;
}

export const CodeBlock: React.FC<CodeBlockProps> = ({ code, language }) => {
    const [copied, setCopied] = useState(false);
    const containerRef = useRef<HTMLDivElement>(null);

    const handleCopy = () => {
        navigator.clipboard.writeText(code);
        setCopied(true);
        setTimeout(() => setCopied(false), 2000);
    };

    const isText = language === 'text' || !language;
    return (
        <div ref={containerRef} className="relative group my-3 bg-muted rounded-lg border border-border/40 overflow-hidden shadow-sm">
            {!isText && (
                <div className="flex justify-between items-center px-3 py-1.5 border-b border-border/40 bg-muted/60">
                    <span className="text-[10px] tracking-wide text-muted-foreground uppercase">{language}</span>
                    <button onClick={handleCopy} className="text-xs text-muted-foreground hover:text-foreground p-1 rounded hover:bg-background transition-colors" title="Copy Code">
                        {copied ? <CheckCircleIcon className="w-4 h-4 text-green-500" /> : <CopyIcon className="w-4 h-4" />}
                    </button>
                </div>
            )}
            <div className="overflow-auto custom-scrollbar p-2.5" style={{ maxHeight: '70vh' }}>
                <pre
                    className="text-xs sm:text-sm font-mono leading-relaxed whitespace-pre"
                    style={{ width: 'max-content', minWidth: '100%' }}
                >
                    <code>{isText ? renderTextWithKatex(code) : code}</code>
                </pre>
            </div>
            {isText && (
                 <div className="absolute top-2 right-2 opacity-0 group-hover:opacity-100 transition-opacity">
                    <button onClick={handleCopy} className="text-xs text-muted-foreground hover:text-foreground p-1.5 rounded-md bg-background/80 backdrop-blur-sm border shadow-sm transition-colors" title="Copy Text">
                        {copied ? <CheckCircleIcon className="w-4 h-4 text-green-500" /> : <CopyIcon className="w-4 h-4" />}
                    </button>
                 </div>
            )}
        </div>
    );
};

interface MarkdownRendererProps {
    children?: string;
    source?: string;
    onCitationClick?: (index: number, type?: string) => void;
    onInternalLinkClick?: (title: string) => void;
    onOpenMermaidModal?: (chart: string) => void;
    onOpenImageModal?: (url: string) => void;
    ocrChunks?: any[];
    onOcrCitationClick?: (info: any) => void;
    onOcrCitationHover?: (info: any) => void;
    hoveredOcrInfo?: any;
    hoveredCitationIndex?: number | null;
    citations?: any[];
    evidence?: any[];
    personality?: string;
    isProcessing?: boolean;
}

const MarkdownRendererInner: React.FC<MarkdownRendererProps> = ({
    children, 
    source, 
    onCitationClick,
    onInternalLinkClick,
    onOpenMermaidModal,
    onOpenImageModal,
    citations,
    evidence,
    personality,
    isProcessing
}) => {
    const content = source || children || '';
    
    // 1. Clean HTML tags from inside math equations to prevent remarkMath from failing
    let sanitizedContent = content;
    sanitizedContent = sanitizedContent.replace(/\$\$([\s\S]+?)\$\$/g, (match, inner) => {
        return '$$' + inner.replace(/<[^>]*>/g, '') + '$$';
    });
    sanitizedContent = sanitizedContent.replace(/(^|[^\\])\$([^\$\n]+?)\$/g, (match, prefix, inner) => {
        return prefix + '$' + inner.replace(/<[^>]*>/g, '') + '$';
    });
    
    // 1b. Convert LaTeX/Anki MathJax delimiters to markdown math delimiters
    // \( ... \) → $...$ (inline math)
    // \[ ... \] → $$...$$ (block math)
    // The AI sometimes outputs these instead of $...$ and $$...$$
    // IMPORTANT: Only convert if the content doesn't already use $ delimiters
    // to avoid double-processing with KaTeX
    sanitizedContent = sanitizedContent.replace(/\\\[([\s\S]*?)\\\]/g, (match, inner) => {
        if (/\$[^$]/.test(inner)) return match;
        return '\n$$\n' + inner + '\n$$\n';
    });
    sanitizedContent = sanitizedContent.replace(/\\\(([\s\S]*?)\\\)/g, (match, inner) => {
        if (/\$[^$]/.test(inner)) return match;
        return '$' + inner + '$';
    });

    // 1c. Automatically detect and wrap bare \begin{cases/matrix/align/equation...} blocks that lack $ delimiters
    sanitizedContent = sanitizedContent.replace(/(^|[^\$])((?:[^\n\$]*?\\begin\{(?:cases|matrix|bmatrix|pmatrix|align|equation|gather|subarray)\}[\s\S]*?\\end\{(?:cases|matrix|bmatrix|pmatrix|align|equation|gather|subarray)\}))/g, (match, prefix, mathBlock) => {
        return prefix + '\n$$\n' + mathBlock + '\n$$\n';
    });

    // 1d. If text is streaming (isProcessing = true) and contains an unclosed ```mermaid block,
    // auto-close it temporarily with \n``` so ReactMarkdown passes it to <Mermaid /> to render LIVE on the fly!
    if (isProcessing) {
        const openMermaidMatch = sanitizedContent.match(/```mermaid[\s\S]*$/i);
        if (openMermaidMatch && !/```mermaid[\s\S]*?```/i.test(openMermaidMatch[0])) {
            sanitizedContent = sanitizedContent + '\n```';
        }
    }
    
    // 1e. Merge a standalone ```yaml config block (Mermaid v10+ frontmatter values like
    // layout: elk / curve: step / mergeEdges: false) into the immediately following
    // ```mermaid block as frontmatter, so the config renders WITH the diagram as a
    // single code block instead of a separate yaml block above it.
    sanitizedContent = sanitizedContent.replace(/```yaml\s*\n([\s\S]*?)```\s*\n?\s*```mermaid\s*\n/gi, (match, config) => {
        const cfg = String(config).trim();
        // Only merge if the yaml block looks like Mermaid frontmatter config
        // (key: value lines) — never merge arbitrary yaml documents.
        if (!cfg || cfg.includes('```')) return match;
        const looksLikeFrontmatter = cfg.split('\n').every(line => {
            const l = line.trim();
            return l === '' || (/^[A-Za-z_][\w-]*\s*:/.test(l));
        });
        if (!looksLikeFrontmatter) return match;
        return '```mermaid\n---\n' + cfg + '\n---\n';
    });
    
    // Process citations [src_N] -> [citation:N] for internal linking
    // Also handle [N] if it appears to be a citation (simple heuristic)
    // Also convert HTML highlights <span style="...">text</span> to [text](highlight:color)
    // We use a very permissive regex for highlights to catch various formats including those with extra attributes or different quoting
    const processedContent = sanitizedContent
        // Fix malformed image markdown closing delimiters where AI outputs ] or \] or ]) instead of )
        .replace(/!\[([^\]\n]+)\]\((https?:\/\/[^\s\)\n]+)\](?!\))/gi, '![$1]($2)')
        .replace(/!\[([^\]\n]+)\]\((https?:\/\/[^\s\)\n]+)\]\)/gi, '![$1]($2)')
        .replace(/!\[([^\]\n]+)\]\((https?:\/\/[^\s\)\n]+)\\\)/gi, '![$1]($2)')
        // Strip quotes or backslashes around markdown image strings like "![alt](url)" or \"![alt](url)\"
        .replace(/(?:^|\s)["\\]+(!\[[\s\S]*?\]\([^\)]+\))["\\]+(?=$|\s)/g, '$1')
        // Unescape backslash-escaped markdown image syntax like \!\[caption\]\(url\) or !\[caption\]\(url\)
        .replace(/\\?!\\?\[([\s\S]*?)\\?\]\\?\((https?:\/\/[^\\\n\s]+)(?:\\)?\)/gi, (match, caption, url) => {
            const cleanCaption = caption.replace(/\\/g, '');
            const cleanUrl = url.replace(/\\/g, '').trim();
            return `![${cleanCaption}](${cleanUrl})`;
        })
        // Convert non-exclamation markdown links [Caption](https://.../image.ext) where URL points to an image file or S3 image asset into ![Caption](url)
        .replace(/(^|[^!])\[([^\]]+)\]\((https?:\/\/[^\s\)]+?\.(?:png|jpg|jpeg|webp|gif|svg|bmp|tiff|ico)(?:\?[^\s\)]*)?)\)/gi, '$1![$2]($3)')
        .replace(/(^|[^!])\[([^\]]+)\]\((https?:\/\/[^\s\)]+?\/image\.(?:png|jpg|jpeg|webp|gif|svg|bmp|tiff|ico)(?:\?[^\s\)]*)?)\)/gi, '$1![$2]($3)')
        .replace(/\[Image:\s*(.*?)\]/gi, (match, url) => {
            return `![Image](${url})`;
        })
        // Convert standalone image URLs (ending in .png, .jpg, .jpeg, .webp, .gif, .svg) not inside markdown links or image tags to markdown images
        .replace(/(^|[^"'\(\]])(https?:\/\/[^\s\)<>]+\.(?:png|jpg|jpeg|webp|gif|svg)(?:\?[^\s\)<>]*)?)(?![^<]*>|[^\[]*\]|\))/gi, '$1![Image]($2)')
        // Convert multiple PMIDs in one bracket [PMID: XXX, PMID: YYY, PMID: ZZZ] to separate clickable links
        .replace(/\[PMID:\s*([^\]]+)\]/gi, (match, pmidList) => {
            const pmidMatches = pmidList.match(/\d+/g);
            if (!pmidMatches || pmidMatches.length === 0) return match;
            return pmidMatches.map((pmid: string) => `[PMID: ${pmid}](https://pubmed.ncbi.nlm.nih.gov/${pmid}/)`).join(' ');
        })
        // Convert multiple NCTs in one bracket [NCT: NCTXXX, NCT: NCTYYY] to separate clickable links
        .replace(/\[NCT:\s*([^\]]+)\]/gi, (match, nctList) => {
            const nctMatches = nctList.match(/NCT\d+/gi);
            if (!nctMatches || nctMatches.length === 0) return match;
            return nctMatches.map((nct: string) => `[${nct}](https://clinicaltrials.gov/study/${nct})`).join(' ');
        })
        // Convert multiple DOIs in one bracket [DOI: 10.xxx, DOI: 10.yyy] to separate clickable links
        .replace(/\[DOI:\s*([^\]]+)\]/gi, (match, doiList) => {
            const doiMatches = doiList.match(/10\.\d{4,}\/[^\],\s]+/g);
            if (!doiMatches || doiMatches.length === 0) return match;
            return doiMatches.map((doi: string) => `[DOI: ${doi}](https://doi.org/${doi})`).join(' ');
        })
        .replace(/\[((?:src_)?\d+(?:\s*,\s*(?:src_)?\d+)*)\](?!\()/g, (match, inner) => {
            const ids = inner.match(/(?:src_)?\d+/g);
            if (!ids) return match;
            
            return ids.map((id: string) => {
                const isLocal = id.startsWith('src_') || (evidence && evidence.length > 0 && (!citations || citations.length === 0));
                const type = isLocal ? 'local' : 'web';
                
                let num = parseInt(id.replace('src_', ''), 10);
                // src_ IDs from AI are already 1-indexed (src_1 = first evidence), don't increment
                // Only increment bare numbers like [1] if they're 0-indexed
                if (!id.startsWith('src_') && num === 0) {
                    num = 1;
                }
                return `[${num}](citation:${type}:${num})`;
            }).join(' ');
        })
        .replace(/<mark[^>]*class="([^"]+)"[^>]*>([\s\S]*?)<\/mark>/gi, (match, color, text) => {
            let mappedColor = 'yellow';
            if (color.includes('yellow')) mappedColor = 'yellow';
            else if (color.includes('green')) mappedColor = 'green';
            else if (color.includes('red')) mappedColor = 'red';
            else if (color.includes('blue')) mappedColor = 'blue';
            else if (color.includes('pink')) mappedColor = 'pink';
            else if (color.includes('orange')) mappedColor = 'orange';
            else if (color.includes('gray') || color.includes('grey')) mappedColor = 'gray';
            return `[${text}](highlight:${mappedColor})`;
        })
        .replace(/<span[^>]*style="[^"]*background-color:\s*([^;"]+)[^"]*"[^>]*>([\s\S]*?)<\/span>/gi, (match, color, text) => {
            return `[${text}](highlight:${color})`;
        });

    return (
        <div className="prose dark:prose-invert max-w-none prose-p:leading-relaxed prose-headings:mb-2 prose-headings:mt-6 prose-a:text-primary hover:prose-a:underline break-words">
            <ReactMarkdown
                remarkPlugins={[remarkGfm, remarkMath]}
                rehypePlugins={[rehypeRaw, [rehypeKatex, { throwOnError: false, strict: false }]]}
                urlTransform={(value) => value}
                components={{
                    pre: ({node, children, ...props}) => {
                        if (node && node.children && node.children.length === 1 && node.children[0].type === 'element' && node.children[0].tagName === 'code') {
                            return <>{children}</>;
                        }
                        return <pre className="p-4 overflow-x-auto text-sm font-mono leading-relaxed bg-muted rounded-md my-4" {...props}>{children}</pre>;
                    },
                    code(props: any) {
                        const {children, className, node, ...rest} = props;
                        const match = /language-(\w+)/.exec(className || '');
                        const content = String(children).replace(/\n$/, '');
                        
                        const hasDiagramType = /(graph|flowchart|sequenceDiagram|classDiagram|stateDiagram|erDiagram|journey|gantt|pie|quadrantChart|requirementDiagram|gitGraph|C4Context|C4Container|C4Component|C4Dynamic|C4Deployment|mindmap|timeline|zenuml|sankey-beta|xychart-beta|block-beta)\b/.test(content);
                        
                        const isMermaid = (match && match[1] === 'mermaid') || hasDiagramType;
                        
                        if (isMermaid) {
                            return <Mermaid chart={content} onOpenModal={onOpenMermaidModal || (() => {})} isProcessing={isProcessing} />;
                        }
                        
                        return match ? (
                            <CodeBlock code={content} language={match[1]} />
                        ) : content.includes('\n') ? (
                            <CodeBlock code={content} language="text" />
                        ) : (
                            <code className="bg-muted px-1.5 py-0.5 rounded text-sm font-mono text-foreground whitespace-pre-wrap" {...rest}>
                                {children}
                            </code>
                        );
                    },
                    table: ({node, children, ...props}) => (
                        <div className="overflow-x-auto my-6 rounded-lg border border-border bg-card shadow-sm">
                            <table className="w-full text-sm text-left border-collapse" {...props}>{children}</table>
                        </div>
                    ),
                    thead: ({node, children, ...props}) => <thead className="bg-muted/50 border-b border-border text-muted-foreground uppercase text-xs font-semibold" {...props}>{children}</thead>,
                    tbody: ({node, children, ...props}) => <tbody className="divide-y divide-border" {...props}>{children}</tbody>,
                    tr: ({node, children, ...props}) => <tr className="hover:bg-muted/30 transition-colors" {...props}>{children}</tr>,
                    th: ({node, children, ...props}) => <th className="px-4 py-3 font-medium tracking-wider whitespace-nowrap border-b border-border/50" {...props}>{children}</th>,
                    td: ({node, children, ...props}) => <td className="px-4 py-3 align-top leading-normal" {...props}>{children}</td>,
                    blockquote: ({node, children, ...props}) => <blockquote className="border-l-4 border-primary pl-4 py-1 my-4 italic bg-muted/20 rounded-r-lg" {...props}>{children}</blockquote>,
                    
                    // Highlights using span with Tailwind classes for copy-paste compatibility
                    // IMPORTANT: We must pass `style` through to the DOM. KaTeX relies on inline
                    // styles (e.g. `top:-3.063em` on vlist entries) for superscript/subscript
                    // positioning. Stripping `style` breaks all math rendering.
                    // @ts-ignore
                    span: ({node, className, style, children, ...props}) => {
                        const backgroundColor = typeof style?.backgroundColor === 'string' ? style.backgroundColor : undefined;
                        const highlightClass = backgroundColor ? getHighlightClassName(backgroundColor) : '';
                        // Remove backgroundColor from style so it doesn't conflict with the Tailwind class
                        const remainingStyle = backgroundColor ? (() => {
                            const { backgroundColor: _bc, ...rest } = style as React.CSSProperties;
                            return rest;
                        })() : style;
                        return <span className={[className, highlightClass].filter(Boolean).join(' ')} style={remainingStyle} {...props}>{children}</span>;
                    },
                    
                    // Intercept 'mark' tags if used by rehype-raw/markdown and convert to span with Tailwind highlight
                    // @ts-ignore
                    mark: ({node, className, children, ...props}) => {
                        // Notion compatible colors — each color has semantic meaning
                        let colorName = 'yellow'; // Default: key point / important term
                        
                        if (className?.includes('orange')) colorName = 'orange';   // caution / borderline
                        else if (className?.includes('red')) colorName = 'red';     // warning / negative result
                        else if (className?.includes('green')) colorName = 'green'; // correct / confirmed
                        else if (className?.includes('gray') || className?.includes('grey')) colorName = 'gray'; // neutral / background
                        else if (className?.includes('blue')) colorName = 'blue';   // reference / definition
                        else if (className?.includes('pink')) colorName = 'pink';   // emphasis / critical

                        return (
                            <span 
                                className={`px-1 rounded-sm text-foreground ${className || ''} ${getHighlightClassName(colorName)}`} 
                                {...props} 
                            >
                                {children}
                            </span>
                        );
                    },
                    
                    p: ({node, children, ...props}) => <p className="leading-relaxed" {...props}>{children}</p>,
                    
                    a: ({node, children, ...props}) => {
                        const href = props.href || '';
                        if (href.startsWith('citation:')) {
                            const parts = href.split(':');
                            let type = 'web';
                            let index = 1;
                            
                            if (parts.length === 3) {
                                type = parts[1];
                                index = parseInt(parts[2]);
                            } else {
                                // Backward compatibility for 'citation:1'
                                index = parseInt(parts[1]);
                                // Guess type based on available arrays
                                type = evidence && evidence.length > 0 ? 'local' : 'web';
                            }
                            
                            let citation;
                            if (type === 'local') {
                                citation = evidence?.[index - 1];
                            } else if (type === 'web') {
                                const webIndex = index - 1 - (evidence?.length || 0);
                                citation = citations?.[webIndex];
                            }
                            
                            const getCitationColor = (p?: string, cit?: any) => {
                                if (cit) {
                                    if (cit.source_type === 'drive_file') return 'bg-blue-500/20 text-blue-600 dark:text-blue-400 hover:bg-blue-500/30';
                                    if (cit.source_type === 'notion_block') return 'bg-zinc-500/20 text-zinc-600 dark:text-zinc-400 hover:bg-zinc-500/30';
                                    if (cit.source_type === 'aurenex_block') return 'bg-primary/20 text-primary hover:bg-primary/30';
                                }
                                switch(p) {
                                    case 'muse': return 'bg-purple-500/20 text-purple-600 dark:text-purple-400 hover:bg-purple-500/30';
                                    case 'socrates': return 'bg-amber-500/20 text-amber-600 dark:text-amber-400 hover:bg-amber-500/30';
                                    case 'jarvis': return 'bg-cyan-500/20 text-cyan-600 dark:text-cyan-400 hover:bg-cyan-500/30';
                                    case 'exampal': return 'bg-emerald-500/20 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/30';
                                    case 'ocr': return 'bg-slate-500/20 text-slate-600 dark:text-slate-400 hover:bg-slate-500/30';
                                    default: return 'bg-primary/20 text-primary hover:bg-primary/30';
                                }
                            };
                            const colorClass = getCitationColor(personality, citation);
                            
                            // CRITICAL SAFETY GUARD: the model may cite [src_N] with N
                            // beyond the evidence array length (or evidence may be
                            // empty/shorter than the cited indices). An undefined
                            // `citation` previously threw on `.pageTitle`, crashing the
                            // ENTIRE message content render (ErrorBoundary caught it and
                            // showed "Failed to render Message Content"). Optional
                            // chaining + fallbacks render a safe chip instead.
                            const citationTitle = type === 'web'
                                ? (citation?.web?.title || 'Unknown Source')
                                : (citation?.pageTitle || 'Unknown Source');
                            const citationBadge = type === 'web'
                                ? 'Web source · Preview'
                                : `${citation?.source_type === 'drive_file' ? 'Google Drive' : citation?.source_type === 'notion_block' ? 'Notion' : 'Workspace'} · Preview`;
                            const citationContent = type === 'web'
                                ? (citation?.web?.uri || 'No preview available')
                                : (citation?.snippet || 'No preview available');

                            return (
                                <CitationWithTooltip
                                    className="align-super"
                                    title={citationTitle}
                                    badge={citationBadge}
                                    content={citationContent}
                                >
                                    <button
                                        onClick={(e) => { e.preventDefault(); e.stopPropagation(); onCitationClick?.(index, type); }}
                                        className={`inline-flex items-center justify-center min-w-[20px] h-4 px-1.5 rounded-full text-[10px] font-bold transition-colors shadow-sm border border-transparent hover:border-current/20 ${colorClass}`}
                                        aria-label={`Citation ${index}`}
                                    >
                                        <svg className="w-2 h-2 mr-0.5 opacity-70" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={3}>
                                            <path strokeLinecap="round" strokeLinejoin="round" d="M13.828 10.172a4 4 0 00-5.656 0l-4 4a4 4 0 105.656 5.656l1.102-1.101m-.758-4.899a4 4 0 005.656 0l-4-4a4 4 0 00-5.656-5.656l-1.1 1.1" />
                                        </svg>
                                        {index}
                                    </button>
                                </CitationWithTooltip>
                            );
                        }
                        if (href.startsWith('highlight:')) {
                            const color = href.replace('highlight:', '');
                            return (
                                <span 
                                    className={`px-1 rounded-sm text-foreground ${getHighlightClassName(color)}`} 
                                >
                                    {children}
                                </span>
                            );
                        }
                        
                        // Handle external medical citation URLs (PubMed, ClinicalTrials, DOI, web search)
                        // These are inline markdown links like [Title](https://pubmed.ncbi.nlm.nih.gov/)
                        const isPubMedUrl = href.includes('pubmed.ncbi.nlm.nih.gov/');
                        const isClinicalTrialsUrl = href.includes('clinicaltrials.gov/study/');
                        const isDoiUrl = href.includes('doi.org/');
                        const isWebSearchUrl = citations?.some((c: any) => c.web?.uri === href);
                        
                        if (isPubMedUrl || isClinicalTrialsUrl || isDoiUrl || isWebSearchUrl) {
                            // Extract the ID (PMID, NCT, or DOI) from the href for robust matching
                            const pmidMatch = href.match(/pubmed\.ncbi\.nlm\.nih\.gov\/(\d+)/i);
                            const nctMatch = href.match(/clinicaltrials\.gov\/study\/(NCT\d+)/i);
                            const doiMatch = href.match(/doi\.org\/(10\.\d{4,}\/[^\s)]+)/i);
                            const extractedId = pmidMatch?.[1] || nctMatch?.[1] || doiMatch?.[1];
                            
                            // Find matching citation by ID (not exact URL) to handle URL format differences
                            let matchingCitation = null;
                            if (extractedId) {
                                matchingCitation = citations?.find((c: any) => {
                                    const citUrl = c.web?.uri || '';
                                    if (pmidMatch && citUrl.includes(pmidMatch[1])) return true;
                                    if (nctMatch && citUrl.includes(nctMatch[1])) return true;
                                    if (doiMatch && citUrl.includes(doiMatch[1])) return true;
                                    return false;
                                });
                            }
                            // Fallback to exact URL match
                            if (!matchingCitation) {
                                matchingCitation = citations?.find((c: any) => c.web?.uri === href);
                            }
                            
                            // Use the correct URL from groundingChunks if available, otherwise use the AI's href
                            const correctUrl = matchingCitation?.web?.uri || href;
                            
                            // Determine badge style based on source type
                            let badgeClass = 'bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800';
                            let badgeIcon = '📄';
                            let badgeLabel = '';
                            
                            if (isPubMedUrl) {
                                badgeClass = 'bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800';
                                badgeIcon = '📚';
                                badgeLabel = 'PubMed';
                            } else if (isClinicalTrialsUrl) {
                                badgeClass = 'bg-green-50 text-green-700 border-green-200 hover:bg-green-100 dark:bg-green-950/40 dark:text-green-300 dark:border-green-800';
                                badgeIcon = '🏥';
                                badgeLabel = 'ClinicalTrial';
                            } else if (isDoiUrl) {
                                badgeClass = 'bg-purple-50 text-purple-700 border-purple-200 hover:bg-purple-100 dark:bg-purple-950/40 dark:text-purple-300 dark:border-purple-800';
                                badgeIcon = '🔗';
                                badgeLabel = 'DOI';
                            }
                            
                            // Check if the link text is a PMID/NCT/DOI reference (e.g., "PMID: 42152292")
                            const isReferenceStyle = /^PMID:\s*\d+$/i.test(String(children)) || /^NCT\d+$/i.test(String(children)) || /^DOI:\s*10\./i.test(String(children));
                            
                            if (isReferenceStyle) {
                                // Render as a compact citation badge
                                return (
                                    <CitationWithTooltip
                                        title={matchingCitation?.web?.title || String(children)}
                                        badge="Web source · Preview"
                                        content={matchingCitation?.web?.uri || correctUrl}
                                    >
                                        <a
                                            href={correctUrl}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-xs font-medium border transition-all ${badgeClass}`}
                                            onClick={(e) => { e.stopPropagation(); }}
                                        >
                                            <span className="text-[10px]">{badgeIcon}</span>
                                            {children}
                                        </a>
                                    </CitationWithTooltip>
                                );
                            }

                            return (
                                <CitationWithTooltip
                                    title={matchingCitation?.web?.title || String(children)}
                                    badge="Web source · Preview"
                                    content={matchingCitation?.web?.uri || correctUrl}
                                >
                                    <a
                                        href={correctUrl}
                                        target="_blank"
                                        rel="noopener noreferrer"
                                        className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-xs font-medium border transition-all ${badgeClass}`}
                                        onClick={(e) => { e.stopPropagation(); }}
                                    >
                                        {children}
                                    </a>
                                </CitationWithTooltip>
                            );
                        }
                        
                        const isCitationText = /^\s*\[?\d+\]?\s*$/.test(String(children)) || /^PMID|^DOI|^NCT/i.test(String(children));
                        const notionBlueClass = 'bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100 dark:bg-blue-950/40 dark:text-blue-300 dark:border-blue-800';
                        
                        return (
                            <span className="relative group/citation inline-flex mx-0.5">
                                <a 
                                    href={href}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-md text-sm font-medium border transition-all ${notionBlueClass}`}
                                    onClick={(e) => { e.stopPropagation(); }}
                                    {...props}
                                >
                                    <span className="text-[12px]">🔗</span>
                                    {children}
                                </a>
                            </span>
                        );
                    },
                    ul: ({node, children, ...props}) => <ul className="list-disc list-outside pl-6 my-3 space-y-1.5 marker:text-muted-foreground" {...props}>{children}</ul>,
                    ol: ({node, children, ...props}) => <ol className="list-decimal list-outside pl-6 my-3 space-y-1.5 marker:text-muted-foreground font-medium" {...props}>{children}</ol>,
                    h1: ({node, children, ...props}) => <h1 className="text-3xl font-bold tracking-tight mb-4 mt-8 pb-2 border-b border-border/50" {...props}>{children}</h1>,
                    h2: ({node, children, ...props}) => <h2 className="text-2xl font-semibold tracking-tight mb-3 mt-6" {...props}>{children}</h2>,
                    h3: ({node, children, ...props}) => <h3 className="text-xl font-semibold tracking-tight mb-2 mt-4" {...props}>{children}</h3>,
                    h4: ({node, children, ...props}) => <p className="text-lg font-bold underline underline-offset-4 decoration-foreground/40 mb-2 mt-4" {...props}>{children}</p>,
                    h5: ({node, children, ...props}) => <p className="text-base underline underline-offset-4 decoration-foreground/30 mb-1.5 mt-3" {...props}>{children}</p>,
                    h6: ({node, children, ...props}) => <p className="text-sm font-semibold tracking-tight mb-1.5 mt-3 text-foreground/70 uppercase" {...props}>{children}</p>,
                    strong: ({node, children, ...props}) => <strong className="font-bold text-foreground" {...props}>{children}</strong>,
                    em: ({node, children, ...props}) => <em className="italic text-foreground/90" {...props}>{children}</em>,
                    hr: ({node, ...props}) => <hr className="my-6 border-border/50" {...props} />,
                    img: ({node, src, alt, ...props}) => (
                        <InlineImageFetcher src={src ?? ''} alt={alt} onOpenImageModal={onOpenImageModal} maxWidth="100%" maxHeight="400px" />
                    ),
                }}
            >
                {processedContent}
            </ReactMarkdown>
        </div>
    );
};

const MarkdownRenderer = React.memo(MarkdownRendererInner);
export default MarkdownRenderer;