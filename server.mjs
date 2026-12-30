// Dirtillion offline server: serves the copied static game files and a local
// mock backend for accounts, guest sessions, world edits, chat, the
// leaderboard, pack opening, and gear. It makes no outbound network requests.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { PAGE_ROUTES, STATIC_FILES, STATIC_DIRS } from './site-manifest.mjs';
import { MockBackend } from './mock-backend.mjs';

const ROOT = path.resolve(process.env.SITE_DIR || path.dirname(fileURLToPath(import.meta.url)));
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ttf': 'font/ttf',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.txt': 'text/plain; charset=utf-8',
};

// Same policy as the live site, with WebSocket access limited to this host.
function cspFor(req) {
  const rawHost = String(req.headers.host || 'localhost');
  const host = /^[A-Za-z0-9.\-:[\]]+$/.test(rawHost) ? rawHost : 'localhost';
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self' ws://${host} wss://${host}`,
    "worker-src 'self' blob:",
    'frame-src https://secure.xsolla.com https://sandbox-secure.xsolla.com',
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ');
}

function send(res, status, body, headers = {}) {
  res.writeHead(status, {
    'Content-Type': 'text/plain; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    ...headers,
  });
  res.end(body);
}

function json(res, status, obj, headers = {}) {
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    ...headers,
  });
  res.end(body);
}

function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const key = part.slice(0, i).trim();
    const value = part.slice(i + 1).trim();
    if (!key) continue;
    try {
      out[key] = decodeURIComponent(value);
    } catch {
      out[key] = value;
    }
  }
  return out;
}

function readJson(req, limit = 65536) {
  return new Promise((resolve) => {
    let size = 0;
    let done = false;
    const chunks = [];
    const finish = (value) => {
      if (done) return;
      done = true;
      resolve(value);
    };
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        finish(null);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        const value = raw ? JSON.parse(raw) : {};
        finish(value && typeof value === 'object' && !Array.isArray(value) ? value : null);
      } catch {
        finish(null);
      }
    });
    req.on('error', () => finish(null));
  });
}

// Stop other sites from using the admin cookie with a cross-site form post.
function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  let parsed;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  // A reverse proxy can rewrite Host, so also trust the forwarded host names.
  const hosts = new Set();
  for (const raw of [req.headers['x-forwarded-host'], req.headers.host]) {
    for (const part of String(raw || '').split(',')) {
      const value = part.trim().toLowerCase();
      if (value) hosts.add(value);
    }
  }
  const originHost = parsed.host.toLowerCase();
  if (hosts.has(originHost)) return true;
  // Browsers mark same-origin fetches and scripts cannot forge this header.
  return hosts.size > 0 && String(req.headers['sec-fetch-site'] || '').toLowerCase() === 'same-origin';
}

const ADMIN_COOKIE = 'dt_admin';

function isHttpsRequest(req) {
  if (req.socket && req.socket.encrypted) return true;
  return String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase() === 'https';
}

function adminCookie(token, maxAgeSec, secure = false) {
  return `${ADMIN_COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${maxAgeSec}${secure ? '; Secure' : ''}`;
}

function resolveStatic(pathname) {
  if (PAGE_ROUTES.has(pathname)) return PAGE_ROUTES.get(pathname);
  if (STATIC_FILES.has(pathname)) return pathname.slice(1);
  if (STATIC_DIRS.some((dir) => pathname.startsWith(dir)) && !pathname.includes('..')) {
    return pathname.slice(1);
  }
  return null;
}

function serveStatic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return send(res, 405, 'Method not allowed');
  }
  const rel = resolveStatic(pathname);
  if (!rel) return send(res, 404, 'Not found');
  const filePath = path.join(ROOT, rel);
  if (!filePath.startsWith(ROOT + path.sep)) return send(res, 404, 'Not found');
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) return send(res, 404, 'Not found');
    const ext = path.extname(filePath).toLowerCase();
    const isCode = ['.html', '.css', '.js', '.json', '.webmanifest', '.txt'].includes(ext);
    const headers = {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': isCode ? 'no-cache' : 'public, max-age=86400',
      'Content-Security-Policy': cspFor(req),
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Permissions-Policy': 'camera=(), microphone=(self), geolocation=(), payment=(self "https://secure.xsolla.com" "https://sandbox-secure.xsolla.com")',
    };
    res.writeHead(200, headers);
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(filePath).pipe(res);
  });
}

