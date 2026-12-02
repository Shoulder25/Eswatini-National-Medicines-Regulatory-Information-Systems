import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../contexts/AuthContext.jsx';
import { PERMISSION_CODES } from '../config/roles.js';
import { closeRecall, createBatch, getBatchesRecalls, issueRecall } from '../services/batchesRecalls.js';

const initialBatch = { productCode: '', batchCode: '', manufactureDate: '', expiryDate: '' };
const recallFilters = ['All', 'Active', 'Closed'];

function formatDate(value) {
  if (!value) return '—';
  return new Intl.DateTimeFormat('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  }).format(new Date(value));
}

function classStyle(recallClass) {
  if (recallClass === 'I') return 'bg-rose-100 text-rose-800';
  if (recallClass === 'II') return 'bg-amber-100 text-amber-900';
  return 'bg-slate-100 text-slate-700';
}

function matchesSearch(value, query) {
  return String(value || '').toLocaleLowerCase().includes(query.trim().toLocaleLowerCase());
}

export default function BatchesRecallsPage() {
  const { user, idleTimeoutMinutes, signOut } = useAuth();
  const permissions = user.permissions || [];
  const mayManageBatches = permissions.includes(PERMISSION_CODES.MANAGE_REGISTRATION);
  const mayManageRecalls = permissions.includes(PERMISSION_CODES.MANAGE_RECALLS);
  const mayApprove = permissions.includes(PERMISSION_CODES.APPROVE_REGULATORY_DECISIONS);
  const mayCloseRecalls = mayManageRecalls || mayApprove;
  const [data, setData] = useState({ batches: [], recalls: [] });
  const [batch, setBatch] = useState(initialBatch);
  const [recall, setRecall] = useState({ recallClass: 'I', reason: '', batchIds: [] });
  const [closeReason, setCloseReason] = useState('');
  const [selectedRecall, setSelectedRecall] = useState(null);
  const [recallFilter, setRecallFilter] = useState('All');
  const [recallSearch, setRecallSearch] = useState('');
  const [batchSearch, setBatchSearch] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const navigate = useNavigate();

  const load = useCallback(async () => {
    setError('');
    setLoading(true);
    try {
      setData(await getBatchesRecalls());
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const activeRecallsByClass = useMemo(() => ({
    I: data.recalls.filter((row) => row.status === 'ACTIVE' && row.recall_class === 'I').length,
    II: data.recalls.filter((row) => row.status === 'ACTIVE' && row.recall_class === 'II').length,
    III: data.recalls.filter((row) => row.status === 'ACTIVE' && row.recall_class === 'III').length,
  }), [data.recalls]);

  const filteredRecalls = useMemo(() => data.recalls.filter((row) => {
    const matchesStatus = recallFilter === 'All' || row.status === recallFilter.toUpperCase();
    const searchValue = [
      row.recall_class,
      row.reason,
      row.batch_codes,
      row.batch_details,
      row.issued_by_name,
    ].join(' ');
    return matchesStatus && matchesSearch(searchValue, recallSearch);
  }), [data.recalls, recallFilter, recallSearch]);

  const filteredBatches = useMemo(() => data.batches.filter((row) => (
    matchesSearch(`${row.product_code} ${row.product_name} ${row.batch_code}`, batchSearch)
  )), [data.batches, batchSearch]);

  const recallsByBatchId = useMemo(() => {
    const result = new Map();
    data.recalls.forEach((row) => {
      (row.batch_ids || '').split(',').filter(Boolean).forEach((batchId) => {
        if (!result.has(batchId)) result.set(batchId, row);
      });
    });
    return result;
  }, [data.recalls]);

  function setBatchField(name, value) {
    setBatch((current) => ({ ...current, [name]: value }));
  }

  async function submitBatch(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await createBatch(batch);
      setBatch(initialBatch);
      setMessage('Batch recorded.');
      await load();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  async function submitRecall(event) {
    event.preventDefault();
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await issueRecall(recall);
      setRecall({ recallClass: 'I', reason: '', batchIds: [] });
      setMessage('Recall issued.');
      await load();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  async function submitClose(event) {
    event.preventDefault();
    if (!selectedRecall) return;
    setBusy(true);
    setError('');
    setMessage('');
    try {
      await closeRecall(selectedRecall.id, { reason: closeReason });
      setSelectedRecall(null);
      setCloseReason('');
      setMessage('Recall closed.');
      await load();
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleSignOut() {
    setSigningOut(true);
    setError('');
    try {
      await signOut();
      navigate('/login', { replace: true });
    } catch (requestError) {
      setError(requestError.message);
    } finally {
      setSigningOut(false);
    }
  }

  const firstName = user.name.trim().split(/\s+/)[0];
  const navLink = 'side-nav-link';
  const activeNavLink = `${navLink} bg-teal/10 font-semibold text-teal`;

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
        {mayApprove && (
          <>
            <p className="mb-2 mt-7 px-3 text-xs font-bold uppercase tracking-[0.14em] text-slate-500">Decisions</p>
            <nav aria-label="Decisions navigation" className="space-y-1">
              <Link className={navLink} onClick={() => setMenuOpen(false)} to="/dashboard#approvals">Approvals</Link>
              <Link className={navLink} onClick={() => setMenuOpen(false)} to="/dashboard#recent-decisions">Decision history</Link>
            </nav>
          </>
        )}
        {(mayManageBatches || mayManageRecalls) && (
          <>
            <p className="mb-2 mt-7 px-3 text-xs font-bold uppercase tracking-[0.14em] text-slate-500">Register</p>
            <nav aria-label="Register navigation" className="space-y-1">
              {mayManageBatches && (
                <Link className={navLink} onClick={() => setMenuOpen(false)} to="/registry-search">Medicines register</Link>
              )}
              <Link aria-current="page" className={activeNavLink} onClick={() => setMenuOpen(false)} to="/batches-recalls">
                Batches and recalls
              </Link>
            </nav>
          </>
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
          <div className="mx-auto flex max-w-[1600px] items-center justify-between gap-4 px-5 py-4 sm:px-8">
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

        <main className="mx-auto max-w-[1600px] px-5 py-8 sm:px-8 lg:px-10 lg:py-10">
          <header className="max-w-3xl">
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-teal">Register</p>
            <h1 className="mt-2 text-3xl font-semibold tracking-tight text-ink sm:text-4xl">Batches and recalls</h1>
            <p className="mt-3 text-base leading-6 text-slate-600">
              Track recalls by class and status, and the batches behind them. Closing a recall records your reason and decision.
            </p>
          </header>

          {error && <p className="mt-6 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800" role="alert">{error}</p>}
          {message && <p className="mt-6 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800" role="status">{message}</p>}

          <section aria-label="Recall summary" className="mt-8 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
            {[
              { label: 'Class I · active', count: activeRecallsByClass.I, description: 'Serious risk to health', tone: 'text-rose-700' },
              { label: 'Class II · active', count: activeRecallsByClass.II, description: 'Temporary or reversible risk', tone: 'text-amber-800' },
              { label: 'Class III · active', count: activeRecallsByClass.III, description: 'Unlikely to cause harm', tone: 'text-slate-600' },
              { label: 'Active recalls', count: data.recalls.filter((row) => row.status === 'ACTIVE').length, description: 'Require a closure reason', tone: 'text-slate-600' },
            ].map((card) => (
              <article className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm" key={card.label}>
                <h2 className={`text-xs font-bold uppercase tracking-[0.16em] ${card.tone}`}>{card.label}</h2>
                <p className="mt-3 text-4xl font-semibold tracking-tight text-ink">{loading ? '—' : card.count}</p>
                <p className="mt-2 text-sm text-slate-600">{card.description}</p>
              </article>
            ))}
          </section>

          {(mayManageBatches || mayManageRecalls) && (
            <section aria-label="Batch and recall actions" className="mt-8 grid gap-4 xl:grid-cols-2">
              {mayManageBatches && (
                <details className="group rounded-2xl border border-slate-200 bg-white shadow-sm">
                  <summary className="flex cursor-pointer list-none items-center justify-between px-6 py-5 font-semibold text-ink">
                    Record batch
                    <span aria-hidden="true" className="text-xl text-teal group-open:rotate-45">+</span>
                  </summary>
                  <form className="border-t border-slate-100 px-6 py-5" onSubmit={submitBatch}>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <label className="field-label">Product code
                        <input className="field-input" maxLength={64} onChange={(event) => setBatchField('productCode', event.target.value)} required value={batch.productCode} />
                      </label>
                      <label className="field-label">Batch code
                        <input className="field-input" maxLength={100} onChange={(event) => setBatchField('batchCode', event.target.value)} required value={batch.batchCode} />
                      </label>
                      <label className="field-label">Manufacture date
                        <input className="field-input" onChange={(event) => setBatchField('manufactureDate', event.target.value)} type="date" value={batch.manufactureDate} />
                      </label>
                      <label className="field-label">Expiry date
                        <input className="field-input" onChange={(event) => setBatchField('expiryDate', event.target.value)} required type="date" value={batch.expiryDate} />
                      </label>
                    </div>
                    <button className="button-primary mt-5" disabled={busy} type="submit">Save batch</button>
                  </form>
                </details>
              )}
              {mayManageRecalls && (
                <details className="group rounded-2xl border border-slate-200 bg-white shadow-sm">
                  <summary className="flex cursor-pointer list-none items-center justify-between px-6 py-5 font-semibold text-ink">
                    Issue recall
                    <span aria-hidden="true" className="text-xl text-teal group-open:rotate-45">+</span>
                  </summary>
                  <form className="border-t border-slate-100 px-6 py-5" onSubmit={submitRecall}>
                    <div className="grid gap-4 sm:grid-cols-2">
                      <label className="field-label">Recall class
                        <select className="field-input" onChange={(event) => setRecall({ ...recall, recallClass: event.target.value })} value={recall.recallClass}>
                          <option value="I">Class I — serious risk</option>
                          <option value="II">Class II — temporary risk</option>
                          <option value="III">Class III — low risk</option>
                        </select>
                      </label>
                      <label className="field-label">Reason
                        <textarea className="field-input min-h-24" maxLength={10000} onChange={(event) => setRecall({ ...recall, reason: event.target.value })} required value={recall.reason} />
                      </label>
                      <label className="field-label sm:col-span-2">Affected batches
                        <select
                          className="field-input min-h-28"
                          disabled={!data.batches.length}
                          multiple
                          onChange={(event) => setRecall({
                            ...recall,
                            batchIds: Array.from(event.target.selectedOptions, (option) => option.value),
                          })}
                          required
                          value={recall.batchIds}
                        >
                          {data.batches.map((row) => (
                            <option key={row.id} value={row.id}>{row.product_code} · {row.product_name} · {row.batch_code}</option>
                          ))}
                        </select>
                        {!data.batches.length && <span className="mt-1 block text-xs font-normal text-slate-500">Record a batch before issuing a recall.</span>}
                      </label>
                    </div>
                    <button className="button-primary mt-5" disabled={busy || !data.batches.length} type="submit">Issue recall</button>
                  </form>
                </details>
              )}
            </section>
          )}

          <section aria-label="Recalls" className="mt-8 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="flex flex-col gap-4 border-b border-slate-200 px-5 py-5 lg:flex-row lg:items-center lg:justify-between sm:px-6">
              <h2 className="text-xl font-semibold text-ink">Recalls</h2>
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                <div aria-label="Filter recalls by status" className="flex flex-wrap gap-2" role="group">
                  {recallFilters.map((filter) => (
                    <button
                      aria-pressed={recallFilter === filter}
                      className={`rounded-full border px-4 py-2 text-sm font-semibold transition ${
                        recallFilter === filter
                          ? 'border-ink bg-ink text-white'
                          : 'border-slate-300 bg-white text-ink hover:bg-slate-50'
                      }`}
                      key={filter}
                      onClick={() => setRecallFilter(filter)}
                      type="button"
                    >
                      {filter}
                    </button>
                  ))}
                </div>
                <input
                  aria-label="Search recalls"
                  className="field-input min-w-64"
                  onChange={(event) => setRecallSearch(event.target.value)}
                  placeholder="Search product, batch or reason"
                  type="search"
                  value={recallSearch}
                />
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1050px] text-left text-sm">
                <thead className="border-b border-slate-200 text-xs uppercase tracking-[0.12em] text-slate-500">
                  <tr>
                    <th className="px-5 py-3 sm:px-6">Class</th>
                    <th className="px-4 py-3">Medicine and batch</th>
                    <th className="px-4 py-3">Reason</th>
                    <th className="px-4 py-3">Issued</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-5 py-3 sm:px-6">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredRecalls.map((row) => (
                    <tr key={row.id}>
                      <td className="px-5 py-4 sm:px-6">
                        <span className={`inline-flex rounded-full px-3 py-1 text-xs font-bold ${classStyle(row.recall_class)}`}>
                          Class {row.recall_class}
                        </span>
                      </td>
                      <td className="max-w-72 px-4 py-4">
                        <p className="font-semibold text-ink">{(row.batch_details || '').split(' | ').filter(Boolean).join(', ') || 'No batch details'}</p>
                        <p className="mt-1 text-xs text-slate-500">Batch {row.batch_codes || '—'}</p>
                      </td>
                      <td className="max-w-64 px-4 py-4 text-slate-700">{row.reason}</td>
                      <td className="whitespace-nowrap px-4 py-4 text-slate-700">
                        {formatDate(row.issued_at)}
                        <span className="mt-0.5 block text-xs text-slate-500">by {row.issued_by_name}</span>
                      </td>
                      <td className="px-4 py-4">
                        <span className={`inline-flex whitespace-nowrap rounded-full px-3 py-1 text-xs font-semibold ${
                          row.status === 'ACTIVE' ? 'bg-teal/10 text-teal' : 'bg-slate-100 text-slate-700'
                        }`}>
                          {row.status === 'ACTIVE' ? 'Active' : `Closed ${formatDate(row.closed_at)}`}
                        </span>
                      </td>
                      <td className="px-5 py-4 sm:px-6">
                        {row.status === 'ACTIVE' && mayCloseRecalls ? (
                          <button
                            className={mayApprove ? 'button-primary whitespace-nowrap' : 'button-secondary whitespace-nowrap'}
                            onClick={() => {
                              setSelectedRecall(row);
                              setCloseReason('');
                              setError('');
                            }}
                            type="button"
                          >
                            {mayApprove ? 'Review closure' : 'Close recall'}
                          </button>
                        ) : <span className="text-slate-400">—</span>}
                      </td>
                    </tr>
                  ))}
                  {!loading && !filteredRecalls.length && (
                    <tr><td className="px-6 py-10 text-center text-slate-500" colSpan="6">No recalls match this filter.</td></tr>
                  )}
                  {loading && (
                    <tr><td className="px-6 py-10 text-center text-slate-500" colSpan="6">Loading recalls…</td></tr>
                  )}
                </tbody>
              </table>
            </div>
            {selectedRecall && (
              <form className="border-t border-slate-200 bg-slate-50 px-5 py-5 sm:px-6" onSubmit={submitClose}>
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <h3 className="font-semibold text-ink">Close Class {selectedRecall.recall_class} recall</h3>
                    <p className="mt-1 text-sm text-slate-600">Add the reason for closing this recall. This decision is recorded in the audit history.</p>
                  </div>
                  <button className="text-sm font-semibold text-slate-600 hover:text-ink" onClick={() => setSelectedRecall(null)} type="button">Cancel</button>
                </div>
                <label className="field-label mt-4 block">Closure reason
                  <textarea className="field-input mt-2 min-h-24" maxLength={10000} onChange={(event) => setCloseReason(event.target.value)} required value={closeReason} />
                </label>
                <button className="button-primary mt-4" disabled={busy} type="submit">{busy ? 'Saving…' : 'Confirm closure'}</button>
              </form>
            )}
          </section>

          <section aria-label="Batches" className="mt-8 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
            <div className="flex flex-col gap-4 border-b border-slate-200 px-5 py-5 sm:flex-row sm:items-center sm:justify-between sm:px-6">
              <h2 className="text-xl font-semibold text-ink">Batches</h2>
              <input
                aria-label="Search batches"
                className="field-input min-w-64"
                onChange={(event) => setBatchSearch(event.target.value)}
                placeholder="Search product code, name or batch"
                type="search"
                value={batchSearch}
              />
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] text-left text-sm">
                <thead className="border-b border-slate-200 text-xs uppercase tracking-[0.12em] text-slate-500">
                  <tr>
                    <th className="px-5 py-3 sm:px-6">Batch</th>
                    <th className="px-4 py-3">Medicine</th>
                    <th className="px-4 py-3">Manufactured</th>
                    <th className="px-4 py-3">Expires</th>
                    <th className="px-5 py-3 sm:px-6">Recall</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredBatches.map((row) => {
                    const relatedRecall = recallsByBatchId.get(row.id);
                    return (
                      <tr key={row.id}>
                        <td className="px-5 py-4 font-semibold text-ink sm:px-6">{row.batch_code}</td>
                        <td className="px-4 py-4">
                          <p className="font-medium text-ink">{row.product_name}</p>
                          <p className="text-xs text-slate-500">{row.product_code}</p>
                        </td>
                        <td className="whitespace-nowrap px-4 py-4 text-slate-700">{formatDate(row.manufacture_date)}</td>
                        <td className="whitespace-nowrap px-4 py-4 text-slate-700">{formatDate(row.expiry_date)}</td>
                        <td className="px-5 py-4 sm:px-6">
                          {relatedRecall ? (
                            <span className={`inline-flex rounded-full px-3 py-1 text-xs font-bold ${classStyle(relatedRecall.recall_class)}`}>
                              Class {relatedRecall.recall_class}
                            </span>
                          ) : <span className="text-slate-500">None</span>}
                        </td>
                      </tr>
                    );
                  })}
                  {!loading && !filteredBatches.length && (
                    <tr><td className="px-6 py-10 text-center text-slate-500" colSpan="5">No batches match this search.</td></tr>
                  )}
                  {loading && (
                    <tr><td className="px-6 py-10 text-center text-slate-500" colSpan="5">Loading batches…</td></tr>
                  )}
                </tbody>
              </table>
            </div>
            <p className="border-t border-slate-100 px-5 py-4 text-sm text-slate-500 sm:px-6">
              Staff with the appropriate permissions record batches, issue recalls, and document closure decisions.
            </p>
          </section>
        </main>
      </div>
    </div>
  );
}
