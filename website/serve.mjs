// A small static server for looking at the site locally: node website/serve.mjs [--open]
import { spawn } from "node:child_process";
import { createReadStream, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, sep } from "node:path";
import { bundle } from "./bundle.mjs";

bundle();

const root = import.meta.dirname;
let port = 4173;
const types = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".webp": "image/webp", ".woff2": "font/woff2", ".m4a": "audio/mp4" };

const server = createServer((request, response) => {
  try {
    const { pathname } = new URL(request.url, "http://localhost");
    const file = join(root, decodeURIComponent(pathname.endsWith("/") ? `${pathname}index.html` : pathname));
    if (!file.startsWith(root + sep)) throw new Error("outside");
    const { size } = statSync(file);
    const headers = { "content-type": types[extname(file)] ?? "application/octet-stream", "accept-ranges": "bytes" };
    const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? "");
    const start = range ? Number(range[1]) : 0;
    const end = range?.[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
    if (start > end) return response.writeHead(416, { "content-range": `bytes */${size}` }).end();
    response.writeHead(range ? 206 : 200, { ...headers, "content-length": end - start + 1, ...(range && { "content-range": `bytes ${start}-${end}/${size}` }) });
    createReadStream(file, { start, end }).pipe(response);
  } catch {
    response.writeHead(404).end("Not found");
  }
});

server.on("error", (error) => {
  if (error.code !== "EADDRINUSE" || port >= 4190) throw error;
  server.listen(++port, "127.0.0.1");
});
server.on("listening", () => {
  const url = `http://127.0.0.1:${port}`;
  console.log(`Yohaku is at ${url}\nClose this window or press Ctrl+C to stop.`);
  if (!process.argv.includes("--open")) return;
  const [command, ...args] = process.platform === "win32" ? ["cmd", "/c", "start", "", url] : [process.platform === "darwin" ? "open" : "xdg-open", url];
  spawn(command, args, { stdio: "ignore" }).on("error", () => {});
});
server.listen(port, "127.0.0.1");
