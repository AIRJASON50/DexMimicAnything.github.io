import http from 'node:http';
import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { isIP } from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const canonicalRoot = (await realpath(root)) + path.sep;
const host = process.env.DMA_AUTHOR_PREVIEW_HOST || '127.0.0.1';
const port = Number(process.env.DMA_AUTHOR_PREVIEW_PORT || 4182);
if (host !== 'localhost' && !isIP(host)) throw new Error('Preview host must be localhost or an IP address.');
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid preview port.');
const types = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
  '.webp': 'image/webp', '.woff2': 'font/woff2', '.otf': 'font/otf', '.ttf': 'font/ttf', '.mp4': 'video/mp4',
  '.m4s': 'video/iso.segment', '.txt': 'text/plain; charset=utf-8',
};
const server = http.createServer(async (req, res) => {
  const headers = {
    'X-Robots-Tag': 'noindex, nofollow, noarchive', 'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer',
  };
  try {
    if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405, headers).end(); return; }
    const pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    if (pathname.includes('\\') || pathname.includes('\0')) throw new Error('Invalid path');
    const file = path.resolve(root, '.' + (pathname === '/' ? '/index.html' : pathname));
    const relative = path.relative(root, file);
    const parts = relative.split(path.sep);
    if (!file.startsWith(root) || parts.some(p => p.startsWith('.') || p === 'AGENTS.md') || ['tools', '_audit'].includes(parts[0])) throw new Error('Not a public asset');
    const canonicalFile = await realpath(file);
    if (!canonicalFile.startsWith(canonicalRoot)) throw new Error('Invalid path');
    const info = await stat(canonicalFile);
    if (!info.isFile()) throw new Error('Not a file');
    Object.assign(headers, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream', 'Accept-Ranges': 'bytes' });
    let start = 0, end = info.size - 1, status = 200;
    if (req.headers.range) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range);
      if (!match || (!match[1] && !match[2])) { res.writeHead(416, { ...headers, 'Content-Range': `bytes */${info.size}` }).end(); return; }
      if (match[1]) { start = Number(match[1]); end = match[2] ? Math.min(Number(match[2]), end) : end; }
      else start = Math.max(0, info.size - Number(match[2]));
      if (start > end || start >= info.size || !Number.isSafeInteger(start) || !Number.isSafeInteger(end)) { res.writeHead(416, { ...headers, 'Content-Range': `bytes */${info.size}` }).end(); return; }
      status = 206;
      headers['Content-Range'] = `bytes ${start}-${end}/${info.size}`;
    }
    headers['Content-Length'] = info.size ? end - start + 1 : 0;
    res.writeHead(status, headers);
    if (req.method === 'HEAD' || !info.size) res.end();
    else createReadStream(canonicalFile, { start, end }).on('error', () => res.destroy()).pipe(res);
  } catch {
    if (res.headersSent) res.destroy();
    else res.writeHead(404, headers).end('Not found');
  }
});
server.on('error', error => { console.error(`Author preview could not start: ${error.message}`); process.exitCode = 1; });
server.listen(port, host, () => console.log(`DMA author preview: http://${host}:${port}/`));
process.on('SIGTERM', () => server.close());
process.on('SIGINT', () => server.close());
