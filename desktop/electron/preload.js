// Preload: expose a minimal, read-only bridge to the renderer. The web build
// talks to the WASM core over its own worker/postMessage protocol, so nothing
// Node-specific leaks in.
const { contextBridge } = require('electron');

contextBridge.exposeInMainWorld('fpvDroidDesktop', {
  platform: process.platform,
  isDesktop: true,
});
