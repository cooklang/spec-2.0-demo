/*
 * pages.js — the three reference pages next to the demo: rules.html (what the stack
 * machine does), tables.html (what it looks up to weigh a recipe) and issues.html
 * (what is known to come out wrong).
 *
 * The prose is in src/pages/*.html. Everything that can be counted is filled in here
 * from src/tables.js and from running the machine over every recipe, choice and
 * toggle, so the pages cannot drift from the code. Called by build.js.
 */
const fs = require('fs'), path = require('path');
const here = __dirname;
const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const num = n => String(Math.round(n * 1000) / 1000);
const table = (head, rows, cls = []) => '<table><tr>' + head.map((h, i) => '<th' + (cls[i] ? ' class="' + cls[i] + '"' : '') + '>' + h + '</th>').join('') + '</tr>' +
  rows.map(r => '<tr>' + r.map((c, i) => '<td' + (cls[i] ? ' class="' + cls[i] + '"' : '') + '>' + c + '</td>').join('') + '</tr>').join('') + '</table>';
const uniq = list => [...new Set(list)];

const PAGES = [
  ['rules.html', 'Machine rules', 'Stack machine rules', 'Every rule the stack machine in the Cooklang spec 2.0 demo follows, in order.'],
  ['tables.html', 'Weight tables', 'Weight tables', 'The unit, density and weight-of-one tables the stack machine needs to turn recipe amounts into grams. Every number is illustrative.'],
  ['issues.html', 'Known issues', 'Known issues', 'What is known to come out wrong when the stack machine runs the recipes in the Cooklang spec 2.0 demo.'],
];

// every run of the machine: each recipe under nothing, each choice option and each toggle
function runAll({ recipes, P, A, M, T, slug }) {
  const runs = [];
  for (const rc of recipes) {
    const a = A.analyse(P.parse(rc.src));
    const sels = [{}];
    for (const c of a.labels.choices) for (const o of c.options) sels.push({ choices: { [c.name]: o } });
    for (const t of a.labels.toggles) sels.push({ toggles: { [t]: true } });
    sels.forEach((sel, i) => runs.push({ recipe: rc.name, slug: slug(rc.name), first: i === 0, res: M.run(JSON.parse(P.parse(rc.src, sel)), T) }));
  }
  return runs;
}

