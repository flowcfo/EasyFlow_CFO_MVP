/* EasyFlow P&L sorter: reads a P&L export and sorts it into the Reset workbook's INPUT rows.
   Reads only. Never writes to anyone's books. Runs in a browser or in Node.
   All money is held in whole cents. */
(function (root) {
  var LINES = [
    { row: 5, id: 'rev1', name: 'Revenue: line 1', sec: 'rev' }, { row: 6, id: 'rev2', name: 'Revenue: line 2', sec: 'rev' },
    { row: 7, id: 'rev3', name: 'Revenue: line 3', sec: 'rev' }, { row: 8, id: 'rev4', name: 'Revenue: line 4', sec: 'rev' },
    { row: 9, id: 'revOther', name: 'Other Revenue', sec: 'rev' },
    { row: 13, id: 'materials', name: 'Materials & Equipment', sec: 'cogs' }, { row: 14, id: 'freight', name: 'Freight & Delivery on Materials', sec: 'cogs' },
    { row: 15, id: 'matOther', name: 'Other Materials', sec: 'cogs' }, { row: 16, id: 'directSoft', name: 'Other Direct Non-Labor Costs (direct software)', sec: 'cogs' },
    { row: 17, id: 'cogsOther', name: 'Other COGS', sec: 'cogs' },
    { row: 24, id: 'directLabor', name: 'Employee Direct Labor (wages, bonuses, commissions)', sec: 'labor' }, { row: 25, id: 'subs', name: 'Subcontractors', sec: 'labor' },
    { row: 26, id: 'laborOther', name: 'Other Direct Labor', sec: 'labor' },
    { row: 33, id: 'adsDigital', name: 'Advertising (Digital / Search)', sec: 'mkt' }, { row: 34, id: 'adsMedia', name: 'Advertising (Radio / TV / Print)', sec: 'mkt' },
    { row: 35, id: 'events', name: 'Events & Sponsorships', sec: 'mkt' }, { row: 36, id: 'mktOther', name: 'Other Marketing', sec: 'mkt' },
    { row: 41, id: 'rent', name: 'Rent & Facilities', sec: 'opex' }, { row: 43, id: 'mgmt', name: 'Management & Office Salaries (team wages, bonuses, commissions)', sec: 'opex' },
    { row: 44, id: 'payTaxBen', name: 'Payroll Taxes & Benefits (employer share, all staff and the owner)', sec: 'opex' },
    { row: 45, id: 'insurance', name: 'Insurance', sec: 'opex' }, { row: 46, id: 'software', name: 'Software & Subscriptions (management)', sec: 'opex' },
    { row: 47, id: 'prof', name: 'Professional Fees', sec: 'opex' }, { row: 48, id: 'vehicles', name: 'Vehicles (fuel, repairs)', sec: 'opex' },
    { row: 49, id: 'opexOther', name: 'Other Operating Expenses (incl. interest & depreciation)', sec: 'opex' },
    { row: null, id: 'ownerPay', name: "Owner's pay in the books (goes on ASSUMPTIONS)", sec: 'off' },
    { row: null, id: 'leaveOut', name: 'Left out (distributions, income tax)', sec: 'off' }
  ];
  var LINE = {}; LINES.forEach(function (l) { LINE[l.id] = l; });
  var MN = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  function cents(x) { return Math.round(x * 100); }
  function sum(a) { return a.reduce(function (s, x) { return s + x; }, 0); }
  function zeros(n) { return Array(n).fill(0); }
  function text(v) { return v == null ? '' : String(v).replace(/\s+/g, ' ').trim(); }
  function num(v) {
    if (typeof v === 'number') return isFinite(v) ? v : null;
    var s = text(v); if (!/\d/.test(s)) return null;
    var neg = /^\(.*\)$/.test(s) || /^\$?-|-$/.test(s);
    s = s.replace(/[()$,\s-]/g, '');
    if (!/^\d*\.?\d+$/.test(s)) return null;
    return neg ? -parseFloat(s) : parseFloat(s);
  }
  function dateYM(v) {
    if (typeof v === 'number') {
      if (v < 30000 || v > 70000) return null;
      var d = new Date(Date.UTC(1899, 11, 30) + Math.floor(v + 1e-6) * 864e5);
      return d.getUTCFullYear() * 100 + d.getUTCMonth() + 1;
    }
    var s = text(v), m;
    if ((m = s.match(/^(\d{1,2})[\/-](\d{1,2})[\/-](\d{2,4})/))) return (+m[3] < 100 ? 2000 + +m[3] : +m[3]) * 100 + +m[1];
    if ((m = s.match(/^(\d{4})-(\d{2})/))) return +m[1] * 100 + +m[2];
    return null;
  }
  function headYM(v) {
    if (typeof v === 'number') return dateYM(v);
    var s = text(v), m = s.match(/^([a-z]{3})[a-z]*\.?[\s-]+(?:\d{1,2}(?:,?\s*\d{4})?\s*-\s*(?:[a-z]+\.?\s*)?\d{1,2},?\s*)?('?\d{2}|\d{4})$/i);
    var mo = m && MN.findIndex(function (x) { return x && x.toLowerCase() === m[1].toLowerCase(); });
    if (!m || mo < 1) return dateYM(v);
    var y = +m[2].replace("'", '');
    return (y < 100 ? 2000 + y : y) * 100 + mo;
  }
  function label(ym) { return ym ? MN[ym % 100] + ' ' + Math.floor(ym / 100) : 'Whole period'; }
  function leaf(s) { return text(s).toLowerCase().replace(/^.*:/, '').trim(); }
  function bare(s) { return leaf(s).replace(/^\d[\d.\-]*\s+(- )?/, '').trim(); }

  /* ---------- opening a spreadsheet ----------
     QuickBooks writes its totals as formulas, often with no saved answer until Excel opens the file. Work those out here. */
  function sheetRows(XLSX, wb) {
    return wb.SheetNames.map(function (s) {
      var ws = wb.Sheets[s], done = {};
      function val(ref) {
        if (done[ref] !== undefined) return done[ref];
        var c = ws[ref]; done[ref] = 0;
        if (!c) return 0;
        var v = c.f && !c.v ? calc(c.f) : num(c.v);
        return (done[ref] = v == null ? 0 : v);
      }
      function calc(f) {
        var t = f.replace(/\$/g, '').match(/SUM\(|[A-Z]+\d+(?::[A-Z]+\d+)?|\d+\.?\d*|[()+\-,]/gi), i = 0;
        if (!t || t.join('').length !== f.replace(/[\s$=]/g, '').length) return null;
        function range(r) {
          if (r.indexOf(':') < 0) return val(r.toUpperCase());
          var g = XLSX.utils.decode_range(r), x = 0;
          for (var R = g.s.r; R <= g.e.r; R++) for (var C = g.s.c; C <= g.e.c; C++) x += val(XLSX.utils.encode_cell({ r: R, c: C }));
          return x;
        }
        function one() {
          var k = t[i++];
          if (k === '-') return -one();
          if (k === '+') return one();
          if (k === '(') { var v = all(); i++; return v; }
          if (/^SUM\($/i.test(k)) { var x = all(); while (t[i] === ',') { i++; x += all(); } i++; return x; }
          return /^[A-Z]/i.test(k) ? range(k) : parseFloat(k);
        }
        function all() { var v = one(); while (t[i] === '+' || t[i] === '-') v = t[i++] === '+' ? v + one() : v - one(); return v; }
        return Math.round(all() * 1e6) / 1e6;
      }
      Object.keys(ws).forEach(function (ref) {
        var c = ws[ref]; if (ref[0] === '!' || !c.f || c.v) return;
        var v = calc(c.f); if (v != null) { c.t = 'n'; c.v = v; delete c.w; done[ref] = v; }
      });
      return { name: s, rows: XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: null }) };
    });
  }

  /* ---------- reading the P&L ---------- */
  function sectionOf(name) {
    var s = bare(name);
    if (/^(ordinary income\/expenses?|other income\/expenses?)$/.test(s)) return 'skip';
    if (/^other (income|revenue)s?$/.test(s)) return 'otherIncome';
    if (/^other expenses?$/.test(s)) return 'otherExpense';
    if (/^(income|revenues?|sales|trading income)$/.test(s)) return 'income';
    if (/^(less )?(cost of (goods sold|sales|revenue|services)|cogs)$/.test(s)) return 'cogs';
    if (/^(less )?(operating )?expenses?$/.test(s)) return 'expense';
    return null;
  }
  function readPnl(rows, monthsBack) {
    var head = -1, cols = [], warnings = [];
    rows.slice(0, 30).forEach(function (r, i) {
      var c = [];
      (r || []).forEach(function (v, j) { var ym = j > 0 && headYM(v); if (ym) c.push({ j: j, ym: ym }); });
      if (c.length > cols.length) { cols = c; head = i; }
    });
    if (!cols.length) {
      rows.slice(0, 30).some(function (r, i) {
        var j = (r || []).findIndex(function (v, k) { return k > 0 && /^total$/i.test(text(v)); });
        if (j > 0) { cols = [{ j: j, ym: 0 }]; head = i; }
        return j > 0;
      });
      if (!cols.length) return null;
      warnings.push('This file has one total and no months. Export it by month so the numbers can go into the workbook.');
    }
    cols.sort(function (a, b) { return a.ym - b.ym; });
    if (cols.some(function (c, i) { return i && c.ym === cols[i - 1].ym; })) {
      warnings.push('Two columns are for the same month, so only the first is used. Export full months only.');
      cols = cols.filter(function (c, i) { return !i || c.ym !== cols[i - 1].ym; });
    }
    if (monthsBack) cols = cols.slice(-monthsBack);
    var accounts = [], net = null, sec = null, stack = [], totals = {}, body = rows.slice(head + 1);
    body.forEach(function (r) { var m = text(r && r[0]).match(/^total (?:for )?(.+)$/i); if (m) totals[m[1].toLowerCase()] = 1; });
    body.forEach(function (r) {
      var name = text(r && r[0]); if (!name) return;
      var vals = cols.map(function (c) { return num(r[c.j]); });
      var has = vals.some(function (v) { return v != null; });
      var m = name.match(/^total (?:for )?(.+)$/i);
      if (m) {
        var k = stack.map(function (s) { return s.toLowerCase(); }).lastIndexOf(m[1].toLowerCase());
        if (k >= 0) stack = stack.slice(0, k);
        return;
      }
      if (/^net (income|profit|earnings|loss)/i.test(name)) { if (has) net = vals.map(function (v) { return cents(v || 0); }); return; }
      if (/^(gross profit|gross margin|net (operating|ordinary|other)|operating (income|profit))/i.test(name)) return;
      var s = sectionOf(name);
      if (s && !has) { if (s !== 'skip') { sec = s; stack = []; } return; }
      var parent = totals[name.toLowerCase()];
      if (has && sec) {
        var amt = vals.map(function (v) { return cents(v || 0); });
        if (amt.some(Boolean)) accounts.push({ name: name, path: stack.concat(name).join(' > '), section: sec, amt: amt });
      }
      if (parent && sec) stack.push(name);
    });
    return accounts.length ? { months: cols.map(function (c) { return c.ym; }), accounts: accounts, net: net, warnings: warnings } : null;
  }
  function pickPnl(sheets, monthsBack) {
    var best = null, score = 0;
    sheets.forEach(function (s) {
      var p = readPnl(s.rows, monthsBack); if (!p) return;
      var has = function (x) { return p.accounts.some(function (a) { return a.section === x; }) ? 500 : 0; };
      var v = (p.net ? 1000 : 0) + has('income') + has('expense') + p.accounts.length;
      if (v > score) { best = p; score = v; }
    });
    return score >= 500 ? best : null;
  }

  /* ---------- reading a detailed income statement (QuickBooks: Profit and Loss Detail) ----------
     One file: sections, accounts, and every transaction with its date, name and amount. */
  function detailColumns(row) {
    var h = Array.from(row || [], function (v) { return text(v).toLowerCase(); });
    function find(re) { return h.findIndex(function (v) { return re.test(v); }); }
    var c = { date: find(/^(transaction )?date$/), amount: find(/^amount$/), name: find(/^(vendor|name|payee|supplier|contact)( name)?$/), debit: find(/^debit$/), credit: find(/^credit$/), memo: find(/memo|description/), account: find(/^(distribution account|account( name)?|category)$/) };
    return c.date >= 0 && c.name >= 0 && (c.amount >= 0 || c.debit >= 0) ? c : null;
  }
  function who(r, c) { return text(r[c.name]) || (c.memo >= 0 && text(r[c.memo])) || 'No name on the entry'; }
  function readStatement(rows, monthsBack) {
    var head = rows.slice(0, 30).findIndex(detailColumns); if (head < 0) return null;
    var c = detailColumns(rows[head]), body = rows.slice(head + 1), withSubs = {};
    var SUBS = /\s+with sub-?accounts$/i;
    body.forEach(function (r) { var m = text(r && r[0]).match(/^total (?:for )?(.+)$/i); if (m && SUBS.test(m[1])) withSubs[m[1].replace(SUBS, '').toLowerCase()] = 1; });
    var sec = null, stack = [], byPath = {}, accounts = [], tx = [], net = null, lastDay = {}, bad = [];
    body.forEach(function (r) {
      r = r || [];
      var ym = dateYM(r[c.date]), t = text(r[0]) || text(r[1]);
      if (ym) {
        if (!sec || !stack.length) return;
        var income = sec === 'income' || sec === 'otherIncome';
        var x = c.amount >= 0 ? num(r[c.amount]) : ((num(r[c.debit]) || 0) - (c.credit >= 0 ? num(r[c.credit]) || 0 : 0)) * (income ? -1 : 1);
        if (x == null) return;
        var path = stack.join(' > '), k = sec + '|' + path;
        if (!byPath[k]) { byPath[k] = { name: stack[stack.length - 1], path: path, section: sec, read: 0 }; accounts.push(byPath[k]); }
        byPath[k].read += cents(x);
        tx.push({ ref: byPath[k], ym: ym, vendor: who(r, c), amt: cents(x) });
        var day = typeof r[c.date] === 'number' ? new Date(Date.UTC(1899, 11, 30) + Math.floor(r[c.date]) * 864e5).getUTCDate() : +(text(r[c.date]).match(/^\d{4}-\d+-(\d+)/) || text(r[c.date]).match(/^\d+[\/-](\d+)/) || [0, 31])[1];
        lastDay[ym] = Math.max(lastDay[ym] || 0, day);
        return;
      }
      if (!t) return;
      var amt = c.amount >= 0 ? num(r[c.amount]) : null, m = t.match(/^total (?:for )?(.+)$/i);
      if (/^net (income|profit|earnings|loss)/i.test(t)) {
        if (amt == null) amt = r.map(num).filter(function (v, i) { return i && v != null; })[0];
        if (amt != null) net = cents(amt);
        return;
      }
      if (/^(gross profit|gross margin|net (operating|ordinary|other)|operating (income|profit))/i.test(t)) return;
      if (m) {
        var subs = SUBS.test(m[1]), nm = m[1].replace(SUBS, '').toLowerCase();
        var at = stack.map(function (s) { return s.toLowerCase(); }).lastIndexOf(nm);
        if (at < 0 || (!subs && withSubs[nm])) return;   /* more sub-accounts still to come */
        stack = stack.slice(0, at);
        return;
      }
      var s = sectionOf(t);
      /* an account can share its section's name, like Sales inside Income */
      if (s && s !== sec) { if (s !== 'skip') { sec = s; stack = []; } return; }
      if (sec) stack.push(t);
    });
    if (!tx.length) return null;
    var months = Object.keys(lastDay).map(Number).sort(function (a, b) { return a - b; }), warnings = [];
    var read = accounts.reduce(function (s, a) { return s + (a.section === 'income' || a.section === 'otherIncome' ? a.read : -a.read); }, 0);
    /* keep every calendar month in between, even one with no entries */
    var all = []; for (var y = months[0]; y <= months[months.length - 1]; y = y % 100 === 12 ? y + 89 : y + 1) all.push(y);
    if (monthsBack) all = all.slice(-monthsBack);
    var end = all[all.length - 1];
    if (lastDay[end] < 25) warnings.push('The last entry is dated ' + MN[end % 100] + ' ' + lastDay[end] + '. If that month is not finished, export through the last closed month instead.');
    var at = {}; all.forEach(function (m, i) { at[m] = i; });
    accounts.forEach(function (a) { a.amt = zeros(all.length); });
    tx.forEach(function (d) { if (at[d.ym] != null) d.ref.amt[at[d.ym]] += d.amt; });
    return { months: all, accounts: accounts.filter(function (a) { return a.amt.some(Boolean); }), net: null, netTotal: net == null ? null : { read: read, book: net }, entries: tx.length, detail: tx, warnings: warnings };
  }
  function pickStatement(sheets, monthsBack) {
    for (var i = 0; i < sheets.length; i++) { var p = readStatement(sheets[i].rows, monthsBack); if (p) return p; }
    return null;
  }

  /* ---------- straight from QuickBooks (the same report, as data) ----------
     reports = Profit and Loss Detail in date order, a few months each. monthly = Profit and Loss by month, used only to check the entries. */
  function qbCells(row, part) { return ((row[part] && row[part].ColData) || []).map(function (c) { return c.value; }); }
  /* the real service names its columns in MetaData, Intuit's written samples use ColType */
  function qbKey(col) {
    var m = (col.MetaData || []).find(function (x) { return x.Name === 'ColKey'; });
    return (m && m.Value) || col.ColType;
  }
  function qbMonthly(report) {
    var cols = ((report.Columns || {}).Column || []), out = {}, found = false;
    (function walk(list) {
      (list || []).forEach(function (r) {
        if (r.group === 'NetIncome' || /^net income$/i.test(text(qbCells(r, 'Summary')[0]))) {
          found = true;
          qbCells(r, 'Summary').forEach(function (v, i) {
            var meta = ((cols[i] || {}).MetaData || []).find(function (m) { return m.Name === 'StartDate'; });
            var total = /^total$/i.test(text((cols[i] || {}).ColTitle)), ym = i && !total && cols[i] ? (meta && dateYM(meta.Value)) || headYM(cols[i].ColTitle) : null;
            if (ym) out[ym] = cents(num(v) || 0);
          });
        }
        walk(r.Rows && r.Rows.Row);
      });
    })(report.Rows && report.Rows.Row);
    return found ? out : null;
  }
  function fromQuickBooks(reports, monthly) {
    var cols = null, top = { kids: [], data: [] };
    /* put the pieces back together, account by account */
    function add(list, into) {
      (list || []).forEach(function (r) {
        if (r.ColData) { into.data.push(r.ColData.map(function (c) { return c.value; })); return; }
        /* an account with accounts inside it keeps its own entries in a group with no name */
        if (!text(qbCells(r, 'Header')[0]) && r.Rows && r.Rows.Row && r.Rows.Row.length) { add(r.Rows.Row, into); return; }
        var head = text(qbCells(r, 'Header')[0]), end = qbCells(r, 'Summary'), name = head || text(end[0]), id = r.Header && r.Header.ColData && r.Header.ColData[0].id;
        if (!name) return;
        var k = (head ? 'h|' : 's|') + (id || name), box = into.kids.find(function (x) { return x.k === k; });
        if (!box) into.kids.push(box = { k: k, name: name, head: !!head, kids: [], data: [], total: 0 });
        box.total += cents(num(end[end.length - 1]) || 0);
        add(r.Rows && r.Rows.Row, box);
      });
    }
    reports.forEach(function (r) {
      var c = ((r.Columns || {}).Column || []).map(qbKey);
      if (!r.Rows || !r.Rows.Row) return;
      if (cols && c.join() !== cols.join()) throw new Error('QuickBooks sent the months in different layouts.');
      cols = c; add(r.Rows.Row, top);
    });
    if (!cols) return null;
    var names = { tx_date: 'Date', name: 'Name', memo: 'Memo/Description', subt_nat_amount: 'Amount' };
    var rows = [[null].concat(cols.map(function (c) { return names[c] || c; }))], at = cols.indexOf('subt_nat_amount') + 1;
    (function write(box) {
      box.data.forEach(function (d) { rows.push([null].concat(d)); });
      box.kids.forEach(function (x) {
        function total(t) { var r = [t]; r[at] = x.total / 100; rows.push(r); }
        if (!x.head) return total(x.name);
        rows.push([x.name]); write(x); total('Total for ' + x.name);
      });
    })(top);
    var st = readStatement(rows), net = monthly && qbMonthly(monthly); if (!st) return null;
    if (!net) { st.netTotal = null; st.warnings.push('QuickBooks did not send the profit by month, so these entries could not be checked.'); return st; }
    /* check every month on its own. A month with profit in the books and no entries here means something was missed. */
    var missed = Object.keys(net).some(function (m) { return net[m] && st.months.indexOf(+m) < 0; });
    if (missed) st.netTotal = { read: st.netTotal ? st.netTotal.read : 0, book: sum(Object.keys(net).map(function (m) { return net[m]; })) };
    else { st.netTotal = null; st.net = st.months.map(function (m) { return net[m] || 0; }); }
    return st;
  }

  /* ---------- reading a separate vendor detail file, for when all they have is a P&L by month ---------- */
  function readDetail(sheets) {
    for (var q = 0; q < sheets.length; q++) {
      var rows = sheets[q].rows, head = rows.slice(0, 30).findIndex(detailColumns);
      if (head < 0) continue;
      var c = detailColumns(rows[head]), out = [], cur = null;
      rows.slice(head + 1).forEach(function (r) {
        r = r || [];
        var ym = dateYM(r[c.date]);
        if (!ym) { var t = text(r[0]) || text(r[1]); if (t && !/^total\b/i.test(t)) cur = t; return; }
        var x = c.amount >= 0 ? num(r[c.amount]) : (num(r[c.debit]) || 0) - (c.credit >= 0 ? num(r[c.credit]) || 0 : 0);
        var acct = c.account >= 0 ? text(r[c.account]) : cur;
        if (x != null && acct) out.push({ account: acct, ym: ym, vendor: who(r, c), amt: cents(x) });
      });
      if (out.length) return out;
    }
    return null;
  }

  /* ---------- deciding where accounts go ---------- */
  var SOFT = /software|\bsaas\b|subscription|\bcloud\b|hosting|\bapi\b|\bapps?\b|technology|computer|\bit (expenses?|services|support)\b|online services/i;
  var CLIENTS = /resold|resale|for clients?|to clients?|client |billable|pass.?through/i;
  var STRAYS = { opexOther: 1, prof: 1, cogsOther: 1 }, NOT_STRAY = /bank|merchant|processing|card fee|recruit|hiring|deprecia|amortiz|interest|payroll|benefit|\btax/i;
  function go(line, sure, why) { return { line: line, sure: sure, why: why }; }
  function classify(a) {
    var n = a.name, p = a.path, cogs = a.section === 'cogs';
    if (a.section === 'otherIncome') return go('revOther', false, 'Income outside normal sales. Check that it belongs here');
    if (a.section === 'income') return { revenue: true, sure: true, why: 'Sales' };
    if (/distributions?$|\bdraws?\b|dividend/i.test(n)) return go('leaveOut', true, 'Money taken out by the owner is not an expense');
    if (/income tax/i.test(n)) return go('leaveOut', true, 'Income tax is not on this P&L');
    if (/\b(officers?|owners?|shareholders?|members?|partners?)\b.*\b(pay|payroll|salary|salaries|wages?|comp|compensation)\b|guaranteed payment/i.test(n)) return go('ownerPay', true, "The owner's own pay is handled on its own");
    if (/sub-?contract|1099|freelanc|independent contractor|contract (labou?r|work|dev|engineer|design|staff|tech)|outside labou?r|\bsubs\b/i.test(n)) return go('subs', true, 'Contractors doing client work are direct labor');
    if (/payroll (service|processing|fee)/i.test(n)) return go('prof', true, 'Fee to run payroll');
    /* Nick, Dec 5 2026: labor is wages, bonuses and commissions only. Payroll taxes and benefits are their own operating expense. */
    if (/payroll.*tax|employer tax|\bfica\b|\bfuta\b|\bsuta\b|unemployment/i.test(p)) return go('payTaxBen', true, 'Payroll taxes are an operating expense, not labor');
    if (/benefit|health ins|medical|dental|401|retirement|pension/i.test(n)) return go('payTaxBen', true, 'Benefits are an operating expense, not labor');
    if (/workers'? ?comp/i.test(n)) return go('payTaxBen', true, "Workers' comp goes with payroll taxes and benefits, not labor");
    if (/recruit|hiring/i.test(n)) return go('opexOther', true, 'Cost of hiring');
    if (/salar|wage|payroll|\blabou?r\b|compensation|bonus|commission/i.test(n)) {
      if (/commission|sales/i.test(n)) return go('mgmt', false, 'Sales pay. Check which team it belongs to');
      if (/direct\b|develop|deliver|field|produc|techni|engineer|install|crew|consult|creative|design|shop|\bjob|project|billable|service/i.test(n)) return go('directLabor', true, 'Pay for people doing client work');
      if (/admin|office|manage|executive|overhead/i.test(n)) return go('mgmt', true, 'Pay for people running the company');
      if (cogs) return go('directLabor', true, 'Pay the books already tie to client work');
      if (/staff/i.test(n)) return go('mgmt', false, 'The name does not say who this pays. Check it against payroll');
      return { everyone: true, sure: false };
    }
    if (/deprecia|amortiz/i.test(n)) return go('opexOther', true, 'Depreciation');
    if (SOFT.test(n)) return CLIENTS.test(n) ? { software: true, allDirect: true, sure: true } : { software: true };
    if (cogs && /advert|\bads?\b|media|marketing|\bppc\b/i.test(n)) return go('cogsOther', true, 'Ads bought for clients are a direct cost');
    if (/merchant|\bbank\b|card fee|processing fee/i.test(n)) return go('opexOther', true, 'Bank and card fees');
    if (/advert|marketing|\bads\b|\bseo\b|promotion|sponsor|(trade|home) shows?|conference|booth|directory|lead gen|branding|website/i.test(n)) {
      if (/sponsor|shows?|conference|booth|event/i.test(n)) return go('events', true, 'Marketing events');
      if (/radio|\btv\b|print|billboard|mailer|direct mail/i.test(n)) return go('adsMedia', true, 'Advertising');
      if (/google|facebook|linkedin|digital|online|\bads\b|\bppc\b|social/i.test(n)) return go('adsDigital', true, 'Online advertising');
      return go('mktOther', true, 'Marketing');
    }
    if (/insurance/i.test(n)) return go('insurance', true, 'Insurance');
    if (/freight|shipping|delivery/i.test(n)) return go(cogs ? 'freight' : 'opexOther', cogs, cogs ? 'Freight on materials' : 'Shipping. Check if it is for client jobs');
    if (/legal|accounting|professional|bookkeep|consulting fee|attorney|lawyer|\bcpas?\b/i.test(n)) return go('prof', true, 'Outside professionals');
    if (/vehicle|\bauto(mobiles?)?\b|\bfuel\b|\bgas\b|truck|mileage/i.test(n)) return go('vehicles', true, 'Vehicles');
    if (!cogs && /\brent\b|\blease\b|facilit|utilit|occupancy|co-?working|janitor|electric/i.test(n)) return go('rent', !/equipment/i.test(n), 'Space the company uses');
    if (cogs) return /material|\bparts\b|equipment|inventory|product|supplies|hardware/i.test(n) ? go('materials', true, 'Materials') : go('cogsOther', false, 'In cost of goods sold, but the name does not say what it is');
    if (/\bjobs? (expenses?|costs?|materials?|supplies)\b/i.test(p)) return go(/job (materials?|supplies)/i.test(p) ? 'materials' : 'cogsOther', false, 'The books have this job cost under expenses. It looks like a direct cost');
    if (/supplies/i.test(n)) return go('opexOther', false, 'Supplies. Check if they are job materials');
    if (/interest|travel|meal|entertain|office|phone|internet|\bdues\b|training|education|postage|licen[sc]e|permit|\btax(es)?\b|donation|charit|repair|bad debt|uniform/i.test(n)) return go('opexOther', true, 'Cost of running the company');
    return go('opexOther', false, 'The sorter does not recognize this one');
  }

  /* ---------- software: what it does, then how many people have it ---------- */
  function seatGuess(monthly, prices, total) {
    var best = null;
    if (!prices || !total || monthly <= 0) return null;
    prices.forEach(function (p) {
      var seats = monthly / p, off = Math.abs(seats - total);
      if (off <= Math.max(1, total * 0.05) && (!best || off < best.off)) best = { price: p, seats: Math.round(seats), off: off };
    });
    return best;
  }
  function placeSoftware(vendor, monthly, acct, ctx) {
    var t = root.SoftwareList.find(vendor), d = ctx.people.direct || 0, o = ctx.people.office || 0, total = d + o;
    function r(place, sure, why) { return { place: place, sure: sure, what: t ? t.what : 'Not on the software list', why: why }; }
    if (!t) return r(acct.section === 'cogs' ? 'direct' : 'office', false, 'The sorter does not know this tool, so it stays where the books had it');
    if (t.group === 'ads') return r('ads', !t.check, 'Moved to marketing');
    if (t.group === 'other') return r('other', !t.check, 'Moved to other operating expenses');
    if (t.group === 'work') return r('direct', !t.check, t.check ? 'Probably client work. Check that it is not for the office' : 'Used for client work');
    if (t.group === 'office') return r('office', true, 'Used to run the company');
    if (t.group === 'trade') {
      if (!ctx.type) return r('office', false, 'Pick the kind of company above to place this');
      if (t.for.indexOf(ctx.type) < 0) return r('office', !t.check, 'Not client work for this kind of company');
      return r('direct', !t.check, 'Client work for this kind of company');
    }
    if (t.ambiguous && t.ambiguous.test(vendor)) return r('office', false, 'The bill only says "' + vendor + '," so it could be email or hosting. Check the bill');
    var g = d && o ? seatGuess(monthly, t.prices, total) : null;
    if (g) return Object.assign(r('people', false, 'The bill looks like about ' + g.seats + ' licenses at $' + (g.price % 1 ? g.price.toFixed(2) : g.price) + ' a month, and there are ' + total + ' people, so everyone seems to have one'), { direct: d, office: o });
    return r('office', false, !total ? 'Add the number of people above to see if this can be split' : t.prices ? 'The bill does not match the number of people, so it all goes to management' : 'The number of licenses is unknown, so it all goes to management');
  }

  /* Give "a" people's share to the first part, the rest to the second. Always adds back to the cent. */
  function share(amt, a, b) {
    var x = amt.map(function (v) { return a + b ? Math.round(v * a / (a + b)) : 0; });
    return [x, amt.map(function (v, i) { return v - x[i]; })];
  }
  function plus(a, b) { return a.map(function (v, i) { return v + b[i]; }); }
  function minus(a, b) { return a.map(function (v, i) { return v - b[i]; }); }

  /* Build every item with its suggestion, then apply the saved choices.
     ctx = { people: {direct, office}, type, choices: { itemId: {ok | place, direct, office | line | split | dollars, dollarsTo, period} } } */
  function sort(pnl, detail, ctx) {
    ctx = Object.assign({ people: {}, type: '', choices: {} }, ctx);
    var n = pnl.months.length, items = [], warnings = pnl.warnings.slice(), period = pnl.months[0] + '-' + pnl.months[n - 1];
    var at = {}; pnl.months.forEach(function (m, i) { at[m] = i; });
    var byName = {};
    function index(k, a) { byName[k] = byName[k] || []; if (byName[k].indexOf(a) < 0) byName[k].push(a); }
    pnl.accounts.forEach(function (a) { index(leaf(a.name), a); index(bare(a.name), a); });
    var det = new Map(), twice = {};
    (detail || []).forEach(function (d) {
      var i = pnl.months[0] === 0 ? 0 : at[d.ym]; if (i == null) return;
      var c = d.ref ? [d.ref] : byName[leaf(d.account)] || byName[bare(d.account)];
      if (!c) return;
      if (c.length > 1) { twice[d.account] = 1; return; }
      var t = root.SoftwareList.find(d.vendor), known = t && t.name && !(t.ambiguous && t.ambiguous.test(d.vendor));
      var name = known ? t.name : d.vendor, k = name.toLowerCase();
      if (!det.has(c[0])) det.set(c[0], {});
      var o = det.get(c[0]);
      o[k] = o[k] || { name: name, amt: zeros(n) };
      o[k].amt[i] += d.amt;
    });
    Object.keys(twice).forEach(function (k) { warnings.push('The vendor detail for "' + k + '" was skipped because two accounts on the P&L share that name.'); });

    var revs = pnl.accounts.filter(function (a) { return a.section === 'income'; }).sort(function (a, b) { return sum(b.amt) - sum(a.amt); });
    pnl.accounts.forEach(function (a) {
      var c = classify(a);
      if (c.everyone) {
        /* one payroll account for the whole company: start it where most people are, then move the others by name */
        var most = (ctx.people.direct || 0) > (ctx.people.office || 0);
        c = go(most ? 'directLabor' : 'mgmt', false, most ? 'This looks like everyone\'s pay. Most people do client work, so it starts in direct labor. Move the management people out' : 'This looks like everyone\'s pay. Move the people who do client work to direct labor');
      }
      var id = 'a|' + a.section + '|' + a.path.toLowerCase();
      var v = det.get(a), home = a.section === 'cogs' || c.allDirect ? 'direct' : 'office';
      function soft(key, vendor, amt, p) { items.push(Object.assign({ id: 's|' + id + '|' + key, kind: 'software', account: a.name, vendor: vendor, section: a.section, amt: amt }, p)); }
      function tool(k, x) {
        var active = x.amt.filter(Boolean).length;
        /* a bill paid once or twice a year covers the whole period */
        if (active) soft(k, x.name, x.amt, placeSoftware(x.name, sum(x.amt) / 100 / (active <= 2 ? n : active), a, ctx));
      }
      if (!c.software) {
        var k = revs.indexOf(a), rest = a.amt, names = v ? Object.keys(v) : [];
        var line = c.revenue ? (k < 4 && sum(a.amt) > 0 ? 'rev' + (k + 1) : 'revOther') : c.line;
        /* software bought through another account, like a design tool in Office Expenses */
        if (STRAYS[line] && !NOT_STRAY.test(a.name)) names = names.filter(function (k) {
          var t = root.SoftwareList.find(v[k].name);
          if (!t || t.group === 'ads' || t.group === 'other') return true;
          tool(k, v[k]); items[items.length - 1].stray = true; rest = minus(rest, v[k].amt);
          return false;
        });
        if (!rest.some(Boolean)) return;
        var base = { kind: 'account', account: a.name, section: a.section, sure: c.sure, why: c.why, split: c.split, line: line };
        if (line && !c.revenue && names.length > 1 && ctx.choices[id] && ctx.choices[id].byVendor) {
          names.forEach(function (k) {
            if (v[k].amt.some(Boolean)) items.push(Object.assign({}, base, { id: 'v|' + id + '|' + k, account: v[k].name, inside: a.name, parent: id, amt: v[k].amt, sure: true, show: true, why: 'Stays with the account until you move it' }));
            rest = minus(rest, v[k].amt);
          });
          if (rest.some(Boolean)) items.push(Object.assign({}, base, { id: 'v|' + id + '|*left', account: 'Not in the vendor detail', inside: a.name, parent: id, amt: rest, sure: true, show: true }));
          return;
        }
        items.push(Object.assign(base, { id: id, amt: rest, vendors: line && !c.revenue ? names.length : 0 }));
        return;
      }
      if (c.allDirect) return soft('*all', a.name, a.amt, { place: 'direct', sure: true, what: 'Bought for clients', why: 'The account name says it is for clients' });
      if (!v) return soft('*all', a.name, a.amt, { place: home, sure: false, what: 'No vendor detail for this account', why: 'Add the vendor detail to place it tool by tool. Until then it stays where the books had it' });
      var left = a.amt;
      Object.keys(v).forEach(function (k) {
        left = minus(left, v[k].amt);
        tool(k, v[k]);
      });
      if (left.some(Boolean)) soft('*left', 'Not in the vendor detail', left, { place: home, sure: left.every(function (l) { return Math.abs(l) < 100; }), what: 'On the P&L but not in the detail file', why: 'It stays where the books had it' });
    });

    items.forEach(function (it) {
      it.suggested = { line: it.line, split: it.split, place: it.place };
      var ch = ctx.choices[it.id]; if (!ch) return;
      if (ch.dollars && ch.period !== period) { it.sure = false; it.why = 'The dollars you moved last time were for a different period. Enter them again'; return; }
      if (ch.place) { it.place = ch.place; it.direct = ch.direct; it.office = ch.office; }
      if (ch.line) { it.line = ch.line; it.split = null; }
      if (ch.split) it.split = ch.split;
      if (ch.dollars) { it.dollars = ch.dollars; it.dollarsTo = ch.dollarsTo; }
      it.answered = true;
      if (!ch.ok) it.why = 'Your choice';
    });

    var wages = { direct: 0, office: 0 };
    items.forEach(function (it) {
      if (it.split) return;
      if (it.kind === 'software') {
        if (it.place === 'people' && !((it.direct || 0) + (it.office || 0))) { it.place = 'office'; it.why = 'No people entered, so it all goes to management'; it.sure = false; it.answered = false; }
        if (it.place === 'people') {
          var s = share(it.amt, it.direct || 0, it.office || 0);
          it.parts = [{ line: 'directSoft', amt: s[0] }, { line: 'software', amt: s[1] }];
        } else it.parts = [{ line: it.place === 'direct' ? 'directSoft' : it.place === 'ads' ? 'adsDigital' : it.place === 'other' ? 'opexOther' : 'software', amt: it.amt }];
      } else if (it.dollars) {
        /* move a set dollar amount, spread over the months the way the account itself runs */
        var tot = sum(it.amt), mv = Math.max(0, Math.min(it.dollars, tot)), run = 0, done = 0;
        var m = it.amt.map(function (x) { run += x; var upto = tot > 0 ? Math.round(mv * run / tot) : 0, y = upto - done; done = upto; return y; });
        it.parts = [{ line: it.dollarsTo, amt: m }, { line: it.line, amt: minus(it.amt, m) }];
      } else it.parts = [{ line: it.line, amt: it.amt }];
      if (it.kind === 'account') it.parts.forEach(function (p) {
        if (p.line === 'directLabor') wages.direct += sum(p.amt);
        if (p.line === 'mgmt' || p.line === 'ownerPay') wages.office += sum(p.amt);
      });
    });
    items.forEach(function (it) {
      if (!it.split) return;
      var byPeople = it.split === 'people' && (ctx.people.direct || 0) + (ctx.people.office || 0) > 0;
      var d = byPeople ? ctx.people.direct || 0 : wages.direct, o = byPeople ? ctx.people.office || 0 : wages.office;
      if (it.split === 'people' && !byPeople && !it.answered) it.why = 'Follows the wages until you add the number of people';
      if (!(d + o)) { o = 1; it.why = 'No wages found to match it to, so it all goes to management'; }
      var s = share(it.amt, d, o);
      it.parts = [{ line: 'directLabor', amt: s[0] }, { line: 'mgmt', amt: s[1] }];
    });

    var by = {}; LINES.forEach(function (l) { by[l.id] = zeros(n); });
    items.forEach(function (it) { it.total = sum(it.amt); it.parts.forEach(function (p) { by[p.line] = plus(by[p.line], p.amt); }); });
    function sec(s) { return LINES.filter(function (l) { return l.sec === s; }).reduce(function (t, l) { return plus(t, by[l.id]); }, zeros(n)); }
    var T = { revenue: sec('rev'), cogs: sec('cogs'), labor: sec('labor'), marketing: sec('mkt'), opex: sec('opex'), off: sec('off') };
    T.gross = minus(T.revenue, T.cogs);
    T.contribution = minus(T.gross, T.labor);
    T.beforeOwner = minus(minus(T.contribution, T.marketing), T.opex);
    T.books = minus(T.beforeOwner, T.off);
    function book(s) { return sum(pnl.accounts.filter(function (a) { return a.section === s; }).map(function (a) { return sum(a.amt); })); }
    var off = pnl.net && minus(T.books, pnl.net), nt = pnl.netTotal;
    /* a detailed statement has one Net Income for the whole file, so check every entry read against it, and the sorted total against what was read */
    var own = book('income') + book('otherIncome') - book('cogs') - book('expense') - book('otherExpense');
    var whole = nt && { status: Math.abs(nt.read - nt.book) < 100 && sum(T.books) === own ? 'ties' : 'off', whole: true, read: nt.read, book: nt.book };
    return {
      months: pnl.months, period: period, items: items, lines: by, totals: T, warnings: warnings,
      bookSales: book('income'), bookGross: book('income') - book('cogs'),
      check: whole || (!off ? { status: 'none' } : { status: off.every(function (v) { return Math.abs(v) < 100; }) ? 'ties' : 'off', off: off }),
      toCheck: items.filter(function (i) { return !i.sure && !i.answered; }).length
    };
  }

  root.PnlSorter = { LINES: LINES, LINE: LINE, sheetRows: sheetRows, pickPnl: pickPnl, pickStatement: pickStatement, fromQuickBooks: fromQuickBooks, readDetail: readDetail, sort: sort, label: label, sum: sum, seatGuess: seatGuess, num: num, headYM: headYM };
})(typeof globalThis !== 'undefined' ? globalThis : this);
