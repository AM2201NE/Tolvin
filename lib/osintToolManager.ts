/**
 * OSINT Tool Manager
 * ------------------------------------------------------------------
 * Ensures the two external OSINT tools used by Aurenex are present and
 * usable by BOTH the AI models and the RLM Sandbox:
 *
 *   1. osint-ai        — https://github.com/dkyazzentwatwa/osint-ai.git
 *   2. maigret         — https://github.com/soxoj/maigret.git
 *
 * Requirements (from the product spec):
 *   - Everything must live locally inside the app's data directory.
 *   - If the user does not have the tools, the app must install them.
 *   - Installation must never block the app; it runs in the background and
 *     status is queryable so the AI can decide when it is ready.
 *
 * The manager is Node-only. In the browser it degrades to a no-op that reports
 * "not available" so the client bundle keeps working.
 */

import { exec, ExecOptions } from 'child_process';
import { promisify } from 'util';
import * as fs from 'fs';
import * as path from 'path';
import * as os from 'os';

const execAsync = promisify(exec) as (command: string, options?: ExecOptions) => Promise<{ stdout: string; stderr: string }>;

export type OsintToolId = 'osint-ai' | 'maigret';
export type OsintInstallStatus = 'unknown' | 'missing' | 'installing' | 'installed' | 'failed';

export interface OsintToolSpec {
  id: OsintToolId;
  name: string;
  repo: string;
  /** Python importable module that proves the tool is usable by the sandbox. */
  importCheck: string;
  /** CLI binary name (informational). */
  cli: string;
  /** Whether to run pip install (default: true). Set false for source-only repos. */
  pipInstall?: boolean;
  /** Whether this is a skill/knowledge base for AI agents (not a Python module). */
  isSkill?: boolean;
}

export interface OsintToolState {
  id: OsintToolId;
  name: string;
  status: OsintInstallStatus;
  installed: boolean;
  location: string;
  version?: string | null;
  error?: string | null;
  updatedAt: number;
}

export interface OsintEnsureResult {
  ready: boolean;
  tools: OsintToolState[];
  installing: OsintToolId[];
}

const TOOL_SPECS: Record<OsintToolId, OsintToolSpec> = {
  'osint-ai': {
    id: 'osint-ai',
    name: 'OSINT-AI',
    repo: 'https://github.com/dkyazzentwatwa/osint-ai.git',
    importCheck: '', // skill/knowledge base, not a Python module
    cli: 'osint-ai',
    pipInstall: false,
    isSkill: true, // markdown skill for AI agents
  },
  maigret: {
    id: 'maigret',
    name: 'Maigret',
    repo: 'https://github.com/soxoj/maigret.git',
    importCheck: 'maigret',
    cli: 'maigret',
    pipInstall: true,
    isSkill: false,
  },
};

/** Directory names inside the app data root. */
const REPO_DIR_NAME: Record<OsintToolId, string> = {
  'osint-ai': 'osint-ai',
  maigret: 'maigret',
};

class OsintToolManager {
  private states: Map<OsintToolId, OsintToolState> = new Map();
  private inflight: Map<OsintToolId, Promise<OsintToolState>> = new Map();
  private isNode: boolean;

  constructor() {
    this.isNode =
      typeof process !== 'undefined' &&
      !!process.versions?.node &&
      typeof process.cwd === 'function';

    for (const id of Object.keys(TOOL_SPECS) as OsintToolId[]) {
      this.states.set(id, {
        id,
        name: TOOL_SPECS[id].name,
        status: 'unknown',
        installed: false,
        location: '',
        version: null,
        error: null,
        updatedAt: Date.now(),
      });
    }
  }

  /**
   * Root of the app data directory where third-party OSINT tools are stored.
   * Prefers an explicit env override, then the OS per-user data dir.
   */
  get appDataDir(): string {
    if (process.env.AURENEX_DATA_DIR) {
      return process.env.AURENEX_DATA_DIR;
    }
    try {
      const base =
        process.platform === 'win32'
          ? process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming')
          : process.platform === 'darwin'
          ? path.join(os.homedir(), 'Library', 'Application Support')
          : process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
      return path.join(base, 'Aurenex');
    } catch {
      return path.join(process.cwd(), '.aurenex-data');
    }
  }

  /** Local tool root: <appData>/tools */
  get toolsDir(): string {
    return path.join(this.appDataDir, 'tools');
  }

