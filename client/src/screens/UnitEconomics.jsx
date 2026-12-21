import { useState } from 'react';
import { Navigate, useParams } from 'react-router-dom';
import { useWorkbookScreen } from '../hooks/useWorkbookScreen.js';
import { useAuth } from '../hooks/useAuth.js';
import { api } from '../utils/api.js';
import { SAMPLE_UNIT_ECONOMICS } from '../utils/unitEconomicsSample.js';
import { WorkbookNotice, WorkbookLoading, WorkbookSource } from '../components/WorkbookNotice.jsx';

const usd = (n) => `${n < 0 ? '-' : ''}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`;
const count = (n) => Math.round(n).toLocaleString('en-US');
const monthYear = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
const DASH = '–';

function Stat({ label, big, sub, good }) {
  return (
    <article className="rounded-2xl bg-white p-[22px] shadow-card">
      <p className="text-[15px] font-semibold text-slate">{label}</p>
      <p className="mt-1.5 font-heading text-[30px] font-extrabold leading-[38px] text-navy">{big}</p>
      <p className={`text-[15px] ${good === false ? 'font-bold text-ember' : good ? 'font-bold text-ink' : 'text-slate'}`}>{sub}</p>
    </article>
  );
}

/** Marketing spend, what it brought in, and what is left, as bars on one scale. */
function Chain({ totals }) {
  const rows = [
    ['Marketing spend', totals.marketing, usd, 'bg-flame'],
    ['Leads', totals.leads, count],
    ['New customers', totals.customers, count],
    ['Revenue from new customers', totals.revenue, usd, 'bg-ink'],
    ['Gross margin', totals.grossMargin, usd, 'bg-ink'],
    ['Left after labor', totals.contribution, usd, 'bg-ink'],
    ['Left after marketing', totals.afterMarketing, usd, 'bg-ink'],
  ];
  const top = Math.max(1, totals.revenue, totals.marketing);
  return (
    <section className="mt-4 rounded-2xl bg-white p-[22px] shadow-card">
      <h2 className="font-heading text-lg font-bold text-navy">From marketing to money</h2>
      <p className="text-[15px] text-slate">Gross margin is sales minus direct costs, not including labor.</p>
      <ul className="mt-4">
        {rows.map(([label, value, show, color]) => (
          <li key={label} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 border-t border-line py-2.5 sm:grid-cols-[230px_minmax(0,1fr)_120px]">
            <span className="text-navy">{label}</span>
            <span className="order-3 col-span-2 sm:order-none sm:col-span-1">
              {color && value > 0 && (
                <span className={`block h-3.5 rounded-sm ${color}`} style={{ width: `${Math.max(1, (value / top) * 100)}%` }} />
              )}
            </span>
            <span className="text-right font-heading font-bold text-navy">{show(value)}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

const FIELDS = [['leads', 'Leads'], ['customers', 'New customers'], ['revenue', 'Revenue from them']];

/** The three monthly inputs. Saves only the months that changed, into the workbook. */
function MonthInputs({ months, path, onSaved }) {
  const [draft, setDraft] = useState({});
  const [state, setState] = useState({ busy: false, message: null, failed: false });
  const value = (m, f) => draft[m.month]?.[f] ?? m[f] ?? '';
  const changed = Object.keys(draft);

  async function save(e) {
    e.preventDefault();
    setState({ busy: true, message: null, failed: false });
    try {
      const rows = months.filter((m) => draft[m.month])
        .map((m) => ({ month: m.month, ...Object.fromEntries(FIELDS.map(([f]) => [f, value(m, f)])) }));
      await api.put(path, { months: rows });
      setDraft({});
      setState({ busy: false, message: 'Saved to your workbook.', failed: false });
      onSaved();
    } catch (err) {
      setState({ busy: false, message: err.message, failed: true });
    }
  }

  return (
    <form onSubmit={save} className="mt-4 rounded-2xl bg-white p-[22px] shadow-card">
      <h2 className="font-heading text-lg font-bold text-navy">What marketing brought in, month by month</h2>
      <p className="text-[15px] text-slate">
        Count only new customers. For revenue, use what you expect from them in their first 12 months. Type 0 for a month with none.
      </p>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[520px] text-[15px]">
          <thead>
            <tr className="text-left text-slate">
              <th className="py-2 pr-3 font-semibold">Month</th>
              <th className="py-2 pr-3 text-right font-semibold">Marketing spend</th>
              {FIELDS.map(([f, label]) => <th key={f} className="py-2 pr-2 font-semibold">{label}</th>)}
            </tr>
          </thead>
          <tbody>
            {months.map((m) => (
              <tr key={m.month} className="border-t border-line">
                <td className="whitespace-nowrap py-1.5 pr-3 text-navy">{monthYear(m.month)}</td>
                <td className="py-1.5 pr-3 text-right text-navy">{usd(m.marketing)}</td>
                {FIELDS.map(([f, label]) => (
                  <td key={f} className="py-1.5 pr-2">
                    <input
                      type="number" min="0" step="any" inputMode="decimal"
                      aria-label={`${label}, ${monthYear(m.month)}`}
                      value={value(m, f)}
                      onChange={(e) => setDraft((d) => ({ ...d, [m.month]: { ...d[m.month], [f]: e.target.value } }))}
                      className="w-full rounded-lg border border-line bg-white px-2.5 py-1.5 text-navy focus:border-cobalt focus:outline-none"
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-4 flex flex-wrap items-center gap-4">
        <button type="submit" disabled={state.busy || !changed.length}
                className="rounded-[10px] bg-flame px-5 py-2.5 font-bold text-white disabled:opacity-50">
          {state.busy ? 'Saving...' : 'Save'}
        </button>
        {state.message && (
          <p role="status" className={`text-[15px] ${state.failed ? 'font-bold text-ember' : 'text-ink'}`}>{state.message}</p>
        )}
      </div>
    </form>
  );
}

/** CFO only: whether this client has the page in their menu. */
function ClientSwitch({ clientId, initial }) {
  const [on, setOn] = useState(initial);
  const [error, setError] = useState(null);
  async function toggle(e) {
    const next = e.target.checked;
    setOn(next);
    setError(null);
    try {
      await api.put(`/workbook/client/${clientId}/unit-economics/switch`, { on: next });
    } catch (err) {
      setOn(!next);
      setError(err.message);
    }
  }
  return (
    <div className="mb-4">
      <label className="flex items-center gap-2.5 font-semibold text-navy">
        <input type="checkbox" checked={on} onChange={toggle} className="h-4 w-4 accent-[#1456D6]" />
        Show this page to the client
      </label>
      {error && <p className="mt-1 text-sm font-bold text-ember">{error}</p>}
    </div>
  );
}

export default function UnitEconomics() {
  const { clientId } = useParams();
  const { user } = useAuth();
  const [version, setVersion] = useState(0);
  const { plan, loading, notice, readAt, clientCanSee } = useWorkbookScreen('unit-economics', clientId, SAMPLE_UNIT_ECONOMICS, version);
  if (loading && !version) return <WorkbookLoading />;
  if (notice === 'off') return <Navigate to="/app/game-plan" replace />;

  const { totals, perCustomer: one, months, complete, monthsEntered, costLimit, perDollar, perDollarFloor, paybackMonths } = plan;
  const isSample = Boolean(notice) && notice !== 'stale';
  const path = clientId ? `/workbook/client/${clientId}/unit-economics` : '/workbook/unit-economics';

  return (
    <div>
      <h1 className="font-heading text-[30px] font-extrabold text-navy">Unit Economics</h1>
      <p className="mb-5 text-[17px] text-slate">
        What your marketing dollars turn into, over the 12 months ending {monthYear(plan.asOf)}.
      </p>
      {clientId && user?.user_type === 'partner' && <ClientSwitch clientId={clientId} initial={clientCanSee} />}
      <WorkbookNotice notice={notice} />
      {!complete && (
        <p className="mb-4 rounded-xl bg-cream px-4 py-3 text-navy ring-1 ring-inset ring-[#F3E3D0]">
          <b>{monthsEntered} of 12 months entered.</b> Fill in the rest below to see what a customer costs you.
        </p>
      )}

      <div className="grid gap-4 md:grid-cols-3">
        <Stat label="Cost to get a customer" big={one ? usd(one.cost) : DASH}
              good={one ? one.cost <= costLimit : undefined}
              sub={one ? `${one.cost <= costLimit ? 'Under' : 'Over'} the ${usd(costLimit)} limit` : 'Marketing spend per new customer'} />
        <Stat label="Gross margin per $1 of marketing" big={perDollar != null ? `$${perDollar.toFixed(2)}` : DASH}
              good={perDollar != null ? perDollar >= perDollarFloor : undefined}
              sub={perDollar != null
                ? `${perDollar >= perDollarFloor ? 'At or above' : 'Below'} the $${perDollarFloor} floor`
                : `The floor is $${perDollarFloor}`} />
        <Stat label="Months to earn it back" big={paybackMonths != null ? paybackMonths.toFixed(1) : DASH}
              sub="From the customer's gross margin" />
      </div>

      {one && (
        <p className="mt-4 border-l-[3px] border-flame py-1 pl-4 text-[17px] text-navy">
          One new customer: <b>{usd(one.revenue)}</b> revenue, <b>{usd(one.grossMargin)}</b> gross margin,{' '}
          <b>{usd(one.contribution)}</b> left after labor, <b>{usd(one.cost)}</b> to win them.
        </p>
      )}

      {complete && <Chain totals={totals} />}
      {!isSample && <MonthInputs months={months} path={path} onSaved={() => setVersion((v) => v + 1)} />}
      <WorkbookSource isSample={isSample} readAt={readAt} />
    </div>
  );
}
