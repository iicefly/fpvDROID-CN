// fpvDROID web: the page. The radio and decoder run in worker.js (fpvdroid.wasm, native/radio); this file is the
// start card, the video canvas, the OSD pill, the corner buttons, the settings and guide dialogs, ?debug.
import { BUILD } from './build.js';

const $ = (id) => document.getElementById(id);
const DEBUG = new URLSearchParams(location.search).has('debug');
const ADAPTERS = [0x0115, 0x012d, 0x0138].map((productId) => ({ vendorId: 0x2357, productId })) // T4U v3, T3U, T3U Plus
  .concat({ vendorId: 0x0bda, productId: 0xb812 }); // 8812BU
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const now = () => performance.timeOrigin + performance.now(); // epoch ms, the clock the wasm side stamps with

// ---- remembered on this machine (best effort) ----
const store = {
  get(k, d) {
    try {
      const v = localStorage.getItem(`fpvdroid.${k}`);
      return v == null ? d : JSON.parse(v);
    } catch {
      return d;
    }
  },
  set(k, v) {
    try {
      localStorage.setItem(`fpvdroid.${k}`, JSON.stringify(v));
    } catch {}
  },
};

// ---- IndexedDB: 存不可序列化的句柄（如录像目录 FileSystemDirectoryHandle）----
function idbOpen() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open('fpvdroid', 1);
    req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains('kv')) req.result.createObjectStore('kv'); };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function idbGet(k) {
  const db = await idbOpen();
  return new Promise((resolve, reject) => {
    const t = db.transaction('kv', 'readonly').objectStore('kv').get(k);
    t.onsuccess = () => resolve(t.result);
    t.onerror = () => reject(t.error);
  });
}
async function idbSet(k, v) {
  const db = await idbOpen();
  return new Promise((resolve, reject) => {
    const t = db.transaction('kv', 'readwrite').objectStore('kv').put(v, k);
    t.onsuccess = () => resolve();
    t.onerror = () => reject(t.error);
  });
}

// ---- View: layout (aspect / fit / scale / goggles / offsets / brightness) ----
const view = {
  aspect: store.get('view.aspect', '4:3'),
  fit: store.get('view.fit', 'fit'),
  scale: store.get('view.scale', 1),
  goggles: store.get('view.goggles', false),
  gogglesScale: store.get('view.gogglesScale', 1),
  eye: store.get('view.eye', 0),
  eyeX: store.get('view.eyeX', 0),
  eyeY: store.get('view.eyeY', 0),
  brightnessSet: store.get('view.brightnessSet', false),
  brightness: store.get('view.brightness', 1),
};
const videoEl = $('video'), stageEl = $('stage');
function applyView() {
  stageEl.classList.toggle('goggles', view.goggles);
  const [aw, ah] = view.aspect.split(':').map(Number);
  const ar = aw / ah;
  const vw = view.goggles ? '50vw' : '100vw', vh = '100vh';
  let w, h;
  if (view.fit === 'stretch') { w = vw; h = vh; }
  else if (view.fit === 'crop') { w = vw; h = vh; }
  else { w = `min(${vw}, calc(${vh} * ${ar}))`; h = `min(${vh}, calc(${vw} / ${ar}))`; }
  videoEl.style.width = w; videoEl.style.height = h;
  videoEl.style.objectFit = view.fit === 'crop' ? 'cover' : view.fit === 'stretch' ? 'fill' : 'contain';
  // Android: goggles use their own size (gogglesScale) in place of the ordinary scale
  const s = view.goggles ? view.gogglesScale : view.scale;
  // Android Goggles: eyeShift 瞳距(±0.08 宽), offsetX 左右(±0.1 宽), offsetY 上下(±0.2 高)
  const tx = view.goggles ? `${view.eye * 50 + view.eyeX * 100}%` : '-50%';
  const ty = view.goggles ? `${view.eyeY * 100}%` : '-50%';
  videoEl.style.transform = `translate(${tx}, ${ty}) scale(${s})`;
  if (view.goggles) videoEl.style.left = '25%';
  else videoEl.style.left = '50%';
  // brightness: Web 端只能调画面亮度（不能覆写系统屏显亮度）；自动 = 不做滤镜
  const b = view.brightnessSet ? view.brightness : 1;
  videoEl.style.filter = `brightness(${b})`;
}
function segBind(id, key, opts) {
  const el = $(id);
  el.querySelectorAll('button').forEach((b) => {
    b.classList.toggle('on', b.dataset.v === view[key]);
    b.onclick = () => { view[key] = b.dataset.v; store.set(`view.${key}`, view[key]);
      el.querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b)); applyView(); };
  });
}
segBind('view-aspect', 'aspect');
segBind('view-fit', 'fit');
$('view-scale').oninput = (e) => {
  view.scale = Number(e.target.value); store.set('view.scale', view.scale);
  $('view-scale-val').textContent = `${view.scale.toFixed(2)}×`; applyView();
};
// 眼镜三行：瞳距 / 水平偏移 / 垂直偏移，随双目开关显隐；眼镜下改用独立缩放行，普通缩放行收起
function syncEyeRows() {
  const on = view.goggles;
  $('eye-spacing-row').hidden = !on;
  $('eye-x-row').hidden = !on;
  $('eye-y-row').hidden = !on;
  $('g-scale-row').hidden = !on;
  $('view-scale').closest('.opt-row').hidden = on;
}
$('view-goggles').onchange = (e) => {
  view.goggles = e.target.checked; store.set('view.goggles', view.goggles);
  syncEyeRows(); applyView();
};
$('view-g-scale').oninput = (e) => {
  view.gogglesScale = Number(e.target.value); store.set('view.gogglesScale', view.gogglesScale);
  $('view-g-scale-val').textContent = `${view.gogglesScale.toFixed(2)}×`; applyView();
};
$('view-eye').oninput = (e) => {
  view.eye = Number(e.target.value); store.set('view.eye', view.eye);
  $('view-eye-val').textContent = view.eye.toFixed(2); applyView();
};
$('view-eye-x').oninput = (e) => {
  view.eyeX = Number(e.target.value); store.set('view.eyeX', view.eyeX);
  $('view-eye-x-val').textContent = view.eyeX.toFixed(2); applyView();
};
$('view-eye-y').oninput = (e) => {
  view.eyeY = Number(e.target.value); store.set('view.eyeY', view.eyeY);
  $('view-eye-y-val').textContent = view.eyeY.toFixed(2); applyView();
};
// 亮度：自动 / 手动，手动才显示滑杆
function syncBrightnessRow() {
  $('brightness-row').hidden = !view.brightnessSet;
}
document.querySelectorAll('#view-brightness-mode button').forEach((b) => {
  b.classList.toggle('on', (b.dataset.v === 'set') === view.brightnessSet);
  b.onclick = () => {
    view.brightnessSet = b.dataset.v === 'set';
    store.set('view.brightnessSet', view.brightnessSet);
    document.querySelectorAll('#view-brightness-mode button').forEach((x) => x.classList.toggle('on', x === b));
    syncBrightnessRow(); applyView();
  };
});
$('view-brightness').oninput = (e) => {
  view.brightness = Number(e.target.value); store.set('view.brightness', view.brightness);
  $('view-brightness-val').textContent = `${Math.round(view.brightness * 100)}%`; applyView();
};
// restore stored controls
$('view-scale').value = view.scale; $('view-scale-val').textContent = `${view.scale.toFixed(2)}×`;
$('view-g-scale').value = view.gogglesScale; $('view-g-scale-val').textContent = `${view.gogglesScale.toFixed(2)}×`;
$('view-goggles').checked = view.goggles; syncEyeRows();
$('view-eye').value = view.eye; $('view-eye-val').textContent = view.eye.toFixed(2);
$('view-eye-x').value = view.eyeX; $('view-eye-x-val').textContent = view.eyeX.toFixed(2);
$('view-eye-y').value = view.eyeY; $('view-eye-y-val').textContent = view.eyeY.toFixed(2);
$('view-brightness').value = view.brightness; $('view-brightness-val').textContent = `${Math.round(view.brightness * 100)}%`;
syncBrightnessRow();
applyView();

