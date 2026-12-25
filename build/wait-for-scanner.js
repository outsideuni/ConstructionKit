'use strict';
/* electron-builder writes the setup file twice under the same name: first a small helper, then the real one.
   The virus scanner locks the helper for a few seconds, and the second write fails.
   This step removes the helper as soon as it is free. Nothing is signed here. */
const fs = require('node:fs');
const path = require('node:path');

exports.default = async ({ path: file }) => {
  if (!file.endsWith('.__uninstaller.exe')) return;
  const helper = path.join(path.dirname(file), path.basename(file).replace('.__uninstaller.exe', '.exe'));
  for (let i = 0; i < 120 && fs.existsSync(helper); i++) {
    try {
      fs.unlinkSync(helper);
    } catch {
      await new Promise((ok) => setTimeout(ok, 500));
    }
  }
};
