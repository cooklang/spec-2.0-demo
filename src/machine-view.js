/*
 * machine-view.js — turns a run of the stack machine (src/machine.js) into HTML:
 * the stepper (one clause at a time: the containers as stacks, the ops of the
 * clause), the ledger with every material's trail, and the machine's reports.
 *
 * Pure: strings in, strings out, no DOM. The page wires the buttons.
 */
(function (root) {
  'use strict';
  const M = root.CookMachine || (typeof require === 'function' ? require('./machine.js') : null);
  const esc = s => String(s == null ? '' : s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // `Fry medium` the garlic -> the action in bold
  const echoHTML = echo => esc(echo).replace(/`([^`]*)`/g, '<b class="act">$1</b>');

  const WHY = {
    named: 'the clause names this container',
    ref: 'the first thing the clause names is here',
    line: 'the line of steps is working here',
    new: 'no container is named, so the machine made one',
  };
  const CHANGE = { new: 'in', moved: 'moved', changed: 'changed', named: 'named' };

  function itemHTML(i) {
    const states = i.states.length ? '<span class="st">' + i.states.map(esc).join(' → ') + '</span>' : '';
    return '<li class="it' + (i.change ? ' ' + i.change : '') + (i.phase === 'liquid' ? ' liquid' : '') + '">' +
      '<span class="nm">' + esc(i.name) + '</span> <span class="g">' + esc(M.fmtG(i.mass)) + '</span>' +
      (i.change ? ' <span class="chg">' + CHANGE[i.change] + '</span>' : '') + states + '</li>';
  }

  function containerHTML(c, here) {
    const labels = [...new Set(c.items.map(i => i.label || ''))];
    const called = c.items.length && labels.length === 1 && labels[0] ? labels[0] : '';
    const known = c.items.filter(i => i.mass != null);
    const total = known.length ? M.fmtG(known.reduce((s, i) => s + i.mass, 0)) + (known.length < c.items.length ? ' + ?' : '') : '';
    const badges = (c.heat && c.heat !== 'off' ? '<span class="badge heat">' + esc(c.heat) + '</span>' : '') + (c.lid ? '<span class="badge">lid on</span>' : '');
    return '<section class="stack' + (c.unnamed ? ' unnamed' : '') + (here ? ' here' : '') + (c.items.length ? '' : ' empty') + '">' +
      '<h4>' + esc(c.id) + badges + '</h4>' +
      (called ? '<div class="called">' + esc(called) + '</div>' : '') +
      (c.items.length ? '<ul>' + c.items.map(itemHTML).join('') + '</ul><div class="sum">' + esc(total) + '</div>' : '<p class="none">empty</p>') +
      '</section>';
  }

  // the stepper at clause n
  function stepHTML(res, n) {
    const c = res.clauses[n];
    if (!c) return '<p class="empty">Nothing for the machine to run on this path.</p>';
    const snap = c.snapshot;
    const shown = snap.containers.filter(x => x.items.length || x.id === c.location || res.clauses.slice(0, n + 1).some(p => p.location === x.id));
    const gone = snap.gone.length
      ? '<section class="stack bin"><h4>Thrown away</h4><ul>' + snap.gone.map(x => '<li class="it' + (x.at === c.id ? ' new' : '') + '"><span class="nm">' + esc(x.name) + '</span> <span class="g">' + esc(M.fmtG(x.mass)) + '</span></li>').join('') + '</ul></section>'
      : '';
    const where = c.location ? '<span class="where">in the <b>' + esc(c.location) + '</b>: ' + WHY[c.rule] + '</span>' : '<span class="where">no food is touched</span>';
    return '<div class="now"><span class="cid">' + esc(c.id) + '</span><span class="echo">' + echoHTML(c.echo) + '</span></div>' +
      '<div class="meta-line">' + (c.section ? '<span class="sec">' + esc(c.section) + '</span>' : '') + where + '</div>' +
      '<div class="bench"><div class="stacks">' + shown.map(x => containerHTML(x, x.id === c.location)).join('') + gone + '</div>' +
      '<ol class="ops">' + c.ops.map(o => '<li><span class="op op-' + o.k.toLowerCase() + '">' + o.k + '</span><span>' + esc(o.t) + '</span></li>').join('') + '</ol></div>';
  }

  function ledgerHTML(res) {
    const L = res.ledger;
    if (!L || !L.rows.length) return '';
    const d = L.dish;
    const g = v => v == null ? '–' : esc(M.fmtG(v));
    const rows = L.rows.map(x => {
      const tag = (x.part ? ' <span class="tag">part</span>' : '') + (x.hidden ? ' <span class="tag">hidden</span>' : '') + (x.optional ? ' <span class="tag">optional</span>' : '') + (x.sub ? ' <span class="tag">recipe</span>' : '');
      const trail = x.trace.map(t => '<tr><td>' + esc(t.clause) + '</td><td>' + esc(t.container) + '</td><td>' + esc(t.what) + '</td><td>' + esc(t.result) + '</td></tr>').join('');
      return '<details class="lrow ends-' + x.ends.kind + '"><summary>' +
        '<span class="c-name">' + esc(x.name) + tag + '</span>' +
        '<span class="c-num">' + g(x.entry) + '</span><span class="c-num">' + g(x.exit) + '</span>' +
        '<span class="c-num">' + (x.kcal == null ? '–' : Math.round(x.kcal)) + '</span>' +
        '<span class="c-states">' + (x.states.map(esc).join(' → ') || '–') + '</span>' +
        '<span class="c-ends">' + esc(x.ends.text) + '</span><span class="c-conf conf-' + x.confidence.replace(/\s/g, '-') + '">' + esc(x.confidence) + '</span>' +
        '</summary><table class="trail"><thead><tr><th>Clause</th><th>Where</th><th>What happened</th><th>Result</th></tr></thead><tbody>' + trail + '</tbody></table></details>';
    }).join('');
    const bits = [];
    if (d.container) bits.push(esc(M.fmtG(d.mass)) + ' in the ' + esc(d.container));
    bits.push(esc(M.fmtKcal(d.kcal)));
    if (d.perServing != null) bits.push(esc(M.fmtKcal(d.perServing)) + ' per serving (' + esc(d.servings) + ')');
    if (d.per100 != null) bits.push(esc(M.fmtKcal(d.per100)) + ' per 100 g');
    const missing = [...new Set(d.noWeight.concat(d.noKcal))];
    return '<div class="ledger"><div class="lhead"><span class="c-name">Material</span><span class="c-num">In</span><span class="c-num">Out</span><span class="c-num">kcal</span>' +
      '<span class="c-states">States</span><span class="c-ends">Ends</span><span class="c-conf">Numbers</span></div>' + rows + '</div>' +
      '<p class="dish-line"><b>' + esc(d.name) + '</b>: ' + bits.join(' · ') +
      (missing.length ? ' <span class="why">(not counted, no weight or no kcal: ' + esc(missing.join(', ')) + ')</span>' : '') + '</p>';
  }

  function reportsHTML(res) {
    if (!res.reports.length) return '<li><span class="lvl info">ok</span><span class="empty">The machine has nothing to report.</span></li>';
    return res.reports.map(r => '<li><span class="lvl ' + r.level + '">' + (r.level === 'info' ? 'note' : r.level) + '</span><span>' + esc(r.msg) + '</span></li>').join('');
  }

  const api = { stepHTML, ledgerHTML, reportsHTML };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.CookMachineView = api;
})(typeof window !== 'undefined' ? window : this);
