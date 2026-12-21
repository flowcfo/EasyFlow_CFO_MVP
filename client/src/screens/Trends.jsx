import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useWorkbookScreen } from '../hooks/useWorkbookScreen.js';
import { SAMPLE_TRENDS } from '../utils/trendsSample.js';
import { WorkbookNotice, WorkbookLoading, WorkbookSource } from '../components/WorkbookNotice.jsx';

// ---------- formatting ----------
const usd = (n) => `${n < 0 ? '-' : ''}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`;
function short(n) {
  const a = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(2)}M`;
  if (a >= 1e3) return `${sign}$${Math.round(a / 1e3)}K`;
  return usd(n);
}
const pct = (n, d = 1) => `${(n * 100).toFixed(d)}%`;
const signedPct = (n) => `${n >= 0 ? '+' : ''}${(n * 100).toFixed(1)}%`;
const times = (d) => (n) => `${n.toFixed(d)}×`;
const monthLabel = (iso, opts = { month: 'short', year: '2-digit' }) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', opts);
const monthLong = (iso) => monthLabel(iso, { month: 'short', year: 'numeric' });
const has = (x) => typeof x === 'number' && Number.isFinite(x);
const show = (x, f) => (has(x) ? f(x) : '');

// The two lines on every chart. This year is the brand cobalt; a year earlier is a gray, dashed line,
// so the pair never depends on color alone.
const NOW = '#1456D6';
const AGO = '#8A94A6';
// Two measures side by side: revenue in cobalt, gross margin in flame (checked for color-blind separation).
const REVENUE = '#1456D6';
const MARGIN = '#F05001';
// Month by month: this year is cobalt; each earlier year is a lighter gray, dashed, and named in the legend.
const YEAR_COLORS = ['#1456D6', '#5B6577', '#8A94A6', '#A9B1BF', '#C2C8D3'];

// ---------- pieces ----------
function SectionHead({ title, note }) {
  return (
    <div className="mb-4 mt-10 flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
      <h2 className="font-heading text-[22px] font-bold leading-[30px] text-navy">{title}</h2>
      {note && <p className="text-[15px] text-slate">{note}</p>}
    </div>
  );
}

function Legend() {
  return (
    <div className="flex flex-wrap gap-5 text-sm text-slate">
      <span className="flex items-center gap-2">
        <svg width="28" height="8" aria-hidden="true"><line x1="0" y1="4" x2="28" y2="4" stroke={NOW} strokeWidth="2.5" /></svg>
        12 months ending that month
      </span>
      <span className="flex items-center gap-2">
        <svg width="28" height="8" aria-hidden="true"><line x1="0" y1="4" x2="28" y2="4" stroke={AGO} strokeWidth="2" strokeDasharray="5 4" /></svg>
        The same 12 months a year earlier
      </span>
    </div>
  );
}

/** Headline number: where the 12 months stand now, and against a year earlier. */
function Stat({ label, big, sub }) {
  return (
    <article className="rounded-2xl bg-white p-[22px] shadow-card">
      <p className="text-[15px] font-semibold text-slate">{label}</p>
      <p className="mt-1.5 font-heading text-[30px] font-extrabold leading-[38px] tracking-[-0.01em] text-navy">{big}</p>
      <p className="text-[15px] text-slate">{sub}</p>
    </article>
  );
}

/**
 * One measure over the last 12 months: the rolling 12 months (solid) beside the same 12 months a year
 * earlier (dashed). One axis, one measure. `mark` draws a dashed reference line (a floor, a target, the plan).
 */
function TrendChart({ title, what, rows, pick, format, marks = [] }) {
  const [hover, setHover] = useState(null);
  const pts = rows.map((r) => ({ month: r.month, now: pick(r).now, ago: pick(r).ago }));
  const values = pts.flatMap((p) => [p.now, p.ago]).filter(has);
  if (!values.length) {
    return (
      <article className="rounded-2xl bg-white p-[22px] shadow-card">
        <h3 className="font-heading text-lg font-bold text-navy">{title}</h3>
        <p className="mt-2 text-slate">Not enough months in your workbook yet to show this.</p>
      </article>
    );
  }
  let lo = Math.min(...values);
  let hi = Math.max(...values);
  const spanData = hi - lo || Math.abs(hi) * 0.1 || 1;
  // a reference line joins the scale only when it sits near the data, so it never flattens the lines
  const shown = marks.filter((m) => has(m.value) && m.value > 0 && m.value >= lo - spanData * 1.5 && m.value <= hi + spanData * 1.5);
  shown.forEach((m) => { lo = Math.min(lo, m.value); hi = Math.max(hi, m.value); });
  const pad = (hi - lo || spanData) * 0.12;
  lo -= pad; hi += pad;

  const W = 290; const H = 176; const L = 6; const Rr = 62; const T = 12; const B = 26;
  const x = (i) => L + (pts.length === 1 ? 0.5 : i / (pts.length - 1)) * (W - L - Rr);
  const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const path = (key) => {
    let d = ''; let pen = false;
    pts.forEach((p, i) => {
      if (!has(p[key])) { pen = false; return; }
      d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(p[key]).toFixed(1)} `; pen = true;
    });
    return d;
  };
  const lastNow = [...pts].reverse().find((p) => has(p.now));
  const lastIdx = lastNow ? pts.indexOf(lastNow) : -1;
  const h = hover != null ? pts[hover] : null;

  function onMove(e) {
    const box = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * W;
    const i = Math.round(((px - L) / (W - L - Rr)) * (pts.length - 1));
    setHover(Math.max(0, Math.min(pts.length - 1, i)));
  }

  return (
    <article className="rounded-2xl bg-white p-[22px] shadow-card">
      <h3 className="font-heading text-lg font-bold leading-6 text-navy">{title}</h3>
      <p className="text-[15px] text-slate">{what}</p>
      <div className="relative mt-3">
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full touch-none" role="img"
             aria-label={`${title}, 12 months ending ${monthLong(pts[0].month)} to ${monthLong(pts[pts.length - 1].month)}${lastNow ? `: now ${format(lastNow.now)}${has(lastNow.ago) ? `, a year earlier ${format(lastNow.ago)}` : ''}` : ''}`}
             onMouseMove={onMove} onMouseLeave={() => setHover(null)}
             onTouchStart={(e) => onMove(e.touches[0] ? { currentTarget: e.currentTarget, clientX: e.touches[0].clientX } : e)}>
          <line x1={L} x2={W - Rr} y1={H - B} y2={H - B} stroke="#E7E2DB" />
          {shown.map((m) => (
            <g key={m.label}>
              <line x1={L} x2={W - Rr} y1={y(m.value)} y2={y(m.value)} stroke="#C9C2B8" strokeDasharray="2 4" />
              <text x={W - Rr + 6} y={y(m.value) + 4} fontSize="11.5" fill="#5B6577">{m.label}</text>
            </g>
          ))}
          <path d={path('ago')} fill="none" stroke={AGO} strokeWidth="2" strokeDasharray="5 4" strokeLinecap="round" strokeLinejoin="round" />
          <path d={path('now')} fill="none" stroke={NOW} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" />
          {lastNow && (
            <>
              <circle cx={x(lastIdx)} cy={y(lastNow.now)} r="4.5" fill={NOW} stroke="#fff" strokeWidth="2" />
              <text x={x(lastIdx) + 8} y={y(lastNow.now) + 4} fontSize="13" fontWeight="700" fill="#0E1B2E">{format(lastNow.now)}</text>
            </>
          )}
          {h && (
            <g>
              <line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} stroke="#0E1B2E" strokeOpacity="0.25" />
              {has(h.ago) && <circle cx={x(hover)} cy={y(h.ago)} r="4" fill={AGO} stroke="#fff" strokeWidth="2" />}
              {has(h.now) && <circle cx={x(hover)} cy={y(h.now)} r="4.5" fill={NOW} stroke="#fff" strokeWidth="2" />}
            </g>
          )}
          <text x={L} y={H - 7} fontSize="12" fill="#5B6577">{monthLabel(pts[0].month)}</text>
          <text x={W - Rr} y={H - 7} fontSize="12" fill="#5B6577" textAnchor="end">{monthLabel(pts[pts.length - 1].month)}</text>
        </svg>
        {h && (
          <div className="pointer-events-none absolute top-0 z-10 rounded-[10px] bg-navy px-3 py-2 text-[13px] leading-5 text-white shadow-card"
               style={hover > pts.length / 2 ? { left: 0 } : { right: 0 }}>
            <p className="font-bold">12 months ending {monthLong(h.month)}</p>
            <p>This year: <b>{show(h.now, format) || 'not enough months'}</b></p>
            <p>A year earlier: <b>{show(h.ago, format) || 'not enough months'}</b></p>
          </div>
        )}
      </div>
    </article>
  );
}

