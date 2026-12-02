import { useEffect, useState } from 'react';
import { useAuth } from '../contexts/AuthContext.jsx';
import AuthenticatorEnrollment from '../components/AuthenticatorEnrollment.jsx';
import PasswordInput from '../components/PasswordInput.jsx';
import RecoveryCodes from '../components/RecoveryCodes.jsx';
import {
  beginMyAccountMfaSetup,
  changeMyAccountPassword,
  completeMyAccountMfaSetup,
  getMyAccountActivity,
  getMyAccountProfile,
  updateMyAccountProfile,
} from '../services/myAccount.js';

function activityLabel(action) {
  const knownLabels = {
    LOGIN_SUCCEEDED: 'Successful sign-in',
    LOGOUT: 'Signed out',
    PROFILE_UPDATED: 'Profile updated',
    PASSWORD_CHANGED: 'Password changed',
    MFA_SETUP_STARTED: 'Authenticator setup started',
    MFA_SETUP_COMPLETED: 'Authenticator enabled',
    MFA_RESET_STARTED: 'Authenticator reset started',
    MFA_RESET_COMPLETED: 'Authenticator reset',
  };
  return knownLabels[action] || action.toLowerCase().replace(/_/g, ' ');
}

function formatActivityTime(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Time unavailable' : date.toLocaleString();
}

