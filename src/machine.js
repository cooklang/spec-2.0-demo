/*
 * machine.js — a stack machine that runs a recipe. A SKETCH: no Cooklang proposal
 * defines it. It shows what the spec 2.0 marks are enough for.
 *
 * Every container is a stack of materials. The machine reads the recipe one clause
 * at a time (a clause is a backtick action and the tokens after it) and turns it
 * into ops: NEW a container, PUSH an ingredient, TRANSFER a product, APPLY the
 * action, SPLIT or LABEL what it made, DISCARD, WAIT, SINK. Each material keeps
 * its weight, its kcal, the states it went through (melted, beaten, baked) and
 * a trail of everything that happened to it.
 *
 * Which step feeds which is NOT decided here. It comes from the parser's graph
 * (`inputs`, `carry`, `uses`), the same one the flow chart draws. The machine adds
 * what the graph does not have: where things are, what an action does to them, and
 * the numbers. The two can still differ in one way, which the machine reports: a
 * step that names a container gets whatever another line of steps left in it. It reads tokens and backtick actions only, never
 * the prose around them. What an action does and what an ingredient weighs come
 * from src/tables.js, where every number is illustrative.
 *
 * Pure: no DOM. Runs in the browser (window.CookMachine) and under node.
 */
(function (root) {
  'use strict';

  // ---------------------------------------------------------------- numbers
  function numVal(n) {
    if (!n) return null;
    if (n.type === 'fraction') return n.value.whole + (n.value.den ? n.value.num / n.value.den : 0);
    return typeof n.value === 'number' ? n.value : null;
  }

  // -> { value, unit, text }. A range takes its midpoint. Dual units (`4%oz|115%g`)
  // take the side that is a weight.
  function readQty(q, T) {
    if (!q || !q.value) return { value: null, unit: null, text: '' };
    const v = q.value;
    let value = null, text = '';
    if (v.type === 'number') value = numVal(v.value);
    else if (v.type === 'range') value = (numVal(v.value.start) + numVal(v.value.end)) / 2;
    else text = String(v.value);
    let unit = q.unit || null;
    if (unit && unit.includes('|')) {
      const sides = unit.split('|');
      const alts = [{ value, unit: sides[0].trim() }];
      for (const s of sides.slice(1)) {
        const m = /^\s*([\d.]+(?:\/[\d.]+)?)\s*%\s*(.+)$/.exec(s);
        if (m) { const [a, b] = m[1].split('/'); alts.push({ value: b ? a / b : Number(a), unit: m[2].trim() }); }
      }
      const mass = alts.find(a => (T.units[a.unit.toLowerCase()] || [])[0] === 'mass');
      ({ value, unit } = mass || alts[0]);
    }
    if (value != null) text = fmtNum(value) + (unit ? ' ' + unit : '');
    return { value, unit, text };
  }

  function fmtNum(n) { return String(Math.round(n * 100) / 100); }
  function fmtG(m) { return m == null ? '?' : (m > 0 && m < 1 ? m.toFixed(1) : String(Math.round(m))) + ' g'; }
  function fmtKcal(k) { return k == null ? '?' : Math.round(k) + ' kcal'; }
  function fmtMin(d) {
    if (d >= 1440 && d % 1440 === 0) return d / 1440 + ' d';
    if (d >= 120 && d % 60 === 0) return d / 60 + ' h';
    return fmtNum(d) + ' min';
  }

  // grams through the unit table, the density and the weight of one. -> { g, est, why, via }
  // via says which tables were used: 'mass', 'density', 'liquid' (a liquid with no
  // density, taken at 1 g/ml), 'no density' (a solid with none, taken at 1 g/ml),
  // 'count' (the weight of one), or null when there is no weight.
  function toGrams(value, unit, row, T) {
    if (value == null) return { g: null, est: false, why: 'no amount', via: null };
    const u = unit ? unit.toLowerCase() : null;
    if (u == null || T.countUnits.includes(u)) {
      if (row && row.unit_weight != null) return { g: value * row.unit_weight * (1 - (row.waste || 0)), est: true, via: 'count' };
      return { g: null, est: false, why: 'count', via: null };
    }
    const [kind, factor] = T.units[u] || [];
    if (kind === 'mass') return { g: value * factor, est: false, via: 'mass' };
    if (kind === 'vol') return { g: value * factor * ((row && row.density) || 1), est: !(row && (row.density || row.phase === 'liquid')),
      via: row && row.density ? 'density' : row && row.phase === 'liquid' ? 'liquid' : 'no density' };
    return { g: null, est: false, why: kind ? 'not an amount' : 'unit', via: null };
  }

  // ---------------------------------------------------------------- words
  const canonOf = name => String(name || '').split(':').pop().trim();
  const shownOf = name => String(name || '').split(':')[0].trim();

  function cookwareKind(name, T) {
    const n = name.toLowerCase();
    const has = list => list.some(w => n.includes(w));
    if (has(T.cookware.heatable)) return { kind: 'container', heatable: true };
    if (has(T.cookware.consumables)) return { kind: 'consumable', heatable: false };
    if (has(T.cookware.tools)) return { kind: 'tool', heatable: false };
    if (has(T.cookware.appliances)) return { kind: 'appliance', heatable: false };
    return { kind: 'container', heatable: false };
  }

  const isWordChar = ch => !!ch && /[\p{L}\p{N}]/u.test(ch);

  // The words after the verb inside the backticks: heat level, temperature, lid, setting,
  // a rough duration. Anything else is reported.
  function parseParams(tail, T, locale) {
    const p = { heat: [], temps: [], lid: null, setting: null, duration: null, unknown: [] };
    const levels = T.heatLevels[locale] || T.heatLevels.en;
    const lids = T.lidWords[locale] || T.lidWords.en;
    const phrase = (table, low) => Object.keys(table).sort((a, b) => b.length - a.length)
      .find(k => low.startsWith(k) && !isWordChar(low[k.length]));
    let text = tail.join(' ').trim();
    while (text) {
      const low = text.toLowerCase();
      let m = /^(\d+)\s*°\s*([cf])(?![\p{L}])/u.exec(low);
      if (m) { p.temps.push(m[1] + ' °' + m[2].toUpperCase()); text = text.slice(m[0].length).trim(); continue; }
      m = /^gas mark \d+/.exec(low);
      if (m) { p.temps.push(m[0]); text = text.slice(m[0].length).trim(); continue; }
      m = /^(\d+)(?:\s*[-–]\s*(\d+))?\s*(minutes|minute|mins|min|hours|hour|hrs|hr|h|seconds|secs|sec)(?![\p{L}])/u.exec(low);
      if (m) {
        const a = Number(m[1]), b = Number(m[2] || m[1]);
        p.duration = (a + b) / 2 * T.units[m[3]][1];
        text = text.slice(m[0].length).trim(); continue;
      }
      m = /^(speed|setting|скорость)\s*(\d+)/.exec(low);
      if (m) { p.setting = m[0]; text = text.slice(m[0].length).trim(); continue; }
      let hit = phrase(levels, low);
      if (hit) { p.heat.push(levels[hit]); text = text.slice(hit.length).trim(); continue; }
      hit = phrase(lids, low);
      if (hit) { p.lid = lids[hit]; text = text.slice(hit.length).trim(); continue; }
      const w = text.split(/\s+/)[0];
      p.unknown.push(w); text = text.slice(w.length).trim();
    }
    return p;
  }

  // `written[:canonical] [parameters] [×N | ×] [?]`
  function parseVerb(span, T, locale) {
    let inner = span.trim();
    const optional = /\?$/.test(inner);
    inner = inner.replace(/\?+$/, '').trim();
    let repeat = null;
    const m = /(?:^|\s)[×x]\s*(\d+)$/.exec(inner);
    if (m) { repeat = Number(m[1]); inner = inner.slice(0, m.index).trim(); }
    else if (/×$/.test(inner)) { repeat = 'derived'; inner = inner.slice(0, -1).trim(); }
    let written = null, rest = inner;
    if (inner.includes(':')) { [written, rest] = inner.split(/:(.*)/s).map(x => (x || '').trim()); }
    const words = rest.split(/\s+/).filter(Boolean);
    let verb = null, shown = null, tail = words;
    for (let n = words.length; n > 0 && !verb; n--) {           // the longest start that is a known verb
      const cand = words.slice(0, n).join(' ');
      if (T.verbs[cand.toLowerCase()]) { verb = cand.toLowerCase(); shown = cand; tail = words.slice(n); }
    }
    for (let n = words.length; n > 0 && !verb; n--) {           // else the longest end
      const cand = words.slice(-n).join(' ');
      if (T.verbs[cand.toLowerCase()]) { verb = cand.toLowerCase(); shown = cand; tail = words.slice(0, -n); }
    }
    if (!verb) { verb = rest.toLowerCase(); shown = rest; tail = []; }
    return { text: written || shown, verb, optional, repeat, lex: T.verbs[verb] || null, params: parseParams(tail, T, locale) };
  }

  function conditionClass(text, T) {
    const low = text.toLowerCase();
    const cls = [];
    for (const [w, c] of T.conditions) if (low.includes(w) && !cls.includes(c)) cls.push(c);
    return cls.length ? cls.join(', ') : 'unclassified';
  }

  // ---------------------------------------------------------------- the machine
  function run(json, T) {
    T = T || root.CookTables || (typeof require === 'function' ? require('./tables.js') : null);
    const out = typeof json === 'string' ? JSON.parse(json) : json;
    const r = out && out.recipe, g = out && out.graph;
    const res = { ok: false, meta: {}, clauses: [], containers: [], materials: [], reports: [], ledger: null, dish: null };
    if (!r || !g) return res;

    const meta = (r.raw_metadata && r.raw_metadata.map) || {};
    const locale = String(meta.locale || 'en').split('-')[0].toLowerCase();
    res.meta = meta;

    // ---- state
    const containers = [];      // every container made, in order
    const materials = [];       // every material pushed, and every part split off later
    const counts = {};          // container name -> how many were made
    const products = new Map(); // product name -> { name, declared: {value, unit} | null }
    const stepEnd = [];         // step -> the container its line ended in
    const seenGear = new Set();
    let line = null;            // the active container of the line of steps being followed
    let cur = null;             // the clause being run
    let nextId = 1;

    const live = m => m.discarded == null && m.splitAt == null;
    const stack = c => materials.filter(m => live(m) && m.container === c);
    const rowOf = canon => T.ingredients[String(canon).toLowerCase()] || null;

    // ---- reports: one line per kind, with the names collected
    const issues = { unknownVerb: new Set(), unknownWord: new Set(), noRow: new Set(), noQty: new Set(), unit: new Set(),
      unnamed: new Set(), noAction: new Set(), cold: new Set(), twoHomes: new Set(), listed: new Set(), carried: new Set() };
    const notes = [];
    const refAmounts = [];      // every amount on a reference, and the table it went through
    const note = (level, msg, kind) => { if (!notes.some(n => n.msg === msg)) notes.push({ level, kind, msg, clause: cur ? cur.id : null }); };

    const op = (k, t) => cur.ops.push({ k, t });
    const trail = (m, what, result) => m.trace.push({ clause: cur.id, container: m.container ? m.container.id : '', what, result: result || '' });

    function newContainer(name, unnamed) {
      const { kind, heatable } = unnamed ? { kind: 'container', heatable: false } : cookwareKind(name, T);
      counts[name] = (counts[name] || 0) + 1;
      const c = { name, num: counts[name], id: name + (counts[name] > 1 ? ' #' + counts[name] : ''), kind, heatable, lid: false, heat: null, unnamed: !!unnamed };
      containers.push(c);
      return c;
    }
    const findContainer = name => { for (let i = containers.length - 1; i >= 0; i--) if (containers[i].name === name) return containers[i]; return null; };

    function newMaterial(o) {
      const row = rowOf(o.canon);
      const m = Object.assign({
        id: nextId++, name: '', canon: '', ing: null, mass: null, kcal: null, states: [], terms: [],
        phase: (row && row.phase) || 'solid', label: null, memberOf: new Set(), container: null,
        discarded: null, splitAt: null, joinedAt: null, shed: [], lost: new Set(), estimated: false, hidden: false, sub: false, optional: false, part: false,
        parent: null, trace: [],
      }, o);
      m.row = row || {};
      m.entryMass = m.mass; m.entryKcal = m.kcal;
      materials.push(m);
      return m;
    }

    // a part of a material that goes its own way; the rest stays where it is
    function takePart(m, frac, why) {
      const p = newMaterial({ name: m.name, canon: m.canon, ing: m.ing, mass: m.mass == null ? null : m.mass * frac, kcal: m.kcal == null ? null : m.kcal * frac,
        terms: m.terms, hidden: m.hidden, sub: m.sub, optional: m.optional, part: true, parent: m.id });
      p.states = m.states.slice(); p.label = m.label; p.memberOf = new Set(m.memberOf); p.estimated = m.estimated; p.phase = m.phase; p.joinedAt = m.joinedAt;
      p.lost = new Set(m.lost); p.bound = m.bound;
      p.container = m.container; p.trace = m.trace.slice(); p.entryMass = null; p.entryKcal = null;
      if (m.mass != null) m.mass *= 1 - frac;
      if (m.kcal != null) m.kcal *= 1 - frac;
      trail(m, why);
      return p;
    }

    function nameProduct(name, quantity) {
      const key = name.toLowerCase();
      if (!products.has(key)) products.set(key, { name, declared: null });
      const q = readQty(quantity, T);
      if (q.value != null) products.get(key).declared = q;
      return products.get(key);
    }
    // salt and sugar sitting in a liquid are dissolved in it and go where it goes,
    // unless a dough or a bake has bound them
    const wet = list => { const some = list.some(m => m.phase === 'liquid'); return m => m.phase === 'liquid' || (some && !!m.row.soluble && !m.bound); };
    const members = name => materials.filter(m => live(m) && m.memberOf.has(name.toLowerCase()));
    const setLabel = (m, name) => { m.label = name; m.memberOf.add(name.toLowerCase()); };

    // ---- LABEL and SPLIT: what a step or a section made
    function label(location, prod, how) {
      const at = stack(location);
      const p = nameProduct(prod.name, prod.quantity);
      for (const m of at) { setLabel(m, p.name); trail(m, how + ' “' + p.name + '”'); }
      if (p.declared) {
        const { g: grams } = toGrams(p.declared.value, p.declared.unit, null, T);
        const total = at.reduce((s, m) => s + (m.mass || 0), 0);
        if (grams && total && at.every(m => m.mass != null)) {
          if (grams <= total) {
            for (const m of at) { m.mass *= grams / total; m.estimated = true; }
            op('LABEL', location.id + ' → “' + p.name + '”, ' + fmtG(grams) + ' as the recipe says (the machine had ' + fmtG(total) + '; ' + fmtG(total - grams) + ' boiled off or stayed behind)');
          } else {
            op('LABEL', location.id + ' → “' + p.name + '” (the recipe says ' + fmtG(grams) + '; the machine can account for ' + fmtG(total) + ')');
            note('info', 'The recipe says “' + p.name + '” is ' + fmtG(grams) + ', but what went in weighs ' + fmtG(total) + ' by the tables. The machine keeps its own figure.', 'declared');
          }
          return;
        }
      }
      op('LABEL', location.id + ' → “' + p.name + '”');
    }

    function split(location, prods, lex) {
      const at = stack(location);
      if (prods.length === 1) return label(location, prods[0], 'named');
      prods.forEach(p => nameProduct(p.name, p.quantity));
      // the parts of one ingredient: eggs -> yolks + whites
      for (const m of at) {
        const parts = m.row.parts;
        if (!parts || !prods.every(p => parts[p.name.toLowerCase()] != null)) continue;
        const made = [];
        for (const p of prods) {
          const frac = parts[p.name.toLowerCase()], prow = rowOf(p.name);
          const mass = m.mass == null ? null : m.mass * frac;
          const pm = newMaterial({ name: p.name, canon: p.name.toLowerCase(), ing: m.ing, mass,
            kcal: mass == null ? null : prow && prow.kcal != null ? mass * prow.kcal / 100 : m.kcal == null ? null : m.kcal * frac, part: true, parent: m.id });
          pm.entryMass = null; pm.entryKcal = null;
          pm.states = m.states.slice(); pm.container = location; pm.estimated = true; pm.trace = m.trace.slice();
          setLabel(pm, p.name);
          trail(pm, 'part of the ' + m.name + ' (' + Math.round(frac * 100) + '%)', fmtG(pm.mass) + ' · ' + fmtKcal(pm.kcal));
          made.push(p.name + ' ' + fmtG(mass));
        }
        trail(m, 'split into ' + prods.map(p => p.name).join(' + '));
        m.splitAt = cur.id;
        op('SPLIT', m.name + ' ' + fmtG(m.mass) + ' into its parts: ' + made.join(', '));
        return;
      }
      if (prods.length > 2) {
        note('warn', 'Step ' + cur.stepNo + ' names ' + prods.length + ' products. The machine splits two ways only, so everything is called “' + prods[0].name + '”.', 'threeWay');
        for (const m of at) setLabel(m, prods[0].name);
        op('LABEL', location.id + ' → “' + prods[0].name + '” (cannot split ' + prods.length + ' ways)');
        return;
      }
      // two products: the solids first, the liquid second
      const isWet = wet(at);
      const solids = at.filter(m => !isWet(m)), liquids = at.filter(isWet);
      const [pSolid, pLiquid] = prods;
      if (!solids.length || !liquids.length) {
        note('warn', 'Step ' + cur.stepNo + ' makes “' + pSolid.name + '” and “' + pLiquid.name + '”, but nothing in the tables says which part of what is in ' +
          location.id + ' goes where (no parts entry, and no solid and liquid to tell apart). The machine does not guess: all of it is called “' + pSolid.name + '”.', 'cantSplit');
        for (const m of at) { setLabel(m, pSolid.name); trail(m, 'named “' + pSolid.name + '” (the split could not be told)'); }
        op('SPLIT', location.id + ': cannot tell “' + pSolid.name + '” from “' + pLiquid.name + '”; all of it → “' + pSolid.name + '”');
        return;
      }
      op('SPLIT', location.id + ' by phase: “' + pSolid.name + '” (solids) + “' + pLiquid.name + '” (liquid)');
      for (const m of solids) setLabel(m, pSolid.name);
      const dq = products.get(pLiquid.name.toLowerCase()).declared;
      const declared = dq ? toGrams(dq.value, dq.unit, null, T).g : null;
      const ltotal = liquids.reduce((s, m) => s + (m.mass || 0), 0);
      for (const m of liquids) {
        setLabel(m, pLiquid.name);
        if (declared == null || !(declared < ltotal) || m.mass == null) { trail(m, 'split: → “' + pLiquid.name + '”'); continue; }
        const keep = m.mass * declared / ltotal, rest = m.mass - keep;
        if (lex.cls === 'discard') {                      // drained: the rest goes down the sink
          if (m.kcal != null) m.kcal *= keep / m.mass;
          m.mass = keep; m.shed.push({ clause: cur.id, g: rest });
          trail(m, 'drained: ' + fmtG(keep) + ' kept as “' + pLiquid.name + '”, ' + fmtG(rest) + ' thrown away', fmtG(keep));
          op('DISCARD', m.name + ' ' + fmtG(rest) + ' (only ' + fmtG(keep) + ' is kept as “' + pLiquid.name + '”)');
        } else {                                          // soaked: the rest is in the solids now
          m.mass = keep;
          const stotal = solids.reduce((s, x) => s + (x.mass || 0), 0);
          for (const s of solids) {
            if (s.mass == null) continue;
            const share = stotal ? rest * s.mass / stotal : rest / solids.length;
            s.mass += share; s.estimated = true;
            trail(s, 'took up ' + fmtG(share) + ' of the ' + m.name, fmtG(s.mass));
          }
          trail(m, 'split: ' + fmtG(keep) + ' → “' + pLiquid.name + '” (as written), ' + fmtG(rest) + ' taken up by the solids', fmtG(keep));
          op('ABSORB', fmtG(rest) + ' of ' + m.name + ' into “' + pSolid.name + '” (' + fmtG(keep) + ' of liquid is left, as the recipe says)');
        }
      }
      for (const s of solids) if (!s.trace.length || s.trace[s.trace.length - 1].clause !== cur.id) trail(s, 'split: → “' + pSolid.name + '”');
    }

    // the ingredients behind a step in the parser's graph
    const behind = new Map();
    function upstream(k) {
      if (behind.has(k)) return behind.get(k);
      const set = new Set();
      behind.set(k, set);
      for (const i of (g.steps[k] && g.steps[k].inputs) || []) {
        if (i.type === 'ingredient') set.add(i.ingredient);
        else if (i.type === 'step') { for (const x of upstream(i.from)) set.add(x); for (const u of i.uses || []) if (u.ingredient_ref) set.add(u.ingredient); }
      }
      return set;
    }

    // ---- one clause
    function clause(c, step) {
      cur = c;
      const tokens = c.tokens;
      const hasFood = tokens.some(t => t.kind === 'ing' && !t.nameless) || c.extra.length > 0;
      let v;
      if (c.span != null) v = parseVerb(c.span, T, locale);
      else {
        v = { text: hasFood ? 'add' : '', verb: hasFood ? 'add' : '', optional: false, repeat: null, lex: hasFood ? T.verbs.add : { cls: 'none' }, params: parseParams([], T, locale) };
        issues.noAction.add(c.stepNo);
      }
      for (const w of v.params.unknown) issues.unknownWord.add('“' + w + '” in `' + c.span + '`');
      if (c.span != null && !v.lex) issues.unknownVerb.add(v.verb);
      const lex = v.lex || { cls: 'transform' };
      const cls = lex.cls;
      c.verb = v.text; c.cls = cls;
      if (v.optional) op('NOTE', 'optional action (`' + v.text + '?`): the parser keeps it in, so it runs');

      // parameters come from the backticks, conditions and durations from timers
      const P = v.params;
      const heat = P.heat.slice(), temps = P.temps.slice();
      let lid = P.lid;
      if (v.verb === 'cover') lid = true;
      const halting = [];
      let duration = null, interval = null, totalTime = null;
      for (const t of tokens.filter(t => t.kind === 'timer')) {
        const tm = r.timers[t.index] || {};
        const raw = tm.quantity && tm.quantity.value;
        const q = readQty(tm.quantity, T);
        const unit = (q.unit || '').toLowerCase();
        const ukind = (T.units[unit] || [])[0];
        const tname = canonOf(tm.name || '').toLowerCase();
        const kind = T.timerKinds.interval.includes(tname) ? 'interval' : T.timerKinds.total.includes(tname) ? 'total' : null;
        if (q.value != null && ukind === 'time') {
          const minutes = q.value * T.units[unit][1];
          if (kind === 'interval') interval = minutes;
          else if (kind === 'total') totalTime = minutes;
          else if (duration == null) duration = minutes;
          else note('info', 'Clause ' + c.id + ' has two durations; the machine takes the first.', 'twoDurations');
        } else if (q.value != null && ukind === 'temp') halting.push({ text: fmtNum(q.value) + ' ' + q.unit, cls: 'temperature' });
        else {
          const text = raw && raw.type === 'text' ? String(raw.value) : q.value != null ? fmtNum(q.value) + (q.unit ? '% ' + q.unit : '') : '';
          if (text) halting.push({ text, cls: conditionClass(text, T) });
        }
      }
      if (duration == null && P.duration) duration = P.duration;
      let repeat = v.repeat;
      if (repeat === 'derived' && interval && totalTime) repeat = Math.ceil(totalTime / interval);

      // cookware: the last container named is where the clause happens
      let location = null, rule = null;
      for (const t of tokens.filter(t => t.kind === 'cw')) {
        const cw = r.cookware[t.index];
        if (!cw) continue;
        const name = canonOf(cw.name), mods = cw.modifiers || '';
        if (mods.includes('OPT')) { op('NOTE', 'optional cookware ' + name + ': left out'); continue; }
        const { kind } = cookwareKind(name, T);
        if (kind !== 'container') {
          if (!seenGear.has(name)) { seenGear.add(name); op('USE', name + ' (' + kind + ': holds nothing)'); }
          continue;
        }
        let cont = mods.includes('NEW') ? null : findContainer(name);
        if (!cont) { cont = newContainer(name); op('NEW', cont.id); }
        location = cont; rule = 'named';
      }

      // what the clause brings in, as the parser's graph has it
      const refs = [], news = [];
      const lookUp = use => {
        const ing = r.ingredients[use.ingredient] || {};
        const canon = canonOf(ing.name);
        let group = use.ingredient_ref ? materials.filter(m => live(m) && m.canon.toLowerCase() === canon.toLowerCase()) : members(canon);
        if (!group.length && !use.ingredient_ref && use.from != null && stepEnd[use.from]) group = stack(stepEnd[use.from]);
        return { use, name: shownOf(ing.name), canon, group, terms: noteTerms(ing.note), q: readQty(use.quantity, T), isIng: use.ingredient_ref };
      };
      const seen = new Set();
      for (const t of tokens.filter(t => t.kind === 'ing')) {
        if (t.nameless) { op('NOTE', 'a bare amount: it scales with the recipe and is not a material'); continue; }
        seen.add(t.index);
        if (step.leaf.has(t.index)) news.push({ index: t.index });
        else if (step.use.has(t.index)) refs.push(lookUp(step.use.get(t.index)));
      }
      for (const x of c.extra) {                         // inputs with no token in the step: from an ingredient list
        if (x.type === 'leaf') news.push({ index: x.index, fromList: true });
        else refs.push(lookUp(x.use));
      }
      for (const ref of refs) if (!ref.group.length) {
        op('NOTE', 'nothing called “' + ref.name + '” is left in any container');
        note('warn', 'Clause ' + c.id + ' uses “' + ref.name + '”, but nothing by that name is left in any container.', 'missingRef');
      }
      const liveRefs = refs.filter(x => x.group.length);
      const firstIng = tokens.find(t => t.kind === 'ing' && !t.nameless);
      let first = firstIng ? liveRefs.find(x => x.use.ingredient === firstIng.index) : !tokens.some(t => t.kind === 'ing') ? liveRefs[0] : null;
      // some of an ingredient (@&salt{1/2%tsp}) is brought to the work; it does not move the work to it
      if (first && first.isIng && first.q.value != null && line) first = null;

      if (!location && first) {
        const own = first.group[0].container;
        if (cls === 'transfer') {
          // it is added to something: the line being followed, else another thing the clause names
          const other = liveRefs.filter(x => x !== first && x.group[0].container !== own).pop();
          if (line && line !== own) { location = line; rule = 'line'; }
          else if (other) { location = other.group[0].container; rule = 'named'; }
          else { location = own; rule = 'ref'; }
        } else { location = own; rule = 'ref'; }
      }
      if (!location && (cls === 'configure' || cls === 'none') && !refs.length && !news.length) {
        op(cls === 'none' ? 'NOTE' : 'CONFIGURE', cls === 'none' ? 'no action in backticks and nothing named: the machine has nothing to do here' : v.text + ': equipment only, no food is touched');
        if (c.products.length && line) split(line, c.products, lex);
        return;
      }
      if (!location && !line) {
        // nothing says where, but the clause names a product that is all there is in its
        // container (`Fold in` the @flour{} to the @&batter{}): work there
        const whole = liveRefs.find(x => !x.isIng && x.q.value == null && new Set(x.group.map(m => m.container)).size === 1 &&
          stack(x.group[0].container).every(m => x.group.includes(m)));
        if (whole) { location = whole.group[0].container; rule = 'ref'; }
      }
      if (!location) {
        if (line) { location = line; rule = 'line'; }
        else {
          location = newContainer('unnamed container', true);
          op('NEW', location.id + ' (the step names no container)');
          issues.unnamed.add(c.stepNo);
          rule = 'new';
        }
      }
      c.location = location.id;
      c.rule = rule;
      const aside = (cls === 'discard' ? lex.phase === 'patient' : ['configure', 'sink'].includes(cls)) && rule === 'ref' && line && line !== location;

      const before = stack(location);
      if (rule === 'named' && location !== line && before.length) {
        const namedHere = new Set(liveRefs.flatMap(x => x.group));
        const mine = upstream(c.step);
        const strangers = before.filter(m => !namedHere.has(m) && !mine.has(m.ing));
        if (strangers.length && !before.some(m => namedHere.has(m))) {
          for (const m of strangers) m.joinedAt = c.id;
          op('NOTE', location.id + ' still holds ' + describe(strangers) + ' from another line of steps');
          note('warn', 'Clause ' + c.id + ' works in the ' + location.id + ', which still holds ' + describe(strangers) + ' from another line of steps. The chart does not join them, because the step names the container and not what is in it. If they belong together, say so with @&name{}.', 'joined');
        }
      }
      const homes = new Set(liveRefs.flatMap(x => x.group.map(m => m.container)));
      if (rule !== 'named' && homes.size > 1 && cls !== 'transfer') issues.twoHomes.add(c.id);
      if (lex.heat && !location.heatable && !location.unnamed) issues.cold.add('`' + v.text + '` in the ' + location.name + ' (' + c.id + ')');
      if (heat.length) location.heat = heat[heat.length - 1];

      // TRANSFER: what a reference names moves here; an amount takes part of it
      const moved = [], stayed = [], sources = new Set();
      for (const ref of liveRefs) {
        let group = ref.group;
        const total = group.reduce((s, m) => s + (m.mass || 0), 0);
        const declared = !ref.isIng && products.get(ref.canon.toLowerCase()) && products.get(ref.canon.toLowerCase()).declared;
        let frac = null, portion = null;
        if (ref.q.value != null) {
          const { g: grams, via } = toGrams(ref.q.value, ref.q.unit, ref.isIng ? rowOf(ref.canon) : null, T);
          refAmounts.push({ canon: ref.canon, text: ref.q.text, unit: ref.q.unit, via, isIng: !!ref.isIng });
          if (grams != null) { portion = grams; frac = total ? grams / total : null; }
          else if (!ref.q.unit && declared && !declared.unit && declared.value) frac = ref.q.value / declared.value;
          else if (!ref.q.unit && ref.q.value <= 1) frac = ref.q.value;
          else issues.unit.add(ref.q.text + ' of ' + ref.name);
        }
        let rounds = null;
        if (frac != null && repeat === 'derived') { rounds = Math.max(1, Math.ceil(1 / frac)); repeat = rounds; frac = null; }
        if (frac != null && frac > 1.001) {
          note('info', 'Clause ' + c.id + ' asks for ' + ref.q.text + ' of the ' + ref.name + ', but the machine has only ' + (portion != null ? fmtG(total) : fmtNum(declared ? declared.value : 1)) + '. It takes all of it.', 'tooMuch');
          frac = null;
        }
        if (frac != null && frac < 0.999) {
          group = group.map(m => takePart(m, frac, (portion != null ? fmtG(m.mass == null ? null : m.mass * frac) : ref.q.text) + ' taken; the rest stays'));
        }
        const gone = group.filter(m => m.container !== location);
        const amount = sumG(group);
        if (!gone.length) { op('STAYS', ref.name + ' ' + amount + ' (already in ' + location.id + ')'); stayed.push(...group); continue; }
        const srcs = [...new Set(gone.map(m => m.container))];
        let text = ref.name + ' ' + amount + ': ' + srcs.map(s => s.id).join(', ') + ' → ' + location.id;
        if (rounds) text += ' in ' + rounds + ' rounds of ' + ref.q.text;
        op(rounds ? 'REPEAT' : 'TRANSFER', text);
        for (const m of gone) {
          const from = m.container; m.container = location; trail(m, 'moved from ' + from.id + (rounds ? ' in ' + rounds + ' rounds' : '')); moved.push(m); sources.add(from);
          // an ingredient taken out by its own name is no longer part of what it was in
          if (ref.isIng) { m.label = null; m.memberOf = new Set(); }
        }
        for (const m of group) if (!gone.includes(m)) stayed.push(m);
      }

      // the rest of the work so far follows the line: into the container named now, or
      // to the thing it is combined with. `Drain` the @&vegetables{} is about the
      // vegetables only, so what the line was working on stays where it is.
      if (!aside && line && line !== location && (rule === 'named' || cls === 'combine' || cls === 'transfer')) {
        const carried = stack(line);
        if (carried.length && cls === 'transfer' && sources.has(line)) {
          // `Remove` the @&steaks{} to a #plate{}: the clause says what moves, so the rest stays
          op('STAYS', 'the rest of ' + line.id + ' (' + describe(carried) + '): the clause names what it moves');
        } else if (carried.length) {
          op('TRANSFER', 'the work so far (' + describe(carried) + '): ' + line.id + ' → ' + location.id);
          // the step brings food of its own to another container: was the earlier work meant to come?
          if (rule === 'named' && c.first && (news.length || liveRefs.length)) {
            op('NOTE', 'it comes along because step ' + c.stepNo + ' carries on from the step before');
            issues.carried.add(c.id + ' (' + describe(carried) + ' → ' + location.id + ')');
          }
          for (const m of carried) { m.container = location; trail(m, 'moved from ' + line.id + ' with the work so far'); }
        }
      }

      // PUSH: new ingredients enter with a weight and kcal
      const pushed = [];
      for (const n of news) {
        const ing = r.ingredients[n.index] || {};
        const sub = !!ing.reference;
        const name = sub ? ing.reference.name : shownOf(ing.name);
        const canon = sub ? ing.reference.name : canonOf(ing.name);
        const row = rowOf(canon);
        const q = readQty(ing.quantity, T);
        const { g: grams, est, why, via } = toGrams(q.value, q.unit, row, T);
        const mods = ing.modifiers || '';
        const terms = noteTerms(ing.note);
        const m = newMaterial({ name, canon, ing: n.index, mass: grams, kcal: grams != null && row && row.kcal != null ? grams * row.kcal / 100 : null, terms,
          hidden: mods.includes('HIDDEN'), optional: mods.includes('OPT'), sub, estimated: !!est, viaList: n.fromList ? c.id : null,
          amount: { text: q.text, unit: q.unit, via, why: why || null, known: !!row } });
        m.container = location;
        // a note that says it was prepared: the state is the word that says how ("sliced thin" is sliced)
        const prep = terms.filter(t => T.prepTerms.some(p => t.toLowerCase().includes(p)));
        if (prep.length) {
          op('PREP', name + ': ' + prep.join(', ') + ' (from its note)');
          for (const t of prep) for (const w of t.split(/[^\p{L}\p{M}-]+/u)) if (w && T.prepTerms.some(p => w.toLowerCase().includes(p)) && !m.states.includes(w)) m.states.push(w);
        }
        const tag = (m.hidden ? ' (hidden: not on the shopping list)' : '') + (sub ? ' (a recipe of its own)' : '') + (m.optional ? ' (optional)' : '') + (n.fromList ? ' (from the ingredient list)' : '');
        op('PUSH', name + ' ' + fmtG(grams) + ' → ' + location.id + tag);
        trail(m, 'entered as ' + (q.text || 'no amount') + (terms.length ? ' (' + terms.join(', ') + ')' : ''), fmtG(grams) + ' · ' + fmtKcal(m.kcal));
        if (!row) issues.noRow.add(canon);
        if (grams == null) {
          if (why === 'no amount') issues.noQty.add(name);
          else if (why === 'count' && row) issues.unit.add(q.text + ' of ' + name + ' (no weight for one)');
          else if (row) issues.unit.add(q.text + ' of ' + name);
        }
        pushed.push(m);
      }
      if (repeat === 'derived') {
        const n = news.map(x => readQty((r.ingredients[x.index] || {}).quantity, T)).find(q => q.value != null && !q.unit);
        repeat = n ? Math.round(n.value) : null;
        if (repeat == null) note('info', 'Clause ' + c.id + ' repeats (`×`) with nothing to count the rounds from.', 'noRounds');
      }

      // APPLY
      const at = stack(location);
      const named = pushed.concat(moved, stayed);
      const patient = cls === 'discard' ? pushed.concat(moved) : at;

      // bound: once it is kneaded, baked or set, the liquids are part of the solid
      const binds = T.bindingStates.includes(lex.state) || at.some(m => T.bindingStates.includes(m.row.states && m.row.states[v.verb]));
      if (binds) {
        const bound = at.filter(m => m.phase === 'liquid');
        for (const m of at) m.bound = true;
        for (const m of bound) { m.phase = 'solid'; trail(m, 'bound into the ' + (lex.state || 'mass') + ': it counts as solid from here'); }
        if (bound.length) op('BIND', describe(bound) + ' → part of the solid (' + (lex.state || v.verb) + ')');
      }

      // what the action touches (see `marks` in the verb table)
      const scope = lex.marks || (cls === 'combine' ? 'all' : 'named');
      let touched;
      if (scope === 'all') touched = at;
      else if (scope === 'new') touched = pushed.length || moved.length ? pushed.concat(moved) : stayed;
      else {
        const solids = named.filter(m => m.phase === 'solid');
        const medium = lex.heat || lex.solids;             // the liquid is what the solids cook or soak in
        touched = !named.length ? at.filter(m => !lex.solids || m.phase === 'solid') : medium && solids.length ? solids : named;
      }
      // an ingredient from a section's list has no token in the step, so the machine
      // cannot tell whether the step's first action is done to it
      const listed = pushed.filter(m => m.viaList === c.id);
      if (listed.length && lex.state && cls !== 'transfer') { touched = touched.filter(m => !listed.includes(m)); issues.listed.add(c.stepNo); }
      touched = new Set(touched);
      if ((cls === 'combine' || cls === 'transfer') && before.length) {
        // one thing now: it keeps a name only if everything already there had the same one
        const labels = new Set(before.map(m => m.label));
        const shared = labels.size === 1 ? [...labels][0] : null;
        for (const m of at) { m.label = shared; if (shared) m.memberOf.add(shared.toLowerCase()); }
      }
      const params = [];
      if (heat.length) params.push('heat ' + heat.join(', '));
      if (temps.length) params.push(temps.join(', '));
      if (duration) params.push(fmtMin(duration));
      if (P.setting) params.push(P.setting);
      if (lid != null) params.push(lid ? 'lid on' : 'lid off');
      if (repeat) params.push('×' + repeat);
      const halt = halting.map(h => 'until ' + h.text + ' [' + h.cls + ']').join('; ');
      c.params = params.concat(halt ? [halt] : []);
      if (cls !== 'none') op('APPLY', v.verb + ' (' + cls + (lex.state ? '; leaves it ' + lex.state : '') + ')' + (params.length ? ' · ' + params.join(' · ') : '') + (halt ? ' · ' + halt : ''));
      if (cls === 'wait' && duration) op('WAIT', fmtMin(duration));
      if (lid != null) location.lid = lid;
      const desc = v.text + (repeat ? ' ×' + repeat : '');
      const why = desc + (heat.length ? ' · heat ' + heat.join(', ') : '') + (duration ? ' · ' + fmtMin(duration) : '') + (halt ? ' · ' + halt : '');
      if (cls !== 'none') for (const m of patient) {
        if (['wait', 'configure', 'sink'].includes(cls)) { if (!pushed.includes(m)) trail(m, why); continue; }
        if (!touched.has(m) || m.states.includes('boiled off')) continue;
        const result = [];
        // a cooking loss is the whole raw-to-cooked figure: taken once, however long it cooks
        const y = m.row.yields && m.row.yields[v.verb];
        if (y != null && y !== 1 && m.mass != null && !m.lost.has(v.verb)) {
          const was = m.mass; m.mass *= y; m.estimated = true; m.lost.add(v.verb);
          result.push(fmtG(was) + ' → ' + fmtG(m.mass) + ' (keeps ' + Math.round(y * 100) + '%)');
        }
        const state = (m.row.states && m.row.states[v.verb]) || lex.state;
        if (state && !m.states.includes(state)) { m.states.push(state); result.push(state); }
        trail(m, why, result.join(' · '));
      }
      // "until evaporated": what was just poured in boils off
      for (const h of halting) if (h.cls.includes('mass ratio') && /evaporated/i.test(h.text)) {
        for (const m of pushed.concat(moved)) {
          if (!m.row.volatile || !m.mass) continue;
          const was = m.mass, kwas = m.kcal || 0;
          const ethanol = (m.row.abv || 0) * m.mass * 0.789 * 7.1;
          m.mass *= m.row.dry || 0; m.kcal = Math.max(0, kwas - ethanol);
          m.states.push('boiled off'); m.estimated = true;
          op('EVAPORATE', m.name + ': ' + fmtG(was) + ' → ' + fmtG(m.mass) + (ethanol ? ', ' + Math.round(ethanol) + ' kcal of alcohol gone' : ''));
          trail(m, 'until evaporated: the water' + (ethanol ? ' and the alcohol' : '') + ' boiled off', fmtG(was) + ' → ' + fmtG(m.mass) + ' · ' + Math.round(kwas) + ' → ' + fmtKcal(m.kcal));
        }
      }
      // a liquid added to something that cooks in it is taken up
      const liquids = moved.filter(m => m.row.volatile && m.mass);
      if (liquids.length) for (const m of at) {
        const factor = m.row.absorbs && m.row.absorbs[v.verb];
        if (!factor || !m.mass) continue;
        const avail = liquids.reduce((s, l) => s + l.mass, 0);
        const take = Math.min(m.mass * (factor - 1), avail);
        if (!(take > 0)) continue;
        const parts = [];
        for (const l of liquids) {
          const share = take * l.mass / avail, kshare = (l.kcal || 0) * share / l.mass;
          l.mass -= share; l.kcal = (l.kcal || 0) - kshare; l.estimated = true;
          if (!l.states.includes('partly taken up')) l.states.push('partly taken up');
          trail(l, fmtG(share) + ' taken up by the ' + m.name, fmtG(l.mass) + ' left');
          parts.push(l.name + ' ' + fmtG(share));
          m.kcal = (m.kcal || 0) + kshare;
        }
        const was = m.mass;
        m.mass += take; m.estimated = true;
        const st = m.row.states && m.row.states[v.verb];
        if (st && !m.states.includes(st)) m.states.push(st);
        op('ABSORB', fmtG(take) + ' into ' + m.name + ' (' + parts.join(', ') + ') → ' + fmtG(m.mass));
        trail(m, 'took up ' + fmtG(take) + ' of liquid (' + parts.join(', ') + ')', fmtG(was) + ' → ' + fmtG(m.mass) + (st ? ' · ' + st : ''));
      }
      // DISCARD
      if (cls === 'discard' && c.products.length < 2) {
        const phase = lex.phase;
        const victims = phase === 'patient' ? liveRefs.flatMap(x => x.group).filter(m => moved.includes(m) || stayed.includes(m))
          : (moved.length ? moved : at).filter(phase === 'liquid' ? wet(moved.length ? moved : at) : m => m.phase === phase);
        if (!victims.length) op('DISCARD', 'nothing: ' + (phase === 'patient' ? 'the clause names nothing to throw away' : 'the tables know no ' + phase + ' in ' + location.id));
        for (const m of victims) {
          op('DISCARD', m.name + ' ' + fmtG(m.mass) + ' from ' + location.id);
          trail(m, desc + ': thrown away', fmtG(m.mass) + ' · ' + fmtKcal(m.kcal) + ' leave the recipe');
          m.discarded = c.id;
        }
      }
      if (c.products.length) split(location, c.products, lex);
      if (cls === 'sink') op('SINK', location.id + ': served');
      if (!aside) line = location;
    }

    // "512 g", or "245 g + ?" when something in it has no weight
    function sumG(list) {
      const known = list.filter(m => m.mass != null);
      if (!known.length) return '?';
      return fmtG(known.reduce((s, m) => s + m.mass, 0)) + (known.length < list.length ? ' + ?' : '');
    }
    function describe(list) {
      const names = [...new Set(list.map(m => m.label || m.name))];
      return names.length > 3 ? names.slice(0, 3).join(', ') + ' and ' + (names.length - 3) + ' more' : names.join(', ');
    }
    function noteTerms(n) { return n ? String(n).split(',').map(s => s.trim()).filter(Boolean) : []; }

    // what the stacks look like now, for the stepper
    function snapshot(prev) {
      const was = new Map();
      if (prev) for (const c of prev.containers) for (const i of c.items) was.set(i.id, { c: c.id, mass: i.mass, states: i.states.join('|'), label: i.label });
      const item = (m, cid) => {
        const w = was.get(m.id);
        const key = { c: cid, mass: m.mass, states: m.states.join('|'), label: m.label };
        const change = !w ? 'new' : w.c !== key.c ? 'moved' : (w.mass !== key.mass || w.states !== key.states) ? 'changed' : w.label !== key.label ? 'named' : '';
        return { id: m.id, name: m.name, mass: m.mass, kcal: m.kcal, states: m.states.slice(), label: m.label, phase: m.phase, hidden: m.hidden, change };
      };
      return {
        containers: containers.map(c => ({ id: c.id, name: c.name, unnamed: c.unnamed, heatable: c.heatable, heat: c.heat, lid: c.lid,
          active: c === line, items: stack(c).map(m => item(m, c.id)) })),
        gone: materials.filter(m => m.discarded != null).map(m => ({ id: m.id, name: m.name, mass: m.mass, at: m.discarded }))
          .concat(materials.flatMap(m => m.shed.map(s => ({ id: m.id + ':' + s.clause, name: m.name, mass: s.g, at: s.clause })))),
      };
    }

    // ---- run: every active step in file order, as clauses
    const stepsOut = [];
    let lastSection = null, rootEnd = null, dishName = null;
    g.steps.forEach((gs, k) => {
      stepEnd[k] = null;
      if (!gs.active || gs.list) return;
      const sec = r.sections[gs.section] || {};
      const content = ((sec.content || [])[gs.content] || {}).value;
      if (!content) return;
      const stepNo = k + 1;

      // the step's inputs, by the ingredient token they hang on
      const step = { leaf: new Map(), use: new Map() };
      let carryFrom = null;
      for (const inp of gs.inputs || []) {
        if (inp.type === 'ingredient') step.leaf.set(inp.ingredient, inp);
        else if (inp.type === 'step') {
          if (inp.carry) carryFrom = inp.from;
          for (const u of inp.uses || []) step.use.set(u.ingredient, Object.assign({ from: inp.from }, u));
        }
      }
      line = carryFrom != null ? stepEnd[carryFrom] : null;

      // clauses: a backtick action and the tokens up to the next one; what comes before
      // the first action belongs to it
      const list = [];
      let pending = null, buffer = [], groupNo = 0;
      const tokenOf = it => it.type === 'ingredient' ? { kind: 'ing', index: it.index, nameless: !(r.ingredients[it.index] || {}).name && !(r.ingredients[it.index] || {}).reference }
        : it.type === 'cookware' ? { kind: 'cw', index: it.index } : it.type === 'timer' ? { kind: 'timer', index: it.index } : null;
      const show = t => t.kind === 'ing' ? ((r.ingredients[t.index] || {}).reference ? r.ingredients[t.index].reference.name : shownOf((r.ingredients[t.index] || {}).name) || readQty((r.ingredients[t.index] || {}).quantity, T).text)
        : t.kind === 'cw' ? shownOf((r.cookware[t.index] || {}).name) : (() => { const tm = r.timers[t.index] || {}; const q = tm.quantity; return q && q.value && q.value.type === 'text' ? String(q.value.value) : readQty(q, T).text || shownOf(tm.name); })();
      for (const it of content.items || []) {
        if (it.type === 'action') {
          if (pending) { pending.tokens.push(...buffer.filter(b => b.kind)); pending.echo += buffer.map(b => b.text).join(''); list.push(pending); buffer = []; }
          pending = { span: it.value, tokens: buffer.filter(b => b.kind), echo: buffer.map(b => b.text).join('') + '`' + it.value + '`' };
          buffer = [];
          continue;
        }
        if (it.type === 'text') { buffer.push({ text: it.value }); continue; }
        if (it.type === 'inlineQuantity') { buffer.push({ text: readQty((r.inline_quantities || [])[it.index], T).text }); continue; }
        if (it.type === 'group') {
          const chosen = (gs.chosen || [])[groupNo++];
          const opt = chosen == null ? null : (it.options || [])[chosen];
          const toks = opt ? opt.items.map(tokenOf).filter(Boolean) : [];
          toks.forEach((t, i) => buffer.push(Object.assign(t, { text: (i ? ' + ' : '') + show(t) })));
          continue;
        }
        const t = tokenOf(it);
        if (t) buffer.push(Object.assign(t, { text: show(t) }));
      }
      if (pending) { pending.tokens.push(...buffer.filter(b => b.kind)); pending.echo += buffer.map(b => b.text).join(''); list.push(pending); }
      else list.push({ span: null, tokens: buffer.filter(b => b.kind), echo: buffer.map(b => b.text).join('') });

      // inputs with no token in the step go to its first clause
      const tokened = new Set(list.flatMap(c => c.tokens.filter(t => t.kind === 'ing').map(t => t.index)));
      const extra = [];
      for (const [i] of step.leaf) if (!tokened.has(i)) extra.push({ type: 'leaf', index: i });
      for (const [i, u] of step.use) if (!tokened.has(i)) extra.push({ type: 'use', use: u });

      const prods = (content.products || []).map(p => r.products[p]).filter(Boolean);
      list.forEach((c, i) => {
        Object.assign(c, { id: stepNo + (list.length > 1 ? String.fromCharCode(97 + i) : ''), step: k, stepNo, section: sec.name || '',
          newSection: i === 0 && lastSection !== gs.section && !!sec.name, echo: c.echo.replace(/\s+/g, ' ').trim(),
          ops: [], first: i === 0, extra: i === 0 ? extra : [], products: i === list.length - 1 ? prods : [], location: null, verb: '', cls: '', params: [] });
        clause(c, step);
        if (i === list.length - 1 && gs.section_product != null && r.products[gs.section_product] && line) {
          cur = c;
          label(line, r.products[gs.section_product], 'the section made');
          if (k === g.root) dishName = r.products[gs.section_product].name;
        }
        c.snapshot = snapshot(stepsOut.length ? stepsOut[stepsOut.length - 1].snapshot : null);
        stepsOut.push(c);
      });
      lastSection = gs.section;
      stepEnd[k] = line;
      if (k === g.root) rootEnd = line;
    });
    cur = null;

    // ---- the dish and the ledger
    if (!rootEnd) for (let k = stepEnd.length - 1; k >= 0 && !rootEnd; k--) rootEnd = stepEnd[k];
    dishName = dishName || meta.title || 'the dish';
    const inDish = new Set(rootEnd ? stack(rootEnd).map(m => m.id) : []);
    const byId = new Map(materials.map(m => [m.id, m]));
    const rootOf = m => { let x = m; while (x.parent != null && byId.get(x.parent)) x = byId.get(x.parent); return x === m ? null : x.id; };
    const rows = materials.map(m => {
      const ends = m.discarded != null ? { kind: 'discarded', text: 'thrown away at ' + m.discarded }
        : m.splitAt != null ? { kind: 'split', text: 'split at ' + m.splitAt }
        : inDish.has(m.id) ? { kind: 'dish', text: 'in the dish' }
        : m.label ? { kind: 'by-product', text: 'by-product: ' + m.label } : { kind: 'left', text: 'left in ' + (m.container ? m.container.id : '?') };
      if (m.shed.length) ends.text += '; ' + fmtG(m.shed.reduce((s, x) => s + x.g, 0)) + ' thrown away at ' + m.shed.map(x => x.clause).join(', ');
      return { id: m.id, name: m.name, canon: m.canon, ing: m.ing, part: m.part, root: rootOf(m), hidden: m.hidden, optional: m.optional, sub: m.sub,
        entry: m.entryMass, exit: m.mass, kcal: m.kcal, states: m.states.slice(), ends, joinedAt: m.joinedAt, amount: m.part ? null : m.amount || null,
        confidence: m.mass == null ? 'incomplete' : m.kcal == null ? 'no kcal' : m.estimated ? 'estimated' : 'as written', trace: m.trace };
    });
    const dishRows = rows.filter(x => x.ends.kind === 'dish');
    const known = dishRows.filter(x => x.exit != null);
    const mass = known.reduce((s, x) => s + x.exit, 0), kcal = known.reduce((s, x) => s + (x.kcal || 0), 0);
    const servings = parseFloat(String(meta.servings == null ? '' : meta.servings).replace(/[^\d.]/g, '')) || null;
    res.ledger = { rows, dish: { name: dishName, container: rootEnd ? rootEnd.id : null, mass, kcal, servings,
      perServing: servings ? kcal / servings : null, per100: mass ? 100 * kcal / mass : null,
      noWeight: dishRows.filter(x => x.exit == null).map(x => x.name), noKcal: known.filter(x => x.kcal == null).map(x => x.name) } };

    // ---- reports
    const reports = [];
    const list = set => [...set].join(', ');
    const steps = set => (set.size > 1 ? 'Steps ' : 'Step ') + [...set].join(', ');
    if (issues.noAction.size) reports.push({ kind: 'noAction', items: [...issues.noAction], level: 'warn', msg: steps(issues.noAction) + (issues.noAction.size > 1 ? ' have' : ' has') + ' no action in backticks. The machine never reads the prose, so it moves what the step names and changes nothing.' });
    if (issues.unknownVerb.size) reports.push({ kind: 'unknownVerb', items: [...issues.unknownVerb], level: 'warn', msg: 'Actions the verb table does not know, run as a plain transform: ' + list(issues.unknownVerb) + '.' });
    if (issues.unknownWord.size) reports.push({ kind: 'unknownWord', items: [...issues.unknownWord], level: 'info', msg: 'Words inside backticks that are not a heat level, a temperature, a lid or a duration: ' + list(issues.unknownWord) + '.' });
    if (issues.unnamed.size) reports.push({ kind: 'unnamed', items: [...issues.unnamed], level: 'info', msg: steps(issues.unnamed) + (issues.unnamed.size > 1 ? ' start' : ' starts') + ' a line and name' + (issues.unnamed.size > 1 ? '' : 's') + ' no container, so the machine made one. Name it with #bowl{}.' });
    if (issues.listed.size) reports.push({ kind: 'listed', items: [...issues.listed], level: 'info', msg: steps(issues.listed) + (issues.listed.size > 1 ? ' take' : ' takes') + ' ingredients from a section’s list, with no token for them in the step. The machine puts them in, but it cannot tell which of them the step’s first action is done to, so that action marks none of them.' });
    if (issues.carried.size) reports.push({ kind: 'carried', items: [...issues.carried], level: 'info', msg: 'A step carries on from the one before it, so what that step made comes along, also when the step names another container and brings food of its own: ' + list(issues.carried) + '. If the step starts a separate job, give the earlier result a name (-> name) and it stays where it is.' });
    if (issues.twoHomes.size) reports.push({ kind: 'twoHomes', items: [...issues.twoHomes], level: 'info', msg: 'Things from two containers meet with no container named (' + list(issues.twoHomes) + '); the machine works where the first one is.' });
    if (issues.cold.size) reports.push({ kind: 'cold', items: [...issues.cold], level: 'info', msg: 'Heat in a container the cookware table does not mark as heatable: ' + list(issues.cold) + '.' });
    if (issues.noRow.size) reports.push({ kind: 'noRow', items: [...issues.noRow], level: 'warn', msg: 'Not in the ingredient table, so no kcal: ' + list(issues.noRow) + '.' });
    if (issues.noQty.size) reports.push({ kind: 'noQty', items: [...issues.noQty], level: 'info', msg: 'No amount in the recipe, so no weight: ' + list(issues.noQty) + '.' });
    if (issues.unit.size) reports.push({ kind: 'unit', items: [...issues.unit], level: 'info', msg: 'Amounts the tables cannot turn into grams: ' + list(issues.unit) + '.' });
    if (!dishRows.length) reports.unshift({ kind: 'emptyDish', level: 'warn', msg: 'Nothing reaches the dish. The last line of steps starts from nothing: the step that begins it names no product made earlier (@&name{}).' });
    res.reports = reports.concat(notes.map(n => ({ kind: n.kind, clause: n.clause, level: n.level, msg: n.msg })));

    res.ok = true;
    res.clauses = stepsOut;
    res.containers = containers.map(c => ({ id: c.id, name: c.name, unnamed: c.unnamed, heatable: c.heatable }));
    res.materials = materials;
    res.refAmounts = refAmounts;
    res.dish = res.ledger.dish;
    return res;
  }

  // The run as plain text: the op stream, then the ledger. For the tests and for reading.
  function text(res) {
    const L = [];
    for (const c of res.clauses) {
      if (c.newSection) L.push('= ' + c.section);
      L.push(c.id.padEnd(4) + ' ' + c.echo);
      if (c.location) L.push('       at ' + c.location + ' (' + c.rule + ')');
      for (const o of c.ops) L.push('       ' + o.k + ' ' + o.t);
    }
    L.push('', 'LEDGER');
    for (const x of res.ledger.rows) {
      L.push('  ' + (x.name + (x.part ? ' (part)' : '')).padEnd(30) + fmtG(x.entry).padStart(8) + fmtG(x.exit).padStart(8) + fmtKcal(x.kcal).padStart(11) +
        '  ' + (x.states.join(' → ') || '-').padEnd(34) + ' ' + x.ends.text + ' · ' + x.confidence);
    }
    const d = res.ledger.dish;
    L.push('', 'DISH ' + d.name + ' in ' + d.container + ': ' + fmtG(d.mass) + ', ' + fmtKcal(d.kcal) +
      (d.perServing != null ? '; per serving (' + d.servings + '): ' + fmtKcal(d.perServing) : '') + (d.per100 != null ? '; per 100 g: ' + fmtKcal(d.per100) : '') +
      (d.noWeight.length ? '; no weight: ' + d.noWeight.join(', ') : '') + (d.noKcal.length ? '; no kcal: ' + d.noKcal.join(', ') : ''));
    if (res.reports.length) { L.push('', 'REPORTS'); for (const x of res.reports) L.push('  ' + x.level + ': ' + x.msg); }
    return L.join('\n');
  }

  const api = { run, text, fmtG, fmtKcal, parseVerb, readQty, toGrams };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CookMachine = api;
})(typeof window !== 'undefined' ? window : this);
