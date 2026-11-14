#!/usr/bin/env node
/* ============================================================
   room3d 的零依赖静态服务器
   ------------------------------------------------------------
   为什么需要它：Windows 的注册表把 .js 记成 text/plain，
   `python -m http.server` 会照这个表返回，浏览器于是拒绝加载
   ES module（"Expected a JavaScript-or-Wasm module script"）。
   这个服务器只用 node: 内置模块，自己写死 MIME 表。

   用法：
     node server.mjs            # http://127.0.0.1:8123
     node server.mjs 9000       # 换端口
     PORT=9000 node server.mjs  # 同上
     HOST=0.0.0.0 node server.mjs  # 想用手机同局域网访问时
   ============================================================ */

import { createServer } from 'node:http';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { extname, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(fileURLToPath(new URL('.', import.meta.url)));
const PORT = Number(process.env.PORT ?? process.argv[2] ?? 8123);
const HOST = process.env.HOST ?? '127.0.0.1';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.vrm': 'model/gltf-binary',
  '.map': 'application/json; charset=utf-8',
};

function send(res, code, body, type = 'text/plain; charset=utf-8') {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store' });
  res.end(body);
}

const server = createServer(async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return send(res, 405, 'Method Not Allowed');
  }

  let pathname;
  try {
    pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch {
    return send(res, 400, 'Bad Request');
  }
  if (pathname.endsWith('/')) pathname += 'index.html';

  const file = resolve(ROOT, '.' + pathname);
  if (file !== ROOT && !file.startsWith(ROOT + sep)) {
    return send(res, 403, 'Forbidden');
  }

  let info;
  try {
    info = await stat(file);
  } catch {
    return send(res, 404, `404 ${pathname}`);
  }
  if (!info.isFile()) return send(res, 404, `404 ${pathname}`);

  const type = MIME[extname(file).toLowerCase()] ?? 'application/octet-stream';
  res.writeHead(200, {
    'Content-Type': type,
    'Content-Length': info.size,
    'Cache-Control': 'no-store',
  });
  if (req.method === 'HEAD') return res.end();
  createReadStream(file).pipe(res);
});

server.listen(PORT, HOST, () => {
  console.log(`room3d → http://${HOST}:${PORT}/  (root: ${ROOT})`);
});
