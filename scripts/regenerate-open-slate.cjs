// Run with: npx electron scripts/regenerate-open-slate.cjs
// Rasterize canonical SVGs directly; never recolor or resize an existing PNG.
const { app, BrowserWindow } = require('electron');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const repository = path.resolve(__dirname, '..');
const root = path.join(repository, 'resources/brand/open-slate');
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const json = name => JSON.parse(fs.readFileSync(path.join(root, name), 'utf8'));
const save = (name, value) => fs.writeFileSync(path.join(root, name), JSON.stringify(value, null, 2) + '\n');

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
  try {
    await win.loadURL('data:text/html,<meta charset="utf-8"><title>Open Slate rasterizer</title>');
    const manifest = json('manifest.json');
    for (const [name, entry] of Object.entries(manifest.files.png)) {
      let svg = fs.readFileSync(path.join(root, entry.from.split(' ')[0]), 'utf8');
      // Preserve the supplied Apple touch icon's opaque, square, rim-free variant.
      if (name === 'apple-touch-icon-180.png') {
        svg = svg.replace('rx="28"', '').replace(/  <rect x="0\.75"[^\n]+\n/, '');
      }
      const size = Number(entry.size.split('x')[0]);
      const dataUrl = await win.webContents.executeJavaScript(`(async () => {
        const image = new Image();
        image.src = ${JSON.stringify('data:image/svg+xml;base64,' + Buffer.from(svg).toString('base64'))};
        await image.decode();
        const canvas = document.createElement('canvas');
        canvas.width = canvas.height = ${size};
        canvas.getContext('2d', { alpha: true }).drawImage(image, 0, 0, ${size}, ${size});
        return canvas.toDataURL('image/png');
      })()`);
      fs.writeFileSync(path.join(root, name), Buffer.from(dataUrl.split(',')[1], 'base64'));
    }
    for (const section of ['svg', 'png']) {
      for (const [name, entry] of Object.entries(manifest.files[section])) entry.sha256 = sha256(fs.readFileSync(path.join(root, name)));
    }
    manifest.recolor.rasterizer = `Electron ${process.versions.electron} / Chromium ${process.versions.chrome}, Canvas 2D, direct SVG at target dimensions`;
    save('manifest.json', manifest);
    const mapping = json('asset-map.json');
    for (const [destination, entry] of Object.entries(mapping)) {
      const source = path.join(root, entry.source);
      const target = path.resolve(repository, destination);
      if (target !== source) fs.copyFileSync(source, target);
      entry.sha256 = sha256(fs.readFileSync(source));
    }
    save('asset-map.json', mapping);
    console.log('Regenerated 5 canonical PNGs and synchronized 24 source/destination hashes.');
  } finally {
    win.destroy();
    app.quit();
  }
}).catch(error => { console.error(error); app.exit(1); });
