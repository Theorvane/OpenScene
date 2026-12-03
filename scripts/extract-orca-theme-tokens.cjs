// Read-only inventory of design values from an installed Orca desktop ASAR.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const postcss = require(require.resolve('postcss', { paths: [path.dirname(require.resolve('vite/package.json'))] }));
const archive = process.argv[2] || '/Applications/Orca.app/Contents/Resources/app.asar';
const destination = process.argv[3] || 'docs/design/orca-design-tokens.json';
const fd = fs.openSync(archive, 'r');
function read(at, size) { const bytes = Buffer.alloc(size); if (fs.readSync(fd, bytes, 0, size, at) !== size) throw new Error('Truncated ASAR'); return bytes; }
try {
  const start = read(0, 16), dataOffset = 8 + start.readUInt32LE(4);
  const header = JSON.parse(read(16, start.readUInt32LE(12)).toString());
  const entries = [];
  const walk = (node, prefix = '') => {
    for (const [name, child] of Object.entries(node.files || {})) {
      const file = prefix ? `${prefix}/${name}` : name;
      if (child.files) walk(child, file);
      else if (file.startsWith('out/renderer/') && file.endsWith('.css')) entries.push([file, child]);
    }
  };
  walk(header);
  const stylesheets = [], missing = [], names = new Set();
  for (const [file, item] of entries.sort(([a], [b]) => a.localeCompare(b))) {
    const unpacked = `${archive}.unpacked/${file}`;
    if (item.unpacked && !fs.existsSync(unpacked)) { missing.push(file); continue; }
    const bytes = item.unpacked ? fs.readFileSync(unpacked) : read(dataOffset + Number(item.offset), item.size);
    const rules = [];
    postcss.parse(bytes.toString(), { from: file }).walkRules(rule => {
      const declarations = [];
      rule.each(node => {
        if (node.type !== 'decl' || !node.prop.startsWith('--') || node.prop.startsWith('--tw-')) return;
        names.add(node.prop); declarations.push({ name: node.prop, value: node.value, ...(node.important ? { important: true } : {}) });
      });
      if (!declarations.length) return;
      const conditions = [];
      for (let parent = rule.parent; parent; parent = parent.parent) if (parent.type === 'atrule') conditions.unshift(`@${parent.name} ${parent.params}`.trim());
      rules.push({ selector: rule.selector, conditions, declarations });
    });
    stylesheets.push({ file, sha256: crypto.createHash('sha256').update(bytes).digest('hex'), rules });
  }
  const result = { source: 'Installed Orca desktop renderer stylesheets; extracted design values only, no application code or user settings', excluded: ['Tailwind --tw-* implementation mechanics', 'Mobile-web bundle (desktop scope only)'], uniqueCustomProperties: names.size, missingStylesheets: missing, stylesheets };
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  fs.writeFileSync(destination, JSON.stringify(result, null, 2) + '\n');
  console.log(`${stylesheets.length} stylesheets; ${names.size} custom properties; ${stylesheets.reduce((sum, sheet) => sum + sheet.rules.reduce((count, rule) => count + rule.declarations.length, 0), 0)} declarations; ${missing.length} missing`);
} finally { fs.closeSync(fd); }
