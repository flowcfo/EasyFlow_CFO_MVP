import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api } from '../utils/api.js';

const pad = (n) => String(n).padStart(2, '0');
const lastDay = (y, m) => new Date(y, m, 0).getDate(); // m is 1 to 12

function lastClosedMonth() {
  const d = new Date();
  const p = new Date(d.getFullYear(), d.getMonth() - 1, 1);
  return `${p.getFullYear()}-${pad(p.getMonth() + 1)}`;
}

/** Twelve months ending with `through` (YYYY-MM), in four pieces of three months. Big reports time out in one piece. */
export function quarters(through) {
  const [y, m] = through.split('-').map(Number);
  return [11, 8, 5, 2].map((back) => {
    const a = new Date(y, m - 1 - back, 1);
    const b = new Date(y, m - 1 - back + 2, 1);
    return {
      start: `${a.getFullYear()}-${pad(a.getMonth() + 1)}-01`,
      end: `${b.getFullYear()}-${pad(b.getMonth() + 1)}-${pad(lastDay(b.getFullYear(), b.getMonth() + 1))}`,
    };
  });
}

/**
 * CFO only. Reads a client's QuickBooks (never changes it) and opens it in the books sorter.
 * The sorter is a plain page in public/sorter, copied from "C:\Claude Work Folder\pnl-sorter". Change it there, run its tests, copy it here.
 */
export default function BooksSorter() {
  const { clientId } = useParams();
  const frame = useRef(null);
  const [status, setStatus] = useState(null);
  const [through, setThrough] = useState(lastClosedMonth);
  const [basis, setBasis] = useState('Accrual');
  const [step, setStep] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      setStatus(await api.get(`/quickbooks/${clientId}`));
      setError('');
    } catch (err) {
      setError(err.message || 'Could not check QuickBooks.');
    }
  }, [clientId]);

  useEffect(() => { load(); }, [load]);

  // Connecting happens in another tab. Look again when the CFO comes back to this one.
  const connected = Boolean(status?.connected);
  useEffect(() => {
    if (!status || connected) return undefined;
    window.addEventListener('focus', load);
    return () => window.removeEventListener('focus', load);
  }, [status, connected, load]);

  async function connect() {
    setError('');
    const tab = window.open('', '_blank'); // opened now, so the browser does not block it as a pop-up
    try {
      const { url } = await api.post(`/quickbooks/${clientId}/connect`, {});
      if (tab) tab.location.href = url;
      else window.location.href = url;
    } catch (err) {
      tab?.close();
      setError(err.message || 'Could not open QuickBooks.');
    }
  }

  async function disconnect() {
    if (!window.confirm('Disconnect this company from the portal? Nothing in QuickBooks changes.')) return;
    setError('');
    try {
      const { revoked } = await api.delete(`/quickbooks/${clientId}`);
      await load();
      if (!revoked) setError('The portal forgot this company, but QuickBooks did not confirm. Also remove EasyFlow CFO under Apps in QuickBooks.');
    } catch (err) {
      setError(err.message || 'Could not disconnect.');
    }
  }

  async function pull() {
    setError('');
    try {
      const parts = quarters(through);
      const reports = [];
      for (const [i, p] of parts.entries()) {
        setStep(`Reading months ${i * 3 + 1} to ${i * 3 + 3} of 12...`);
        // One at a time: QuickBooks limits how much can be asked for at once.
        // eslint-disable-next-line no-await-in-loop
        reports.push(await api.get(`/quickbooks/${clientId}/detail?${new URLSearchParams({ ...p, basis })}`));
      }
      setStep('Checking the total against QuickBooks...');
      const monthly = await api.get(`/quickbooks/${clientId}/monthly?${new URLSearchParams({ start: parts[0].start, end: parts[3].end, basis })}`);
      const open = frame.current?.contentWindow?.openQuickBooks;
      if (!open) throw new Error('The sorter is still loading. Try again in a moment.');
      open(status.company || 'QuickBooks company', reports, monthly);
      frame.current.scrollIntoView({ behavior: 'smooth' });
    } catch (err) {
      setError(err.message || 'QuickBooks could not be read.');
      load();
    } finally {
      setStep('');
    }
  }

  return (
    <div className="space-y-6">
      <section className="rounded-2xl bg-white p-6 shadow-card">
        <Link to="/partner/dashboard" className="text-sm font-semibold text-cobalt hover:underline">Back to clients</Link>
        <h1 className="mt-2 font-heading text-2xl font-bold text-navy">Sort the books</h1>
        <p className="mt-1 text-slate">The portal only reads QuickBooks. It never changes anything there.</p>
        <p className="mt-1 text-sm text-slate">
          Need help? <a className="text-cobalt hover:underline" href="mailto:nick@easyflowcfo.com">nick@easyflowcfo.com</a>
          {' '}| <a className="text-cobalt hover:underline" href="/terms.html" target="_blank" rel="noreferrer">Terms</a>
          {' '}| <a className="text-cobalt hover:underline" href="/privacy.html" target="_blank" rel="noreferrer">Privacy</a>
        </p>

        {!status && !error && <p className="mt-4 text-slate">Checking QuickBooks...</p>}
        {status && !status.configured && (
          <p className="mt-4 rounded-[10px] bg-cream px-3 py-2 text-ember">
            The QuickBooks app settings are not saved in the portal yet. You can still add a file below.
          </p>
        )}
        {status?.configured && !connected && (
          <div className="mt-4">
            {status.problem && <p className="mb-3 text-ember">{status.problem}</p>}
            <button type="button" onClick={connect} className="btn-primary">Connect QuickBooks</button>
            <p className="mt-2 text-sm text-slate">Sign in, then pick this client's company. You can also add a file below.</p>
          </div>
        )}
        {connected && (
          <div className="mt-4">
            <p className="text-navy">
              Connected to <b>{status.company || 'a QuickBooks company'}</b>{status.sandbox ? ' (Intuit test company)' : ''}.{' '}
              <button type="button" onClick={disconnect} className="font-semibold text-cobalt hover:underline">Disconnect</button>
            </p>
            {status.problem && <p className="mt-2 text-ember">{status.problem}</p>}
            <div className="mt-4 flex flex-wrap items-end gap-4">
              <label className="text-sm font-semibold text-navy">12 months through
                <input type="month" value={through} max={lastClosedMonth()} onChange={(e) => e.target.value && setThrough(e.target.value)}
                  className="mt-1 block rounded-[10px] border border-line px-3 py-2 text-base font-normal" />
              </label>
              <label className="text-sm font-semibold text-navy">Basis
                <select value={basis} onChange={(e) => setBasis(e.target.value)}
                  className="mt-1 block rounded-[10px] border border-line px-3 py-2 text-base font-normal">
                  <option value="Accrual">Accrual</option>
                  <option value="Cash">Cash</option>
                </select>
              </label>
              <button type="button" onClick={pull} disabled={Boolean(step)} className="btn-primary">
                {step ? 'Reading...' : 'Read the books'}
              </button>
            </div>
          </div>
        )}
        {step && <p role="status" className="mt-3 text-sm text-slate">{step}</p>}
        {error && <p role="alert" className="mt-3 rounded-[10px] bg-cream px-3 py-2 text-ember">{error}</p>}
      </section>

      <iframe ref={frame} src="/sorter/index.html" title="Books sorter" className="h-[85vh] w-full scroll-mt-40 rounded-2xl border-0" />
    </div>
  );
}
