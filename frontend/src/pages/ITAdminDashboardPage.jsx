import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext.jsx';
import { getApiClients } from '../services/apiClients.js';
import { getDashboardSummary } from '../services/dashboard.js';
import { getStaffAccounts } from '../services/staffAccounts.js';

const FUNCTIONAL_ROLES = [
  { code: 'SENIOR_REGISTRAR', label: 'Senior Registrar' },
  { code: 'PRODUCT_REGISTRATION', label: 'Senior Product Registration & Evaluation Officer' },
  { code: 'ESTABLISHMENT_LICENSING', label: 'Establishment Licensing & Inspection Officer' },
  { code: 'IMPORT_EXPORT_CONTROLLED', label: 'Import/Export & Controlled Substances Officer' },
  { code: 'PHARMACOVIGILANCE', label: 'Pharmacovigilance & Post-Market Surveillance Officer' },
  { code: 'CLINICAL_COMPLIANCE', label: 'Clinical Trials & Regulatory Compliance Officer' },
  { code: 'IT_ADMINISTRATOR', label: 'IT Administrator' },
];

async function getSystemHealth() {
  const response = await fetch('/health', { cache: 'no-store' });
  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new Error('The system health check returned an unexpected response.');
  }
  if (!response.ok) throw new Error('The database health check is unavailable.');
  return payload;
}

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

