#!/usr/bin/env node
/**
 * Keeps the English fallback embedded in waby-loan.html identical to locales/en.json.
 *
 *   node scripts/sync_i18n_fallback.js           rewrite the embedded block from locales/en.json
 *   node scripts/sync_i18n_fallback.js --check   change nothing; exit 1 if the page is out of date (use in CI/tests)
 *
 * Optional: [--html path/to/waby-loan.html] [--en path/to/en.json]
 * The block sits between the I18N_FALLBACK:BEGIN / :END markers in the page. Never edit it by hand.
 */
const fs = require('fs');
const path = require('path');

const args = process.argv.slice(2);
const flag = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : null; };
const root = path.resolve(__dirname, '..');
const htmlPath = path.resolve(flag('--html') || path.join(root, 'public', 'admin', 'index.html'));
const enPath = path.resolve(flag('--en') || path.join(root, 'public', 'admin', 'locales', 'en.json'));
const checkOnly = args.includes('--check');

const BEGIN = '/* I18N_FALLBACK:BEGIN (generated from locales/en.json by scripts/sync_i18n_fallback.js, do not edit) */';
const END = '/* I18N_FALLBACK:END */';

function flatten(obj, prefix = '', out = {}) {
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object') flatten(v, key, out); else out[key] = String(v);
  }
  return out;
}

function buildBlock(enJson) {
  const flat = flatten(enJson);
  const body = Object.keys(flat).sort().map((k) => `  ${JSON.stringify(k)}: ${JSON.stringify(flat[k])}`).join(',\n');
  // "</" is escaped so no string can ever close the surrounding <script> element.
  return `${BEGIN}\nconst I18N_FALLBACK_EN = {\n${body}\n};\n${END}`.replace(/<\//g, '<\\/');
}

const en = JSON.parse(fs.readFileSync(enPath, 'utf8'));
const html = fs.readFileSync(htmlPath, 'utf8');
const start = html.indexOf('/* I18N_FALLBACK:BEGIN');
const stop = html.indexOf(END);
if (start < 0 || stop < start) { console.error(`Markers not found in ${htmlPath}`); process.exit(2); }
const updated = html.slice(0, start) + buildBlock(en) + html.slice(stop + END.length);

if (updated === html) { console.log(`OK  ${path.basename(htmlPath)} fallback already matches ${path.basename(enPath)} (${Object.keys(flatten(en)).length} keys)`); process.exit(0); }
if (checkOnly) { console.error(`OUT OF DATE  the English fallback in ${path.basename(htmlPath)} differs from ${path.basename(enPath)}. Run: node scripts/sync_i18n_fallback.js`); process.exit(1); }
fs.writeFileSync(htmlPath, updated);
console.log(`UPDATED  ${path.basename(htmlPath)} (${Object.keys(flatten(en)).length} keys)`);
