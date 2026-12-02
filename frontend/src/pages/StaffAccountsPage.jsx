import { useCallback, useEffect, useState } from 'react';
import { useAuth } from '../contexts/AuthContext.jsx';
import PasswordInput from '../components/PasswordInput.jsx';
import {
  createStaffAccount,
  deleteStaffAccount,
  getStaffAccounts,
  issueTemporaryPassword,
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

function firstAvailableStaffRole(accounts) {
  return STAFF_ROLES.find(([code]) => (
    code === 'IT_ADMINISTRATOR' || !accounts.some((account) => account.roleCode === code)
  ))?.[0] || 'IT_ADMINISTRATOR';
}

export default function StaffAccountsPage() {
  const { user } = useAuth();
  const [accounts, setAccounts] = useState([]);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [roleCode, setRoleCode] = useState('SENIOR_REGISTRAR');
  const [onboardingMethod, setOnboardingMethod] = useState('EMAIL_SETUP');
  const [createFeedback, setCreateFeedback] = useState(null);
  const [temporaryPassword, setTemporaryPassword] = useState('');
  const [confirmTemporaryPassword, setConfirmTemporaryPassword] = useState('');
  const [showTemporaryPassword, setShowTemporaryPassword] = useState(false);
  const [showTemporaryPasswordConfirmation, setShowTemporaryPasswordConfirmation] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [resettingAccountId, setResettingAccountId] = useState(null);
  const [temporaryPasswordAccountId, setTemporaryPasswordAccountId] = useState(null);
  const [temporaryPasswordReveal, setTemporaryPasswordReveal] = useState(null);
  const [temporaryPasswordCopied, setTemporaryPasswordCopied] = useState(false);
  const [temporaryPasswordCopyError, setTemporaryPasswordCopyError] = useState('');
  const [emailEdits, setEmailEdits] = useState({});
  const [emailChangeAccountId, setEmailChangeAccountId] = useState(null);
  const [rowAction, setRowAction] = useState(null);
  const [deleteChallenge, setDeleteChallenge] = useState(null);
  const [deletingAccountId, setDeletingAccountId] = useState(null);
  const assignedRoleCodes = new Set(accounts.map((account) => account.roleCode));
  const assignedRoleOwners = Object.fromEntries(
    STAFF_ROLES
      .filter(([code]) => code !== 'IT_ADMINISTRATOR' && assignedRoleCodes.has(code))
      .map(([code, label]) => [
        code,
        {
          label,
          names: accounts.filter((account) => account.roleCode === code).map((account) => account.name),
        },
      ]),
  );
  const assignedRoleLabels = Object.values(assignedRoleOwners)
    .map(({ label, names }) => `${label}: ${names.join(', ')}`);

  const loadAccounts = useCallback(async () => {
    setError('');
    try {
      const nextAccounts = await getStaffAccounts();
      setAccounts(nextAccounts);
      const nextAvailableRole = firstAvailableStaffRole(nextAccounts);
      setRoleCode((current) => (
        current !== 'IT_ADMINISTRATOR' && nextAccounts.some((account) => account.roleCode === current)
          ? nextAvailableRole
          : current
      ));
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
    if (onboardingMethod === 'TEMPORARY_PASSWORD' && temporaryPassword.length < 12) {
      setCreateFeedback({ type: 'error', message: 'The temporary password must be at least 12 characters.' });
      return;
    }
    if (onboardingMethod === 'TEMPORARY_PASSWORD' && temporaryPassword !== confirmTemporaryPassword) {
      setCreateFeedback({ type: 'error', message: 'The temporary passwords do not match.' });
      return;
    }

    setSubmitting(true);
    setCreateFeedback({ type: 'pending', message: 'Creating account…' });
    try {
      const enteredTemporaryPassword = temporaryPassword;
      const result = await createStaffAccount({
        name,
        email,
        roleCode,
        onboardingMethod,
        temporaryPassword: onboardingMethod === 'TEMPORARY_PASSWORD' ? temporaryPassword : undefined,
      });
      const createdAccountName = name.trim();
      setName('');
      setEmail('');
      setOnboardingMethod('EMAIL_SETUP');
      setTemporaryPassword('');
      setConfirmTemporaryPassword('');
      if (result.onboardingMethod === 'TEMPORARY_PASSWORD') {
        setTemporaryPasswordReveal({
          accountName: createdAccountName,
          password: enteredTemporaryPassword,
        });
        setTemporaryPasswordCopied(false);
        setTemporaryPasswordCopyError('');
        setCreateFeedback({
          type: 'success',
          message: 'Account created successfully. Share the temporary password from the dialog through an approved out-of-band channel.',
        });
      } else {
        setCreateFeedback({
          type: 'success',
          message: 'Account created successfully. The setup link was emailed to the staff member.',
        });
      }
      await loadAccounts();
    } catch (requestError) {
      setCreateFeedback({ type: 'error', message: requestError.message });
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

  function requestAccountDeletion(account) {
    setDeleteChallenge({
      account,
      currentPassword: '',
      totpCode: '',
      error: '',
    });
  }

  async function confirmAccountDeletion(event) {
    event.preventDefault();
    if (!deleteChallenge) return;

    setDeletingAccountId(deleteChallenge.account.id);
    setDeleteChallenge((current) => current && { ...current, error: '' });
    try {
      const deletedAccount = await deleteStaffAccount(deleteChallenge.account.id, {
        currentPassword: deleteChallenge.currentPassword,
        totpCode: deleteChallenge.totpCode,
      });
      const remainingAccounts = accounts.filter((account) => account.id !== deletedAccount.id);
      setAccounts(remainingAccounts);
      setRoleCode((current) => (
        current === 'IT_ADMINISTRATOR' || remainingAccounts.some((account) => account.roleCode === current)
          ? firstAvailableStaffRole(remainingAccounts)
          : current
      ));
      setDeleteChallenge(null);
      setNotice(
        `${deleteChallenge.account.name}'s account was deleted. Regulatory records remain with anonymized attribution.`,
      );
    } catch (requestError) {
      setDeleteChallenge((current) => current && ({
        ...current,
        currentPassword: '',
        totpCode: '',
        error: requestError.message,
      }));
    } finally {
      setDeletingAccountId(null);
    }
  }

  async function changeEmail(account) {
    const nextEmail = (emailEdits[account.id] ?? account.email).trim();
    if (!nextEmail || nextEmail.toLowerCase() === account.email.toLowerCase()) {
      setEmailEdits((current) => {
        const next = { ...current };
        delete next[account.id];
        return next;
      });
      return;
    }

    setEmailChangeAccountId(account.id);
    setRowAction({ accountId: account.id, type: 'pending', message: 'Updating the staff email…' });
    try {
      await updateStaffAccount(account.id, { email: nextEmail });
      setEmailEdits((current) => {
        const next = { ...current };
        delete next[account.id];
        return next;
      });
      setRowAction({
        accountId: account.id,
        type: 'success',
        message: 'Email updated. Existing sessions and setup links were revoked.',
      });
      await loadAccounts();
    } catch (requestError) {
      setRowAction({ accountId: account.id, type: 'error', message: requestError.message });
    } finally {
      setEmailChangeAccountId(null);
    }
  }

  async function resetCredentials(account) {
    if (!window.confirm(`Reset credentials for ${account.name}? Their current sessions will be signed out.`)) return;
    setError('');
    setNotice('');
    setResettingAccountId(account.id);
    setRowAction({
      accountId: account.id,
      type: 'pending',
      message: 'Sending a new setup link…',
    });
    try {
      await resetStaffCredentials(account.id);
      setRowAction({
        accountId: account.id,
        type: 'success',
        message: 'Setup link sent. Open the message in your email service (Ethereal Messages for local testing), then complete password and authenticator setup. This page stays open.',
      });
      await loadAccounts();
    } catch (requestError) {
      setRowAction({
        accountId: account.id,
        type: 'error',
        message: requestError.message,
      });
    } finally {
      setResettingAccountId(null);
    }
  }

  async function issueTemporaryCredential(account) {
    if (!window.confirm(`Issue a temporary password for ${account.name}? Their current sessions and authenticator enrollment will be revoked.`)) return;
    setError('');
    setNotice('');
    setRowAction(null);
    setTemporaryPasswordAccountId(account.id);
    setTemporaryPasswordReveal(null);
    setTemporaryPasswordCopied(false);
    setTemporaryPasswordCopyError('');
    try {
      const result = await issueTemporaryPassword(account.id);
      setTemporaryPasswordReveal({
        accountName: account.name,
        password: result.temporaryPassword,
      });
      setRowAction({
        accountId: account.id,
        type: 'success',
        message: 'Temporary password issued. Share it directly with the staff member using an approved out-of-band channel.',
      });
      await loadAccounts();
    } catch (requestError) {
      setRowAction({
        accountId: account.id,
        type: 'error',
        message: requestError.message,
      });
    } finally {
      setTemporaryPasswordAccountId(null);
    }
  }

  async function copyTemporaryPassword() {
    try {
      await navigator.clipboard.writeText(temporaryPasswordReveal.password);
      setTemporaryPasswordCopied(true);
    } catch {
      setTemporaryPasswordCopyError('Could not copy automatically. Select and copy the password manually.');
    }
  }

  return (
    <main className="mx-auto max-w-7xl px-5 py-10 sm:px-8">
      <header>
        <p className="text-xs font-bold uppercase tracking-[0.18em] text-teal">IT Administrator</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-ink">Staff accounts</h1>
        <p className="mt-3 max-w-3xl text-sm leading-6 text-slate-600">
          Create staff accounts, assign a functional role, deactivate access, or help a staff member regain access. Temporary passwords must be shared through an approved out-of-band channel.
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
              {STAFF_ROLES.map(([code, label]) => (
                <option
                  disabled={code !== 'IT_ADMINISTRATOR' && assignedRoleCodes.has(code)}
                  key={code}
                  value={code}
                >
                  {code !== 'IT_ADMINISTRATOR' && assignedRoleCodes.has(code)
                    ? `${label} (assigned to ${assignedRoleOwners[code].names.join(', ')})`
                    : label}
                </option>
              ))}
            </select>
            {assignedRoleLabels.length > 0 && (
              <span className="mt-1 block text-xs font-normal text-slate-500">
                These roles are assigned, including to accounts with setup pending: {assignedRoleLabels.join('; ')}. IT Administrator can be assigned more than once.
              </span>
            )}
          </label>
          <label className="field-label md:col-span-2">Onboarding method
            <select
              className="field-input"
              onChange={(event) => {
                const nextMethod = event.target.value;
                setOnboardingMethod(nextMethod);
                if (nextMethod === 'EMAIL_SETUP') {
                  setTemporaryPassword('');
                  setConfirmTemporaryPassword('');
                  setShowTemporaryPassword(false);
                  setShowTemporaryPasswordConfirmation(false);
                }
              }}
              value={onboardingMethod}
            >
              <option value="EMAIL_SETUP">Email a setup link</option>
              <option value="TEMPORARY_PASSWORD">Provide a temporary password</option>
            </select>
            <span className="mt-1 block text-xs font-normal text-slate-500">
              {onboardingMethod === 'EMAIL_SETUP'
                ? 'The staff member sets a password and enrolls an authenticator from the emailed link.'
                : 'Set a temporary password of at least 12 characters. Share it through an approved out-of-band channel.'}
            </span>
          </label>
          {onboardingMethod === 'TEMPORARY_PASSWORD' && (
            <div className="grid gap-4 md:col-span-2 md:grid-cols-2">
              <label className="field-label">Temporary password
                <PasswordInput
                  autoComplete="new-password"
                  maxLength={1024}
                  minLength={12}
                  onChange={(event) => setTemporaryPassword(event.target.value)}
                  onToggle={() => setShowTemporaryPassword((current) => !current)}
                  required
                  value={temporaryPassword}
                  visible={showTemporaryPassword}
                />
              </label>
              <label className="field-label">Confirm temporary password
                <PasswordInput
                  autoComplete="new-password"
                  maxLength={1024}
                  minLength={12}
                  onChange={(event) => setConfirmTemporaryPassword(event.target.value)}
                  onToggle={() => setShowTemporaryPasswordConfirmation((current) => !current)}
                  required
                  value={confirmTemporaryPassword}
                  visible={showTemporaryPasswordConfirmation}
                />
              </label>
            </div>
          )}
          <button className="button-primary md:col-span-2" disabled={submitting} type="submit">
            {submitting
              ? 'Creating account…'
              : onboardingMethod === 'EMAIL_SETUP'
                ? 'Create and email setup link'
                : 'Create and issue temporary password'}
          </button>
          {createFeedback && (
            <p
              className={`rounded-xl border px-4 py-3 text-sm md:col-span-2 ${
                createFeedback.type === 'error'
                  ? 'border-rose-200 bg-rose-50 text-rose-800'
                  : createFeedback.type === 'success'
                    ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                    : 'border-slate-200 bg-slate-50 text-slate-700'
              }`}
              role={createFeedback.type === 'error' ? 'alert' : 'status'}
            >
              {createFeedback.message}
            </p>
          )}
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
            <table className="w-full min-w-[1360px] table-fixed text-left text-sm">
              <colgroup>
                <col className="w-[32%]" />
                <col className="w-[25%]" />
                <col className="w-[8%]" />
                <col className="w-[11%]" />
                <col className="w-[24%]" />
              </colgroup>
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
                    <td className="py-4 pr-4 align-middle">
                      <p className="font-semibold text-ink">{account.name}</p>
                      <div className="mt-1 flex w-full min-w-0 gap-2">
                        <label className="sr-only" htmlFor={`staff-email-${account.id}`}>Email for {account.name}</label>
                        <input
                          className="field-input min-w-0 flex-1 py-2 text-xs"
                          id={`staff-email-${account.id}`}
                          maxLength={254}
                          onChange={(event) => setEmailEdits((current) => ({ ...current, [account.id]: event.target.value }))}
                          type="email"
                          value={emailEdits[account.id] ?? account.email}
                        />
                        <button
                          className="button-secondary shrink-0 px-3 py-2 text-xs"
                          disabled={account.id === user.id || Boolean(emailChangeAccountId)}
                          onClick={() => changeEmail(account)}
                          type="button"
                        >
                          {emailChangeAccountId === account.id ? 'Saving…' : 'Save email'}
                        </button>
                      </div>
                    </td>
                    <td className="py-4 pr-4 align-middle">
                      <select
                        aria-label={`Role for ${account.name}`}
                        className="field-input w-full min-w-0 py-2"
                        disabled={account.id === user.id}
                        onChange={(event) => changeRole(account, event.target.value)}
                        value={account.roleCode}
                      >
                        {STAFF_ROLES.map(([code, label]) => (
                          <option
                            disabled={code !== 'IT_ADMINISTRATOR' && code !== account.roleCode && assignedRoleCodes.has(code)}
                            key={code}
                            value={code}
                          >
                            {code !== 'IT_ADMINISTRATOR' && assignedRoleOwners[code]
                              ? `${label} (assigned to ${assignedRoleOwners[code].names.join(', ')})`
                              : label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="py-4 pr-4 align-middle">
                      <p>{account.active ? 'Active' : 'Inactive'}</p>
                      {account.passwordChangeRequired && <p className="mt-1 text-xs font-medium text-amber-700">Password change required</p>}
                    </td>
                    <td className="py-4 pr-4 align-middle whitespace-nowrap">{account.mfaEnabled ? 'Enrolled' : 'Setup pending'}</td>
                    <td className="py-4 align-middle">
                      <div className="flex flex-wrap gap-2">
                        <button className="button-secondary px-3 py-2 text-xs" disabled={account.id === user.id} onClick={() => toggleActive(account)} type="button">
                          {account.active ? 'Deactivate' : 'Activate'}
                        </button>
                        <button className="button-secondary px-3 py-2 text-xs" disabled={!account.active || account.id === user.id || Boolean(resettingAccountId)} onClick={() => resetCredentials(account)} type="button">
                          {resettingAccountId === account.id ? 'Sending setup link…' : 'Reset credentials'}
                        </button>
                        {Boolean(account.mfaEnabled) && (
                          <button className="button-secondary px-3 py-2 text-xs" disabled={!account.active || account.id === user.id || Boolean(temporaryPasswordAccountId)} onClick={() => issueTemporaryCredential(account)} type="button">
                            {temporaryPasswordAccountId === account.id ? 'Issuing…' : 'Issue temporary password'}
                          </button>
                        )}
                        <button
                          className="button-secondary border-rose-200 px-3 py-2 text-xs text-rose-700 hover:bg-rose-50"
                          disabled={account.id === user.id || Boolean(deletingAccountId)}
                          onClick={() => requestAccountDeletion(account)}
                          type="button"
                        >
                          Delete
                        </button>
                      </div>
                      {rowAction?.accountId === account.id && (
                        <p
                          className={`mt-2 max-w-md text-xs leading-5 ${rowAction.type === 'error' ? 'text-rose-700' : rowAction.type === 'success' ? 'text-emerald-700' : 'text-slate-600'}`}
                          role={rowAction.type === 'error' ? 'alert' : 'status'}
                        >
                          {rowAction.message}
                        </p>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {temporaryPasswordReveal && (
        <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-ink/50 p-4" role="presentation">
          <section
            aria-labelledby="temporary-password-title"
            aria-modal="true"
            className="my-auto w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl"
            role="dialog"
          >
            <h2 className="text-xl font-semibold text-ink" id="temporary-password-title">Temporary password issued</h2>
            <p className="mt-2 text-sm leading-6 text-slate-600">
              Share this password directly with {temporaryPasswordReveal.accountName} using an approved out-of-band channel. It will only be shown here once.
            </p>
            <p className="mt-4 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-900">
              The staff member must change this password at their next sign-in before proceeding to authenticator setup. Do not send it by email or chat.
            </p>
            <label className="field-label mt-5">Temporary password
              <input className="field-input font-mono" readOnly value={temporaryPasswordReveal.password} />
            </label>
            {temporaryPasswordCopyError && <p className="mt-2 text-sm text-rose-700" role="alert">{temporaryPasswordCopyError}</p>}
            <div className="mt-5 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
              <button className="button-secondary" onClick={() => setTemporaryPasswordReveal(null)} type="button">
                Close
              </button>
              <button className="button-primary" onClick={copyTemporaryPassword} type="button">
                {temporaryPasswordCopied ? 'Copied' : 'Copy password'}
              </button>
            </div>
          </section>
        </div>
      )}
      {deleteChallenge && (
        <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-ink/50 p-4" role="presentation">
          <section
            aria-labelledby="delete-staff-account-title"
            aria-modal="true"
            className="my-auto w-full max-w-lg rounded-2xl bg-white p-6 shadow-2xl"
            role="dialog"
          >
            <h2 className="text-xl font-semibold text-ink" id="delete-staff-account-title">Delete staff account</h2>
            <p className="mt-2 text-sm leading-6 text-slate-600">
              Delete {deleteChallenge.account.name}'s account? They will lose sign-in access. Regulatory records will remain, attributed to “Deleted staff account.”
            </p>
            <p className="mt-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-900">
              This also removes the account's authentication credentials, sessions, setup links, recovery codes, and audit history. This cannot be undone.
            </p>
            <form className="mt-5 space-y-4" onSubmit={confirmAccountDeletion}>
              <label className="field-label">Your current IT Administrator password
                <input
                  autoComplete="current-password"
                  className="field-input"
                  maxLength={1024}
                  onChange={(event) => setDeleteChallenge((current) => current && ({
                    ...current,
                    currentPassword: event.target.value,
                  }))}
                  required
                  type="password"
                  value={deleteChallenge.currentPassword}
                />
              </label>
              <label className="field-label">Your six-digit authenticator code
                <input
                  autoComplete="one-time-code"
                  className="field-input"
                  inputMode="numeric"
                  maxLength={6}
                  onChange={(event) => setDeleteChallenge((current) => current && ({
                    ...current,
                    totpCode: event.target.value.replace(/\D/g, '').slice(0, 6),
                  }))}
                  pattern="\d{6}"
                  required
                  value={deleteChallenge.totpCode}
                />
              </label>
              {deleteChallenge.error && (
                <p className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800" role="alert">
                  {deleteChallenge.error}
                </p>
              )}
              <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
                <button
                  className="button-secondary"
                  disabled={Boolean(deletingAccountId)}
                  onClick={() => setDeleteChallenge(null)}
                  type="button"
                >
                  Cancel
                </button>
                <button
                  className="button-primary"
                  disabled={Boolean(deletingAccountId) || !deleteChallenge.currentPassword || deleteChallenge.totpCode.length !== 6}
                  type="submit"
                >
                  {deletingAccountId ? 'Verifying and deleting…' : 'Verify and delete account'}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </main>
  );
}
