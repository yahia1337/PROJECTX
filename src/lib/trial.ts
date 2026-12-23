import type { SubscriptionStatus, TrialLifecycleState, TrialStatus, UserProfile } from '../types/fluentra';

export const TRIAL_DURATION_HOURS = 72;
export const TRIAL_DURATION_MS = TRIAL_DURATION_HOURS * 60 * 60 * 1000;
export const TRIAL_WARNING_THRESHOLD_MS = 24 * 60 * 60 * 1000;

export type EffectiveTrialState = 'staff' | 'paid' | 'not_started' | 'active' | 'expired';

export interface TrialInfo {
  state: EffectiveTrialState;
  lifecycleState: TrialLifecycleState;
  trialStatus: TrialStatus;
  subscriptionStatus: SubscriptionStatus;
  hasUsedTrial: boolean;
  startedAtMs: number | null;
  expiresAtMs: number | null;
  startedAtLabel: string | null;
  expiresAtLabel: string | null;
  activeTimezone: string;
  extensionCount: number;
  remainingMs: number;
  progressPct: number;
  isExpiringSoon: boolean;
  isExpired: boolean;
  hasPremiumAccess: boolean;
  countdownLabel: string;
  shortLabel: string;
}

export const COMMON_TIMEZONES: Array<{ id: string; label: string }> = [
  { id: 'Africa/Cairo', label: 'Cairo (Africa/Cairo)' },
  { id: 'Asia/Riyadh', label: 'Riyadh (Asia/Riyadh)' },
  { id: 'Asia/Dubai', label: 'Dubai (Asia/Dubai)' },
  { id: 'Europe/London', label: 'London (Europe/London)' },
  { id: 'Europe/Paris', label: 'Paris (Europe/Paris)' },
  { id: 'Europe/Berlin', label: 'Berlin (Europe/Berlin)' },
  { id: 'Europe/Istanbul', label: 'Istanbul (Europe/Istanbul)' },
  { id: 'America/New_York', label: 'New York (America/New_York)' },
  { id: 'America/Chicago', label: 'Chicago (America/Chicago)' },
  { id: 'America/Los_Angeles', label: 'Los Angeles (America/Los_Angeles)' },
  { id: 'Asia/Tokyo', label: 'Tokyo (Asia/Tokyo)' },
  { id: 'Asia/Singapore', label: 'Singapore (Asia/Singapore)' },
  { id: 'UTC', label: 'UTC (Coordinated Universal Time)' },
];

export function isValidIanaTimezone(tz: unknown): tz is string {
  if (typeof tz !== 'string') return false;
  const trimmed = tz.trim();
  if (trimmed.length < 2 || trimmed.length > 64) return false;
  if (!/^[A-Za-z0-9_/\-+]+$/.test(trimmed)) return false;
  try {
    Intl.DateTimeFormat(undefined, { timeZone: trimmed });
    return true;
  } catch {
    return false;
  }
}

export function detectDeviceTimezone(): string {
  try {
    const resolved = Intl.DateTimeFormat().resolvedOptions().timeZone;
    return isValidIanaTimezone(resolved) ? resolved : 'UTC';
  } catch {
    return 'UTC';
  }
}

export function resolveActiveTimezone(
  profileTimezone?: { detected?: string; preferred?: string; autoSync?: boolean } | null
): string {
  const detected = detectDeviceTimezone();
  if (!profileTimezone) return detected;
  if (profileTimezone.autoSync === false && isValidIanaTimezone(profileTimezone.preferred)) {
    return profileTimezone.preferred;
  }
  return detected;
}

export function formatTrialDate(ms: number | null, timeZone?: string): string | null {
  if (ms === null || !Number.isFinite(ms) || ms <= 0) return null;
  const tz = isValidIanaTimezone(timeZone) ? timeZone : detectDeviceTimezone();
  try {
    return new Date(ms).toLocaleString(undefined, {
      timeZone: tz,
      month: 'short',
      day: 'numeric',
      year: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
    });
  } catch {
    return new Date(ms).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  }
}

export function formatTimezoneShortOffset(ms: number | null, timeZone?: string): string {
  const refMs = ms !== null && Number.isFinite(ms) && ms > 0 ? ms : Date.now();
  const tz = isValidIanaTimezone(timeZone) ? timeZone : detectDeviceTimezone();
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      timeZoneName: 'shortOffset',
    }).formatToParts(new Date(refMs));
    const offsetPart = parts.find((p) => p.type === 'timeZoneName')?.value;
    return offsetPart || tz;
  } catch {
    return tz;
  }
}

