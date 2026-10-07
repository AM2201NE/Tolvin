import express from "express";
import { createServer as createViteServer } from "vite";
import { createServer as createHttpServer } from "http";
import { WebSocketServer, WebSocket } from "ws";
import path from "path";
import bodyParser from "body-parser";
import { exec } from "child_process";
import { promisify } from "util";
import fsSync from "fs";
import { trajectoryRecorder } from "./lib/trajectoryRecorder.js";
const execAsync = promisify(exec);

// Use native fetch (Node.js 18+)
const fetch = globalThis.fetch;

// Non-blocking auto-clone for Agent-Reach / RLM / Trajectory (fire-and-forget, never blocks server start)
function ensureRepo(repoPath: string, url: string, label: string) {
  if (fsSync.existsSync(repoPath)) return;
  console.log(`Downloading ${label}...`);
  exec(`git clone ${url} "${repoPath}"`, { timeout: 120000 }, (err) => {
    if (err) console.error(`Failed to download ${label}:`, err.message);
    else console.log(`${label} downloaded successfully.`);
  });
}
ensureRepo(path.join(process.cwd(), "Agent-Reach"), "https://github.com/Panniantong/Agent-Reach.git", "Agent-Reach");
ensureRepo(path.join(process.cwd(), "RLM"), "https://github.com/alexzhang13/rlm.git", "RLM engine");
ensureRepo(path.join(process.cwd(), "Trajectory"), "https://github.com/datadog-labs/trajectory.git", "Trajectory Visualizer");

async function startServer() {
  const app = express();
  const PORT = 3000;

  // Use raw body parsing so we can safely forward exact bodies to Notion API
  app.use(bodyParser.text({ type: '*/*', limit: '50mb' }));


  
  // API route for Gemini Proxy
  app.use('/api/gemini', async (req, res) => {
    try {
      const geminiPath = req.originalUrl.replace(/^\/api\/gemini/, '');
      const targetUrlObj = new URL(geminiPath, 'https://generativelanguage.googleapis.com');
      targetUrlObj.searchParams.delete('key'); // Remove fake key passed by client
      
      const targetUrl = targetUrlObj.toString();
      const fetchOptions = {
        method: req.method,
        headers: {
          'Content-Type': req.headers['content-type'] || 'application/json',
          'x-goog-api-key': process.env.GEMINI_API_KEY || process.env.API_KEY || '',
        } as Record<string, any>,
        body: (req.method !== 'GET' && req.method !== 'HEAD' && req.body) ? req.body : undefined,
      };
      if (req.headers['x-goog-api-client']) {
          fetchOptions.headers['x-goog-api-client'] = req.headers['x-goog-api-client'];
      }
      const response = await fetch(targetUrl, fetchOptions);
      res.status(response.status);
      response.headers.forEach((value, key) => {
        if (key.toLowerCase() !== 'content-encoding' && key.toLowerCase() !== 'content-length' && key.toLowerCase() !== 'transfer-encoding') {
          res.setHeader(key, value);
        }
      });
      // Handle native fetch Response body (ReadableStream)
      if (response.body) {
        // Convert ReadableStream to Node.js stream
        const reader = response.body.getReader();
        const pump = async () => {
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            res.write(value);
          }
          res.end();
        };
        pump().catch(err => {
          console.error('[Gemini Proxy Stream Error]', err);
          res.end();
        });
      } else {
        res.end();
      }
    } catch (error) {
      console.error('[Gemini Proxy Error]', error);
      res.status(500).json({ error: String(error) });
    }
  });