// ---------------------------------------------------------------- tables.html
function tablesPage(runs, T, nRecipes, sources) {
  // every ingredient amount once: recipe + ingredient + the amount as written
  const seen = new Map();
  for (const run of runs) for (const x of run.res.ledger.rows) if (x.amount) seen.set(run.recipe + '|' + x.canon + '|' + x.amount.text, Object.assign({ recipe: run.recipe, canon: x.canon }, x.amount));
  const amounts = [...seen.values()];
  const kind = x => x.via || (x.why === 'no amount' ? 'no amount' : x.why === 'count' ? 'no one' : 'bad unit');
  const by = {};
  for (const x of amounts) (by[kind(x)] = by[kind(x)] || []).push(x);
  const n = k => (by[k] || []).length;
  const low = s => String(s).toLowerCase();
  // amounts on a reference to an ingredient (@&garlic{4%cloves}) use the same tables
  const refs = new Map();
  for (const run of runs) for (const x of run.res.refAmounts) refs.set(run.recipe + '|' + x.canon + '|' + x.text, x);
  const ingRefs = [...refs.values()].filter(x => x.isIng);
  const usedBy = (k, canon) => uniq((by[k] || []).concat(ingRefs.filter(x => x.via === k)).filter(x => low(x.canon) === canon).map(x => x.text));

  const paths = table(['The amount is', 'The machine uses', 'Weight', 'Amounts', 'Ledger says'], [
    ['a weight (<code>200%g</code>, <code>4%oz</code>)', 'the unit table', 'amount × factor', n('mass'), 'as written'],
    ['a volume, and the ingredient has a density', 'the unit table and the density', 'amount × factor × density', n('density'), 'as written'],
    ['a volume of a liquid with no density', 'the unit table', 'amount × factor × 1', n('liquid'), 'as written'],
    ['a volume of a solid with no density', 'the unit table', 'amount × factor × 1', n('no density'), 'estimated'],
    ['a count (<code>3</code>, <code>2%cloves</code>), and the ingredient has a weight of one', 'the weight of one and the waste', 'count × weight of one × (1 − waste)', n('count'), 'estimated'],
    ['a count, and there is no weight of one', 'nothing', 'none', n('no one'), 'incomplete'],
    ['in a unit the table does not know', 'nothing', 'none', n('bad unit'), 'incomplete'],
    ['missing (<code>@salt{}</code>)', 'nothing', 'none', n('no amount'), 'incomplete'],
  ], ['', '', '', 'num', '']);

  // every unit written anywhere in a recipe: {2%tbsp}, {4%oz|115%g}, a timer, a reference
  const usedUnits = new Set(sources.flatMap(src => [...src.matchAll(/%\s*([^{}|%]+?)\s*[}|]/g)].map(m => low(m[1]))));
  const unitRows = k => Object.entries(T.units).filter(([, v]) => v[0] === k).sort((a, b) => a[1][1] - b[1][1] || a[0].localeCompare(b[0]));
  const grouped = k => { const m = new Map(); for (const [u, [, f]] of unitRows(k)) m.set(f, (m.get(f) || []).concat(u)); return [...m]; };
  const unitTable = (k, what) => table([what, 'Spellings', 'Used here'], grouped(k).map(([f, us]) =>
    [num(f), us.map(u => '<code>' + esc(u) + '</code>').join(' '), us.filter(u => usedUnits.has(u)).map(esc).join(', ') || '<span class="soft">no</span>']), ['num', '', '']);
  
  const ing = Object.entries(T.ingredients);
  const dens = ing.filter(([, r]) => r.density != null).sort((a, b) => a[0].localeCompare(b[0]));
  const densUsed = dens.filter(([k]) => usedBy('density', k).length);
  const one = ing.filter(([, r]) => r.unit_weight != null).sort((a, b) => a[0].localeCompare(b[0]));
  const oneUsed = one.filter(([k]) => usedBy('count', k).length);
  const missing = k => { const m = new Map(); for (const x of by[k] || []) m.set(low(x.canon), uniq((m.get(low(x.canon)) || []).concat(x.text))); return [...m].sort((a, b) => a[0].localeCompare(b[0])); };
  const phaseOf = c => (T.ingredients[c] || {}).phase || 'not in the table';
  const cols = [
    ['phase', 'solid or liquid', r => r.phase != null],
    ['kcal', 'kcal per 100 g', r => r.kcal != null],
    ['yields', 'the share of the weight kept after an action (cook: 0.75)', r => r.yields],
    ['states', 'a state that replaces the action\'s own (soak: rehydrated)', r => r.states],
    ['absorbs', 'how many times its weight it reaches when liquid is added', r => r.absorbs],
    ['parts', 'what it splits into, and the share of each (yolks, whites)', r => r.parts],
    ['volatile, dry', 'it can boil off, and the share that is left when it has', r => r.volatile],
    ['abv', 'alcohol by volume, to take its kcal out when it boils off', r => r.abv],
    ['soluble', 'it dissolves, so it leaves with the liquid it is in', r => r.soluble],
  ];
  const noAmount = uniq((by['no amount'] || []).map(x => x.canon)).sort((a, b) => a.localeCompare(b));

  return {
    n_recipes: nRecipes, n_amounts: amounts.length, paths, n_refs: refs.size, n_ing_refs: ingRefs.length,
    n_units: Object.keys(T.units).length,
    units_mass: unitTable('mass', 'Grams'), units_vol: unitTable('vol', 'Millilitres'),
    count_units: T.countUnits.map(u => '<code>' + esc(u) + '</code>' + (usedUnits.has(low(u)) ? '' : '<span class="soft">*</span>')).join(' ') +
      ' <span class="soft">(* not used by a recipe here)</span>',
    units_other: unitRows('time').concat(unitRows('temp')).map(([u]) => '<code>' + esc(u) + '</code>').join(' '),
    n_density: dens.length, n_density_used: densUsed.length,
    density: table(['Ingredient', 'g per ml', 'Used for'], dens.map(([k, r]) => [esc(k), num(r.density), usedBy('density', k).map(esc).join(', ') || '<span class="soft">not used</span>']), ['nm', 'num', '']),
    density_missing: table(['Ingredient', 'In the table as', 'Amounts'], missing('liquid').concat(missing('no density')).sort((a, b) => a[0].localeCompare(b[0]))
      .map(([k, texts]) => [esc(k), phaseOf(k), texts.map(esc).join(', ')]), ['nm', '', '']),
    n_one: one.length, n_one_used: oneUsed.length,
    one: table(['Ingredient', 'g for one', 'Waste', 'Used for'], one.map(([k, r]) => [esc(k), num(r.unit_weight), r.waste ? Math.round(r.waste * 100) + '%' : '', usedBy('count', k).map(esc).join(', ') || '<span class="soft">not used</span>']), ['nm', 'num', 'num', '']),
    one_missing: missing('no one').length ? table(['Ingredient', 'Amounts'], missing('no one').map(([k, t]) => [esc(k), t.map(esc).join(', ')]), ['nm', '']) : '<p>None.</p>',
    bad_unit: missing('bad unit').length ? table(['Ingredient', 'Amounts'], missing('bad unit').map(([k, t]) => [esc(k), t.map(esc).join(', ')]), ['nm', '']) : '<p>None.</p>',
    n_no_amount: noAmount.length, no_amount: noAmount.map(esc).join(', '),
    n_rows: ing.length,
    columns: table(['Column', 'What it says', 'Rows that have it'], cols.map(([c, what, has]) => ['<code>' + c + '</code>', what, ing.filter(([, r]) => has(r)).length]), ['nm', '', 'num']),
    // for issues.html
    _via: { density: n('density'), liquid: n('liquid') },
  };
}