// ---- Picture: comb / smooth / strips + HDZero OSD / bad-block concealment ----
const pic = {
  comb: store.get('pic.comb', true),
  smooth: store.get('pic.smooth', true),
  strips: store.get('pic.strips', false),
  hdzOsd: store.get('pic.hdzOsd', true),
  hdzHide: store.get('pic.hdzHide', true),
};
function pushPicture() {
  if (preview) return;
  cmd(`picture ${pic.comb ? 1 : 0} ${pic.smooth ? 1 : 0} ${pic.strips ? 1 : 0}`);
  cmd(`hdz ${pic.hdzOsd ? 1 : 0} ${pic.hdzHide ? 1 : 0}`);
}
function picBind(id, key) {
  const el = $(id);
  el.checked = pic[key];
  el.onchange = () => { pic[key] = el.checked; store.set(`pic.${key}`, pic[key]); pushPicture(); };
}
picBind('pic-comb', 'comb');
picBind('pic-smooth', 'smooth');
picBind('pic-strips', 'strips');
picBind('pic-hdz-osd', 'hdzOsd');
picBind('pic-hdz-hide', 'hdzHide');

// ---- preview tile (docked in the rail) + status line (Android-style) ----
const prevCtx = $('preview').getContext('2d');
function paintPreview() {
  if ($('settings').hidden) return;
  if (pendingFrame || videoEl.width > 1) {
    prevCtx.drawImage(videoEl, 0, 0, $('preview').width, $('preview').height);
  }
}
function renderStatusLine(s) {
  const line = $('status-line');
  const dot = $('status-dot'), title = $('status-title'), detail = $('status-detail');
  if ($('settings').hidden) { line.hidden = true; return; }
  line.hidden = false;
  const mode = s?.mode || (preview ? 'preview' : 'idle');
  const watching = mode === 'watch';
  dot.className = 'dot' + (s?.rx_state === 'error' ? ' err' : watching || mode === 'scan' || mode === 'sweep' ? ' on' : '');
  title.textContent = watching ? `${$('osd-ch').textContent} · ${$('osd-mhz').textContent}` : (preview ? '预览模式' : 'fpvDROID-BY XYY增补和汉化');
  const parts = [];
  if (watching) {
    if (s?.video?.std) parts.push(s.video.std);
    if (s?.snr_db != null) parts.push(`${Math.round(s.snr_db)} dB`);
    if (s?.video?.fps) parts.push(`${Math.round(s.video.fps)} fps`);
    if (s?.usb3 != null) parts.push(s.usb3 ? 'USB 3' : 'USB 2');
    if (latencyMs != null) parts.push(`${Math.round(latencyMs)} ms`);
  }
  if (mode === 'scan') parts.push('扫描中');
  if (mode === 'sweep') parts.push('扫频中');
  detail.textContent = parts.join('  · ');
}