export default function MyAccountPage() {
  const { updateUser } = useAuth();
  const [profile, setProfile] = useState(null);
  const [profileForm, setProfileForm] = useState({ name: '', phoneNumber: '', jobTitle: '', department: '' });
  const [activity, setActivity] = useState([]);
  const [profileError, setProfileError] = useState('');
  const [activityError, setActivityError] = useState('');
  const [securityError, setSecurityError] = useState('');
  const [notice, setNotice] = useState('');
  const [loading, setLoading] = useState(true);
  const [profileBusy, setProfileBusy] = useState(false);
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [mfaBusy, setMfaBusy] = useState(false);
  const [passwordMfaOpen, setPasswordMfaOpen] = useState(false);
  const [passwordMfaCode, setPasswordMfaCode] = useState('');
  const [showCurrentPassword, setShowCurrentPassword] = useState(false);
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [passwordForm, setPasswordForm] = useState({
    currentPassword: '',
    newPassword: '',
    confirmPassword: '',
  });
  const [mfaCredentials, setMfaCredentials] = useState({
    currentPassword: '',
    totpCode: '',
    recoveryCode: '',
  });
  const [usingRecoveryCode, setUsingRecoveryCode] = useState(false);
  const [enrollment, setEnrollment] = useState(null);
  const [enrollmentCode, setEnrollmentCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState(null);
  const [copiedEnrollmentKey, setCopiedEnrollmentKey] = useState(false);

  useEffect(() => {
    let active = true;
    Promise.allSettled([getMyAccountProfile(), getMyAccountActivity()])
      .then(([profileResult, activityResult]) => {
        if (!active) return;
        if (profileResult.status === 'fulfilled') {
          setProfile(profileResult.value);
          setProfileForm({
            name: profileResult.value.name || '',
            phoneNumber: profileResult.value.phoneNumber || '',
            jobTitle: profileResult.value.jobTitle || '',
            department: profileResult.value.department || '',
          });
        } else {
          setProfileError(profileResult.reason.message || 'Could not load your profile.');
        }
        if (activityResult.status === 'fulfilled') setActivity(activityResult.value);
        else setActivityError(activityResult.reason.message || 'Could not load account activity.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => { active = false; };
  }, []);

  function updateProfileField(field, value) {
    setProfileForm((current) => ({ ...current, [field]: value }));
  }

  async function refreshActivity() {
    try {
      setActivity(await getMyAccountActivity());
      setActivityError('');
    } catch (requestError) {
      setActivityError(requestError.message || 'Could not refresh account activity.');
    }
  }

  async function saveProfile(event) {
    event.preventDefault();
    setProfileError('');
    setNotice('');
    setProfileBusy(true);
    try {
      const updated = await updateMyAccountProfile(profileForm);
      setProfile(updated);
      updateUser({ name: updated.name });
      setProfileForm({
        name: updated.name || '',
        phoneNumber: updated.phoneNumber || '',
        jobTitle: updated.jobTitle || '',
        department: updated.department || '',
      });
      setNotice('Your profile was updated.');
      await refreshActivity();
    } catch (requestError) {
      setProfileError(requestError.message);
    } finally {
      setProfileBusy(false);
    }
  }

  async function savePassword(event) {
    event.preventDefault();
    setSecurityError('');
    setNotice('');
    if (passwordForm.newPassword !== passwordForm.confirmPassword) {
      setSecurityError('The new passwords do not match.');
      return;
    }

    setPasswordMfaCode('');
    setPasswordMfaOpen(true);
  }

  async function confirmPasswordChange(event) {
    event.preventDefault();
    setSecurityError('');
    setPasswordBusy(true);
    try {
      const result = await changeMyAccountPassword({
        ...passwordForm,
        totpCode: passwordMfaCode,
      });
      setPasswordForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
      setPasswordMfaCode('');
      setPasswordMfaOpen(false);
      setNotice(`Password updated. ${result.otherSessionsRevoked} other session${result.otherSessionsRevoked === 1 ? ' was' : 's were'} signed out.`);
      await refreshActivity();
    } catch (requestError) {
      setSecurityError(requestError.message);
    } finally {
      setPasswordBusy(false);
    }
  }

  async function startMfaSetup(event) {
    event.preventDefault();
    setSecurityError('');
    setNotice('');
    setMfaBusy(true);
    try {
      const credentials = { currentPassword: mfaCredentials.currentPassword };
      if (profile?.mfaEnabled) {
        if (usingRecoveryCode) credentials.recoveryCode = mfaCredentials.recoveryCode;
        else credentials.totpCode = mfaCredentials.totpCode;
      }
      const pendingEnrollment = await beginMyAccountMfaSetup(credentials);
      setEnrollment(pendingEnrollment);
      setEnrollmentCode('');
      setCopiedEnrollmentKey(false);
      setMfaCredentials({ currentPassword: '', totpCode: '', recoveryCode: '' });
    } catch (requestError) {
      setSecurityError(requestError.message);
    } finally {
      setMfaBusy(false);
    }
  }

  async function completeMfaSetup(event) {
    event.preventDefault();
    setSecurityError('');
    setMfaBusy(true);
    try {
      const result = await completeMyAccountMfaSetup({
        enrollmentToken: enrollment.enrollmentToken,
        totpCode: enrollmentCode,
      });
      setProfile((current) => ({ ...current, mfaEnabled: result.mfaEnabled }));
      setEnrollment(null);
      setRecoveryCodes(result.recoveryCodes);
      setEnrollmentCode('');
      setNotice(`Authenticator updated. ${result.otherSessionsRevoked} other session${result.otherSessionsRevoked === 1 ? ' was' : 's were'} signed out.`);
      await refreshActivity();
    } catch (requestError) {
      setSecurityError(requestError.message);
    } finally {
      setMfaBusy(false);
    }
  }

  async function dismissRecoveryCodes() {
    setRecoveryCodes(null);
    await refreshActivity();
  }

  async function copyEnrollmentKey() {
    try {
      await navigator.clipboard.writeText(enrollment.totpSecret);
      setCopiedEnrollmentKey(true);
    } catch {
      setSecurityError('Could not copy the authenticator key. Select and copy it manually.');
    }
  }

  return (
    <main className="mx-auto max-w-7xl px-5 py-10 sm:px-8">
      <header>
        <p className="text-xs font-bold uppercase tracking-[0.18em] text-teal">Staff account</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-ink">My account</h1>
        <p className="mt-3 max-w-3xl text-sm leading-6 text-slate-600">
          Keep your identity details current, protect your sign-in, and review your recent account activity.
        </p>
      </header>

      {notice && <p className="mt-6 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800" role="status">{notice}</p>}

      <div className="mt-8 grid gap-6">
        <section aria-labelledby="profile-heading" className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          <div className="mb-6">
            <h2 className="text-xl font-semibold text-ink" id="profile-heading">Profile and identity</h2>
            <p className="mt-1 text-sm text-slate-600">Update your contact and position details. Your official sign-in email is managed by the IT Administrator.</p>
          </div>
          {loading && !profile ? (
            <p className="text-sm text-slate-600" role="status">Loading your profile…</p>
          ) : profileError ? (
            <p className="text-sm text-rose-700" role="alert">{profileError}</p>
          ) : profile ? (
            <form className="grid gap-4 md:grid-cols-2" onSubmit={saveProfile}>
              <label className="field-label">Full name
                <input autoComplete="name" className="field-input" maxLength={160} onChange={(event) => updateProfileField('name', event.target.value)} required value={profileForm.name} />
              </label>
              <label className="field-label">Official work email
                <input className="field-input bg-slate-50" readOnly value={profile.email} />
              </label>
              <label className="field-label">Phone number
                <input autoComplete="tel" className="field-input" maxLength={32} onChange={(event) => updateProfileField('phoneNumber', event.target.value)} type="tel" value={profileForm.phoneNumber} />
              </label>
              <label className="field-label">Job title
                <input className="field-input" maxLength={120} onChange={(event) => updateProfileField('jobTitle', event.target.value)} value={profileForm.jobTitle} />
              </label>
              <label className="field-label md:col-span-2">Department
                <input className="field-input" maxLength={120} onChange={(event) => updateProfileField('department', event.target.value)} value={profileForm.department} />
              </label>
              <p className="text-sm text-slate-600 md:col-span-2">
                Current role: <strong className="text-ink">{profile.roleLabel}</strong>
              </p>
              {profileError && <p className="text-sm text-rose-700 md:col-span-2" role="alert">{profileError}</p>}
              <button className="button-primary md:col-span-2" disabled={profileBusy || loading} type="submit">
                {profileBusy ? 'Saving profile…' : 'Save profile'}
              </button>
            </form>
          ) : null}
        </section>

        <section aria-labelledby="security-heading" className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm sm:p-8">
          <div className="mb-6">
            <h2 className="text-xl font-semibold text-ink" id="security-heading">Authentication and security</h2>
            <p className="mt-1 text-sm text-slate-600">Password changes require your current authenticator code and sign out your other active sessions.</p>
          </div>

          {securityError && !passwordMfaOpen && <p className="mb-5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800" role="alert">{securityError}</p>}

          <div className={profile?.mfaEnabled ? 'grid gap-8 xl:grid-cols-2' : 'grid gap-8'}>
            <form className="grid content-start gap-4" onSubmit={savePassword}>
              <h3 className="text-lg font-semibold text-ink">Change password</h3>
              <label className="field-label">Current password
                <PasswordInput
                  autoComplete="current-password"
                  maxLength={1024}
                  onChange={(event) => setPasswordForm((current) => ({ ...current, currentPassword: event.target.value }))}
                  onToggle={() => setShowCurrentPassword((current) => !current)}
                  required
                  value={passwordForm.currentPassword}
                  visible={showCurrentPassword}
                />
              </label>
              <label className="field-label">New password
                <PasswordInput
                  autoComplete="new-password"
                  maxLength={1024}
                  minLength={12}
                  onChange={(event) => setPasswordForm((current) => ({ ...current, newPassword: event.target.value }))}
                  onToggle={() => setShowNewPassword((current) => !current)}
                  required
                  value={passwordForm.newPassword}
                  visible={showNewPassword}
                />
              </label>
              <label className="field-label">Confirm new password
                <PasswordInput
                  autoComplete="new-password"
                  maxLength={1024}
                  minLength={12}
                  onChange={(event) => setPasswordForm((current) => ({ ...current, confirmPassword: event.target.value }))}
                  onToggle={() => setShowConfirmPassword((current) => !current)}
                  required
                  value={passwordForm.confirmPassword}
                  visible={showConfirmPassword}
                />
              </label>
              <p className="text-xs leading-5 text-slate-500">Use at least 12 characters. Your current session will remain active.</p>
              <button className="button-primary" disabled={passwordBusy} type="submit">
                Update password
              </button>
            </form>

            {profile?.mfaEnabled && (
              <div className="grid content-start gap-4">
                <div>
                  <h3 className="text-lg font-semibold text-ink">Authenticator app</h3>
                  <p className="mt-1 text-sm text-slate-600">
                    Status: <strong className="text-ink">Enabled</strong>
                  </p>
                </div>

                {recoveryCodes ? (
                  <div className="rounded-xl border border-amber-200 bg-amber-50 p-5">
                    <h4 className="font-semibold text-amber-950">Save your new recovery codes</h4>
                    <p className="mt-1 text-sm leading-5 text-amber-900">These one-time codes replace your previous unused recovery codes and will not be shown again.</p>
                    <RecoveryCodes codes={recoveryCodes} />
                    <button className="button-primary mt-5" onClick={dismissRecoveryCodes} type="button">I saved my recovery codes</button>
                  </div>
                ) : enrollment ? (
                  <div className="rounded-xl border border-teal/20 bg-teal/5 p-5">
                    <p className="text-sm leading-6 text-slate-600">
                      Scan the code or enter the setup key in your authenticator app. This setup expires in {enrollment.expiresInMinutes} minutes.
                    </p>
                    <AuthenticatorEnrollment
                      secret={enrollment.totpSecret}
                      uri={enrollment.otpauthUri}
                      copied={copiedEnrollmentKey}
                      onCopy={copyEnrollmentKey}
                    />
                    <form className="mt-5 grid gap-4" onSubmit={completeMfaSetup}>
                      <label className="field-label">New authenticator code
                        <input autoComplete="one-time-code" className="field-input font-mono tracking-widest" inputMode="numeric" maxLength={6} onChange={(event) => setEnrollmentCode(event.target.value.replace(/\D/g, '').slice(0, 6))} pattern="[0-9]{6}" required value={enrollmentCode} />
                      </label>
                      <button className="button-primary" disabled={mfaBusy} type="submit">
                        {mfaBusy ? 'Verifying authenticator…' : 'Verify and finish reset'}
                      </button>
                    </form>
                  </div>
                ) : (
                  <form className="grid gap-4 rounded-xl border border-slate-200 p-5" onSubmit={startMfaSetup}>
                    <p className="text-sm leading-6 text-slate-600">
                      Reset your authenticator by confirming your password and current authenticator or a recovery code. Your current authenticator remains active until the replacement is verified.
                    </p>
                    <label className="field-label">Current password
                      <input autoComplete="current-password" className="field-input" onChange={(event) => setMfaCredentials((current) => ({ ...current, currentPassword: event.target.value }))} required type="password" value={mfaCredentials.currentPassword} />
                    </label>
                    <button className="justify-self-start text-sm font-semibold text-teal underline-offset-2 hover:underline" onClick={() => setUsingRecoveryCode((current) => !current)} type="button">
                      {usingRecoveryCode ? 'Use authenticator code instead' : 'Use a recovery code instead'}
                    </button>
                    <label className="field-label">
                      {usingRecoveryCode ? 'Unused recovery code' : 'Current authenticator code'}
                      <input
                        autoComplete={usingRecoveryCode ? 'off' : 'one-time-code'}
                        className="field-input font-mono tracking-widest"
                        maxLength={usingRecoveryCode ? 10 : 6}
                        onChange={(event) => setMfaCredentials((current) => ({
                          ...current,
                          [usingRecoveryCode ? 'recoveryCode' : 'totpCode']: usingRecoveryCode
                            ? event.target.value.replace(/[^a-f0-9]/gi, '').slice(0, 10).toUpperCase()
                            : event.target.value.replace(/\D/g, '').slice(0, 6),
                        }))}
                        required
                        value={usingRecoveryCode ? mfaCredentials.recoveryCode : mfaCredentials.totpCode}
                      />
                    </label>
                    <button className="button-primary" disabled={mfaBusy || !profile} type="submit">
                      {mfaBusy ? 'Verifying account…' : 'Reset authenticator'}
                    </button>
                  </form>
                )}
              </div>
            )}
          </div>
        </section>

        <section aria-labelledby="activity-heading" className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
          <div className="border-b border-slate-100 px-6 py-5 sm:px-8">
            <h2 className="text-xl font-semibold text-ink" id="activity-heading">Audit and activity log</h2>
            <p className="mt-1 text-sm text-slate-600">Your recent successful sign-ins, sign-outs, and administrative actions.</p>
          </div>
          {activityError ? (
            <p className="px-6 py-5 text-sm text-rose-700 sm:px-8" role="alert">{activityError}</p>
          ) : loading ? (
            <p className="px-6 py-5 text-sm text-slate-600 sm:px-8" role="status">Loading account activity…</p>
          ) : activity.length === 0 ? (
            <p className="px-6 py-5 text-sm text-slate-600 sm:px-8">No account activity is available yet.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {activity.map((entry, index) => (
                <li className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 sm:px-8" key={`${entry.createdAt}-${entry.action}-${index}`}>
                  <div>
                    <p className="font-medium text-ink">{activityLabel(entry.action)}</p>
                    {entry.entityName && <p className="mt-1 text-xs text-slate-500">Item: {entry.entityName}</p>}
                  </div>
                  <time className="text-sm text-slate-600" dateTime={entry.createdAt}>{formatActivityTime(entry.createdAt)}</time>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>

      {passwordMfaOpen && (
        <div className="fixed inset-0 z-50 grid place-items-center overflow-y-auto bg-ink/50 p-4" role="presentation">
          <section
            aria-labelledby="password-mfa-dialog-title"
            aria-modal="true"
            className="my-auto w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl sm:p-8"
            role="dialog"
          >
            <h2 className="text-xl font-semibold text-ink" id="password-mfa-dialog-title">Verify password change</h2>
            <p className="mt-2 text-sm leading-6 text-slate-600">
              Enter the current six-digit code from your authenticator app to confirm this password change.
            </p>
            {securityError && <p className="mt-4 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800" role="alert">{securityError}</p>}
            <form className="mt-6 grid gap-4" onSubmit={confirmPasswordChange}>
              <label className="field-label" htmlFor="password-change-mfa-code">Authenticator code
                <input
                  autoComplete="one-time-code"
                  autoFocus
                  className="field-input font-mono tracking-widest"
                  id="password-change-mfa-code"
                  inputMode="numeric"
                  maxLength={6}
                  onChange={(event) => setPasswordMfaCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
                  pattern="[0-9]{6}"
                  required
                  value={passwordMfaCode}
                />
              </label>
              <p className="text-xs leading-5 text-slate-500">If the code expires before you confirm, enter the next code shown in your authenticator.</p>
              <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
                <button
                  className="button-secondary"
                  disabled={passwordBusy}
                  onClick={() => {
                    setPasswordMfaOpen(false);
                    setPasswordMfaCode('');
                    setSecurityError('');
                  }}
                  type="button"
                >
                  Cancel
                </button>
                <button className="button-primary" disabled={passwordBusy} type="submit">
                  {passwordBusy ? 'Verifying…' : 'Confirm password change'}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </main>
  );
}
