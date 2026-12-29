// Local server: serves public/ and passes everything else to the app.
import { createServer } from "node:http";
import { readdirSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { extname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { createHandler, MAX_BODY } from "./handler.js";

const PUBLIC = join(import.meta.dirname, "public");
const TYPES = { ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".woff2": "font/woff2", ".webp": "image/webp", ".txt": "text/plain; charset=utf-8" };

export function createApp(options) {
  const app = createHandler(options);
  // Only files found here at startup are served, so a crafted path cannot reach anything else.
  const files = new Map(readdirSync(PUBLIC, { recursive: true, withFileTypes: true }).filter((f) => f.isFile()).map((f) => {
    const file = join(f.parentPath, f.name);
    return [file.slice(PUBLIC.length).replaceAll("\\", "/"), file];
  }));

  const server = createServer(async (req, res) => {
    try {
      const file = files.get(req.url.split("?")[0]);
      if (file && (req.method === "GET" || req.method === "HEAD")) {
        res.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream", "Cache-Control": "no-cache", "X-Content-Type-Options": "nosniff" });
        return res.end(req.method === "HEAD" ? undefined : await readFile(file));
      }
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size - chunk.length <= MAX_BODY) chunks.push(chunk); // drop the rest: the app answers 413
      }
      const request = new Request(new URL(req.url, `http://${req.headers.host}`), {
        method: req.method, headers: req.headers, body: size ? Buffer.concat(chunks) : undefined,
      });
      const response = await app.handle(request, req.socket.remoteAddress);
      res.writeHead(response.status, { ...Object.fromEntries(response.headers), ...(size > MAX_BODY && { Connection: "close" }) });
      res.end(req.method === "HEAD" ? undefined : Buffer.from(await response.arrayBuffer()));
    } catch {
      if (!res.headersSent) res.writeHead(400);
      res.end();
    }
  });
  server.requestTimeout = 15_000;
  server.on("close", app.close);
  return server;
}

if (import.meta.main) {
  const { PORT = "3000", TURSO_DATABASE_URL, TURSO_AUTH_TOKEN } = process.env;
  createApp({
    dbUrl: TURSO_DATABASE_URL || pathToFileURL(join(import.meta.dirname, "data", "allhours.db")).href,
    dbToken: TURSO_AUTH_TOKEN,
  }).listen(Number(PORT), "127.0.0.1", () => console.log(`Allhours is running at http://localhost:${PORT}`));
}
