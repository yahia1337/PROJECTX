import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  CalendarClock,
  Check,
  CheckCircle2,
  Clock,
  CreditCard,
  ExternalLink,
  Lock,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { useAuth } from './AuthContext';
import { WorkspaceView } from './WorkspaceLayout';
import { BOOTSTRAPPED_ADMIN_EMAIL } from '../types/fluentra';
import { authFetch } from '../lib/authFetch';
import { safeExternalUrl } from '../lib/sanitize';

export interface CheckoutReturnState {
  status: 'success' | 'cancelled' | 'portal_return';
  sessionId?: string;
}

interface SubscriptionPageProps {
  onNavigate: (view: WorkspaceView) => void;
  checkoutReturn?: CheckoutReturnState | null;
  onClearCheckoutReturn?: () => void;
}

interface BillingCapabilities {
  checkoutEnabled: boolean;
  portalEnabled: boolean;
  provider: 'stripe' | 'manual';
  proMonthlyUsd: number;
  cohortMonthlyUsd: number;
  annualDiscountPercent: number;
}

const LIFECYCLE_LABELS: Record<string, string> = {
  NOT_STARTED: 'Ready to Start',
  ACTIVE: 'Active Trial',
  ADMIN_EXTENDED: 'Extended Trial',
  EXPIRED: 'Trial Expired',
  CONVERTED_TO_PAID: 'Active Paid',
  CANCELLED: 'Cancelled',
};

function navigateTopSafely(rawUrl: string): boolean {
  const safe = safeExternalUrl(rawUrl, '');
  if (!safe || !safe.startsWith('https://')) return false;
  try {
    const targetWindow = window.top ?? window;
    targetWindow.location.assign(safe);
    return true;
  } catch {
    return false;
  }
}

