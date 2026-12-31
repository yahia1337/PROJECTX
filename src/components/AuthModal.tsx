import { FormEvent, useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowRight, CheckCircle2, Copy, ExternalLink, Mail, ShieldCheck, X } from 'lucide-react';
import {
  getMultiFactorResolver,
  MultiFactorError,
  MultiFactorResolver,
  TotpMultiFactorGenerator,
} from 'firebase/auth';
import { useAuth } from './AuthContext';
import { activeFirebaseConfig, auth } from '../lib/firebase';
import {
  buildOpenInExternalBrowserUrl,
  detectGoogleAuthEnvironment,
  extractFirebaseErrorCode,
  formatFirebaseAuthError,
  isInAppBrowser,
  isStorageOrRedirectError,
} from '../lib/googleAuthFlow';
import { CefrLevel, CEFR_LEVELS } from '../types/fluentra';
import { isCommonWeakPassword, sanitizeText } from '../lib/sanitize';

type AuthMode = 'login' | 'register' | 'reset' | 'mfa';

function evaluatePasswordStrength(pw: string): { score: number; label: string; color: string } {
  let score = 0;
  if (pw.length >= 8) score += 1;
  if (/[A-Za-z]/.test(pw) && /\d/.test(pw)) score += 1;
  if (/[A-Z]/.test(pw) && /[a-z]/.test(pw)) score += 1;
  if (/[^A-Za-z0-9]/.test(pw) || pw.length >= 12) score += 1;
  if (score <= 1) return { score: Math.max(pw ? 1 : 0, score), label: 'Weak', color: 'bg-rose-400' };
  if (score === 2) return { score, label: 'Fair', color: 'bg-amber-400' };
  if (score === 3) return { score, label: 'Strong', color: 'bg-sky-400' };
  return { score, label: 'Very Strong', color: 'bg-emerald-400' };
}

interface AuthModalProps {
  open: boolean;
  initialMode?: AuthMode;
  initialError?: string;
  onClearInitialError?: () => void;
  onClose: () => void;
  onSuccess: () => void;
}

function formatAuthError(err: unknown): string {
  return formatFirebaseAuthError(err, {
    projectId: activeFirebaseConfig.projectId,
    authDomain: activeFirebaseConfig.authDomain,
    hostname: typeof window !== 'undefined' ? window.location.hostname : 'this domain',
  });
}

