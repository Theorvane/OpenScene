// Static keyboard-focus review fixtures using built production CSS.
const { app, BrowserWindow } = require('electron');
const { mkdirSync, readdirSync, writeFileSync } = require('node:fs');
const { resolve, join } = require('node:path');
const { pathToFileURL } = require('node:url');
const directory = process.env.OPENSCENE_DESIGN_PREVIEW_DIR || '/tmp/openscene-canvas-focus';
app.whenReady().then(async () => {
  mkdirSync(directory, { recursive: true });
  const styles = readdirSync('out/renderer/assets').filter(name => name.endsWith('.css'));
  if (!styles.length) throw new Error('Run npm run build first');
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8">
    ${styles.map(file => `<link rel="stylesheet" href="${pathToFileURL(resolve('out/renderer/assets', file)).href}">`).join('')}
    <style>body{min-width:0;min-height:0;padding:24px;background:var(--background)}h1{font-size:18px;margin:0 0 8px}p{color:var(--muted-foreground);margin:0 0 20px}.video-canvas{width:100%;height:350px;resize:none;border:1px solid var(--border)}.video-canvas__scroll{position:relative}.video-node{left:60px;top:70px;padding:16px}footer{padding:12px;color:var(--muted-foreground)}</style>
    </head><body><h1 id="title">Canvas keyboard focus</h1><p>Static desktop fixture — production CSS, 2px inset keyboard focus ring.</p>
    <section class="video-canvas"><div class="video-canvas__toolbar"><strong>Node canvas</strong><button class="os-ui-button os-ui-button--secondary">Fit view</button></div>
    <div class="video-canvas__scroll" tabindex="0" aria-label="Editing canvas"><div class="video-node"><strong>Source clip</strong><small>Original media preserved</small></div></div>
    <footer>Tab to focus · Arrow keys to pan · Escape to exit</footer></section></body></html>`;
  const file = join(directory, 'canvas-focus.html'); writeFileSync(file, html);
  const window = new BrowserWindow({ show: false, width: 850, height: 520, useContentSize: true, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
  await window.loadFile(file);
  await window.webContents.executeJavaScript(`document.fonts.load('500 14px Geist')`);
  window.webContents.debugger.attach('1.3');
  await window.webContents.debugger.sendCommand('DOM.enable');
  await window.webContents.debugger.sendCommand('CSS.enable');
  const { root } = await window.webContents.debugger.sendCommand('DOM.getDocument');
  const { nodeId } = await window.webContents.debugger.sendCommand('DOM.querySelector', { nodeId: root.nodeId, selector: '.video-canvas__scroll' });
  await window.webContents.debugger.sendCommand('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['focus', 'focus-visible'] });
  const results = [];
  for (const preset of ['dark-zinc', 'daylight-glass', 'midnight-neon', 'obsidian-pro']) for (const mode of ['light', 'dark']) {
    const colors = await window.webContents.executeJavaScript(`(()=>{Object.assign(document.documentElement.dataset,${JSON.stringify({ preset, theme: mode, platform: process.platform })});document.querySelector('#title').textContent=${JSON.stringify(`${preset} / ${mode} — canvas keyboard focus`)};const scroll=document.querySelector('.video-canvas__scroll');scroll.focus();document.getAnimations().forEach(animation=>animation.finish());return {outline:getComputedStyle(scroll).outlineColor,canvas:getComputedStyle(scroll.parentElement).backgroundColor}})()`);
    const filename = `${preset}-${mode}.png`;
    await new Promise(resolve => setTimeout(resolve, 120));
    writeFileSync(join(directory, filename), (await window.webContents.capturePage(undefined, { stayHidden: true })).toPNG());
    results.push({ preset, mode, filename, ...colors });
  }
  writeFileSync(join(directory, 'colors.json'), JSON.stringify(results, null, 2));
  console.log(directory); app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
