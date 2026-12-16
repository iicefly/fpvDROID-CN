// fpvDROID desktop main process.
//
// The WASM build needs cross-origin isolation (COOP/COEP) for pthreads +
// SharedArrayBuffer, and a secure localhost context for WebUSB. We serve the
// built site over a local static HTTP server and force the isolation headers
// on every response, mirroring web/serve.mjs.
import { app, BrowserWindow, session } from 'electron';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));
// Where the built site lives:
//   - dev: ../../build/web/site (repo build output; main.js lives in
//     desktop/electron, so climb two levels to the repo root)
//   - packaged: extraResources copies the site into Resources/renderer,
//     which sits next to app.asar in Electron's resourcesPath.
const siteDev = resolve(here, '../../build/web/site');
const sitePacked = resolve(process.resourcesPath, 'renderer');
const root = existsSync(sitePacked) ? sitePacked : siteDev;

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.wasm': 'application/wasm',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

let server;
function startStaticServer() {
  return new Promise((resolvePromise) => {
    server = createServer(async (req, res) => {
      const path = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
      const file = join(root, path.endsWith('/') ? path + 'index.html' : path);
      if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
      try {
        const body = await readFile(file);
        res.writeHead(200, {
          'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream',
          // Cross-origin isolation: required for SharedArrayBuffer / pthreads.
          'Cross-Origin-Opener-Policy': 'same-origin',
          'Cross-Origin-Embedder-Policy': 'require-corp',
          'Cache-Control': 'no-store',
        });
        res.end(body);
      } catch {
        res.writeHead(404).end('not found');
      }
    });
    // Pick a free ephemeral port; 127.0.0.1 is a secure context for WebUSB.
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolvePromise(port);
    });
  });
}

function applyIsolationHeaders(win) {
  // Belt-and-suspenders: also set COOP/COEP on the session response, so the
  // page and any subframe/worker are isolated even if the static server missed
  // a path.
  const ses = win.webContents.session;
  ses.webRequest.onHeadersReceived((details, cb) => {
    const headers = details.responseHeaders || {};
    headers['Cross-Origin-Opener-Policy'] = ['same-origin'];
    headers['Cross-Origin-Embedder-Policy'] = ['require-corp'];
    cb({ responseHeaders: headers });
  });
}

async function createWindow() {
  const port = await startStaticServer();
  const win = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 1024,
    minHeight: 700,
    title: 'fpvDROID',
    backgroundColor: '#0f1417',
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(here, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      // Allow the renderer to enumerate/claim the USB adapter over WebUSB.
      enableBlinkFeatures: 'WebUSB',
    },
  });
  applyIsolationHeaders(win);
  win.loadURL(`http://127.0.0.1:${port}/`);
  win.webContents.on('did-fail-load', () => win.loadURL(`http://127.0.0.1:${port}/`));
}

app.whenReady().then(async () => {
  await createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (server) server.close();
  if (process.platform !== 'darwin') app.quit();
});
