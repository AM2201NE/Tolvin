/**
 * Browser stub for Node.js built-in modules (fs, path, child_process, events, os, util, crypto).
 *
 * Some server-only / Emscripten-generated modules (e.g. RLM/rlmBridgeV2, sql.js,
 * @xenova/transformers) statically import Node built-ins at the top level. When those
 * modules end up in the Vite *client* graph, Rollup must still resolve the specifier.
 *
 * Marking them as `external` produces a bare `import "fs"` in the browser bundle, which
 * the browser cannot resolve and which crashes the whole entry chunk (blank page).
 *
 * Instead we alias these specifiers to this stub. Every real usage in the bundled code is
 * guarded by an `isNode` check that is always false in the browser, so these exports only
 * need to *exist* to satisfy the bundler — they are never actually called at runtime here.
 */

const unavailable = (): never => {
  throw new Error('Node.js API is not available in the browser environment.');
};

const handler: ProxyHandler<any> = {
  get: () => unavailable,
};

// Namespace-style default (covers `import fs from 'fs'` and `require('fs')` interop).
const ns: any = new Proxy({}, handler);
export default ns;

// Named exports used across the aliased modules. These are only referenced behind an
// isNode guard, so throwing stubs are sufficient.
export const readFileSync = unavailable;
export const writeFileSync = unavailable;
export const existsSync = unavailable;
export const mkdirSync = unavailable;
export const readdirSync = unavailable;
export const statSync = unavailable;
export const unlinkSync = unavailable;
export const readFile = unavailable;
export const writeFile = unavailable;

export const dirname = unavailable;
export const basename = unavailable;
export const extname = unavailable;
export const join = unavailable;
export const resolve = unavailable;
export const normalize = unavailable;
export const parse = unavailable;
export const sep = '/';
export const delimiter = ':';

export const spawn = unavailable;
export const exec = unavailable;
export const execSync = unavailable;
export const fork = unavailable;

export const platform = unavailable;
export const homedir = unavailable;
export const tmpdir = unavailable;
export const arch = unavailable;

export const promisify = unavailable;
export const format = unavailable;

export const randomUUID = unavailable;
export const createHash = unavailable;
export const createHmac = unavailable;

export class EventEmitter {
  on() { return this; }
  once() { return this; }
  off() { return this; }
  emit() { return false; }
  removeListener() { return this; }
  addListener() { return this; }
}
export const ChildProcess = class {};