  getRepoPath(id: OsintToolId): string {
    return path.join(this.toolsDir, REPO_DIR_NAME[id]);
  }

  private getPythonPath(): string {
    return process.env.AURENEX_PYTHON || process.env.PYTHON || 'python';
  }

  private log(msg: string): void {
    console.log(`[OSINT Tools] ${msg}`);
  }

  /** Ensure the on-disk data directories exist. */
  private ensureDirs(): void {
    try {
      fs.mkdirSync(this.toolsDir, { recursive: true });
    } catch (e) {
      this.log(`Failed to create tools dir ${this.toolsDir}: ${e}`);
    }
  }

  private setState(id: OsintToolId, patch: Partial<OsintToolState>): OsintToolState {
    const next = { ...(this.states.get(id) as OsintToolState), ...patch, updatedAt: Date.now() };
    this.states.set(id, next);
    return next;
  }

  private async commandExists(bin: string): Promise<boolean> {
    try {
      const cmd = process.platform === 'win32' ? `where ${bin}` : `command -v ${bin}`;
      await execAsync(cmd, { timeout: 10000 });
      return true;
    } catch {
      return false;
    }
  }

  private async pythonModuleAvailable(moduleName: string): Promise<boolean> {
    try {
      await execAsync(
        `${this.getPythonPath()} -c "import ${moduleName}"`,
        { timeout: 20000 }
      );
      return true;
    } catch {
      return false;
    }
  }

  private async gitAvailable(): Promise<boolean> {
    return this.commandExists('git');
  }

  /**
   * Detect whether a single tool is already installed locally or on path.
   * A tool counts as installed when EITHER the local repo exists AND its python
   * module imports, OR the python module imports from the active interpreter.
   * For skills (isSkill=true), just check if the repo directory exists.
   */
  async checkTool(id: OsintToolId): Promise<OsintToolState> {
    if (!this.isNode) {
      return this.setState(id, { status: 'missing', installed: false });
    }

    const spec = TOOL_SPECS[id];
    const repoPath = this.getRepoPath(id);

    let installed = false;
    let location = repoPath;
    let error: string | null = null;

    // For skills, just check if the repo directory exists
    if (spec.isSkill) {
      if (fs.existsSync(repoPath)) {
        installed = true;
      }
      return this.setState(id, {
        status: installed ? 'installed' : 'missing',
        installed,
        location,
        error,
      });
    }

    // 1. Local repo + importable module
    if (fs.existsSync(repoPath)) {
      const importable = await this.pythonModuleAvailable(spec.importCheck);
      if (importable) {
        installed = true;
      }
    }

    // 2. Importable from the active interpreter (e.g. pip installed)
    if (!installed) {
      const importable = await this.pythonModuleAvailable(spec.importCheck);
      if (importable) {
        installed = true;
        location = 'python-site-packages';
      }
    }

    // 3. CLI present on PATH (fallback signal)
    if (!installed) {
      const cliOk = await this.commandExists(spec.cli);
      if (cliOk) {
        installed = true;
        location = 'path';
      }
    }

    return this.setState(id, {
      status: installed ? 'installed' : 'missing',
      installed,
      location,
      error,
    });
  }

  /** Check both tools in parallel. */
  async checkAll(): Promise<OsintToolState[]> {
    if (!this.isNode) {
      return (Object.keys(TOOL_SPECS) as OsintToolId[]).map((id) =>
        this.setState(id, { status: 'missing', installed: false })
      );
    }
    const results = await Promise.all(
      (Object.keys(TOOL_SPECS) as OsintToolId[]).map((id) => this.checkTool(id))
    );
    return results;
  }

