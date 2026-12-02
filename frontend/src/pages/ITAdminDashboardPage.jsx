import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext.jsx';
import { getDashboardSummary } from '../services/dashboard.js';
import { getStaffAccounts } from '../services/staffAccounts.js';

function MetricCard({ label, value, detail, href }) {
  const content = (
    <>
      <p className="text-xs font-bold uppercase tracking-[0.14em] text-slate-500">{label}</p>
      <p className="mt-3 text-3xl font-semibold tracking-tight text-ink">{value}</p>
      <p className="mt-2 text-sm leading-5 text-slate-600">{detail}</p>
    </>
  );

  return href ? (
    <Link className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm transition hover:border-teal/40 hover:shadow-card" to={href}>
      {content}
    </Link>
  ) : (
    <article className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
      {content}
    </article>
  );
}

function SidebarLink({ children, to, active = false, onClick }) {
  return (
    <Link
      className={`block rounded-xl px-3 py-2.5 text-sm transition ${
        active ? 'bg-teal/10 font-semibold text-teal' : 'text-slate-700 hover:bg-slate-50'
      }`}
      onClick={onClick}
      to={to}
    >
      {children}
    </Link>
  );
}

export default function ITAdminDashboardPage() {
  const navigate = useNavigate();
  const { user, idleTimeoutMinutes, signOut } = useAuth();
  const [staffAccounts, setStaffAccounts] = useState(null);
  const [summary, setSummary] = useState(null);
  const [errors, setErrors] = useState({});
  const [loading, setLoading] = useState(true);
  const [menuOpen, setMenuOpen] = useState(false);
  const [desktopMenuOpen, setDesktopMenuOpen] = useState(true);
  const [logoutError, setLogoutError] = useState('');
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    let active = true;
    async function loadDashboard() {
      setLoading(true);
      const results = await Promise.allSettled([
        getStaffAccounts(),
        getDashboardSummary(),
      ]);
      if (!active) return;

      const nextErrors = {};
      if (results[0].status === 'fulfilled') setStaffAccounts(results[0].value);
      else nextErrors.staff = results[0].reason?.message || 'Could not load staff accounts.';
      if (results[1].status === 'fulfilled') setSummary(results[1].value);
      else nextErrors.summary = results[1].reason?.message || 'Could not load session summary.';

      setErrors(nextErrors);
      setLoading(false);
    }

    loadDashboard();
    return () => { active = false; };
  }, []);

  async function handleSignOut() {
    setLogoutError('');
    setSigningOut(true);
    try {
      await signOut();
      navigate('/login', { replace: true });
    } catch (error) {
      setLogoutError(error.message);
    } finally {
      setSigningOut(false);
    }
  }

  const firstName = user.name.trim().split(/\s+/)[0];
  const activeAccounts = (staffAccounts || []).filter((account) => Boolean(account.active));
  const inactiveCount = staffAccounts ? staffAccounts.length - activeAccounts.length : null;
  const administratorCount = activeAccounts.filter((account) => account.roleCode === 'IT_ADMINISTRATOR').length;
  const awaitingSetup = activeAccounts.filter((account) => !account.mfaEnabled);

  return (
    <div className="min-h-screen bg-[#eff5f4] text-ink">
      {menuOpen && (
        <button
          aria-label="Close navigation"
          className="fixed inset-0 z-30 bg-ink/30 lg:hidden"
          onClick={() => setMenuOpen(false)}
          type="button"
        />
      )}
      <aside className={`fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-slate-200 bg-white px-4 py-6 transition-transform ${menuOpen ? 'translate-x-0' : '-translate-x-full'} ${desktopMenuOpen ? 'lg:translate-x-0' : 'lg:-translate-x-full'}`}>
        <Link aria-label="eNMRIS dashboard" className="mb-8 flex flex-col items-center px-2" onClick={() => setMenuOpen(false)} to="/dashboard">
          <img alt="eNMRIS" className="h-[77px] w-full rounded-xl object-contain object-center" src="/logo.jpg" />
          <span className="mt-2 text-center text-xs font-semibold leading-4 text-slate-600">
            Eswatini Medical Registry Association
          </span>
        </Link>
        <nav aria-label="IT Administrator navigation" className="flex-1 space-y-6 overflow-y-auto">
          <div>
            <p className="px-3 pb-2 text-[11px] font-bold uppercase tracking-[0.15em] text-slate-500">Overview</p>
            <SidebarLink active onClick={() => setMenuOpen(false)} to="/dashboard">Dashboard</SidebarLink>
          </div>
          <div>
            <p className="px-3 pb-2 text-[11px] font-bold uppercase tracking-[0.15em] text-slate-500">People and access</p>
            <SidebarLink onClick={() => setMenuOpen(false)} to="/staff-accounts">Staff accounts</SidebarLink>
            <SidebarLink onClick={() => setMenuOpen(false)} to="/roles-permissions">Roles and permissions</SidebarLink>
          </div>
          <div>
            <p className="px-3 pb-2 text-[11px] font-bold uppercase tracking-[0.15em] text-slate-500">API access</p>
            <SidebarLink onClick={() => setMenuOpen(false)} to="/api-clients">API access</SidebarLink>
          </div>
          <div>
            <p className="px-3 pb-2 text-[11px] font-bold uppercase tracking-[0.15em] text-slate-500">System</p>
            <SidebarLink onClick={() => setMenuOpen(false)} to="/system">
              System health
            </SidebarLink>
          </div>
        </nav>
        <div className="mt-5 border-t border-slate-200 pt-4">
          <Link className="block rounded-xl px-3 py-2.5 text-sm text-slate-700 hover:bg-slate-50" onClick={() => setMenuOpen(false)} to="/my-account">
            My account
          </Link>
          <button
            className="w-full rounded-xl px-3 py-2.5 text-left text-sm font-semibold text-slate-700 hover:bg-slate-50"
            disabled={signingOut}
            onClick={handleSignOut}
            type="button"
          >
            {signingOut ? 'Signing out…' : 'Sign out'}
          </button>
        </div>
      </aside>

      <button
        aria-expanded={desktopMenuOpen}
        aria-label={desktopMenuOpen ? 'Collapse navigation' : 'Expand navigation'}
        className={`fixed top-1/2 z-[60] hidden h-12 w-10 -translate-y-1/2 place-items-center rounded-r-xl border border-slate-300 bg-white text-ink shadow-lg transition hover:bg-teal/5 lg:grid ${desktopMenuOpen ? 'left-[15rem]' : 'left-0'}`}
        onClick={() => setDesktopMenuOpen((current) => !current)}
        title={desktopMenuOpen ? 'Collapse navigation' : 'Expand navigation'}
        type="button"
      >
        <svg aria-hidden="true" className="h-5 w-5" fill="none" viewBox="0 0 24 24">
          <path
            d={desktopMenuOpen ? 'm14 6-6 6 6 6' : 'm10 6 6 6-6 6'}
            stroke="currentColor"
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeWidth="2"
          />
        </svg>
      </button>

      <div className={`min-h-screen ${desktopMenuOpen ? 'lg:ml-64' : 'lg:ml-0'}`}>
        <header className="sticky top-0 z-20 flex h-[72px] items-center justify-between border-b border-slate-200 bg-white px-5 sm:px-8">
          <button
            aria-expanded={menuOpen}
            aria-label="Open navigation"
            className="rounded-lg px-3 py-2 text-sm font-semibold text-teal hover:bg-teal/5 lg:hidden"
            onClick={() => setMenuOpen(true)}
            type="button"
          >
            Menu
          </button>
          <div className="ml-auto flex items-center gap-4">
            <span className="hidden text-sm text-slate-600 sm:inline">Idle timeout: {idleTimeoutMinutes} minutes</span>
            <span aria-label={`Signed in as ${user.name}`} className="grid h-10 w-10 place-items-center rounded-full bg-teal/10 font-bold text-teal">
              {firstName.charAt(0).toUpperCase()}
            </span>
          </div>
        </header>

        <main className="mx-auto max-w-[1440px] px-5 py-8 sm:px-8 lg:px-10 lg:py-10">
          <div className="flex flex-col justify-between gap-5 lg:flex-row lg:items-end">
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.18em] text-teal">System management</p>
              <h1 className="mt-2 text-3xl font-semibold leading-[1.1] tracking-tight text-ink sm:text-[40px]">Good to see you, {firstName}.</h1>
              <p className="mt-2 max-w-2xl text-sm leading-6 text-slate-600">
                Manage who can sign in to eNMRIS and the access they hold. Regulatory decisions belong to staff in their functional roles.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <span className="inline-flex items-center gap-2 rounded-full border border-teal/20 bg-teal/5 px-4 py-2 text-sm font-medium text-teal">
                <span aria-hidden="true" className="h-2 w-2 rounded-full bg-teal" />
                Signed in · {user.roleLabel || 'IT Administrator'}
              </span>
            </div>
          </div>

          {logoutError && <p className="mt-5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800" role="alert">{logoutError}</p>}
          <section aria-label="Account overview" className="mt-7 grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            <MetricCard
              detail={staffAccounts ? `${inactiveCount} deactivated · ${administratorCount} IT Administrator${administratorCount === 1 ? '' : 's'}` : errors.staff || 'Loading staff accounts…'}
              href="/staff-accounts"
              label="Active accounts"
              value={staffAccounts ? activeAccounts.length : '—'}
            />
            <MetricCard
              detail={errors.staff || 'Active accounts awaiting authenticator setup'}
              href="/staff-accounts"
              label="Awaiting first sign-in"
              value={staffAccounts ? awaitingSetup.length : '—'}
            />
            <MetricCard
              detail={errors.summary || `Sessions end after ${idleTimeoutMinutes} idle minutes`}
              label="Signed in now"
              value={summary ? summary.active_sessions ?? '—' : '—'}
            />
          </section>

        </main>
      </div>
    </div>
  );
}
