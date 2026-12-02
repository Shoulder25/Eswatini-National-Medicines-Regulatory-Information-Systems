import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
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

export default function RolesPermissionsPage() {
  const [accounts, setAccounts] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let active = true;
    getStaffAccounts()
      .then((result) => {
        if (active) setAccounts(result);
      })
      .catch((requestError) => {
        if (active) setError(requestError.message || 'Could not load staff accounts.');
      });

    return () => { active = false; };
  }, []);

  const activeAccounts = (accounts || []).filter((account) => Boolean(account.active));
  const awaitingSetup = activeAccounts.filter((account) => !account.mfaEnabled);
  const roleCoverage = FUNCTIONAL_ROLES.map((role) => ({
    ...role,
    count: activeAccounts.filter((account) => account.roleCode === role.code).length,
  }));
  const missingRoles = roleCoverage.filter((role) => role.count === 0);
  const attentionCount = awaitingSetup.length + missingRoles.length;

  return (
    <main className="mx-auto max-w-7xl px-5 py-10 sm:px-8">
      <header>
        <p className="text-xs font-bold uppercase tracking-[0.18em] text-teal">IT Administrator</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-ink">Roles and permissions</h1>
        <p className="mt-3 max-w-3xl text-sm leading-6 text-slate-600">
          Review staff access, assign functional roles, and check role coverage across the system.
        </p>
      </header>

      <div className="mt-8 grid gap-5 xl:grid-cols-[1.4fr_1fr]">
        <section aria-labelledby="staff-heading" className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <SectionHeading
            href="/staff-accounts"
            linkLabel="Manage staff"
            note={accounts ? `${attentionCount} items` : error ? 'Unavailable' : 'Loading'}
          >
            <span id="staff-heading">Needs your attention</span>
          </SectionHeading>
          <div className="divide-y divide-slate-100">
            {error ? (
              <p className="px-5 py-5 text-sm text-rose-700 sm:px-6">{error}</p>
            ) : !accounts ? (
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

        <section aria-labelledby="roles-heading" className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <SectionHeading href="/staff-accounts" linkLabel="Manage roles">
            <span id="roles-heading">Who holds each role</span>
          </SectionHeading>
          {error ? (
            <p className="px-5 py-5 text-sm text-rose-700 sm:px-6">{error}</p>
          ) : !accounts ? (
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
      </div>
    </main>
  );
}
