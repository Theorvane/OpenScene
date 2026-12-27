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
    <style>body{min-width:0;min-height:0;padding:24px;background:var(--background)}[hidden]{display:none!important}h1{font-size:18px;margin:0 0 8px}p{color:var(--muted-foreground);margin:0 0 20px}.editor-node-start,.video-canvas{width:100%;height:350px;resize:none;border:1px solid var(--border)}.video-canvas__scroll{position:relative}.video-node{left:45px;top:35px}footer{padding:12px;color:var(--muted-foreground)}</style>
    </head><body><h1 id="title">Canvas keyboard focus</h1><p>Static desktop fixture — production CSS, visible keyboard focus.</p>
    <section id="starter" class="editor-node-start"><h2>Node editor</h2><p>Open or create a project to start node editing.</p><div class="editor-node-start__actions">
      <button id="node-new" class="os-ui-button os-ui-button--primary os-ui-button--default-size">New project</button>
      <button id="node-open" class="os-ui-button os-ui-button--default os-ui-button--default-size">Open project folder</button></div></section>
    <section id="populated" class="video-canvas canvas-workbench"><aside class="canvas-library"><input class="os-ui-input" placeholder="Search blocks…"><button class="os-ui-button os-ui-button--default canvas-library__item">Source clip</button></aside><div class="canvas-stage"><div class="video-canvas__toolbar"><strong>Node canvas</strong><button id="node-toolbar" class="os-ui-button os-ui-button--default">Fit view</button></div>
    <div class="video-canvas__scroll" tabindex="0" aria-label="Editing canvas"><div class="video-node video-function-node"><header>Source clip <button class="os-ui-button os-ui-button--default">×</button></header><strong>Original media preserved</strong><div class="video-node__ports"><button class="os-ui-button os-ui-button--default">Input</button><button class="os-ui-button os-ui-button--navigation">Output</button></div></div></div>
    <footer>Tab to focus · Arrow keys to pan · Escape to exit</footer></div></section></body></html>`;
  const file = join(directory, 'canvas-focus.html'); writeFileSync(file, html);
  const window = new BrowserWindow({ show: false, width: 850, height: 520, useContentSize: true, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
  await window.loadFile(file);
  await window.webContents.executeJavaScript(`document.fonts.load('500 14px Geist')`);
  window.webContents.debugger.attach('1.3');
  await window.webContents.debugger.sendCommand('DOM.enable');
  await window.webContents.debugger.sendCommand('CSS.enable');
  const { root } = await window.webContents.debugger.sendCommand('DOM.getDocument');
  const results = [];
  let previousNodeId;
  for (const preset of ['dark-zinc', 'daylight-glass', 'midnight-neon', 'obsidian-pro']) for (const mode of ['light', 'dark']) {
    for (const [state, selector] of [['empty-new', '#node-new'], ['empty-open', '#node-open'], ['scroll', '.video-canvas__scroll'], ['toolbar', '#node-toolbar']]) {
      if (previousNodeId) await window.webContents.debugger.sendCommand('CSS.forcePseudoState', { nodeId: previousNodeId, forcedPseudoClasses: [] });
      const { nodeId } = await window.webContents.debugger.sendCommand('DOM.querySelector', { nodeId: root.nodeId, selector });
      await window.webContents.debugger.sendCommand('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['focus', 'focus-visible'] });
      previousNodeId = nodeId;
      const colors = await window.webContents.executeJavaScript(`(()=>{Object.assign(document.documentElement.dataset,${JSON.stringify({ preset, theme: mode, platform: process.platform })});document.querySelector('#title').textContent=${JSON.stringify(`${preset} / ${mode} — ${state} keyboard focus`)};document.querySelector('#starter').hidden=${!state.startsWith('empty')};document.querySelector('#populated').hidden=${state.startsWith('empty')};const target=document.querySelector(${JSON.stringify(selector)});target.focus();document.getAnimations().forEach(animation=>animation.finish());return {outline:getComputedStyle(target).outlineColor,canvas:getComputedStyle(target.closest('.editor-node-start,.video-canvas')).backgroundColor}})()`);
      const filename = `${preset}-${mode}-${state}.png`;
      await new Promise(resolve => setTimeout(resolve, 120));
      writeFileSync(join(directory, filename), (await window.webContents.capturePage(undefined, { stayHidden: true })).toPNG());
      results.push({ preset, mode, state, filename, ...colors });
    }
  }
  writeFileSync(join(directory, 'colors.json'), JSON.stringify(results, null, 2));
  console.log(directory); app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