// ---------------------------------------------------------------- rules.html
function rulesPage(T) {
  const verbs = Object.entries(T.verbs).sort((a, b) => a[0].localeCompare(b[0]));
  return {
    n_verbs: verbs.length,
    verbs: table(['Verb', 'Class', 'Leaves', 'Touches', 'Needs heat'], verbs.map(([v, x]) => [
      '<code>' + esc(v) + '</code>', x.cls, x.state ? esc(x.state) : '',
      ['wait', 'configure', 'sink', 'transfer', 'discard'].includes(x.cls) && !x.state ? '' : (x.marks || (x.cls === 'combine' ? 'all' : 'named')) + (x.solids ? ', solids only' : ''),
      x.heat ? 'yes' : '']), ['nm', '', '', '', '']),
  };
}

// ---------------------------------------------------------------- issues.html
function issuesPage(runs, T, nRecipes, via) {
  const link = run => '<a href="index.html#' + esc(run.slug) + '">' + esc(run.recipe) + '</a>';
  // kind -> recipe -> what the reports of that kind said
  const where = {};
  for (const run of runs) for (const r of run.res.reports) {
    if (!r.kind) continue;
    const k = where[r.kind] = where[r.kind] || new Map();
    if (!k.has(run.recipe)) k.set(run.recipe, { run, items: [] });
    const got = k.get(run.recipe).items;
    for (const it of r.items || (r.clause ? ['clause ' + r.clause] : [])) if (!got.includes(it)) got.push(it);
  }
  const short = { noAction: s => 'step ' + s, unnamed: s => 'step ' + s, listed: s => 'step ' + s, carried: s => 'clause ' + s, twoHomes: s => 'clause ' + s };
  const whereHTML = kind => {
    const k = where[kind];
    if (!k || !k.size) return '<b>Where:</b> in no recipe here.';
    return '<b>Where:</b> ' + [...k.values()].map(({ run, items }) => link(run) + (items.length ? ': ' + items.map(short[kind] || (s => s)).map(esc).join(', ') : '')).join(' · ') + '.';
  };
  const out = {};
  for (const kind of ['carried', 'tooMuch', 'missingRef', 'listed', 'joined', 'noAction', 'cantSplit', 'threeWay', 'declared', 'emptyDish', 'twoHomes',
    'noRow', 'unit', 'unknownVerb', 'unknownWord', 'cold', 'unnamed', 'noRounds', 'twoDurations', 'noQty']) out['where:' + kind] = whereHTML(kind);

  const onions = Object.keys(T.ingredients).filter(k => /^((yellow |white )?onions?|лук|oignons?)$/.test(k));
  const firsts = runs.filter(r => r.first);
  out.by_recipe = firsts.map(run => {
    const reps = run.res.reports, d = run.res.dish;
    return '<details class="recipe"><summary>' + esc(run.recipe) + '<span>' + (reps.length ? reps.length + (reps.length > 1 ? ' reports' : ' report') : 'nothing to report') + '</span></summary>' +
      '<p>' + link(run) + ': ' + (d && d.container ? esc(run.res.clauses.length + ' clauses, ' + Math.round(d.mass) + ' g in the ' + d.container) : 'no dish') + '</p>' +
      (reps.length ? '<ul>' + reps.map(r => '<li><span class="lvl ' + r.level + '">' + (r.level === 'info' ? 'note' : r.level) + '</span><span>' + esc(r.msg) + '</span></li>').join('') + '</ul>' : '') +
      '</details>';
  }).join('\n');
  return Object.assign(out, { n_recipes: nRecipes, n_runs: runs.length, n_via_density: via.density, n_via_liquid: via.liquid,
    n_onion_rows: onions.length, onion_rows: onions.map(k => '<code>' + esc(k) + '</code>').join(' ') });
}