export function formatGlobalTrialStatusMessage(
  remainingMs: number,
  isExtended = false
): { primary: string; compact: string; ticking: string } {
  const clamped = Math.max(0, Math.floor(remainingMs / 1000));
  if (clamped <= 0) {
    return {
      primary: 'Your 3-Day Free Trial Has Expired',
      compact: 'Trial Expired',
      ticking: '00:00:00',
    };
  }
  const days = Math.floor(clamped / 86400);
  const hours = Math.floor((clamped % 86400) / 3600);
  const minutes = Math.floor((clamped % 3600) / 60);
  const seconds = clamped % 60;

  const pad = (n: number) => String(n).padStart(2, '0');
  const ticking =
    days > 0
      ? `${days}d ${pad(hours)}h ${pad(minutes)}m ${pad(seconds)}s`
      : `${pad(hours)}h ${pad(minutes)}m ${pad(seconds)}s`;

  const prefix = isExtended ? 'Extended Full Access Trial' : 'Fluentra Full Access Trial';
  if (days > 0) {
    const dayText = `${days} ${days === 1 ? 'Day' : 'Days'}`;
    const hourText = `${hours} ${hours === 1 ? 'Hour' : 'Hours'}`;
    return {
      primary: `${prefix} — ${dayText}, ${hourText} Remaining`,
      compact: `${days}d ${hours}h left`,
      ticking,
    };
  }
  if (hours > 0) {
    const hourText = `${hours} ${hours === 1 ? 'Hour' : 'Hours'}`;
    const minText = `${minutes} ${minutes === 1 ? 'Minute' : 'Minutes'}`;
    return {
      primary: `Full Access — ${hourText}, ${minText} Remaining`,
      compact: `${hours}h ${minutes}m left`,
      ticking,
    };
  }
  const minText = `${minutes} ${minutes === 1 ? 'Minute' : 'Minutes'}`;
  const secText = `${seconds} ${seconds === 1 ? 'Second' : 'Seconds'}`;
  return {
    primary: `Your Trial Expires In — ${minText}, ${secText}`,
    compact: `${Math.max(1, minutes)}m ${pad(seconds)}s`,
    ticking,
  };
}

export function timestampToMillis(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (typeof value === 'number') {
    return Number.isFinite(value) && value > 0 ? value : null;
  }
  if (typeof value === 'string') {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  }
  if (value instanceof Date) {
    const ms = value.getTime();
    return Number.isFinite(ms) && ms > 0 ? ms : null;
  }
  if (typeof value === 'object') {
    const obj = value as { toMillis?: () => number; seconds?: number; nanoseconds?: number; _seconds?: number; _nanoseconds?: number };
    if (typeof obj.toMillis === 'function') {
      const ms = obj.toMillis();
      return Number.isFinite(ms) && ms > 0 ? ms : null;
    }
    const sec = typeof obj.seconds === 'number' ? obj.seconds : typeof obj._seconds === 'number' ? obj._seconds : null;
    const ns = typeof obj.nanoseconds === 'number' ? obj.nanoseconds : typeof obj._nanoseconds === 'number' ? obj._nanoseconds : 0;
    if (sec !== null && Number.isFinite(sec)) {
      const ms = Math.round(sec * 1000 + ns / 1_000_000);
      return Number.isFinite(ms) && ms > 0 ? ms : null;
    }
  }
  return null;
}

export function formatTrialCountdown(remainingMs: number): string {
  const clamped = Math.max(0, Math.floor(remainingMs / 1000));
  if (clamped <= 0) {
    return '0 Hours Remaining';
  }
  const days = Math.floor(clamped / 86400);
  const hours = Math.floor((clamped % 86400) / 3600);
  const minutes = Math.floor((clamped % 3600) / 60);
  const seconds = clamped % 60;

  if (days > 0) {
    const dayText = `${days} ${days === 1 ? 'Day' : 'Days'}`;
    const hourText = `${hours} ${hours === 1 ? 'Hour' : 'Hours'}`;
    return `${dayText}, ${hourText} Remaining`;
  }
  if (hours > 0) {
    const hourText = `${hours} ${hours === 1 ? 'Hour' : 'Hours'}`;
    const minText = `${minutes} ${minutes === 1 ? 'Minute' : 'Minutes'}`;
    return `${hourText}, ${minText} Remaining`;
  }
  const minText = `${minutes} ${minutes === 1 ? 'Minute' : 'Minutes'}`;
  const secText = `${seconds} ${seconds === 1 ? 'Second' : 'Seconds'}`;
  return `${minText}, ${secText} Remaining`;
}

