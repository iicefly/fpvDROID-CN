// fpvDROID desktop main process.
//
// The WASM build needs cross-origin isolation (COOP/COEP) for pthreads +
// SharedArrayBuffer, and a secure localhost context for WebUSB. We serve the
// built site over a local static HTTP server and force the isolation headers
// on every response, mirroring web/serve.mjs.
import { app, BrowserWindow, session } from 'electron';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { existsSync, writeFileSync, mkdirSync } from 'node:fs';
import { extname, join, normalize, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = fileURLToPath(new URL('.', import.meta.url));

// Where the built site lives. We probe several candidate roots in priority
// order and pick the first that actually contains index.html. This guards
// against platform-specific differences in how resourcesPath / getAppPath()
// resolve on packaged Windows builds.
const siteDev = resolve(here, '../../build/web/site');
const candidateRoots = [
  resolve(process.resourcesPath || '', 'renderer'),
  resolve(app.getAppPath(), 'renderer'),
  resolve(dirname(app.getAppPath()), 'renderer'),
  resolve(here, 'renderer'),
  siteDev,
];

const probe = candidateRoots.map((c) => {
  const hasDir = existsSync(c);
  const hasIndex = hasDir && existsSync(join(c, 'index.html'));
  return { candidate: c, hasDir, hasIndex };
});

const picked = probe.find((p) => p.hasIndex);
const root = picked ? picked.candidate : candidateRoots[0];

// Persistent diagnostic log, written to the app's userData dir so a packaged
// build that fails to serve can be inspected from disk.
const diag = {
  platform: process.platform,
  packaged: app.isPackaged,
  resourcesPath: process.resourcesPath,
  appPath: app.getAppPath(),
  here,
  probes: probe,
  root,
  events: [],
};
function logDiag(msg) {
  diag.events.push(msg);
  // eslint-disable-next-line no-console
  console.log('[shell]', msg);
}
logDiag(`root=${root} packaged=${app.isPackaged} resourcesPath=${process.resourcesPath}`);
for (const p of probe) {
  logDiag(`probe dir=${p.hasDir} index=${p.hasIndex} ${p.candidate}`);
}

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

// Supported adapters, mirrored from web/site/app.js ADAPTERS. Electron's
// WebUSB does not show Chrome's built-in chooser popup: the renderer's
// navigator.usb.requestDevice() surfaces a Session `select-usb-device` event
// that the main process must resolve by passing a deviceId back. We also
// pre-grant these known adapters so getDevices() can return them without a
// chooser, and allow the `usb` permission for our localhost origin.
const USB_ADAPTERS = [
  { vendorId: 0x2357, productId: 0x0115 }, // Archer T4U v3
  { vendorId: 0x2357, productId: 0x012d }, // Archer T3U
  { vendorId: 0x2357, productId: 0x0138 }, // Archer T3U Plus
  { vendorId: 0x0bda, productId: 0xb812 }, // RTL8822B (8812BU)
];

function adapterMatches(device) {
  return USB_ADAPTERS.some(
    (a) => a.vendorId === device.vendorId && a.productId === device.productId
  );
}

function diagnosticPage(url, file, err) {
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const rows = diag.probes.map((p) =>
    `<tr><td>${p.hasIndex ? '✔' : '✘'}</td><td>${esc(p.candidate)}</td><td>dir=${p.hasDir} index=${p.hasIndex}</td></tr>`
  ).join('');
  return `<!doctype html><html lang="zh"><head><meta charset="utf-8"><title>fpvDROID 启动诊断</title>
<style>body{background:#0f1417;color:#e6edf3;font-family:system-ui,sans-serif;padding:24px;line-height:1.6}
code,td{font-family:ui-monospace,monospace;font-size:13px}table{border-collapse:collapse}td,th{border:1px solid #30363d;padding:6px 10px}
.warn{color:#f0883e}.muted{color:#8b949e}</style></head><body>
<h2>fpvDROID 界面资源未能加载</h2>
<p class="warn">请求 <code>${esc(url)}</code> 读取 <code>${esc(file)}</code> 失败：${esc(err && err.message)}</p>
<p>平台 <code>${esc(diag.platform)}</code> · 已打包 <code>${esc(diag.packaged)}</code> · 进程路径 <code>${esc(diag.resourcesPath)}</code></p>
<p>应用路径 <code>${esc(diag.appPath)}</code> · 主进程目录 <code>${esc(diag.here)}</code></p>
<p>选中站点根目录：<code>${esc(diag.root)}</code></p>
<table><tr><th>命中</th><th>候选目录</th><th>状态</th></tr>${rows}</table>
<h3>事件日志</h3><pre class="muted">${esc(diag.events.join('\n'))}</pre>
<p class="muted">请把本页面截图，或把用户数据目录下的 <code>shell-debug.log</code> 一并反馈。</p>
</body></html>`;
}

function saveDiag() {
  try {
    const dir = app.getPath('userData');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'shell-debug.log'), JSON.stringify(diag, null, 2));
  } catch {
    // 诊断落盘失败不阻断主流程
  }
}

process.on('uncaughtException', (err) => {
  diag.events.push(`uncaughtException: ${err && err.stack ? err.stack : err}`);
  saveDiag();
  // eslint-disable-next-line no-console
  console.error('[shell] uncaughtException', err);
});

function applyUsbPolicy(ses) {
  // Allow the `usb` permission check for this app's origin.
  ses.setPermissionCheckHandler((webContents, permission) => permission === 'usb');
  // Pre-authorize known adapters so getDevices() lists them up front.
  ses.setDevicePermissionHandler((details) => {
    if (details.deviceType !== 'usb' || !details.device) return false;
    return adapterMatches(details.device);
  });
  // Resolve requestDevice() by picking the first matching adapter.
  ses.on('select-usb-device', (event, details, callback) => {
    event.preventDefault();
    const list = details.deviceList || [];
    // eslint-disable-next-line no-console
    console.log('[webusb] select-usb-device, enumerated:', list.map((d) => `${d.vendorId.toString(16)}:${d.productId.toString(16)} ${d.productName || ''}`));
    const match = list.find(adapterMatches);
    callback(match ? match.deviceId : undefined);
  });
}

let server;
function startStaticServer() {
  return new Promise((resolvePromise) => {
    server = createServer(async (req, res) => {
      const rawPath = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
      // 统一按正斜杠判断，兼容 Windows 下 normalize 产生的反斜杠目录
      const rel = rawPath.replace(/\\/g, '/');
      const isDir = rel === '' || rel === '/' || rel.endsWith('/');
      const file = isDir ? join(root, rel, 'index.html') : join(root, rel);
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
      } catch (e) {
        logDiag(`404 ${file} :: ${e && e.message}`);
        saveDiag();
        res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(diagnosticPage(req.url, file, e));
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
  applyUsbPolicy(win.webContents.session);
  win.loadURL(`http://127.0.0.1:${port}/`);
  win.webContents.on('did-fail-load', () => win.loadURL(`http://127.0.0.1:${port}/`));
}

app.whenReady().then(async () => {
  saveDiag();
  await createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (server) server.close();
  if (process.platform !== 'darwin') app.quit();
});
