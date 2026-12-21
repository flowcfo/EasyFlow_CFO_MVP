import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../utils/api.js';
import InviteResult from './InviteResult.jsx';

export default function ClientCard({ client }) {
  const navigate = useNavigate();
  const [invite, setInvite] = useState(null);
  const [inviteError, setInviteError] = useState('');
  const [loadingLink, setLoadingLink] = useState(false);
  const [workbook, setWorkbook] = useState(client.workbook || null);
  const [makingWorkbook, setMakingWorkbook] = useState(false);
  const [workbookError, setWorkbookError] = useState('');

  const lastActivity = client.last_activity
    ? new Date(client.last_activity).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })
    : 'None yet';
  const pending = client.status === 'pending';

  async function getLink(e) {
    e.stopPropagation();
    setLoadingLink(true);
    setInviteError('');
    try {
      const data = await api.post(`/partner/clients/${client.id}/invite-link`, { mode: 'email' });
      setInvite(data);
    } catch (err) {
      setInviteError(err.message || 'Could not resend the invite.');
    } finally {
      setLoadingLink(false);
    }
  }

  async function createWorkbook(e) {
    e.stopPropagation();
    setMakingWorkbook(true);
    setWorkbookError('');
    try {
      const data = await api.post(`/partner/clients/${client.id}/workbook`, {});
      setWorkbook(data.workbook);
    } catch (err) {
      setWorkbookError(err.message || 'Could not create the workbook.');
    } finally {
      setMakingWorkbook(false);
    }
  }

  return (
    <>
      <div
        role="button"
        tabIndex={0}
        onClick={() => navigate(`/partner/client/${client.client_user_id}/game-plan`)}
        onKeyDown={(e) => { if (e.key === 'Enter') navigate(`/partner/client/${client.client_user_id}/game-plan`); }}
        className="cursor-pointer rounded-2xl bg-white p-5 shadow-card ring-1 ring-transparent transition hover:ring-cobalt"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <h3 className="truncate font-heading text-lg font-bold text-navy">
              {client.business_name || client.client_name}
            </h3>
            {client.business_name && client.client_name && (
              <p className="truncate text-[15px] text-slate">{client.client_name}</p>
            )}
          </div>
          {pending && (
            <span className="flex-none rounded-full bg-cream px-3 py-1 text-sm font-bold text-ember ring-1 ring-inset ring-[#F6D9BF]">
              Invite pending
            </span>
          )}
          {client.no_login && (
            <span className="flex-none rounded-full bg-offwhite px-3 py-1 text-sm font-bold text-navy ring-1 ring-inset ring-line" title="Only you see this client. They have no login.">
              No login
            </span>
          )}
        </div>
        <div className="mt-4 flex items-end justify-between gap-3 text-sm text-slate">
          <span>Last update: <b className="text-navy">{lastActivity}</b></span>
          {pending && (
            <button type="button" onClick={getLink} disabled={loadingLink}
              className="font-semibold text-cobalt hover:underline disabled:opacity-50">
              {loadingLink ? 'Sending...' : 'Resend invite'}
            </button>
          )}
        </div>
        <div className="mt-3 flex items-center justify-between gap-3 border-t border-line pt-3 text-sm text-slate">
          {workbook ? (
            <>
              <span>Workbook: <b className="text-navy">ready</b></span>
              {workbook.web_url && (
                <a href={workbook.web_url} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()}
                  className="font-semibold text-cobalt hover:underline">
                  Open in Excel
                </a>
              )}
            </>
          ) : (
            <>
              <span>Workbook: <b className="text-ember">not created</b></span>
              <button type="button" onClick={createWorkbook} disabled={makingWorkbook}
                className="font-semibold text-cobalt hover:underline disabled:opacity-50">
                {makingWorkbook ? 'Creating...' : 'Create workbook'}
              </button>
            </>
          )}
        </div>
        <div className="mt-3 flex items-center justify-between gap-3 border-t border-line pt-3 text-sm text-slate">
          <span>Books</span>
          <button type="button" onClick={(e) => { e.stopPropagation(); navigate(`/partner/books/${client.client_user_id}`); }}
            onKeyDown={(e) => e.stopPropagation()} className="font-semibold text-cobalt hover:underline">
            Sort the books
          </button>
        </div>
        <div className="mt-2 flex items-center justify-between gap-3 text-sm text-slate">
          <span>Marketing</span>
          <button type="button" onClick={(e) => { e.stopPropagation(); navigate(`/partner/marketing/${client.client_user_id}`); }}
            onKeyDown={(e) => e.stopPropagation()} className="font-semibold text-cobalt hover:underline">
            Marketing to cash
          </button>
        </div>
        {workbookError && <p className="mt-2 text-sm text-ember">{workbookError}</p>}
        {inviteError && <p className="mt-2 text-sm text-ember">{inviteError}</p>}
      </div>

      {invite && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-navy/50 p-4" role="dialog" aria-modal="true"
             onClick={() => setInvite(null)}>
          <div className="w-full max-w-md rounded-[18px] bg-white p-6 text-navy shadow-card sm:p-8" onClick={(e) => e.stopPropagation()}>
            <p className="eyebrow text-ember">Invite resent</p>
            <h2 className="mb-4 mt-1 font-heading text-xl font-bold">{invite.client_name || 'Your client'}</h2>
            <InviteResult result={invite} clientRecordId={client.id} />
            <button type="button" onClick={() => setInvite(null)} className="btn-ghost mt-6 w-full text-center">Done</button>
          </div>
        </div>
      )}
    </>
  );
}