export function SubscriptionPage({
  onNavigate,
  checkoutReturn = null,
  onClearCheckoutReturn,
}: SubscriptionPageProps) {
  const {
    profile,
    platformConfig,
    trialInfo,
    billingPeriodEnd,
    refreshProfile,
    syncServerTime,
    verifyCheckoutSession,
  } = useAuth();

  const [selectedPlan, setSelectedPlan] = useState<'pro' | 'cohort' | null>(null);
  const [billingInterval, setBillingInterval] = useState<'monthly' | 'annual'>('monthly');
  const [capabilities, setCapabilities] = useState<BillingCapabilities | null>(null);
  const [checking, setChecking] = useState(false);
  const [startingPlan, setStartingPlan] = useState<'pro' | 'cohort' | null>(null);
  const [openingPortal, setOpeningPortal] = useState(false);
  const [verifyingSession, setVerifyingSession] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [errorMessage, setErrorMessage] = useState('');
  const [readyCheckout, setReadyCheckout] = useState<{
    url: string;
    sessionId: string;
    plan: 'pro' | 'cohort';
    interval: 'monthly' | 'annual';
  } | null>(null);
  const [readyPortalUrl, setReadyPortalUrl] = useState<string | null>(null);
  const [receiptVerified, setReceiptVerified] = useState(false);

  const verifiedSessionIdsRef = useRef<Set<string>>(new Set());

  const loadCapabilities = useCallback(async () => {
    try {
      const res = await authFetch('/api/subscription/billing-capabilities');
      if (res.ok) {
        const data = (await res.json()) as BillingCapabilities;
        setCapabilities(data);
      }
    } catch {
      // Keep null fallback until checked
    }
  }, []);

  useEffect(() => {
    void loadCapabilities();
  }, [loadCapabilities]);

  const runSessionVerification = useCallback(
    async (sessionId: string) => {
      setVerifyingSession(true);
      setErrorMessage('');
      setStatusMessage('Confirming your Stripe payment...');
      try {
        const result = await verifyCheckoutSession(sessionId);
        if (result.ok) {
          setReceiptVerified(true);
          setReadyCheckout(null);
          setStatusMessage('Payment confirmed. Your Fluentra subscription is now active.');
          await Promise.all([refreshProfile(), syncServerTime()]);
          onClearCheckoutReturn?.();
        } else {
          setErrorMessage(result.error || 'Could not confirm payment yet. Please click Verify Payment to retry.');
          setStatusMessage('');
        }
      } finally {
        setVerifyingSession(false);
      }
    },
    [onClearCheckoutReturn, refreshProfile, syncServerTime, verifyCheckoutSession]
  );

  // Handle redirect back from Stripe Checkout or Customer Portal
  useEffect(() => {
    if (!checkoutReturn) return;
    if (checkoutReturn.status === 'success' && checkoutReturn.sessionId) {
      if (!verifiedSessionIdsRef.current.has(checkoutReturn.sessionId)) {
        verifiedSessionIdsRef.current.add(checkoutReturn.sessionId);
        void runSessionVerification(checkoutReturn.sessionId);
      }
    } else if (checkoutReturn.status === 'cancelled') {
      setErrorMessage('');
      setStatusMessage('Checkout was cancelled. No charge was made and all your progress remains saved.');
      onClearCheckoutReturn?.();
    } else if (checkoutReturn.status === 'portal_return') {
      setErrorMessage('');
      setStatusMessage('Billing settings synced.');
      void Promise.all([refreshProfile(), syncServerTime()]);
      onClearCheckoutReturn?.();
    }
  }, [checkoutReturn, onClearCheckoutReturn, refreshProfile, runSessionVerification, syncServerTime]);

  const handleRefreshStatus = async () => {
    setChecking(true);
    setErrorMessage('');
    setStatusMessage('');
    try {
      await Promise.all([refreshProfile(), syncServerTime(), loadCapabilities()]);
      if (readyCheckout?.sessionId) {
        await runSessionVerification(readyCheckout.sessionId);
        return;
      }
      setStatusMessage(
        trialInfo.state === 'paid'
          ? 'Your subscription is active! All learning features are unlocked.'
          : 'Subscription status refreshed.'
      );
    } finally {
      setChecking(false);
    }
  };

  const handleStartCheckout = async (planId: 'pro' | 'cohort') => {
    setSelectedPlan(planId);
    setErrorMessage('');
    setStatusMessage('');

    if (capabilities && !capabilities.checkoutEnabled) {
      return;
    }

    setStartingPlan(planId);
    try {
      const res = await authFetch('/api/subscription/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan: planId, interval: billingInterval }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        code?: string;
        error?: string;
        checkoutUrl?: string;
        sessionId?: string;
      };

      if (res.status === 503 || data.code === 'BILLING_NOT_CONFIGURED') {
        setCapabilities((prev) => ({
          checkoutEnabled: false,
          portalEnabled: false,
          provider: 'manual',
          proMonthlyUsd: prev?.proMonthlyUsd ?? platformConfig.proPriceMonthly,
          cohortMonthlyUsd: prev?.cohortMonthlyUsd ?? platformConfig.cohortPriceMonthly,
          annualDiscountPercent: prev?.annualDiscountPercent ?? 20,
        }));
        return;
      }

      if (!res.ok || !data.ok || !data.checkoutUrl || !data.sessionId) {
        setErrorMessage(data.error || 'Unable to start Stripe Checkout right now.');
        return;
      }

      const safeUrl = safeExternalUrl(data.checkoutUrl, '');
      if (!safeUrl || !safeUrl.startsWith('https://')) {
        setErrorMessage('Received an invalid checkout URL from server.');
        return;
      }

      setReadyCheckout({
        url: safeUrl,
        sessionId: data.sessionId,
        plan: planId,
        interval: billingInterval,
      });

      navigateTopSafely(safeUrl);
    } catch {
      setErrorMessage('Network error starting checkout. Please check your connection and try again.');
    } finally {
      setStartingPlan(null);
    }
  };

  const handleOpenBillingPortal = async () => {
    setOpeningPortal(true);
    setErrorMessage('');
    setStatusMessage('');
    try {
      const res = await authFetch('/api/subscription/portal', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        portalUrl?: string;
        error?: string;
      };
      if (!res.ok || !data.ok || !data.portalUrl) {
        setErrorMessage(data.error || 'Billing portal is unavailable for this account.');
        return;
      }
      const safePortal = safeExternalUrl(data.portalUrl, '');
      if (!safePortal || !safePortal.startsWith('https://')) {
        setErrorMessage('Invalid billing portal URL returned.');
        return;
      }
      setReadyPortalUrl(safePortal);
      navigateTopSafely(safePortal);
    } catch {
      setErrorMessage('Network error opening Stripe billing portal.');
    } finally {
      setOpeningPortal(false);
    }
  };

  const proPrice = capabilities?.proMonthlyUsd ?? platformConfig.proPriceMonthly;
  const cohortPrice = capabilities?.cohortMonthlyUsd ?? platformConfig.cohortPriceMonthly;
  const discountFactor = 1 - ((capabilities?.annualDiscountPercent ?? 20) / 100);

  const plans = [
    {
      id: 'pro' as const,
      name: 'Fluentra Pro',
      price: proPrice,
      description: 'Complete AI-powered daily English fluency for independent learners.',
      highlight: true,
      features: [
        'Unlimited CEFR A1–C1 lessons & quizzes',
        'Live AI Speaking Coach with audio playback & pronunciation tips',
        'AI Writing Lab with detailed rubric feedback',
        'Full IELTS Navigator & realistic mock exams with scorecards',
        'All progress, streaks & PDF session reports synced',
      ],
    },
    {
      id: 'cohort' as const,
      name: 'Fluentra Cohort',
      price: cohortPrice,
      description: 'Guided coaching with teacher assignments, grading, and priority support.',
      highlight: false,
      features: [
        'Everything included in Fluentra Pro',
        'Teacher-assigned courses & feedback',
        'Graded writing & speaking reviews',
        'Personalized study plans & tracking',
        'Priority learner support',
      ],
    },
  ];

  const isExpired = trialInfo.isExpired;
  const isPaid = trialInfo.state === 'paid' || trialInfo.state === 'staff';
  const isStripeCustomer = Boolean(
    profile?.stripeCustomerId || profile?.billingProvider === 'stripe'
  );
  const checkoutLive = capabilities?.checkoutEnabled ?? false;

  const formattedRenewalDate = billingPeriodEnd
    ? (() => {
        const parsed = Date.parse(billingPeriodEnd);
        return Number.isFinite(parsed)
          ? new Date(parsed).toLocaleDateString(undefined, {
              month: 'short',
              day: 'numeric',
              year: 'numeric',
            })
          : null;
      })()
    : null;

  return (
    <div className="space-y-6 sm:space-y-8 max-w-5xl mx-auto">
      {/* Header Banner */}
      <section
        className={`rounded-2xl border p-5 sm:p-7 lg:p-8 ${
          isExpired
            ? 'border-rose-500/35 bg-gradient-to-br from-[#1f1024] via-[#0e122b] to-[#0b1026]'
            : isPaid
              ? 'border-emerald-500/35 bg-gradient-to-br from-[#0d1f26] via-[#0b1026] to-[#111530]'
              : 'border-violet-500/35 bg-gradient-to-br from-[#141133] via-[#0b1026] to-[#0c1a30]'
        }`}
      >
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="space-y-2.5 max-w-2xl">
            <div className="inline-flex items-center gap-2 text-xs font-semibold tracking-wide uppercase">
              {isExpired ? (
                <>
                  <Lock className="w-3.5 h-3.5 text-rose-300" />
                  <span className="text-rose-300">3-Day Free Trial Ended</span>
                </>
              ) : isPaid ? (
                <>
                  <Sparkles className="w-3.5 h-3.5 text-emerald-300" />
                  <span className="text-emerald-300">Active Subscription</span>
                </>
              ) : (
                <>
                  <Clock className="w-3.5 h-3.5 text-sky-300" />
                  <span className="text-sky-300 tabular-nums">
                    {trialInfo.state === 'active'
                      ? `Your Free Trial: ${trialInfo.countdownLabel}`
                      : '3-Day Free Trial Ready'}
                  </span>
                </>
              )}
            </div>

            <h2 className="font-display text-2xl sm:text-3xl font-bold text-white tracking-tight">
              {isExpired
                ? 'Continue Your Fluency Journey'
                : isPaid
                  ? `You're on ${profile?.subscriptionPlan === 'cohort' ? 'Fluentra Cohort' : 'Fluentra Pro'}`
                  : 'Upgrade to Full Fluentra Access'}
            </h2>

            <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
              {isExpired
                ? 'Your 72-hour free trial has ended, so premium tools are paused for now. Your account, XP, streak, scorecards, and learning history remain completely safe.'
                : isPaid
                  ? 'Every AI coach mode, CEFR module, IELTS mock exam, and downloadable PDF scorecard is unlocked.'
                  : 'Choose the plan that fits your learning goals and unlock uninterrupted AI speaking practice, writing reviews, CEFR lessons, and IELTS preparation.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {isPaid && isStripeCustomer && capabilities?.portalEnabled && (
              <button
                type="button"
                onClick={() => void handleOpenBillingPortal()}
                disabled={openingPortal}
                className="inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[42px] rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-xs font-semibold text-white transition-colors whitespace-nowrap"
              >
                <CreditCard className="w-3.5 h-3.5" />
                <span>{openingPortal ? 'Opening Portal...' : 'Manage Billing & Invoices'}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleRefreshStatus()}
              disabled={checking || verifyingSession}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[42px] rounded-xl border border-slate-700 hover:border-slate-500 bg-white/5 text-xs font-semibold text-slate-200 hover:text-white transition-colors whitespace-nowrap"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${checking || verifyingSession ? 'animate-spin' : ''}`} />
              <span>{verifyingSession ? 'Verifying...' : checking ? 'Checking...' : 'Check Status'}</span>
            </button>
          </div>
        </div>

        {(statusMessage || receiptVerified) && (
          <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-emerald-500/35 bg-emerald-500/10 px-4 py-3 text-xs sm:text-sm text-emerald-200">
            <CheckCircle2 className="w-4 h-4 text-emerald-300 shrink-0 mt-0.5" />
            <span>{statusMessage || 'Your Stripe subscription is active and verified.'}</span>
          </div>
        )}

        {errorMessage && (
          <div className="mt-4 rounded-xl border border-rose-500/35 bg-rose-500/10 px-4 py-3 text-xs sm:text-sm text-rose-200">
            {errorMessage}
          </div>
        )}

        {/* Lifecycle Metadata Strip & Saved Progress */}
        <div className="mt-6 pt-5 border-t border-white/10 space-y-5">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-slate-300">
            <span className="inline-flex items-center gap-1.5">
              <CalendarClock className="w-3.5 h-3.5 text-violet-300" />
              <span className="text-slate-400">Status:</span>
              <span className="font-semibold text-white">
                {LIFECYCLE_LABELS[trialInfo.lifecycleState] || trialInfo.lifecycleState}
              </span>
            </span>
            <span className="text-slate-600" aria-hidden="true">·</span>
            <span>
              <span className="text-slate-400">Trial Activated:</span>{' '}
              <span className="font-medium text-slate-200 tabular-nums">
                {trialInfo.startedAtLabel || 'Not started yet'}
              </span>
            </span>
            <span className="text-slate-600" aria-hidden="true">·</span>
            <span>
              <span className="text-slate-400">
                {formattedRenewalDate
                  ? 'Renews:'
                  : trialInfo.isExpired
                    ? 'Trial Ended:'
                    : 'Trial Expires:'}
              </span>{' '}
              <span className={`font-medium tabular-nums ${trialInfo.isExpired ? 'text-rose-300' : 'text-slate-200'}`}>
                {formattedRenewalDate || trialInfo.expiresAtLabel || '72h from first login'}
              </span>
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 sm:gap-4">
            <div>
              <p className="text-[11px] text-slate-400">Saved XP</p>
              <p className="font-display text-lg sm:text-xl font-bold text-white tabular-nums">
                {profile?.xp ?? 0}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-slate-400">Current Streak</p>
              <p className="font-display text-lg sm:text-xl font-bold text-white tabular-nums">
                {profile?.streakDays ?? 1} days
              </p>
            </div>
            <div>
              <p className="text-[11px] text-slate-400">Lessons Done</p>
              <p className="font-display text-lg sm:text-xl font-bold text-white tabular-nums">
                {profile?.completedLessonsCount ?? 0}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-slate-400">CEFR Level</p>
              <p className="font-display text-lg sm:text-xl font-bold text-sky-300">
                {profile?.cefrLevel || 'B1'}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* Safe Link Card for Stripe Portal (shown if portal session was created or sandbox blocks redirect) */}
      {readyPortalUrl && (
        <section className="rounded-2xl border border-emerald-500/35 bg-[#0b1525] p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h3 className="text-sm font-semibold text-white">Stripe Customer Portal Ready</h3>
            <p className="text-xs text-slate-300">
              Open the Stripe portal in a new tab to update your card, download invoices, or change plans.
            </p>
          </div>
          <a
            href={readyPortalUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[42px] rounded-xl bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold text-white transition-colors shrink-0"
          >
            <span>Open Billing Portal</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </section>
      )}

      {/* Safe Checkout Link + Instant Verify Banner when Stripe Session is Ready */}
      {readyCheckout && !isPaid && (
        <section className="rounded-2xl border border-violet-500/45 bg-[#101334] p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <h3 className="text-sm sm:text-base font-semibold text-white">
              Stripe Checkout Session Created ({readyCheckout.plan === 'cohort' ? 'Fluentra Cohort' : 'Fluentra Pro'} ·{' '}
              {readyCheckout.interval})
            </h3>
            <p className="text-xs text-slate-300">
              If Stripe did not open automatically, continue securely in a new tab, then verify once payment finishes.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <a
              href={readyCheckout.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[42px] rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-semibold text-white transition-colors"
            >
              <span>Continue to Stripe Checkout</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
            <button
              type="button"
              onClick={() => void runSessionVerification(readyCheckout.sessionId)}
              disabled={verifyingSession}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[42px] rounded-xl border border-slate-700 hover:border-slate-500 bg-white/5 text-xs font-semibold text-white transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${verifyingSession ? 'animate-spin' : ''}`} />
              <span>{verifyingSession ? 'Verifying...' : 'Verify Payment'}</span>
            </button>
          </div>
        </section>
      )}

      {/* Billing Interval Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs sm:text-sm text-slate-300 font-medium">
          Choose your billing interval
        </p>
        <div
          role="group"
          aria-label="Billing interval"
          className="inline-flex items-center p-1 rounded-xl bg-[#0b1026] border border-slate-800"
        >
          <button
            type="button"
            onClick={() => setBillingInterval('monthly')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
              billingInterval === 'monthly'
                ? 'bg-violet-600 text-white'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Monthly
          </button>
          <button
            type="button"
            onClick={() => setBillingInterval('annual')}
            className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
              billingInterval === 'annual'
                ? 'bg-violet-600 text-white'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            Annual · Save {capabilities?.annualDiscountPercent ?? 20}%
          </button>
        </div>
      </div>

      {/* Plan Cards */}
      <section className="grid grid-cols-1 md:grid-cols-2 gap-4 sm:gap-6">
        {plans.map((plan) => {
          const isCurrent = profile?.subscriptionPlan === plan.id && isPaid;
          const isBusy = startingPlan === plan.id;
          const displayedPrice =
            billingInterval === 'annual' ? Math.round(plan.price * discountFactor) : plan.price;

          return (
            <div
              key={plan.id}
              className={`rounded-2xl border p-5 sm:p-7 flex flex-col justify-between transition-colors ${
                plan.highlight
                  ? 'border-violet-500/50 bg-[#0d122e]'
                  : 'border-slate-800 bg-[#0b1026]'
              }`}
            >
              <div>
                <div className="flex items-start justify-between gap-3 mb-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <h3 className="font-display text-xl font-bold text-white">{plan.name}</h3>
                      {plan.highlight && (
                        <span className="text-[11px] font-semibold uppercase tracking-wider text-violet-300">
                          · Recommended
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-slate-400 mt-1">{plan.description}</p>
                  </div>
                </div>

                <div className="flex items-baseline gap-1.5 mb-5">
                  <span className="font-display text-3xl sm:text-4xl font-bold text-white tabular-nums">
                    ${displayedPrice}
                  </span>
                  <span className="text-xs text-slate-400">
                    / month{billingInterval === 'annual' ? ' (billed annually)' : ''}
                  </span>
                </div>

                <ul className="space-y-2.5 mb-6">
                  {plan.features.map((feat) => (
                    <li key={feat} className="flex items-start gap-2.5 text-xs sm:text-sm text-slate-200">
                      <Check className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                      <span>{feat}</span>
                    </li>
                  ))}
                </ul>
              </div>

              <button
                type="button"
                disabled={isCurrent || Boolean(startingPlan)}
                onClick={() => void handleStartCheckout(plan.id)}
                className={`w-full min-h-[44px] px-5 py-3 rounded-xl text-sm font-semibold transition-colors inline-flex items-center justify-center gap-2 ${
                  isCurrent
                    ? 'bg-emerald-500/15 border border-emerald-500/40 text-emerald-200 cursor-default'
                    : plan.highlight
                      ? 'bg-violet-600 hover:bg-violet-500 disabled:opacity-60 text-white'
                      : 'border border-slate-700 hover:border-violet-400/60 bg-white/5 hover:bg-white/10 disabled:opacity-60 text-white'
                }`}
              >
                {isCurrent ? (
                  <span>Current Active Plan</span>
                ) : isBusy ? (
                  <>
                    <RefreshCw className="w-4 h-4 animate-spin" />
                    <span>Starting Secure Checkout...</span>
                  </>
                ) : checkoutLive ? (
                  <>
                    <CreditCard className="w-4 h-4" />
                    <span>Upgrade to {plan.name}</span>
                  </>
                ) : (
                  <span>
                    {selectedPlan === plan.id ? `${plan.name} Selected` : `Choose ${plan.name}`}
                  </span>
                )}
              </button>
            </div>
          );
        })}
      </section>

      {/* Honest Team Activation Fallback Panel (only when Stripe keys are not configured in server env) */}
      {selectedPlan && !isPaid && capabilities !== null && !checkoutLive && (
        <section className="rounded-2xl border border-sky-500/35 bg-[#0b132b] p-5 sm:p-6 space-y-3">
          <div className="flex items-start gap-3">
            <ShieldCheck className="w-5 h-5 text-sky-300 shrink-0 mt-0.5" />
            <div className="space-y-1.5 min-w-0">
              <h3 className="text-sm sm:text-base font-semibold text-white">
                Complete Your {selectedPlan === 'cohort' ? 'Fluentra Cohort' : 'Fluentra Pro'} Activation
              </h3>
              <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">
                Online Stripe Checkout is pending configuration on this server. To activate your plan immediately, contact our team at{' '}
                <a
                  href={`mailto:${BOOTSTRAPPED_ADMIN_EMAIL}?subject=${encodeURIComponent(
                    `Fluentra ${selectedPlan === 'cohort' ? 'Cohort' : 'Pro'} (${billingInterval}) Upgrade Request`
                  )}&body=${encodeURIComponent(
                    `Account Email: ${profile?.email || ''}\nRequested Plan: ${selectedPlan}\nBilling Interval: ${billingInterval}\n`
                  )}`}
                  className="text-sky-300 underline hover:text-sky-200 break-all"
                >
                  {BOOTSTRAPPED_ADMIN_EMAIL}
                </a>{' '}
                using your account email (<span className="text-white font-medium break-all">{profile?.email}</span>). Once enabled by an administrator, click <span className="text-white font-medium">Check Status</span> above.
              </p>
            </div>
          </div>
        </section>
      )}

      {/* Navigation Footer */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
        <button
          type="button"
          onClick={() => onNavigate('dashboard')}
          className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[42px] rounded-xl border border-slate-700 hover:border-slate-500 text-xs sm:text-sm font-medium text-slate-200 hover:text-white transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Overview</span>
        </button>
        <p className="text-xs text-slate-400">
          Your learning history, PDF scorecards, and achievements remain accessible on Overview and Progress.
        </p>
      </div>
    </div>
  );
}
