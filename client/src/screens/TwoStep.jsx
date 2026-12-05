import { useEffect, useRef, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { useAuth } from '../hooks/useAuth.js';
import { api } from '../utils/api.js';
import AuthLayout, { SUPPORT_EMAIL } from '../components/AuthLayout.jsx';
import { needsCode } from '../components/ProtectedRoute.jsx';

/**
 * The second step of signing in for CFO accounts: a 6-digit code from an authenticator app.
 * First time: scan a QR code, then enter a code to confirm. After that: just the code.
 */
/** Supabase sends the QR code as SVG markup; an <img> needs it as a data link. */
const qrSrc = (qr) => (!qr ? '' : qr.startsWith('data:') ? qr : `data:image/svg+xml;charset=utf-8,${encodeURIComponent(qr)}`);

export default function TwoStep() {
  const navigate = useNavigate();
  const { user, loading, finishTwoStep, logout } = useAuth();
  const [setup, setSetup] = useState(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [stay, setStay] = useState(false);
  const started = useRef(false);

  const firstTime = !!user && needsCode(user) && !user.two_step.enrolled;

  useEffect(() => {
    if (!firstTime || started.current) return;
    started.current = true;
    api.post('/auth/two-step/setup', {})
      .then(setSetup)
      .catch((err) => setError(err.message || 'Could not start the setup. Refresh the page to try again.'));
  }, [firstTime]);

  if (loading) {
    return (
      <div className="min-h-screen bg-offwhite flex items-center justify-center">
        <div className="skeleton w-16 h-16 rounded-full" />
      </div>
    );
  }
  if (!user) return <Navigate to="/login" replace />;
  if (!needsCode(user)) return <Navigate to={user.user_type === 'partner' ? '/partner/dashboard' : '/app/game-plan'} replace />;

  async function handleSubmit(e) {
    e.preventDefault();
    if (!/^\d{6}$/.test(code.replace(/\s/g, ''))) {
      setError('Enter the 6-digit code from your authenticator app.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      const session = await api.post('/auth/two-step/check', { code, ...(firstTime && setup ? { factor_id: setup.factor_id } : {}) });
      const me = await finishTwoStep(session, stay);
      navigate(me.user_type === 'partner' ? '/partner/dashboard' : '/app/game-plan', { replace: true });
    } catch (err) {
      setError(err.message || 'That code did not work. Try the newest one.');
      setCode('');
    } finally {
      setBusy(false);
    }
  }

  function signOut() {
    logout();
    navigate('/login', { replace: true });
  }

  return (
    <AuthLayout showContactLink={false}>
      <div className="mb-6 flex flex-col items-center">
        <img src="/easyflow-cfo-logo.png" alt="EasyFlow CFO" className="h-14 w-auto" />
      </div>

      <div className="text-center mb-6">
        <h2 className="font-sora text-xl font-bold text-navy">
          {firstTime ? 'Set up two-step sign-in' : 'Enter your code'}
        </h2>
        <p className="font-mulish text-sm text-slate mt-1">
          {firstTime
            ? 'Your account opens client books, so it needs a code from your phone as well as your password.'
            : 'Open your authenticator app and enter the 6-digit code for EasyFlow CFO.'}
        </p>
      </div>

      {firstTime && (
        <ol className="mb-6 space-y-3 font-mulish text-sm text-navy list-decimal pl-5">
          <li>
            On your phone, open an authenticator app such as Google Authenticator or Microsoft Authenticator.
          </li>
          <li>
            Add an account and scan this code.
            <div className="mt-3 flex justify-center">
              {setup?.qr_code ? (
                <img src={qrSrc(setup.qr_code)} alt="QR code for your authenticator app" className="h-44 w-44 rounded-lg border border-stone/30 bg-white p-2" />
              ) : (
                <div className="skeleton h-44 w-44 rounded-lg" />
              )}
            </div>
            {setup?.secret && (
              <p className="mt-2 text-xs text-slate text-center break-all">
                Can't scan? Type this key instead: <span className="font-semibold text-navy">{setup.secret}</span>
              </p>
            )}
          </li>
          <li>Enter the 6-digit code the app shows.</li>
        </ol>
      )}

      <form onSubmit={handleSubmit} className="space-y-4">
        <div>
          <label htmlFor="two-step-code" className="block font-mulish text-xs font-semibold text-navy mb-1">
            6-digit code
          </label>
          <input
            id="two-step-code"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={7}
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/[^\d ]/g, ''))}
            autoFocus
            className="w-full bg-white text-navy font-mulish text-lg tracking-[0.3em] text-center rounded-lg py-2.5 px-3 outline-none border border-stone/40 focus:border-navy focus:ring-2 focus:ring-navy/10 transition"
          />
        </div>

        <label className="flex items-start gap-2 font-mulish text-sm text-navy cursor-pointer select-none">
          <input
            type="checkbox"
            checked={stay}
            onChange={(e) => setStay(e.target.checked)}
            className="mt-0.5 h-4 w-4 rounded border-stone/40 accent-navy"
          />
          <span>
            Keep me signed in on this computer for 30 days
            <span className="block text-xs text-slate">Only tick this on your own computer.</span>
          </span>
        </label>

        {error && (
          <p className="font-mulish text-sm text-red-600 bg-red-50 border border-red-100 rounded-md py-2 px-3">
            {error}
          </p>
        )}

        <button type="submit" disabled={busy || (firstTime && !setup)} className="btn-primary w-full">
          {busy ? 'Checking...' : firstTime ? 'Turn on two-step sign-in' : 'Continue'}
        </button>
      </form>

      <hr className="my-6 border-stone/20" />

      <p className="font-mulish text-xs text-slate text-center">
        Lost your phone?{' '}
        <a href={`mailto:${SUPPORT_EMAIL}?subject=Two-step%20sign-in%20help`} className="text-navy font-semibold hover:underline">
          Email {SUPPORT_EMAIL}
        </a>
        {' '}·{' '}
        <button type="button" onClick={signOut} className="text-navy font-semibold hover:underline">
          Sign out
        </button>
      </p>
    </AuthLayout>
  );
}
