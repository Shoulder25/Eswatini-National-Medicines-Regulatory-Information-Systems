import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../contexts/AuthContext.jsx';
import {
  createStaffAccount,
  getStaffAccounts,
  resetStaffCredentials,
  updateStaffAccount,
} from '../services/staffAccounts.js';

const STAFF_ROLES = [
  ['SENIOR_REGISTRAR', 'Senior Registrar'],
  ['PRODUCT_REGISTRATION', 'Senior Product Registration & Evaluation Officer'],
  ['ESTABLISHMENT_LICENSING', 'Establishment Licensing & Inspection Officer'],
  ['IMPORT_EXPORT_CONTROLLED', 'Import/Export & Controlled Substances Officer'],
  ['PHARMACOVIGILANCE', 'Pharmacovigilance & Post-Market Surveillance Officer'],
  ['CLINICAL_COMPLIANCE', 'Clinical Trials & Regulatory Compliance Officer'],
  ['IT_ADMINISTRATOR', 'IT Administrator'],
];

export default function StaffAccountsPage() {
  const { user } = useAuth();
  const [accounts, setAccounts] = useState([]);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [roleCode, setRoleCode] = useState('SENIOR_REGISTRAR');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  const loadAccounts = useCallback(async () => {
    setError('');
    try {
      setAccounts(await getStaffAccounts());
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadAccounts();
  }, [loadAccounts]);

  async function createAccount(event) {
    event.preventDefault();
    setError('');
    setNotice('');
    setSubmitting(true);
    try {
      await createStaffAccount({ name, email, roleCode });
      setName('');
      setEmail('');
      setNotice('Staff account created. A setup link has been emailed to the staff member.');
      await loadAccounts();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSubmitting(false);
    }
  }

  async function changeRole(account, nextRole) {
    setError('');
    try {
      await updateStaffAccount(account.id, { roleCode: nextRole });
      setNotice(`Role updated for ${account.name}.`);
      await loadAccounts();
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  async function toggleActive(account) {
    if (!window.confirm(`${account.active ? 'Deactivate' : 'Activate'} ${account.name}'s account?`)) return;
    setError('');
    try {
      await updateStaffAccount(account.id, { active: !account.active });
      setNotice(`${account.name} has been ${account.active ? 'deactivated' : 'activated'}.`);
      await loadAccounts();
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  async function resetCredentials(account) {
    if (!window.confirm(`Reset credentials for ${account.name}? Their current sessions will be signed out.`)) return;
    setError('');
    setNotice('');
    try {
      await resetStaffCredentials(account.id);
      setNotice(`A new password and authenticator setup link has been emailed to ${account.email}.`);
      await loadAccounts();
    } catch (requestError) {
      setError(requestError.message);
    }
  }

  return (
    <main className="mx-auto max-w-7xl px-5 py-10 sm:px-8">
      <header>
        <p className="text-xs font-bold uppercase tracking-[0.18em] text-teal">IT Administrator</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-ink">Staff accounts</h1>
        <p className="mt-3 max-w-3xl text-sm leading-6 text-slate-600">
          Create staff accounts, assign one of the defined functional roles, deactivate access, or send a credential reset link. Staff set their own password and authenticator.
        </p>
      </header>

      {error && <p className="mt-6 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800" role="alert">{error}</p>}
      {notice && <p className="mt-6 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800" role="status">{notice}</p>}

      <section className="mt-8 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="text-lg font-semibold text-ink">Create staff account</h2>
        <form className="mt-5 grid gap-4 md:grid-cols-2" onSubmit={createAccount}>
          <label className="field-label">Full name
            <input autoComplete="name" className="field-input" maxLength={160} onChange={(event) => setName(event.target.value)} required value={name} />
          </label>
          <label className="field-label">Work email
            <input autoComplete="email" className="field-input" maxLength={254} onChange={(event) => setEmail(event.target.value)} required type="email" value={email} />
          </label>
          <label className="field-label md:col-span-2">Functional role
            <select className="field-input" onChange={(event) => setRoleCode(event.target.value)} value={roleCode}>
              {STAFF_ROLES.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
            </select>
          </label>
          <button className="button-primary md:col-span-2" disabled={submitting} type="submit">
            {submitting ? 'Creating account…' : 'Create and email setup link'}
          </button>
        </form>
      </section>

      <section className="mt-8 rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="text-lg font-semibold text-ink">Existing staff</h2>
        {loading ? (
          <p className="mt-4 text-sm text-slate-600" role="status">Loading staff accounts…</p>
        ) : accounts.length === 0 ? (
          <p className="mt-4 text-sm text-slate-600">No staff accounts have been created.</p>
        ) : (
          <div className="mt-5 overflow-x-auto">
            <table className="w-full min-w-[760px] text-left text-sm">
              <thead className="border-b border-slate-200 text-xs uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="py-3 pr-4">Staff member</th>
                  <th className="py-3 pr-4">Role</th>
                  <th className="py-3 pr-4">Status</th>
                  <th className="py-3 pr-4">Authenticator</th>
                  <th className="py-3">Actions</th>
                </tr>
              </thead>
              <tbody>
                {accounts.map((account) => (
                  <tr className="border-b border-slate-100 last:border-0" key={account.id}>
                    <td className="py-4 pr-4">
                      <p className="font-semibold text-ink">{account.name}</p>
                      <p className="mt-1 text-slate-600">{account.email}</p>
                    </td>
                    <td className="py-4 pr-4">
                      <select
                        aria-label={`Role for ${account.name}`}
                        className="field-input min-w-56 py-2"
                        disabled={account.id === user.id}
                        onChange={(event) => changeRole(account, event.target.value)}
                        value={account.roleCode}
                      >
                        {STAFF_ROLES.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
                      </select>
                    </td>
                    <td className="py-4 pr-4">{account.active ? 'Active' : 'Inactive'}</td>
                    <td className="py-4 pr-4">{account.mfaEnabled ? 'Enrolled' : 'Setup pending'}</td>
                    <td className="py-4">
                      <div className="flex flex-wrap gap-2">
                        <button className="button-secondary px-3 py-2 text-xs" disabled={account.id === user.id} onClick={() => toggleActive(account)} type="button">
                          {account.active ? 'Deactivate' : 'Activate'}
                        </button>
                        <button className="button-secondary px-3 py-2 text-xs" disabled={!account.active || account.id === user.id} onClick={() => resetCredentials(account)} type="button">
                          Reset credentials
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </main>
  );
}
