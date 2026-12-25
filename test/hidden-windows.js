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
