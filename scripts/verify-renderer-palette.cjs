// Run with Electron: npx electron scripts/verify-renderer-palette.cjs
// Uses production CSS and representative selectors; does not open user projects.
const { app, BrowserWindow } = require('electron');
const { mkdtempSync, writeFileSync, rmSync, readFileSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join, resolve } = require('node:path');
const { pathToFileURL } = require('node:url');
let styles = [
  'src/renderer/src/desktopNavigation.css', 'src/renderer/src/styles.css',
  'src/renderer/styles/theme-palettes.css', 'src/renderer/styles/design-roles.css',
  'src/renderer/styles/ui-tokens.css', 'src/renderer/styles/ui-primitives.css',
  'src/renderer/src/editor/videoCanvas.css', 'src/renderer/src/editor/editorWorkbench.css',
  'src/renderer/src/editor/shorts/shortsReview.css',
  'src/renderer/components/workspace/rea-video-analysis.css'
];
if (process.argv.includes('--built')) {
  const { readdirSync } = require('node:fs');
  styles = readdirSync('out/renderer/assets').filter(file => file.endsWith('.css')).map(file => `out/renderer/assets/${file}`);
  if (!styles.length) throw new Error('Build renderer before --built verification');
}
const checks = [
  ['.desktop-sidebar', 'backgroundColor', 'var(--os-ui-sidebar-surface)'],
  ['.settings-workspace__nav', 'backgroundColor', 'var(--os-ui-sidebar-surface)'],
  ['.video-canvas', 'backgroundColor', 'var(--os-ui-canvas)'],
  ['.video-node', 'backgroundColor', 'var(--os-ui-surface)'],
  ...(!process.argv.includes('--built') ? [['.rea-analysis select', 'backgroundColor', 'var(--os-ui-surface)'], ['.rea-analysis select', 'color', 'var(--os-ui-fg)']] : []),
  ['.export-panel__frame', 'color', 'var(--os-ui-fg-muted)'],
  ['.text-style-presets button', 'backgroundColor', 'var(--os-ui-media-surface)'],
  ['.text-style-presets small', 'color', 'var(--os-ui-media-fg)'],
  ['.shorts-crop-viewport', 'backgroundColor', 'var(--os-ui-media-surface)'],
  ['.os-ui-dialog__content', 'backgroundColor', 'var(--os-ui-surface)'],
  ['.os-ui-dropdown__content', 'backgroundColor', 'var(--os-ui-surface-elevated)'],
  ['.workbench-menu__popover', 'boxShadow', 'var(--shadow-panel)'],
  ['#navigation', 'backgroundColor', 'var(--os-ui-nav-selected)'],
  ['#resource-tab', 'backgroundColor', 'var(--os-ui-tool-active-bg)'],
  ['#resource-tab', 'color', 'var(--os-ui-tool-active-fg)'],
  ['.editor-tool-rail', 'backgroundColor', 'var(--os-ui-sidebar-surface)'],
  ['#project', 'backgroundColor', 'color-mix(in srgb, var(--primary) 10%, var(--card))'],
  ['#asset', 'backgroundColor', 'color-mix(in srgb, var(--primary) 8%, transparent)'],
  ['#asset', 'borderTopColor', 'var(--os-ui-border-strong)'],
  ['#asset-row', 'borderTopColor', 'var(--os-ui-border-strong)'],
  ['#app-chrome', 'backgroundColor', 'var(--chrome)'],
  ['#app-tab', 'backgroundColor', 'var(--tab-active)'],
  ['#app-prompt', 'backgroundColor', 'var(--chat-composer-surface)'],
  ['#app-text', 'color', 'var(--chat-foreground)'],
  ['#app-code', 'backgroundColor', 'var(--chat-code-surface)'],
  ['#app-input', 'backgroundColor', 'var(--input)'],
  ['#app-heading', 'fontSize', 'var(--type-title)']
];
let directory;
app.whenReady().then(async () => {
  directory = mkdtempSync(join(tmpdir(), 'openscene-palette-'));
  const html = `<html><head>${styles.map(file => `<link rel="stylesheet" href="${pathToFileURL(resolve(file)).href}">`).join('')}</head><body>
    <aside class="desktop-sidebar"></aside><nav class="settings-workspace__nav"></nav>
    <section class="editor-node-start"><div class="editor-node-start__actions">
      <button id="node-new" class="os-ui-button os-ui-button--primary os-ui-button--default-size">New project</button>
      <button id="node-open" class="os-ui-button os-ui-button--default os-ui-button--default-size">Open project folder</button>
    </div></section>
    <section class="video-canvas">
      <aside class="canvas-library"><div class="canvas-library__tabs"><button id="node-library-tab" class="os-ui-button os-ui-button--navigation">Blocks</button></div><input id="node-search" class="os-ui-input" aria-label="Search workflow library"></aside>
      <div class="canvas-stage">
        <div class="video-canvas__toolbar"><button id="node-toolbar" class="os-ui-button os-ui-button--default">Fit</button><select id="node-output"><option>Final workflow output</option></select></div>
        <div class="canvas-layout-tools"><button id="node-arrange" class="os-ui-button os-ui-button--default">Arrange nodes</button><select id="node-layout"><option>Grid</option></select></div>
        <div class="video-canvas__scroll" tabindex="0"><div class="video-node video-function-node">
          <header><button id="node-remove" class="os-ui-button os-ui-button--default">Remove</button><input id="node-select" type="checkbox" aria-label="Select node"></header>
          <button id="node-picture" class="video-node__picture">Preview clip</button>
          <div class="video-node__ports"><button id="node-port" class="os-ui-button os-ui-button--navigation">Output</button></div>
          <div class="canvas-block-settings"><input id="node-setting" aria-label="Block setting"></div>
          <div class="video-function-node__result"><button id="node-result" class="os-ui-button os-ui-button--default">Apply</button></div>
        </div></div>
      </div>
    </section>
    <section class="rea-analysis"><select><option>Model</option></select></section>
    <label class="export-panel__frame">Export frame</label>
    <div class="text-style-presets"><button><small>Preset</small></button></div>
    <div class="shorts-crop-viewport"></div><div class="os-ui-dialog__content"></div>
    <div class="os-ui-dropdown__content"></div><div class="workbench-menu__popover"></div>
    <button id="navigation" class="os-ui-button os-ui-button--navigation" aria-pressed="true">Canvas</button>
    <div class="editor-tool-rail"><button id="resource-tab" class="editor-tool-tab editor-tool-tab--active" role="tab" aria-selected="true">Files</button></div>
    <button id="project" class="projects-home__project projects-home__project--active">Project</button>
    <button id="asset" class="asset-tile asset-tile--selected">Asset</button>
    <button id="asset-row" class="asset-row asset-row--selected">Asset row</button>
    <div class="desktop-shell"><header id="app-chrome" class="desktop-shell__chrome"><div id="app-tab" class="edit-version-tabs__tab" data-active="true"><button class="os-ui-button os-ui-button--navigation edit-version-tabs__select" aria-pressed="true">편집 1</button></div></header>
    <h2 id="app-heading">자연어로 영상 편집</h2><article class="agent-chat-message agent-chat-message--assistant"><p id="app-text" class="agent-chat-message__text">영상의 시작 부분을 다듬어줘.</p><pre id="app-code" class="agent-chat-message__pre">00:03.240</pre></article>
    <div class="agent-chat-prompt-card" id="app-prompt"><input class="os-ui-input" id="app-input" placeholder="원하는 편집을 입력하세요"></div></div>
    <span id="authored-caption" class="preview-title" style="font-family: UserSubtitle; font-size: 64px; color: white">Authored caption</span>
    <div id="reference"></div></body></html>`;
  const path = join(directory, 'palette.html'); writeFileSync(path, html);
  const window = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
  await window.loadFile(path);
  await window.webContents.executeJavaScript(`document.fonts.load('500 14px Geist')`);
  window.webContents.debugger.attach('1.3');
  await window.webContents.debugger.sendCommand('DOM.enable');
  await window.webContents.debugger.sendCommand('CSS.enable');
  await window.webContents.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
  let count = 0;
  const focusAudit = [];
  for (const platform of ['win32', 'darwin', 'linux']) for (const mode of ['light', 'dark']) for (const preset of ['dark-zinc', 'daylight-glass', 'midnight-neon', 'obsidian-pro']) {
    await window.webContents.executeJavaScript(`Object.assign(document.documentElement.dataset, ${JSON.stringify({ platform, theme: mode, preset })}); document.documentElement.style.colorScheme=${JSON.stringify(mode)};`);
    // Exercise actual empty-state keyboard navigation before forcing focus for
    // the color audit: both actions must remain reachable with their UI ring.
    await window.webContents.executeJavaScript(`document.querySelector('#node-new').focus()`);
    for (const [modifiers, expectedId] of [[[], 'node-open'], [['shift'], 'node-new']]) {
      for (const type of ['keyDown', 'keyUp']) await window.webContents.debugger.sendCommand('Input.dispatchKeyEvent', { type, key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, modifiers: modifiers.includes('shift') ? 8 : 0 });
      const focused = await window.webContents.executeJavaScript(`({ id: document.activeElement.id, visible: document.activeElement.matches(':focus-visible') })`);
      count++;
      if (focused.id !== expectedId || !focused.visible) throw new Error(JSON.stringify({ platform, mode, preset, kind: 'empty-node-keyboard-focus', expectedId, focused }));
    }
    for (const state of ['normal', 'hover', 'active']) {
      const { root } = await window.webContents.debugger.sendCommand('DOM.getDocument');
      for (const selector of ['#navigation', '#resource-tab', '#project', '#asset', '#asset-row']) {
        const { nodeId } = await window.webContents.debugger.sendCommand('DOM.querySelector', { nodeId: root.nodeId, selector });
        await window.webContents.debugger.sendCommand('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: state === 'normal' ? [] : [state] });
      }
      for (const selector of ['.video-canvas__scroll', '#node-new', '#node-open', '#node-library-tab', '#node-search', '#node-toolbar', '#node-output', '#node-arrange', '#node-layout', '#node-remove', '#node-select', '#node-picture', '#node-port', '#node-setting', '#node-result']) {
        const { nodeId } = await window.webContents.debugger.sendCommand('DOM.querySelector', { nodeId: root.nodeId, selector });
        await window.webContents.debugger.sendCommand('CSS.forcePseudoState', { nodeId, forcedPseudoClasses: ['focus', 'focus-visible'] });
      }
      const failures = await window.webContents.executeJavaScript(`(()=>{
        document.getAnimations().forEach(animation=>animation.finish());
        const reference=document.querySelector('#reference');
        return ${JSON.stringify(checks)}.flatMap(([selector,property,value])=>{
          reference.style[property]=value;
          const expected=getComputedStyle(reference)[property];
          const actual=getComputedStyle(document.querySelector(selector))[property];
          return actual===expected?[]:[{selector,property,actual,expected}];
        });
      })()`);
      const contract = await window.webContents.executeJavaScript(readFileSync(resolve('scripts/renderer-theme-contract.js'), 'utf8'));
      failures.push(...contract.failures);
      focusAudit.push({ platform, mode, preset, state, contexts: contract.focusContexts });
      count += contract.checks;
      if (failures.length) {
        if (process.env.OPENSCENE_FOCUS_REPORT) writeFileSync(process.env.OPENSCENE_FOCUS_REPORT, JSON.stringify(focusAudit, null, 2));
        throw new Error(JSON.stringify({ platform, mode, preset, state, failures }));
      }
      count += checks.length;
    }
  }
  console.log(`Palette verification passed: ${count} color, typography, font, role and contrast checks across 3 platform styles, 4 presets, 2 modes and normal/hover/active states.`);
  if (process.env.OPENSCENE_FOCUS_REPORT) writeFileSync(process.env.OPENSCENE_FOCUS_REPORT, JSON.stringify(focusAudit, null, 2));
  rmSync(directory, { recursive: true, force: true }); directory = undefined;
  app.exit(0);
}).catch(error => { if (directory) rmSync(directory, { recursive: true, force: true }); console.error(error); app.exit(1); });
app.on('will-quit', () => { if (directory) rmSync(directory, { recursive: true, force: true }); });
