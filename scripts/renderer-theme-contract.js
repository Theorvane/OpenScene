// Executed in a hidden Electron renderer against production styles.
(() => {
  const root = getComputedStyle(document.documentElement), reference = document.querySelector('#reference');
  const failures = [];
  let checks = 0;
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 1;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const color = token => {
    reference.style.color = `var(${token})`;
    ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = getComputedStyle(reference).color; ctx.fillRect(0, 0, 1, 1);
    return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
  };
  const luminance = rgb => rgb.map(value => value / 255).map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4).reduce((sum, value, i) => sum + value * [.2126, .7152, .0722][i], 0);
  const contrast = (a, b) => { const x = luminance(color(a)), y = luminance(color(b)); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); };
  // Resolve the real focused control, then composite every ancestor surface.
  // Positive-offset outlines sit on the parent; inset outlines sit on the control.
  const focusContexts = [];
  const focusSelectors = ['.video-canvas__scroll', '#node-new', '#node-open', '#node-library-tab', '#node-search', '#node-toolbar', '#node-output', '#node-arrange', '#node-layout', '#node-remove', '#node-select', '#node-picture', '#node-port', '#node-setting', '#node-result'];
  for (const selector of focusSelectors) {
    const element = document.querySelector(selector), style = getComputedStyle(element);
    const ancestors = [];
    for (let parent = Number.parseFloat(style.outlineOffset) > 0 ? element.parentElement : element; parent; parent = parent.parentElement) ancestors.unshift(parent);
    ctx.clearRect(0, 0, 1, 1);
    for (const ancestor of ancestors) { ctx.fillStyle = getComputedStyle(ancestor).backgroundColor; ctx.fillRect(0, 0, 1, 1); }
    const surface = [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
    ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = style.outlineColor; ctx.fillRect(0, 0, 1, 1);
    const outline = [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
    const a = luminance(outline), b = luminance(surface);
    const ratio = (Math.max(a, b) + .05) / (Math.min(a, b) + .05);
    focusContexts.push({ selector, outline, surface, ratio, offset: style.outlineOffset, width: style.outlineWidth });
    checks++;
    if (ratio < 3 || style.outlineStyle === 'none' || Number.parseFloat(style.outlineWidth) < 1) failures.push({ kind: 'node-editor-focus-contrast', selector, ratio, outlineStyle: style.outlineStyle });
    if (selector === '.video-canvas__scroll' || element.classList.contains('os-ui-button') || element.classList.contains('os-ui-input')) {
      const expectedOffset = selector === '.video-canvas__scroll' ? '-2px' : element.classList.contains('os-ui-input') ? '0px' : '1px';
      checks++;
      if (style.outlineStyle !== 'solid' || style.outlineWidth !== '2px' || style.outlineOffset !== expectedOffset) failures.push({ kind: 'node-editor-focus-geometry', selector });
    }
  }
  for (const background of ['--background', '--card', '--popover', '--sidebar', '--chrome', '--canvas', '--selection', '--input']) {
    for (const foreground of ['--foreground', '--muted-foreground', '--text-weaker']) {
      checks++;
      const ratio = contrast(foreground, background);
      if (ratio < 4.5) failures.push({ kind: 'text-contrast', foreground, background, ratio });
    }
    checks++;
    const focus = contrast('--ring', background);
    if (focus < 3) failures.push({ kind: 'focus-contrast', background, ratio: focus });
  }
  for (const [foreground, background] of [['--primary-foreground', '--primary'], ['--media-foreground', '--surface-media']]) {
    checks++;
    const ratio = contrast(foreground, background);
    if (ratio < 4.5) failures.push({ kind: 'pair-contrast', foreground, background, ratio });
  }
  checks += 3;
  if (![...document.fonts].some(face => face.family.replaceAll('"', '') === 'Geist' && face.status === 'loaded')) failures.push({ kind: 'font-not-loaded' });
  const body = getComputedStyle(document.body);
  if (!body.fontFamily.includes('Geist')) failures.push({ kind: 'font-family', actual: body.fontFamily });
  if (body.fontSize !== '14px') failures.push({ kind: 'body-size', actual: body.fontSize });
  for (const name of ['--font-mono', '--type-control', '--type-caption', '--type-section', '--type-title', '--menu-surface', '--chat-composer-surface', '--chat-code-surface', '--track-video', '--track-audio', '--track-caption']) {
    checks++;
    if (!root.getPropertyValue(name).trim()) failures.push({ kind: 'missing-role', name });
  }
  for (const foreground of ['--success', '--warning', '--destructive', '--info']) for (const background of ['--card', '--secondary']) {
    checks++;
    const ratio = contrast(foreground, background);
    if (ratio < 4.5) failures.push({ kind: 'status-card-contrast', foreground, background, ratio });
  }
  const caption = getComputedStyle(document.querySelector('#authored-caption'));
  for (const [property, expected] of [['fontSize', '64px'], ['fontFamily', 'UserSubtitle'], ['letterSpacing', 'normal'], ['fontSizeAdjust', 'none']]) {
    checks++;
    if (caption[property] !== expected) failures.push({ kind: 'authored-caption', property, actual: caption[property], expected });
  }
  return { failures, checks, focusContexts };
})()