export function AuthModal({
  open,
  initialMode = 'login',
  initialError,
  onClearInitialError,
  onClose,
  onSuccess,
}: AuthModalProps) {
  const {
    signInGoogle,
    signInEmail,
    registerEmail,
    sendResetEmail,
    platformConfig,
    redirectAuthError,
    clearRedirectAuthError,
  } = useAuth();
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [cefrLevel, setCefrLevel] = useState<CefrLevel>('B1');
  const [mfaResolver, setMfaResolver] = useState<MultiFactorResolver | null>(null);
  const [mfaCode, setMfaCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [redirecting, setRedirecting] = useState(false);
  const [error, setError] = useState('');
  const [showRecoveryActions, setShowRecoveryActions] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const [notice, setNotice] = useState('');
  const [failedAttempts, setFailedAttempts] = useState(0);
  const [lockoutUntil, setLockoutUntil] = useState(0);
  const [lockoutRemainingSec, setLockoutRemainingSec] = useState(0);
  const [browserHints, setBrowserHints] = useState<{
    inApp: boolean;
    storageBlocked: boolean;
    externalBrowserUrl: string | null;
  }>({
    inApp: false,
    storageBlocked: false,
    externalBrowserUrl: null,
  });
  const mountedRef = useRef(true);
  const googleSubmitLockRef = useRef(false);
  const emailInputRef = useRef<HTMLInputElement | null>(null);
  const pwStrength = evaluatePasswordStrength(password);

  useEffect(() => {
    if (!open) return;
    const env = detectGoogleAuthEnvironment(activeFirebaseConfig.authDomain);
    const currentUrl = typeof window !== 'undefined' ? window.location.href : '';
    setBrowserHints({
      inApp: isInAppBrowser(env),
      storageBlocked: env.storageAvailable === false,
      externalBrowserUrl: buildOpenInExternalBrowserUrl(currentUrl, env.userAgent),
    });
    setCopiedLink(false);
  }, [open]);

  const handleCopyCurrentUrl = async () => {
    if (typeof window === 'undefined') return;
    const url = window.location.href;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        setCopiedLink(true);
        window.setTimeout(() => {
          if (mountedRef.current) setCopiedLink(false);
        }, 2_500);
        return;
      }
    } catch {
      // Fall back to prompt-free manual selection hint below
    }
    setNotice(`Copy and open in Chrome or Safari: ${url}`);
  };

  const focusEmailFallback = () => {
    if (mode === 'reset' || mode === 'mfa') {
      setMode('login');
      setMfaResolver(null);
      setMfaCode('');
    }
    window.setTimeout(() => {
      emailInputRef.current?.focus();
    }, 50);
  };

  useEffect(() => {
    mountedRef.current = true;
    const handlePageShow = (ev: PageTransitionEvent) => {
      if (ev.persisted && mountedRef.current) {
        googleSubmitLockRef.current = false;
        setBusy(false);
        setRedirecting(false);
      }
    };
    window.addEventListener('pageshow', handlePageShow);
    return () => {
      mountedRef.current = false;
      window.removeEventListener('pageshow', handlePageShow);
    };
  }, []);

  useEffect(() => {
    if (!open || !redirectAuthError) return;
    const code = extractFirebaseErrorCode(redirectAuthError);
    if (code === 'auth/multi-factor-auth-required') {
      try {
        const resolver = getMultiFactorResolver(auth, redirectAuthError as MultiFactorError);
        setMfaResolver(resolver);
        setMode('mfa');
        setNotice('Enter the 6-digit code from your authenticator app to finish signing in.');
        setError('');
      } catch {
        setError(formatAuthError(redirectAuthError));
      }
    } else {
      setError(formatAuthError(redirectAuthError));
      setShowRecoveryActions(isStorageOrRedirectError(redirectAuthError));
    }
    clearRedirectAuthError();
  }, [open, redirectAuthError, clearRedirectAuthError]);

  useEffect(() => {
    if (!open || !initialError) return;
    setError(initialError);
    setShowRecoveryActions(isStorageOrRedirectError(initialError));
    onClearInitialError?.();
  }, [open, initialError, onClearInitialError]);

  useEffect(() => {
    if (!lockoutUntil) {
      setLockoutRemainingSec(0);
      return;
    }
    const tick = () => {
      const rem = Math.max(0, Math.ceil((lockoutUntil - Date.now()) / 1000));
      setLockoutRemainingSec(rem);
      if (rem === 0) {
        setLockoutUntil(0);
        setFailedAttempts(0);
      }
    };
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [lockoutUntil]);

  const registerFailedAttempt = () => {
    setFailedAttempts((prev) => {
      const next = prev + 1;
      if (next >= 5) {
        setLockoutUntil(Date.now() + 30_000);
      }
      return next;
    });
  };

  const switchMode = (next: AuthMode) => {
    setMode(next);
    setError('');
    setShowRecoveryActions(false);
    setNotice('');
    if (next !== 'mfa') {
      setMfaResolver(null);
      setMfaCode('');
    }
  };

  const handleGoogle = async () => {
    if (busy || googleSubmitLockRef.current) return;
    googleSubmitLockRef.current = true;
    setError('');
    setShowRecoveryActions(false);
    setNotice('');
    setBusy(true);
    let navigatingForRedirect = false;
    try {
      const outcome = await signInGoogle();
      if (!mountedRef.current) return;
      if (outcome.method === 'redirect') {
        navigatingForRedirect = true;
        setRedirecting(true);
        setNotice('Redirecting to Google Sign-In...');
        return;
      }
      onSuccess();
      onClose();
    } catch (err) {
      if (!mountedRef.current) return;
      const code = extractFirebaseErrorCode(err);
      if (code === 'auth/multi-factor-auth-required') {
        const resolver = getMultiFactorResolver(auth, err as MultiFactorError);
        setMfaResolver(resolver);
        setMode('mfa');
        setNotice('Enter the 6-digit code from your authenticator app to finish signing in.');
      } else {
        setError(formatAuthError(err));
        setShowRecoveryActions(isStorageOrRedirectError(err));
      }
    } finally {
      googleSubmitLockRef.current = false;
      if (mountedRef.current && !navigatingForRedirect) {
        setBusy(false);
        setRedirecting(false);
      }
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setShowRecoveryActions(false);
    setNotice('');

    if (mode === 'mfa') {
      if (!mfaResolver) {
        switchMode('login');
        return;
      }
      const cleanCode = mfaCode.replace(/\D/g, '');
      if (cleanCode.length !== 6) {
        setError('Please enter the 6-digit code from your authenticator app.');
        return;
      }
      const totpHint = mfaResolver.hints.find(
        (h) => h.factorId === TotpMultiFactorGenerator.FACTOR_ID
      );
      if (!totpHint) {
        setError('This account uses an unsupported second-factor method.');
        return;
      }
      setBusy(true);
      try {
        const assertion = TotpMultiFactorGenerator.assertionForSignIn(totpHint.uid, cleanCode);
        await mfaResolver.resolveSignIn(assertion);
        setMfaResolver(null);
        setMfaCode('');
        onSuccess();
        onClose();
      } catch (err) {
        setError(formatAuthError(err));
      } finally {
        setBusy(false);
      }
      return;
    }

    if (lockoutRemainingSec > 0 && mode === 'login') {
      setError(`Too many failed attempts. Please wait ${lockoutRemainingSec}s before trying again.`);
      return;
    }

    const cleanEmail = sanitizeText(email, 160).toLowerCase();
    const cleanName = sanitizeText(name, 80);

    if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
      setError('Please enter a valid email address.');
      return;
    }

    if (mode === 'register') {
      if (!platformConfig.allowNewSignups) {
        setError('New student registrations are currently paused by the administrator.');
        return;
      }
      if (cleanName.length < 2) {
        setError('Please enter your full name.');
        return;
      }
      if (password.length < 8 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
        setError('Password must be at least 8 characters and include both letters and numbers.');
        return;
      }
      if (isCommonWeakPassword(password)) {
        setError('That password is too common. Please choose a stronger, unique password.');
        return;
      }
    }

    if (mode === 'login' && !password) {
      setError('Please enter your password.');
      return;
    }

    setBusy(true);
    try {
      if (mode === 'login') {
        await signInEmail(cleanEmail, password);
        setFailedAttempts(0);
        setLockoutUntil(0);
        onSuccess();
        onClose();
      } else if (mode === 'register') {
        await registerEmail(cleanName, cleanEmail, password, cefrLevel);
        setNotice('Account created. We sent a verification link to your inbox — check your email to activate full cloud sync.');
        onSuccess();
      } else {
        await sendResetEmail(cleanEmail);
        setNotice('If an account exists for that email, password reset instructions have been sent.');
      }
    } catch (err) {
      const code = (err as { code?: string })?.code;
      if (code === 'auth/multi-factor-auth-required') {
        const resolver = getMultiFactorResolver(auth, err as MultiFactorError);
        setMfaResolver(resolver);
        setMode('mfa');
        setNotice('Enter the 6-digit code from your authenticator app to finish signing in.');
      } else {
        if (mode === 'login') registerFailedAttempt();
        setError(formatAuthError(err));
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-[#040610]/80 backdrop-blur-md overflow-y-auto"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0.8, y: 28, scale: 0.99 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 24, scale: 0.98 }}
            transition={{ duration: 0.24, ease: [0.16, 1, 0.3, 1] }}
            className="w-full max-w-md max-h-[92dvh] overflow-y-auto momentum-scroll sm:my-auto rounded-t-3xl sm:rounded-2xl bg-[#0c1229] border-t sm:border border-slate-700/60 px-5 pt-3 pb-[max(1.5rem,env(safe-area-inset-bottom,0px))] sm:p-7 relative shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="sm:hidden flex justify-center pb-3">
              <span aria-hidden="true" className="w-10 h-1 rounded-full bg-slate-600/80" />
            </div>
            <button
              onClick={onClose}
              aria-label="Close authentication modal"
              className="fluentra-tap absolute top-3.5 sm:top-4 right-3.5 sm:right-4 min-w-[44px] min-h-[44px] rounded-xl text-slate-400 hover:text-white hover:bg-white/5 flex items-center justify-center"
            >
              <X className="w-4 h-4" />
            </button>

            <div className="mb-4 sm:mb-6 pr-8">
              <p className="text-xs font-medium text-violet-300 tracking-wide mb-1">Fluentra Account</p>
              <h2 className="font-display text-xl sm:text-2xl font-bold text-white">
                {mode === 'login' && 'Welcome back'}
                {mode === 'register' && 'Create your learning space'}
                {mode === 'reset' && 'Reset your password'}
                {mode === 'mfa' && 'Two-factor verification'}
              </h2>
              <p className="text-xs sm:text-sm text-slate-400 mt-1">
                {mode === 'login' && 'Sign in to continue your CEFR journey and speaking sessions.'}
                {mode === 'register' && 'Start practicing with AI coaches and tracked progress.'}
                {mode === 'reset' && 'Enter your email and we will send a recovery link.'}
                {mode === 'mfa' && 'Enter the 6-digit code generated by your authenticator app.'}
              </p>
            </div>

            {mode !== 'reset' && mode !== 'mfa' && (
              <>
                {(browserHints.inApp || browserHints.storageBlocked) && (
                  <div className="mb-3.5 rounded-lg bg-amber-500/10 border border-amber-500/30 px-3.5 py-2.5 text-xs text-amber-100 leading-relaxed space-y-2">
                    <p>
                      {browserHints.inApp
                        ? 'In-app browsers often block Google Sign-In storage. Open Fluentra in Chrome or Safari, or use Email & Password below.'
                        : 'Browser cookies or storage appear restricted in this window. Allow storage for this site, or use Email & Password below.'}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {browserHints.externalBrowserUrl && (
                        <a
                          href={browserHints.externalBrowserUrl}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white text-slate-900 hover:bg-slate-100 font-semibold transition-colors"
                        >
                          <ExternalLink className="w-3 h-3" />
                          Open in Chrome
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleCopyCurrentUrl()}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white/10 hover:bg-white/15 text-amber-50 font-medium transition-colors"
                      >
                        <Copy className="w-3 h-3" />
                        {copiedLink ? 'Link copied' : 'Copy link'}
                      </button>
                      <button
                        type="button"
                        onClick={focusEmailFallback}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-violet-500/25 hover:bg-violet-500/35 text-violet-100 font-medium transition-colors"
                      >
                        Use email &amp; password
                      </button>
                    </div>
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleGoogle}
                  disabled={busy}
                  className="w-full min-h-[42px] sm:min-h-[44px] flex items-center justify-center gap-3 px-4 py-2.5 rounded-lg bg-white text-slate-900 hover:bg-slate-100 text-sm font-semibold transition-colors disabled:opacity-60 mb-4 sm:mb-5"
                >
                  <svg className="w-4 h-4" viewBox="0 0 24 24" aria-hidden="true">
                    <path
                      fill="#4285F4"
                      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                    />
                    <path
                      fill="#34A853"
                      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"
                    />
                    <path
                      fill="#EA4335"
                      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"
                    />
                  </svg>
                  {redirecting ? 'Redirecting to Google...' : 'Continue with Google'}
                </button>

                <div className="relative flex items-center gap-3 mb-5">
                  <div className="flex-1 h-px bg-slate-800" />
                  <span className="text-xs text-slate-500">or with email</span>
                  <div className="flex-1 h-px bg-slate-800" />
                </div>
              </>
            )}

            <form onSubmit={handleSubmit} className="space-y-4">
              {mode === 'register' && (
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">Full name</label>
                  <input
                    type="text"
                    autoComplete="name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="Maya Patel"
                    className="w-full px-3.5 py-2.5 rounded-lg bg-[#080d20] border border-slate-700/80 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-violet-500 transition-colors"
                    maxLength={80}
                    required
                  />
                </div>
              )}

              {mode === 'mfa' ? (
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">
                    6-digit verification code
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    value={mfaCode}
                    onChange={(e) => setMfaCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    placeholder="123456"
                    className="w-full px-3.5 py-3 rounded-lg bg-[#080d20] border border-slate-700/80 text-center font-mono text-lg tracking-[0.35em] text-white placeholder-slate-500 focus:outline-none focus:border-violet-500 transition-colors"
                    maxLength={6}
                    required
                  />
                </div>
              ) : (
                <>
                  <div>
                    <label className="block text-xs font-medium text-slate-300 mb-1.5">Email address</label>
                    <input
                      ref={emailInputRef}
                      type="email"
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      className="w-full px-3.5 py-2.5 rounded-lg bg-[#080d20] border border-slate-700/80 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-violet-500 transition-colors"
                      maxLength={160}
                      required
                    />
                  </div>

                  {mode !== 'reset' && (
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <label className="block text-xs font-medium text-slate-300">Password</label>
                        {mode === 'login' && (
                          <button
                            type="button"
                            onClick={() => switchMode('reset')}
                            className="text-xs text-violet-300 hover:text-violet-200 transition-colors"
                          >
                            Forgot password?
                          </button>
                        )}
                      </div>
                      <input
                        type="password"
                        autoComplete={mode === 'register' ? 'new-password' : 'current-password'}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder={mode === 'register' ? '8+ chars with letters & numbers' : 'Enter your password'}
                        className="w-full px-3.5 py-2.5 rounded-lg bg-[#080d20] border border-slate-700/80 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-violet-500 transition-colors"
                        required
                      />
                      {mode === 'register' && password.length > 0 && (
                        <div className="mt-2 flex items-center gap-2">
                          <div className="flex-1 grid grid-cols-4 gap-1">
                            {[1, 2, 3, 4].map((step) => (
                              <span
                                key={step}
                                className={`h-1 rounded-full transition-colors ${
                                  pwStrength.score >= step ? pwStrength.color : 'bg-slate-800'
                                }`}
                              />
                            ))}
                          </div>
                          <span className="text-[11px] text-slate-400">{pwStrength.label}</span>
                        </div>
                      )}
                    </div>
                  )}
                </>
              )}

              {mode === 'register' && (
                <div>
                  <label className="block text-xs font-medium text-slate-300 mb-1.5">Starting CEFR level</label>
                  <select
                    value={cefrLevel}
                    onChange={(e) => setCefrLevel(e.target.value as CefrLevel)}
                    className="w-full px-3.5 py-2.5 rounded-lg bg-[#080d20] border border-slate-700/80 text-sm text-white focus:outline-none focus:border-violet-500 transition-colors"
                  >
                    {CEFR_LEVELS.map((lvl) => (
                      <option key={lvl.code} value={lvl.code}>
                        {lvl.code} — {lvl.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {error && (
                <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-3.5 py-2.5 text-xs text-rose-200 leading-relaxed space-y-2">
                  <p>{error}</p>
                  {showRecoveryActions && (
                    <div className="flex flex-wrap gap-2 pt-0.5">
                      {browserHints.externalBrowserUrl && (
                        <a
                          href={browserHints.externalBrowserUrl}
                          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white text-slate-900 hover:bg-slate-100 font-semibold transition-colors"
                        >
                          <ExternalLink className="w-3 h-3" />
                          Open in Chrome
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => void handleCopyCurrentUrl()}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-white/10 hover:bg-white/15 text-rose-50 font-medium transition-colors"
                      >
                        <Copy className="w-3 h-3" />
                        {copiedLink ? 'Link copied' : 'Copy link'}
                      </button>
                      <button
                        type="button"
                        onClick={focusEmailFallback}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-violet-500/25 hover:bg-violet-500/35 text-violet-100 font-medium transition-colors"
                      >
                        Use email &amp; password
                      </button>
                    </div>
                  )}
                </div>
              )}

              {notice && (
                <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 px-3.5 py-2.5 text-xs text-emerald-200 leading-relaxed flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
                  <span>{notice}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={busy || (lockoutRemainingSec > 0 && (mode === 'login' || mode === 'mfa'))}
                className="w-full min-h-[42px] sm:min-h-[44px] flex items-center justify-center gap-2 px-4 py-2.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-sm font-semibold transition-colors disabled:opacity-60"
              >
                {mode === 'reset' && <Mail className="w-4 h-4" />}
                {mode === 'mfa' && <ShieldCheck className="w-4 h-4" />}
                <span>
                  {lockoutRemainingSec > 0 && (mode === 'login' || mode === 'mfa')
                    ? `Wait ${lockoutRemainingSec}s to retry`
                    : busy
                      ? 'Please wait...'
                      : mode === 'login'
                        ? 'Sign In'
                        : mode === 'register'
                          ? 'Create Account'
                          : mode === 'mfa'
                            ? 'Verify & Sign In'
                            : 'Send Reset Link'}
                </span>
                {!busy && mode !== 'reset' && mode !== 'mfa' && <ArrowRight className="w-4 h-4" />}
              </button>
            </form>

            <div className="mt-5 pt-4 border-t border-slate-800/80 text-center text-xs text-slate-400">
              {mode === 'login' && (
                <>
                  New to Fluentra?{' '}
                  <button onClick={() => switchMode('register')} className="text-violet-300 hover:text-white font-medium">
                    Create an account
                  </button>
                </>
              )}
              {mode === 'register' && (
                <>
                  Already have an account?{' '}
                  <button onClick={() => switchMode('login')} className="text-violet-300 hover:text-white font-medium">
                    Sign in
                  </button>
                </>
              )}
              {(mode === 'reset' || mode === 'mfa') && (
                <button onClick={() => switchMode('login')} className="text-violet-300 hover:text-white font-medium">
                  Back to sign in
                </button>
              )}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
