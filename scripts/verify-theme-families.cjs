const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const {join} = require('node:path');
const {tmpdir} = require('node:os');
app.setPath('userData', fs.mkdtempSync(join(tmpdir(), 'openscene-theme-profile-')));
const evidence = process.env.OPENSCENE_THEME_EVIDENCE || join(tmpdir(), 'openscene-ds24-evidence'); fs.mkdirSync(evidence, { recursive: true });
require('../out/main/index.js');
async function run() {
  let win;
  for (let i=0;i<100;i++) { win=BrowserWindow.getAllWindows()[0]; if(win && !win.webContents.isLoading()) break; await new Promise(r=>setTimeout(r,100)); }
  win.webContents.setBackgroundThrottling(false);
  const js = code => win.webContents.executeJavaScript(code);
  await js(`localStorage.setItem('openscene.language', 'en')`);
  win.reload(); await new Promise(r=>setTimeout(r,1000));
  const click = label => js(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent===${JSON.stringify(label)}); if(b)b.click();})()`);
  await click('Skip setup');
  await js(`document.querySelector('.desktop-shell__settings').click()`);
  await new Promise(r=>setTimeout(r,300));
  await click('Appearance');
  const results=[];
  const families={theorvane:'Theorvane',catppuccin:'Catppuccin','tokyo-night':'Tokyo Night',nord:'Nord',github:'GitHub',gruvbox:'Gruvbox',solarized:'Solarized'};
  for(const mode of ['light','dark'])for(const [family,label]of Object.entries(families)){
    await click(mode==='light'?'Light':'Dark');
    await js(`[...document.querySelectorAll('.settings-preset-card')].find(b=>b.querySelector('strong').textContent===${JSON.stringify(label)}).click()`);
    await new Promise(r=>setTimeout(r,500));
    const result=await js(`({family:document.documentElement.dataset.theme,mode:document.documentElement.dataset.themeMode,bg:getComputedStyle(document.body).backgroundColor,fg:getComputedStyle(document.body).color,selected:document.querySelectorAll('.settings-preset-card[aria-pressed="true"]').length})`);
    if(result.family!==family||result.mode!==mode||result.selected!==1)throw Error(JSON.stringify(result));
    results.push(result);
    fs.writeFileSync(`${evidence}/${family}-${mode}.png`,(await win.webContents.capturePage()).toPNG());
  }
  fs.writeFileSync(`${evidence}/matrix.json`,JSON.stringify(results,null,2));
  console.log('MATRIX COMPLETE',results.length); app.quit();
}
app.whenReady().then(()=>setTimeout(()=>run().catch(e=>{console.error(e);app.exit(1)}),1000));
setTimeout(()=>app.exit(2),30000);
