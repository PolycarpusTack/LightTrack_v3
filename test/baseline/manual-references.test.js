/**
 * docs/LIGHTTRACK_MANUAL.md and README.md may only name things that exist: files, links,
 * npm scripts, keyboard shortcuts and environment variables. The previous manual and
 * README described folders, scripts and shortcuts that were never there.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const SCRIPTS = Object.keys(require('../../package.json').scripts);
const HELP = fs.readFileSync(path.join(ROOT, 'src', 'renderer', 'js', 'modules', 'help.js'), 'utf8');
const MAIN = fs.readFileSync(path.join(ROOT, 'src', 'main', 'index.js'), 'utf8');

const SKIP = new Set(['node_modules', 'out', 'dist', 'coverage', 'test-results', '.git']);
function walk(dir, files = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIP.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, files);
    else files.push(full);
  }
  return files;
}
const FILES = walk(ROOT);
const BASENAMES = new Set(FILES.map(f => path.basename(f)));
const SOURCE = FILES
  .filter(f => /\.(js|ts|json|yml)$/.test(f) && !f.includes(`${path.sep}docs${path.sep}`))
  .map(f => fs.readFileSync(f, 'utf8'))
  .join('\n');

const TOP = /^(src|test|scripts|docs|browser-extension|\.github|build)\//;
const DOCS = ['docs/LIGHTTRACK_MANUAL.md', 'README.md'];

describe.each(DOCS)('manual references in %s', doc => {
  const MANUAL = fs.readFileSync(path.join(ROOT, doc), 'utf8');
  const codeSpans = [...MANUAL.matchAll(/`([^`\n]+)`/g)].map(m => m[1]);

  test('manual references: every repository path exists', () => {
    const paths = codeSpans.filter(s => TOP.test(s) && /^[\w./-]+$/.test(s));
    expect(paths.filter(p => !fs.existsSync(path.join(ROOT, p)))).toEqual([]);
  });

  test('manual references: every relative link exists', () => {
    const links = [...MANUAL.matchAll(/\]\(([^)#\s]+)(?:#[^)]*)?\)/g)].map(m => m[1]).filter(l => !/^[a-z]+:/i.test(l));
    const base = path.dirname(path.join(ROOT, doc));
    expect(links.filter(l => !fs.existsSync(path.resolve(base, decodeURI(l))))).toEqual([]);
  });

  test('manual references: every file name exists', () => {
    // Files the app or the harness writes at run time, not in the repository
    const written = new Set(['config.json', 'window.html', 'lighttrack-backup-YYYY-MM-DD.json']);
    // Package names such as sql.js look like file names
    const pkg = require('../../package.json');
    const packages = new Set(Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }));
    const names = codeSpans.filter(s => /^[\w.-]+\.(js|ts|json|md|yml|html|css)$/.test(s));
    expect(names.filter(n => !BASENAMES.has(n) && !written.has(n) && !packages.has(n))).toEqual([]);
  });

  test('manual references: every npm script exists', () => {
    const used = [...MANUAL.matchAll(/npm run ([\w:-]+)/g)].map(m => m[1]);
    expect([...new Set(used)].filter(s => !SCRIPTS.includes(s))).toEqual([]);
  });

  test('manual references: every keyboard shortcut is one the app has', () => {
    // help.js holds the checked shortcut table (B-11); main registers the development ones
    const shortcuts = [...MANUAL.matchAll(/\b(?:Ctrl|Alt|Shift)\+[A-Za-z0-9+]+/g)].map(m => m[0]);
    // Whole shortcuts only: Ctrl+S must not pass because Help has Ctrl+Shift+T
    const whole = (text, key) => new RegExp(`(^|[^A-Za-z0-9+])${key.replace(/\+/g, '\\+')}($|[^A-Za-z0-9+])`).test(text);
    const known = s => whole(HELP, s) || MAIN.includes(`'${s.replace(/^Ctrl\+/, 'CommandOrControl+')}'`);
    expect([...new Set(shortcuts)].filter(s => !known(s))).toEqual([]);
  });

  test('manual references: every LIGHTTRACK_ variable is read by the code', () => {
    const vars = [...MANUAL.matchAll(/\bLIGHTTRACK_[A-Z_]+\b/g)].map(m => m[0]);
    expect([...new Set(vars)].filter(v => !SOURCE.includes(v))).toEqual([]);
  });
});
