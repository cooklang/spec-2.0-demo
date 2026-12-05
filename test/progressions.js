// node test/progressions.js — what happens to single ingredients, checked against what
// a cook reading the recipe would say. The expectations below are written from the
// .cook files, not copied from the machine's output.
//
//   'name'      the ledger row with that name (the whole ingredient, not a part taken
//               from it); 'name#2' is the second such row
//   states      the row's states, in order, joined with ' → ' ('' for none)
//   has / not   states that must / must not be among them
//   out         weight at the end in grams, within 1.5 g
//   ends        'dish', 'discarded', 'by-product', 'left' or 'split'
const { files, fs, path } = require('./load.js');
const P = require('../src/parser.js');
const T = require('../src/tables.js');
const M = require('../src/machine.js');

const EXPECT = {
  'Espresso Brownies': {
    'unsalted butter': { states: 'melted → mixed → folded → baked' },
    'sugar': { states: 'mixed → folded → baked' },
    'eggs': { states: 'mixed → folded → baked' },
    'all-purpose flour': { states: 'folded → baked', ends: 'dish' },
    'cocoa powder': { states: 'folded → baked' },
    'fresh brewed espresso': { states: 'mixed → folded → baked' },
  },
  'Pancakes': {
    'flour': { states: 'sifted → folded → fried' },
    'milk': { has: ['mixed', 'folded'] },
    'melted butter': { has: ['mixed', 'folded'] },
    'yolks': { part: true, states: 'mixed → folded → fried' },
    'whites': { part: true, states: 'beaten → folded → fried', not: ['mixed'] },
  },
  'Vegetarian Chili': {
    'yellow onion': { states: 'diced → softened → simmered' },
    'garlic': { states: 'minced → softened → simmered' },
    'chili powder': { states: 'bloomed → simmered' },
    'olive oil': { states: 'simmered' },                   // the fat is what things soften in
    'crushed tomatoes': { states: 'simmered' },
    'kidney beans': { states: 'drained → simmered' },
    'vegetable stock': { states: 'simmered' },
    'lime juice': { states: '' },
  },
  'Weeknight Chili': {
    'ground beef': { states: 'browned → simmered', out: 340.5 },
    'yellow onion': { states: 'diced → softened → simmered' },
    'chili powder': { states: 'bloomed → simmered' },
  },
  'Pupusas Revueltas': {
    'chicken thighs': { out: 525, has: ['cooked', 'blended', 'mixed'] },   // 700 g × 0.75, once
    'masa harina': { states: 'combined → kneaded → shaped → folded → flattened → cooked' },
    'warm water': { has: ['combined', 'kneaded', 'cooked'] },
    'mozzarella': { states: 'mixed → folded → flattened → cooked' },
  },
  'Pho Bo': {
    'beef brisket': { out: 292.5, states: 'simmered → sliced' },          // 450 g × 0.65, once
    'beef bones': { has: ['blanched', 'simmered'], not: ['charred'], ends: 'discarded' },
    'onion': { states: 'halved → charred → simmered' },
    'water': { ends: 'discarded' },                                       // the blanching water
    'water#2': { states: 'simmered', ends: 'dish' },
    'water#3': { ends: 'discarded' },                                     // the noodle water
    'rice noodles': { states: 'cooked' },
    'beef sirloin': { states: 'sliced' },
  },
  'One-Pot Miso Soup': {
    'miso': { states: 'dissolved' },
    'silken tofu': { states: 'cut' },
    'green onion': { states: 'sliced' },
    'wakame': { states: '' },
    'dashi packet': { ends: 'discarded' },
  },
  'Giardiniera': {
    'cauliflower': { states: 'soaked → rinsed' },
    'celery': { states: 'diced → soaked → rinsed' },
    'water': { states: '', ends: 'discarded' },                           // the soaking brine
    'kosher salt': { ends: 'discarded' },                                 // dissolved, so it leaves with the water
    'garlic': { states: 'halved' },
  },
  'Chocolate Silk Pie': {
    'chocolate cookie crumbs': { states: 'mixed' },
    'sugar': { states: 'whisked → cooked → whipped → folded' },
    'dark chocolate': { states: 'chopped → whipped → folded' },
    'heavy cream': { has: ['whisked', 'cooked', 'whipped'] },
  },
  'Chicken Stock': {
    'chicken carcasses': { states: 'roasted → simmered' },
    'water': { states: 'simmered' },
    'onion': { states: 'halved → simmered' },
  },
  'Bread Rolls': {
    'whole milk': { has: ['warmed', 'kneaded', 'baked'] },
    'strong white flour': { states: 'mixed → combined → kneaded → shaped → baked' },
    'fresh yeast': { states: 'dissolved → combined → kneaded → shaped → baked' },
    'unsalted butter': { states: 'combined → kneaded → shaped → baked' },
  },
  'Mushroom Risotto': {
    'dried porcini': { states: 'rehydrated → fried' },
    'hot water': { not: ['soaked', 'rehydrated'] },
    'shallots': { states: 'chopped → sweated' },
    'chestnut mushrooms': { states: 'sliced → fried', out: 180 },
    'arborio rice': { states: 'toasted → cooked', out: 960 },
    'olive oil': { states: '' },
    'parmesan rind': { ends: 'discarded' },
    'parmesan': { states: 'grated' },
  },
  'Mushroom Omelette': {
    'dried porcini': { states: 'rehydrated → fried → folded' },
    'hot water': { states: '', ends: 'discarded' },
    'garlic': { states: 'halved → fried', ends: 'discarded' },
    'chestnut mushrooms': { states: 'sliced → fried → folded', out: 60 },
    'eggs': { states: 'beaten → cooked → folded' },
    'butter#2': { has: ['melted', 'cooked'] },
  },
  'Quiche Lorraine': {
    'eggs': { states: 'whisked → baked' },
    'double cream': { states: 'whisked → baked' },
    'gruyère': { states: 'grated → baked' },
    'smoked bacon lardons': { out: 120, has: ['fried', 'baked'] },
  },
  'Shortcrust': {
    'cold butter': { states: 'cubed → rubbed' },
    'plain flour': { states: 'rubbed' },
  },
  'Lemon Meringue Tart': {
    'lemon juice': { has: ['whisked', 'cooked'] },
    'egg yolks': { has: ['whisked', 'cooked'] },
    'egg whites': { has: ['whisked'] },
  },
  'Beef Stifado': {
    'stewing beef': { states: 'browned → simmered', out: 1050 },
    'baby onions': { states: 'peeled → sautéed → simmered' },
    'tomatoes': { states: 'chopped → simmered' },
    'red wine': { states: 'simmered' },
  },
  'Steak au Poivre': {
    'sirloin steaks': { states: 'patted dry → seared', out: 425 },        // never in the sauce while it simmers
    'shallot': { states: 'chopped → sautéed → reduced → simmered' },
    'brandy': { states: 'reduced → simmered' },
    'heavy cream': { states: 'simmered' },
    'olive oil': { has: ['simmered'] },                                    // stays in the pan the sauce is made in
  },
  'Thai Green Curry': {
    'lime': { states: 'pounded', not: ['toasted'] },                       // from the section's list: the toast names no token
    'shallots': { states: 'sliced → pounded' },
    'lemongrass': { states: 'sliced → pounded' },                         // "sliced thin" is sliced
    'coconut milk': { states: 'simmered' },
    'chicken thighs': { states: 'sliced → simmered' },
    'thai eggplants': { states: 'quartered → simmered' },
  },
  'Thai Basil Chicken': {
    'chicken thighs': { states: 'cooked → simmered', out: 300 },
    'green beans': { states: 'cooked → simmered', out: 180 },
    'jasmine rice': { states: '' },
  },
  'Borscht': {
    'говядину на кости': { has: ['сварено'], ends: 'split' },
    'мясо': { part: true, states: 'сварено → нарезано' },
    'кости': { part: true, ends: 'discarded' },
    'лук': { states: 'нарезанный → обжарено → потушено → сварено' },
    'свёклу': { states: 'натёртая → потушено → сварено' },
    'картофель': { states: 'нарезанный → сварено' },
  },
  'Handmade Pasta Carbonara': {
    'flour': { states: 'kneaded → rolled → cut → boiled' },
    'guanciale': { has: ['cubed', 'rendered', 'cooked'], out: 70 },
    'salted water': { ends: 'by-product' },
  },
  'Green Mole with Chayote': {
    'chayotes': { states: 'peeled → cut → roasted', out: 576 },
    'tomatillos': { has: ['halved', 'simmered', 'blended'] },
    'poblano chile': { has: ['roasted', 'peeled', 'rinsed', 'chopped'] },
    'sesame seeds': { has: ['blended', 'simmered'] },
  },
};

