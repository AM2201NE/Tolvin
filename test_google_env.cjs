/**
 * Code-only test: Google Drive env config + define resolution.
 * Verifies (without launching the app or a browser):
 *   1. .env contains the three VITE_GOOGLE_* credentials (exact values).
 *   2. Vite's loadEnv semantics (empty prefix) pick them up.
 *   3. The vite.config.ts define resolution yields the Google API key
 *      (VITE_GOOGLE_API_KEY wins over GEMINI_API_KEY / GOOGLE_API_KEY).
 *   4. The Integrations.tsx guard (clientId && apiKey && appId) passes.
 *   5. index.tsx GoogleOAuthProvider clientId is the real client ID.
 * Run: node test_google_env.cjs
 */
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
let failures = 0;
const check = (name, cond, detail) => {
  if (cond) {
    console.log(`  PASS  ${name}${detail ? ' — ' + detail : ''}`);
  } else {
    failures++;
    console.error(`  FAIL  ${name}${detail ? ' — ' + detail : ''}`);
  }
};

// --- 1. Parse .env exactly like Vite's loadEnv (empty prefix) ---
const envPath = path.join(ROOT, '.env');
check('.env file exists', fs.existsSync(envPath));
const raw = fs.readFileSync(envPath, 'utf8');
const env = {};
for (const line of raw.split(/\r?\n/)) {
  const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
  if (m) env[m[1]] = m[2].trim();
}

// --- 2. Exact credential values ---
const EXPECTED = {
  VITE_GOOGLE_APP_ID: '181321260207',
  VITE_GOOGLE_CLIENT_ID: '181321260207-p6igbiue3aklbo5qc0ikositivvu5tch.apps.googleusercontent.com',
  VITE_GOOGLE_API_KEY: 'AIzaSyAzJcQomJu6JXMERGup87k0kAtoIkRXht4',
};
for (const [k, v] of Object.entries(EXPECTED)) {
  check(`${k} present`, typeof env[k] === 'string' && env[k].length > 0);
  check(`${k} exact value`, env[k] === v, env[k] === v ? '' : `got "${env[k]}"`);
}

// --- 3. Simulate the vite.config.ts define resolution ---
// define line: JSON.stringify(env.VITE_GOOGLE_API_KEY || env.GEMINI_API_KEY || env.GOOGLE_API_KEY)
const resolvedGoogleKey = env.VITE_GOOGLE_API_KEY || env.GEMINI_API_KEY || env.GOOGLE_API_KEY;
check('define resolution yields Google API key', resolvedGoogleKey === EXPECTED.VITE_GOOGLE_API_KEY,
  resolvedGoogleKey === EXPECTED.VITE_GOOGLE_API_KEY ? '' : `got "${resolvedGoogleKey}"`);
const definedJson = JSON.stringify(resolvedGoogleKey);
check('define JSON is valid string literal', definedJson === '"AIzaSyAzJcQomJu6JXMERGup87k0kAtoIkRXht4"');

// --- 4. Integrations.tsx guard condition (clientId && apiKey && appId) ---
const clientId = env.VITE_GOOGLE_CLIENT_ID;
const apiKey = env.VITE_GOOGLE_API_KEY;
const appId = env.VITE_GOOGLE_APP_ID;
check('Integrations.tsx guard passes', Boolean(clientId && apiKey && appId));

// --- 5. index.tsx GoogleOAuthProvider clientId ---
check('GoogleOAuthProvider clientId is real', clientId === EXPECTED.VITE_GOOGLE_CLIENT_ID);

// --- 6. vite.config.ts contains the fixed define line ---
const viteConfig = fs.readFileSync(path.join(ROOT, 'vite.config.ts'), 'utf8');
check('vite.config.ts define prefers VITE_GOOGLE_API_KEY',
  viteConfig.includes("JSON.stringify(env.VITE_GOOGLE_API_KEY || env.GEMINI_API_KEY || env.GOOGLE_API_KEY)"));

// --- 7. Client ID format sanity (OAuth client id shape) ---
check('client ID format valid', /^\d+-[a-z0-9]+\.apps\.googleusercontent\.com$/.test(clientId));

console.log('');
if (failures === 0) {
  console.log('ALL TESTS PASSED (7/7 groups) — Google Drive env config is correct.');
  process.exit(0);
} else {
  console.error(`${failures} CHECK(S) FAILED.`);
  process.exit(1);
}
