import { useEffect, useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { BarChart3, Eye, EyeOff, KeyRound, Lock, LogIn, Mail, Package, ShieldCheck, UserRound } from 'lucide-react';
import { useApp } from '../context/app-context.js';
import { t } from '../i18n/index.js';
import { LanguageToggle } from '../components/LanguageToggle.jsx';
import { LLMark } from '../components/LLMark.jsx';

const REASONS = {
  expired: t("Your session has ended. Please sign in again."),
  idle: t("You were signed out because nothing was done for 2 hours. Please sign in again."),
  suspended: t("This store is suspended. Please contact Lavish support."),
};

const MIN_PASSWORD = 10;

// Counts down the 2 minutes a code works. Returns the seconds left.
function useSecondsLeft(until) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!until) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [until]);
  return until ? Math.max(0, Math.ceil((until - now) / 1000)) : 0;
}

const clock = (sec) => `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;

function CodeInput({ value, onChange }) {
  return (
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
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))}
      />
    </div>
  );
}

function PasswordInput({ value, onChange, show, onToggle, placeholder }) {
  return (
    <div className="input-group">
      <span className="input-addon"><Lock size={15} /></span>
      <input
        className="input"
        type={show ? 'text' : 'password'}
        autoComplete="new-password"
        dir="ltr"
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      <button type="button" className="btn ghost" style={{ borderRadius: 0 }} onClick={onToggle} aria-label={show ? t("Hide password") : t("Show password")}>
        {show ? <EyeOff size={16} /> : <Eye size={16} />}
      </button>
    </div>
  );
}

export function AuthPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const qc = useQueryClient();
  const { login, confirmCode, startSetup, confirmSetup, startForgot, confirmForgot, isAuthed, signOutReason, portal } = useApp();
  const isAdminDoor = portal === 'admin';
  const [form, setForm] = useState({ email: '', password: '' });
  const [remember, setRemember] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);
  // 1.23.0: admins type a 6-digit code from their email after the password.
  const [codeStep, setCodeStep] = useState(null); // { challenge, sentTo }
  const [code, setCode] = useState('');
  // 1.57.0: 'setup' = first sign-in, choose your own username and password;
  // 'forgot' = forgot password. Both end with a 2-minute code (sent: { challenge, until, ... }).
  const [mode, setMode] = useState('login');
  const [setupToken, setSetupToken] = useState('');
  const [own, setOwn] = useState({ username: '', password: '', again: '' });
  const [sent, setSent] = useState(null);
  const secondsLeft = useSecondsLeft(sent?.until);

  const backToLogin = () => {
    setMode('login');
    setSent(null);
    setCode('');
    setError('');
    setOwn({ username: '', password: '', again: '' });
    setForm((f) => ({ ...f, password: '' }));
  };
  const ownProblem = () => {
    if (mode === 'setup' && !/^[a-z][a-z0-9._-]{3,29}$/i.test(own.username.trim())) {
      return t("The username has 4 to 30 characters, starts with a letter, and uses only English letters, numbers, dot, dash or underscore.");
    }
    if (own.password.length < MIN_PASSWORD) return t("Use at least 10 characters.");
    if (own.password !== own.again) return t("The two passwords are not the same.");
    return '';
  };
  const withDeadline = (data) => ({ ...data, until: Date.now() + (data.expiresInSec || 120) * 1000 });
  const sendSetupCode = async () => {
    const data = await startSetup({ setupToken, username: own.username.trim(), newPassword: own.password });
    setSent(withDeadline(data));
    setCode('');
  };
  const sendForgotCode = async () => {
    const data = await startForgot({ email: form.email.trim() });
    setSent(withDeadline(data));
    setCode('');
  };
  const sendAgain = async () => {
    setError('');
    setLoading(true);
    try {
      await (mode === 'setup' ? sendSetupCode() : sendForgotCode());
    } catch (err) {
      if (err.code === 'SETUP_EXPIRED') backToLogin();
      setError(err.message || t("Login failed"));
    } finally {
      setLoading(false);
    }
  };

  if (isAuthed) return <Navigate to={location.state?.from || '/'} replace />;

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      qc.clear(); // never show one account's cached data to another
      if (mode === 'setup') {
        if (!sent) {
          const problem = ownProblem();
          if (problem) { setError(problem); return; }
          await sendSetupCode();
          return;
        }
        await confirmSetup({ challenge: sent.challenge, code: code.trim(), username: own.username.trim().toLowerCase(), remember });
      } else if (mode === 'forgot') {
        if (!sent) {
          await sendForgotCode();
          return;
        }
        const problem = ownProblem();
        if (problem) { setError(problem); return; }
        await confirmForgot({ challenge: sent.challenge, code: code.trim(), newPassword: own.password, email: form.email.trim(), remember });
      } else if (codeStep) {
        await confirmCode({ challenge: codeStep.challenge, code: code.trim(), email: form.email.trim(), remember });
      } else {
        const result = await login({ email: form.email.trim(), password: form.password, remember });
        if (result?.needsSetup) {
          setSetupToken(result.setupToken);
          setOwn({ username: result.username || '', password: '', again: '' });
          setSent(null);
          setMode('setup');
          return;
        }
        if (result?.needsCode) {
          setCodeStep({ challenge: result.challenge, sentTo: result.sentTo });
          setCode('');
          return;
        }
      }
      navigate(location.state?.from || '/', { replace: true });
    } catch (err) {
      if (err.code === 'SETUP_EXPIRED') backToLogin();
      else if (err.code === 'CODE_EXPIRED' && mode !== 'login') {
        setSent(null); // back to the step before the code; "Send the code" sends a new one
        setCode('');
      } else if (err.code === 'CODE_EXPIRED') {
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
              <h2>
                {mode === 'setup' ? t("Choose your own sign-in")
                  : mode === 'forgot' ? t("Forgot password")
                    : isAdminDoor ? t("Admin sign in") : t("Store sign in")}
              </h2>
              <p className="muted small-text mt-xs">
                {mode === 'setup'
                  ? t("For your safety, choose a username and a password that only you know. Nobody at Lavish can see your password.")
                  : mode === 'forgot'
                    ? t("We send a code to the WhatsApp number on your account. Then you choose a new password.")
                    : isAdminDoor
                      ? t("Only for Lavish administrators.")
                      : t("Use the email or username and the password of your store account.")}
              </p>
            </div>
            <LanguageToggle />
          </div>
          {signOutReason && !error ? <p className="pill amber" style={{ whiteSpace: 'normal' }}>{REASONS[signOutReason] || REASONS.expired}</p> : null}
          {mode !== 'login' ? (
            <>
              {mode === 'forgot' && !sent ? (
                <label className="label">
                  {t("Email or username")}
                  <div className="input-group">
                    <span className="input-addon"><Mail size={15} /></span>
                    <input className="input" type="text" autoComplete="username" dir="ltr" autoFocus value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} />
                  </div>
                </label>
              ) : null}
              {mode === 'setup' && !sent ? (
                <label className="label">
                  {t("New username")}
                  <div className="input-group">
                    <span className="input-addon"><UserRound size={15} /></span>
                    <input className="input" type="text" autoComplete="username" autoCapitalize="none" spellCheck={false} dir="ltr" maxLength={30} autoFocus value={own.username} onChange={(e) => setOwn((o) => ({ ...o, username: e.target.value }))} />
                  </div>
                  <span className="field-hint">{t("You can sign in with this username or with your email.")}</span>
                </label>
              ) : null}
              {sent ? (
                <>
                  <label className="label">
                    {t("6-digit code")}
                    <CodeInput value={code} onChange={setCode} />
                  </label>
                  <p className="muted xs" style={{ marginTop: -6 }}>
                    {mode === 'forgot'
                      ? t("If this account exists, we sent a code to its WhatsApp number. If WhatsApp can't deliver it, it goes to the account's email.")
                      : sent.channel === 'whatsapp'
                        ? t("We sent a code on WhatsApp to the number ending {0}.", { 0: String(sent.sentTo || '').slice(-2) })
                        : t("We could not reach your WhatsApp, so the code went to your email {0}.", { 0: sent.sentTo || '' })}
                  </p>
                  <p className={secondsLeft ? 'small-text font-bold' : 'error'} aria-live="polite">
                    {secondsLeft ? t("The code works for {0}", { 0: clock(secondsLeft) }) : t("The code has ended. Send a new one.")}
                  </p>
                </>
              ) : null}
              {(mode === 'setup' && !sent) || (mode === 'forgot' && sent) ? (
                <>
                  <label className="label">
                    {t("New password")}
                    <PasswordInput value={own.password} onChange={(password) => setOwn((o) => ({ ...o, password }))} show={showPassword} onToggle={() => setShowPassword((x) => !x)} placeholder={t("At least 10 characters")} />
                  </label>
                  <label className="label">
                    {t("New password again")}
                    <PasswordInput value={own.again} onChange={(again) => setOwn((o) => ({ ...o, again }))} show={showPassword} onToggle={() => setShowPassword((x) => !x)} placeholder="" />
                  </label>
                </>
              ) : null}
            </>
          ) : codeStep ? (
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
            {isAdminDoor ? t("Email") : t("Email or username")}
            <div className="input-group">
              <span className="input-addon"><Mail size={15} /></span>
              <input
                className="input"
                type="text"
                autoCapitalize="none"
                spellCheck={false}
                autoComplete="username"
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
          <button
            type="submit"
            className="btn brand block"
            disabled={loading || (
              mode === 'setup' ? (sent ? code.length !== 6 : (!own.username || !own.password || !own.again))
                : mode === 'forgot' ? (sent ? (code.length !== 6 || !own.password || !own.again) : !form.email)
                  : codeStep ? code.length !== 6 : (!form.email || !form.password)
            )}
          >
            {loading ? <span className="spinner" /> : <LogIn size={16} />}
            {loading ? t("One moment…")
              : mode === 'login' ? t("Sign in")
                : !sent ? t("Send the code")
                  : mode === 'setup' ? t("Confirm and sign in") : t("Save the new password")}
          </button>
          {mode !== 'login' && sent ? (
            <button type="button" className="btn ghost small" disabled={loading} onClick={sendAgain}>{t("Send a new code")}</button>
          ) : null}
          {mode !== 'login' ? (
            <button type="button" className="btn ghost small" onClick={backToLogin}>{t("Back to sign in")}</button>
          ) : !codeStep ? (
            <button type="button" className="btn ghost small" onClick={() => { setMode('forgot'); setSent(null); setError(''); setOwn({ username: '', password: '', again: '' }); }}>
              {t("Forgot password?")}
            </button>
          ) : null}
          {isAdminDoor ? (
            <a className="muted xs" href="/" style={{ textAlign: 'center' }}>{t("Store owner? Sign in here")}</a>
          ) : null}
        </form>
      </div>
    </div>
  );
}