// Wrong today, and not for the machine to put right alone: the parser's graph makes each
// step carry on from the one before, so what that step made comes along even when the
// next step starts something else in another pot. Listed so that a change shows up.
const CARRIED = {
  'Green Mole with Chayote': {
    'poblano chile': { has: ['blended'], ends: 'dish' },        // step 7 takes it out of the blender to simmer with the tomatillos
  },
  'Handmade Pasta Carbonara': {
    'guanciale': { not: ['mixed'] },                             // step 7 moves it into the bowl with the eggs
  },
};

let bad = 0, checked = 0, known = 0;
const fail = (...msg) => { bad++; console.log('FAIL', ...msg); };

const runs = {};
for (const f of files) runs[path.basename(f, '.cook')] = M.run(P.parse(fs.readFileSync(f, 'utf8'), {}), T);

// what is wrong with one row, as a list of sentences
function wrong(res, recipe, key, w) {
  const [name, nth] = key.split('#');
  const row = res.ledger.rows.filter(x => x.name === name && !!x.part === !!w.part)[(+nth || 1) - 1];
  if (!row) return [recipe + ': no row ' + key];
  const got = row.states.join(' → '), out = [];
  if (w.states != null && got !== w.states) out.push(recipe + ': ' + key + ' is “' + got + '”, expected “' + w.states + '”');
  for (const s of w.has || []) if (!row.states.includes(s)) out.push(recipe + ': ' + key + ' is “' + got + '”, expected it to include “' + s + '”');
  for (const s of w.not || []) if (row.states.includes(s)) out.push(recipe + ': ' + key + ' is “' + got + '”, must not include “' + s + '”');
  if (w.out != null && !(Math.abs(row.exit - w.out) <= 1.5)) out.push(recipe + ': ' + key + ' ends at ' + M.fmtG(row.exit) + ', expected ' + M.fmtG(w.out));
  if (w.ends && row.ends.kind !== w.ends) out.push(recipe + ': ' + key + ' ends “' + row.ends.text + '”, expected ' + w.ends);
  return out;
}

