'use strict';
/* Test windows stay outside the screen, without sound, taskbar entry or focus, so they do not get in the way of other work. */
const { app } = require('electron');
const AWAY = -30000;
app.on('browser-window-created', (_e, w) => {
  w.webContents.setAudioMuted(true);
  w.setSkipTaskbar(true);
  w.show = () => {
    if (w.isDestroyed()) return;
    w.setPosition(AWAY, AWAY);
    w.showInactive();
    w.setPosition(AWAY, AWAY);
  };
  w.maximize = () => {};
  w.focus = () => w.webContents.focus();
});
/* The typeface from the internet is left out, otherwise every start would wait for it on a slow connection. */
app.whenReady().then(() => require('electron').session.defaultSession.webRequest.onBeforeRequest({ urls: ['https://fonts.googleapis.com/*', 'https://fonts.gstatic.com/*'] }, (_d, ok) => ok({ cancel: true })));
