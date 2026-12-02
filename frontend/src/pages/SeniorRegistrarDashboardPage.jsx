import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext.jsx';
import { PERMISSION_CODES } from '../config/roles.js';
import { getDashboardSummary } from '../services/dashboard.js';
import { getBatchesRecalls } from '../services/batchesRecalls.js';
import {
  decideMedicineRegistration,
  decideRegistrationStatusRequest,
  getMedicineRegistrations,
  getRegistrationStatusRequests,
} from '../services/medicineRegistrations.js';

const dateTimeFormatter = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});

function timestamp(value) {
  if (!value) return 0;
  const parsed = new Date(value).getTime();
  return Number.isNaN(parsed) ? 0 : parsed;
}

function formatDate(value) {
  const parsed = timestamp(value);
  return parsed ? dateTimeFormatter.format(parsed) : 'Date unavailable';
}

function formatWaiting(value) {
  const parsed = timestamp(value);
  if (!parsed) return 'Waiting time unavailable';
  const days = Math.floor(Math.max(0, Date.now() - parsed) / 86_400_000);
  if (days === 0) return 'Today';
  return `${days} day${days === 1 ? '' : 's'}`;
}

function waitingDays(value) {
  const parsed = timestamp(value);
  return parsed ? Math.floor(Math.max(0, Date.now() - parsed) / 86_400_000) : null;
}

function statusRequestLabel(status) {
  return {
    REGISTERED: 'Register medicine',
    SUSPENDED: 'Suspend registration',
    REVOKED: 'Revoke registration',
  }[status] || `Change to ${String(status || '').toLowerCase()}`;
}

function buildApprovalQueue(applications, statusRequests, userId) {
  const applicationItems = applications
    .filter((application) => application.status === 'EVALUATED')
    .map((application) => ({
      id: application.id,
      type: 'application',
      title: application.product_name,
      reference: application.application_number,
      change: application.evaluation_outcome === 'RECOMMEND_REJECTION'
        ? 'Recommendation to reject'
        : 'Recommendation to approve',
      requester: application.submitted_by_name,
      reviewer: application.evaluated_by_name,
      reason: application.evaluation_findings,
      date: application.evaluated_at,
      currentStatus: application.registration_status,
      evaluationOutcome: application.evaluation_outcome,
      canDecide: Boolean(userId && application.evaluated_by_id) &&
        String(application.evaluated_by_id) !== String(userId),
    }));
  const statusItems = statusRequests
    .filter((request) => request.decision === 'PENDING')
    .map((request) => ({
      id: request.id,
      type: 'status-request',
      title: request.product_name,
      reference: request.registration_number,
      change: statusRequestLabel(request.requested_status),
      requester: request.requested_by_name,
      reason: request.reason,
      date: request.requested_at,
      requestedStatus: request.requested_status,
      currentStatus: request.current_status,
      canDecide: Boolean(userId && request.requested_by_id) &&
        String(request.requested_by_id) !== String(userId),
    }));

  return [...applicationItems, ...statusItems]
    .sort((left, right) => timestamp(left.date) - timestamp(right.date));
}

function buildRecentDecisions(applications, statusRequests) {
  const applicationDecisions = applications
    .filter((application) => ['APPROVED', 'REJECTED'].includes(application.status))
    .map((application) => ({
      id: `application-${application.id}`,
      date: application.decided_at,
      result: application.status === 'APPROVED' ? 'Approved registration' : 'Rejected registration',
      item: application.product_name,
      reference: application.application_number,
      requestedBy: application.submitted_by_name,
      decidedBy: application.decided_by_name,
    }));
  const statusDecisions = statusRequests
    .filter((request) => ['APPROVED', 'REJECTED'].includes(request.decision))
    .map((request) => ({
      id: `status-${request.id}`,
      date: request.decided_at,
      result: request.decision === 'APPROVED'
        ? `Approved: ${statusRequestLabel(request.requested_status).toLowerCase()}`
        : `Declined: ${statusRequestLabel(request.requested_status).toLowerCase()}`,
      item: request.product_name,
      reference: request.registration_number,
      requestedBy: request.requested_by_name,
      decidedBy: request.decided_by_name,
    }));

  return [...applicationDecisions, ...statusDecisions]
    .sort((left, right) => timestamp(right.date) - timestamp(left.date))
    .slice(0, 5);
}

