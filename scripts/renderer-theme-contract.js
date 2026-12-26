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
  // The canvas scroll surface is transparent over its parent. Check its actual
  // focused outline against the composed surface, not the root --ring token.
  const scroll = document.querySelector('.video-canvas__scroll');
  const scrollStyle = getComputedStyle(scroll);
  const composedPixel = () => {
    ctx.clearRect(0, 0, 1, 1);
    for (const fill of [getComputedStyle(scroll.parentElement).backgroundColor, scrollStyle.backgroundColor]) {
      reference.style.color = fill;
      ctx.fillStyle = getComputedStyle(reference).color;
      ctx.fillRect(0, 0, 1, 1);
    }
    return [...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3);
  };
  reference.style.color = scrollStyle.outlineColor;
  ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = getComputedStyle(reference).color; ctx.fillRect(0, 0, 1, 1);
  const outline = luminance([...ctx.getImageData(0, 0, 1, 1).data].slice(0, 3));
  {
    const background = luminance(composedPixel());
    const ratio = (Math.max(outline, background) + .05) / (Math.min(outline, background) + .05);
    checks++;
    if (ratio < 3) failures.push({ kind: 'canvas-focus-contrast', context: 'composited-canvas', ratio });
  }
  checks++;
  if (scrollStyle.outlineStyle !== 'solid' || scrollStyle.outlineWidth !== '2px' || scrollStyle.outlineOffset !== '-2px') failures.push({ kind: 'canvas-focus-geometry' });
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
  return { failures, checks };
})()