const backend = new MockBackend({
  dataFile: process.env.MOCK_DATA || path.join(ROOT, '.data', 'mock-state.json'),
  flagsDir: path.join(ROOT, 'flags'),
  adminPass: process.env.ADMIN_PASSWORD || undefined,
});

// The admin panel API: sign in with the admin account, then grant dirt,
// items and other actions. The admin cookie is HttpOnly and same-site only.
async function handleAdminApi(req, res, pathname, url) {
  const method = req.method || 'GET';
  const token = parseCookies(req)[ADMIN_COOKIE] || '';
  const admin = () => backend.adminByToken(token);
  const needsJson = () => {
    if (!sameOrigin(req)) {
      json(res, 403, { ok: false, error: 'Bad origin.' });
      return false;
    }
    if (!/^application\/json\b/i.test(String(req.headers['content-type'] || ''))) {
      json(res, 415, { ok: false, error: 'Send JSON.' });
      return false;
    }
    return true;
  };

  if (pathname === '/api/admin/login') {
    if (method !== 'POST') return json(res, 405, { ok: false, error: 'Method not allowed.' });
    if (!needsJson()) return;
    const body = await readJson(req);
    if (!body) return json(res, 400, { ok: false, error: 'Bad request.' });
    const newToken = backend.adminLogin(String(body.who || '').trim(), String(body.pass || ''));
    if (!newToken) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      return json(res, 401, { ok: false, error: 'Wrong e-mail or password, or that account is not the admin.' });
    }
    const acc = backend.adminByToken(newToken);
    return json(
      res,
      200,
      { ok: true, admin: { name: acc.name, email: acc.email } },
      { 'Set-Cookie': adminCookie(newToken, 12 * 60 * 60, isHttpsRequest(req)) },
    );
  }
  if (pathname === '/api/admin/logout') {
    if (method !== 'POST') return json(res, 405, { ok: false, error: 'Method not allowed.' });
    if (!needsJson()) return;
    await readJson(req);
    if (token) backend.adminLogout(token);
    return json(res, 200, { ok: true }, { 'Set-Cookie': adminCookie('', 0, isHttpsRequest(req)) });
  }
  if (pathname === '/api/admin/session') {
    if (method !== 'GET') return json(res, 405, { ok: false, error: 'Method not allowed.' });
    const acc = admin();
    if (!acc) return json(res, 401, { ok: false, error: 'Sign in first.' });
    return json(res, 200, { ok: true, admin: { name: acc.name, email: acc.email } });
  }
  if (pathname === '/api/admin/state') {
    if (method !== 'GET') return json(res, 405, { ok: false, error: 'Method not allowed.' });
    const acc = admin();
    if (!acc) return json(res, 401, { ok: false, error: 'Sign in first.' });
    const q = url.searchParams.get('q') || '';
    return json(res, 200, {
      ok: true,
      admin: { name: acc.name, email: acc.email },
      stats: backend.adminStats(),
      reports: backend.adminReports(),
      players: backend.adminPlayers(q),
      catalog: backend.adminCatalog(),
    });
  }
  if (pathname === '/api/admin/action') {
    if (method !== 'POST') return json(res, 405, { ok: false, error: 'Method not allowed.' });
    if (!needsJson()) return;
    const acc = admin();
    if (!acc) return json(res, 401, { ok: false, error: 'Sign in first.' });
    const body = await readJson(req);
    if (!body) return json(res, 400, { ok: false, error: 'Bad request.' });
    const result = backend.adminAction(body, acc);
    if (result.ok && result.passwordChanged) {
      return json(res, 200, result, { 'Set-Cookie': adminCookie('', 0, isHttpsRequest(req)) });
    }
    return json(res, result.ok ? 200 : 400, result);
  }
  return json(res, 404, { ok: false, error: 'Not found.' });
}

const wss = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: 16 * 1024 * 1024 });
const voiceWss = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: 64 * 1024 });
// Voice chat relay: players who are in accounts-only voice chat. Each socket
// is { id, name }; the server only passes hello/join/leave/sig between them.
const voiceSockets = new Map(); // ws -> { id, name }

function voiceSend(ws, obj) {
  if (ws.readyState === 1) {
    try {
      ws.send(JSON.stringify(obj));
    } catch {}
  }
}

