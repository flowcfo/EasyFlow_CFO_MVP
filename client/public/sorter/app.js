(function () {
  var P = window.PnlSorter, el = function (id) { return document.getElementById(id); };
  var S = { pnl: null, detail: null, choices: {}, names: {} }, R = null, openSure = {};

  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return '&#' + c.charCodeAt(0) + ';'; }); }
  function money(c) { var v = Math.round(c / 100); return (v < 0 ? '-$' : '$') + Math.abs(v).toLocaleString('en-US'); }
  function pct(a, b) { return b ? (a / b * 100).toFixed(1) + '%' : 'n/a'; }
  function people() { return { direct: +el('pd').value || 0, office: +el('po').value || 0 }; }
  function fail(msg) { el('err').hidden = !msg; el('err').textContent = msg || ''; }

  /* Saved per company on this computer: the choices and headcount, never the P&L itself. */
  function key() { var n = el('co').value.trim().toLowerCase(); return n && 'pnl-sorter:' + n; }
  function save() { if (key()) try { localStorage.setItem(key(), JSON.stringify({ choices: S.choices, people: people(), type: el('type').value })); } catch (e) { /* storage off: still works, just not remembered */ } }
  function recall() {
    var d = null; try { d = key() && JSON.parse(localStorage.getItem(key())); } catch (e) { d = null; }
    S.choices = (d && d.choices) || {};
    if (d) { el('pd').value = d.people.direct || ''; el('po').value = d.people.office || ''; el('type').value = d.type || ''; }
    return !!d;
  }

  function read(file) {
    return file.arrayBuffer().then(function (b) {
      return P.sheetRows(XLSX, XLSX.read(b, { raw: true, sheetStubs: true }));
    });
  }
  function usePnl(sheets, name) {
    var full = P.pickStatement(sheets, 12), p = full || P.pickPnl(sheets, 12);
    if (!p) { fail('No income statement was found in "' + name + '." Export the Profit and Loss Detail report and try again.'); return; }
    fail(''); S.pnl = p; S.names.pnl = name;
    if (full) { S.detail = full.detail; S.names.det = null; }
    else if (S.full) { S.detail = null; S.names.det = null; }
    S.full = !!full; el('second').open = !full;
    draw();
  }
  /* Inside the client portal, the page around this one reads QuickBooks and hands the reports over. */
  window.openQuickBooks = function (company, reports, monthly) {
    var st = P.fromQuickBooks(reports, monthly);
    if (!st) { fail('QuickBooks has no income or expenses in those months.'); return false; }
    el('co').value = company; S = { pnl: null, detail: null, choices: {}, names: {} };
    ['pd', 'po', 'type', 'fPnl', 'fDet'].forEach(function (k) { el(k).value = ''; });
    recall(); fail('');
    S.pnl = st; S.detail = st.detail; S.full = true; S.names.pnl = 'From QuickBooks'; el('second').open = false;
    draw();
    return true;
  };
  if (window.parent !== window) document.body.classList.add('inside');

  function useDetail(sheets, name) {
    var d = P.readDetail(sheets);
    if (!d) { fail('No vendor detail was found in "' + name + '." It needs a date, a name and an amount for each bill, grouped by account.'); return; }
    if (S.full) { fail('The detailed income statement already has the vendors, so this second file is not needed.'); return; }
    fail(''); S.detail = d; S.names.det = name; draw();
  }
  function onFile(id, use) {
    el(id).addEventListener('change', function () {
      var f = this.files[0]; if (!f) return;
      if (S.demo) { /* never mix the practice company into a real one */
        S = { pnl: null, detail: null, choices: {}, names: {} }; el('out').hidden = true;
        ['co', 'pd', 'po', 'type'].forEach(function (k) { el(k).value = ''; });
      }
      read(f).then(function (s) { use(s, f.name); }, function () { fail('"' + f.name + '" could not be opened. Save it as Excel or CSV and try again.'); });
    });
  }
  onFile('fPnl', usePnl); onFile('fDet', useDetail);

  el('demo').addEventListener('click', function () {
    el('co').value = 'Brightforge AI & Software';
    if (!recall()) { el('pd').value = 22; el('po').value = 7; el('type').value = 'tech'; }
    el('fPnl').value = ''; el('fDet').value = '';
    S.demo = true;
    usePnl([{ rows: window.SAMPLE }], 'Brightforge practice file');
  });
  el('co').addEventListener('change', function () {
    /* A saved company brings back its own choices. A new name keeps what is on screen. */
    var had = null; try { had = key() && localStorage.getItem(key()); } catch (e) { had = null; }
    if (had) recall(); else save();
    draw();
  });
  ['pd', 'po', 'type'].forEach(function (id) { el(id).addEventListener('change', function () { save(); draw(); }); });

  function lineOptions(sel) {
    var groups = [['rev', 'Revenue'], ['cogs', 'Direct costs, above gross margin'], ['labor', 'Direct labor'], ['mkt', 'Marketing'], ['opex', 'Operating expenses'], ['off', 'Not on the P&L']];
    return groups.map(function (g) {
      return '<optgroup label="' + esc(g[1]) + '">' + P.LINES.filter(function (l) { return l.sec === g[0]; }).map(function (l) {
        return '<option value="' + l.id + '"' + (l.id === sel ? ' selected' : '') + '>' + esc(l.name) + '</option>';
      }).join('') + '</optgroup>';
    }).join('');
  }
  function tag(it) { return it.answered ? '<span class="tag done">Checked</span>' : it.sure ? '' : '<span class="tag">Check this</span>'; }
  function where(it) { return it.parts.filter(function (p) { return P.sum(p.amt); }).map(function (p) { return money(P.sum(p.amt)) + ' to ' + P.LINE[p.line].name; }).join(', '); }
  function okBtn(it) { return it.show || it.sure || it.answered ? '' : '<button class="link" data-do="ok">Looks right</button>'; }

  function softItem(it) {
    function b(place, text) { return '<button data-do="place" data-v="' + place + '" aria-pressed="' + (it.place === place) + '">' + text + '</button>'; }
    var mini = it.place !== 'people' ? '' : '<div class="mini">Licenses: <label class="mini" style="margin:0;font-weight:400">client work <input type="number" min="0" data-do="seats" data-v="direct" value="' + (it.direct || 0) + '"></label><label class="mini" style="margin:0;font-weight:400">management <input type="number" min="0" data-do="seats" data-v="office" value="' + (it.office || 0) + '"></label></div><p class="small">' + esc(where(it)) + '</p>';
    return '<div class="item" data-id="' + esc(it.id) + '"><div><h3>' + esc(it.vendor) + tag(it) + '</h3><p class="small">' + esc(it.what) + '. ' + esc(it.why) + '.</p><p class="small"><span class="amt">' + money(it.total) + '</span> ' + (it.stray ? '<strong>found in</strong> ' : 'in ') + esc(it.account) + '</p></div>' +
      '<div><div class="seg" role="group" aria-label="Where ' + esc(it.vendor) + ' goes">' + b('direct', 'Direct cost') + b('office', 'Management') + b('people', 'Split by people') + (it.place === 'ads' || it.suggested.place === 'ads' ? b('ads', 'Marketing') : '') + (it.place === 'other' || it.suggested.place === 'other' ? b('other', 'Not software') : '') + '</div>' + mini + okBtn(it) + '</div></div>';
  }
  function acctItem(it) {
    var split = it.split ? '<option value="split:' + it.split + '" selected>Split: ' + (it.split === 'wages' ? 'follow the wages' : 'follow the people') + '</option>' : '';
    if (!split && it.suggested.split) split = '<option value="split:' + it.suggested.split + '">Split: ' + (it.suggested.split === 'wages' ? 'follow the wages' : 'follow the people') + '</option>';
    var per = it.parent ? '<button class="link" data-do="together">Put ' + esc(it.inside) + ' back together</button>' : it.vendors > 1 ? '<button class="link" data-do="byVendor">Sort it name by name (' + it.vendors + ')</button>' : '';
    var move = it.parent || it.vendors > 1 ? per : it.split ? '<p class="small">' + esc(where(it)) + '</p>' :
      '<details' + (it.dollars ? ' open' : '') + ' style="margin-top:6px"><summary>Part of this belongs somewhere else</summary><div class="mini">Move $<input class="money" type="number" min="0" data-do="dollars" aria-label="Dollars to move" value="' + (it.dollars ? it.dollars / 100 : '') + '"> to <select data-do="dollarsTo" aria-label="Where those dollars go">' + lineOptions(it.dollarsTo || (it.line === 'directLabor' ? 'mgmt' : 'directLabor')) + '</select></div></details>';
    return '<div class="item" data-id="' + esc(it.id) + '"><div><h3>' + esc(it.account) + tag(it) + '</h3><p class="small">' + esc(it.why) + '.</p><p class="small"><span class="amt">' + money(it.total) + '</span>' + (it.inside ? ' in ' + esc(it.inside) : '') + '</p></div>' +
      '<div><select data-do="line" aria-label="Where ' + esc(it.account) + ' goes" style="margin:0">' + split + lineOptions(it.split ? null : it.line) + '</select>' + move + okBtn(it) + '</div></div>';
  }
  function list(box, items, fn) {
    items = items.slice().sort(function (a, b) { return Math.abs(b.total) - Math.abs(a.total); });
    var up = function (i) { return !i.sure || i.show || i.stray; }, ask = items.filter(up), sure = items.filter(function (i) { return !up(i); });
    el(box).innerHTML = (ask.length ? ask.map(fn).join('') : '<p class="small" style="margin-top:12px">Nothing to check here.</p>') +
      (sure.length ? '<details data-box="' + box + '"' + (openSure[box] ? ' open' : '') + '><summary>' + sure.length + ' sorted with no questions</summary>' + sure.map(fn).join('') + '</details>' : '');
    var d = el(box).querySelector('details[data-box]');
    if (d) d.addEventListener('toggle', function () { openSure[box] = d.open; });
  }

  function rows() {
    var T = R.totals, out = [];
    function lines(sec) { P.LINES.forEach(function (l) { if (l.sec === sec && R.lines[l.id].some(Boolean)) out.push(['', revName(l), R.lines[l.id]]); }); }
    lines('rev'); out.push(['t', 'Total revenue', T.revenue]);
    lines('cogs'); out.push(['big', 'Gross margin', T.gross]);
    lines('labor'); out.push(['t', 'Total direct labor', T.labor]); out.push(['big', 'Contribution margin', T.contribution]);
    lines('mkt'); out.push(['t', 'Total marketing', T.marketing]);
    lines('opex'); out.push(['t', 'Total operating expenses', T.opex]);
    out.push(['big', "Profit before any owner's pay", T.beforeOwner]);
    lines('off'); out.push(['big', 'Profit in the books', T.books]);
    return out;
  }
  function revName(l) {
    var it = l.sec === 'rev' && R.items.filter(function (i) { return i.parts.some(function (p) { return p.line === l.id; }); });
    return it && it.length === 1 ? it[0].account : l.name;
  }
  function drawPnl() {
    var c = R.check, T = R.totals, ds = P.sum(R.lines.directSoft), ms = P.sum(R.lines.software);
    var msg = c.whole ? (c.status === 'ties' ? '<div class="note good">Every entry was read, and profit matches the books.</div>' : '<div class="note">The entries add up to ' + money(c.read) + ', but the books show ' + money(c.book) + '. Something in the file was not read. Do not use these numbers until it matches.</div>')
      : c.status === 'ties' ? '<div class="note good">Profit matches the books in every month.</div>'
      : c.status === 'off' ? '<div class="note">Profit does not match the books in ' + esc(R.months.filter(function (m, i) { return Math.abs(c.off[i]) >= 100; }).map(P.label).join(', ')) + '. Something in the file was not read. Do not use these numbers until it matches.</div>'
      : '<div class="note">This file has no Net Income line, so the total cannot be checked against the books. Export the full report.</div>';
    el('pnl').innerHTML = msg + R.warnings.map(function (w) { return '<div class="note">' + esc(w) + '</div>'; }).join('') +
      '<div class="nums"><div><b>' + pct(P.sum(T.gross), P.sum(T.revenue)) + '</b>Gross margin. The books show ' + pct(R.bookGross, R.bookSales) + '.</div><div><b>' + money(ds) + '</b>Direct software</div><div><b>' + money(ms) + '</b>Management software</div><div><b>' + R.toCheck + '</b>Left to check</div></div>' +
      '<p class="small" style="margin-top:16px">The owner\'s market pay is not in these numbers. The Reset workbook adds it.</p>' +
      '<div class="row" style="margin-top:16px"><button class="flame" id="dl"' + (c.status === 'ties' ? '' : ' disabled') + '>Download for the workbook</button><button class="link" id="reset">Start this company over</button></div>' +
      '<div class="wide" tabindex="0" role="region" aria-label="EasyFlow P&amp;L by month"><table><thead><tr><th>Line</th><th>Total</th>' + R.months.map(function (m) { return '<th>' + P.label(m) + '</th>'; }).join('') + '</tr></thead><tbody>' +
      rows().map(function (r) { return '<tr class="' + r[0] + '"><td>' + esc(r[1]) + '</td><td>' + money(P.sum(r[2])) + '</td>' + r[2].map(function (v) { return '<td>' + money(v) + '</td>'; }).join('') + '</tr>'; }).join('') + '</tbody></table></div>';
    el('dl').addEventListener('click', download);
    el('reset').addEventListener('click', function () { if (confirm('Clear every choice made for this company?')) { S.choices = {}; save(); draw(); } });
  }

  /* Same rows as the workbook's INPUT tab, so blocks can be copied straight across. Owner rows 23 and 42 stay blank: the workbook fills them. */
  function download() {
    var n = R.months.length, col = XLSX.utils.encode_col, ws = {}, last = 60;
    function put(r, c, cell) { ws[col(c) + r] = cell; }
    function str(r, c, v) { put(r, c, { t: 's', v: v }); }
    var all = {}; P.LINES.forEach(function (l) { if (l.row) all[l.row] = l; });
    str(1, 0, (el('co').value.trim() || 'Company') + ': EasyFlow P&L, same rows as the INPUT tab');
    str(2, 0, R.toCheck ? R.toCheck + ' items were not checked yet. See the next tab.' : 'Every item was checked.');
    str(3, 0, 'Account'); R.months.forEach(function (m, i) { str(3, i + 1, P.label(m)); }); str(3, n + 1, 'Total');
    Object.keys(all).forEach(function (r) { str(r, 0, revName(all[r])); R.lines[all[r].id].forEach(function (v, i) { put(r, i + 1, { t: 'n', v: v / 100, z: '#,##0.00' }); }); });
    str(23, 0, 'Owner Direct Labor (leave the workbook formula)'); str(42, 0, 'Owner Management Wage (leave the workbook formula)');
    var T = R.totals;
    function f(r, name, vals, formula) { str(r, 0, name); vals.forEach(function (v, i) { var c = { t: 'n', v: v / 100, z: '#,##0.00' }; if (formula) c.f = formula.replace(/@/g, col(i + 1)); put(r, i + 1, c); }); }
    f(10, 'Total Revenue', T.revenue, 'SUM(@5:@9)'); f(18, 'Total COGS', T.cogs, 'SUM(@13:@17)'); f(19, 'GROSS MARGIN', T.gross, '@10-@18');
    f(27, 'Total Direct Labor', T.labor, 'SUM(@24:@26)'); f(29, 'CONTRIBUTION MARGIN', T.contribution, '@19-@27'); f(37, 'Total Marketing', T.marketing, 'SUM(@33:@36)');
    f(49, 'Total Operating Expenses', T.opex, 'SUM(@41:@48)'); f(54, "PROFIT BEFORE ANY OWNER'S PAY", T.beforeOwner, '@29-@37-@49');
    f(56, "Owner's pay in the books (ASSUMPTIONS B11)", R.lines.ownerPay, null); f(57, 'Left out (distributions, income tax)', R.lines.leaveOut, null);
    f(58, 'PROFIT IN THE BOOKS', T.books, '@54-@56-@57');
    for (var r = 5; r <= 58; r++) if (ws['B' + r]) { var tv = 0; for (var i = 1; i <= n; i++) tv += ws[col(i) + r].v; put(r, n + 1, { t: 'n', v: Math.round(tv * 100) / 100, f: 'SUM(B' + r + ':' + col(n) + r + ')', z: '#,##0.00' }); }
    ws['!ref'] = 'A1:' + col(n + 1) + last; ws['!cols'] = [{ wch: 56 }].concat(Array(n + 1).fill({ wch: 14 }));
    var log = [['Account in the books', 'Vendor', 'Amount', 'Goes to', 'INPUT row', 'Why', 'Status']];
    R.items.forEach(function (it) { it.parts.forEach(function (p) { if (P.sum(p.amt)) log.push([it.inside || it.account, it.inside ? it.account : it.kind === 'software' && it.vendor !== it.account ? it.vendor : '', P.sum(p.amt) / 100, P.LINE[p.line].name, P.LINE[p.line].row || '', it.why, it.answered ? 'Checked by a person' : it.sure ? 'Sorted by rule' : 'NOT CHECKED']); }); });
    var ls = XLSX.utils.aoa_to_sheet(log); ls['!cols'] = [38, 28, 14, 52, 10, 70, 20].map(function (w) { return { wch: w }; });
    var wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, ws, 'EasyFlow P&L'); XLSX.utils.book_append_sheet(wb, ls, 'How it was sorted');
    window.lastWorkbook = wb;
    XLSX.writeFile(wb, (el('co').value.trim().replace(/[^\w &-]/g, '') || 'Company') + ' - EasyFlow P&L.xlsx');
  }

  function draw() {
    el('files').textContent = [S.names.pnl, S.full && S.pnl.entries.toLocaleString('en-US') + ' entries read', S.names.det && 'Vendors: ' + S.names.det].filter(Boolean).join('. ');
    if (!S.pnl) return;
    R = P.sort(S.pnl, S.detail, { people: people(), type: el('type').value, choices: S.choices });
    list('soft', R.items.filter(function (i) { return i.kind === 'software'; }), softItem);
    list('acct', R.items.filter(function (i) { return i.kind === 'account'; }), acctItem);
    drawPnl(); el('out').hidden = false;
  }

  function choose(e) {
    var t = e.target.closest('[data-do]'); if (!t) return;
    var what = t.dataset.do, isClick = e.type === 'click';
    if (isClick !== (['ok', 'place', 'byVendor', 'together'].indexOf(what) >= 0)) return;
    var id = t.closest('.item').dataset.id, it = R.items.find(function (i) { return i.id === id; }), c;
    if (what === 'byVendor') c = { byVendor: 1 };
    if (what === 'together') { delete S.choices[it.parent]; save(); draw(); return; }
    if (what === 'ok') c = it.kind === 'software' ? { ok: 1, place: it.place, direct: it.direct, office: it.office } : it.split ? { ok: 1, split: it.split } : { ok: 1, line: it.line };
    if (what === 'place') c = { place: t.dataset.v, direct: it.direct != null ? it.direct : people().direct, office: it.office != null ? it.office : people().office };
    if (what === 'place' && c.place === 'people' && !(c.direct + c.office)) { c.direct = 1; c.office = 1; }
    if (what === 'seats') { c = { place: 'people', direct: it.direct || 0, office: it.office || 0 }; c[t.dataset.v] = Math.max(0, Math.round(+t.value || 0)); }
    if (what === 'line') c = t.value.indexOf('split:') === 0 ? { split: t.value.slice(6) } : { line: t.value };
    if (what === 'dollars' || what === 'dollarsTo') {
      var box = t.closest('.item'), d = Math.round((+box.querySelector('[data-do=dollars]').value || 0) * 100);
      if (!d && what === 'dollarsTo') return;
      c = d > 0 ? { line: it.line, dollars: Math.min(d, Math.max(it.total, 0)), dollarsTo: box.querySelector('[data-do=dollarsTo]').value, period: R.period } : { line: it.line };
    }
    S.choices[id] = c; save(); draw();
    var again = [].find.call(document.querySelectorAll('.item'), function (x) { return x.dataset.id === id; });
    var f = again && (again.querySelector('[data-do="' + what + '"]' + (t.dataset.v ? '[data-v="' + t.dataset.v + '"]' : '')) || again.querySelector('[data-do]'));
    if (f) f.focus({ preventScroll: true });
  }
  ['soft', 'acct'].forEach(function (b) { el(b).addEventListener('click', choose); el(b).addEventListener('change', choose); });
})();