function ApprovalReviewDialog({ approval, busy, error, onClose, onSubmit }) {
  const recommendedDecision = approval.type === 'application' &&
    approval.evaluationOutcome === 'RECOMMEND_REJECTION' ? 'REJECT' : 'APPROVE';
  const [decision, setDecision] = useState(recommendedDecision);
  const [reason, setReason] = useState('');
  const [registrationNumber, setRegistrationNumber] = useState('');
  const statusChange = approval.type === 'application'
    ? `Pending application to ${decision === 'APPROVE' ? 'Approved' : 'Rejected'}`
    : decision === 'APPROVE'
      ? `${approval.currentStatus || 'Current status'} to ${approval.requestedStatus}`
      : `${approval.currentStatus || 'Current status'} (unchanged)`;

  function submit(event) {
    event.preventDefault();
    onSubmit({ decision, reason, registrationNumber });
  }

  return (
    <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-ink/50 p-4" role="presentation">
      <section
        aria-labelledby="approval-dialog-title"
        aria-modal="true"
        className="my-auto w-full max-w-2xl rounded-2xl bg-white p-6 shadow-2xl sm:p-8"
        role="dialog"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <p className="text-xs font-bold uppercase tracking-[0.16em] text-teal">Approval review</p>
            <h2 className="mt-2 text-xl font-semibold text-ink" id="approval-dialog-title">{approval.title}</h2>
            <p className="mt-1 text-sm text-slate-500">{approval.reference} · {approval.change}</p>
          </div>
          <button className="button-secondary shrink-0" disabled={busy} onClick={onClose} type="button">Close</button>
        </div>

        <dl className="mt-6 grid gap-4 rounded-xl bg-mist p-4 sm:grid-cols-2">
          <div>
            <dt className="text-xs font-bold uppercase tracking-wide text-slate-500">Requested by</dt>
            <dd className="mt-1 text-sm font-medium text-ink">{approval.requester || 'Staff account'}</dd>
          </div>
          {approval.reviewer && (
            <div>
              <dt className="text-xs font-bold uppercase tracking-wide text-slate-500">Evaluated by</dt>
              <dd className="mt-1 text-sm font-medium text-ink">{approval.reviewer}</dd>
            </div>
          )}
          <div>
            <dt className="text-xs font-bold uppercase tracking-wide text-slate-500">Submitted</dt>
            <dd className="mt-1 text-sm font-medium text-ink">{formatDate(approval.date)}</dd>
          </div>
          <div>
            <dt className="text-xs font-bold uppercase tracking-wide text-slate-500">Status change</dt>
            <dd className="mt-1 text-sm font-medium text-ink">{statusChange}</dd>
          </div>
          <div className="sm:col-span-2">
            <dt className="text-xs font-bold uppercase tracking-wide text-slate-500">Reason or evaluation findings</dt>
            <dd className="mt-1 whitespace-pre-wrap text-sm leading-6 text-slate-700">
              {approval.reason || 'No reason was recorded with this request.'}
            </dd>
          </div>
        </dl>

        <form className="mt-6 space-y-5" onSubmit={submit}>
          {error && (
            <p className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800" role="alert">
              {error}
            </p>
          )}
          <fieldset>
            <legend className="text-sm font-semibold text-ink">Your decision</legend>
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {[
                ['APPROVE', approval.type === 'application' ? 'Approve' : 'Approve change'],
                ['REJECT', 'Decline'],
              ].map(([value, label]) => (
                <label
                  className={`flex cursor-pointer items-center gap-3 rounded-xl border p-4 text-sm font-semibold ${
                    decision === value ? 'border-teal bg-teal/5 text-ink' : 'border-slate-200 text-slate-700'
                  }`}
                  key={value}
                >
                  <input
                    checked={decision === value}
                    className="h-4 w-4 accent-teal"
                    name="decision"
                    onChange={() => setDecision(value)}
                    type="radio"
                    value={value}
                  />
                  {label}
                </label>
              ))}
            </div>
          </fieldset>

          {approval.type === 'application' && decision === 'APPROVE' && (
            <label className="block text-sm font-semibold text-slate-700">
              Registration number
              <input
                autoComplete="off"
                className="field mt-2"
                onChange={(event) => setRegistrationNumber(event.target.value)}
                required
                value={registrationNumber}
              />
            </label>
          )}

          <label className="block text-sm font-semibold text-slate-700">
            Reason for your decision
            <textarea
              className="field mt-2 min-h-28"
              onChange={(event) => setReason(event.target.value)}
              required
              value={reason}
            />
          </label>

          <div className="flex flex-wrap justify-end gap-3">
            <button className="button-secondary" disabled={busy} onClick={onClose} type="button">Cancel</button>
            <button className="button-primary" disabled={busy} type="submit">
              {busy ? 'Recording decision...' : 'Record decision'}
            </button>
          </div>
        </form>

        <p className="mt-5 border-t border-slate-100 pt-4 text-xs leading-5 text-slate-500">
          The system records who requested and decided this change, the reason, and the decision time. You cannot decide a request you evaluated or submitted.
        </p>
      </section>
    </div>
  );
}

