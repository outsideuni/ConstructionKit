'use strict';
/* Draws the app icon again: npx electron build/icon.js */
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

const draw = `(()=>{const c=document.createElement('canvas');c.width=c.height=512;const g=c.getContext('2d');g.scale(2,2);
const r=(x,y,w,h,q,f)=>{g.fillStyle=f;g.beginPath();g.roundRect(x,y,w,h,q);g.fill()};
r(0,0,256,256,56,'#2450b8');g.strokeStyle='#8fe0f0';g.lineWidth=12;g.beginPath();g.moveTo(98,84);g.bezierCurveTo(150,84,106,172,158,172);g.stroke();
r(34,48,76,72,16,'#fff');r(146,136,76,72,16,'#fff');r(146,48,76,52,16,'#8fe0f0');return c.toDataURL('image/png')})()`;

app.whenReady().then(async () => {
  const w = new BrowserWindow({ show: false });
  await w.loadURL('about:blank');
  const d = await w.webContents.executeJavaScript(draw);
  fs.writeFileSync(path.join(__dirname, 'icon.png'), Buffer.from(d.split(',')[1], 'base64'));
  app.quit();
});
