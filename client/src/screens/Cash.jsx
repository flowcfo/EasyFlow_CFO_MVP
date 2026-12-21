import { useParams } from 'react-router-dom';
import { useWorkbookScreen } from '../hooks/useWorkbookScreen.js';
import { SAMPLE_CASH } from '../utils/cashSample.js';
import { WorkbookNotice, WorkbookLoading, WorkbookSource } from '../components/WorkbookNotice.jsx';

// ---------- formatting ----------
const usd = (n) => `${n < 0 ? '-' : ''}$${Math.abs(Math.round(n)).toLocaleString('en-US')}`;
function short(n) {
  const a = Math.abs(n);
  if (a >= 1e6) return `${n < 0 ? '-' : ''}$${(a / 1e6).toFixed(2)}M`;
  if (a >= 1e3) return `${n < 0 ? '-' : ''}$${Math.round(a / 1e3)}K`;
  return usd(n);
}
const pct = (n, d = 0) => `${(n * 100).toFixed(d)}%`;
const monthLabel = (iso, opts = { month: 'short' }) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', opts);
const monthYear = (iso) => monthLabel(iso, { month: 'short', year: 'numeric' });
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const GOOD = new Set(['on target', 'at target', 'healthy', 'within terms']);
const isGood = (status) => GOOD.has(String(status || '').toLowerCase());

// ---------- pieces ----------
function SectionHead({ title, note }) {
  return (
    <div className="mb-4 mt-10 flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between sm:gap-4">
      <h2 className="font-heading text-[22px] font-bold leading-[30px] text-navy">{title}</h2>
      {note && <p className="text-[15px] text-slate">{note}</p>}
    </div>
  );
}

function Pill({ good, children }) {
  return (
    <span className={`inline-flex rounded-full px-3 py-1 text-sm font-bold ${
      good ? 'bg-pale text-ink' : 'bg-cream text-ember ring-1 ring-inset ring-[#F6D9BF]'}`}>
      {children}
    </span>
  );
}

function Stat({ label, big, sub, status, good }) {
  return (
    <article className="rounded-2xl bg-white p-[22px] shadow-card">
      <p className="text-[15px] font-semibold text-slate">{label}</p>
      <p className="mt-1.5 font-heading text-[30px] font-extrabold leading-[38px] tracking-[-0.01em] text-navy">{big}</p>
      <p className="text-[15px] text-slate">{sub}</p>
      {status && <div className="mt-3.5"><Pill good={good}>{status}</Pill></div>}
    </article>
  );
}