export function formatShortCountdown(remainingMs: number): string {
  const clamped = Math.max(0, Math.floor(remainingMs / 1000));
  if (clamped <= 0) return 'Expired';
  const days = Math.floor(clamped / 86400);
  const hours = Math.floor((clamped % 86400) / 3600);
  const minutes = Math.floor((clamped % 3600) / 60);
  if (days > 0) return `${days}d ${hours}h left`;
  if (hours > 0) return `${hours}h ${minutes}m left`;
  return `${Math.max(1, minutes)}m left`;
}

export function computeTrialInfo(
  profile: UserProfile | null | undefined,
  serverNowMs: number,
  isTeacherOrAdmin: boolean
): TrialInfo {
  const activeTimezone = resolveActiveTimezone(profile?.timezone);
  const safeNow = Number.isFinite(serverNowMs) && serverNowMs > 0 ? serverNowMs : Date.now();
  const role = profile?.role || 'student';
  const rawTrialStatus: TrialStatus =
    profile?.trialStatus === 'active' || profile?.trialStatus === 'expired' || profile?.trialStatus === 'not_started'
      ? profile.trialStatus
      : 'not_started';
  const rawSubStatus: SubscriptionStatus =
    profile?.subscriptionStatus === 'active' || profile?.subscriptionStatus === 'expired' || profile?.subscriptionStatus === 'trial'
      ? profile.subscriptionStatus
      : profile?.subscriptionPlan === 'pro' || profile?.subscriptionPlan === 'cohort'
        ? 'active'
        : rawTrialStatus === 'expired'
          ? 'expired'
          : 'trial';
  const hasUsedTrial = Boolean(profile?.hasUsedTrial || rawTrialStatus !== 'not_started');
  const extensionCount = Math.max(0, Number(profile?.trialExtensionCount ?? 0) || 0);
  const isAdminExtended = extensionCount > 0 || profile?.subscriptionLifecycle === 'ADMIN_EXTENDED';
  const startedAtMs = timestampToMillis(profile?.trialStartedAt);
  const rawExpiresAtMs = timestampToMillis(profile?.trialExpiresAt);

  // Never honor a non-extended student expiry beyond 72 hours after server trialStartedAt
  const expiresAtMs =
    isAdminExtended
      ? rawExpiresAtMs ?? (startedAtMs !== null ? startedAtMs + TRIAL_DURATION_MS : null)
      : startedAtMs !== null && rawExpiresAtMs !== null
        ? Math.min(rawExpiresAtMs, startedAtMs + TRIAL_DURATION_MS)
        : rawExpiresAtMs ?? (startedAtMs !== null ? startedAtMs + TRIAL_DURATION_MS : null);

  if (isTeacherOrAdmin || role === 'admin' || role === 'teacher') {
    return {
      state: 'staff',
      lifecycleState: 'CONVERTED_TO_PAID',
      trialStatus: rawTrialStatus,
      subscriptionStatus: 'active',
      hasUsedTrial,
      startedAtMs,
      expiresAtMs,
      startedAtLabel: formatTrialDate(startedAtMs, activeTimezone),
      expiresAtLabel: formatTrialDate(expiresAtMs, activeTimezone),
      activeTimezone,
      extensionCount,
      remainingMs: 0,
      progressPct: 0,
      isExpiringSoon: false,
      isExpired: false,
      hasPremiumAccess: true,
      countdownLabel: 'Unlimited Access',
      shortLabel: 'Active',
    };
  }

  if (profile?.subscriptionLifecycle === 'CANCELLED') {
    return {
      state: 'expired',
      lifecycleState: 'CANCELLED',
      trialStatus: 'expired',
      subscriptionStatus: 'expired',
      hasUsedTrial: true,
      startedAtMs,
      expiresAtMs,
      startedAtLabel: formatTrialDate(startedAtMs, activeTimezone),
      expiresAtLabel: formatTrialDate(expiresAtMs, activeTimezone),
      activeTimezone,
      extensionCount,
      remainingMs: 0,
      progressPct: 100,
      isExpiringSoon: false,
      isExpired: true,
      hasPremiumAccess: false,
      countdownLabel: 'Subscription Cancelled',
      shortLabel: 'Cancelled',
    };
  }

  if (
    profile?.subscriptionPlan === 'pro' ||
    profile?.subscriptionPlan === 'cohort' ||
    rawSubStatus === 'active' ||
    profile?.subscriptionLifecycle === 'CONVERTED_TO_PAID'
  ) {
    return {
      state: 'paid',
      lifecycleState: 'CONVERTED_TO_PAID',
      trialStatus: rawTrialStatus,
      subscriptionStatus: 'active',
      hasUsedTrial,
      startedAtMs,
      expiresAtMs,
      startedAtLabel: formatTrialDate(startedAtMs, activeTimezone),
      expiresAtLabel: formatTrialDate(expiresAtMs, activeTimezone),
      activeTimezone,
      extensionCount,
      remainingMs: 0,
      progressPct: 0,
      isExpiringSoon: false,
      isExpired: false,
      hasPremiumAccess: true,
      countdownLabel: 'Active Subscription',
      shortLabel: profile?.subscriptionPlan === 'cohort' ? 'Cohort' : 'Pro',
    };
  }

  if (
    rawTrialStatus === 'expired' ||
    rawSubStatus === 'expired' ||
    (expiresAtMs !== null && safeNow >= expiresAtMs) ||
    (hasUsedTrial && rawTrialStatus !== 'not_started' && expiresAtMs === null)
  ) {
    return {
      state: 'expired',
      lifecycleState: 'EXPIRED',
      trialStatus: 'expired',
      subscriptionStatus: 'expired',
      hasUsedTrial: true,
      startedAtMs,
      expiresAtMs,
      startedAtLabel: formatTrialDate(startedAtMs, activeTimezone),
      expiresAtLabel: formatTrialDate(expiresAtMs, activeTimezone),
      activeTimezone,
      extensionCount,
      remainingMs: 0,
      progressPct: 100,
      isExpiringSoon: false,
      isExpired: true,
      hasPremiumAccess: false,
      countdownLabel: 'Trial Expired',
      shortLabel: 'Expired',
    };
  }

  if (rawTrialStatus === 'active' && expiresAtMs !== null) {
    const remainingMs = Math.max(0, expiresAtMs - safeNow);
    const totalMs =
      startedAtMs !== null && expiresAtMs > startedAtMs
        ? Math.max(TRIAL_DURATION_MS, expiresAtMs - startedAtMs)
        : TRIAL_DURATION_MS;
    const elapsedMs = Math.max(0, totalMs - remainingMs);
    const progressPct = Math.min(100, Math.max(0, Math.round((elapsedMs / totalMs) * 100)));
    return {
      state: 'active',
      lifecycleState: isAdminExtended ? 'ADMIN_EXTENDED' : 'ACTIVE',
      trialStatus: 'active',
      subscriptionStatus: 'trial',
      hasUsedTrial: true,
      startedAtMs,
      expiresAtMs,
      startedAtLabel: formatTrialDate(startedAtMs, activeTimezone),
      expiresAtLabel: formatTrialDate(expiresAtMs, activeTimezone),
      activeTimezone,
      extensionCount,
      remainingMs,
      progressPct,
      isExpiringSoon: remainingMs <= TRIAL_WARNING_THRESHOLD_MS,
      isExpired: false,
      hasPremiumAccess: true,
      countdownLabel: formatTrialCountdown(remainingMs),
      shortLabel: formatShortCountdown(remainingMs),
    };
  }

  return {
    state: 'not_started',
    lifecycleState: 'NOT_STARTED',
    trialStatus: 'not_started',
    subscriptionStatus: 'trial',
    hasUsedTrial: false,
    startedAtMs: null,
    expiresAtMs: null,
    startedAtLabel: null,
    expiresAtLabel: null,
    activeTimezone,
    extensionCount: 0,
    remainingMs: TRIAL_DURATION_MS,
    progressPct: 0,
    isExpiringSoon: false,
    isExpired: false,
    hasPremiumAccess: true,
    countdownLabel: '3 Days Ready to Start',
    shortLabel: '3d trial ready',
  };
}