function SectionHeading({ children, href, linkLabel, note }) {
  return (
    <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-5 py-4 sm:px-6">
      <h2 className="text-lg font-semibold text-ink">{children}</h2>
      <div className="flex items-center gap-4">
        {note && <span className="text-sm text-slate-500">{note}</span>}
        {href && <Link className="text-sm font-semibold text-teal underline-offset-2 hover:underline" to={href}>{linkLabel}</Link>}
      </div>
    </div>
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
  const [apiClients, setApiClients] = useState(null);
  const [summary, setSummary] = useState(null);
  const [health, setHealth] = useState(null);
  const [errors, setErrors] = useState({});
  const [loading, setLoading] = useState(true);
  const [reloadKey, setReloadKey] = useState(0);
  const [menuOpen, setMenuOpen] = useState(false);
  const [logoutError, setLogoutError] = useState('');
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    let active = true;
    async function loadDashboard() {
      setLoading(true);
      const results = await Promise.allSettled([
        getStaffAccounts(),
        getApiClients(),
        getSystemHealth(),
        getDashboardSummary(),
      ]);
      if (!active) return;

      const nextErrors = {};
      if (results[0].status === 'fulfilled') setStaffAccounts(results[0].value);
      else nextErrors.staff = results[0].reason?.message || 'Could not load staff accounts.';
      if (results[1].status === 'fulfilled') setApiClients(results[1].value);
      else nextErrors.clients = results[1].reason?.message || 'Could not load API clients.';
      if (results[2].status === 'fulfilled') setHealth(results[2].value);
      else nextErrors.health = results[2].reason?.message || 'Could not load system health.';
      if (results[3].status === 'fulfilled') setSummary(results[3].value);
      else nextErrors.summary = results[3].reason?.message || 'Could not load session summary.';

      setErrors(nextErrors);
      setLoading(false);
    }

    loadDashboard();
    return () => { active = false; };
  }, [reloadKey]);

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
  const activeClients = (apiClients || []).filter((client) => Boolean(client.active) && !client.revoked_at);
  const roleCoverage = FUNCTIONAL_ROLES.map((role) => ({
    ...role,
    count: activeAccounts.filter((account) => account.roleCode === role.code).length,
  }));
  const missingRoles = roleCoverage.filter((role) => role.count === 0);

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
      <aside className={`fixed inset-y-0 left-0 z-40 flex w-64 flex-col border-r border-slate-200 bg-white px-4 py-6 transition-transform lg:translate-x-0 ${menuOpen ? 'translate-x-0' : '-translate-x-full'}`}>
        <Link aria-label="eNMRIS dashboard" className="mb-8 block px-2" onClick={() => setMenuOpen(false)} to="/dashboard">
          <img alt="eNMRIS" className="h-16 w-full rounded-xl object-contain object-left" src="/logo.jpg" />
        </Link>
        <nav aria-label="IT Administrator navigation" className="flex-1 space-y-6 overflow-y-auto">
          <div>
            <p className="px-3 pb-2 text-[11px] font-bold uppercase tracking-[0.15em] text-slate-500">Overview</p>
            <SidebarLink active onClick={() => setMenuOpen(false)} to="/dashboard">Dashboard</SidebarLink>
          </div>
          <div>
            <p className="px-3 pb-2 text-[11px] font-bold uppercase tracking-[0.15em] text-slate-500">People and access</p>
            <SidebarLink onClick={() => setMenuOpen(false)} to="/staff-accounts">Staff accounts</SidebarLink>
            <a className="block rounded-xl px-3 py-2.5 text-sm text-slate-700 hover:bg-slate-50" href="#roles-heading" onClick={() => setMenuOpen(false)}>
              Roles and permissions
            </a>
            <SidebarLink onClick={() => setMenuOpen(false)} to="/api-clients">API access</SidebarLink>
          </div>
          <div>
            <p className="px-3 pb-2 text-[11px] font-bold uppercase tracking-[0.15em] text-slate-500">System</p>
            <a className="block rounded-xl px-3 py-2.5 text-sm text-slate-700 hover:bg-slate-50" href="#health-heading" onClick={() => setMenuOpen(false)}>
              System health
            </a>
          </div>
        </nav>
        <div className="mt-5 border-t border-slate-200 pt-4">
          <a className="block rounded-xl px-3 py-2.5 text-sm text-slate-700 hover:bg-slate-50" href="#account" onClick={() => setMenuOpen(false)}>
            My account
          </a>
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

      <div className="min-h-screen lg:ml-64">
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
              <Link className="button-primary" to="/staff-accounts">+ Create staff account</Link>
            </div>
          </div>

          {logoutError && <p className="mt-5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800" role="alert">{logoutError}</p>}
          {Object.keys(errors).length > 0 && (
            <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900" role="alert">
              <span>Some dashboard information could not be loaded.</span>
              <button className="font-semibold underline" onClick={() => setReloadKey((key) => key + 1)} type="button">Retry</button>
            </div>
          )}

          <section aria-label="Account overview" className="mt-7 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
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
              detail={`Sessions end after ${idleTimeoutMinutes} idle minutes`}
              label="Signed in now"
              value={summary ? summary.active_sessions ?? '—' : '—'}
            />
            <MetricCard
              detail={errors.clients || 'Configured integrations with active access'}
              href="/api-clients"
              label="API clients"
              value={apiClients ? activeClients.length : '—'}
            />
          </section>

          <section aria-labelledby="attention-heading" className="mt-6 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <SectionHeading
              href="/staff-accounts"
              linkLabel="Manage staff"
              note={staffAccounts ? `${awaitingSetup.length + missingRoles.length} items` : loading ? 'Loading' : 'Unavailable'}
            >
              <span id="attention-heading">Needs your attention</span>
            </SectionHeading>
            <div className="divide-y divide-slate-100">
              {errors.staff ? (
                <p className="px-5 py-5 text-sm text-rose-700 sm:px-6">{errors.staff}</p>
              ) : !staffAccounts ? (
                <p className="px-5 py-5 text-sm text-slate-600 sm:px-6">Loading staff account status…</p>
              ) : (
                <>
                  {awaitingSetup.slice(0, 3).map((account) => (
                    <div className="flex flex-wrap items-center gap-3 px-5 py-4 sm:px-6" key={account.id}>
                      <span className="min-w-24 rounded-full bg-amber-100 px-3 py-1 text-center text-xs font-semibold text-amber-900">Setup needed</span>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-semibold text-ink">{account.name}</p>
                        <p className="text-sm text-slate-600">{account.roleLabel}</p>
                      </div>
                      <Link className="button-secondary" to="/staff-accounts">Review account</Link>
                    </div>
                  ))}
                  {missingRoles.slice(0, 2).map((role) => (
                    <div className="flex flex-wrap items-center gap-3 px-5 py-4 sm:px-6" key={role.code}>
                      <span className="min-w-24 rounded-full bg-slate-100 px-3 py-1 text-center text-xs font-semibold text-slate-700">Role gap</span>
                      <div className="min-w-0 flex-1">
                        <p className="text-sm font-semibold text-ink">No active holder for {role.label}</p>
                        <p className="text-sm text-slate-600">Assign the role to an active staff account.</p>
                      </div>
                      <Link className="button-secondary" to="/staff-accounts">Assign role</Link>
                    </div>
                  ))}
                  {awaitingSetup.length === 0 && missingRoles.length === 0 && (
                    <p className="px-5 py-5 text-sm text-slate-600 sm:px-6">No setup or role-coverage items need attention.</p>
                  )}
                  {(awaitingSetup.length > 3 || missingRoles.length > 2) && (
                    <p className="px-5 py-3 text-sm text-slate-600 sm:px-6">
                      And {Math.max(0, awaitingSetup.length - 3) + Math.max(0, missingRoles.length - 2)} more items need attention.
                    </p>
                  )}
                </>
              )}
            </div>
          </section>

          <div className="mt-6 grid gap-5 xl:grid-cols-[1.4fr_1fr]">
            <section aria-labelledby="roles-heading" className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <SectionHeading href="/staff-accounts" linkLabel="Manage roles">
                <span id="roles-heading">Who holds each role</span>
              </SectionHeading>
              {errors.staff ? (
                <p className="px-5 py-5 text-sm text-rose-700 sm:px-6">{errors.staff}</p>
              ) : !staffAccounts ? (
                <p className="px-5 py-5 text-sm text-slate-600 sm:px-6">Loading role coverage…</p>
              ) : (
                <div className="divide-y divide-slate-100 px-5 sm:px-6">
                  {roleCoverage.map((role) => (
                    <div className="flex items-center justify-between gap-4 py-3" key={role.code}>
                      <span className="text-sm text-slate-700">{role.label}</span>
                      <span className={`text-sm font-semibold ${role.count ? 'text-ink' : 'rounded-full bg-amber-100 px-2.5 py-1 text-amber-900'}`}>
                        {role.count || 'None'}
                      </span>
                    </div>
                  ))}
                </div>
              )}
              <p className="border-t border-slate-100 px-5 py-4 text-xs leading-5 text-slate-500 sm:px-6">
                Counts include active accounts only. Functional roles determine regulatory permissions.
              </p>
            </section>

            <section aria-labelledby="activity-heading" className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
              <SectionHeading href="/api-clients" linkLabel="Manage keys">
                <span id="activity-heading">API access</span>
              </SectionHeading>
              <div className="p-5 sm:p-6">
                {errors.clients ? (
                  <p className="text-sm text-rose-700">{errors.clients}</p>
                ) : !apiClients ? (
                  <p className="text-sm text-slate-600">Loading API clients…</p>
                ) : activeClients.length === 0 ? (
                  <p className="text-sm text-slate-600">No active API clients are configured.</p>
                ) : (
                  <ul className="space-y-3">
                    {activeClients.slice(0, 3).map((client) => (
                      <li className="rounded-xl border border-slate-200 p-4" key={client.id}>
                        <p className="font-semibold text-ink">{client.display_name}</p>
                        <p className="mt-1 text-xs leading-5 text-slate-600">
                          {client.scopes || 'No scopes listed'} · {client.client_id}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              <p className="border-t border-slate-100 px-5 py-4 text-xs leading-5 text-slate-500 sm:px-6">
                Client secrets are shown only when created. Revoke a client to end its access.
              </p>
            </section>
          </div>

          <div className="mt-6 grid gap-5 lg:grid-cols-2">
            <section aria-labelledby="health-heading" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
              <h2 className="text-lg font-semibold text-ink" id="health-heading">System health</h2>
              <div className="mt-4 flex items-center justify-between gap-4 border-t border-slate-100 pt-4">
                <div>
                  <p className="text-sm font-semibold text-ink">Database connection</p>
                  <p className="mt-1 text-sm text-slate-600">
                    {errors.health ? errors.health : health?.database === 'ok' ? 'Responding normally' : loading ? 'Checking…' : 'Status unavailable'}
                  </p>
                </div>
                <span className={`rounded-full px-3 py-1 text-xs font-semibold ${health?.database === 'ok' ? 'bg-emerald-50 text-emerald-800' : 'bg-amber-100 text-amber-900'}`}>
                  {health?.database === 'ok' ? 'Online' : loading ? 'Checking' : 'Check'}
                </span>
              </div>
            </section>
            <section aria-labelledby="rules-heading" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
              <h2 className="text-lg font-semibold text-ink" id="rules-heading">Account and session rules</h2>
              <dl className="mt-4 divide-y divide-slate-100 border-t border-slate-100">
                <div className="py-3">
                  <dt className="text-sm font-semibold text-ink">Credential resets</dt>
                  <dd className="mt-1 text-sm text-slate-600">Revoke active sessions and send a new setup link.</dd>
                </div>
                <div className="py-3">
                  <dt className="text-sm font-semibold text-ink">Deactivated accounts</dt>
                  <dd className="mt-1 text-sm text-slate-600">Cannot sign in; account history is retained.</dd>
                </div>
                <div className="py-3">
                  <dt className="text-sm font-semibold text-ink">Idle timeout</dt>
                  <dd className="mt-1 text-sm text-slate-600">{idleTimeoutMinutes} minutes for staff sessions.</dd>
                </div>
              </dl>
            </section>
          </div>
          <footer className="mt-8 flex flex-wrap justify-between gap-2 pb-4 text-xs text-slate-500">
            <span>Medicines Regulatory Authority · Eswatini</span>
            <span>IT Administrator workspace</span>
          </footer>
        </main>
      </div>
    </div>
  );
}
