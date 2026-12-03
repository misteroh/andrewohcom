#!/usr/bin/env node
/**
 * Zero-dependency local preview server for pixels/ and individual dioramas.
 * Serves files with Cache-Control: no-store so edits appear immediately on reload.
 */

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';

const ROOT = path.dirname(fileURLToPath(import.meta.url));

const MIME_TYPES = {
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
  '.md': 'text/markdown; charset=utf-8',
};

function printHelp() {
  console.log(`Usage: ./serve.mjs [scene-slug] [options]

Serve the pixels gallery or a specific diorama with Cache-Control: no-store.

Options:
  --port <N>       Port to bind (default: 8080; auto-increments if busy)
  --hide-subject   Append ?hideSubject=1 to the opened URL
  --no-open        Do not automatically open the URL in your browser
  -h, --help       Show this help message

Examples:
  ./serve.mjs
  ./serve.mjs balcony-frenchie-diorama
  ./serve.mjs rincon-frenchie-pixel-diorama --hide-subject --port 8090
  ./serve.mjs --no-open`);
}

function parseArgs(argv) {
  const opts = {
    port: 8080,
    portExplicit: false,
    slug: '',
    hideSubject: false,
    open: true,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '-h' || arg === '--help') {
      opts.help = true;
    } else if (arg === '--no-open') {
      opts.open = false;
    } else if (arg === '--hide-subject') {
      opts.hideSubject = true;
    } else if (arg === '--port' || arg.startsWith('--port=')) {
      const raw = arg.includes('=') ? arg.split('=')[1] : argv[++i];
      const parsed = Number.parseInt(raw, 10);
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 65535) {
        console.error(`Invalid port: ${raw}`);
        process.exit(1);
      }
      opts.port = parsed;
      opts.portExplicit = true;
    } else if (arg.startsWith('-')) {
      console.error(`Unknown option: ${arg}`);
      process.exit(1);
    } else if (!opts.slug) {
      opts.slug = arg.replace(/^\/+|\/+$/g, '');
    }
  }
  return opts;
}

function findDioramas(rootDir) {
  const entries = fs.readdirSync(rootDir, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('.'))
    .filter((entry) => fs.existsSync(path.join(rootDir, entry.name, 'index.html')))
    .map((entry) => entry.name)
    .sort();
}

function isInsideRoot(targetPath) {
  const rel = path.relative(ROOT, targetPath);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function resolveRequestFile(urlPath) {
  let cleanPath;
  try {
    cleanPath = decodeURIComponent(urlPath.split('?')[0]);
  } catch {
    return { status: 400 };
  }

  // Reject raw parent-directory segments before normalization as an explicit 403 guard.
  const segments = cleanPath.split('/').filter(Boolean);
  if (segments.includes('..')) {
    return { status: 403 };
  }

  const candidate = path.resolve(ROOT, ...segments);
  if (!isInsideRoot(candidate)) {
    return { status: 403 };
  }

  if (!fs.existsSync(candidate)) {
    return { status: 404 };
  }

  const stat = fs.statSync(candidate);
  if (stat.isDirectory()) {
    const idx = path.join(candidate, 'index.html');
    if (fs.existsSync(idx) && fs.statSync(idx).isFile()) {
      return { status: 200, filePath: idx };
    }
    return { status: 404 };
  }

  return stat.isFile() ? { status: 200, filePath: candidate } : { status: 404 };
}

function openBrowser(targetUrl) {
  const platform = process.platform;
  let cmd;
  let args;
  if (platform === 'darwin') {
    cmd = 'open';
    args = [targetUrl];
  } else if (platform === 'win32') {
    cmd = 'cmd';
    args = ['/c', 'start', '', targetUrl];
  } else {
    cmd = 'xdg-open';
    args = [targetUrl];
  }

  try {
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true });
    child.on('error', (err) => {
      console.warn(`Could not open browser automatically (${err.message}). Open ${targetUrl} manually.`);
    });
    child.unref();
  } catch (err) {
    console.warn(`Could not open browser automatically (${err.message}). Open ${targetUrl} manually.`);
  }
}

function listenWithRetry(server, startPort, maxAttempts) {
  return new Promise((resolve, reject) => {
    let attempt = 0;
    const tryPort = (port) => {
      const onError = (err) => {
        server.removeListener('listening', onListening);
        if (err.code === 'EADDRINUSE' && attempt < maxAttempts) {
          attempt++;
          tryPort(port + 1);
          return;
        }
        reject(err);
      };
      const onListening = () => {
        server.removeListener('error', onError);
        resolve(port);
      };
      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(port, '127.0.0.1');
    };
    tryPort(startPort);
  });
}

const opts = parseArgs(process.argv.slice(2));
if (opts.help) {
  printHelp();
  process.exit(0);
}

const dioramas = findDioramas(ROOT);
if (opts.slug && !fs.existsSync(path.join(ROOT, opts.slug, 'index.html'))) {
  console.warn(`Warning: "${opts.slug}/index.html" not found. Serving anyway; available scenes: ${dioramas.join(', ')}`);
}

const server = http.createServer((req, res) => {
  const result = resolveRequestFile(req.url || '/');
  if (result.status !== 200) {
    res.writeHead(result.status, {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'no-store',
    });
    res.end(result.status === 403 ? 'Forbidden' : result.status === 400 ? 'Bad Request' : 'Not Found');
    return;
  }

  const ext = path.extname(result.filePath).toLowerCase();
  res.writeHead(200, {
    'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
    'Cache-Control': 'no-store',
  });

  if (req.method === 'HEAD') {
    res.end();
    return;
  }

  fs.createReadStream(result.filePath)
    .on('error', () => {
      if (!res.headersSent) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
      }
      res.end('Internal Server Error');
    })
    .pipe(res);
});

const maxRetries = opts.portExplicit ? 0 : 20;
const boundPort = await listenWithRetry(server, opts.port, maxRetries);
const baseUrl = `http://127.0.0.1:${boundPort}`;
const targetPath = opts.slug ? `/${opts.slug}/` : '/';
const targetUrl = `${baseUrl}${targetPath}${opts.hideSubject ? '?hideSubject=1' : ''}`;

console.log(`Serving ${ROOT}`);
console.log(`Preview URL: ${targetUrl}`);
if (dioramas.length) {
  console.log('\nScenes:');
  for (const slug of dioramas) {
    console.log(`  - ${baseUrl}/${slug}/`);
  }
}
console.log('\nPress Ctrl+C to stop.');

if (opts.open) {
  openBrowser(targetUrl);
}

function shutdown() {
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 500).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
