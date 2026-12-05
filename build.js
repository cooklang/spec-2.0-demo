// node build.js  ->  index.html: src/template.html + the scripts in src/ + every recipe under recipes/, inlined.
// The result is one static file: open it from disk or serve it with GitHub Pages.
// It also writes rules.html, tables.html and issues.html, the reference pages for the stack machine.
// node build.js --check (part of npm test) writes nothing and fails if any of the four is out of date.
const fs = require('fs'), path = require('path');
const here = __dirname;
const GROUPS = [
  ['demo', 'Written for this demo'],
  ['examples', 'Spec 2.0 examples'],
  ['pack', 'Recipe pack, converted by hand'],
  ['bases', 'Bases (used by other recipes)'],
];
const recipes = GROUPS.flatMap(([dir, group]) =>
  fs.readdirSync(path.join(here, 'recipes', dir)).filter(f => f.endsWith('.cook')).sort()
    .sort((a, b) => (b === 'Pancakes.cook') - (a === 'Pancakes.cook'))
    .map(f => ({ group, name: f.replace(/\.cook$/, ''), src: fs.readFileSync(path.join(here, 'recipes', dir, f), 'utf8') })));
const read = (...p) => fs.readFileSync(path.join(here, ...p), 'utf8');
const script = js => js.replace(/<\/script/gi, '<\\/script');
const core = read('src', 'dag-core.js');
// the parser: cooklang-rs, spec-2.0 branch, built to wasm (see vendor/README.md)
const glue = read('vendor', 'cooklang_wasm.js');
const wasm = fs.readFileSync(path.join(here, 'vendor', 'cooklang_wasm_bg.wasm')).toString('base64');
const json = JSON.stringify(recipes).replace(/<\//g, '<\\/');
const page = fs.readFileSync(path.join(here, 'src', 'template.html'), 'utf8')
  .replace('/*__WASM_GLUE__*/', () => script(glue))
  .replace('/*__PARSER__*/', () => script(read('src', 'parser.js')))
  .replace('/*__ADAPTER__*/', () => script(read('src', 'adapter.js')))
  .replace('/*__TABLES__*/', () => script(read('src', 'tables.js')))
  .replace('/*__MACHINE__*/', () => script(read('src', 'machine.js')))
  .replace('/*__MACHINE_VIEW__*/', () => script(read('src', 'machine-view.js')))
  .replace('/*__WASM_B64__*/', () => wasm)
  .replace('/*__CORE__*/', () => script(core))
  .replace('/*__RECIPES__*/[]', () => json);
// title, fonts and styles go in <head>; the rest is the body
const cut = page.indexOf('</style>') + '</style>'.length;
const html = '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n' +
  page.slice(0, cut) + '\n</head>\n<body>\n' + page.slice(cut).trim() + '\n</body>\n</html>\n';
const built = { 'index.html': html };

// the reference pages: rules.html, tables.html, issues.html (see src/pages.js)
const P = require('./src/parser.js');
P.load(path.join(here, 'vendor'));
const tpl = read('src', 'template.html');
const tokens = tpl.slice(tpl.indexOf(':root {'), tpl.indexOf('* { box-sizing'));
const pages = require('./src/pages.js').build({ recipes, P, A: require('./src/adapter.js'), M: require('./src/machine.js'),
  T: require('./src/tables.js'), slug: require('./src/dag-core.js').slug, tokens });
Object.assign(built, pages);

// node build.js --check writes nothing and fails if a built page on disk is out of date
const check = process.argv.includes('--check');
let stale = 0;
for (const [file, text] of Object.entries(built)) {
  const at = path.join(here, file);
  if (!check) { fs.writeFileSync(at, text); console.log(file + ':', file === 'index.html' ? recipes.length + ' recipes, ' : '', text.length, 'bytes'); }
  else if (!fs.existsSync(at) || fs.readFileSync(at, 'utf8') !== text) { stale++; console.log('FAIL', file, 'is out of date: run node build.js'); }
}
if (check) { console.log(Object.keys(built).length + ' built pages checked, ' + stale + ' out of date'); process.exit(stale ? 1 : 0); }
