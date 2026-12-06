import { useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { BarChart3, Eye, EyeOff, Lock, LogIn, Mail, Package, ShieldCheck } from 'lucide-react';
import { useApp } from '../context/app-context.js';

const REASONS = {
  expired: 'Your session has ended. Please sign in again.',
  suspended: 'This store is suspended. Please contact Lavish support.',
};

export function AuthPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const qc = useQueryClient();
  const { login, isAuthed, signOutReason } = useApp();
  const [form, setForm] = useState({ email: '', password: '' });
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  if (isAuthed) return <Navigate to={location.state?.from || '/'} replace />;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      qc.clear(); // never show one account's cached data to another
      await login({ email: form.email.trim(), password: form.password });
      navigate(location.state?.from || '/', { replace: true });
    } catch (err) {
      setError(err.message || 'Login failed');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-shell">
      <div className="auth-panel">
        <div className="auth-hero">
          <div className="row gap-md">
            <div className="brand-mark">L</div>
            <strong style={{ fontSize: 18 }}>Lavish</strong>
          </div>
          <div>
            <p className="eyebrow" style={{ color: 'rgba(255,255,255,0.6)' }}>Merchant & admin</p>
            <h1>Run your store with clarity.</h1>
            <p className="muted">Manage products, orders and invoices, and see how your store is really doing.</p>
          </div>
          <div className="auth-features">
            <div><Package size={18} /> Products, sizes, colours and stock in one place</div>
            <div><BarChart3 size={18} /> Sales charts from your real orders</div>
            <div><ShieldCheck size={18} /> Each merchant sees only their own store</div>
          </div>
        </div>
        <form className="auth-form" onSubmit={handleSubmit} noValidate>
          <div>
            <h2>Sign in</h2>
            <p className="muted small-text mt-xs">Use the email and password from your Lavish invitation.</p>
          </div>
          {signOutReason && !error ? <p className="pill amber" style={{ whiteSpace: 'normal' }}>{REASONS[signOutReason] || REASONS.expired}</p> : null}
          <label className="label">
            Email
            <div className="input-group">
              <span className="input-addon"><Mail size={15} /></span>
              <input
                className="input"
                type="email"
                autoComplete="email"
                required
                placeholder="you@store.com"
                value={form.email}
                onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
              />
            </div>
          </label>
          <label className="label">
            Password
            <div className="input-group">
              <span className="input-addon"><Lock size={15} /></span>
              <input
                className="input"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                required
                placeholder="Your password"
                value={form.password}
                onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))}
              />
              <button
                type="button"
                className="btn ghost"
                style={{ borderRadius: 0 }}
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </label>
          {error ? <p className="error" role="alert">{error}</p> : null}
          <button type="submit" className="btn brand block" disabled={loading || !form.email || !form.password}>
            {loading ? <span className="spinner" /> : <LogIn size={16} />}
            {loading ? 'Signing in…' : 'Sign in'}
          </button>
        </form>
      </div>
    </div>
  );
}