// ---- DVR: record the current canvas to a WebM download ----
let dvrRecorder = null, dvrChunks = [], dvrStartedAt = 0, dvrTimer = null;
// 码率档位（bps），对齐 Android DvrFormat 省流/均衡/高清三档；Web 端走浏览器 VP8/VP9，无硬件编码选型
const DVR_BITRATE = { low: 4_000_000, balanced: 8_000_000, best: 14_000_000 };
const DVR_CUSTOM_MIN = 500_000, DVR_CUSTOM_MAX = 25_000_000;
const dvr = {
  auto: store.get('dvr.auto', false),
  quality: store.get('dvr.quality', 'balanced'),
  customBps: store.get('dvr.customBps', 6_000_000),
};
function dvrBps() { return dvr.quality === 'custom' ? dvr.customBps : DVR_BITRATE[dvr.quality] || DVR_BITRATE.balanced; }
function dvrTick() {
  const s = Math.floor((performance.now() - dvrStartedAt) / 1000);
  $('dvr-time').textContent = `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}
// ---- 录像保存目录：File System Access API 直写本地文件夹，句柄存 IndexedDB；不支持时回退浏览器下载 ----
const dirPickerSupported = typeof window.showDirectoryPicker === 'function';
let dvrDirHandle = null;
function syncDirLabel() {
  $('dvr-dir-name').textContent = dvrDirHandle ? dvrDirHandle.name : '未设置（使用下载目录）';
}
async function restoreDir() {
  try { dvrDirHandle = await idbGet('dvr.dir') || null; } catch { dvrDirHandle = null; }
  syncDirLabel();
}
function dirGranted() {
  try { return !!dvrDirHandle && dvrDirHandle.queryPermission({ mode: 'readwrite' }) === 'granted'; }
  catch { return false; }
}
async function pickDir() {
  if (!dirPickerSupported) { $('dvr-state').textContent = '当前浏览器不支持选择目录'; return; }
  try {
    const h = await showDirectoryPicker({ mode: 'readwrite' });
    dvrDirHandle = h;
    try { await idbSet('dvr.dir', h); } catch {}
    syncDirLabel();
  } catch { /* 用户取消选择，保持原目录 */ }
}
async function writeWebmToDir(blob, name) {
  if (!dirGranted()) return false;
  const fh = await dvrDirHandle.getFileHandle(name, { create: true });
  const w = await fh.createWritable();
  await w.write(blob);
  await w.close();
  return true;
}
function downloadWebm(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
function dvrStart() {
  if (preview) { $('dvr-state').textContent = '预览态不可录制'; return; }
  const stream = videoEl.captureStream(30);
  const mime = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'].find((m) => MediaRecorder.isTypeSupported(m));
  if (!mime) { $('dvr-state').textContent = '浏览器不支持录制'; return; }
  dvrChunks = [];
  dvrRecorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: dvrBps() });
  dvrRecorder.ondataavailable = (e) => { if (e.data.size) dvrChunks.push(e.data); };
  dvrRecorder.onstop = async () => {
    const blob = new Blob(dvrChunks, { type: 'video/webm' });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const name = `${stamp}.webm`;
    let saved = false;
    try { saved = await writeWebmToDir(blob, name); } catch { saved = false; }
    if (!saved) downloadWebm(blob, name);
    $('dvr-state').textContent = saved ? `已保存到文件夹` : '已保存下载';
  };
  dvrRecorder.start(250);
  dvrStartedAt = performance.now();
  dvrTimer = setInterval(dvrTick, 500);
  $('dvr-state').textContent = '录制中';
  $('dvr-toggle').textContent = '停止录制';
}
function dvrStop() {
  if (dvrRecorder && dvrRecorder.state !== 'inactive') dvrRecorder.stop();
  dvrRecorder = null;
  clearInterval(dvrTimer);
  $('dvr-state').textContent = '保存中…';
  $('dvr-toggle').textContent = '开始录制';
}
// 自动录像：画面锁定起录；丢帧/失锁后停存（对齐 Android autoRecord 的锁定起录、淡出停存）
function dvrAutoOnStatus(s) {
  if (!dvr.auto || preview) return;
  const locked = s?.video?.locked && s.mode === 'watch';
  if (locked && !dvrRecorder) dvrStart();
  else if (!locked && dvrRecorder) dvrStop();
}
$('dvr-toggle').onclick = () => (dvrRecorder ? dvrStop() : dvrStart());
$('dvr-dir-btn').onclick = pickDir;
$('dvr-auto').onchange = () => {
  dvr.auto = $('dvr-auto').checked;
  store.set('dvr.auto', dvr.auto);
  if (!dvr.auto && dvrRecorder) dvrStop();   // 关闭自动后不强制手动停录，仅清自动联动
};
function syncDvrQuality() {
  document.querySelectorAll('#dvr-quality button').forEach((b) => {
    b.classList.toggle('on', b.dataset.v === dvr.quality);
    if (b.dataset.v === 'custom') b.textContent = `自定义 · ${(dvr.customBps / 1e6).toFixed(1)} Mb/s`;
  });
}
// 自定义码率弹窗：校验正的 Mb/s，非法则留在弹窗内提示；“使用均衡”直接回落均衡档
const bitrateDlg = $('bitrate-dialog');
function openBitrateDialog() {
  $('bitrate-input').value = (dvr.customBps / 1e6).toFixed(1);
  $('bitrate-error').hidden = true;
  bitrateDlg.hidden = false;
  $('bitrate-input').focus();
}
function closeBitrateDialog() { bitrateDlg.hidden = true; }
function parseCustomBps(text) {
  const t = String(text).trim().replace(',', '.');
  if (!/^\d+(\.\d+)?$/.test(t)) return null;
  const v = Number(t);
  if (!Number.isFinite(v) || v <= 0) return null;
  return Math.round(v * 1e6);
}
$('dvr-quality').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-v]');
  if (!b) return;
  if (b.dataset.v === 'custom') { openBitrateDialog(); return; }
  dvr.quality = b.dataset.v;
  store.set('dvr.quality', dvr.quality);
  syncDvrQuality();
});
$('bitrate-save').onclick = () => {
  const bps = parseCustomBps($('bitrate-input').value);
  if (bps == null || bps < DVR_CUSTOM_MIN || bps > DVR_CUSTOM_MAX) {
    $('bitrate-error').hidden = false;
    $('bitrate-error').textContent = '请输入正的码率（Mb/s，0.5–25）';
    return;
  }
  dvr.customBps = bps; dvr.quality = 'custom';
  store.set('dvr.customBps', bps); store.set('dvr.quality', 'custom');
  syncDvrQuality(); closeBitrateDialog();
};
$('bitrate-cancel').onclick = closeBitrateDialog;
$('bitrate-x').onclick = closeBitrateDialog;
$('bitrate-balanced').onclick = () => {
  dvr.quality = 'balanced'; store.set('dvr.quality', 'balanced');
  syncDvrQuality(); closeBitrateDialog();
};
bitrateDlg.addEventListener('pointerdown', (e) => { if (e.target === bitrateDlg) closeBitrateDialog(); });
syncDvrQuality();
$('dvr-auto').checked = dvr.auto;
restoreDir();

// ---- standard analog channels (native/dsp/spectrum.cpp fpv_channels / nearest_channel) ----
const CHANNELS = {
  A: [5865, 5845, 5825, 5805, 5785, 5765, 5745, 5725], B: [5733, 5752, 5771, 5790, 5809, 5828, 5847, 5866],
  E: [5705, 5685, 5665, 5645, 5885, 5905, 5925, 5945], F: [5740, 5760, 5780, 5800, 5820, 5840, 5860, 5880],
  R: [5658, 5695, 5732, 5769, 5806, 5843, 5880, 5917], L: [5362, 5399, 5436, 5473, 5510, 5547, 5584, 5621],
};
function channelName(mhz) {
  let best = '', bd = 6;
  for (const band of 'RFABEL') // Raceband first on ties
    CHANNELS[band].forEach((f, i) => {
      if (Math.abs(f - mhz) < bd - 0.01) {
        bd = Math.abs(f - mhz);
        best = band + (i + 1);
      }
    });
  return best;
}

// ---- the worker ----
let worker = null;
let moduleReady = false;
const waiting = new Map(); // command name -> resolve(reply)
function ensureWorker() {
  if (worker) return;
  worker = new Worker('./worker.js', { type: 'module' });
  worker.onmessage = ({ data: m }) => {
    if (m.t === 'frame') onFrame(m);
    else if (m.t === 'ev') {
      const e = JSON.parse(m.json);
      if (e.ev === 'status') onStatus(e);
      else if (e.ev === 'spectrum') onSpectrum(JSON.parse(e.json));
      else if (e.ev === 'reply') {
        log(`< ${e.cmd}: ${e.text}`);
        waiting.get(e.cmd)?.(e);
        waiting.delete(e.cmd);
      }
    } else if (m.t === 'log') log(m.text);
    else if (m.t === 'ready') moduleReady = true;
    else if (m.t === 'fatal') fail(`接收器无法在当前浏览器中启动（${m.msg}）。`);
  };
}
function cmd(text) {
  ensureWorker();
  const op = text.split(' ')[0];
  log(`> ${text}`);
  return new Promise((resolve) => {
    waiting.set(op, resolve);
    worker.postMessage({ t: 'cmd', text });
  });
}
async function untilReady() {
  for (let i = 0; i < 300 && !moduleReady; i++) await sleep(100);
  if (!moduleReady) throw new Error('接收器未能启动');
}

// ---- video ----
const stage = $('stage');
const canvas = $('video');
const ctx = canvas.getContext('2d', { alpha: false, desynchronized: true });
let pendingFrame = null, lastFrameAt = 0, latencies = [], latencyMs = null, painted = 0;
function onFrame(m) {
  if (!pendingFrame) requestAnimationFrame(paint);
  pendingFrame = m;
}
function paint() {
  const m = pendingFrame;
  pendingFrame = null;
  try {
    if (canvas.width !== m.w || canvas.height !== m.h) {
      canvas.width = m.w;
      canvas.height = m.h;
    }
    ctx.putImageData(new ImageData(new Uint8ClampedArray(m.buf), m.w, m.h), 0, 0);
    paintPreview();
    latencies.push(now() - m.ts);
    lastFrameAt = performance.now();
    painted++;
  } finally {
    worker?.postMessage({ t: 'ack' });
  }
}
// a frozen last frame must never pass for live video
setInterval(() => {
  const stale = phase === 'watching' && performance.now() - lastFrameAt > 500;
  stage.classList.toggle('stale', stale);
  $('nopic').hidden = !stale;
  if (stale) $('nopic').textContent = last?.mode === 'scan' ? '正在扫描…' : '无画面';
}, 100);

// ---- phases: start card -> connecting -> scanning -> watching; preview = browse UI without hardware ----
let phase = 'start';
let switching = false; // the USB 3 switch: the adapter disconnects on purpose
let scanFrom = null;   // 'card' | 'settings' while a scan runs
let last = null;       // the latest status
let preview = false;   // true: entered the UI without a receiver, no WASM/USB commands
// 信道页观看系统：模拟（analog）或 HDZero（hdzero）；band 为当前频段
const ch = { system: store.get('ch.system', 'analog'), band: store.get('ch.band', 'R') };
function setPhase(p) {
  phase = p;
  const watching = p === 'watching';
  stage.classList.toggle('watching', watching);
  $('card').hidden = watching;
  $('gear').hidden = !watching;
  showOsd(watching && !store.get('osdHidden', false));
  if (!watching) $('osd-show').hidden = true;
}
// Demo channels shown in the settings list while browsing without an adapter.
const DEMO_PILOTS = [
  { mhz: 5865, name: 'A1', std: 'NTSC', snr: 28 },
  { mhz: 5769, name: 'R4', std: 'NTSC', snr: 22 },
  { mhz: 5806, name: 'R5', std: 'PAL', snr: 16 },
  { mhz: 5733, name: 'B1', std: 'NTSC', snr: 11 },
];
function card(text, { busy = false, connect = false, rescan = false, help = connect, browse = false } = {}) {
  setPhase(phase === 'watching' ? 'start' : phase);
  $('card').hidden = false;
  $('card-text').textContent = text;
  $('connect').hidden = !connect;
  $('browse').hidden = !browse;
  $('rescan').hidden = !rescan;
  $('card-help').hidden = !help;
  $('card-progress').hidden = !busy;
}
function progress(el, frac, text) {
  el.hidden = false;
  el.firstElementChild.style.width = `${Math.round(frac * 100)}%`;
  el.lastElementChild.textContent = text;
}
function fail(text, { guide = false } = {}) {
  phase = 'start';
  preview = false;
  dvrStop();
  setPhase('start');
  card(text, { connect: !!navigator.usb, browse: true, help: true });
  if (guide) $('guide-link').textContent = '驱动设置（Windows）';
}

async function pairedAdapters() {
  const ds = navigator.usb ? await navigator.usb.getDevices() : [];
  return ds.filter((d) => ADAPTERS.some((a) => a.vendorId === d.vendorId && a.productId === d.productId));
}
function waitForAdapter(ms) {
  return new Promise((resolve) => {
    const t = setTimeout(() => done(false), ms);
    const on = (e) => ADAPTERS.some((a) => a.productId === e.device.productId) && done(true);
    function done(v) {
      clearTimeout(t);
      navigator.usb.removeEventListener('connect', on);
      resolve(v);
    }
    navigator.usb.addEventListener('connect', on);
  });
}

async function connect(fromClick) {
  if (preview) return; // browsing UI without hardware; leave preview first to connect
  ensureWorker();
  try {
    if (!(await pairedAdapters()).length) {
      if (!fromClick) return;
      try {
        await navigator.usb.requestDevice({ filters: ADAPTERS });
      } catch (e) {
        if (e.name === 'NotFoundError') {
          phase = 'start';
          return card('未选择网卡。请插上网卡后点击“连接”。', { connect: true });
        }
        throw e;
      }
    }
    phase = 'connecting';
    card('正在启动接收器…', { busy: true });
    progress($('card-progress'), 0.1, '');
    await untilReady();
    switching = true;
    const sw = await cmd('usb3');
    if (sw.text.startsWith('Requested')) {
      card('正在将网卡切换到 USB 3…', { busy: true });
      progress($('card-progress'), 0.25, '');
      const back = await waitForAdapter(8000);
      if (!back || !(await pairedAdapters()).length) {
        switching = false;
        phase = 'start';
        return card('网卡已以 USB 3 模式重启。请点击“连接”并再次选择它。', { connect: true });
      }
      await sleep(300);
    }
    switching = false;
    card('正在启动无线电…', { busy: true });
    progress($('card-progress'), 0.45, '');
    const op = await cmd('open');
    if (!op.ok) {
      const access = /access|claim|busy|LIBUSB_ERROR|permission|denied/i.test(op.text);
      return fail(access
        ? '无法打开网卡。请关闭其他正在使用它的程序或标签页；Windows 下请先完成驱动设置。'
        : `无法启动网卡：${op.text}`, { guide: access });
    }
    if (op.text === 'USB 2') {
      await cmd('close');
      return fail('网卡运行在 USB 2 模式，速率过低。请拔出后插到 USB 3 接口（通常为蓝色）。');
    }
    startScan('card', store.get('lastMhz', 0));
  } catch (e) {
    switching = false;
    fail(`连接失败：${e.message ?? e}`);
  }
}

function startScan(from, preferMhz = 0) {
  if (preview) return; // demo list: scan needs the adapter
  scanFrom = from;
  if (from === 'card') {
    phase = 'scanning';
    card('正在扫描图传信号…', { busy: true });
  }
  $('scan').disabled = true;
  cmd(preferMhz ? `scan ${preferMhz}` : 'scan');
}

// ---- status (2 Hz) ----
let prevMode = null, snrShown = null;
function onStatus(e) {
  const s = e.st;
  last = { ...s, t: e.t, sent: e.sent, skipped: e.skipped };
  if (latencies.length) {
    latencies.sort((a, b) => a - b);
    latencyMs = latencies[latencies.length >> 1];
    latencies = [];
  } else if (performance.now() - lastFrameAt > 1000) latencyMs = null;
  renderDebug();

  if (phase === 'start' || phase === 'connecting') return (prevMode = s.mode);
  if (s.rx_state === 'lost' || s.rx_state === 'error') {
    cmd('close');
    return fail(s.rx_state === 'lost' ? '网卡已拔出。请重新插好后点击“连接”。'
      : `网卡已停止：${s.rx_error}。点击“连接”重新启动。`);
  }
  if (s.mode === 'scan') {
    const frac = s.scan_steps ? s.scan_step / s.scan_steps : 0;
    const text = `${Math.round(s.freq_hz / 1e6)} MHz · ${s.scan_step} / ${s.scan_steps}`;
    progress(scanFrom === 'settings' ? $('scan-progress') : $('card-progress'), frac, text);
  } else if (prevMode === 'scan') {
    // a scan ended: watching (the preferred / previous / strongest pilot) or nothing found
    $('scan').disabled = false;
    $('scan-progress').hidden = true;
    $('pilots-note').textContent = s.pilots.length
      ? `发现 ${s.pilots.length} 个信号（刚扫描）。点击其中一个即可观看。`
      : '未发现模拟图传。请确认 VTX 已开机后重新扫描。';
    if (s.mode !== 'watch' && phase !== 'watching')
      card('未发现模拟图传。请确认 VTX 已开机后重新扫描。', { rescan: true });
    scanFrom = null;
  }
  if (s.mode === 'watch') {
    if (phase !== 'watching') setPhase('watching');
    const mhz = s.watch_hz / 1e6;
    store.set('lastMhz', Math.round(mhz * 10) / 10);
    $('osd-ch').textContent = channelName(mhz);
    $('osd-mhz').textContent = `${Math.round(mhz)} MHz`;
    const snr = $('osd-snr');
    if (s.snr_db == null) {
      snrShown = null;
      snr.textContent = '–';
      snr.className = '';
    } else {
      snrShown = snrShown == null ? s.snr_db : 0.5 * snrShown + 0.5 * s.snr_db; // ~1 s smoothing
      snr.textContent = Math.round(snrShown);
      snr.className = snrShown >= 25 ? 'good' : snrShown >= 15 ? 'mid' : 'bad';
    }
    $('osd-lat').textContent = latencyMs == null ? '– ms' : `${Math.round(latencyMs)} ms`;
  }
  renderPilots(s);
  keepingUp(s, s.mode === 'watch', performance.now());
  renderSignal(s);
  renderAdvice(s);
  renderStatusLine(s);
  dvrAutoOnStatus(s);
  stopSpectrumOnModeChange();
  prevCtx && paintPreview();
  prevMode = s.mode;
}

// ---- settings: Channels ----
const BAND_LABELS = { A: 'A 组', B: 'B 组', E: 'E 组', F: 'F 组', R: 'Raceband', L: 'Lowband' };
const HDZ_BAND_LABELS = { R: 'Raceband', L: 'Lowband' };
// HDZero 两组信道（对齐原生 kHdzChannels / Android HdzBand），按频率升序：
// Raceband = R1 R2 E1 R3 F1 F2 R4 F4 R5 R6 R7 R8；Lowband = L1–L8。
const HDZ_CHANNELS = {
  R: [
    { name: 'R1', mhz: 5658 }, { name: 'R2', mhz: 5695 }, { name: 'E1', mhz: 5705 },
    { name: 'R3', mhz: 5732 }, { name: 'F1', mhz: 5740 }, { name: 'F2', mhz: 5760 },
    { name: 'R4', mhz: 5769 }, { name: 'F4', mhz: 5800 }, { name: 'R5', mhz: 5806 },
    { name: 'R6', mhz: 5843 }, { name: 'R7', mhz: 5880 }, { name: 'R8', mhz: 5917 },
  ],
  L: CHANNELS.L.map((f, i) => ({ name: `L${i + 1}`, mhz: f })),
};
function channelBands() { return ch.system === 'hdzero' ? ['R', 'L'] : Object.keys(CHANNELS); }
function hdzChannel(mhz) {
  let best = null, bd = 6;
  for (const list of Object.values(HDZ_CHANNELS)) for (const c of list) {
    const d = Math.abs(c.mhz - mhz);
    if (d < bd - 0.01) { bd = d; best = c; }
  }
  return best;
}
function renderBands() {
  const el = $('band-picker');
  const labels = ch.system === 'hdzero' ? HDZ_BAND_LABELS : BAND_LABELS;
  const rows = channelBands().map((b) =>
    `<button data-band="${b}" class="${b === ch.band ? 'on' : ''}" role="tab" aria-selected="${b === ch.band}">${labels[b]}</button>`);
  if (el.dataset.html !== rows.join('')) {
    el.innerHTML = rows.join('');
    el.dataset.html = el.innerHTML;
  }
}
function channelsInBand(b) {
  if (ch.system === 'hdzero') return HDZ_CHANNELS[b] || HDZ_CHANNELS.R;
  return CHANNELS[b].map((mhz, i) => ({ mhz, name: b + (i + 1) }));
}
// 信号在指定频段内的最近邻信道（对齐 Android Channels.nearest，容差 SAME_CHANNEL_MHZ=4 MHz）；超出返回 null
function nearestInBand(mhz, band, maxOff = 4.0) {
  const freqs = CHANNELS[band];
  if (!freqs) return null;
  let best = null, bd = maxOff;
  freqs.forEach((f, i) => {
    const off = Math.abs(f - mhz);
    if (off < bd - 0.01) { bd = off; best = { name: band + (i + 1), mhz: f }; }
  });
  return best;
}
function renderPilots(s) {
  if ($('settings').hidden) return;
  const list = $('pilots');
  const hdz = ch.system === 'hdzero';
  const chan = channelsInBand(ch.band);
  // 归组口径（对齐 Android）：模拟飞行员按其信道名所属频段归类；无名信号取当前频段 4 MHz 内最近邻，
  // 落在其它频段的信号不进入本列表，避免 A 组混入 R5、B 组混入 A1/R4/R5 这类跨频段串扰。
  const found = s.pilots || [];
  const real = found.filter((p) => {
    if (hdz) return true;
    const letter = /^[A-Z]/.test(p.name || '') ? p.name[0] : null;
    if (letter) return letter === ch.band;
    return !!nearestInBand(p.mhz, ch.band);
  });
  const base = preview && hdz ? chan : (real.length ? real : chan);
  const rows = base.map((p) => {
    const on = s.mode === 'watch' && Math.abs(p.mhz * 1e6 - s.watch_hz) < 2e6;
    const hdzRow = p.kind === 'hdzero' || hdz;
    let name = p.name;
    if (!name) name = hdzRow ? hdzChannel(p.mhz)?.name : nearestInBand(p.mhz, ch.band)?.name;
    name = name || `${Math.round(p.mhz)}`;
    const snr = p.snr == null ? '–' : `${Math.round(p.snr)} dB`;
    const std = p.std ? ` · ${p.std}` : '';
    return `<div class="row${on ? ' on' : ''}" data-mhz="${p.mhz}" data-hdz="${hdzRow ? 1 : 0}"><b>${name}</b>` +
      `<span>${Math.round(p.mhz)} MHz<span class="dim">${std}</span></span>` +
      `<span><span class="dim">信噪比</span> ${snr}</span><span class="tag">${on ? '观看中' : ''}</span></div>`;
  }).join('');
  if (list.dataset.html !== rows) {
    list.innerHTML = rows;
    list.dataset.html = rows;
  }
}
// ---- settings: Signal ----
const sig = {
  rate: store.get('sig.rate', '40'),          // 40 | 20 MS/s
  offsetTune: store.get('sig.offsetTune', true),
  blindRepair: store.get('sig.blindRepair', true),
  gainAuto: store.get('sig.gainAuto', true),
  gainDb: store.get('sig.gainDb', 18),
  diversity: store.get('sig.diversity', 'off'),
};
function pushSignal() {
  if (preview) return;
  cmd(`watchrate ${sig.rate === '20' ? 2 : 1}`);
  cmd(`offsettune ${sig.offsetTune ? 1 : 0}`);
  cmd(`blindrepair ${sig.blindRepair ? 1 : 0}`);
  cmd(`gain ${sig.gainAuto ? -1 : sig.gainDb}`);
  cmd(`diversity ${sig.diversity}`);
}
// 20 MS/s 时偏移调谐不可用（流太窄，radio 保持居中），对应 Android offsetRow.setAvailable(rate40)
function syncOffsetRow() {
  const off = sig.rate === '20';
  $('offset-row').classList.toggle('disabled', off);
  $('sig-offset').disabled = off;
}
// 过载判断（对齐 Android KeepingUp）：队列/解码丢块增多或处理线程满载即告警，保持 5 秒；
// 忙时丢块累计到阈值也判为跟不上。
let queuedSeen = 0, heldUntil = 0, overload = false;
function keepingUp(s, watching, now) {
  const queued = (s.dropped || 0) + (s.decode_dropped || 0);
  const load = Math.max(Number(s.dsp_load || 0), Number(s.decode_load || 0));
  if (!watching) { queuedSeen = 0; heldUntil = 0; overload = false; return false; }
  if (queued > queuedSeen || load > 0.95) heldUntil = now + 5000;
  queuedSeen = queued;
  overload = now < heldUntil || (s.late_busy || 0) >= 3;
  return overload;
}
function renderAdvice(s) {
  const el = $('sig-advice');
  if (!el) return;
  if (!overload) { el.hidden = true; return; }
  const hdz = s.kind === 'hdzero';
  let text = hdz ? '手机难以处理 HDZero，请将分集设为最佳或关闭。'
    : '手机算力不足。请关闭梳状滤波或平滑扫描线，或将分集设为最佳或关闭。';
  if (sig.rate === '40') text += '也可将采样率设为 20。';
  el.textContent = text;
  el.classList.toggle('bad', hdz);
  el.hidden = false;
}
function fmtMsps(v) { return v == null ? '–' : `${Number(v).toFixed(0)} MS/s`; }
function renderSignal(s) {
  if ($('settings').hidden) return;
  const ant = s.antennas || {};
  const set = (id, text, cls) => { const el = $(id); if (el) { el.textContent = text; if (cls !== undefined) el.className = cls; } };
  set('sig-msps', s.watch_msps ? `${Number(s.watch_msps).toFixed(0)} MS/s` : (s.fs ? `${Number(s.fs / 1e6).toFixed(0)} MS/s` : '–'));
  set('sig-gain-view', s.gain_db == null ? '–' : `${Math.round(s.gain_db)} dB${s.gain_auto ? '（自动）' : '（手动）'}`);
  set('sig-diversity-view', ant.diversity ? ({ off: '关闭', combine: '合并', best: '最佳' }[ant.diversity] || ant.diversity) : '–');
  set('sig-snr-a', ant.snr_a == null ? '–' : `${Math.round(ant.snr_a)} dB`);
  set('sig-snr-b', ant.snr_b == null ? '–' : `${Math.round(ant.snr_b)} dB`);
  set('sig-dsp', s.dsp_load == null ? '–' : `${Math.round(Number(s.dsp_load) * 100)}%`);
  set('sig-decode', s.decode_load == null ? '–' : `${Math.round(Number(s.decode_load) * 100)}%`);
  set('sig-dropped', s.dropped == null ? '–' : `${s.dropped}（解码丢帧 ${s.decode_dropped ?? 0}）`);
  set('sig-restarts', s.restarts == null ? '–' : `${s.restarts}`);
  set('sig-usb', s.usb3 == null ? '–' : (s.usb3 ? 'USB 3' : 'USB 2'));
  const state = s.rx_state || s.mode || '–';
  const stateText = { lost: '已拔出', error: '错误', idle: '空闲', scan: '扫描中', watch: '观看中', test: '测试中', sweep: '扫频中' }[state] || state;
  set('sig-state', s.fallback ? `${stateText}（已降级 20 MS/s）` : stateText);
  // reflect live values into the controls without fighting the user's drag
  document.querySelectorAll('#sig-rate button').forEach((b) => b.classList.toggle('on', b.dataset.v === sig.rate));
  syncOffsetRow();
  $('sig-offset').checked = sig.offsetTune;
  $('sig-blind').checked = sig.blindRepair;
  $('sig-gain-auto').checked = sig.gainAuto;
  $('gain-row').hidden = sig.gainAuto;
  $('sig-gain').value = sig.gainDb;
  $('sig-gain-val').textContent = sig.gainDb;
  document.querySelectorAll('#sig-diversity button').forEach((b) => b.classList.toggle('on', b.dataset.v === sig.diversity));
}
$('sig-rate').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-v]');
  if (!b) return;
  sig.rate = b.dataset.v;
  store.set('sig.rate', sig.rate);
  document.querySelectorAll('#sig-rate button').forEach((x) => x.classList.toggle('on', x === b));
  syncOffsetRow();
  pushSignal();
});
$('sig-offset').onchange = () => {
  sig.offsetTune = $('sig-offset').checked;
  store.set('sig.offsetTune', sig.offsetTune);
  pushSignal();
};
$('sig-blind').onchange = () => {
  sig.blindRepair = $('sig-blind').checked;
  store.set('sig.blindRepair', sig.blindRepair);
  pushSignal();
};
$('sig-gain-auto').onchange = () => {
  sig.gainAuto = $('sig-gain-auto').checked;
  store.set('sig.gainAuto', sig.gainAuto);
  $('gain-row').hidden = sig.gainAuto;
  pushSignal();
};
$('sig-gain').oninput = (e) => {
  sig.gainDb = Number(e.target.value);
  store.set('sig.gainDb', sig.gainDb);
  $('sig-gain-val').textContent = sig.gainDb;
};
$('sig-gain').onchange = () => pushSignal();
$('sig-diversity').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-v]');
  if (!b) return;
  sig.diversity = b.dataset.v;
  store.set('sig.diversity', sig.diversity);
  document.querySelectorAll('#sig-diversity button').forEach((x) => x.classList.toggle('on', x === b));
  pushSignal();
});
function syncChSystem() {
  document.querySelectorAll('#ch-system button').forEach((b) => b.classList.toggle('on', b.dataset.v === ch.system));
}
$('ch-system').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-v]');
  if (!b) return;
  ch.system = b.dataset.v;
  store.set('ch.system', ch.system);
  if (!channelBands().includes(ch.band)) ch.band = 'R';
  store.set('ch.band', ch.band);
  $('pilots-note').textContent = ch.system === 'hdzero'
    ? 'HDZero 信道：Raceband / Lowband；点击信道即可观看对应 HDZero 图传。'
    : '扫描 5.36–5.95 GHz（A、B、E、F、R、L 频段）寻找模拟图传，约 3 秒。';
  syncChSystem();
  renderBands();
  renderPilots(last || {});
});
syncChSystem();
$('pilots-note').textContent = ch.system === 'hdzero'
  ? 'HDZero 信道：Raceband / Lowband；点击信道即可观看对应 HDZero 图传。'
  : '扫描 5.36–5.95 GHz（A、B、E、F、R、L 频段）寻找模拟图传，约 3 秒。';
$('band-picker').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-band]');
  if (!b) return;
  ch.band = b.dataset.band;
  store.set('ch.band', ch.band);
  renderBands();
  renderPilots(last || {});
});
$('pilots').addEventListener('click', (e) => {
  const row = e.target.closest('.row');
  if (!row) return;
  if (preview) return; // demo list: no hardware to retune
  const hdz = row.dataset.hdz === '1';
  cmd(`watch ${row.dataset.mhz}${hdz ? ' hdz' : ''}`);
});
$('scan').onclick = () => {
  if (preview) return; // demo list: scan needs the adapter
  startScan('settings');
};
$('rescan').onclick = () => startScan('card');
$('connect').onclick = () => connect(true);

// Browse the UI without an adapter: show the watching screen and settings demo list.
function browsePreview() {
  preview = true;
  setPhase('watching');
  $('osd-ch').textContent = 'R4';
  $('osd-mhz').textContent = '5769 MHz';
  $('osd-snr').textContent = '–';
  $('osd-snr').className = '';
  $('osd-lat').textContent = '– ms';
  last = { pilots: DEMO_PILOTS, mode: 'watch', watch_hz: 5769e6, watch_msps: 20, gain_db: 18, gain_auto: true,
    antennas: { diversity: 'combine', snr_a: 22, snr_b: 19 }, dsp_load: 0.31, decode_load: 0.18,
    dropped: 0, decode_dropped: 0, restarts: 0, rx_state: 'watch' };
  // Demo spectrum: a few level bins across the band and two recognised spans, for browsing the UI.
  spectrumData = demoSpectrum();  renderPilots(last);
  renderSignal(last);
}
$('browse').onclick = browsePreview;

// ---- settings: Spectrum ----
const SPEC_LO = 5300, SPEC_HI = 6000; // MHz, Sweep::kBandLo..kBandHi
const SPEC_KIND_COLOR = { hdzero: 'rgb(61,220,180)', hdzero_narrow: 'rgb(120,235,200)', dji: 'rgb(255,112,112)', digital: 'rgb(200,150,255)', wifi: 'rgb(150,160,255)' };

// 信道刻度方案（对齐 Android Plans.kt / Channels）：模拟六组 + DJI 三型号 + HDZero 两组。
// HDZero Raceband = R 组 + E1/F1/F2/F4；Lowband = L 组。
const SPEC_DJI = [
  { title: 'V1/V2', markers: [['CH1', 5660], ['CH2', 5695], ['CH3', 5735], ['CH4', 5770], ['CH5', 5805], ['CH6', 5878], ['CH7', 5914], ['CH8', 5839], ['CH1 50M', 5695, 1], ['CH2 50M', 5770, 1], ['CH3 50M', 5878, 1], ['CH8 50M', 5839, 1]] },
  { title: 'O3', markers: [['CH1', 5768.5], ['CH2', 5804.5], ['CH3', 5839.5], ['40M', 5794.5, 1]] },
  { title: 'O4', markers: [['CH1', 5768.5], ['CH2', 5789.5], ['CH3', 5814.5], ['40/60M', 5794.5, 1]] },
];
const SPEC_HDZ = {
  // 与原生 kHdzChannels 一致，按频率升序：R1 R2 E1 R3 F1 F2 R4 F4 R5 R6 R7 R8
  R: [['R1', 5658], ['R2', 5695], ['E1', 5705], ['R3', 5732], ['F1', 5740], ['F2', 5760],
    ['R4', 5769], ['F4', 5800], ['R5', 5806], ['R6', 5843], ['R7', 5880], ['R8', 5917]],
  L: CHANNELS.L.map((f, i) => [`L${i + 1}`, f]),
};
const spec = {
  system: store.get('spec.system', 'analog'),   // analog | dji | hdzero
  djiModel: store.get('spec.djiModel', 0),
  band: store.get('spec.band', 'R'),
};
// 当前方案的刻度：{ name, mhz, wide }[]；频段方案随系统/频段变化
function specMarkers() {
  if (spec.system === 'dji') return SPEC_DJI[spec.djiModel].markers.map(([name, mhz, wide]) => ({ name, mhz, wide: !!wide }));
  if (spec.system === 'hdzero') return (SPEC_HDZ[spec.band] || SPEC_HDZ.R).map(([name, mhz]) => ({ name, mhz, wide: false }));
  return CHANNELS[spec.band].map((mhz, i) => ({ name: `${spec.band}${i + 1}`, mhz, wide: false }));
}
// 各方案扫频频段（Plans.LOW_SPAN / MAIN_SPAN）：Lowband 单独扫低端，其余主段；模拟 L 与 HDZero Lowband 同为低端
function specSpan() {
  const low = spec.band === 'L';
  return low ? [5340, 5640] : [5635, 5955];
}
// 后端正扫频段（与 specSpan 对齐）：后端 sweep 目前扫全段，方案切换时不改变后端扫频范围。
// 当方案为低端 Lowband 时，刻度与可见窗按低端段绘制；主段方案按主段绘制。
function demoSpectrum() {
  const db = [];
  const [lo, hi] = specSpan();
  const bin = 0.5;
  for (let m = lo; m <= hi; m += bin) {
    let v = 2 + Math.random() * 2;
    if (Math.abs(m - 5769) < 4) v = 14 + Math.random() * 3;   // R4 analog hump
    if (Math.abs(m - 5806) < 4) v = 9 + Math.random() * 2;
    db.push(Math.round(v * 10) / 10);
  }
  return { first_mhz: lo, bin_mhz: bin, db,
    carriers: [{ mhz: 5769, width: 8, snr: 22 }, { mhz: 5806, width: 7, snr: 16 }],
    signals: [{ lo_mhz: 5865, hi_mhz: 5895, kind: 'hdzero', label: 'HDZero', active: true },
      { lo_mhz: 5733, hi_mhz: 5752, kind: 'wifi', label: 'Wi-Fi', active: false }] };
}
let spectrumData = null;
let spectrumTimer = null;
function onSpectrum(d) {
  spectrumData = d;
  renderSpectrum();
}
function stopSpectrumPoll() {
  if (spectrumTimer) { clearInterval(spectrumTimer); spectrumTimer = null; }
}
function renderSpectrum() {
  const cv = $('spectrum');
  if (!cv || !cv.offsetParent) return;
  const ctx = cv.getContext('2d');
  const W = cv.width, H = cv.height;
  ctx.clearRect(0, 0, W, H);
  const [lo, hi] = specSpan();
  const x = (mhz) => ((mhz - lo) / (hi - lo)) * W;
  // vertical gridlines + MHz labels
  ctx.strokeStyle = 'rgba(255,255,255,0.12)';
  ctx.fillStyle = 'rgba(255,255,255,0.55)';
  ctx.font = '10px sans-serif';
  const step = lo < 5400 ? 60 : 50;
  for (let m = Math.ceil(lo / step) * step; m <= hi; m += step) {
    const gx = x(m);
    ctx.beginPath(); ctx.moveTo(gx, 0); ctx.lineTo(gx, H - 18); ctx.stroke();
    ctx.textAlign = 'center'; ctx.fillText(`${m}`, gx, H - 5);
  }
  // channel markers for the selected system: tick + label, wide channels drawn wider
  const markers = specMarkers();
  const mColor = spec.system === 'dji' ? SPEC_KIND_COLOR.dji : spec.system === 'hdzero' ? SPEC_KIND_COLOR.hdzero : 'rgba(255,255,255,0.85)';
  ctx.strokeStyle = mColor;
  ctx.fillStyle = mColor;
  ctx.lineWidth = 1;
  for (const mk of markers) {
    if (mk.mhz < lo || mk.mhz > hi) continue;
    const gx = x(mk.mhz);
    ctx.beginPath(); ctx.moveTo(gx, H - 18); ctx.lineTo(gx, H - 10); ctx.stroke();
    ctx.globalAlpha = mk.wide ? 0.9 : 0.6;
    ctx.textAlign = 'center';
    ctx.fillText(mk.name, gx, H - 24);
    ctx.globalAlpha = 1;
  }
  if (!spectrumData) {
    ctx.fillStyle = 'rgba(255,255,255,0.35)';
    ctx.textAlign = 'center'; ctx.fillText('扫频后此处显示频谱', W / 2, H / 2);
    return;
  }
  const d = spectrumData;
  // recognised digital / Wi-Fi spans as colored bands
  for (const s of (d.signals || [])) {
    const c = SPEC_KIND_COLOR[s.kind] || '#94a3b8';
    ctx.fillStyle = c + '33';
    ctx.fillRect(x(s.lo_mhz), 0, Math.max(2, x(s.hi_mhz) - x(s.lo_mhz)), H - 18);
    ctx.fillStyle = c;
    ctx.textAlign = 'left';
    ctx.fillText(s.label || s.kind, x(s.lo_mhz) + 2, 14);
  }
  // level line: db bins over the noise floor, clamp to a 0..20 dB view
  const db = d.db || [];
  if (db.length && d.bin_mhz && d.first_mhz != null) {
    const y = (v) => H - 18 - Math.max(0, Math.min(20, v)) / 20 * (H - 30);
    ctx.strokeStyle = 'rgb(61,220,180)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    let started = false;
    db.forEach((v, i) => {
      if (v == null) return;
      const px = x(d.first_mhz + i * d.bin_mhz);
      const py = y(v);
      if (!started) { ctx.moveTo(px, py); started = true; } else ctx.lineTo(px, py);
    });
    ctx.stroke();
    // carriers: FM video humps as dots
    ctx.fillStyle = 'rgb(255,182,72)';
    for (const c of (d.carriers || [])) {
      ctx.beginPath(); ctx.arc(x(c.mhz), y(c.snr), 3.5, 0, Math.PI * 2); ctx.fill();
    }
  }
  renderSpecChips();
}
// 频谱下方的 chips：在播载波可点击调谐；Wi-Fi / 数字图传标注占用中或空闲，不可观看
function renderSpecChips() {
  const el = $('spec-chips');
  if (!el) return;
  const parts = [];
  if (spectrumData) {
    const [lo, hi] = specSpan();
    for (const c of (spectrumData.carriers || [])) {
      if (c.mhz < lo || c.mhz > hi) continue;   // 只保留当前频段窗口内的载波
      const name = channelName(c.mhz) || `${Math.round(c.mhz)}`;
      parts.push({ name, note: c.snr == null ? '' : `${Math.round(c.snr)} dB`, mhz: c.mhz, tunable: true, wifi: false });
    }
    for (const s of (spectrumData.signals || [])) {
      if (s.hi_mhz < lo || s.lo_mhz > hi) continue;   // 占用/空闲色块与窗口有重叠才列出
      const wifi = s.kind === 'wifi';
      const name = wifi ? 'Wi-Fi' : (s.label || s.kind);
      const note = wifi ? (s.active ? '占用中' : '空闲') : '';
      parts.push({ name, note, mhz: (s.lo_mhz + s.hi_mhz) / 2, tunable: false, wifi });
    }
  }
  const watching = last && last.mode === 'watch';
  el.hidden = parts.length === 0;
  el.innerHTML = parts.map((p, i) => {
    const on = watching && Math.abs(p.mhz * 1e6 - last.watch_hz) < 2e6;
    return `<button class="chip${p.wifi ? ' wifi' : ''}${on ? ' on' : ''}" data-i="${i}">${p.name}${p.note ? `<span class="note">${p.note}</span>` : ''}</button>`;
  }).join('');
  el._parts = parts;
}
let analogOnlyTimer = null;
function flashAnalogOnly() {
  const note = $('spectrum-note');
  note.textContent = '该信道为数字图传，浏览器端仅可观看模拟 / HDZero 图传';
  clearTimeout(analogOnlyTimer);
  analogOnlyTimer = setTimeout(() => {
    note.textContent = '彩色刻度为所选系统的信道位置；色块为识别到的数字图传 / Wi-Fi，折线为接收电平。';
  }, 3000);
}
$('spec-chips').addEventListener('click', (e) => {
  const b = e.target.closest('.chip');
  if (!b) return;
  const p = $('spec-chips')._parts?.[Number(b.dataset.i)];
  if (!p) return;
  if (p.tunable) {
    if (!preview) cmd(`watch ${p.mhz}`);
  } else {
    flashAnalogOnly();
  }
});
function startSpectrumPoll() {
  stopSpectrumPoll();
  cmd('spectrum');
  spectrumTimer = setInterval(() => cmd('spectrum'), 600);
}
function stopSpectrumOnModeChange() {
  if (last && (last.mode === 'watch' || last.mode === 'scan')) stopSpectrumPoll();
}
$('sweep').onclick = () => {
  if (preview) return; // spectrum sweep needs the adapter
  cmd('sweep');
  startSpectrumPoll();
};

// 频谱系统 / 频段方案切换：刷新刻度，DJI 型号选择仅 DJI 系统显示，频段选择仅模拟/HDZero 显示
const SPEC_BAND_LABELS = { A: 'A 组', B: 'B 组', E: 'E 组', F: 'F 组', R: 'Raceband', L: 'Lowband' };
function renderSpecBandRow() {
  const el = $('spec-band-row');
  const bands = spec.system === 'hdzero' ? ['R', 'L'] : Object.keys(CHANNELS);
  el.innerHTML = bands.map((b) =>
    `<button data-band="${b}" class="${b === spec.band ? 'on' : ''}" role="tab" aria-selected="${b === spec.band}">${SPEC_BAND_LABELS[b]}</button>`
  ).join('');
}
function syncSpecControls() {
  document.querySelectorAll('#spec-system button').forEach((b) => b.classList.toggle('on', b.dataset.v === spec.system));
  document.querySelectorAll('#spec-dji button').forEach((b) => b.classList.toggle('on', Number(b.dataset.v) === spec.djiModel));
  $('spec-dji-row').hidden = spec.system !== 'dji';
  $('spec-band-row').hidden = spec.system === 'dji';
  renderSpecBandRow();
}
$('spec-system').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-v]');
  if (!b) return;
  spec.system = b.dataset.v;
  store.set('spec.system', spec.system);
  syncSpecControls();
  renderSpectrum();
});
$('spec-dji').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-v]');
  if (!b) return;
  spec.djiModel = Number(b.dataset.v);
  store.set('spec.djiModel', spec.djiModel);
  syncSpecControls();
  renderSpectrum();
});
$('spec-band-row').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-band]');
  if (!b) return;
  spec.band = b.dataset.band;
  store.set('spec.band', spec.band);
  syncSpecControls();
  renderSpectrum();
});
syncSpecControls();

// ---- menu: left rail switches the right-hand page (Android-style tabs) ----
const PAGES = ['channel', 'spectrum', 'view', 'picture', 'signal', 'dvr'];
let activePage = store.get('ui.page', 'channel');
function showPage(page) {
  activePage = page;
  store.set('ui.page', page);
  document.querySelectorAll('#rail button').forEach((b) => b.classList.toggle('on', b.dataset.page === page));
  document.querySelectorAll('.split-content .page').forEach((p) => { p.hidden = p.dataset.page !== page; });
  if (page === 'spectrum') { renderSpectrum(); if (!preview) startSpectrumPoll(); }
  else stopSpectrumPoll();
  if (page === 'channel') renderPilots(last || {});
  if (page === 'signal') renderSignal(last || {});
}
$('rail').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-page]');
  if (b) showPage(b.dataset.page);
});

// ---- dialogs ----
function openDialog(id) {
  $(id).hidden = false;
  if (id === 'settings') {
    renderBands();
    renderPilots(last || {});
    renderSignal(last || {});
    renderSpectrum();
    showPage(activePage);
    $('preview-tile').hidden = false;
    renderStatusLine(last || {});
  }
}
function closeDialogs() {
  stopSpectrumPoll();
  $('settings').hidden = true;
  $('guide').hidden = true;
  $('preview-tile').hidden = true;
  $('status-line').hidden = true;
}
$('gear').onclick = () => openDialog('settings');
$('guide-link').onclick = (e) => {
  e.preventDefault();
  openDialog('guide');
};
for (const b of document.querySelectorAll('.backdrop')) {
  b.addEventListener('pointerdown', (e) => e.target === b && closeDialogs());
  const closeBtn = b.querySelector('[data-close]');
  if (closeBtn) closeBtn.onclick = closeDialogs;
}

// ---- OSD pill: drag from anywhere but the ✕, hide / show ----
const osd = $('osd');
function showOsd(on) {
  osd.hidden = !on;
  $('osd-show').hidden = on || phase !== 'watching';
  if (on) placeOsd();
}
function placeOsd() {
  const p = store.get('osdPos', null); // fractions of the stage, so it survives resizes
  if (!p) return;
  const r = stage.getBoundingClientRect(), o = osd.getBoundingClientRect();
  osd.style.left = `${Math.max(0, Math.min(r.width - o.width, p.x * r.width))}px`;
  osd.style.top = `${Math.max(0, Math.min(r.height - o.height, p.y * r.height))}px`;
}
window.addEventListener('resize', placeOsd);
$('osd-hide').onclick = () => {
  store.set('osdHidden', true);
  showOsd(false);
};
$('osd-show').onclick = () => {
  store.set('osdHidden', false);
  showOsd(true);
};
osd.addEventListener('pointerdown', (e) => {
  if (e.target.closest('button')) return;
  e.preventDefault();
  const r = stage.getBoundingClientRect(), o = osd.getBoundingClientRect();
  const dx = e.clientX - o.left, dy = e.clientY - o.top;
  osd.classList.add('dragging');
  osd.setPointerCapture(e.pointerId);
  const move = (ev) => {
    const x = Math.max(0, Math.min(r.width - o.width, ev.clientX - r.left - dx));
    const y = Math.max(0, Math.min(r.height - o.height, ev.clientY - r.top - dy));
    osd.style.left = `${x}px`;
    osd.style.top = `${y}px`;
    store.set('osdPos', { x: x / r.width, y: y / r.height });
  };
  const up = () => {
    osd.classList.remove('dragging');
    osd.removeEventListener('pointermove', move);
    osd.removeEventListener('pointerup', up);
  };
  osd.addEventListener('pointermove', move);
  osd.addEventListener('pointerup', up);
});

// ---- full screen, keys, idle dimming ----
const toggleFullscreen = () => (document.fullscreenElement ? document.exitFullscreen() : stage.requestFullscreen());
$('fs').onclick = toggleFullscreen;
document.addEventListener('fullscreenchange', () => {
  $('fs-icon').setAttribute('d', document.fullscreenElement
    ? 'M5.5 1.5v4h-4M14.5 5.5h-4v-4M10.5 14.5v-4h4M1.5 10.5h4v4'
    : 'M1.5 5.5v-4h4M10.5 1.5h4v4M14.5 10.5v4h-4M5.5 14.5h-4v-4');
  $('fs').title = document.fullscreenElement ? '退出全屏（F）' : '全屏（F）';
});
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey || e.metaKey || e.altKey || e.target.closest?.('input, textarea')) return;
  if (e.key === 'Escape') return closeDialogs();
  const dialogOpen = !$('settings').hidden || !$('guide').hidden;
  if ((e.key === 'f' || e.key === 'F') && !dialogOpen) toggleFullscreen();
  if ((e.key === 'o' || e.key === 'O') && phase === 'watching' && !dialogOpen) {
    store.set('osdHidden', !osd.hidden);
    showOsd(osd.hidden);
  }
});
let idleTimer;
function wake() {
  stage.classList.remove('idle');
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => stage.classList.add('idle'), 2500);
}
stage.addEventListener('pointermove', wake);
wake();

// ---- unplug ----
navigator.usb?.addEventListener('disconnect', (e) => {
  if (switching || phase === 'start' || !ADAPTERS.some((a) => a.productId === e.device.productId)) return;
  cmd('close');
  fail('网卡已拔出。请重新插好后点击“连接”。');
});

// ---- ?debug: stream tests, live numbers, the log ----
const logLines = [];
function log(text) {
  if (!DEBUG) return;
  logLines.push(`${new Date().toLocaleTimeString()} ${text}`);
  if (logLines.length > 300) logLines.shift();
}
let dbgPrev = null;
function renderDebug() {
  if (!DEBUG || !last) return;
  const s = last, v = s.video || {};
  let msps = 0;
  if (dbgPrev) msps = ((s.banks - dbgPrev.banks) * 8192) / ((s.t - dbgPrev.t) / 1000) / 1e6;
  dbgPrev = s;
  $('dbg-stats').textContent =
    `构建 ${BUILD}  ${navigator.userAgent.match(/(Chrome|Edg)\/[\d.]+/)?.[0] ?? ''}  跨源隔离 ${crossOriginIsolated}\n` +
    `已打开 ${s.open}  USB3 ${s.usb3}  芯片 ${s.chip}  接收 ${s.rx_state} ${s.rx_error}\n` +
    `模式 ${s.mode}  采样 ${(s.fs / 1e6).toFixed(0)} MS/s  观看 ${s.watch_msps} MS/s${s.fallback ? '（已降级）' : ''}\n` +
    `实际接收 ${msps.toFixed(2)} MS/s  数据块 ${s.banks}  丢失 ${s.dropped}  解码丢帧 ${s.decode_dropped}  重启 ${s.restarts}\n` +
    `最近故障 ${s.last_fault || '-'}\n` +
    `DSP ${(+s.dsp_load).toFixed(2)}  解码 ${(+s.decode_load).toFixed(2)}  信噪比 ${s.snr_db?.toFixed(1) ?? '-'} dB\n` +
    `视频锁定 ${(100 * (v.lock || 0)).toFixed(1)} % ${v.std}  色彩 ${v.colour}  捕获 ${v.acquisitions}  失锁 ${v.losses}  ${(v.fps || 0).toFixed(0)} fps\n` +
    `已发帧 ${s.sent}  跳过 ${s.skipped}  已绘制 ${painted}  解码→绘制 ${latencyMs?.toFixed(1) ?? '-'} ms\n` +
    `测试 ${s.test ? JSON.stringify(s.test) : '-'}`;
  $('dbg-log').textContent = logLines.slice(-80).reverse().join('\n');
}
if (DEBUG) {
  const d = $('debug');
  d.hidden = false;
  d.innerHTML = '<div><button data-c="test 2 20">测试 20 MS/s · 20 秒</button><button data-c="test 1 20">测试 40 MS/s · 20 秒</button>' +
    '<button data-c="idle">空闲</button><button id="dbg-copy">复制报告</button></div>' +
    '<pre id="dbg-stats">等待接收器…</pre><pre class="log" id="dbg-log"></pre>';
  d.addEventListener('click', (e) => e.target.dataset.c && cmd(e.target.dataset.c));
  $('dbg-copy').onclick = () => navigator.clipboard?.writeText(`${$('dbg-stats').textContent}\n\n${logLines.join('\n')}`);
}

// ---- start ----
if (!navigator.usb) {
  card('fpvDROID 需要在电脑上使用 Chrome 或 Edge 浏览器：当前浏览器无法访问 USB 设备（WebUSB）。', { help: false });
  $('connect').hidden = true;
  $('browse').hidden = false;
} else {
  card('在浏览器中接收模拟 FPV 图传。', { connect: true, browse: true });
  // one paired adapter already plugged in: connect without a click
  pairedAdapters().then((ds) => ds.length === 1 && connect(false));
}