/** One year of the Cash Flow Roadmap: what the business produced, then where it goes, in order. */
function RoadmapCard({ title, period, year, carriedIn = 0, drawsTaken, wageNote, ownerLast }) {
  const rows = [
    ['1', 'Tax reserve', year.tax],
    ['2', 'Debt payments', year.debt],
    ['3', 'Cash cushion', year.cushion],
    ['4', ownerLast ? 'Left for you' : 'Left for you to take out', year.distributions],
  ];
  return (
    <article className="rounded-2xl bg-white p-[22px] shadow-card">
      <p className="eyebrow text-ember">{title}</p>
      <p className="text-[15px] text-slate">{period}</p>
      <div className="mt-4 flex items-baseline justify-between gap-3 border-b border-line pb-3">
        <p className="font-bold text-navy">{ownerLast ? 'Cash the business produced, before paying you' : 'Cash the business produced'}</p>
        <p className="whitespace-nowrap font-heading text-2xl font-extrabold text-navy">{usd(year.operatingCash)}</p>
      </div>
      {carriedIn > 0 && (
        <div className="flex items-center justify-between gap-3 border-b border-line py-2.5 text-[15px]">
          <p className="text-slate">First, cover the slow months carried in</p>
          <p className="whitespace-nowrap font-bold text-navy">{usd(-carriedIn)}</p>
        </div>
      )}
      <ol>
        {rows.map(([n, label, amount], i) => (
          <li key={n} className={`flex items-center justify-between gap-3 py-2.5 ${i ? 'border-t border-line' : ''}`}>
            <span className="flex items-center gap-3">
              <span className={`flex h-6 w-6 flex-none items-center justify-center rounded-full text-[13px] font-bold ${n === '4' ? 'bg-flame text-white' : 'bg-pale text-ink'}`}>{n}</span>
              <span className={n === '4' ? 'font-bold text-navy' : 'text-navy'}>{label}</span>
            </span>
            <span className={`whitespace-nowrap font-heading font-bold ${n === '4' ? 'text-xl text-flame' : 'text-lg text-navy'}`}>{usd(amount)}</span>
          </li>
        ))}
      </ol>
      {year.holeLeft > 0 && (
        <p className="mt-2 rounded-[10px] bg-offwhite px-3 py-2 text-sm text-navy">
          Slow months left <b>{usd(year.holeLeft)}</b> still to cover. Next year covers that before anything is handed out.
        </p>
      )}
      {drawsTaken != null && (
        <div className="mt-3 flex items-center justify-between gap-3 rounded-[10px] bg-cream px-3 py-2.5 ring-1 ring-inset ring-[#F3E3D0]">
          <p className="text-[15px] font-bold text-navy">Owner draws actually taken</p>
          <p className="whitespace-nowrap font-heading text-lg font-bold text-ember">{usd(drawsTaken)}</p>
        </div>
      )}
      {wageNote && <p className="mt-3 text-sm text-slate">{wageNote}</p>}
    </article>
  );
}

/** Cash produced each month: 12 months behind, 12 months of plan ahead. Slow months dip below the line. */
function MonthlyCash({ last12, plan }) {
  const all = [...last12.months.map((m) => ({ ...m, plan: false })), ...plan.months.map((m) => ({ ...m, plan: true }))];
  if (!all.length) return null;
  const top = Math.max(1, ...all.map((m) => m.operatingCash));
  const bottom = Math.max(0, ...all.map((m) => -m.operatingCash));
  const upShare = top / (top + bottom);
  return (
    <section className="mt-4 rounded-2xl bg-white p-[22px] shadow-card">
      <h3 className="font-heading text-lg font-bold text-navy">Cash produced each month</h3>
      <p className="text-[15px] text-slate">Slow months dip below the line. Later months cover them before any cash is handed out.</p>
      <div className="mt-5 flex h-48 items-stretch gap-[3px] sm:gap-1.5" role="img"
           aria-label={`Cash produced by month, ${monthYear(all[0].month)} to ${monthYear(all[all.length - 1].month)}`}>
        {all.map((m, i) => {
          const up = m.operatingCash >= 0;
          const h = (Math.abs(m.operatingCash) / (top + bottom)) * 100;
          const color = up ? (m.plan ? 'bg-sky' : 'bg-ink') : (m.plan ? 'bg-[#F7B58E]' : 'bg-flame');
          return (
            <div key={m.month} className={`relative flex-1 ${i === last12.months.length ? 'ml-2 sm:ml-3' : ''}`}
                 title={`${monthYear(m.month)}${m.plan ? ' (plan)' : ''}: ${usd(m.operatingCash)}`}>
              <div className={`absolute inset-x-0 rounded-sm ${color}`}
                   style={up ? { bottom: `${(1 - upShare) * 100}%`, height: `${h}%` } : { top: `${upShare * 100}%`, height: `${h}%` }} />
              <div className="absolute inset-x-0 h-px bg-line" style={{ top: `${upShare * 100}%` }} />
            </div>
          );
        })}
      </div>
      <div className="mt-2 flex justify-between text-[13px] text-slate">
        <span>{monthYear(all[0].month)}</span>
        <span>{monthYear(all[all.length - 1].month)}</span>
      </div>
      <div className="mt-3 flex flex-wrap gap-5 text-sm text-slate">
        <span className="flex items-center gap-1.5"><i className="inline-block h-3 w-3 rounded-[3px] bg-ink" />Last 12 months</span>
        <span className="flex items-center gap-1.5"><i className="inline-block h-3 w-3 rounded-[3px] bg-sky" />Plan, next 12 months</span>
        <span className="flex items-center gap-1.5"><i className="inline-block h-3 w-3 rounded-[3px] bg-flame" />Slow month</span>
      </div>
    </section>
  );
}

