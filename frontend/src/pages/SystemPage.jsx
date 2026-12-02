import { useEffect, useState } from 'react';
import { useAuth } from '../contexts/AuthContext.jsx';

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

export default function SystemPage() {
  const { idleTimeoutMinutes } = useAuth();
  const [health, setHealth] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    getSystemHealth()
      .then((result) => {
        if (active) setHealth(result);
      })
      .catch((requestError) => {
        if (active) setError(requestError.message || 'Could not load system health.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => { active = false; };
  }, []);

  return (
    <main className="mx-auto max-w-7xl px-5 py-10 sm:px-8">
      <header>
        <p className="text-xs font-bold uppercase tracking-[0.18em] text-teal">IT Administrator</p>
        <h1 className="mt-2 text-3xl font-semibold tracking-tight text-ink">System</h1>
        <p className="mt-3 max-w-3xl text-sm leading-6 text-slate-600">
          Monitor service availability and review account and session rules.
        </p>
      </header>

      <div className="mt-8 grid gap-5 lg:grid-cols-2">
        <section aria-labelledby="health-heading" className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6">
          <h2 className="text-lg font-semibold text-ink" id="health-heading">System health</h2>
          <div className="mt-4 flex items-center justify-between gap-4 border-t border-slate-100 pt-4">
            <div>
              <p className="text-sm font-semibold text-ink">Database connection</p>
              <p className="mt-1 text-sm text-slate-600">
                {error ? error : health?.database === 'ok' ? 'Responding normally' : loading ? 'Checking…' : 'Status unavailable'}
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
    </main>
  );
}
