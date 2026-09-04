"use strict";
var __create = Object.create;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __getProtoOf = Object.getPrototypeOf;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toESM = (mod, isNodeMode, target) => (target = mod != null ? __create(__getProtoOf(mod)) : {}, __copyProps(
  // If the importer is in node compatibility mode or this is not an ESM
  // file that has been converted to a CommonJS file using a Babel-
  // compatible transform (i.e. "__esModule" has not been set), then set
  // "default" to the CommonJS "module.exports" for node compatibility.
  isNodeMode || !mod || !mod.__esModule ? __defProp(target, "default", { value: mod, enumerable: true }) : target,
  mod
));

// server.ts
var import_express = __toESM(require("express"), 1);
var import_vite = require("vite");
var import_path = __toESM(require("path"), 1);
var import_node_fetch = __toESM(require("node-fetch"), 1);
var import_body_parser = __toESM(require("body-parser"), 1);
async function startServer() {
  const app = (0, import_express.default)();
  const PORT = 3e3;
  app.use(import_body_parser.default.text({ type: "*/*", limit: "50mb" }));
  app.use("/api/gemini", async (req, res) => {
    try {
      const geminiPath = req.originalUrl.replace(/^\/api\/gemini/, "");
      const targetUrlObj = new URL(geminiPath, "https://generativelanguage.googleapis.com");
      targetUrlObj.searchParams.delete("key");
      const targetUrl = targetUrlObj.toString();
      const fetchOptions = {
        method: req.method,
        headers: {
          "Content-Type": req.headers["content-type"] || "application/json",
          "x-goog-api-key": process.env.GEMINI_API_KEY || process.env.API_KEY || ""
        },
        body: req.method !== "GET" && req.method !== "HEAD" && req.body ? req.body : void 0
      };
      if (req.headers["x-goog-api-client"]) {
        fetchOptions.headers["x-goog-api-client"] = req.headers["x-goog-api-client"];
      }
      const response = await (0, import_node_fetch.default)(targetUrl, fetchOptions);
      res.status(response.status);
      response.headers.forEach((value, key) => {
        if (key.toLowerCase() !== "content-encoding" && key.toLowerCase() !== "content-length" && key.toLowerCase() !== "transfer-encoding") {
          res.setHeader(key, value);
        }
      });
      if (response.body) {
        response.body.pipe(res);
      } else {
        res.end();
      }
    } catch (error) {
      console.error("[Gemini Proxy Error]", error);
      res.status(500).json({ error: String(error) });
    }
  });
  app.use("/api/notion", async (req, res) => {
    try {
      const notionPath = req.url.replace(/^\/api\/notion/, "");
      const targetUrl = `https://api.notion.com/v1${notionPath}`;
      console.log(`[Proxy] ${req.method} ${req.url} -> ${targetUrl}`);
      const authHeader = req.headers.authorization;
      const fetchOptions = {
        method: req.method,
        headers: {
          "Content-Type": "application/json",
          "Notion-Version": "2022-06-28",
          ...authHeader ? { "Authorization": authHeader } : {}
        },
        body: req.method !== "GET" && req.method !== "HEAD" && req.body ? req.body : void 0
      };
      const response = await (0, import_node_fetch.default)(targetUrl, fetchOptions);
      res.status(response.status);
      res.setHeader("Content-Type", "application/json");
      const data = await response.text();
      res.send(data);
    } catch (error) {
      console.error("[Proxy Error]", error);
      res.status(500).json({ error: String(error) });
    }
  });
  app.get("/api/proxy-image", async (req, res) => {
    try {
      const targetUrl = req.query.url;
      if (!targetUrl) {
        return res.status(400).send("Missing url parameter");
      }
      console.log(`[Image Proxy] Fetching ${targetUrl}`);
      const response = await (0, import_node_fetch.default)(targetUrl);
      if (!response.ok) {
        return res.status(response.status).send("Failed to fetch image");
      }
      const contentType = response.headers.get("content-type") || "image/jpeg";
      res.setHeader("Content-Type", contentType);
      const buffer = await response.buffer();
      res.end(buffer);
    } catch (error) {
      console.error("[Image Proxy Error]", error);
      res.status(500).send(String(error));
    }
  });
  if (process.env.NODE_ENV !== "production") {
    const vite = await (0, import_vite.createServer)({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distPath = import_path.default.join(process.cwd(), "dist");
    app.use(import_express.default.static(distPath));
    app.get("*all", (req, res) => {
      res.sendFile(import_path.default.join(distPath, "index.html"));
    });
  }
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}
startServer();
//# sourceMappingURL=server.cjs.map