function voiceBroadcast(obj, except = null) {
  for (const ws of voiceSockets.keys()) if (ws !== except) voiceSend(ws, obj);
}

function voiceJoin(ws, peer) {
  const peers = [];
  const seen = new Set([Number(peer.id)]);
  for (const other of voiceSockets.values()) {
    if (seen.has(Number(other.id))) continue;
    seen.add(Number(other.id));
    peers.push([other.id, other.name]);
  }
  voiceSockets.set(ws, { id: peer.id, name: peer.name });
  voiceSend(ws, { t: 'hello', id: peer.id, peers });
  voiceBroadcast({ t: 'join', id: peer.id, name: peer.name }, ws);
  ws.on('message', (data) => {
    let msg;
    try {
      msg = JSON.parse(String(data));
    } catch {
      return;
    }
    if (!msg || msg.t !== 'sig') return;
    const me = voiceSockets.get(ws);
    if (!me) return;
    const to = Number(msg.to);
    if (!Number.isFinite(to) || !msg.data || typeof msg.data !== 'object') return;
    let size = 0;
    try {
      size = JSON.stringify(msg.data).length;
    } catch {
      return;
    }
    if (size > 30000) return;
    for (const [other, info] of voiceSockets) {
      if (other !== ws && Number(info.id) === to) voiceSend(other, { t: 'sig', from: me.id, data: msg.data });
    }
  });
  ws.on('close', () => {
    voiceSockets.delete(ws);
    for (const info of voiceSockets.values()) if (Number(info.id) === Number(peer.id)) return;
    voiceBroadcast({ t: 'leave', id: peer.id });
  });
  ws.on('error', () => {});
}

const server = http.createServer((req, res) => {
  let pathname;
  let url;
  try {
    url = new URL(req.url, 'http://localhost');
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return send(res, 400, 'Bad request');
  }

  if (pathname.startsWith('/api/admin/')) {
    handleAdminApi(req, res, pathname, url).catch((err) => {
      console.error('Admin API error:', err.message);
      if (!res.headersSent) json(res, 500, { ok: false, error: 'Server error.' });
      else res.end();
    });
    return;
  }

  // The two HTTP calls the client makes. Both are answered locally.
  if (pathname === '/room') {
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
    const body = JSON.stringify({ room: true, wait: 10 });
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Length': Buffer.byteLength(body),
      'Cache-Control': 'no-store',
      'Content-Security-Policy': cspFor(req),
      'X-Content-Type-Options': 'nosniff',
    });
    return res.end(req.method === 'HEAD' ? undefined : body);
  }
  if (pathname === '/api/err') {
    req.resume();
    req.on('end', () => {
      res.writeHead(204, { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
      res.end();
    });
    return;
  }

  // Local voice chat module in place of the live site's outside voice service.
  if (pathname === '/voice.js') {
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
    const voiceFile = path.join(ROOT, 'voice-local.mjs');
    fs.stat(voiceFile, (err, stat) => {
      if (err || !stat.isFile()) return send(res, 404, 'Not found');
      res.writeHead(200, {
        'Content-Type': 'text/javascript; charset=utf-8',
        'Content-Length': stat.size,
        'Cache-Control': 'no-cache',
        'X-Content-Type-Options': 'nosniff',
        'Referrer-Policy': 'strict-origin-when-cross-origin',
      });
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(voiceFile).pipe(res);
    });
    return;
  }

  serveStatic(req, res, pathname);
});

server.on('upgrade', (req, socket, head) => {
  let url;
  try {
    url = new URL(req.url, 'http://localhost');
  } catch {
    socket.destroy();
    return;
  }
  const pathname = url.pathname;
  if (pathname === '/voice-ws') {
    const peer = backend.voicePeer(url.searchParams.get('token') || '');
    if (!peer) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    voiceWss.handleUpgrade(req, socket, head, (client) => voiceJoin(client, peer));
    return;
  }
  if (!/^\/ws(\/\d+)?$/.test(pathname)) {
    socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (client) => backend.handleConnection(client, req));
});

function shutdown() {
  backend.shutdown();
  wss.close();
  for (const ws of voiceSockets.keys()) {
    try {
      ws.terminate();
    } catch {}
  }
  voiceSockets.clear();
  voiceWss.close();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 1500).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

server.listen(PORT, HOST, () => {
  console.log(`Dirtillion offline server on http://${HOST}:${PORT} (local mock backend)`);
});
