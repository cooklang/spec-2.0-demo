// node test/machine.js — the stack machine over every recipe, choice option and toggle.
// Fails if a run throws, if the machine and the parser's graph disagree about what
// reaches the dish, if half-typed source makes the machine or its view throw, or if
// the omelette's run differs from test/golden/. `--update` rewrites the golden file.
const { files, fs, path } = require('./load.js');
const P = require('../src/parser.js');
const A = require('../src/adapter.js');
const T = require('../src/tables.js');
const M = require('../src/machine.js');
const V = require('../src/machine-view.js');

let runs = 0, bad = 0;
const fail = (...msg) => { bad++; console.log('FAIL', ...msg); };

// the ingredients the graph says end in the dish: every leaf behind the root step
function graphLeaves(g) {
  const seen = new Set(), leaves = new Set();
  const walk = k => {
    if (k == null || seen.has(k)) return;
    seen.add(k);
    for (const i of g.steps[k].inputs) {
      if (i.type === 'ingredient') leaves.add(i.ingredient);
      else if (i.type === 'step') walk(i.from);
    }
  };
  walk(g.root);
  return leaves;
}

function check(name, src, sel) {
  runs++;
  const tag = name + ' ' + JSON.stringify(sel);
  let out, res;
  try {
    out = JSON.parse(P.parse(src, sel));
    res = M.run(out, T);
    res.clauses.forEach((c, n) => V.stepHTML(res, n));
    V.ledgerHTML(res); V.reportsHTML(res);
  } catch (e) { return fail('error:', tag, e.stack); }
  if (!res.ok) return fail('no run:', tag);

  // 1. nothing gets into the dish that the graph does not send there, except what
  //    was already sitting in a container a step names (the machine reports those)
  const leaves = graphLeaves(out.graph);
  const rows = res.ledger.rows;
  const stray = rows.filter(x => x.ends.kind === 'dish' && !leaves.has(x.ing) && !x.joinedAt);
  if (stray.length) fail('in the dish but not behind the root step:', tag, stray.map(x => x.name).join(', '));
  // 2. everything the graph sends there arrives, unless the machine threw it away
  for (const i of leaves) {
    const mine = rows.filter(x => x.ing === i);
    if (!mine.length) { fail('never pushed:', tag, out.recipe.ingredients[i].name); continue; }
    if (!mine.some(x => x.ends.kind === 'dish' || x.ends.kind === 'discarded')) fail('lost on the way:', tag, out.recipe.ingredients[i].name, '→', mine.map(x => x.ends.text).join('; '));
  }
  // 3. every ingredient the graph gives a step is pushed exactly once
  const pushed = new Map();
  for (const x of rows) if (!x.part) pushed.set(x.ing, (pushed.get(x.ing) || 0) + 1);
  const wanted = new Set(out.graph.steps.filter(s => s.active && !s.list).flatMap(s => s.inputs.filter(i => i.type === 'ingredient').map(i => i.ingredient)));
  for (const i of wanted) if (pushed.get(i) !== 1) fail('pushed', pushed.get(i) || 0, 'times:', tag, out.recipe.ingredients[i].name);
  // 4. weight only changes for a reason: no material ends heavier than everything that came in
  const inG = rows.reduce((s, x) => s + (x.entry || 0), 0), outG = rows.filter(x => x.ends.kind !== 'split').reduce((s, x) => s + (x.exit || 0), 0);
  if (outG > inG * 1.001 + 0.01) fail('more weight out than in:', tag, Math.round(inG), '→', Math.round(outG));
  return res;
}

for (const f of files) {
  const name = path.basename(f, '.cook');
  const src = fs.readFileSync(f, 'utf8');
  const a = A.analyse(P.parse(src));
  const sels = [{}];
  for (const c of a.labels.choices) for (const o of c.options) sels.push({ choices: { [c.name]: o } });
  for (const t of a.labels.toggles) sels.push({ toggles: { [t]: true } });
  for (const sel of sels) check(name, src, sel);

  // the page redraws as you type: no prefix of a recipe may make the machine throw
  for (let cut = 0; cut < src.length; cut += 23) {
    try {
      const res = M.run(P.parse(src.slice(0, cut)), T);
      res.clauses.forEach((c, n) => V.stepHTML(res, n));
      V.ledgerHTML(res); V.reportsHTML(res);
    } catch (e) { fail('half-typed source:', name, 'cut at', cut, e.stack); break; }
  }
}

// the worked example, op by op
const golden = path.join(__dirname, 'golden', 'mushroom-omelette.txt');
const omelette = files.find(f => f.endsWith('Mushroom Omelette.cook'));
const got = M.text(M.run(P.parse(fs.readFileSync(omelette, 'utf8')), T)) + '\n';
if (process.argv.includes('--update')) { fs.mkdirSync(path.dirname(golden), { recursive: true }); fs.writeFileSync(golden, got); console.log('golden file written'); }
else if (!fs.existsSync(golden) || fs.readFileSync(golden, 'utf8') !== got) fail('the omelette run differs from test/golden/mushroom-omelette.txt (node test/machine.js --update after a wanted change)');

console.log(runs + ' machine runs over ' + files.length + ' recipes, ' + bad + ' failed');
process.exit(bad ? 1 : 0);
