/**
 * Minimal fixed-root static file server for the production Rivulet Canvas workspace.
 * Binds loopback only, rejects path traversal and does not expose parent directories.
 * Usage: node workspace-server.mjs --port 4318 --root /abs/path/to/workspace --launch-id <id>
 */
import { createServer } from 'node:http';
import { request as proxyRequest } from 'node:http';
import { randomBytes } from 'node:crypto';
import { createReadStream, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const value = flag => {
  const i = args.indexOf(flag);
  return i >= 0 ? args[i + 1] : undefined;
};
const port = Number(value('--port') ?? 4318);
const launchId = value('--launch-id');
const root = path.resolve(value('--root') ?? path.join(path.dirname(fileURLToPath(import.meta.url)), 'workspace'));
const bridgeUrl = process.env.RCP_PROXY_BRIDGE_URL;
const bridgeToken = process.env.RCP_PROXY_BRIDGE_TOKEN;
if (bridgeUrl && (!bridgeToken || new URL(bridgeUrl).hostname !== '127.0.0.1' || new URL(bridgeUrl).protocol !== 'http:')) throw new Error('Invalid local bridge proxy configuration');
const sessions = new Map();
const cookieName = `rcp_session_${port}`;
const origin = `http://127.0.0.1:${port}`;
if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid workspace port');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
};

const server = createServer((req, res) => {
  try {
    res.setHeader('Content-Security-Policy', "frame-ancestors 'none'; base-uri 'self'; object-src 'none'");
    res.setHeader('X-Frame-Options', 'DENY');
    if (req.headers.host !== `127.0.0.1:${port}`) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden host');
      return;
    }
    const pathname = decodeURIComponent(new URL(req.url ?? '/', `http://127.0.0.1:${port}`).pathname);
    if (bridgeUrl && (pathname === '/__rcp_session' || pathname.startsWith('/v1/'))) {
      const cookie = (req.headers.cookie ?? '').split(';').map(part => part.trim()).find(part => part.startsWith(cookieName + '='))?.slice(cookieName.length + 1);
      const expiry = cookie && sessions.get(cookie);
      if (!expiry || expiry < Date.now() || (req.headers.origin && req.headers.origin !== origin) ||
          (!['GET', 'HEAD'].includes(req.method ?? '') && req.headers.origin !== origin) ||
          req.headers['sec-fetch-site'] === 'cross-site') {
        res.writeHead(403); res.end('Forbidden session'); return;
      }
      if (pathname === '/__rcp_session') { res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end('{"connected":true}'); return; }
      const target = new URL(bridgeUrl);
      const incoming = new URL(req.url ?? '/', origin);
      target.pathname = incoming.pathname;
      target.search = incoming.search;
      const upstream = proxyRequest(target, {
        method: req.method,
        headers: {
          Authorization: `Bearer ${bridgeToken}`,
          ...(req.headers['content-type'] ? { 'Content-Type': req.headers['content-type'] } : {}),
          ...(req.headers['last-event-id'] ? { 'Last-Event-ID': req.headers['last-event-id'] } : {}),
        },
      }, response => {
        res.writeHead(response.statusCode ?? 502, { 'Content-Type': response.headers['content-type'] ?? 'application/json', 'Cache-Control': 'no-store' });
        response.pipe(res);
      });
      upstream.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end(); });
      res.on('close', () => upstream.destroy());
      req.pipe(upstream);
      return;
    }
    if (bridgeUrl && pathname === '/' && req.method === 'GET' &&
        (req.headers['sec-fetch-site'] !== 'cross-site' || req.headers['sec-fetch-mode'] === 'navigate')) {
      const id = randomBytes(32).toString('hex');
      for (const [key, expires] of sessions) if (expires < Date.now()) sessions.delete(key);
      if (sessions.size >= 256) sessions.delete(sessions.keys().next().value);
      sessions.set(id, Date.now() + 8 * 60 * 60 * 1000);
      res.setHeader('Set-Cookie', `${cookieName}=${id}; HttpOnly; SameSite=Strict; Path=/; Max-Age=28800`);
    }
    if (pathname === '/__rcp_launch_id' && launchId) {
      res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(launchId);
      return;
    }
    if (pathname.includes('\0') || pathname.includes('\\') || pathname.split('/').includes('..')) {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Invalid path');
      return;
    }
    const relative = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    const full = path.resolve(root, relative);
    if (full !== root && !full.startsWith(root + path.sep)) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden path');
      return;
    }
    const stat = statSync(full);
    if (!stat.isFile()) throw Object.assign(new Error('Not a file'), { status: 404 });
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(full).toLowerCase()] ?? 'application/octet-stream',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    createReadStream(full).pipe(res);
  } catch {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not found');
  }
});

server.listen(port, '127.0.0.1', () => {
  const actual = server.address();
  process.stdout.write(`RCP workspace ready at http://127.0.0.1:${typeof actual === 'object' && actual ? actual.port : port}\n`);
});

process.on('SIGINT', () => server.close(() => process.exit(0)));
process.on('SIGTERM', () => server.close(() => process.exit(0)));
