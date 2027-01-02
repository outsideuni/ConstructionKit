'use strict';
/* Narrow bridge between interface and main process. The interface gets only these functions. */
const { contextBridge, ipcRenderer } = require('electron');

const CALLS = ['store:list', 'store:set', 'store:delete', 'proc:start', 'proc:stdin', 'proc:kill', 'fs:mkdir', 'fs:write', 'fs:rm', 'fs:readdir', 'fs:read', 'tool:startable', 'tool:start', 'build:start', 'preview:open', 'update:open',
  'os:home', 'os:pc', 'shell:show', 'shell:open', 'claude:ask', 'claude:stop', 'claude:login', 'claude:status', 'llm:list', 'llm:save', 'llm:delete', 'llm:models', 'llm:local', 'llm:ask', 'menu:popup', 'dialog:confirm', 'clip:image', 'clip:text', 'app:ready'];
const EVENTS = ['store:changed', 'proc:event', 'claude:text', 'app:command', 'app:update'];

contextBridge.exposeInMainWorld('bridge', {
  call: (name, ...args) => (CALLS.includes(name) ? ipcRenderer.invoke(name, ...args) : Promise.reject(Error('Unknown: ' + name))),
  on: (name, fn) => {
    if (EVENTS.includes(name)) ipcRenderer.on(name, (_e, ...args) => fn(...args));
  },
});
