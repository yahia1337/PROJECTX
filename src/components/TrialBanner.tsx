import { ArrowRight, Bell, Clock, Lock, Sparkles, X } from 'lucide-react';
import { useAuth } from './AuthContext';
import { WorkspaceView } from './WorkspaceLayout';

interface TrialBannerProps {
  onNavigate: (view: WorkspaceView) => void;
}

export function TrialBanner({ onNavigate }: TrialBannerProps) {
  const {
    trialInfo,
    trialJustStarted,
    trialNotifications,
    dismissTrialWelcome,
    dismissTrialNotification,
    isVerified,
  } = useAuth();

  if (trialInfo.state === 'staff' || trialInfo.state === 'paid') {
    return null;
  }

  // Filter milestone notices to avoid duplicating the welcome banner or expired alert
  const activeMilestones = trialNotifications.filter((n) => {
    if (trialInfo.isExpired) return false;
    if (trialJustStarted && n.eventType === 'trial_activated') return false;
    return (
      n.eventType === 'trial_activated' ||
      n.eventType === 'trial_48h_remaining' ||
      n.eventType === 'trial_24h_remaining' ||
      n.eventType === 'trial_6h_remaining'
    );
  });

  return (
    <div className="space-y-3">
      {/* Calm Welcome Notice on First Real Usage (no upsells or popups) */}
      {trialJustStarted && trialInfo.state === 'active' && (
        <div
          role="status"
          className="rounded-xl border border-emerald-500/35 bg-gradient-to-r from-emerald-950/50 via-[#0d192b] to-[#0b1026] px-4 py-3 sm:px-5 sm:py-3.5 flex items-start sm:items-center justify-between gap-3"
        >
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-lg bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center shrink-0">
              <Sparkles className="w-4 h-4 text-emerald-300" />
            </div>
            <div className="min-w-0">
              <p className="text-xs sm:text-sm font-semibold text-white">
                Welcome to Fluentra! Your 3-Day Free Trial Has Started.
              </p>
              <p className="text-[11px] sm:text-xs text-emerald-200/80 mt-0.5">
                You have full, unrestricted access to every feature for the next 72 hours.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={dismissTrialWelcome}
            aria-label="Dismiss welcome message"
            className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Idempotent Calm Milestone Reminders (no paywalls or popups while active) */}
      {trialInfo.state === 'active' &&
        activeMilestones.slice(0, 1).map((notif) => {
          const isWarning = notif.severity === 'warning' || notif.eventType === 'trial_6h_remaining';
          return (
            <div
              key={notif.id}
              role="status"
              className={`rounded-xl border px-4 py-3 sm:px-5 flex items-start sm:items-center justify-between gap-3 ${
                isWarning
                  ? 'border-amber-500/35 bg-gradient-to-r from-amber-950/35 via-[#0e1529] to-[#0b1026]'
                  : 'border-sky-500/30 bg-gradient-to-r from-sky-950/35 via-[#0c1429] to-[#0b1026]'
              }`}
            >
              <div className="flex items-start sm:items-center gap-3 min-w-0">
                <div
                  className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 ${
                    isWarning
                      ? 'bg-amber-500/15 border-amber-500/30'
                      : 'bg-sky-500/15 border-sky-500/30'
                  }`}
                >
                  {notif.eventType === 'trial_activated' ? (
                    <Bell className="w-4 h-4 text-sky-300" />
                  ) : (
                    <Clock className={`w-4 h-4 ${isWarning ? 'text-amber-300' : 'text-sky-300'}`} />
                  )}
                </div>
                <div className="min-w-0">
                  <p className="text-xs sm:text-sm font-semibold text-white">{notif.title}</p>
                  <p className="text-[11px] sm:text-xs text-slate-300 mt-0.5 leading-relaxed">
                    {notif.message}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => dismissTrialNotification(notif.id)}
                aria-label="Dismiss trial notification"
                className="min-w-[32px] min-h-[32px] flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-white/10 transition-colors shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          );
        })}

      {/* Not Started (pending email verification before first real start) */}
      {trialInfo.state === 'not_started' && !isVerified && (
        <div className="rounded-xl border border-slate-700/80 bg-[#0b1026] px-4 py-3 sm:px-5 flex items-center gap-3 text-xs sm:text-sm text-slate-300">
          <Sparkles className="w-4 h-4 text-violet-300 shrink-0" />
          <span>
            Your 3-day free trial is ready and has not started yet — verify your email to begin with full access.
          </span>
        </div>
      )}

      {/* Expired State Notice (shown ONLY after the exact 72 hours end) */}
      {trialInfo.isExpired && (
        <div
          role="alert"
          className="rounded-xl border border-rose-500/40 bg-gradient-to-r from-rose-950/50 via-[#160f24] to-[#0b1026] p-4 sm:px-5 sm:py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <div className="flex items-start sm:items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-lg bg-rose-500/15 border border-rose-500/35 flex items-center justify-center shrink-0">
              <Lock className="w-4 h-4 text-rose-300" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-white">
                Your 3-Day Free Trial Has Expired
              </p>
              <p className="text-xs text-slate-300 mt-0.5 leading-relaxed">
                Your progress, profile, achievements, and learning history are safely preserved. Subscribe to regain full access.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('upgrade')}
            className="inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[42px] rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0"
          >
            <span>View Plans</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      )}
    </div>
  );
}
