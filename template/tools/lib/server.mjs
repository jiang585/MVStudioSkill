// tools/lib/server.mjs — 安全随机端口本地 HTTP 静态服务（避开 Chromium ERR_UNSAFE_PORT 黑名单）
import http from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, normalize, resolve } from 'node:path';

// Chromium net/base/port_util.cc kRestrictedPorts 核心黑名单
export const UNSAFE_PORTS = new Set([
  1, 7, 9, 11, 13, 15, 17, 19, 20, 21, 22, 23, 25, 37, 42, 43, 53, 69, 77, 79,
  87, 95, 101, 102, 103, 104, 109, 110, 111, 113, 115, 117, 119, 123, 135, 137,
  139, 143, 161, 179, 389, 427, 465, 512, 513, 514, 515, 526, 530, 531, 532,
  540, 548, 554, 556, 563, 587, 601, 636, 989, 990, 993, 995, 1719, 1720, 1723,
  2049, 3659, 4045, 5060, 5061, 6000, 6566, 6665, 6666, 6667, 6668, 6669, 6697,
  10080,
]);

export const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
  '.m4a': 'audio/mp4',
  '.wav': 'audio/wav',
};

export function isSafePort(port) {
  return Number.isInteger(port) && port >= 1024 && port <= 65535 && !UNSAFE_PORTS.has(port);
}

/**
 * 在 127.0.0.1 的安全端口区间（20000–45000）监听 HTTP 服务；
 * 若指定了 preferredPort 则优先尝试，否则自动避开 Chromium 禁用端口与已占用端口。
 */
export async function listenSafePort(server, preferredPort = 0) {
  if (preferredPort > 0) {
    if (!isSafePort(preferredPort)) {
      throw new Error(`端口 ${preferredPort} 属于 Chromium 禁用端口，请换用其他端口`);
    }
    await new Promise((ok, bad) => {
      server.once('error', bad);
      server.listen(preferredPort, '127.0.0.1', () => {
        server.off('error', bad);
        ok();
      });
    });
    return server.address().port;
  }

  for (let attempt = 0; attempt < 40; attempt++) {
    const candidate = 20000 + Math.floor(Math.random() * 25000);
    if (!isSafePort(candidate)) continue;
    try {
      await new Promise((ok, bad) => {
        const onErr = (err) => { server.off('listening', onOk); bad(err); };
        const onOk = () => { server.off('error', onErr); ok(); };
        server.once('error', onErr);
        server.once('listening', onOk);
        server.listen(candidate, '127.0.0.1');
      });
      return server.address().port;
    } catch (err) {
      if (err && err.code === 'EADDRINUSE') continue;
      throw err;
    }
  }
  throw new Error('连续 40 次未能分配到可用的本地安全端口（20000–45000）');
}

export function createStaticServer({ projectDir, skillRoot, extraHandler = null }) {
  return http.createServer((req, res) => {
    const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
    if (urlPath === '/favicon.ico') { res.writeHead(204); return res.end(); }
    if (extraHandler && extraHandler(req, res, urlPath)) return;

    let fp = null;
    if (urlPath === '/' || urlPath === '/studio.html') {
      fp = resolve(projectDir, 'studio.html');
    } else if (urlPath.startsWith('/__builtin_styles/')) {
      const rel = normalize(urlPath.slice('/__builtin_styles/'.length)).replace(/^(\.\.[/\\])+/, '');
      const cand = resolve(skillRoot, 'styles', rel);
      if (existsSync(cand) && statSync(cand).isFile()) fp = cand;
    } else {
      const rel = normalize(urlPath.replace(/^\/+/, '')).replace(/^(\.\.[/\\])+/, '');
      const searchRoots = [projectDir];
      if (urlPath.startsWith('/vendor/') || urlPath.startsWith('/src/')) {
        searchRoots.push(resolve(skillRoot, 'template'), skillRoot);
      }
      for (const root of searchRoots) {
        const cand = resolve(root, rel);
        if (existsSync(cand) && statSync(cand).isFile()) { fp = cand; break; }
      }
    }

    if (!fp || !existsSync(fp)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Not found: ' + urlPath);
    }
    const ext = extname(fp).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    res.end(readFileSync(fp));
  });
}