// ---------------------------------------------------------------- the shell
// `<li class="r">` in an <ol class="rules"> gets a number and an anchor; {{ref:id}} is the
// number of the rule with that id and {{id:id}} its anchor, on any of the pages.
function numberRules(html) {
  const ids = {};
  let n = 0;
  html = html.replace(/<li class="r"(?: id="([^"]+)")?>([\s\S]*?)(?=<li class="r"|<\/ol>\s*(?:\n<h2|\n<p|$))/g, (m, id, body) => {
    n++;
    if (id) ids[id] = n;
    const end = body.lastIndexOf('</li>');
    return '<li class="r" id="r' + n + '"><a class="n" href="#r' + n + '">' + n + '</a><div>' + body.slice(0, end).trim() + '</div></li>\n  ';
  });
  return { html, ids };
}

function build(ctx) {
  const { recipes, T, tokens } = ctx;
  const css = tokens + '\n' + fs.readFileSync(path.join(here, 'pages', 'page.css'), 'utf8');
  const runs = runAll(ctx);
  const rules = numberRules(fs.readFileSync(path.join(here, 'pages', 'rules.html'), 'utf8'));
  const tdata = tablesPage(runs, T, recipes.length, recipes.map(r => r.src));
  const data = { 'rules.html': rulesPage(T), 'tables.html': tdata, 'issues.html': issuesPage(runs, T, recipes.length, tdata._via) };
  const bodies = { 'rules.html': rules.html };
  const out = {};
  for (const [file, navName, title, description] of PAGES) {
    let body = bodies[file] || fs.readFileSync(path.join(here, 'pages', file), 'utf8');
    body = body.replace(/\{\{(ref|id):([\w-]+)\}\}/g, (m, what, id) => {
      if (rules.ids[id] == null) throw new Error(file + ': no rule with id ' + id);
      return what === 'ref' ? rules.ids[id] : 'r' + rules.ids[id];
    }).replace(/\{\{([\w:]+)\}\}/g, (m, key) => {
      if (data[file][key] == null) throw new Error(file + ': nothing to fill {{' + key + '}} with');
      return data[file][key];
    });
    const nav = '<a href="index.html">Recipe flow</a>' + PAGES.map(([f, n]) => '<a href="' + f + '"' + (f === file ? ' aria-current="page"' : '') + '>' + n + '</a>').join('') +
      '<a href="https://github.com/cooklang/spec-2.0-demo">Code on GitHub</a>';
    out[file] = '<!doctype html>\n<html lang="en">\n<head>\n<meta charset="utf-8">\n<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n' +
      '<title>' + esc(title) + ' · Cooklang Recipe Flow</title>\n<meta name="description" content="' + esc(description) + '">\n' +
      '<link rel="preconnect" href="https://fonts.googleapis.com">\n<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>\n' +
      '<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:opsz,wght@12..96,600;12..96,800&family=IBM+Plex+Sans:ital,wght@0,400;0,500;0,600;1,400&family=IBM+Plex+Mono:wght@400;500&display=swap">\n' +
      '<style>\n' + css + '</style>\n</head>\n<body>\n<div class="wrap">\n  <header class="bar">\n    <h1>' + esc(title) + '<small>Cooklang Recipe Flow: the stack machine</small></h1>\n' +
      '    <nav class="pages" aria-label="Pages">' + nav + '</nav>\n  </header>\n  <main class="plate">\n' + body.trim() + '\n  </main>\n' +
      '  <footer>Written by <code>node build.js</code> from <code>src/pages/</code>, <code>src/tables.js</code> and a run of every recipe.</footer>\n</div>\n</body>\n</html>\n';
  }
  return out;
}

module.exports = { build, PAGES };