  /**
   * Install a single tool locally into the app data directory:
   *   git clone <repo> <toolsDir>/<name>
   *   python -m pip install -e <repo>      (fallback: plain pip install)
   * For skills (isSkill=true), just clone the repo.
   */
  private async installTool(id: OsintToolId): Promise<OsintToolState> {
    const spec = TOOL_SPECS[id];

    if (!this.isNode) {
      return this.setState(id, { status: 'missing', installed: false, error: 'Not a Node environment' });
    }

    this.ensureDirs();
    this.setState(id, { status: 'installing', error: null });
    this.log(`Installing ${spec.name} from ${spec.repo} ...`);

    const repoPath = this.getRepoPath(id);

    try {
      // 1. Clone if repo missing
      if (!fs.existsSync(repoPath)) {
        if (!(await this.gitAvailable())) {
          throw new Error('git is not available on PATH');
        }
        await execAsync(`git clone --depth 1 ${spec.repo} "${repoPath}"`, { timeout: 300000 });
        this.log(`${spec.name} cloned to ${repoPath}`);
      }

      // For skills, just verify the repo exists
      if (spec.isSkill) {
        const exists = fs.existsSync(repoPath);
        return this.setState(id, {
          status: exists ? 'installed' : 'failed',
          installed: exists,
          location: repoPath,
          error: exists ? null : 'Clone succeeded but directory not found',
        });
      }

      // 2. pip install (editable first, then plain fallback) - only for tools that support it
      const py = this.getPythonPath();
      let pipOk = false;
      if (spec.pipInstall !== false) {
        try {
          await execAsync(`${py} -m pip install -e "${repoPath}"`, { timeout: 600000 });
          pipOk = true;
        } catch (e) {
          this.log(`${spec.name} editable install failed, trying plain pip: ${e}`);
        }
        if (!pipOk) {
          await execAsync(`${py} -m pip install "${repoPath}"`, { timeout: 600000 });
        }
      } else {
        // For source-only repos like osint-ai, just verify the module can be imported from PYTHONPATH
        pipOk = true;
        this.log(`${spec.name} is source-only; skipping pip install, will use PYTHONPATH`);
      }

      // 3. Verify importability
      const importable = await this.pythonModuleAvailable(spec.importCheck);

      return this.setState(id, {
        status: importable ? 'installed' : 'failed',
        installed: importable,
        location: repoPath,
        error: importable ? null : `Cloned + pip installed, but 'import ${spec.importCheck}' still failed`,
      });
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      this.log(`${spec.name} install failed: ${msg}`);
      return this.setState(id, { status: 'failed', installed: false, error: msg });
    }
  }

  /**
   * Public installer — deduplicates concurrent requests for the same tool.
   */
  async install(id: OsintToolId): Promise<OsintToolState> {
    const existing = this.inflight.get(id);
    if (existing) return existing;
    const promise = this.installTool(id).finally(() => this.inflight.delete(id));
    this.inflight.set(id, promise);
    return promise;
  }

  /**
   * Ensure the requested tools are present. Missing tools are installed in the
   * background by default (non-blocking) so the app never stalls; pass
   * `{ block: true }` to await completion.
   */
  async ensure(
    ids: OsintToolId[] = ['osint-ai', 'maigret'],
    opts: { block?: boolean } = {}
  ): Promise<OsintEnsureResult> {
    if (!this.isNode) {
      return {
        ready: false,
        tools: ids.map((id) => this.states.get(id) as OsintToolState),
        installing: [],
      };
    }

    const checked = await Promise.all(ids.map((id) => this.checkTool(id)));
    const installing: OsintToolId[] = [];

    for (const st of checked) {
      if (!st.installed && st.status !== 'installing') {
        installing.push(st.id);
        if (opts.block) {
          await this.install(st.id);
        } else {
          // Fire and forget; status is tracked in `states`.
          this.install(st.id).catch(() => {});
        }
      }
    }

    const tools = ids.map((id) => this.states.get(id) as OsintToolState);
    const ready = tools.every((t) => t.installed);
    return { ready, tools, installing };
  }

  /** Current cached state (no probing). */
  getState(): OsintToolState[] {
    return (Object.keys(TOOL_SPECS) as OsintToolId[]).map(
      (id) => this.states.get(id) as OsintToolState
    );
  }

  /** Environment variable additions so the sandbox can find the local tools. */
  getSandboxEnv(): Record<string, string> {
    return {
      AURENEX_DATA_DIR: this.appDataDir,
      AURENEX_OSINT_DIR: this.toolsDir,
      AURENEX_OSINT_AI_PATH: this.getRepoPath('osint-ai'),
      AURENEX_MAIGRET_PATH: this.getRepoPath('maigret'),
      PYTHONPATH: [this.getRepoPath('osint-ai'), this.getRepoPath('maigret'), process.env.PYTHONPATH || '']
        .filter(Boolean)
        .join(path.delimiter),
    };
  }
}

export const osintToolManager = new OsintToolManager();
export { TOOL_SPECS };
