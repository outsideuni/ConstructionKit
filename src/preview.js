'use strict';
/* Shows the clickable preview in a window of its own. The code inside comes from an AI,
   therefore: no internet, no access to the PC or the app, no other files. */
const { BrowserWindow, session } = require('electron');
const { pathToFileURL } = require('node:url');

const windows = new Map();

function open(file, { width, height, title, icon }) {
  const url = pathToFileURL(file).href;
  const existing = windows.get(file);
  if (existing) {
    existing.loadURL(url);
    existing.show();
    existing.focus();
    return existing;
  }
  const s = session.fromPartition('preview-' + Math.random().toString(36).slice(2));
  s.webRequest.onBeforeRequest((d, ok) => ok({ cancel: !(d.url.split('#')[0] === url || /^(data|blob):/.test(d.url)) }));
  s.setPermissionRequestHandler((_w, _r, ok) => ok(false));
  s.setPermissionCheckHandler(() => false);
  s.on('will-download', (e) => e.preventDefault());
  const { screen } = require('electron');
  const space = screen.getPrimaryDisplay().workAreaSize;
  const f = new BrowserWindow({
    width: Math.min(width, space.width - 40), height: Math.min(height, space.height - 60), useContentSize: true, title: title, icon, backgroundColor: '#ffffff', autoHideMenuBar: true,
    webPreferences: { session: s, sandbox: true, contextIsolation: true, nodeIntegration: false, webSecurity: true, devTools: false },
  });
  f.setMenu(null);
  const w = f.webContents;
  w.setWebRTCIPHandlingPolicy('disable_non_proxied_udp');
  w.setWindowOpenHandler(() => ({ action: 'deny' }));
  w.on('will-navigate', (e) => e.url.split('#')[0] !== url && e.preventDefault());
  f.on('page-title-updated', (e) => e.preventDefault());
  f.on('closed', () => windows.delete(file));
  windows.set(file, f);
  f.loadURL(url);
  return f;
}

const closeAll = () => [...windows.values()].forEach((f) => f.destroy());

module.exports = { open, closeAll };