/** Owner-last workbooks: how much of the market wage not paid as salary the cash left over covers. */
function wageLine(year, isPlan) {
  if (!(year.unpaidWage > 0)) return 'You come last: after tax, debt and the cash cushion.';
  const covered = Math.min(year.wageCovered || 0, year.unpaidWage);
  const first = isPlan
    ? `You come last. ${usd(year.unpaidWage)} of your market wage is not paid as salary, so it comes out of what is left.`
    : `You come last. ${usd(year.unpaidWage)} of your market wage was not paid as salary, so it comes out of what is left.`;
  if (covered >= year.unpaidWage - 1) return `${first} ${isPlan ? 'The plan covers all of it.' : 'What was left covered all of it.'}`;
  if (covered <= 0) return `${first} ${isPlan ? 'On this plan, nothing is left for it yet.' : 'Nothing was left for it.'}`;
  return `${first} ${isPlan ? 'The plan covers' : 'What was left covered'} ${usd(covered)} of it.`;
}

// ---------- screen ----------
export default function Cash() {
  const { clientId } = useParams();
  const { plan: cash, loading, notice, readAt } = useWorkbookScreen('cash', clientId, SAMPLE_CASH);
  if (loading) return <WorkbookLoading />;

  const { position: p, roadmap, gettingPaid: g, debt } = cash;
  const owed = debt.lineOfCredit + debt.securedDebt;
  const firstPlan = roadmap.plan.months[0]?.month;
  const lastPlan = roadmap.plan.months[roadmap.plan.months.length - 1]?.month;
  const first12 = roadmap.last12.months[0]?.month;
  const wageGap = roadmap.ownerMarketWage - roadmap.ownerPayOnBooks;

  return (
    <div>
      <WorkbookNotice notice={notice} />

      {/* Hero: cash you can use */}
      <section className="grid items-end gap-8 rounded-[18px] bg-glossy-cobalt p-6 text-white shadow-card sm:p-9 lg:grid-cols-[1.3fr_1fr]">
        <div>
          <p className="eyebrow text-gold">Cash{p.asOf ? ` · end of ${monthYear(p.asOf)}` : ''}</p>
          <h1 className="mb-3 mt-2.5 font-heading text-[28px] font-extrabold leading-[34px] tracking-[-0.01em] text-white sm:text-4xl sm:leading-[44px]">
            You have <em className="amber-text">{usd(p.usable)}</em> you can use.
          </h1>
          <p className="text-lg text-pale">
            That covers {p.monthsCovered.toFixed(1)} months of operating costs. The target is {p.targetMonths} months.
          </p>
        </div>
        <dl className="rounded-2xl border border-white/15 bg-ink/55 px-5 py-4">
          {[
            ['In the bank', usd(p.inBank)],
            ['Less: line of credit drawn', usd(-p.lineOfCredit)],
            ['Less: customer deposits', usd(-p.customerDeposits)],
            ['Cash you can use', usd(p.usable)],
          ].map(([k, v], i) => (
            <div key={k} className={`flex justify-between gap-3 py-1.5 ${i ? 'border-t border-white/10' : ''}`}>
              <dt className={i === 3 ? 'font-bold text-white' : 'text-pale'}>{k}</dt>
              <dd className="whitespace-nowrap font-bold text-white">{v}</dd>
            </div>
          ))}
        </dl>
      </section>

      {/* Cushion + debt */}
      <SectionHead title="Your cash cushion" note="Money set aside so a slow month is not an emergency" />
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-[1.4fr_1fr]">
        <article className="rounded-2xl bg-white p-[22px] shadow-card">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <p className="font-heading text-[30px] font-extrabold leading-[38px] text-navy">
              {short(p.usable)} <span className="text-lg font-bold text-slate">of {short(p.target)}</span>
            </p>
            <Pill good={isGood(p.status)}>{p.status || 'Not set'}</Pill>
          </div>
          <div className="mb-2 mt-4 h-2.5 overflow-hidden rounded-full bg-offwhite" role="progressbar"
               aria-valuenow={Math.round(clamp01(p.target > 0 ? p.usable / p.target : 0) * 100)} aria-valuemin={0} aria-valuemax={100} aria-label="Cash cushion funded">
            <div className={`h-full rounded-full ${isGood(p.status) ? 'bg-ink' : 'bg-flame'}`}
                 style={{ width: `${clamp01(p.target > 0 ? p.usable / p.target : 0) * 100}%` }} />
          </div>
          <p className="text-[15px] text-slate">
            The target is {p.targetMonths} months of operating costs, about <b className="text-navy">{usd(p.monthlyOperatingCost)}</b> a month.
            {p.gap > 0 ? <> You are <b className="text-navy">{usd(p.gap)}</b> short.</> : ' It is fully funded.'}
          </p>
          <p className="mt-2 text-[15px] text-slate">
            Customer deposits are not counted: that is money for work you still owe.
          </p>
        </article>
        <article className="rounded-2xl bg-white p-[22px] shadow-card">
          <p className="text-[15px] font-semibold text-slate">What you owe</p>
          <p className="mt-1.5 font-heading text-[30px] font-extrabold leading-[38px] text-navy">{usd(owed)}</p>
          <dl className="mt-2 text-[15px]">
            <div className="flex justify-between gap-3 py-1.5"><dt className="text-slate">Line of credit drawn</dt><dd className="font-bold text-navy">{usd(debt.lineOfCredit)}</dd></div>
            <div className="flex justify-between gap-3 border-t border-line py-1.5"><dt className="text-slate">Loans on equipment and vehicles</dt><dd className="font-bold text-navy">{usd(debt.securedDebt)}</dd></div>
            <div className="flex justify-between gap-3 border-t border-line py-1.5"><dt className="text-slate">Loan payments a year</dt><dd className="font-bold text-navy">{debt.paymentsPerYear > 0 ? usd(debt.paymentsPerYear) : 'Not entered'}</dd></div>
          </dl>
          {debt.coverage != null && (
            <p className="mt-2 text-[15px] text-slate">
              Earnings cover the payments <b className="text-navy">{debt.coverage.toFixed(2)}×</b>.{' '}
              {debt.coverageStatus && <Pill good={isGood(debt.coverageStatus)}>{debt.coverageStatus}</Pill>}
            </p>
          )}
          {debt.paymentsPerYear === 0 && owed > 0 && (
            <p className="mt-2 text-sm text-ember">Loan payments are not in your workbook yet, so they are not in the numbers below.</p>
          )}
        </article>
      </section>

      {/* Roadmap */}
      <SectionHead title="Where the money goes" note="In this order, every month: tax, debt, cushion, then you" />
      {roadmap.ownerLast && (
        <p className="mb-4 text-[15px] text-slate">
          Tax and debt come first each month, then the year's cash cushion amount. You are paid from what is left after that.
        </p>
      )}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <RoadmapCard title="Last 12 months" period={first12 ? `${monthYear(first12)} to ${monthYear(cash.closedThrough || p.asOf)}` : ''}
          year={roadmap.last12} drawsTaken={roadmap.last12.ownerDrawsTaken} ownerLast={roadmap.ownerLast}
          wageNote={roadmap.ownerLast ? wageLine(roadmap.last12, false) : wageGap > 0
            ? `Your market wage of ${usd(roadmap.ownerMarketWage)} is counted as a cost before these numbers. ${usd(roadmap.ownerPayOnBooks)} of it was paid as salary.`
            : `Your market wage of ${usd(roadmap.ownerMarketWage)} is counted as a cost before these numbers.`} />
        <RoadmapCard title="The plan, next 12 months" period={firstPlan ? `${monthYear(firstPlan)} to ${monthYear(lastPlan)}` : ''}
          year={roadmap.plan} carriedIn={roadmap.last12.holeLeft} ownerLast={roadmap.ownerLast}
          wageNote={roadmap.ownerLast
            ? `If the year goes to plan. ${wageLine(roadmap.plan, true)}`
            : 'If the year goes to plan. Each month only hands out what that month produced.'} />
      </section>
      {!roadmap.taxReserveSet && (
        <p className="mt-3 rounded-xl bg-cream px-4 py-3 text-[15px] text-navy ring-1 ring-inset ring-[#F3E3D0]">
          <b>Your tax reserve is not set yet,</b> so nothing is being set aside for tax in these numbers.
        </p>
      )}
      <MonthlyCash last12={roadmap.last12} plan={roadmap.plan} />

      {/* Getting paid */}
      <SectionHead title="Getting paid" note="Cash your customers are holding for you" />
      <section className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <Stat label="Customers owe you" big={usd(g.receivables)} sub="Invoices sent and not yet paid" />
        <Stat label="Overdue" big={usd(g.overdue)} sub={`${pct(g.overdueShare)} of what you are owed, past ${g.termsDays} days`}
          status={g.overdueStatus === 'Problem' ? 'Needs attention' : g.overdueStatus} good={isGood(g.overdueStatus)} />
        <Stat label="Days to get paid" big={g.daysToCollect.toFixed(0)} sub={`Target is ${g.targetDays} days`}
          status={g.daysStatus === 'On Target' ? 'On target' : g.daysStatus} good={isGood(g.daysStatus)} />
      </section>
      <section className="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-[1.4fr_1fr]">
        <article className="rounded-2xl bg-white p-[22px] shadow-card">
          <h3 className="font-heading text-lg font-bold text-navy">How old the unpaid invoices are</h3>
          {g.agingEntered ? (
            <ul className="mt-3 space-y-3">
              {g.buckets.map((b, i) => (
                <li key={b.label}>
                  <div className="flex justify-between gap-3 text-[15px]">
                    <span className="text-navy">{b.label}</span>
                    <span className="whitespace-nowrap"><b className="text-navy">{usd(b.amount)}</b> <span className="text-slate">{pct(b.share)}</span></span>
                  </div>
                  <div className="mt-1 h-2 overflow-hidden rounded-full bg-offwhite">
                    <div className={`h-full rounded-full ${i === 0 ? 'bg-ink' : 'bg-flame'}`} style={{ width: `${clamp01(b.share) * 100}%` }} />
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-3 text-slate">The age of your unpaid invoices is not in your workbook yet.</p>
          )}
          {g.priorityAction && (
            <p className="mt-4 rounded-[10px] bg-cream px-3 py-2.5 text-[15px] text-navy ring-1 ring-inset ring-[#F3E3D0]">
              <b>Do this first:</b> {g.priorityAction}
            </p>
          )}
        </article>
        <article className="rounded-2xl bg-white p-[22px] shadow-card">
          <h3 className="font-heading text-lg font-bold text-navy">If customers paid faster</h3>
          <p className="text-[15px] text-slate">Cash freed one time, by getting paid sooner.</p>
          <ul className="mt-3">
            {g.faster.map((f, i) => (
              <li key={f.days} className={`flex items-center justify-between gap-3 py-2.5 ${i ? 'border-t border-line' : ''}`}>
                <span className="text-navy">{f.days} days sooner</span>
                <span className="whitespace-nowrap font-heading text-lg font-bold text-navy">{usd(f.cashFreed)}</span>
              </li>
            ))}
          </ul>
          <p className="mt-2 text-sm text-slate">This goes to your cash cushion first.</p>
        </article>
      </section>

      <WorkbookSource isSample={cash.isSample} readAt={readAt} />
    </div>
  );
}
