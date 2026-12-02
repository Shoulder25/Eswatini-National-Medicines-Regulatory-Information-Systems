import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext.jsx';
import { PERMISSION_CODES } from '../config/roles.js';
import { getMedicineRegistrations, getRegistrationStatusRequests } from '../services/medicineRegistrations.js';
import { buildRecentDecisions } from '../utils/regulatoryDecisions.js';

const dateTimeFormatter = new Intl.DateTimeFormat(undefined, {
  dateStyle: 'medium',
  timeStyle: 'short',
});

function formatDate(value) {
  const parsed = value ? new Date(value).getTime() : 0;
  return parsed && !Number.isNaN(parsed) ? dateTimeFormatter.format(parsed) : 'Date unavailable';
}

export default function DecisionHistoryPage() {
  const { user, idleTimeoutMinutes, signOut } = useAuth();
  const permissions = user.permissions || [];
  const mayViewHistory = permissions.includes(PERMISSION_CODES.APPROVE_REGULATORY_DECISIONS);
  const mayManageRegistration = permissions.includes(PERMISSION_CODES.MANAGE_REGISTRATION);
  const mayManageRecalls = permissions.includes(PERMISSION_CODES.MANAGE_RECALLS);
  const mayManagePharmacovigilance = permissions.includes(PERMISSION_CODES.MANAGE_PHARMACOVIGILANCE);
  const [applications, setApplications] = useState([]);
  const [statusRequests, setStatusRequests] = useState([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [menuOpen, setMenuOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const navigate = useNavigate();

  const loadHistory = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [nextApplications, nextStatusRequests] = await Promise.all([
        getMedicineRegistrations(),
        getRegistrationStatusRequests(),
      ]);
      setApplications(nextApplications);
      setStatusRequests(nextStatusRequests);
    } catch (requestError) {
      setError(requestError.message || 'Decision history could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (mayViewHistory) loadHistory();
  }, [loadHistory, mayViewHistory]);

  const decisions = useMemo(
    () => buildRecentDecisions(applications, statusRequests),
    [applications, statusRequests],
  );
  const filteredDecisions = useMemo(() => {
    const query = search.trim().toLocaleLowerCase();
    if (!query) return decisions;
    return decisions.filter((item) => [
      item.result,
      item.item,
      item.reference,
      item.requestedBy,
      item.decidedBy,
    ].some((value) => String(value || '').toLocaleLowerCase().includes(query)));
  }, [decisions, search]);

  async function handleSignOut() {
    setSigningOut(true);
    setError('');
    try {
      await signOut();
      navigate('/login', { replace: true });
    } catch (requestError) {
      setError(requestError.message || 'Sign out failed.');
    } finally {
      setSigningOut(false);
    }
  }

  if (!mayViewHistory) return <Navigate to="/dashboard" replace />;

  const firstName = user.name.trim().split(/\s+/)[0];
  const navLink = 'side-nav-link';
  const activeNavLink = `${navLink} bg-teal/10 font-semibold text-teal`;
  const approvedCount = decisions.filter((item) => item.result.startsWith('Approved')).length;
  const declinedCount = decisions.filter((item) => item.result.startsWith('Declined') || item.result.startsWith('Rejected')).length;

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
          <Link className={navLink} onClick={() => setMenuOpen(false)} to="/dashboard">Dashboard</Link>
        </nav>
        <p className="mb-2 mt-7 px-3 text-xs font-bold uppercase tracking-[0.14em] text-slate-500">Decisions</p>
        <nav aria-label="Decisions navigation" className="space-y-1">
          <Link className={navLink} onClick={() => setMenuOpen(false)} to="/dashboard#approvals">Approvals</Link>
          <Link aria-current="page" className={activeNavLink} onClick={() => setMenuOpen(false)} to="/decision-history">
            Decision history
          </Link>
        </nav>
        {(mayManageRegistration || mayManageRecalls) && (
          <>
            <p className="mb-2 mt-7 px-3 text-xs font-bold uppercase tracking-[0.14em] text-slate-500">Register</p>
            <nav aria-label="Register navigation" className="space-y-1">
              {mayManageRegistration && (
                <Link className={navLink} onClick={() => setMenuOpen(false)} to="/registry-search">Medicines register</Link>
              )}
              <Link className={navLink} onClick={() => setMenuOpen(false)} to="/batches-recalls">Batches and recalls</Link>
            </nav>
          </>
        )}
        {mayManagePharmacovigilance && (
          <nav aria-label="Safety navigation" className="mt-2 space-y-1">
            <Link className={navLink} onClick={() => setMenuOpen(false)} to="/pharmacovigilance">Pharmacovigilance</Link>
          </nav>
        )}
        <div className="mt-auto border-t border-slate-200 pt-4">
          <Link className={navLink} onClick={() => setMenuOpen(false)} to="/my-account">My account</Link>
          <button className={`${navLink} w-full text-left`} disabled={signingOut} onClick={handleSignOut} type="button">
            {signingOut ? 'Signing out…' : 'Sign out'}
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

        <main className="mx-auto max-w-7xl px-5 py-8 sm:px-8 lg:px-10 lg:py-10">
          <header className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-teal">Decisions</p>
              <h1 className="mt-2 text-3xl font-semibold tracking-tight text-ink sm:text-4xl">Decision history</h1>
              <p className="mt-3 max-w-3xl text-sm leading-6 text-slate-600">
                Completed registration and status-change decisions, with the people who requested and recorded them.
              </p>
            </div>
            <Link className="button-secondary" to="/dashboard">Back to dashboard</Link>
          </header>

          {error && (
            <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800" role="alert">
              <span>{error}</span>
              <button className="font-semibold underline" onClick={loadHistory} type="button">Retry</button>
            </div>
          )}

          <section aria-label="Decision summary" className="mt-8 grid gap-4 sm:grid-cols-3">
            {[
              ['Recorded decisions', decisions.length, 'All completed records'],
              ['Approved', approvedCount, 'Accepted registrations or changes'],
              ['Declined', declinedCount, 'Rejected registrations or changes'],
            ].map(([label, count, detail]) => (
              <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm" key={label}>
                <p className="text-xs font-bold uppercase tracking-[0.12em] text-slate-500">{label}</p>
                <p className="mt-3 text-3xl font-semibold tracking-tight text-ink">{loading ? '…' : count}</p>
                <p className="mt-1 text-sm text-slate-600">{detail}</p>
              </article>
            ))}
          </section>

          <section aria-label="Decision records" className="mt-7 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="flex flex-col gap-4 border-b border-slate-200 px-5 py-5 sm:flex-row sm:items-center sm:justify-between sm:px-6">
              <div>
                <h2 className="text-lg font-semibold text-ink">Recent decisions</h2>
                <p className="mt-1 text-sm text-slate-500">Newest decisions appear first.</p>
              </div>
              <input
                aria-label="Search decision history"
                className="field-input min-w-64"
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search decision, medicine or staff"
                type="search"
                value={search}
              />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[850px] text-left text-sm">
                <thead className="border-b border-slate-200 text-xs uppercase tracking-[0.12em] text-slate-500">
                  <tr>
                    <th className="px-5 py-3 sm:px-6">When</th>
                    <th className="px-4 py-3">Decision</th>
                    <th className="px-4 py-3">Medicine</th>
                    <th className="px-4 py-3">Requested by</th>
                    <th className="px-5 py-3 sm:px-6">Decided by</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredDecisions.map((item) => (
                    <tr key={item.id}>
                      <td className="whitespace-nowrap px-5 py-4 text-slate-500 sm:px-6">{formatDate(item.date)}</td>
                      <td className="px-4 py-4 font-semibold text-ink">{item.result}</td>
                      <td className="px-4 py-4">
                        <p className="font-medium text-ink">{item.item}</p>
                        <p className="text-xs text-slate-500">{item.reference}</p>
                      </td>
                      <td className="px-4 py-4 text-slate-600">{item.requestedBy || 'Staff account'}</td>
                      <td className="px-5 py-4 text-slate-600 sm:px-6">{item.decidedBy || 'Staff account'}</td>
                    </tr>
                  ))}
                  {!loading && !filteredDecisions.length && (
                    <tr>
                      <td className="px-6 py-10 text-center text-slate-500" colSpan="5">
                        {search ? 'No decisions match your search.' : 'No decisions have been recorded yet.'}
                      </td>
                    </tr>
                  )}
                  {loading && (
                    <tr><td className="px-6 py-10 text-center text-slate-500" colSpan="5">Loading decision history…</td></tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
          <footer className="mt-8 text-xs text-slate-500">Medicines Regulatory Authority · Eswatini</footer>
        </main>
      </div>
    </div>
  );
}
