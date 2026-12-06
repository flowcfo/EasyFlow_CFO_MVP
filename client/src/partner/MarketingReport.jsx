import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../utils/api.js';

const pad = (n) => String(n).padStart(2, '0');
function lastClosedMonth() {
  const d = new Date();
  const p = new Date(d.getFullYear(), d.getMonth() - 1, 1);
  return `${p.getFullYear()}-${pad(p.getMonth() + 1)}`;
}
/** Twelve months ending with `through` (YYYY-MM). */
function yearThrough(through) {
  const [y, m] = through.split('-').map(Number);
  const a = new Date(y, m - 12, 1);
  return { start: `${a.getFullYear()}-${pad(a.getMonth() + 1)}-01`, end: `${through}-${pad(new Date(y, m, 0).getDate())}` };
}

const money = (n) => (n == null ? '-' : n.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }));
const num = (n) => (n == null ? '-' : n.toLocaleString('en-US'));
const pct = (n) => (n == null ? '-' : `${Math.round(n * 100)}%`);
const times = (n) => (n == null ? '-' : `$${n.toFixed(2)}`);
const monthName = (m) => new Date(`${m}-15`).toLocaleString('en-US', { month: 'short', year: '2-digit' });

/** These sources give keys that end after about 60 days with no way to renew them, so the client connects again. */
const SHORT_KEYS = new Set(['meta_ads', 'linkedin_ads']);

const CHANNELS = ['Google Ads', 'Meta Ads', 'LinkedIn Ads', 'Referral', 'Partner', 'Organic search', 'Email', 'Direct', 'Events', 'Other'];

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] || '');
    r.onerror = () => reject(new Error('Could not read that file.'));
    r.readAsDataURL(file);
  });
}

/**
 * CFO only. Follows a client's marketing from spend to leads, won sales, invoices and cash, by channel.
 * Reads ad platforms, the CRM and QuickBooks. Never changes anything in any of them.
 */