export default function SeniorRegistrarDashboardPage() {
  const { user, idleTimeoutMinutes, signOut } = useAuth();
  const navigate = useNavigate();
  const [menuOpen, setMenuOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [approval, setApproval] = useState(null);
  const [approvalError, setApprovalError] = useState('');
  const [summary, setSummary] = useState(null);
  const [applications, setApplications] = useState([]);
  const [statusRequests, setStatusRequests] = useState([]);
  const [recalls, setRecalls] = useState([]);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [nextSummary, nextApplications, nextStatusRequests, nextRecallData] = await Promise.all([
        getDashboardSummary(),
        getMedicineRegistrations(),
        getRegistrationStatusRequests(),
        getBatchesRecalls(),
      ]);
      setSummary(nextSummary);
      setApplications(nextApplications);
      setStatusRequests(nextStatusRequests);
      setRecalls(nextRecallData.recalls || []);
    } catch (requestError) {
      setError(requestError.message || 'The dashboard could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const permissions = user.permissions || [];
  const approvalQueue = useMemo(
    () => buildApprovalQueue(applications, statusRequests, user.id),
    [applications, statusRequests, user.id],
  );
  const recentDecisions = useMemo(
    () => buildRecentDecisions(applications, statusRequests),
    [applications, statusRequests],
  );
  const activeRecallRecords = recalls
    .filter((recall) => recall.status === 'ACTIVE')
    .sort((left, right) => timestamp(right.issued_at) - timestamp(left.issued_at));
  const activeRecalls = activeRecallRecords.slice(0, 3);
  const overdueApprovalCount = approvalQueue.filter((item) => (waitingDays(item.date) || 0) > 3).length;
  const recallClasses = ['I', 'II', 'III'].map((recallClass) => ({
    label: `Class ${recallClass}`,
    count: activeRecallRecords.filter((recall) => String(recall.recall_class).toUpperCase() === recallClass).length,
  }));
  const registrationStatuses = [
    { label: 'Registered', value: summary?.registered ?? 0, color: 'bg-teal' },
    { label: 'Expired', value: summary?.expired ?? 0, color: 'bg-slate-400' },
    { label: 'Pending', value: summary?.pending ?? 0, color: 'bg-amber-500' },
    { label: 'Suspended', value: summary?.suspended ?? 0, color: 'bg-ink' },
    { label: 'Revoked', value: summary?.revoked ?? 0, color: 'bg-red-600' },
  ];
  const registrationTotal = registrationStatuses.reduce((total, status) => total + Number(status.value), 0);

  async function handleSignOut() {
    setError('');
    setSigningOut(true);
    try {
      await signOut();
      navigate('/login', { replace: true });
    } catch (signOutError) {
      setError(signOutError.message || 'Sign out failed.');
    } finally {
      setSigningOut(false);
    }
  }

  async function recordDecision(decisionData) {
    setBusy(true);
    setApprovalError('');
    setMessage('');
    try {
      if (approval.type === 'application') {
        await decideMedicineRegistration(approval.id, decisionData);
      } else {
        await decideRegistrationStatusRequest(approval.id, {
          decision: decisionData.decision,
          reason: decisionData.reason,
        });
      }
      setApproval(null);
      setMessage('Your decision was recorded.');
      await loadDashboard();
    } catch (requestError) {
      setApprovalError(requestError.message || 'The decision could not be recorded.');
    } finally {
      setBusy(false);
    }
  }

  function openApproval(item) {
    setError('');
    setApprovalError('');
    setMessage('');
    setApproval(item);
  }

  const firstName = user.name.trim().split(/\s+/)[0];
  const displayRole = user.roleLabel || user.roleCode || user.role;
  const mayManageRegistration = permissions.includes(PERMISSION_CODES.MANAGE_REGISTRATION);
  const mayManageRecalls = permissions.includes(PERMISSION_CODES.MANAGE_RECALLS);

  return (
    <div className="min-h-screen bg-mist text-ink">
      {menuOpen && (
        <button
          aria-label="Close navigation"
          className="fixed inset-0 z-30 bg-ink/30 lg:hidden"
          onClick={() => setMenuOpen(false)}
          type="button"
        />
      )}
      <aside className={`fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-slate-200 bg-white px-5 py-7 shadow-xl transition-transform lg:translate-x-0 ${
        menuOpen ? 'translate-x-0' : '-translate-x-full'
      }`}>
        <Link aria-label="eNMRIS dashboard" className="grid place-items-center" to="/dashboard">
          <img alt="eNMRIS" className="h-24 w-full rounded-xl object-contain" src="/logo.jpg" />
        </Link>
        <p className="mb-2 mt-8 px-3 text-xs font-bold uppercase tracking-[0.14em] text-slate-500">Overview</p>
        <nav aria-label="Overview navigation" className="space-y-1">
          <a aria-current="page" className="side-nav-link bg-teal/10 font-semibold text-teal" href="#top" onClick={() => setMenuOpen(false)}>Dashboard</a>
        </nav>
        <p className="mb-2 mt-7 px-3 text-xs font-bold uppercase tracking-[0.14em] text-slate-500">Decisions</p>
        <nav aria-label="Decisions navigation" className="space-y-1">
          <a className="side-nav-link justify-between" href="#approvals" onClick={() => setMenuOpen(false)}>
            <span>Approvals</span>
            <span aria-label={`${approvalQueue.length} approvals`} className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-900">
              {loading ? '…' : approvalQueue.length}
            </span>
          </a>
          <a className="side-nav-link" href="#recent-decisions" onClick={() => setMenuOpen(false)}>Decision history</a>
        </nav>
        {(mayManageRegistration || mayManageRecalls) && (
          <>
            <p className="mb-2 mt-7 px-3 text-xs font-bold uppercase tracking-[0.14em] text-slate-500">Register</p>
            <nav aria-label="Register navigation" className="space-y-1">
              {mayManageRegistration && (
                <Link className="side-nav-link" onClick={() => setMenuOpen(false)} to="/registry-search">Medicines register</Link>
              )}
              {mayManageRecalls && (
                <Link className="side-nav-link" onClick={() => setMenuOpen(false)} to="/batches-recalls">Batches and recalls</Link>
              )}
            </nav>
          </>
        )}
        <div className="mt-auto border-t border-slate-200 pt-4">
          <Link className="side-nav-link" onClick={() => setMenuOpen(false)} to="/my-account">My account</Link>
          <button className="side-nav-link w-full text-left" disabled={signingOut} onClick={handleSignOut} type="button">
            {signingOut ? 'Signing out...' : 'Sign out'}
          </button>
        </div>
      </aside>

      <div className="min-h-screen lg:ml-64">
        <header className="sticky top-0 z-20 border-b border-slate-200 bg-white">
          <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-5 py-4 sm:px-8">
            <button
              aria-label={menuOpen ? 'Close navigation' : 'Open navigation'}
              className="button-secondary lg:hidden"
              onClick={() => setMenuOpen((open) => !open)}
              type="button"
            >
              Menu
            </button>
            <div className="ml-auto flex items-center gap-3">
              <span className="hidden text-right text-xs text-slate-500 sm:block">Idle timeout: {idleTimeoutMinutes} minutes</span>
              <div aria-label={`Signed in as ${user.name}`} className="grid h-10 w-10 place-items-center rounded-full bg-teal/10 font-bold text-teal">
                {firstName.charAt(0).toUpperCase()}
              </div>
            </div>
          </div>
        </header>

        <main className="mx-auto max-w-7xl px-5 py-8 sm:px-8 lg:px-10 lg:py-10" id="top">
          <div className="flex flex-wrap items-end justify-between gap-5">
            <div className="max-w-3xl">
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-teal">Regulatory oversight</p>
              <h1 className="mt-3 text-3xl font-semibold leading-[1.1] tracking-tight text-ink sm:text-[40px]">Good to see you, {firstName}.</h1>
              <p className="mt-3 text-sm leading-6 text-slate-600 sm:text-base">
                Review evaluated applications and registration changes. A request you submitted or evaluated needs another approver.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-2 rounded-full border border-teal/20 bg-teal/5 px-4 py-2 text-sm font-medium text-teal">
                <span className="h-2 w-2 rounded-full bg-teal" />
                Signed in · {displayRole}
              </span>
              <a className="button-primary" href="#approvals">Review approvals</a>
            </div>
          </div>

          {error && (
            <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800" role="alert">
              <span>{error}</span>
              <button className="font-semibold underline" onClick={loadDashboard} type="button">Retry</button>
            </div>
          )}
          {message && (
            <p className="mt-5 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800" role="status">
              {message}
            </p>
          )}

          <section aria-label="Summary" className="mt-8 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {[
              {
                label: 'Awaiting your approval',
                value: loading ? '...' : approvalQueue.length,
                detail: overdueApprovalCount
                  ? `${overdueApprovalCount} waiting more than 3 days`
                  : 'No approvals waiting more than 3 days',
              },
              {
                label: 'Active recalls',
                value: loading ? '...' : summary?.active_recalls ?? 0,
                detail: recallClasses.map(({ label, count }) => `${label}: ${count}`).join(' · '),
              },
              {
                label: 'Registered medicines',
                value: loading ? '...' : summary?.registered ?? 0,
                detail: `${summary?.products ?? 0} products in the register`,
              },
              {
                label: 'Expiring in 90 days',
                value: loading ? '...' : summary?.expiring_soon ?? 0,
                detail: 'Registered medicines due for renewal',
              },
            ].map((stat) => (
              <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm" key={stat.label}>
                <p className="text-xs font-bold uppercase tracking-[0.12em] text-slate-500">{stat.label}</p>
                <p className="mt-3 text-3xl font-semibold tracking-tight text-ink">{stat.value}</p>
                <p className="mt-1 text-sm text-slate-600">{stat.detail}</p>
              </article>
            ))}
          </section>

          <section aria-labelledby="approval-queue-title" className="mt-7 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm" id="approvals">
            <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-5 sm:px-6">
              <div>
                <h2 className="text-lg font-semibold text-ink" id="approval-queue-title">Waiting for your approval</h2>
                <p className="mt-1 text-sm text-slate-500">Final decisions for evaluated applications and requested status changes.</p>
              </div>
              {mayManageRegistration && (
                <Link className="text-sm font-semibold text-teal hover:underline" to="/medicine-registrations">Open applications</Link>
              )}
            </div>
            {loading ? (
              <p className="border-t border-slate-100 px-5 py-8 text-sm text-slate-500 sm:px-6" role="status">Loading approval queue...</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[1000px] text-left text-sm">
                  <thead className="border-y border-slate-100 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-5 py-3 font-semibold">Change</th>
                      <th className="px-5 py-3 font-semibold">Medicine or batch</th>
                      <th className="px-5 py-3 font-semibold">Requested by</th>
                      <th className="px-5 py-3 font-semibold">Reason given</th>
                      <th className="px-5 py-3 font-semibold">Waiting</th>
                      <th className="px-5 py-3 text-right font-semibold">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {approvalQueue.map((item) => (
                      <tr className={!item.canDecide ? 'bg-slate-50' : ''} key={`${item.type}-${item.id}`}>
                        <td className="px-5 py-4">
                          <span className="inline-flex rounded-full bg-amber-50 px-3 py-1 text-xs font-semibold text-amber-800">{item.change}</span>
                        </td>
                        <td className="px-5 py-4 font-semibold text-ink">
                          {item.title}
                          <span className="block text-xs font-normal text-slate-500">{item.reference}</span>
                        </td>
                        <td className="px-5 py-4 text-slate-600">
                          {item.requester || 'Staff account'}
                          {item.reviewer && <span className="block text-xs text-slate-500">Evaluated by {item.reviewer}</span>}
                        </td>
                        <td className="max-w-xs px-5 py-4 text-slate-600">{item.reason || 'No reason recorded'}</td>
                        <td className="whitespace-nowrap px-5 py-4 text-slate-600">{formatWaiting(item.date)}</td>
                        <td className="px-5 py-4 text-right">
                          {item.canDecide ? (
                            <button className="button-primary" onClick={() => openApproval(item)} type="button">Review</button>
                          ) : (
                            <button className="button-secondary" disabled type="button">Needs another approver</button>
                          )}
                        </td>
                      </tr>
                    ))}
                    {!approvalQueue.length && (
                      <tr>
                        <td className="px-5 py-10 text-center text-slate-500" colSpan="6">No approvals are waiting for your decision.</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section aria-label="Regulatory activity" className="mt-7 grid gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(260px,1fr)]">
            <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h2 className="text-lg font-semibold text-ink">Active recalls</h2>
                  <p className="mt-1 text-sm text-slate-500">Current recall notices and affected batches.</p>
                </div>
                {mayManageRecalls && (
                  <Link className="text-sm font-semibold text-teal hover:underline" to="/batches-recalls">Open all recalls</Link>
                )}
              </div>
              {loading ? (
                <p className="mt-5 text-sm text-slate-500" role="status">Loading recall activity...</p>
              ) : (
                <div className="mt-4 divide-y divide-slate-100">
                  {activeRecalls.map((recall) => (
                    <div className="flex flex-wrap items-start gap-3 py-4 first:pt-0 last:pb-0" key={recall.id}>
                      <span className="rounded-full bg-rose-50 px-3 py-1 text-xs font-bold text-rose-800">
                        Class {recall.recall_class}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="font-semibold text-ink">{recall.batch_codes || 'Batch details unavailable'}</p>
                        <p className="mt-1 text-sm text-slate-600">{recall.reason}</p>
                      </div>
                      <time className="text-xs text-slate-500">{formatDate(recall.issued_at)}</time>
                    </div>
                  ))}
                  {!activeRecalls.length && (
                    <p className="border-t border-slate-100 py-6 text-sm text-slate-500">There are no active recalls.</p>
                  )}
                </div>
              )}
            </article>
            <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
              <div className="flex items-center justify-between gap-3">
                <h2 className="text-lg font-semibold text-ink">Registration status</h2>
                <Link className="text-sm font-semibold text-teal hover:underline" to="/registry-search">Open register</Link>
              </div>
              {loading ? (
                <p className="mt-5 text-sm text-slate-500" role="status">Loading registration status...</p>
              ) : (
                <>
                  <div
                    aria-label="Registration status distribution"
                    className="mt-5 flex h-3 overflow-hidden rounded-full bg-slate-100"
                    role="img"
                  >
                    {registrationStatuses.filter((status) => status.value > 0).map((status) => (
                      <span
                        className={status.color}
                        key={status.label}
                        style={{ width: `${(status.value / registrationTotal) * 100}%` }}
                      />
                    ))}
                  </div>
                  <dl className="mt-4 divide-y divide-slate-100">
                    {registrationStatuses.map((status) => (
                      <div className="flex items-center justify-between gap-3 py-2.5" key={status.label}>
                        <dt className="flex items-center gap-2 text-sm text-slate-700">
                          <span aria-hidden="true" className={`h-2.5 w-2.5 rounded-sm ${status.color}`} />
                          {status.label}
                        </dt>
                        <dd className="text-sm font-semibold text-ink">{status.value}</dd>
                      </div>
                    ))}
                  </dl>
                  <p className="mt-3 text-xs leading-5 text-slate-500">Expired registrations are listed separately from active registrations.</p>
                </>
              )}
            </article>
          </section>

          <section aria-labelledby="recent-decisions-title" className="mt-7 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm" id="recent-decisions">
            <div className="px-5 py-5 sm:px-6">
              <h2 className="text-lg font-semibold text-ink" id="recent-decisions-title">Recent decisions</h2>
              <p className="mt-1 text-sm text-slate-500">Recorded regulatory decisions with their requesters and decision-makers.</p>
            </div>
            {loading ? (
              <p className="border-t border-slate-100 px-5 py-8 text-sm text-slate-500 sm:px-6" role="status">Loading decision history...</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[680px] text-left text-sm">
                  <thead className="border-y border-slate-100 bg-slate-50 text-xs uppercase tracking-wide text-slate-500">
                    <tr>
                      <th className="px-5 py-3 font-semibold">When</th>
                      <th className="px-5 py-3 font-semibold">Decision</th>
                      <th className="px-5 py-3 font-semibold">Medicine</th>
                      <th className="px-5 py-3 font-semibold">Requested by</th>
                      <th className="px-5 py-3 font-semibold">Decided by</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {recentDecisions.map((item) => (
                      <tr key={item.id}>
                        <td className="whitespace-nowrap px-5 py-4 text-slate-500">{formatDate(item.date)}</td>
                        <td className="px-5 py-4 font-semibold text-ink">{item.result}</td>
                        <td className="px-5 py-4">{item.item}<span className="block text-xs text-slate-500">{item.reference}</span></td>
                        <td className="px-5 py-4 text-slate-600">{item.requestedBy || 'Staff account'}</td>
                        <td className="px-5 py-4 text-slate-600">{item.decidedBy || 'Staff account'}</td>
                      </tr>
                    ))}
                    {!recentDecisions.length && (
                      <tr>
                        <td className="px-5 py-8 text-center text-slate-500" colSpan="5">No decisions have been recorded yet.</td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <footer className="mt-8 flex flex-wrap justify-between gap-3 text-xs text-slate-500">
            <span id="account">{user.name} · {displayRole}</span>
            <span>Medicines Regulatory Authority · Eswatini</span>
          </footer>
        </main>
      </div>

      {approval && (
        <ApprovalReviewDialog
          approval={approval}
          busy={busy}
          error={approvalError}
          onClose={() => {
            setApproval(null);
            setApprovalError('');
          }}
          onSubmit={recordDecision}
        />
      )}
    </div>
  );
}
