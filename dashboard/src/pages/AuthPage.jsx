import { useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { BarChart3, Eye, EyeOff, KeyRound, Lock, LogIn, Mail, Package, ShieldCheck } from 'lucide-react';
import { useApp } from '../context/app-context.js';
import { t } from '../i18n/index.js';
import { LanguageToggle } from '../components/LanguageToggle.jsx';
import { LLMark } from '../components/LLMark.jsx';

const REASONS = {
  expired: t("Your session has ended. Please sign in again."),
  suspended: t("This store is suspended. Please contact Lavish support."),
};

export function AuthPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const qc = useQueryClient();
  const { login, confirmCode, isAuthed, signOutReason, portal } = useApp();
  const isAdminDoor = portal === 'admin';
  const [form, setForm] = useState({ email: '', password: '' });
  const [remember, setRemember] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  // 1.23.0: admins type a 6-digit code from their email after the password.
  const [codeStep, setCodeStep] = useState(null); // { challenge, sentTo }
  const [code, setCode] = useState('');

  if (isAuthed) return <Navigate to={location.state?.from || '/'} replace />;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      qc.clear(); // never show one account's cached data to another
      if (codeStep) {
        await confirmCode({ challenge: codeStep.challenge, code: code.trim(), email: form.email.trim(), remember });
      } else {
        const result = await login({ email: form.email.trim(), password: form.password, remember });
        if (result?.needsCode) {
          setCodeStep({ challenge: result.challenge, sentTo: result.sentTo });
          setCode('');
          return;
        }
      }
      navigate(location.state?.from || '/', { replace: true });
    } catch (err) {
      if (err.code === 'CODE_EXPIRED') {
        setCodeStep(null);
        setForm((f) => ({ ...f, password: '' }));
      }
      setError(err.message || t("Login failed"));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="auth-shell">
      <div className="auth-panel">
        <div className="auth-hero">
          <div className="row gap-md">
            <LLMark size={44} first="#ffffff" second="#C7A2F0" />
            <strong className="brand-title" style={{ fontSize: 24 }}>{t("Lavish Look")}</strong>
          </div>
          <div>
            <p className="eyebrow" style={{ color: 'rgba(255,255,255,0.6)' }}>{isAdminDoor ? t("Lavish administration") : t("Merchant dashboard")}</p>
            <h1>{t("Run your store with clarity.")}</h1>
            <p className="muted">{t("Manage products, orders and invoices, and see how your store is really doing.")}</p>
          </div>
          <div className="auth-features">
            <div><Package size={18} /> {t("Products, sizes, colours and stock in one place")}</div>
            <div><BarChart3 size={18} /> {t("Sales charts from your real orders")}</div>
            <div><ShieldCheck size={18} /> {t("Each merchant sees only their own store")}</div>
          </div>
        </div>
        <form className="auth-form" onSubmit={handleSubmit} noValidate>
          <div className="row between gap-sm" style={{ alignItems: 'flex-start' }}>
            <div>
              <h2>{isAdminDoor ? t("Admin sign in") : t("Store sign in")}</h2>
              <p className="muted small-text mt-xs">
                {isAdminDoor
                  ? t("Only for Lavish administrators.")
                  : t("Use the email and password from your Lavish invitation.")}
              </p>
            </div>
            <LanguageToggle />
          </div>
          {signOutReason && !error ? <p className="pill amber" style={{ whiteSpace: 'normal' }}>{REASONS[signOutReason] || REASONS.expired}</p> : null}
          {codeStep ? (
            <>
          <label className="label">
            {t("Code from your email")}
            <div className="input-group">
              <span className="input-addon"><KeyRound size={15} /></span>
              <input
                className="input mono"
                inputMode="numeric"
                autoComplete="one-time-code"
                dir="ltr"
                maxLength={6}
                autoFocus
                placeholder="123456"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              />
            </div>
          </label>
          <p className="muted xs" style={{ marginTop: -6 }}>
            {t("We sent a 6-digit code to {0}. It works for 10 minutes.", { 0: codeStep?.sentTo || '' })}
          </p>
          <button type="button" className="btn ghost sm" onClick={() => { setCodeStep(null); setError(''); }}>
            {t("Back")}
          </button>
            </>
          ) : (
            <>
          <label className="label">
            {t("Email")}
            <div className="input-group">
              <span className="input-addon"><Mail size={15} /></span>
              <input
                className="input"
                type="email"
                autoComplete="email"
                dir="ltr"
                required
                placeholder={t("you@store.com")}
                value={form.email}
                onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
              />
            </div>
          </label>
          <label className="label">
            {t("Password")}
            <div className="input-group">
              <span className="input-addon"><Lock size={15} /></span>
              <input
                className="input"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                dir="ltr"
                required
                placeholder={t("Your password")}
                value={form.password}
                onChange={(e) => setForm((f) => ({ ...f, password: e.target.value }))}
              />
              <button
                type="button"
                className="btn ghost"
                style={{ borderRadius: 0 }}
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? t("Hide password") : t("Show password")}
              >
                {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
              </button>
            </div>
          </label>
          <label className="row gap-sm small-text" style={{ cursor: 'pointer' }}>
            <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
            <span>{t("Keep me signed in on this computer")}</span>
          </label>
          <p className="muted xs" style={{ marginTop: -6 }}>
            {t("Each browser tab keeps its own sign-in, so you can open different accounts in different tabs.")}
          </p>
            </>
          )}
          {error ? <p className="error" role="alert">{error}</p> : null}
          <button type="submit" className="btn brand block" disabled={loading || (codeStep ? code.length !== 6 : (!form.email || !form.password))}>
            {loading ? <span className="spinner" /> : <LogIn size={16} />}
            {loading ? t("Signing in…") : t("Sign in")}
          </button>
          {isAdminDoor ? (
            <a className="muted xs" href="/" style={{ textAlign: 'center' }}>{t("Store owner? Sign in here")}</a>
          ) : null}
        </form>
      </div>
    </div>
  );
}
