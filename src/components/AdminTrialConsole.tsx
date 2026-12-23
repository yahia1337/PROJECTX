import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CalendarPlus,
  CheckCircle2,
  Clock,
  Crown,
  History,
  RefreshCw,
  ShieldAlert,
  TrendingUp,
} from 'lucide-react';
import { authFetch } from '../lib/authFetch';
import { formatTrialDate, timestampToMillis } from '../lib/trial';
import { TrialFunnelAnalytics, UserProfile } from '../types/fluentra';

interface AdminTrialConsoleProps {
  users: UserProfile[];
  onRefreshUsers: () => Promise<void>;
  onFlash: (msg: string) => void;
  onError: (msg: string) => void;
}

const LIFECYCLE_BADGE: Record<string, string> = {
  NOT_STARTED: 'bg-slate-700/40 text-slate-300 border-slate-600/50',
  ACTIVE: 'bg-sky-500/15 text-sky-300 border-sky-500/35',
  ADMIN_EXTENDED: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/35',
  EXPIRED: 'bg-rose-500/15 text-rose-300 border-rose-500/35',
  CONVERTED_TO_PAID: 'bg-violet-500/15 text-violet-200 border-violet-500/35',
  CANCELLED: 'bg-amber-500/15 text-amber-300 border-amber-500/35',
};

function deriveDisplayLifecycle(u: UserProfile): string {
  if (u.subscriptionLifecycle) return u.subscriptionLifecycle;
  if (u.subscriptionPlan === 'pro' || u.subscriptionPlan === 'cohort' || u.subscriptionStatus === 'active') {
    return 'CONVERTED_TO_PAID';
  }
  if ((u.trialExtensionCount || 0) > 0 && u.trialStatus === 'active') {
    return 'ADMIN_EXTENDED';
  }
  if (u.trialStatus === 'expired' || u.subscriptionStatus === 'expired') return 'EXPIRED';
  if (u.trialStatus === 'active') return 'ACTIVE';
  return 'NOT_STARTED';
}

