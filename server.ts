import express from "express";
import { createServer as createViteServer } from "vite";
import path from "path";
import fetch, { RequestInit } from "node-fetch";
import bodyParser from "body-parser";


import { execSync } from "child_process";
import fsSync from "fs";

// Automatically get Agent-Reach, RLM, and Trajectory if not present
const repoPath = path.join(process.cwd(), "Agent-Reach");
if (!fsSync.existsSync(repoPath)) {
  console.log("Downloading Agent-Reach as requested...");
  try {
    execSync("git clone https://github.com/Panniantong/Agent-Reach.git " + repoPath);
    console.log("Agent-Reach downloaded successfully.");
  } catch (e) {
    console.error("Failed to download Agent-Reach:", e);
  }
}

const rlmPath = path.join(process.cwd(), "RLM");
if (!fsSync.existsSync(rlmPath)) {
  console.log("Downloading RLM engine...");
  try {
    execSync("git clone --depth 1 https://github.com/alexzhang13/rlm.git " + rlmPath);
    console.log("RLM engine downloaded successfully.");
  } catch (e) {
    console.error("Failed to download RLM:", e);
  }
}

const trajectoryPath = path.join(process.cwd(), "Trajectory");
if (!fsSync.existsSync(trajectoryPath)) {
  console.log("Downloading Trajectory Visualizer...");
  try {
    execSync("git clone --depth 1 https://github.com/datadog-labs/trajectory.git " + trajectoryPath);
    console.log("Trajectory Visualizer downloaded successfully.");
  } catch (e) {
    console.error("Failed to download Trajectory:", e);
  }
}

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
      if (response.body) {
        response.body.pipe(res);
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
      const response = await fetch(targetUrl);
      
      if (!response.ok) {
        return res.status(response.status).send('Failed to fetch image');
      }
      
      const contentType = response.headers.get('content-type') || 'image/jpeg';
      res.setHeader('Content-Type', contentType);
      
      const buffer = await response.buffer();
      res.end(buffer);
    } catch (error) {
      console.error('[Image Proxy Error]', error);
      res.status(500).send(String(error));
    }
  });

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

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
