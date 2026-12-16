# Cooklang spec 2.0 demo: recipes as flow charts

A recipe is a graph. The pastry and the filling are made apart and meet in the tin; the
stock is made once and used twice. Cooklang today writes a recipe as a list of steps,
and nothing in the file says which step feeds which.

Three open proposals to the [Cooklang spec](https://github.com/cooklang/spec) add the
missing marks. This repo draws recipes written with them, so you can see what the
syntax buys before it is accepted.

The page runs the real parser: [cooklang-rs](https://github.com/cooklang/cooklang-rs) on
its [`spec-2.0` branch](https://github.com/cooklang/cooklang-rs/tree/spec-2.0), which
implements most of the three proposals behind extension flags (what is missing is listed
under *Not done*), compiled to WebAssembly and inlined into `index.html`.

**Try it:** https://cooklang.github.io/spec-2.0-demo/, or open `index.html` in a browser.
It is one static file (about 2 MB, most of it the parser) and works offline, except
for the web fonts. Pick a recipe, switch its choices, or edit the text beside the
chart: it redraws as you type.

Under the chart the same recipe runs on a small [stack machine](#the-stack-machine):
step through it and watch each container fill, each ingredient change state, and the
weight and kcal follow along.

## The syntax in one recipe

```cooklang
---
title: Pancakes
servings: 4
makes: about fourteen 4-inch cakes
---

`Separate` @eggs{1-2}. -> yolks + whites

= Batter

`Sift together` @flour{1.5%cup}|(@flour{3%parts} + @cornmeal{1%part}),
@double-acting baking powder{1.75%tsp}, @sugar{3%tbsp} and @?salt{1%tsp}. -> dry ingredients

`Mix` @milk{1.25%cups}, @melted butter{3%tbsp}|@canola oil{} and the @&yolks{}. -> milk mixture

`Stir` the @&milk mixture{} into the @&dry ingredients{}, mixing thoroughly. -> batter

`Beat` the @&whites{} until ~{stiff}. -> beaten whites

`Fold` the @&beaten whites{} into the @&batter{} immediately before cooking.

`Fry` on a #griddle{} at medium heat.
```

| Mark | Meaning | Proposal |
|---|---|---|
| `… -> batter` at the end of a step, `= Shell -> shell` on a section | names what the step or section makes | [0027 products](https://github.com/cooklang/spec/pull/165) |
| `@&batter{}`, `@&whites{3}`, `@&stock{500%ml}` | uses all of it, or part of it, in a later step; never on the shopping list | 0027 |
| `-> yolks{4} + whites{4}` | one step, two products, with the amounts made | 0027 |
| `` `Fold` `` | the step's action, shown in bold as the block's label | [0029 step actions](https://github.com/cooklang/spec/pull/167) |
| `@butter{}\|@oil{}`, `?vegetarian`, `?yeast=fresh:` | alternatives, toggles and choices; they fill the substitutions box and the pickers | [0025 alternatives and labels](https://github.com/cooklang/spec/pull/162) |

The branch also takes two smaller drafts the examples use: nameless quantities
(`@{9}`, [0030](https://github.com/cooklang/spec/pull/168)) and timers whose value is a
condition (`~{golden}`). Other drafts in the examples (dual units `{4%oz|115%g}`, named
timers `~oven{}`, baker's percentages) are read as today's parser reads them and shown
as written; where the parser objects, the reports panel says so.

## How the chart is drawn

- **Steps are blocks; ingredients are rows** that point into the step that uses them.
- **Edges come only from the file**, and from the parser: `cooklang::spec2::graph`
  follows the proposal text. A step carries on from the step before it in its section,
  unless that step named a product (rule 9 of 0027). `@&name{}` joins a product made
  elsewhere. Nothing is guessed from the prose.
- **The dark column on the right is the main line**: from the dish back through the input
  with the most ingredients behind it. Every other branch flows in from the left.
- **A product used twice is drawn once.** The second use is a striped row saying
  *from step N*, in the colour it was made in.
- **The last step makes the dish** (rule 19); the plate at the bottom shows `servings`,
  `yield` and `makes`.
- **Also makes** lists by-products: a product nobody uses, the rest of one only partly
  used, egg whites left over (rule 20).
- **The reports panel** shows what the parser says: its own errors and warnings, and
  the reports of the proposal (a product used before it is named, used after it was
  used up, named like an ingredient, an ingredient used after it went into a product).

Three drawing choices are not in any proposal. They are made on top of the parser's
graph, and marked `RENDERER` in `src/adapter.js` and `src/dag-core.js`:

1. Steps with nothing going in at the start of a line (grease the tin, preheat the oven)
   sit above the chart as "before you start", and nothing carries on from them.
2. A product handed on to the step that used it (rule 8) follows the line of steps that
   carry on from there, as rule 23 does for ingredients.
3. A branch fed only by something already drawn keeps that thing's colour, so the egg
   whites stay the colour of the eggs.

## The stack machine

The second board on the page is a sketch. **No proposal defines it.** It is there to
show what the marks are enough for once a program stops drawing a recipe and starts
running it.

Three pages go with it. The build writes them, and fills in every count and list from
`src/tables.js` and a run of every recipe:

- [Machine rules](https://cooklang.github.io/spec-2.0-demo/rules.html): the rules the
  machine follows, numbered, with the verb table. The list below is the short version.
- [Weight tables](https://cooklang.github.io/spec-2.0-demo/tables.html): the unit,
  density and weight-of-one tables it needs to turn amounts into grams, and what the
  recipes here needed from each.
- [Known issues](https://cooklang.github.io/spec-2.0-demo/issues.html): what comes out
  wrong, grouped by cause, with the recipes where it happens.

- **Every container is a stack.** `#frying pan{}` makes one the first time it is named.
  Tools, appliances and paper hold nothing.
- **The recipe runs one clause at a time.** A clause is a backtick action and the tokens
  after it, so `` `Melt` @butter{} … and `fry` @garlic{} `` is two. The machine reads
  tokens and actions only, never the prose.
- **Each clause becomes ops:** `NEW` a container, `PUSH` an ingredient, `TRANSFER` a
  product, `APPLY` the action, `LABEL` or `SPLIT` what it made, `DISCARD`, `WAIT`, `SINK`.
- **Which step feeds which is not decided by the machine.** It takes the inputs of every
  step from the parser's graph, the same one the chart draws.
- **A verb table says what an action does:** combine, transform, transfer, discard, wait
  or serve, and the state it leaves (melted, beaten, baked). That is the list of
  transformations each ingredient goes through.
- **The table also says what an action touches.** Simmering, baking or mixing touches
  everything in the container. Frying, searing or chopping touches what the clause
  names, or everything if it names nothing; a liquid named beside a solid is what the
  solid cooks in (`` `Fry` the @garlic{} in the @oil{} `` fries the garlic). Dissolving
  touches only what the clause brings in.
- **Where a clause happens:** in the container it names; else where the first product
  it names is; else where its line of steps was working; else in a container the machine
  makes and reports. What the line was working on moves along with it, with two
  exceptions: a transfer that names what it moves (`` `Remove` the @&steaks{} to a
  #plate{} ``) leaves the rest, and a clause that works on a named thing where it already
  is (`` `Drain` the @&vegetables{} ``) leaves the line alone. Some of an ingredient
  (`@&salt{1/2%tsp}`) is brought to the work and never moves the work to it.
- **`-> name` labels the stack; `-> a + b` splits it,** by the parts of one ingredient
  (eggs into yolks and whites) or into solids and liquid. With no table entry to go by,
  the machine says so and does not guess.
- **The ledger follows the weight** through cooking yields, what boils off (`~{evaporated}`),
  what is soaked up, and what is drained or thrown away, and adds up the dish. A cooking
  yield is the whole raw-to-cooked figure, so an ingredient takes it once. Salt and sugar
  in a liquid leave with the liquid, until a dough or a bake has bound them.

**Every number is made up.** `src/tables.js` holds the verb table, the cookware words and
about 230 ingredients with rough kcal, densities, unit weights and yields, enough for the
recipes here. They show the mechanism. They are not nutrition data.

### What running the recipes shows about the rules

- **A step carries on from the one before it, and food comes along that the cook would
  leave where it is.** In *One-Pot Miso Soup* step 1 cuts the tofu on a board and step 2
  puts water in a saucepan; the graph feeds step 1 into step 2, so the tofu is in the
  saucepan from then on. *Pho Bo* puts the blanched bones on the tray with the onion,
  *Handmade Pasta Carbonara* moves the guanciale into the bowl with the eggs, and in
  *Green Mole with Chayote* the poblano leaves the blender to simmer with the tomatillos
  and is never blended. The same rule is right in *Chicken Stock*, where "the bones" go
  into the stockpot without a token. The machine reports each such move (11 in 10 of the
  recipes here); naming what the earlier step made (`-> name`) stops it.
- **Rule 25 takes food back out.** *Carbonara*'s `@&eggs{3}` takes three of the four eggs
  out of the pasta dough. *Mushroom Risotto*'s `@&butter{30%g}` asks for 30 g of the 20 g
  already in the pan. *Steak au Poivre*'s `@&salt{1/2%tsp}` takes salt off the steaks for
  the sauce, and *Giardiniera*'s second `@&kosher salt{}` finds none, because the first
  lot went down the sink with the soaking water. All were written to mean more.
- **An ingredient list says what a section uses, not which step uses it.** *Thai Green
  Curry* lists the paste ingredients and names them in prose only, so all thirteen arrive
  at the first step and the machine cannot tell that only three of them are toasted.
- **A container can join what the graph keeps apart.** *Giardiniera* pours the brine into
  `#&pint jars{}`, where the spiced vegetables already are. The chart lists them under
  *also makes*, because the step names the jars and not what is in them. *Ratatouille*
  does the same with "la même sauteuse". The machine reports both.
- **There is no way to take one thing back out of a product.** *Mushroom Omelette* discards
  the garlic after the pan was named `filling`; rule 23 asks for `@&filling{}` instead,
  which would throw the filling away.
- **Without backtick actions a step only moves things.** The tart from proposal 0027 has
  none. "Fill the `@&shell{}` with the `@&curd{}`" then reads as adding the shell to the
  curd, and the shell ends up in the saucepan.
- **Two products from one step need a table.** `-> yolks + whites` works because the egg
  row lists its parts; `-> a + b` on anything else works only when one is solid and the
  other liquid.
- **A product's amount can disagree with what went in.** The 0027 tart says `curd{600%g}`;
  its ingredients weigh 541 g by the tables.

## What the drawings show about the rules

Drawing every example is a cheap way to test a proposal. These came out of it:

- **Rule 9 joins steps that are not related.** In *Handmade Pasta Carbonara*, browning
  the guanciale feeds the egg mix; in *Bread Rolls*, warming the milk feeds the dry mix.
  The proposal names this cost; the chart makes it visible.
- **A section that starts with a step that takes nothing in drops what came before.**
  *Country Loaf*'s "Shape" does not say `@&dough{}`, so the dough becomes a by-product
  and the shaping line starts from nothing.
- **Rule 8, read strictly, hands a name to the step that used it, not to the end of its
  line.** In *Sourdough Loaf*, "Turn the dough" would then come from "Shape", and
  "Cold proof" would feed nothing. The renderer follows the line instead (choice 2
  above).
- **Rule 25 reads `@&name{amount}` on an ingredient as part of what was written before,
  not more of it.** *Carbonara*'s `@&eggs{3}` and *Sourdough*'s
  `@&bread flour{80%flour}` were written to mean more; the reports panel flags both.
- **Rules 9 and 23 together report the proposal's own Part E example.** In "Melt the
  butter. / Whisk the eggs with the sugar. -> egg mix / Pour the `@&butter{}` into the
  `@&egg mix{}`", rule 9 carries the whisking on from the melting, so the butter's line
  ends in the egg mix, and rule 23 asks for `@&egg mix{}` instead. *Ratatouille* and
  *Chocolate Silk Pie* hit the same report.

## Files

```
index.html             the built page (open it, or serve it with GitHub Pages)
rules.html             built: the rules the stack machine follows
tables.html            built: the tables the machine needs to weigh a recipe
issues.html            built: what is known to come out wrong
build.js               node build.js: inlines the parser, src/ and every recipe into index.html
                       and writes the three pages; --check fails if any of them is out of date
vendor/                the parser: cooklang-rs spec-2.0 built to wasm (see vendor/README.md)
src/parser.js          loads the wasm and calls Parser.parse_spec2
src/adapter.js         turns the parser's recipe and graph into steps and boxes to draw
src/dag-core.js        layout and drawing; no DOM, runs in node and the browser
src/machine.js         the stack machine: a run of the parser's recipe and graph as ops,
                       stacks and a ledger; no DOM
src/tables.js          what the machine looks up: verbs, cookware words, units,
                       ingredients (every number is illustrative)
src/machine-view.js    the stepper, the ledger and the machine's reports as HTML
src/pages.js           fills the three pages from src/tables.js and a run of every recipe
src/pages/             their text and stylesheet
src/template.html      the page: styles, controls, panels
recipes/demo/          Pancakes, an omelette that uses every op of the machine, and the
                       tart from proposal 0027 with its own table
recipes/examples/      spec 2.0 example recipes (choices, sub-recipes, Russian, French)
recipes/pack/          recipes from an AI-written pack, converted by hand
recipes/bases/         shortcrust and chicken stock, referenced by other recipes
test/sweep.js          npm test: every recipe under every choice and toggle
test/machine.js        npm test: the machine on the same runs; what reaches the dish
                       against the graph; half-typed source; the omelette op by op
                       against test/golden/ (--update rewrites it)
test/progressions.js   npm test: what happens to single ingredients (states, weight, where
                       they end), against expectations written from the recipes
build.js --check       npm test: the built pages match the sources
test/graphs.js         node test/graphs.js [name]: each recipe's graph and reports
test/parity.js         npm run parity: the parser's graphs, dishes, by-products and swaps
                       against the first JS reading
test/reference/        that first reading, a regex parser kept only for the parity test
social/card.html       the social preview card; social/render-og.sh renders it to og.png
og.png                 1200×630 preview used by the Open Graph and Twitter tags
```

No npm dependencies. Node 18 or later for the build and the tests, which load the same
wasm as the page. Rebuilding the parser needs Rust and wasm-pack; see `vendor/README.md`.

After changing the page, run `node build.js`, then `./social/render-og.sh` if the
pancake chart changed (it needs Google Chrome; set `CHROME` to its path off macOS).
GitHub serves `index.html`, the three pages and `og.png` from `main` with Pages, so pushing publishes them.

`CookParser.parse(source, selection)` returns the parser's JSON,
`CookAdapter.analyse(json)` the steps and boxes, and `CookDag.renderHTML(analysis)` the
chart. `CookMachine.run(json, CookTables)` returns the clauses with their ops and a
snapshot of every stack, the ledger and the reports; `CookMachine.text(run)` prints it. A selection looks like
`{ choices: { pastry: 'shop-bought' }, toggles: { vegetarian: true } }`.

## Not done

Scaling, unit conversion, a Gantt chart or a plan for two cooks, `.menu` files, and
drawing a product used by two later steps as a real fork (it is a "from step N" row).
The machine is JavaScript on top of the parser's JSON, not part of the parser. It runs
optional actions (`` `Garnish?` ``) as if they were on, reads verb-first languages only
(a German "Zwiebeln `hacken`" would hang the onions on the wrong action), and knows
nothing about sub-recipes beyond their name. `` `Strain` `` throws nothing away unless
the step names what is kept and what is left (`-> a + b`), so the bones of *Chicken Stock*
stay in the stock. The full list is on the
[known issues](https://cooklang.github.io/spec-2.0-demo/issues.html) page.

The parser branch is a draft that tracks the proposals and is not released. Not there
yet:

- **0027:** the ingredient and shopping lists were not changed for rule 25, and the
  rule 14 check of amounts with units against the amount made is missing.
- **0029:** optional actions (`` `Garnish?` ``) and which ingredients belong to which
  action (Part D).
- **0025:** labels on notes, metadata an option replaces (`time`, `servings`, `yield`),
  and toggle defaults set in front matter.

The page was checked in Chrome. It starts the parser synchronously on load, which takes
a moment on a slow phone.

## Licence

MIT, see [LICENSE](LICENSE).

## Credits

The parser is [cooklang-rs](https://github.com/cooklang/cooklang-rs), MIT licence;
its notice is in `vendor/LICENSE-cooklang-rs`.

The layout is after the flow charts in *Joy of Cooking* (Irma S. Rombauer and Marion
Rombauer Becker, 1975 edition) and the tables of
[Cooking for Engineers](https://www.cookingforengineers.com). The pancake recipe is
adapted from *Joy of Cooking*.
