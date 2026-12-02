import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import AuthenticatorEnrollment from '../components/AuthenticatorEnrollment.jsx';
import PasswordInput from '../components/PasswordInput.jsx';
import { completeStaffSetup, inspectStaffSetupToken } from '../services/staffAccounts.js';

export default function StaffSetupPage() {
  const location = useLocation();
  const navigate = useNavigate();
  const [token] = useState(() => new URLSearchParams(window.location.search).get('token') || '');
  const [staff, setStaff] = useState(null);
  const [password, setPassword] = useState('');
  const [confirmation, setConfirmation] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmation, setShowConfirmation] = useState(false);
  const [totpCode, setTotpCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState([]);
  const [copied, setCopied] = useState(false);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (location.search) navigate('/setup-staff', { replace: true });
  }, [location.search, navigate]);

  useEffect(() => {
    let active = true;
    if (!token) {
      setError('This setup link is missing or invalid. Contact your IT Administrator for a new link.');
      setLoading(false);
      return () => { active = false; };
    }

    inspectStaffSetupToken(token)
      .then((result) => {
        if (active) setStaff(result);
      })
      .catch((requestError) => {
        if (active) setError(requestError.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => { active = false; };
  }, [token]);

  async function copySecret() {
    try {
      await navigator.clipboard.writeText(staff.totpSecret);
      setCopied(true);
    } catch {
      setError('Could not copy the authenticator key. Select and copy it manually.');
    }
  }

  async function submit(event) {
    event.preventDefault();
    setError('');
    if (password !== confirmation) {
      setError('The passwords do not match.');
      return;
    }
    setSubmitting(true);
    try {
      const result = await completeStaffSetup({ token, password, totpCode });
      setRecoveryCodes(result.recoveryCodes || []);
      setStaff(null);
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSubmitting(false);
    }
  }

  if (recoveryCodes.length) {
    return (
      <main className="grid min-h-screen place-items-center bg-mist px-5 py-10">
        <section className="w-full max-w-lg rounded-3xl bg-white p-8 shadow-card sm:p-10">
          <h1 className="text-2xl font-semibold text-ink">Account setup complete</h1>
          <p className="mt-3 text-sm leading-6 text-slate-600">Save these one-time recovery codes in a secure place. They will not be shown again.</p>
          <div className="mt-4 grid grid-cols-2 gap-2 rounded-xl bg-slate-50 p-4 font-mono text-sm font-semibold text-ink">
            {recoveryCodes.map((code) => <code key={code}>{code}</code>)}
          </div>
          <Link className="button-primary mt-7" to="/login">Go to sign in</Link>
        </section>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-mist px-5 py-10 sm:px-8">
      <div className="mx-auto max-w-2xl">
        <Link className="text-sm font-semibold text-teal hover:underline" to="/login">Back to sign in</Link>
        <section className="mt-6 rounded-3xl bg-white p-6 shadow-card sm:p-10">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-teal">Staff account setup</p>
          <h1 className="mt-2 text-3xl font-semibold tracking-tight text-ink">Set your password and authenticator</h1>
          {loading ? (
            <p className="mt-6 text-sm text-slate-600" role="status">Verifying the single-use setup link…</p>
          ) : staff ? (
            <>
              <p className="mt-3 text-sm leading-6 text-slate-600">
                This link is for <strong className="text-ink">{staff.name}</strong> ({staff.email}) as {staff.roleLabel}. It expires {new Date(staff.expiresAt).toLocaleString()}.
              </p>
              <div className="mt-7 rounded-2xl border border-teal/20 bg-teal/5 p-5">
                <h2 className="font-semibold text-ink">Enroll your authenticator</h2>
                <p className="mt-2 text-sm leading-6 text-slate-600">Add this account in an authenticator app with the key or QR code below, then enter its current six-digit code.</p>
                <AuthenticatorEnrollment copied={copied} onCopy={copySecret} secret={staff.totpSecret} uri={staff.otpauthUri} />
              </div>
              <form className="mt-7 grid gap-5" onSubmit={submit}>
                <label className="field-label">
                  Password (at least 12 characters)
                  <PasswordInput autoComplete="new-password" maxLength={1024} minLength={12} onChange={(event) => setPassword(event.target.value)} onToggle={() => setShowPassword((current) => !current)} required value={password} visible={showPassword} />
                </label>
                <label className="field-label">
                  Confirm password
                  <PasswordInput autoComplete="new-password" maxLength={1024} minLength={12} onChange={(event) => setConfirmation(event.target.value)} onToggle={() => setShowConfirmation((current) => !current)} required value={confirmation} visible={showConfirmation} />
                </label>
                <label className="field-label">
                  Current authenticator code
                  <input autoComplete="one-time-code" className="field-input" inputMode="numeric" maxLength={6} onChange={(event) => setTotpCode(event.target.value.replace(/\D/g, '').slice(0, 6))} pattern="[0-9]{6}" required value={totpCode} />
                </label>
                {error && <p className="text-sm text-rose-700" role="alert">{error}</p>}
                <button className="button-primary" disabled={submitting} type="submit">
                  {submitting ? 'Saving securely…' : 'Complete account setup'}
                </button>
              </form>
            </>
          ) : (
            <p className="mt-4 text-sm leading-6 text-rose-700" role="alert">{error}</p>
          )}
          {error && staff && <p className="mt-4 text-sm text-rose-700" role="alert">{error}</p>}
        </section>
      </div>
    </main>
  );
}
