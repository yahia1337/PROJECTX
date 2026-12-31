import { Clock, Globe, Lock, Sparkles, WifiOff } from 'lucide-react';
import { useAuth } from './AuthContext';
import {
  formatGlobalTrialStatusMessage,
  formatTimezoneShortOffset,
} from '../lib/trial';
import { WorkspaceView } from './WorkspaceLayout';

interface GlobalTrialStatusBarProps {
  onNavigate: (view: WorkspaceView) => void;
}

export function GlobalTrialStatusBar({ onNavigate }: GlobalTrialStatusBarProps) {
  const { trialInfo, isVerified, isOnline } = useAuth();

  if (trialInfo.state === 'paid' || trialInfo.state === 'staff') {
    return null;
  }

  const isExtended = trialInfo.lifecycleState === 'ADMIN_EXTENDED';
  const offsetLabel = formatTimezoneShortOffset(trialInfo.expiresAtMs, trialInfo.activeTimezone);
  const localExpiryDisplay = trialInfo.expiresAtLabel
    ? `${trialInfo.expiresAtLabel} (${offsetLabel})`
    : null;

  if (trialInfo.state === 'active') {
    const formatted = formatGlobalTrialStatusMessage(trialInfo.remainingMs, isExtended);
    const urgent = trialInfo.remainingMs <= 60 * 60 * 1000;
    const warning = !urgent && trialInfo.isExpiringSoon;

    return (
      <div
        role="timer"
        aria-live="off"
        data-testid="global-trial-status-bar"
        className={`relative border-t px-3 sm:px-4 lg:px-8 py-1 sm:py-1.5 transition-colors ${
          urgent
            ? 'border-amber-500/40 bg-gradient-to-r from-[#1c1324] via-[#12132c] to-[#0a0f24]'
            : warning
              ? 'border-violet-400/35 bg-gradient-to-r from-[#13112d] via-[#0c1129] to-[#080d20]'
              : 'border-violet-500/25 bg-gradient-to-r from-[#0e1028] via-[#090e22] to-[#080d20]'
        }`}
      >
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-2 sm:gap-4 text-[11px] sm:text-xs">
          {/* Primary Dynamic Countdown */}
          <div className="flex items-center gap-2 min-w-0">
            <Clock
              className={`w-3.5 h-3.5 shrink-0 ${
                urgent ? 'text-amber-300' : isExtended ? 'text-emerald-300' : 'text-violet-300'
              }`}
            />
            <span className="font-semibold text-slate-100 truncate hidden md:inline">
              {formatted.primary}
            </span>
            <span className="font-semibold text-slate-100 truncate md:hidden">
              {isExtended ? 'Extended Trial' : 'Full Access Trial'} · {formatted.compact}
            </span>
            {isExtended && (
              <span className="inline-flex items-center gap-1 text-[9px] sm:text-[10px] font-semibold uppercase tracking-wide text-emerald-300 bg-emerald-500/15 border border-emerald-500/30 px-1.5 py-0.5 rounded shrink-0">
                Extended
              </span>
            )}
          </div>

          {/* Live Second-Tick + Local Timezone Expiration */}
          <div className="flex items-center gap-2.5 sm:gap-3 shrink-0 tabular-nums">
            {!isOnline && (
              <span
                className="inline-flex items-center gap-1 text-[10px] text-amber-300"
                title="Offline — countdown continues from last synced server timestamp"
              >
                <WifiOff className="w-3 h-3 shrink-0" />
                <span className="hidden sm:inline">Offline</span>
              </span>
            )}
            <span
              className={`font-mono font-semibold text-[11px] sm:text-xs tracking-tight ${
                urgent ? 'text-amber-200' : 'text-violet-200'
              }`}
              title="Live countdown synchronized to server time"
            >
              {formatted.ticking}
            </span>
            {localExpiryDisplay && (
              <span
                className="inline-flex items-center gap-1 sm:gap-1.5 text-[10px] sm:text-[11px] text-slate-300 border-s border-slate-700/80 ps-2 sm:ps-3 whitespace-nowrap"
                title={`Detected timezone: ${trialInfo.activeTimezone}`}
              >
                <Globe className="w-3 h-3 text-sky-300 shrink-0 hidden sm:inline" />
                <span className="lg:hidden">{trialInfo.expiresAtLabel}</span>
                <span className="hidden lg:inline">Ends {localExpiryDisplay}</span>
              </span>
            )}
          </div>
        </div>

        {/* Subtle progress rail */}
        <div aria-hidden="true" className="absolute bottom-0 inset-x-0 h-[2px] bg-slate-800/70">
          <div
            className={`h-full transition-all duration-500 ${
              urgent
                ? 'bg-gradient-to-r from-amber-400 to-rose-400'
                : 'bg-gradient-to-r from-violet-400 via-fuchsia-300 to-sky-400'
            }`}
            style={{ width: `${Math.max(2, 100 - trialInfo.progressPct)}%` }}
          />
        </div>
      </div>
    );
  }

  if (trialInfo.isExpired) {
    return (
      <div
        role="alert"
        data-testid="global-trial-status-bar"
        className="border-t border-rose-500/35 bg-gradient-to-r from-[#1f1023] via-[#120f24] to-[#080d20] px-3 sm:px-4 lg:px-8 py-1.5 sm:py-2"
      >
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-2.5 text-[11px] sm:text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <Lock className="w-3.5 h-3.5 text-rose-300 shrink-0" />
            <span className="font-semibold text-rose-100 truncate">
              Your 3-Day Free Trial Has Expired
            </span>
            {localExpiryDisplay && (
              <span className="hidden md:inline text-rose-200/75 whitespace-nowrap">
                · Ended {localExpiryDisplay}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => onNavigate('upgrade')}
            className="fluentra-tap min-h-[36px] px-3.5 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-[11px] font-semibold whitespace-nowrap shrink-0"
          >
            Subscribe
          </button>
        </div>
      </div>
    );
  }

  // Pending initial email verification or immediate post-auth sync
  return (
    <div
      role="status"
      data-testid="global-trial-status-bar"
      className="border-t border-violet-500/25 bg-gradient-to-r from-[#0e1028] via-[#090e22] to-[#080d20] px-3 sm:px-4 lg:px-8 py-1.5 sm:py-2"
    >
      <div className="max-w-7xl mx-auto flex items-center justify-center gap-2 text-[11px] sm:text-xs text-slate-200">
        <Sparkles className="w-3.5 h-3.5 text-violet-300 shrink-0" />
        <span className="font-medium truncate">
          {!isVerified
            ? 'Verify your email to automatically activate your 72-hour Full Access Trial'
            : 'Activating your 72-hour Full Access Trial…'}
        </span>
      </div>
    </div>
  );
}