export function AdminTrialConsole({
  users,
  onRefreshUsers,
  onFlash,
  onError,
}: AdminTrialConsoleProps) {
  const [analytics, setAnalytics] = useState<TrialFunnelAnalytics | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyUid, setBusyUid] = useState<string | null>(null);

  const loadAnalytics = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authFetch('/api/admin/trial/analytics');
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || 'Could not load trial funnel analytics.');
      }
      const data = (await res.json()) as TrialFunnelAnalytics;
      setAnalytics(data);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Unable to load trial analytics.');
    } finally {
      setLoading(false);
    }
  }, [onError]);

  useEffect(() => {
    void loadAnalytics();
  }, [loadAnalytics]);

  const handleExtend = async (target: UserProfile, extraHours: number) => {
    setBusyUid(target.uid);
    try {
      const res = await authFetch('/api/admin/trial/extend', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetUserId: target.uid,
          extraHours,
          reason: `Admin +${extraHours}h extension`,
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || 'Failed to extend trial.');
      }
      onFlash(`Extended ${target.displayName}'s trial by +${extraHours}h.`);
      await Promise.all([onRefreshUsers(), loadAnalytics()]);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to extend trial.');
    } finally {
      setBusyUid(null);
    }
  };

  const handleSubscriptionAction = async (
    target: UserProfile,
    action: 'grant_paid' | 'suspend' | 'cancel',
    plan: 'pro' | 'cohort' = 'pro'
  ) => {
    setBusyUid(target.uid);
    try {
      const res = await authFetch('/api/admin/trial/subscription', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetUserId: target.uid,
          action,
          plan,
        }),
      });
      if (!res.ok) {
        const err = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(err.error || 'Failed to update subscription.');
      }
      onFlash(
        action === 'grant_paid'
          ? `Granted ${plan.toUpperCase()} paid access to ${target.displayName}.`
          : action === 'cancel'
            ? `Cancelled subscription for ${target.displayName}.`
            : `Suspended premium access for ${target.displayName}.`
      );
      await Promise.all([onRefreshUsers(), loadAnalytics()]);
    } catch (err) {
      onError(err instanceof Error ? err.message : 'Failed to update subscription.');
    } finally {
      setBusyUid(null);
    }
  };

  const studentUsers = users.filter((u) => u.role === 'student');

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Funnel KPI Overview */}
      <section className="rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <TrendingUp className="w-5 h-5 text-violet-300 shrink-0" />
            <div>
              <h3 className="font-display text-base sm:text-lg font-bold text-white">
                Trial &amp; Conversion Funnel
              </h3>
              <p className="text-xs text-slate-400">
                Real-time 72-hour trial lifecycle metrics powered by server timestamps.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void Promise.all([loadAnalytics(), onRefreshUsers()])}
            disabled={loading}
            className="inline-flex items-center gap-2 px-3 py-2 min-h-[38px] rounded-lg border border-slate-700 hover:border-slate-500 text-xs font-medium text-slate-200 hover:text-white transition-colors disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 sm:gap-3">
          <div className="rounded-xl border border-slate-800 bg-[#080d20] p-3">
            <p className="text-[11px] text-slate-400">Not Started</p>
            <p className="font-display text-xl font-bold text-slate-200 tabular-nums mt-0.5">
              {analytics?.eligibleNotStarted ?? '—'}
            </p>
          </div>
          <div className="rounded-xl border border-slate-800 bg-[#080d20] p-3">
            <p className="text-[11px] text-sky-300">Active Trials</p>
            <p className="font-display text-xl font-bold text-sky-300 tabular-nums mt-0.5">
              {analytics?.activeTrials ?? '—'}
            </p>
          </div>
          <div className="rounded-xl border border-slate-800 bg-[#080d20] p-3">
            <p className="text-[11px] text-emerald-300">Extended</p>
            <p className="font-display text-xl font-bold text-emerald-300 tabular-nums mt-0.5">
              {analytics?.adminExtendedTrials ?? '—'}
            </p>
          </div>
          <div className="rounded-xl border border-slate-800 bg-[#080d20] p-3">
            <p className="text-[11px] text-rose-300">Expired</p>
            <p className="font-display text-xl font-bold text-rose-300 tabular-nums mt-0.5">
              {analytics?.expiredTrials ?? '—'}
            </p>
          </div>
          <div className="rounded-xl border border-slate-800 bg-[#080d20] p-3">
            <p className="text-[11px] text-violet-300">Converted Paid</p>
            <p className="font-display text-xl font-bold text-violet-300 tabular-nums mt-0.5">
              {analytics?.convertedToPaid ?? '—'}
            </p>
          </div>
          <div className="rounded-xl border border-slate-800 bg-[#080d20] p-3">
            <p className="text-[11px] text-slate-400">Conversion Rate</p>
            <p className="font-display text-xl font-bold text-white tabular-nums mt-0.5">
              {analytics ? `${analytics.conversionRatePercent}%` : '—'}
            </p>
            {analytics?.averageHoursToConvert !== null && analytics?.averageHoursToConvert !== undefined && (
              <p className="text-[10px] text-slate-500 mt-0.5 tabular-nums">
                Avg {analytics.averageHoursToConvert}h to convert
              </p>
            )}
          </div>
        </div>
      </section>

      {/* Per-Student Trial Management */}
      <section className="rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6 space-y-4">
        <div className="flex items-center gap-2.5">
          <Clock className="w-5 h-5 text-sky-300 shrink-0" />
          <div>
            <h3 className="font-display text-base sm:text-lg font-bold text-white">
              Student Trial Controls ({studentUsers.length})
            </h3>
            <p className="text-xs text-slate-400">
              Extend trials safely (+24h / +72h / +7d), grant paid access, or suspend expired accounts.
            </p>
          </div>
        </div>

        {studentUsers.length === 0 ? (
          <p className="text-sm text-slate-400 py-6 text-center">No student records loaded yet.</p>
        ) : (
          <>
            {/* Mobile Cards */}
            <div className="md:hidden space-y-3">
              {studentUsers.map((u) => {
                const lifecycle = deriveDisplayLifecycle(u);
                const started = formatTrialDate(timestampToMillis(u.trialStartedAt)) || '—';
                const expires = formatTrialDate(timestampToMillis(u.trialExpiresAt)) || '—';
                const isBusy = busyUid === u.uid;
                return (
                  <div
                    key={u.uid}
                    className="rounded-xl border border-slate-800 bg-[#080d20] p-3.5 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-white truncate">{u.displayName}</p>
                        <p className="text-[11px] text-slate-500 truncate">{u.email}</p>
                      </div>
                      <span
                        className={`text-[10px] font-semibold uppercase tracking-wide px-2 py-0.5 rounded border shrink-0 ${
                          LIFECYCLE_BADGE[lifecycle] || LIFECYCLE_BADGE.NOT_STARTED
                        }`}
                      >
                        {lifecycle.replace(/_/g, ' ')}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-2 text-[11px] text-slate-400">
                      <div>
                        <span className="text-slate-500 block">Started</span>
                        <span className="text-slate-200">{started}</span>
                      </div>
                      <div>
                        <span className="text-slate-500 block">Expires</span>
                        <span className="text-slate-200">{expires}</span>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-800/80">
                      {[24, 72, 168].map((hrs) => (
                        <button
                          key={hrs}
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleExtend(u, hrs)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded-md bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 text-[11px] font-medium text-sky-200 disabled:opacity-50"
                        >
                          <CalendarPlus className="w-3 h-3" />
                          +{hrs === 168 ? '7d' : `${hrs}h`}
                        </button>
                      ))}
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleSubscriptionAction(u, 'grant_paid', 'pro')}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded-md bg-violet-600/25 hover:bg-violet-600/35 border border-violet-500/40 text-[11px] font-medium text-violet-100 disabled:opacity-50"
                      >
                        <Crown className="w-3 h-3" />
                        Grant Pro
                      </button>
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleSubscriptionAction(u, 'suspend')}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded-md bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-[11px] font-medium text-rose-200 disabled:opacity-50"
                      >
                        <ShieldAlert className="w-3 h-3" />
                        Suspend
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-800 text-slate-400">
                    <th className="py-2.5 pr-4 font-medium">Student</th>
                    <th className="py-2.5 pr-4 font-medium">Lifecycle</th>
                    <th className="py-2.5 pr-4 font-medium">Activated</th>
                    <th className="py-2.5 pr-4 font-medium">Expires</th>
                    <th className="py-2.5 pr-4 font-medium">Ext.</th>
                    <th className="py-2.5 font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {studentUsers.map((u) => {
                    const lifecycle = deriveDisplayLifecycle(u);
                    const started = formatTrialDate(timestampToMillis(u.trialStartedAt)) || '—';
                    const expires = formatTrialDate(timestampToMillis(u.trialExpiresAt)) || '—';
                    const isBusy = busyUid === u.uid;
                    return (
                      <tr key={u.uid}>
                        <td className="py-3 pr-4">
                          <p className="text-sm font-medium text-white">{u.displayName}</p>
                          <p className="text-[11px] text-slate-500">{u.email}</p>
                        </td>
                        <td className="py-3 pr-4">
                          <span
                            className={`inline-block text-[10px] font-semibold uppercase tracking-wide px-2 py-0.5 rounded border whitespace-nowrap ${
                              LIFECYCLE_BADGE[lifecycle] || LIFECYCLE_BADGE.NOT_STARTED
                            }`}
                          >
                            {lifecycle.replace(/_/g, ' ')}
                          </span>
                        </td>
                        <td className="py-3 pr-4 text-slate-300 whitespace-nowrap">{started}</td>
                        <td className="py-3 pr-4 text-slate-300 whitespace-nowrap">{expires}</td>
                        <td className="py-3 pr-4 text-slate-400 tabular-nums">
                          {u.trialExtensionCount ?? 0}
                        </td>
                        <td className="py-3">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {[24, 72, 168].map((hrs) => (
                              <button
                                key={hrs}
                                type="button"
                                disabled={isBusy}
                                onClick={() => void handleExtend(u, hrs)}
                                className="px-2 py-1 rounded bg-sky-500/15 hover:bg-sky-500/25 border border-sky-500/30 text-[11px] font-medium text-sky-200 disabled:opacity-50 whitespace-nowrap"
                              >
                                +{hrs === 168 ? '7d' : `${hrs}h`}
                              </button>
                            ))}
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleSubscriptionAction(u, 'grant_paid', 'pro')}
                              className="px-2 py-1 rounded bg-violet-600/25 hover:bg-violet-600/35 border border-violet-500/40 text-[11px] font-medium text-violet-100 disabled:opacity-50 whitespace-nowrap"
                            >
                              Grant Pro
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleSubscriptionAction(u, 'suspend')}
                              className="px-2 py-1 rounded bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/30 text-[11px] font-medium text-rose-200 disabled:opacity-50 whitespace-nowrap"
                            >
                              Suspend
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleSubscriptionAction(u, 'cancel')}
                              className="px-2 py-1 rounded bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-[11px] font-medium text-amber-200 disabled:opacity-50 whitespace-nowrap"
                            >
                              Cancel
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>

      {/* Recent Trial & Billing Audit Log */}
      <section className="rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6 space-y-4">
        <div className="flex items-center gap-2.5">
          <History className="w-5 h-5 text-slate-300 shrink-0" />
          <h3 className="font-display text-base sm:text-lg font-bold text-white">
            Recent Trial Audit Events
          </h3>
        </div>

        {!analytics || analytics.recentEvents.length === 0 ? (
          <p className="text-xs sm:text-sm text-slate-400 py-4 text-center">
            No trial lifecycle events recorded in the current server window yet.
          </p>
        ) : (
          <div className="divide-y divide-slate-800/70">
            {analytics.recentEvents.slice(0, 20).map((ev) => {
              const isAlert =
                ev.eventType === 'trial_access_denied' ||
                ev.eventType === 'webhook_rejected' ||
                ev.eventType === 'subscription_suspended';
              return (
                <div key={ev.id} className="py-2.5 flex items-start justify-between gap-3 text-xs">
                  <div className="flex items-start gap-2.5 min-w-0">
                    {isAlert ? (
                      <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                    ) : (
                      <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
                    )}
                    <div className="min-w-0">
                      <p className="font-medium text-slate-100">{ev.summary}</p>
                      <p className="text-[11px] text-slate-500 mt-0.5 font-mono truncate">
                        {ev.eventType} · target={ev.targetUserId} · by={ev.actorRole}
                      </p>
                    </div>
                  </div>
                  <span className="text-[11px] text-slate-500 whitespace-nowrap shrink-0 tabular-nums">
                    {formatTrialDate(ev.createdAtMs) || ev.createdAtIso.slice(11, 19)}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