export default function MarketingReport() {
  const { clientId } = useParams();
  const [info, setInfo] = useState(null);
  const [through, setThrough] = useState(lastClosedMonth);
  const [report, setReport] = useState(null);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [map, setMap] = useState({});
  const [choices, setChoices] = useState({});
  const [gm, setGm] = useState('');
  const [detail, setDetail] = useState('');
  const [upload, setUpload] = useState({ kind: 'leads', source: '', file: null });

  const load = useCallback(async () => {
    try {
      const data = await api.get(`/marketing/${clientId}`);
      setInfo(data);
      setMap(data.settings.channel_map || {});
      setChoices(data.settings.match_choices || {});
      setGm(data.settings.gross_margin_pct ?? '');
      setError('');
    } catch (err) {
      setError(err.message || 'Could not load the marketing sources.');
    }
  }, [clientId]);
  useEffect(() => { load(); }, [load]);

  // Connecting happens in another tab. Look again when the CFO comes back to this one.
  useEffect(() => {
    window.addEventListener('focus', load);
    return () => window.removeEventListener('focus', load);
  }, [load]);

  async function connect(id) {
    setError('');
    const tab = window.open('', '_blank'); // opened now, so the browser does not block it as a pop-up
    try {
      const { url } = await api.post(`/marketing/${clientId}/sources/${id}/connect`, {});
      if (tab) tab.location.href = url;
      else window.location.href = url;
    } catch (err) {
      tab?.close();
      setError(err.message || 'Could not open the sign-in.');
    }
  }

  async function disconnect(source) {
    if (!window.confirm(`Disconnect ${source.label}? Nothing in ${source.label} changes.`)) return;
    try {
      const { revoked } = await api.delete(`/marketing/${clientId}/sources/${source.id}`);
      await load();
      if (!revoked) setError(`The portal forgot ${source.label}, but ${source.label} did not confirm. Also remove EasyFlow CFO from its connected apps.`);
    } catch (err) {
      setError(err.message || 'Could not disconnect.');
    }
  }

  async function sendFile(e) {
    e.preventDefault();
    if (!upload.file) return setError('Pick a file first.');
    setBusy('Adding the file...');
    setError('');
    try {
      const res = await api.post(`/marketing/${clientId}/uploads`, {
        kind: upload.kind, source: upload.source, filename: upload.file.name, file_base64: await fileToBase64(upload.file),
      });
      setUpload({ kind: upload.kind, source: '', file: null });
      e.target.reset();
      await load();
      if (res.skipped) setError(`${res.row_count} rows added. ${res.skipped} rows had no usable date and were skipped.`);
    } catch (err) {
      setError(err.message || 'Could not add the file.');
    } finally {
      setBusy('');
    }
  }

  async function removeFile(u) {
    if (!window.confirm(`Remove ${u.filename}?`)) return;
    try {
      await api.delete(`/marketing/${clientId}/uploads/${u.id}`);
      await load();
    } catch (err) {
      setError(err.message || 'Could not remove the file.');
    }
  }

  async function run() {
    setBusy('Reading every source. This can take a minute...');
    setError('');
    try {
      setReport(await api.get(`/marketing/${clientId}/report?${new URLSearchParams(yearThrough(through))}`));
      await load();
    } catch (err) {
      setError(err.message || 'Could not build the report.');
    } finally {
      setBusy('');
    }
  }

  async function saveChoices() {
    setBusy('Saving...');
    setError('');
    try {
      await api.put(`/marketing/${clientId}/settings`, { channel_map: map, match_choices: choices, gross_margin_pct: gm === '' ? null : Number(gm) });
      setBusy('');
      if (report) await run();
      else await load();
    } catch (err) {
      setError(err.message || 'Could not save.');
      setBusy('');
    }
  }

  const customers = useMemo(() => new Map((report?.matching?.customers || []).map((c) => [c.id, c])), [report]);
  const detailRow = report?.channels.find((c) => c.channel === detail) || report?.channels[0];
  const showGm = report?.gross_margin_pct != null;

  return (
    <div className="space-y-6">
      <section className="rounded-2xl bg-white p-6 shadow-card">
        <Link to="/partner/dashboard" className="text-sm font-semibold text-cobalt hover:underline">Back to clients</Link>
        <h1 className="mt-2 font-heading text-2xl font-bold text-navy">Marketing to cash</h1>
        <p className="mt-1 text-slate">Follows each channel from spend to leads, won sales, invoices and cash. The portal only reads. It never changes anything in the ad accounts, the CRM or QuickBooks.</p>

        {!info && !error && <p className="mt-4 text-slate">Loading...</p>}
        {info && (
          <>
            <h2 className="mt-6 font-heading text-lg font-semibold text-navy">Sources</h2>
            <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {info.sources.map((s) => (
                <div key={s.id} className="rounded-[10px] border border-line p-4">
                  <div className="flex items-baseline justify-between gap-2">
                    <b className="text-navy">{s.label}</b>
                    <span className="text-xs uppercase tracking-wide text-slate">{s.kind === 'ads' ? 'Ad spend' : 'Leads and sales'}</span>
                  </div>
                  <div className="mt-2 text-sm">
                    {s.connected && (
                      <p className="text-navy">
                        Connected{s.pull_status === 'failed' ? ', last read failed' : ''}.{' '}
                        <button type="button" onClick={() => disconnect(s)} className="font-semibold text-cobalt hover:underline">Disconnect</button>
                      </p>
                    )}
                    {!s.connected && s.configured && <button type="button" onClick={() => connect(s.id)} className="font-semibold text-cobalt hover:underline">Connect {s.label}</button>}
                    {!s.connected && !s.configured && <p className="text-slate">{s.built ? 'Waiting on the app approval.' : 'Coming soon. Use a file for now.'}</p>}
                    {SHORT_KEYS.has(s.id) && (s.connected || s.configured) && <p className="mt-1 text-xs text-slate">{s.label} asks to be connected again about every 60 days.</p>}
                  </div>
                </div>
              ))}
              <div className="rounded-[10px] border border-line p-4">
                <div className="flex items-baseline justify-between gap-2">
                  <b className="text-navy">QuickBooks</b>
                  <span className="text-xs uppercase tracking-wide text-slate">Invoices and cash</span>
                </div>
                <p className="mt-2 text-sm text-navy">
                  {info.quickbooks.connected ? 'Connected.' : <>Not connected. <Link to={`/partner/books/${clientId}`} className="font-semibold text-cobalt hover:underline">Connect it on Sort the books</Link></>}
                </p>
              </div>
            </div>

            <h2 className="mt-6 font-heading text-lg font-semibold text-navy">Files</h2>
            <p className="mt-1 text-sm text-slate">
              For a custom CRM or an ad site with no connection. Use a template:{' '}
              <a className="text-cobalt hover:underline" href="/marketing-templates/leads-template.csv" download>leads and sales</a>
              {' '}or{' '}
              <a className="text-cobalt hover:underline" href="/marketing-templates/spend-template.csv" download>ad spend</a>.
            </p>
            <form onSubmit={sendFile} className="mt-3 flex flex-wrap items-end gap-3">
              <label className="text-sm font-semibold text-navy">Kind
                <select value={upload.kind} onChange={(e) => setUpload({ ...upload, kind: e.target.value })} className="mt-1 block rounded-[10px] border border-line px-3 py-2 text-base font-normal">
                  <option value="leads">Leads and sales</option>
                  <option value="spend">Ad spend</option>
                </select>
              </label>
              <label className="text-sm font-semibold text-navy">Source name
                <input value={upload.source} onChange={(e) => setUpload({ ...upload, source: e.target.value })} placeholder="Yelp, Our CRM..." maxLength={80}
                  className="mt-1 block rounded-[10px] border border-line px-3 py-2 text-base font-normal" />
              </label>
              <label className="text-sm font-semibold text-navy">File (.csv or .xlsx)
                <input type="file" accept=".csv,.xlsx,.xls" onChange={(e) => setUpload({ ...upload, file: e.target.files?.[0] || null })} className="mt-1 block text-base font-normal" />
              </label>
              <button type="submit" disabled={Boolean(busy)} className="btn-primary">Add file</button>
            </form>
            {info.uploads.length > 0 && (
              <ul className="mt-3 space-y-1 text-sm text-navy">
                {info.uploads.map((u) => (
                  <li key={u.id}>
                    {u.source}: {u.filename} ({u.kind === 'spend' ? 'ad spend' : 'leads and sales'}, {num(u.row_count)} rows){' '}
                    <button type="button" onClick={() => removeFile(u)} className="font-semibold text-cobalt hover:underline">Remove</button>
                  </li>
                ))}
              </ul>
            )}

            <div className="mt-6 flex flex-wrap items-end gap-4 border-t border-line pt-6">
              <label className="text-sm font-semibold text-navy">12 months through
                <input type="month" value={through} max={lastClosedMonth()} onChange={(e) => e.target.value && setThrough(e.target.value)}
                  className="mt-1 block rounded-[10px] border border-line px-3 py-2 text-base font-normal" />
              </label>
              <button type="button" onClick={run} disabled={Boolean(busy)} className="btn-primary">{report ? 'Run it again' : 'Run the report'}</button>
            </div>
          </>
        )}
        {busy && <p role="status" className="mt-3 text-sm text-slate">{busy}</p>}
        {error && <p role="alert" className="mt-3 rounded-[10px] bg-cream px-3 py-2 text-ember">{error}</p>}
      </section>

      {report && (
        <>
          {report.problems.length > 0 && (
            <section className="rounded-2xl bg-cream p-6">
              <h2 className="font-heading text-lg font-semibold text-navy">Not read this time</h2>
              <ul className="mt-2 space-y-1 text-ember">
                {report.problems.map((p) => <li key={p.source}><b>{p.source}:</b> {p.error}{p.reconnect ? ' Connect it again above.' : ''}</li>)}
              </ul>
            </section>
          )}

          <section className="overflow-x-auto rounded-2xl bg-white p-6 shadow-card">
            <h2 className="font-heading text-lg font-semibold text-navy">By channel, {monthName(report.months[0])} to {monthName(report.months.at(-1))}</h2>
            <table className="mt-3 w-full min-w-[900px] text-right text-sm">
              <thead className="text-xs uppercase tracking-wide text-slate">
                <tr>
                  <th className="py-2 text-left">Channel</th><th>Spend</th><th>Leads</th><th>Cost per lead</th><th>Won</th><th>Close rate</th>
                  <th>Booked</th><th>Invoiced</th><th>Collected</th><th>Collected per $1</th>{showGm && <th>Gross margin per $1</th>}
                </tr>
              </thead>
              <tbody className="text-navy">
                {report.channels.map(({ channel, total: t }) => (
                  <tr key={channel} className="border-t border-line">
                    <td className="py-2 text-left font-semibold">{channel}</td>
                    <td>{money(t.spend)}</td><td>{num(t.leads)}</td><td>{money(t.cost_per_lead)}</td><td>{num(t.won)}</td><td>{pct(t.close_rate)}</td>
                    <td>{money(t.booked)}</td><td>{money(t.invoiced)}</td><td>{money(t.collected)}</td><td>{times(t.collected_per_dollar)}</td>
                    {showGm && <td>{times(t.gross_margin_per_dollar)}</td>}
                  </tr>
                ))}
                <tr className="border-t-2 border-navy font-semibold">
                  <td className="py-2 text-left">Total</td>
                  <td>{money(report.totals.spend)}</td><td>{num(report.totals.leads)}</td><td>{money(report.totals.cost_per_lead)}</td><td>{num(report.totals.won)}</td><td />
                  <td>{money(report.totals.booked)}</td><td>{money(report.totals.invoiced)}</td><td>{money(report.totals.collected)}</td><td>{times(report.totals.collected_per_dollar)}</td>
                  {showGm && <td />}
                </tr>
              </tbody>
            </table>
            <p className="mt-3 text-xs text-slate">{report.method}</p>
          </section>

          {detailRow && (
            <section className="overflow-x-auto rounded-2xl bg-white p-6 shadow-card">
              <div className="flex flex-wrap items-center gap-3">
                <h2 className="font-heading text-lg font-semibold text-navy">Month by month</h2>
                <select value={detailRow.channel} onChange={(e) => setDetail(e.target.value)} className="rounded-[10px] border border-line px-3 py-1.5">
                  {report.channels.map((c) => <option key={c.channel}>{c.channel}</option>)}
                </select>
              </div>
              <table className="mt-3 w-full min-w-[900px] text-right text-sm">
                <thead className="text-xs uppercase tracking-wide text-slate">
                  <tr><th className="py-2 text-left">Month</th><th>Spend</th><th>Clicks</th><th>Leads</th><th>Won</th><th>Booked</th><th>Invoiced</th><th>Collected</th></tr>
                </thead>
                <tbody className="text-navy">
                  {detailRow.monthly.map((m) => (
                    <tr key={m.month} className="border-t border-line">
                      <td className="py-2 text-left">{monthName(m.month)}</td>
                      <td>{money(m.spend)}</td><td>{num(m.clicks)}</td><td>{num(m.leads)}</td><td>{num(m.won)}</td>
                      <td>{money(m.booked)}</td><td>{money(m.invoiced)}</td><td>{money(m.collected)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}

          <section className="rounded-2xl bg-white p-6 shadow-card">
            <h2 className="font-heading text-lg font-semibold text-navy">Check the choices</h2>
            <p className="mt-1 text-sm text-slate">Saved for this client and shared with your team.</p>

            <h3 className="mt-4 font-semibold text-navy">Channel list</h3>
            <datalist id="channels">{CHANNELS.map((c) => <option key={c} value={c} />)}</datalist>
            <table className="mt-2 w-full text-sm">
              <thead className="text-left text-xs uppercase tracking-wide text-slate">
                <tr><th className="py-1">Where it came from</th><th>Rows</th><th>Counts as</th><th /></tr>
              </thead>
              <tbody className="text-navy">
                {report.names.map((n) => {
                  const key = `${n.kind}:${n.name}`;
                  return (
                    <tr key={key} className="border-t border-line">
                      <td className="py-1.5">{n.name} <span className="text-xs text-slate">({n.kind === 'spend' ? 'ad spend' : 'lead source'})</span></td>
                      <td>{num(n.rows)}</td>
                      <td>
                        <input list="channels" value={map[key] ?? n.channel} onChange={(e) => setMap({ ...map, [key]: e.target.value })}
                          className="w-48 rounded-[10px] border border-line px-2 py-1" />
                      </td>
                      <td className="text-xs text-slate">{map[key] ? '' : n.how === 'guessed' ? 'Guessed' : 'Not sorted yet'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            {report.matching && (
              <>
                <h3 className="mt-6 font-semibold text-navy">Won deals to QuickBooks customers</h3>
                <p className="mt-1 text-sm text-slate">
                  Matched: {num(report.matching.matched.count)} deals ({money(report.matching.matched.booked)}).
                  {' '}Left out: {num(report.matching.excluded.count)} ({money(report.matching.excluded.booked)}).
                  {' '}To check: {num(report.matching.review.length)}.
                </p>
                {report.matching.review.length > 0 && (
                  <table className="mt-2 w-full text-sm">
                    <thead className="text-left text-xs uppercase tracking-wide text-slate">
                      <tr><th className="py-1">Deal</th><th>Won</th><th>Amount</th><th>QuickBooks customer</th></tr>
                    </thead>
                    <tbody className="text-navy">
                      {report.matching.review.map((d) => (
                        <tr key={d.key} className="border-t border-line">
                          <td className="py-1.5">{d.company || d.email || d.key}<span className="block text-xs text-slate">{d.status === 'ambiguous' ? 'More than one possible customer' : 'No customer found'}</span></td>
                          <td>{d.won_date}</td>
                          <td>{money(d.amount)}</td>
                          <td>
                            <select value={choices[d.key] || ''} onChange={(e) => setChoices({ ...choices, [d.key]: e.target.value })} className="w-64 rounded-[10px] border border-line px-2 py-1">
                              <option value="">Pick one...</option>
                              <option value="none">Leave this deal out</option>
                              {d.candidates.map((id) => <option key={`c-${id}`} value={id}>{customers.get(id)?.name || id} (likely)</option>)}
                              {report.matching.customers.filter((c) => !d.candidates.includes(c.id)).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                            </select>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </>
            )}

            <label className="mt-6 block text-sm font-semibold text-navy">Gross margin % (from the books, for gross margin per $1 of marketing)
              <input type="number" min="1" max="100" step="0.1" value={gm} onChange={(e) => setGm(e.target.value)}
                className="mt-1 block w-32 rounded-[10px] border border-line px-3 py-2 text-base font-normal" />
            </label>
            <button type="button" onClick={saveChoices} disabled={Boolean(busy)} className="btn-primary mt-4">Save and run again</button>
          </section>
        </>
      )}
    </div>
  );
}
