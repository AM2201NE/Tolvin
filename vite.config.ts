import path from 'path';
import { fileURLToPath } from 'url';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export default defineConfig(({ mode }) => {
    const env = loadEnv(mode, process.cwd(), '');
    return {
      server: {
        port: 3000,
        host: '0.0.0.0',
        hmr: false,
      },
      plugins: [
        react()
      ],
      define: {
        'process.env.API_KEY': JSON.stringify(env.GEMINI_API_KEY),
        'process.env.GEMINI_API_KEY': JSON.stringify(env.GEMINI_API_KEY),
        'import.meta.env.VITE_GEMINI_API_KEY': JSON.stringify(env.GEMINI_API_KEY),
        'import.meta.env.VITE_GOOGLE_API_KEY': JSON.stringify(env.VITE_GOOGLE_API_KEY || env.GEMINI_API_KEY || env.GOOGLE_API_KEY),
      },
      resolve: {
        alias: {
          '@': path.resolve(__dirname, '.'),
          '@mermaid-js/layout-elk': path.resolve(__dirname, 'node_modules/@mermaid-js/layout-elk/dist/mermaid-layout-elk.core.mjs'),
          // Browser stubs for Node built-ins that server-only / Emscripten modules
          // (RLM bridge, sql.js, @xenova/transformers) import statically. These must be
          // aliased — NOT marked external — so the browser bundle never contains a bare
          // `import "fs"` that fails to resolve at runtime (blank page).
          fs: path.resolve(__dirname, 'lib/browserNodeStub.ts'),
          'node:fs': path.resolve(__dirname, 'lib/browserNodeStub.ts'),
          path: path.resolve(__dirname, 'lib/browserNodeStub.ts'),
          'node:path': path.resolve(__dirname, 'lib/browserNodeStub.ts'),
          os: path.resolve(__dirname, 'lib/browserNodeStub.ts'),
          'node:os': path.resolve(__dirname, 'lib/browserNodeStub.ts'),
          util: path.resolve(__dirname, 'lib/browserNodeStub.ts'),
          'node:util': path.resolve(__dirname, 'lib/browserNodeStub.ts'),
          crypto: path.resolve(__dirname, 'lib/browserNodeStub.ts'),
          'node:crypto': path.resolve(__dirname, 'lib/browserNodeStub.ts'),
          events: path.resolve(__dirname, 'lib/browserNodeStub.ts'),
          'node:events': path.resolve(__dirname, 'lib/browserNodeStub.ts'),
          child_process: path.resolve(__dirname, 'lib/browserNodeStub.ts'),
          'node:child_process': path.resolve(__dirname, 'lib/browserNodeStub.ts'),
        }
      },
      optimizeDeps: {
        include: ['@mermaid-js/layout-elk', 'mermaid']
      }
    };
});