// API route for Notion Proxy
  app.use('/api/notion', async (req, res) => {
    try {
      // Strip the /api/notion prefix from the URL
      const notionPath = req.url.replace(/^\/api\/notion/, '');
      const targetUrl = `https://api.notion.com/v1${notionPath}`;
      console.log(`[Proxy] ${req.method} ${req.url} -> ${targetUrl}`);

      const authHeader = req.headers.authorization;

      const fetchOptions: RequestInit = {
        method: req.method,
        headers: {
          'Content-Type': 'application/json',
          'Notion-Version': '2022-06-28',
          ...(authHeader ? { 'Authorization': authHeader } : {}),
        },
        body: (req.method !== 'GET' && req.method !== 'HEAD' && req.body) ? req.body : undefined,
      };

      const response = await fetch(targetUrl, fetchOptions);
      
      res.status(response.status);
      res.setHeader('Content-Type', 'application/json');
      
      const data = await response.text();
      res.send(data);
    } catch (error) {
      console.error('[Proxy Error]', error);
      res.status(500).json({ error: String(error) });
    }
  });

  // API route for downloading images from external sources (bypass CORS)
  app.get('/api/proxy-image', async (req, res) => {
    try {
      const targetUrl = req.query.url as string;
      if (!targetUrl) {
        return res.status(400).send('Missing url parameter');
      }

      console.log(`[Image Proxy] Fetching ${targetUrl}`);
      let response = await fetch(targetUrl);

      // Fallback: when the direct fetch fails (403 hotlink protection, CORS,
      // 404), retry through the images.weserv.nl image proxy which re-hosts
      // and re-encodes the image. This keeps exported HTML files showing every
      // image even when the original host blocks server-side fetching.
      if (!response.ok) {
        try {
          const weservUrl = `https://images.weserv.nl/?url=${encodeURIComponent(targetUrl.replace(/^https?:\/\//, ''))}&output=png`;
          const weservRes = await fetch(weservUrl);
          if (weservRes.ok) {
            console.log(`[Image Proxy] Direct fetch failed (${response.status}) — weserv fallback succeeded for ${targetUrl}`);
            response = weservRes;
          }
        } catch (e) {
          console.warn('[Image Proxy] weserv fallback failed:', e);
        }
      }

      if (!response.ok) {
        return res.status(response.status).send('Failed to fetch image');
      }
      
      const contentType = response.headers.get('content-type') || 'image/jpeg';
      res.setHeader('Content-Type', contentType);
      
      const arrayBuffer = await response.arrayBuffer();
      res.end(Buffer.from(arrayBuffer));
    } catch (error) {
      console.error('[Image Proxy Error]', error);
      res.status(500).send(String(error));
    }
  });

  // API route for Trajectory events (real-time)
  app.get('/api/trajectory', async (req, res) => {
    try {
      const count = parseInt(req.query.count as string) || 100;
      const events = trajectoryRecorder.getRecentEvents(count);
      res.json({ events });
    } catch (error) {
      console.error('[Trajectory API Error]', error);
      res.status(500).json({ error: String(error) });
    }
  });

  // Pre-warm RLM sandbox once at boot (non-blocking, no per-request overhead)
  import('./services/rlmService').then(({ rlmService }) => {
    rlmService.initialize().then(async () => {
      console.log('[Server] RLM pre-warm complete, available:', rlmService.isAvailable());
      // Ensure OSINT tools (osint-ai, maigret) are locally installed in app data.
      try {
        await rlmService.ensureOsintTools(['osint-ai', 'maigret'], { block: false });
        console.log('[Server] OSINT tools pre-warm complete');
      } catch (e) {
        console.warn('[Server] OSINT pre-warm failed (will install on first use):', e);
      }
    }).catch(e => console.warn('[Server] RLM pre-warm failed (will retry on first request):', e));
  }).catch(() => {});

  // API route for RLM Sandbox (code execution, file ops, search, web fetch)
  app.post('/api/rlm', async (req, res) => {
    try {
      const { type, payload } = JSON.parse(req.body);
      console.log(`[RLM Sandbox] ${type} request`);

      const { rlmService } = await import('./services/rlmService');
      // Initialize only if not already warmed (idempotent via initPromise)
      if (!rlmService.isAvailable()) {
        console.log('[RLM Sandbox] Cold start — initializing...');
        await rlmService.initialize();
      }
      
      let result: any = null;
      
      switch (type) {
        case 'execute_python':
          result = await rlmService.executePython(payload.code, payload.timeout);
          break;
        case 'execute_javascript':
          result = await rlmService.executeJavaScript(payload.code, payload.timeout);
          break;
        case 'search_files':
          result = await rlmService.searchFiles(payload.query, payload.path, payload.maxResults);
          break;
        case 'read_file':
          result = await rlmService.readFile(payload.path, payload.maxSize);
          break;
        case 'write_file':
          result = await rlmService.writeFile(payload.path, payload.content, payload.mode);
          break;
        case 'list_files':
          result = await rlmService.listFiles(payload.path, payload.recursive);
          break;
        case 'web_fetch':
          result = await rlmService.webFetch(payload.url, payload.options);
          break;
        case 'run_command':
          result = await rlmService.runCommand(payload.command, payload.args, payload.options);
          break;
        case 'osint_lookup':
          result = await rlmService.osintLookup(payload.target, payload.targetType, payload.extraArgs, payload.timeout);
          break;
        case 'maigret_search':
          result = await rlmService.maigretSearch(payload.username, payload.extraArgs, payload.timeout, payload.topSites);
          break;
        case 'ensure_osint_tools':
          result = await rlmService.ensureOsintTools(payload.tools, { block: true });
          break;
        case 'execute_oversized_task':
          result = await rlmService.executeOversizedTask({
            content: payload.content,
            question: payload.question,
            context: payload.context || '',
            config: payload.config || {}
          });
          break;
        case 'get_session_info':
          result = rlmService.getSessionInfo();
          break;
        default:
          return res.status(400).json({ error: `Unknown RLM request type: ${type}` });
      }
      
      res.json({ success: true, result });
    } catch (error) {
      console.error('[RLM Sandbox Error]', error);
      res.status(500).json({ error: String(error) });
    }
  });

  // Create HTTP server and WebSocket server for real-time trajectory
  const httpServer = createHttpServer(app);
  const wss = new WebSocketServer({ server: httpServer, path: '/ws/trajectory' });
  
  // Track connected clients
  const trajectoryClients = new Set<WebSocket>();
  
  wss.on('connection', (ws: WebSocket) => {
    console.log('[WebSocket] New trajectory client connected');
    trajectoryClients.add(ws);
    
    ws.addEventListener('close', () => {
      console.log('[WebSocket] Trajectory client disconnected');
      trajectoryClients.delete(ws);
    });
    
    ws.addEventListener('error', (event: any) => {
      console.error('[WebSocket] Error:', event.message || event);
      trajectoryClients.delete(ws);
    });
  });
  
  // Batched broadcast — coalesces bursts into one tick to keep 60fps
  let pendingBroadcast: any[] = [];
  let broadcastScheduled = false;
  function flushBroadcast() {
    if (pendingBroadcast.length === 0) { broadcastScheduled = false; return; }
    const batch = pendingBroadcast.splice(0, 50);
    const message = JSON.stringify(batch.length === 1 ? { type: 'trajectory_event', event: batch[0] } : { type: 'trajectory_batch', events: batch });
    trajectoryClients.forEach(client => {
      if (client.readyState === 1 && (client as any).bufferedAmount < 1024 * 1024) {
        try { client.send(message); } catch {}
      }
    });
    if (pendingBroadcast.length > 0) setImmediate(flushBroadcast);
    else broadcastScheduled = false;
  }
  function broadcastTrajectoryEvent(event: any) {
    pendingBroadcast.push(event);
    // Ring buffer cap to prevent unbounded growth if no clients
    if (pendingBroadcast.length > 2000) pendingBroadcast.splice(0, pendingBroadcast.length - 2000);
    if (!broadcastScheduled) {
      broadcastScheduled = true;
      setImmediate(flushBroadcast);
    }
  }
  
  // Make broadcast function available globally for trajectoryRecorder
  (global as any).broadcastTrajectoryEvent = broadcastTrajectoryEvent;

  // Vite middleware for development
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), 'dist');
    app.use(express.static(distPath));
    app.get('*all', (req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
    console.log(`WebSocket server running on ws://localhost:${PORT}/ws/trajectory`);
  });
}

startServer();
