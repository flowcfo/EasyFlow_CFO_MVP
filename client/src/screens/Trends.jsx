import { useEffect, useRef, useState } from 'react';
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
const times = (d) => (n) => `${n.toFixed(d)}×`;
const monthLabel = (iso, opts = { month: 'short', year: '2-digit' }) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', opts);
const monthLong = (iso) => monthLabel(iso, { month: 'short', year: 'numeric' });
const monthName = (iso) => monthLabel(iso, { month: 'long' });
const monthShort = (iso) => monthLabel(iso, { month: 'short' });
const has = (x) => typeof x === 'number' && Number.isFinite(x);
const show = (x, f) => (has(x) ? f(x) : '');

// how many decimals a scale step needs, so the numbers down the side read as round numbers
const decimals = (x) => [0, 1, 2].find((d) => Math.abs(x * 10 ** d - Math.round(x * 10 ** d)) < 1e-9) ?? 2;
const axisMoney = (t, step) => {
  const a = Math.abs(t);
  const sign = t < 0 ? '-' : '';
  if (a >= 1e6) return `${sign}$${(a / 1e6).toFixed(decimals(step / 1e6))}M`;
  if (a >= 1e3) return `${sign}$${(a / 1e3).toFixed(decimals(step / 1e3))}K`;
  return usd(t);
};
const axisPct = (t, step) => `${(t * 100).toFixed(decimals(step * 100))}%`;
const axisTimes = (t, step) => `${t.toFixed(decimals(step))}×`;

// One line per year. The last 12 months are the brand cobalt, solid. Each earlier year is a gray that gets
// lighter and more broken the further back it is, so the lines never depend on color alone.
const LINE_STYLES = [
  { color: '#1456D6', width: 3 },
  { color: '#5B6577', width: 2, dash: '6 4' },
  { color: '#8A94A6', width: 2, dash: '2 4' },
  { color: '#A9B1BF', width: 2, dash: '2 4' },
  { color: '#C2C8D3', width: 2, dash: '2 4' },
];
const lineStyle = (k) => LINE_STYLES[Math.min(k, LINE_STYLES.length - 1)];
const lineName = (k) => (k === 0 ? 'Last 12 months' : k === 1 ? 'The year before' : `${k} years before`);

// ---------- pieces ----------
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

function LineKey({ k }) {
  const st = lineStyle(k);
  return (
    <span className="flex items-center gap-2">
      <svg width="26" height="8" aria-hidden="true"><line x1="1" y1="4" x2="25" y2="4" stroke={st.color} strokeWidth={st.width} strokeDasharray={st.dash} strokeLinecap="round" /></svg>
      {lineName(k)}
    </span>
  );
}