for (const [recipe, want] of Object.entries(EXPECT)) {
  const res = runs[recipe];
  if (!res || !res.ok) { fail('no run for', recipe); continue; }
  for (const [key, w] of Object.entries(want)) { checked++; for (const msg of wrong(res, recipe, key, w)) fail(msg); }
}
for (const [recipe, want] of Object.entries(CARRIED)) for (const [key, w] of Object.entries(want)) {
  const msgs = wrong(runs[recipe], recipe, key, w);
  if (msgs.length) known++;
  else fail(recipe + ': ' + key + ' is right now; move it from CARRIED to EXPECT');
}

// A cooking loss is the whole raw-to-cooked figure, so it is taken once: nothing that
// only cooks ends lighter than its lightest single yield allows.
for (const [recipe, res] of Object.entries(runs)) {
  if (!res.ok) continue;
  const rows = res.ledger.rows;
  for (const x of rows) {
    if (x.part || x.entry == null) continue;
    const row = T.ingredients[x.canon.toLowerCase()] || {};
    if (!row.yields || row.volatile) continue;
    const family = rows.filter(y => y === x || y.root === x.id);
    if (family.some(y => y.ends.kind === 'discarded' || y.ends.kind === 'split')) continue;
    const out = family.reduce((s, y) => s + (y.exit || 0), 0);
    const floor = x.entry * Math.min(1, ...Object.values(row.yields));
    checked++;
    if (out < floor - 0.5) fail(recipe + ': ' + x.name + ' went ' + M.fmtG(x.entry) + ' → ' + M.fmtG(out) + ', below one cooking loss (' + M.fmtG(floor) + ')');
  }
}

console.log(checked + ' progression checks over ' + Object.keys(EXPECT).length + ' recipes, ' + bad + ' failed' + (known ? ' (' + known + ' known wrong: the carry rule)' : ''));
process.exit(bad ? 1 : 0);
