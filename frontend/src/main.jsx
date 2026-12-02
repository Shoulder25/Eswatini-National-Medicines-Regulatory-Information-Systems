import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, useLocation, useNavigate } from 'react-router-dom';
import App from './App.jsx';
import { PERMISSION_CODES } from './config/roles.js';
import { AuthProvider, useAuth } from './contexts/AuthContext.jsx';
import './styles.css';

function PageBackButton() {
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuth();
  const permissions = user?.permissions || [];
  const hasDashboardSidebar = location.pathname === '/dashboard' &&
    !permissions.includes(PERMISSION_CODES.MANAGE_SYSTEM) &&
    !permissions.includes(PERMISSION_CODES.APPROVE_REGULATORY_DECISIONS);

  if (location.pathname === '/' || location.pathname === '/dashboard') return null;

  function handleBack() {
    const historyIndex = window.history.state?.idx;
    if (typeof historyIndex === 'number' && historyIndex > 0) {
      navigate(-1);
      return;
    }

    let fallback = user ? '/dashboard' : '/login';
    if (location.pathname === '/login') fallback = '/public-register';
    navigate(fallback, { replace: true });
  }

  return (
    <button
      aria-label="Go back"
      className={`fixed ${hasDashboardSidebar ? 'left-[17rem]' : 'left-5'} top-5 z-[60] grid h-11 w-11 place-items-center rounded-full border border-slate-200 bg-white text-ink shadow-card transition hover:-translate-x-0.5 hover:bg-slate-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal`}
      onClick={handleBack}
      title="Go back"
      type="button"
    >
      <svg aria-hidden="true" className="h-5 w-5" fill="none" viewBox="0 0 24 24">
        <path d="M19 12H5m0 0 7 7m-7-7 7-7" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="2" />
      </svg>
    </button>
  );
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <PageBackButton />
        <App />
      </AuthProvider>
    </BrowserRouter>
  </React.StrictMode>,
);