/** The chart is drawn at the real width of its card, so the text stays the same size on a phone and a wide screen. */
function useWidth(start = 420) {
  const ref = useRef(null);
  const [width, setWidth] = useState(start);
  useEffect(() => {
    const el = ref.current;
    if (!el) return undefined;
    setWidth(Math.max(240, Math.round(el.getBoundingClientRect().width)));
    if (typeof ResizeObserver === 'undefined') return undefined;
    const watch = new ResizeObserver(([entry]) => setWidth(Math.max(240, Math.round(entry.contentRect.width))));
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return [ref, width];
}

/** Round numbers down the side of a chart that cover lo..hi. */
function roundScale(lo, hi) {
  const raw = (hi - lo || 1) / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const norm = raw / mag;
  const step = (norm <= 1 ? 1 : norm <= 2 ? 2 : norm <= 2.5 ? 2.5 : norm <= 5 ? 5 : 10) * mag;
  const first = Math.floor(lo / step + 1e-9);
  const last = Math.ceil(hi / step - 1e-9);
  const ticks = [];
  for (let n = first; n <= last; n += 1) ticks.push(Number((n * step).toPrecision(12)));
  return { ticks, step };
}

/**
 * One measure, month by month, on a 12-month timeline: the last 12 months as the solid line and the same
 * months in each earlier year behind it. One measure and one number scale per chart.
 * `rows` are the 12 months; `rows[i][field][k]` is that month k years earlier. `marks` are reference lines.
 */
function MonthChart({ title, what, rows, field, back, format, axisFormat, marks = [] }) {
  const [hover, setHover] = useState(null);
  const [ref, W] = useWidth();
  const lines = Array.from({ length: back + 1 }, (_, k) => k);
  const at = (i, k) => rows[i][field][k];
  const all = rows.flatMap((_, i) => lines.map((k) => at(i, k))).filter(has);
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
  const spread = hi - lo || Math.abs(hi) * 0.2 || 1;
  // a reference line joins the scale only when it sits near the data, so it never flattens the lines
  const shown = marks.filter((m) => has(m.value) && m.value > 0 && m.value >= lo - spread * 1.5 && m.value <= hi + spread * 1.5);
  shown.forEach((m) => { lo = Math.min(lo, m.value); hi = Math.max(hi, m.value); });
  const floor = lo >= 0 ? 0 : -Infinity;                     // a measure that is never negative does not dip below zero
  const { ticks, step } = roundScale(Math.max(floor, lo - spread * 0.06), hi + spread * 0.06);
  lo = ticks[0]; hi = ticks[ticks.length - 1];

  const H = 230; const L = 50; const Rr = 58; const T = 12; const B = 28;
  const plot = W - L - Rr;
  const x = (i) => L + (rows.length === 1 ? 0.5 : i / (rows.length - 1)) * plot;
  const y = (v) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const path = (k) => {
    let d = ''; let pen = false;
    rows.forEach((_, i) => {
      if (!has(at(i, k))) { pen = false; return; }
      d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(at(i, k)).toFixed(1)} `; pen = true;
    });
    return d;
  };
  let end = null;
  for (let i = rows.length - 1; i >= 0 && !end; i -= 1) if (has(at(i, 0))) end = { i, v: at(i, 0) };
  // every month is named along the bottom when there is room; on a narrow card, every other one, ending on the last
  const everyOther = plot / Math.max(1, rows.length - 1) < 27;
  const named = (i) => !everyOther || (rows.length - 1 - i) % 2 === 0;

  function onMove(e) {
    const box = e.currentTarget.getBoundingClientRect();
    const i = Math.round(((e.clientX - box.left - L) / plot) * (rows.length - 1));
    setHover(Math.max(0, Math.min(rows.length - 1, i)));
  }

  return (
    <article className="rounded-2xl bg-white p-[22px] shadow-card">
      <h3 className="font-heading text-lg font-bold leading-6 text-navy">{title}</h3>
      <p className="text-[15px] text-slate">{what}</p>
      <div ref={ref} className="relative mt-3">
        <svg width={W} height={H} className="block touch-none" role="img"
             aria-label={`${title}, month by month, ${monthName(rows[0].month)} to ${monthName(rows[rows.length - 1].month)}${end ? `. ${monthName(rows[end.i].month)}: ${format(end.v)}${has(at(end.i, 1)) ? `, the year before ${format(at(end.i, 1))}` : ''}` : ''}`}
             onMouseMove={onMove} onMouseLeave={() => setHover(null)}
             onTouchStart={(e) => onMove(e.touches[0] ? { currentTarget: e.currentTarget, clientX: e.touches[0].clientX } : e)}>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={L} x2={W - Rr} y1={y(t)} y2={y(t)} stroke="#E7E2DB" strokeDasharray={t === lo ? undefined : '2 4'} />
              <text x={L - 7} y={y(t) + 4} fontSize="11.5" fill="#5B6577" textAnchor="end">{axisFormat(t, step)}</text>
            </g>
          ))}
          {lo < 0 && hi > 0 && <line x1={L} x2={W - Rr} y1={y(0)} y2={y(0)} stroke="#5B6577" strokeOpacity="0.55" />}
          {shown.map((m) => (
            <g key={m.label}>
              <line x1={L} x2={W - Rr} y1={y(m.value)} y2={y(m.value)} stroke="#F05001" strokeOpacity="0.55" strokeDasharray="5 4" />
              <text x={L + 5} y={y(m.value) - 5} fontSize="11.5" fontWeight="600" fill="#5B6577">{m.label}</text>
            </g>
          ))}
          {[...lines].reverse().map((k) => (
            <path key={k} d={path(k)} fill="none" stroke={lineStyle(k).color} strokeWidth={lineStyle(k).width}
                  strokeDasharray={lineStyle(k).dash} strokeLinecap="round" strokeLinejoin="round" />
          ))}
          {end && (
            <g>
              <circle cx={x(end.i)} cy={y(end.v)} r="4.5" fill={lineStyle(0).color} stroke="#fff" strokeWidth="2" />
              <text x={x(end.i) + 9} y={y(end.v) + 4} fontSize="12.5" fontWeight="700" fill="#0E1B2E">{format(end.v)}</text>
            </g>
          )}
          {hover != null && (
            <g>
              <line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} stroke="#0E1B2E" strokeOpacity="0.25" />
              {[...lines].reverse().map((k) => has(at(hover, k)) && (
                <circle key={k} cx={x(hover)} cy={y(at(hover, k))} r={k === 0 ? 4.5 : 4} fill={lineStyle(k).color} stroke="#fff" strokeWidth="2" />
              ))}
            </g>
          )}
          {rows.map((r, i) => named(i) && (
            <text key={r.month} x={x(i)} y={H - 8} fontSize="11.5" fill="#5B6577" textAnchor="middle">{monthShort(r.month)}</text>
          ))}
        </svg>
        {hover != null && (
          <div className="pointer-events-none absolute top-0 z-10 rounded-[10px] bg-navy px-3 py-2 text-[13px] leading-5 text-white shadow-card"
               style={hover > rows.length / 2 ? { left: 0 } : { right: 0 }}>
            <p className="font-bold">{monthName(rows[hover].month)}</p>
            {lines.map((k) => <p key={k}>{lineName(k)}: <b>{show(at(hover, k), format) || 'no number'}</b></p>)}
          </div>
        )}
      </div>
    </article>
  );
}

// ---------- screen ----------
const FIELDS = ['revenue', 'grossMargin', 'profit', 'profitToRevenue', 'profitToGrossMargin', 'laborRatio', 'marketingRatio', 'managementRatio'];

export default function Trends() {
  const { clientId } = useParams();
  const { plan: data, loading, notice, readAt } = useWorkbookScreen('trends', clientId, SAMPLE_TRENDS);
  const [yearsBack, setYearsBack] = useState(1);
  if (loading) return <WorkbookLoading />;

  // The last 12 months, each beside the same month one, two ... years earlier.
  const monthly = data.monthly || [];
  const byIso = new Map(monthly.map((m) => [m.month, m]));
  const yearsAgo = (iso, k) => `${Number(iso.slice(0, 4)) - k}${iso.slice(4)}`;
  const lastTwelve = monthly.slice(-12);
  const maxBack = Math.min(9, lastTwelve.length ? Math.floor((monthly.length - 1) / 12) : 0);
  const back = Math.min(yearsBack, maxBack);
  const rows = lastTwelve.map((m) => {
    const row = { month: m.month };
    FIELDS.forEach((f) => { row[f] = Array.from({ length: back + 1 }, (_, k) => byIso.get(yearsAgo(m.month, k))?.[f] ?? null); });
    return row;
  });

  const last = [...data.months].reverse().find((m) => has(m.revenue.now)) || data.months[data.months.length - 1];
  const { marks } = data;
  const dir = (c) => (!has(c) ? '' : Math.abs(c) < 0.0005 ? 'flat' : c > 0 ? `up ${pct(c)}` : `down ${pct(-c)}`);
  const vs = (m, f) => (has(m.ago) ? `A year earlier ${f(m.ago)}` : 'No full year earlier yet');
  const chart = { rows, back };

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
        These four numbers are your last 12 months added up. The charts under them show each month on its own.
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
          {rows.length > 0 && (
            <p className="text-[15px] text-slate">
              Every chart runs {monthName(rows[0].month)} to {monthName(rows[rows.length - 1].month)}: your last 12 months, beside the same months in earlier years
            </p>
          )}
        </div>
        {maxBack > 0 && (
          <label className="flex shrink-0 items-center gap-2 text-[15px] font-semibold text-navy">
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

      {rows.length === 0 ? (
        <p className="rounded-2xl bg-white p-[22px] text-slate shadow-card">Not enough months in your workbook yet to show this.</p>
      ) : (
        <>
          <div className="mb-4 flex flex-wrap gap-x-5 gap-y-2 text-sm text-slate">
            {Array.from({ length: back + 1 }, (_, k) => <LineKey key={k} k={k} />)}
          </div>
          <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <MonthChart {...chart} field="revenue" title="Revenue" what="Sales in each month" format={short} axisFormat={axisMoney} />
            <MonthChart {...chart} field="grossMargin" title="Gross margin" what="Sales minus direct costs, not including labor" format={short} axisFormat={axisMoney} />
            <MonthChart {...chart} field="profit" title="Profit after your market wage" what="Pretax profit in each month" format={short} axisFormat={axisMoney} />
            <MonthChart {...chart} field="profitToRevenue" title="Profit to revenue" what="Profit as a share of that month's sales" format={(n) => pct(n)} axisFormat={axisPct}
              marks={[{ label: `${pct(marks.profitFloor, 0)} floor`, value: marks.profitFloor }, { label: `${pct(marks.profitTarget, 0)} target`, value: marks.profitTarget }]} />
            <MonthChart {...chart} field="profitToGrossMargin" title="Profit to gross margin" what="Profit as a share of that month's gross margin" format={(n) => pct(n)} axisFormat={axisPct} />
            <MonthChart {...chart} field="laborRatio" title="Labor ratio" what="Gross margin for every $1 of direct labor" format={times(2)} axisFormat={axisTimes}
              marks={[{ label: 'plan', value: marks.laborPlan }]} />
            <MonthChart {...chart} field="marketingRatio" title="Marketing ratio" what="Gross margin for every $1 of marketing" format={times(1)} axisFormat={axisTimes} />
            <MonthChart {...chart} field="managementRatio" title="Management ratio" what="Contribution margin for every $1 of management pay" format={times(2)} axisFormat={axisTimes}
              marks={[{ label: `${marks.managementMin}× or more`, value: marks.managementMin }]} />
          </section>
        </>
      )}

      <WorkbookSource isSample={data.isSample} readAt={readAt} />
    </div>
  );
}