/**
 * Two or more measures on one chart, month by month, sharing one number scale (so they must be in the same
 * unit). Each line is named in the legend and labeled with its latest value at the right end.
 */
function CompareChart({ title, what, rows, series, format, axisFormat = format, tip = (iso) => `12 months ending ${monthLong(iso)}`, xLabel = monthLabel }) {
  const [hover, setHover] = useState(null);
  const pts = rows.map((r) => ({ month: r.month, values: series.map((sr) => sr.pick(r)) }));
  const all = pts.flatMap((p) => p.values).filter(has);
  if (!all.length) {
    return (
      <article className="rounded-2xl bg-white p-[22px] shadow-card">
        <h3 className="font-heading text-lg font-bold text-navy">{title}</h3>
        <p className="mt-2 text-slate">Not enough months in your workbook yet to show this.</p>
      </article>
    );
  }
  let lo = Math.min(...all);
  let hi = Math.max(...all);
  if (lo > 0 && hi > 0 && lo / hi < 0.35) lo = 0;          // far apart already: start the scale at zero
  if (lo < 0 && hi < 0) hi = 0;
  const pad = (hi - lo || Math.abs(hi) * 0.1 || 1) * 0.1;
  hi += pad; if (lo !== 0) lo -= pad;
  const ticks = [lo, (lo + hi) / 2, hi];

  const W = 420; const H = 210; const L = 52; const Rr = 58; const T = 12; const B = 26;
  const x = (i) => L + (pts.length === 1 ? 0.5 : i / (pts.length - 1)) * (W - L - Rr);
  const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const path = (k) => {
    let d = ''; let pen = false;
    pts.forEach((p, i) => {
      if (!has(p.values[k])) { pen = false; return; }
      d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(p.values[k]).toFixed(1)} `; pen = true;
    });
    return d;
  };
  const ends = series.map((_, k) => {
    for (let i = pts.length - 1; i >= 0; i -= 1) if (has(pts[i].values[k])) return { i, v: pts[i].values[k] };
    return null;
  });
  // keep the end labels from sitting on top of each other
  const labelY = ends.map((e) => (e ? y(e.v) + 4 : 0));
  for (let k = 1; k < labelY.length; k += 1) {
    if (ends[k] && ends[k - 1] && Math.abs(labelY[k] - labelY[k - 1]) < 14) labelY[k] = labelY[k - 1] + (labelY[k] >= labelY[k - 1] ? 14 : -14);
  }
  const h = hover != null ? pts[hover] : null;
  function onMove(e) {
    const box = e.currentTarget.getBoundingClientRect();
    const px = ((e.clientX - box.left) / box.width) * W;
    setHover(Math.max(0, Math.min(pts.length - 1, Math.round(((px - L) / (W - L - Rr)) * (pts.length - 1)))));
  }

  return (
    <article className="rounded-2xl bg-white p-[22px] shadow-card">
      <h3 className="font-heading text-lg font-bold leading-6 text-navy">{title}</h3>
      <p className="text-[15px] text-slate">{what}</p>
      <div className="mt-2 flex flex-wrap gap-5 text-sm text-slate">
        {series.map((sr) => (
          <span key={sr.label} className="flex items-center gap-2">
            <svg width="24" height="8" aria-hidden="true"><line x1="0" y1="4" x2="24" y2="4" stroke={sr.color} strokeWidth={sr.width || 3} strokeDasharray={sr.dash} strokeLinecap="round" /></svg>
            {sr.label}
          </span>
        ))}
      </div>
      <div className="relative mt-2">
        <svg viewBox={`0 0 ${W} ${H}`} className="w-full touch-none" role="img"
             aria-label={`${title}, 12 months ending ${monthLong(pts[0].month)} to ${monthLong(pts[pts.length - 1].month)}: ${series.map((sr, k) => `${sr.label} ${ends[k] ? format(ends[k].v) : 'not available'}`).join(', ')}`}
             onMouseMove={onMove} onMouseLeave={() => setHover(null)}
             onTouchStart={(e) => onMove(e.touches[0] ? { currentTarget: e.currentTarget, clientX: e.touches[0].clientX } : e)}>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={L} x2={W - Rr} y1={y(t)} y2={y(t)} stroke="#E7E2DB" strokeDasharray={t === lo ? undefined : '2 4'} />
              <text x={L - 6} y={y(t) + 4} fontSize="11" fill="#5B6577" textAnchor="end">{axisFormat(t)}</text>
            </g>
          ))}
          {lo < 0 && hi > 0 && <line x1={L} x2={W - Rr} y1={y(0)} y2={y(0)} stroke="#5B6577" strokeOpacity="0.5" />}
          {series.map((sr, k) => (
            <path key={sr.label} d={path(k)} fill="none" stroke={sr.color} strokeWidth={sr.width || 2.5} strokeDasharray={sr.dash} strokeLinecap="round" strokeLinejoin="round" />
          ))}
          {series.map((sr, k) => ends[k] && sr.endLabel !== false && (
            <g key={sr.label}>
              <circle cx={x(ends[k].i)} cy={y(ends[k].v)} r="4.5" fill={sr.color} stroke="#fff" strokeWidth="2" />
              <text x={x(ends[k].i) + 8} y={labelY[k]} fontSize="12" fontWeight="700" fill="#0E1B2E">{format(ends[k].v)}</text>
            </g>
          ))}
          {h && (
            <g>
              <line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} stroke="#0E1B2E" strokeOpacity="0.25" />
              {series.map((sr, k) => has(h.values[k]) && (
                <circle key={sr.label} cx={x(hover)} cy={y(h.values[k])} r="4.5" fill={sr.color} stroke="#fff" strokeWidth="2" />
              ))}
            </g>
          )}
          <text x={L} y={H - 6} fontSize="11" fill="#5B6577">{xLabel(pts[0].month)}</text>
          <text x={W - Rr} y={H - 6} fontSize="11" fill="#5B6577" textAnchor="end">{xLabel(pts[pts.length - 1].month)}</text>
        </svg>
        {h && (
          <div className="pointer-events-none absolute top-0 z-10 rounded-[10px] bg-navy px-3 py-2 text-[13px] leading-5 text-white shadow-card"
               style={hover > pts.length / 2 ? { left: 0 } : { right: 0 }}>
            <p className="font-bold">{tip(h.month)}</p>
            {series.map((sr, k) => <p key={sr.label}>{sr.label}: <b>{show(h.values[k], format) || 'not enough months'}</b></p>)}
          </div>
        )}
      </div>
    </article>
  );
}

function Th({ children, left }) {
  return <th scope="col" className={`whitespace-nowrap px-3 py-2 text-[13px] font-bold text-slate ${left ? 'text-left' : 'text-right'}`}>{children}</th>;
}
function Td({ children, strong }) {
  return <td className={`whitespace-nowrap px-3 py-2 text-right text-[15px] ${strong ? 'font-bold text-navy' : 'text-navy'}`}>{children}</td>;
}

// ---------- screen ----------
export default function Trends() {
  const { clientId } = useParams();
  const { plan: data, loading, notice, readAt } = useWorkbookScreen('trends', clientId, SAMPLE_TRENDS);
  const [yearsBack, setYearsBack] = useState(1);
  if (loading) return <WorkbookLoading />;

  const rows = data.months.slice(-12);
  // Month by month: the last 12 months, each beside the same month one, two ... years earlier.
  const monthly = data.monthly || [];
  const byIso = new Map(monthly.map((m) => [m.month, m]));
  const yearsAgo = (iso, k) => `${Number(iso.slice(0, 4)) - k}${iso.slice(4)}`;
  const lastTwelve = monthly.slice(-12);
  const maxBack = Math.min(9, lastTwelve.length ? Math.floor((monthly.length - 1) / 12) : 0);
  const back = Math.min(yearsBack, maxBack);
  const byMonth = lastTwelve.map((m) => ({
    month: m.month,
    revenue: Array.from({ length: back + 1 }, (_, k) => byIso.get(yearsAgo(m.month, k))?.revenue ?? null),
    grossMargin: Array.from({ length: back + 1 }, (_, k) => byIso.get(yearsAgo(m.month, k))?.grossMargin ?? null),
  }));
  const span = (k) => (lastTwelve.length
    ? `${monthLabel(yearsAgo(lastTwelve[0].month, k))} to ${monthLabel(yearsAgo(lastTwelve[lastTwelve.length - 1].month, k))}`
    : '');
  const yearLines = Array.from({ length: back + 1 }, (_, k) => ({
    k,
    label: span(k),
    color: YEAR_COLORS[Math.min(k, YEAR_COLORS.length - 1)],
    width: k === 0 ? 3 : 2,
    dash: k === 0 ? undefined : k === 1 ? '6 4' : '2 4',
    endLabel: k === 0,
  }));
  const last = [...data.months].reverse().find((m) => has(m.revenue.now)) || data.months[data.months.length - 1];
  const { marks } = data;
  const dir = (c) => (!has(c) ? '' : Math.abs(c) < 0.0005 ? 'flat' : c > 0 ? `up ${pct(c)}` : `down ${pct(-c)}`);
  const vs = (m, f) => (has(m.ago) ? `A year earlier ${f(m.ago)}` : 'No full year earlier yet');

  return (
    <div>
      <WorkbookNotice notice={notice} />

      <p className="eyebrow text-ember">Trends · 12 months ending {monthLong(last.month)}</p>
      <h1 className="mt-1 max-w-4xl font-heading text-[28px] font-extrabold leading-[36px] tracking-[-0.01em] text-navy sm:text-[34px] sm:leading-[42px]">
        {has(last.revenue.change)
          ? <>Revenue is {dir(last.revenue.change)} from a year ago. Gross margin is {dir(last.grossMargin.change)}.</>
          : <>Revenue for the last 12 months is {show(last.revenue.now, usd)}.</>}
      </h1>
      <p className="mt-2 max-w-3xl text-lg text-slate">
        Every number here is a full 12 months, so one busy or slow month does not fool you. Each is shown beside the same 12 months a year earlier.
      </p>

      <section className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Stat label="Revenue" big={show(last.revenue.now, short)} sub={vs(last.revenue, short)} />
        <Stat label="Gross margin" big={show(last.grossMargin.now, short)} sub={`${show(last.grossMarginPct.now, pct)} of revenue. ${vs(last.grossMargin, short)}`} />
        <Stat label="Profit after your market wage" big={show(last.profit.now, short)} sub={vs(last.profit, short)} />
        <Stat label="Profit to revenue" big={show(last.profitToRevenue.now, pct)} sub={vs(last.profitToRevenue, pct)} />
      </section>

      <div className="mb-4 mt-10 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h2 className="font-heading text-[22px] font-bold leading-[30px] text-navy">Month by month</h2>
          <p className="text-[15px] text-slate">What each month brought in, beside the same month in earlier years</p>
        </div>
        {maxBack > 0 && (
          <label className="flex items-center gap-2 text-[15px] font-semibold text-navy">
            Compare with
            <select value={back} onChange={(e) => setYearsBack(Number(e.target.value))}
              className="rounded-[10px] border border-line bg-white px-3 py-2 text-[15px] font-semibold text-navy outline-none focus:border-cobalt focus:ring-2 focus:ring-cobalt/15">
              {Array.from({ length: maxBack }, (_, k) => k + 1).map((n) => (
                <option key={n} value={n}>{n === 1 ? 'the year before' : `the ${n} years before`}</option>
              ))}
            </select>
          </label>
        )}
      </div>
      {byMonth.length === 0 ? (
        <p className="rounded-2xl bg-white p-[22px] text-slate shadow-card">Not enough months in your workbook yet to show this.</p>
      ) : (
        <>
          <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <CompareChart title="Revenue by month" what="Sales in each month" rows={byMonth} format={short}
              axisFormat={(n) => (Math.abs(n) >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : short(n))}
              tip={(iso) => monthLabel(iso, { month: 'long' })} xLabel={(iso) => monthLabel(iso, { month: 'short' })}
              series={yearLines.map((y) => ({ ...y, pick: (r) => r.revenue[y.k] }))} />
            <CompareChart title="Gross margin by month" what="Sales minus direct costs, not including labor, in each month" rows={byMonth} format={short}
              axisFormat={(n) => (Math.abs(n) >= 1e6 ? `$${(n / 1e6).toFixed(1)}M` : short(n))}
              tip={(iso) => monthLabel(iso, { month: 'long' })} xLabel={(iso) => monthLabel(iso, { month: 'short' })}
              series={yearLines.map((y) => ({ ...y, pick: (r) => r.grossMargin[y.k] }))} />
          </section>
          <section className="mt-4 overflow-x-auto rounded-2xl bg-white shadow-card">
            <table className="w-full border-collapse" style={{ minWidth: `${260 + yearLines.length * 250}px` }}>
              <thead>
                <tr>
                  <th />
                  <th colSpan={yearLines.length} scope="colgroup" className="border-b border-line px-3 pt-3 pb-1 text-right text-[13px] font-bold uppercase tracking-wide text-ember">Revenue</th>
                  <th colSpan={yearLines.length} scope="colgroup" className="border-b border-l border-line px-3 pt-3 pb-1 text-right text-[13px] font-bold uppercase tracking-wide text-ember">Gross margin</th>
                </tr>
                <tr className="border-b border-line">
                  <Th left>Month</Th>
                  {yearLines.map((y) => <Th key={`r${y.k}`}>{y.label}</Th>)}
                  {yearLines.map((y) => <Th key={`g${y.k}`}>{y.label}</Th>)}
                </tr>
              </thead>
              <tbody>
                {byMonth.map((r, i) => (
                  <tr key={r.month} className={i ? 'border-t border-line' : ''}>
                    <th scope="row" className="whitespace-nowrap px-3 py-2 text-left text-[15px] font-bold text-navy">{monthLabel(r.month, { month: 'long' })}</th>
                    {yearLines.map((y) => <Td key={`r${y.k}`} strong={y.k === 0}>{show(r.revenue[y.k], usd)}</Td>)}
                    {yearLines.map((y) => <Td key={`g${y.k}`} strong={y.k === 0}>{show(r.grossMargin[y.k], usd)}</Td>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </>
      )}

      <SectionHead title="12-month totals" note="The 12 months ending each month, against the same 12 months a year earlier" />
      <div className="mb-4"><Legend /></div>
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <TrendChart title="Revenue" what="Total sales for the 12 months ending each month" rows={rows} pick={(r) => r.revenue} format={short} />
        <TrendChart title="Gross margin" what="Sales minus direct costs, not including labor" rows={rows} pick={(r) => r.grossMargin} format={short} />
      </section>

      <SectionHead title="Profit" note="After paying you a market wage" />
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <TrendChart title="Profit" what="Pretax profit for the 12 months" rows={rows} pick={(r) => r.profit} format={short} />
        <TrendChart title="Profit to revenue" what="Profit as a share of sales" rows={rows} pick={(r) => r.profitToRevenue} format={(n) => pct(n)}
          marks={[{ label: `${pct(marks.profitFloor, 0)} floor`, value: marks.profitFloor }, { label: `${pct(marks.profitTarget, 0)} target`, value: marks.profitTarget }]} />
        <TrendChart title="Profit to gross margin" what="Profit as a share of gross margin" rows={rows} pick={(r) => r.profitToGrossMargin} format={(n) => pct(n)} />
      </section>

      <SectionHead title="Productivity ratios" note="What each $1 of pay and marketing brings back" />
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <TrendChart title="Labor" what="Gross margin for every $1 of direct labor" rows={rows} pick={(r) => r.laborRatio} format={times(2)}
          marks={[{ label: 'plan', value: marks.laborPlan }]} />
        <TrendChart title="Marketing" what="Gross margin for every $1 of marketing" rows={rows} pick={(r) => r.marketingRatio} format={times(1)} />
        <TrendChart title="Management" what="Contribution margin for every $1 of management pay" rows={rows} pick={(r) => r.managementRatio} format={times(2)}
          marks={[{ label: `${marks.managementMin}× or more`, value: marks.managementMin }]} />
      </section>

      <SectionHead title="Month by month" note="Each row is the 12 months ending in that month" />
      <section className="overflow-x-auto rounded-2xl bg-white shadow-card">
        <table className="w-full min-w-[980px] border-collapse">
          <thead>
            <tr className="border-b border-line">
              <Th left>12 months ending</Th><Th>Revenue</Th><Th>vs. year earlier</Th><Th>Gross margin</Th><Th>vs. year earlier</Th><Th>Gross margin %</Th>
              <Th>Profit</Th><Th>Profit to revenue</Th><Th>Profit to gross margin</Th><Th>Labor</Th><Th>Marketing</Th><Th>Management</Th>
            </tr>
          </thead>
          <tbody>
            {[...rows].reverse().map((r, i) => (
              <tr key={r.month} className={i ? 'border-t border-line' : 'bg-cream'}>
                <th scope="row" className="whitespace-nowrap px-3 py-2 text-left text-[15px] font-bold text-navy">{monthLong(r.month)}</th>
                <Td strong>{show(r.revenue.now, usd)}</Td><Td>{show(r.revenue.change, signedPct)}</Td>
                <Td strong>{show(r.grossMargin.now, usd)}</Td><Td>{show(r.grossMargin.change, signedPct)}</Td>
                <Td>{show(r.grossMarginPct.now, pct)}</Td>
                <Td strong>{show(r.profit.now, usd)}</Td><Td>{show(r.profitToRevenue.now, pct)}</Td><Td>{show(r.profitToGrossMargin.now, pct)}</Td>
                <Td>{show(r.laborRatio.now, times(2))}</Td><Td>{show(r.marketingRatio.now, times(1))}</Td><Td>{show(r.managementRatio.now, times(2))}</Td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      {data.years.length > 0 && (
        <>
          <SectionHead title="Year by year" note="Your fiscal years, then this year's plan" />
          <section className="overflow-x-auto rounded-2xl bg-white shadow-card">
            <table className="w-full min-w-[640px] border-collapse">
              <thead>
                <tr className="border-b border-line">
                  <Th left>Year</Th><Th>Revenue</Th><Th>Gross margin</Th><Th>Gross margin %</Th><Th>Profit</Th><Th>Profit to revenue</Th><Th>Labor</Th><Th>Management</Th>
                </tr>
              </thead>
              <tbody>
                {data.years.map((yr, i) => (
                  <tr key={yr.label} className={`${i ? 'border-t border-line' : ''} ${yr.isPlan ? 'bg-cream' : ''}`}>
                    <th scope="row" className="whitespace-nowrap px-3 py-2 text-left text-[15px] font-bold text-navy">{yr.label}</th>
                    <Td strong>{usd(yr.revenue)}</Td><Td>{usd(yr.grossMargin)}</Td><Td>{pct(yr.grossMarginPct)}</Td>
                    <Td strong>{usd(yr.profit)}</Td><Td>{pct(yr.profitToRevenue)}</Td><Td>{times(2)(yr.laborRatio)}</Td><Td>{times(2)(yr.managementRatio)}</Td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </>
      )}

      <WorkbookSource isSample={data.isSample} readAt={readAt} />
    </div>
  );
}
