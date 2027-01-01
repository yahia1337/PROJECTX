import {
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import {
  browserPopupRedirectResolver,
  createUserWithEmailAndPassword,
  getRedirectResult,
  onAuthStateChanged,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signInWithRedirect,
  signOut,
  updateProfile,
  User,
  UserCredential,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
} from 'firebase/firestore';
import {
  activeFirebaseConfig,
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
  todayDateString,
} from '../lib/firebase';
import {
  clearPendingOAuthReturn,
  consumePendingOAuthReturn,
  decideGoogleAuthStrategy,
  detectGoogleAuthEnvironment,
  extractFirebaseErrorCode,
  OAUTH_RETURN_STORAGE_KEY,
  PendingOAuthReturnState,
  savePendingOAuthReturn,
  shouldFallbackToRedirectOnPopupError,
} from '../lib/googleAuthFlow';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  CefrLevel,
  DEFAULT_PLATFORM_CONFIG,
  PlatformConfig,
  SubscriptionEntitlements,
  TrialActivationSource,
  TrialNotificationItem,
  UserProfile,
} from '../types/fluentra';
import { safeExternalUrl, sanitizeText } from '../lib/sanitize';
import { authFetch, clearCsrfToken } from '../lib/authFetch';
import { categoryService } from '../lib/categoryService';
import { clearAllFirestoreCache } from '../lib/firestoreCache';
import {
  computeTrialInfo,
  detectDeviceTimezone,
  isValidIanaTimezone,
  TRIAL_DURATION_MS,
  TrialInfo,
} from '../lib/trial';

export interface ServerSubscriptionSnapshot {
  subscriptionPlan?: 'free' | 'pro' | 'cohort';
  trialStatus?: 'not_started' | 'active' | 'expired';
  subscriptionStatus?: 'trial' | 'expired' | 'active';
  hasUsedTrial?: boolean;
  trialStartedAtMs?: number | null;
  trialExpiresAtMs?: number | null;
  lifecycleState?: UserProfile['subscriptionLifecycle'];
  billing?: {
    provider?: string | null;
    customerId?: string | null;
    subscriptionId?: string | null;
    currentPeriodEnd?: string | null;
    status?: string | null;
  };
  trial?: {
    conversionAt?: string | null;
    extensionCount?: number;
  };
  serverNowMs?: number;
}

export type GoogleSignInOutcome = { method: 'popup' | 'redirect' };

let sharedRedirectResultPromise: Promise<UserCredential | null> | null = null;
function getSharedRedirectResult(): Promise<UserCredential | null> {
  if (!sharedRedirectResultPromise) {
    sharedRedirectResultPromise = getRedirectResult(auth, browserPopupRedirectResolver);
  }
  return sharedRedirectResultPromise;
}

function safeOAuthReturnStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    const s = window.sessionStorage;
    const probeKey = '__fluentra_oauth_probe__';
    s.setItem(probeKey, '1');
    const ok = s.getItem(probeKey) === '1';
    s.removeItem(probeKey);
    if (ok) return s;
  } catch {
    // Fall back to localStorage (protected by 10-minute TTL and one-time consumption)
  }
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function withTimeout<T>(promise: Promise<T>, ms: number, fallback: T): Promise<T> {
  return new Promise<T>((resolve) => {
    let settled = false;
    const timer = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        resolve(fallback);
      }
    }, ms);
    promise.then(
      (value) => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          resolve(value);
        }
      },
      () => {
        if (!settled) {
          settled = true;
          window.clearTimeout(timer);
          resolve(fallback);
        }
      }
    );
  });
}

function hasPendingOAuthRedirect(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const storage = safeOAuthReturnStorage();
    if (storage?.getItem(OAUTH_RETURN_STORAGE_KEY)) {
      return true;
    }
  } catch {
    // Ignore storage access restrictions on private/in-app mobile browsers
  }
  try {
    const combined = `${window.location.search || ''}&${window.location.hash || ''}`;
    if (
      combined.includes('__firebase_request_key') ||
      /[?&#](code|state|authType|eventId)=/i.test(combined)
    ) {
      return true;
    }
    const ref = document.referrer || '';
    if (ref.includes('accounts.google.com') || ref.includes('firebaseapp.com')) {
      return true;
    }
  } catch {
    // ignore
  }
  return false;
}

interface AuthContextValue {
  user: User | null;
  profile: UserProfile | null;
  platformConfig: PlatformConfig;
  authReady: boolean;
  authResolved: boolean;
  loadingProfile: boolean;
  isAdmin: boolean;
  isTeacher: boolean;
  isVerified: boolean;
  isOnline: boolean;
  serverNowMs: number;
  trialInfo: TrialInfo;
  trialJustStarted: boolean;
  trialNotifications: TrialNotificationItem[];
  entitlements: SubscriptionEntitlements | null;
  billingPeriodEnd: string | null;
  redirectAuthError: unknown | null;
  pendingOAuthReturn: PendingOAuthReturnState | null;
  clearRedirectAuthError: () => void;
  consumeOAuthReturn: () => PendingOAuthReturnState | null;
  signInGoogle: () => Promise<GoogleSignInOutcome>;
  signInEmail: (email: string, password: string) => Promise<void>;
  registerEmail: (name: string, email: string, password: string, level: CefrLevel) => Promise<void>;
  sendResetEmail: (email: string) => Promise<void>;
  resendVerification: () => Promise<void>;
  refreshUserVerification: () => Promise<boolean>;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  updateLocalAndRemoteProfile: (patch: Partial<UserProfile>) => Promise<void>;
  updateTimezonePreference: (preferred: string, autoSync: boolean) => Promise<void>;
  refreshPlatformConfig: () => Promise<void>;
  activateTrialIfNeeded: (source?: TrialActivationSource) => Promise<void>;
  verifyCheckoutSession: (sessionId: string) => Promise<{ ok: boolean; error?: string; paymentStatus?: string }>;
  applyServerSnapshot: (snapshot: ServerSubscriptionSnapshot, nextEntitlements?: SubscriptionEntitlements) => void;
  dismissTrialWelcome: () => void;
  dismissTrialNotification: (id: string) => void;
  syncServerTime: () => Promise<number>;
}

const VALID_CEFR = new Set<CefrLevel>(['A1', 'A2', 'B1', 'B2', 'C1']);

function finiteInt(val: unknown, fallback: number, min: number, max: number): number {
  const num = Number(val);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, Math.round(num)));
}

function normalizeLoadedProfile(raw: Record<string, unknown>, firebaseUser: User, isBootstrapped: boolean): UserProfile {
  const rawRole = raw.role;
  const role: UserProfile['role'] =
    rawRole === 'admin' || rawRole === 'teacher' || rawRole === 'student'
      ? rawRole
      : isBootstrapped
        ? 'admin'
        : 'student';

  const rawPlan = raw.subscriptionPlan;
  const subscriptionPlan: UserProfile['subscriptionPlan'] =
    rawPlan === 'free' || rawPlan === 'pro' || rawPlan === 'cohort' ? rawPlan : 'free';

  const rawLevel = raw.cefrLevel as CefrLevel;
  const cefrLevel: CefrLevel = VALID_CEFR.has(rawLevel) ? rawLevel : 'B1';

  const displayName =
    sanitizeText(
      typeof raw.displayName === 'string' && raw.displayName.trim()
        ? raw.displayName
        : firebaseUser.displayName || firebaseUser.email?.split('@')[0] || 'Learner',
      80
    ) || 'Learner';

  const email =
    sanitizeText(
      typeof raw.email === 'string' && raw.email.trim() ? raw.email : firebaseUser.email || '',
      160
    ) || 'learner@fluentra.app';

  const rawTrialStatus = raw.trialStatus;
  const trialStatus: UserProfile['trialStatus'] =
    rawTrialStatus === 'not_started' || rawTrialStatus === 'active' || rawTrialStatus === 'expired'
      ? rawTrialStatus
      : 'not_started';

  const rawSubStatus = raw.subscriptionStatus;
  const subscriptionStatus: UserProfile['subscriptionStatus'] =
    rawSubStatus === 'trial' || rawSubStatus === 'expired' || rawSubStatus === 'active'
      ? rawSubStatus
      : subscriptionPlan === 'pro' || subscriptionPlan === 'cohort'
        ? 'active'
        : trialStatus === 'expired'
          ? 'expired'
          : 'trial';

  const hasUsedTrial = Boolean(raw.hasUsedTrial === true || trialStatus !== 'not_started');

  return {
    uid: typeof raw.uid === 'string' && raw.uid.trim() ? raw.uid : firebaseUser.uid,
    displayName,
    email,
    avatarUrl: safeExternalUrl(typeof raw.avatarUrl === 'string' ? raw.avatarUrl : firebaseUser.photoURL, '').slice(0, 500),
    role,
    cefrLevel,
    ...(typeof raw.assignedTeacherId === 'string' && raw.assignedTeacherId ? { assignedTeacherId: raw.assignedTeacherId } : {}),
    dailyGoalMinutes: finiteInt(raw.dailyGoalMinutes, 20, 5, 180),
    xp: finiteInt(raw.xp, 0, 0, 10000000),
    streakDays: finiteInt(raw.streakDays, 1, 0, 36500),
    lastActiveDate: typeof raw.lastActiveDate === 'string' ? raw.lastActiveDate.slice(0, 20) : todayDateString(),
    completedLessonsCount: finiteInt(raw.completedLessonsCount, 0, 0, 10000),
    vocabularyLearnedCount: finiteInt(raw.vocabularyLearnedCount, 0, 0, 100000),
    speakingSessionsCount: finiteInt(raw.speakingSessionsCount, 0, 0, 100000),
    speakingMinutesToday: finiteInt(raw.speakingMinutesToday, 0, 0, 1440),
    speakingSecondsToday: finiteInt(raw.speakingSecondsToday, 0, 0, 86400),
    speakingMinutesDate: typeof raw.speakingMinutesDate === 'string' ? raw.speakingMinutesDate.slice(0, 20) : todayDateString(),
    avgQuizScore: finiteInt(raw.avgQuizScore, 0, 0, 100),
    grammarAccuracy: finiteInt(raw.grammarAccuracy, 0, 0, 100),
    pronunciationScore: finiteInt(raw.pronunciationScore, 0, 0, 100),
    fluencyScore: finiteInt(raw.fluencyScore, 0, 0, 100),
    vocabularyScore: finiteInt(raw.vocabularyScore, 0, 0, 100),
    comprehensionScore: finiteInt(raw.comprehensionScore, 0, 0, 100),
    readingScore: finiteInt(raw.readingScore, 0, 0, 100),
    writingScore: finiteInt(raw.writingScore, 0, 0, 100),
    subscriptionPlan,
    trialStatus,
    trialStartedAt: raw.trialStartedAt ?? null,
    trialExpiresAt: raw.trialExpiresAt ?? null,
    subscriptionStatus,
    hasUsedTrial,
    trialActivationSource:
      typeof raw.trialActivationSource === 'string'
        ? (raw.trialActivationSource as TrialActivationSource)
        : null,
    trialExtensionCount: finiteInt(raw.trialExtensionCount, 0, 0, 100),
    trialLastExtendedAt: raw.trialLastExtendedAt ?? null,
    trialLastExtendedBy: typeof raw.trialLastExtendedBy === 'string' ? raw.trialLastExtendedBy : null,
    subscriptionConvertedAt: raw.subscriptionConvertedAt ?? null,
    billingProvider: typeof raw.billingProvider === 'string' ? raw.billingProvider : null,
    billingStatus: typeof raw.billingStatus === 'string' ? raw.billingStatus : null,
    stripeCustomerId: typeof raw.stripeCustomerId === 'string' ? raw.stripeCustomerId : null,
    stripeSubscriptionId: typeof raw.stripeSubscriptionId === 'string' ? raw.stripeSubscriptionId : null,
    subscriptionLifecycle:
      raw.subscriptionLifecycle === 'NOT_STARTED' ||
      raw.subscriptionLifecycle === 'ACTIVE' ||
      raw.subscriptionLifecycle === 'EXPIRED' ||
      raw.subscriptionLifecycle === 'CONVERTED_TO_PAID' ||
      raw.subscriptionLifecycle === 'CANCELLED' ||
      raw.subscriptionLifecycle === 'ADMIN_EXTENDED'
        ? raw.subscriptionLifecycle
        : null,
    ...(raw.timezone && typeof raw.timezone === 'object'
      ? (() => {
          const tzObj = raw.timezone as { detected?: unknown; preferred?: unknown; autoSync?: unknown };
          const fallbackTz = detectDeviceTimezone();
          const detected = isValidIanaTimezone(tzObj.detected) ? tzObj.detected : fallbackTz;
          const preferred = isValidIanaTimezone(tzObj.preferred) ? tzObj.preferred : detected;
          const autoSync = tzObj.autoSync !== false;
          return { timezone: { detected, preferred, autoSync } };
        })()
      : {}),
    bio: sanitizeText(typeof raw.bio === 'string' ? raw.bio : '', 300),
    createdAt: raw.createdAt,
    updatedAt: raw.updatedAt,
  };
}

function buildSafeProfilePatch(patch: Partial<UserProfile>, base: UserProfile): Record<string, unknown> {
  const safePatch: Record<string, unknown> = {};

  if (patch.displayName !== undefined) {
    const clean = sanitizeText(patch.displayName, 80);
    if (clean) safePatch.displayName = clean;
  }
  if (patch.bio !== undefined) {
    safePatch.bio = sanitizeText(patch.bio, 300);
  }
  if (patch.avatarUrl !== undefined) {
    safePatch.avatarUrl = safeExternalUrl(patch.avatarUrl, '').slice(0, 500);
  }
  if (patch.cefrLevel !== undefined && VALID_CEFR.has(patch.cefrLevel)) {
    safePatch.cefrLevel = patch.cefrLevel;
  }
  if (patch.dailyGoalMinutes !== undefined && Number.isFinite(Number(patch.dailyGoalMinutes))) {
    safePatch.dailyGoalMinutes = finiteInt(patch.dailyGoalMinutes, 20, 5, 180);
  }
  if (patch.lastActiveDate !== undefined && typeof patch.lastActiveDate === 'string') {
    safePatch.lastActiveDate = patch.lastActiveDate.slice(0, 20);
  }
  if (patch.xp !== undefined && Number.isFinite(Number(patch.xp))) {
    const baseXp = finiteInt(base.xp, 0, 0, 10000000);
    const targetXp = Math.round(Number(patch.xp));
    safePatch.xp = Math.min(10000000, Math.max(baseXp, Math.min(baseXp + 2500, targetXp)));
  }
  if (patch.streakDays !== undefined && Number.isFinite(Number(patch.streakDays))) {
    const baseStreak = finiteInt(base.streakDays, 0, 0, 36500);
    const targetStreak = Math.round(Number(patch.streakDays));
    safePatch.streakDays = Math.min(36500, Math.max(baseStreak, Math.min(baseStreak + 1, targetStreak)));
  }
  if (patch.completedLessonsCount !== undefined && Number.isFinite(Number(patch.completedLessonsCount))) {
    const baseCount = finiteInt(base.completedLessonsCount, 0, 0, 10000);
    const targetCount = Math.round(Number(patch.completedLessonsCount));
    safePatch.completedLessonsCount = Math.min(10000, Math.max(baseCount, Math.min(baseCount + 1, targetCount)));
  }
  if (patch.speakingSessionsCount !== undefined && Number.isFinite(Number(patch.speakingSessionsCount))) {
    const baseCount = finiteInt(base.speakingSessionsCount, 0, 0, 100000);
    const targetCount = Math.round(Number(patch.speakingSessionsCount));
    safePatch.speakingSessionsCount = Math.min(100000, Math.max(baseCount, Math.min(baseCount + 1, targetCount)));
  }
  if (patch.vocabularyLearnedCount !== undefined && Number.isFinite(Number(patch.vocabularyLearnedCount))) {
    const baseCount = finiteInt(base.vocabularyLearnedCount, 0, 0, 100000);
    const targetCount = Math.round(Number(patch.vocabularyLearnedCount));
    safePatch.vocabularyLearnedCount = Math.min(100000, Math.max(baseCount, Math.min(baseCount + 50, targetCount)));
  }

  const nextDate =
    patch.speakingMinutesDate !== undefined && typeof patch.speakingMinutesDate === 'string'
      ? patch.speakingMinutesDate.slice(0, 20)
      : base.speakingMinutesDate;
  if (patch.speakingMinutesDate !== undefined && typeof patch.speakingMinutesDate === 'string') {
    safePatch.speakingMinutesDate = nextDate;
  }

  const sameSpeakingDay = Boolean(nextDate && base.speakingMinutesDate && nextDate === base.speakingMinutesDate);
  if (patch.speakingSecondsToday !== undefined && Number.isFinite(Number(patch.speakingSecondsToday))) {
    const minSec = sameSpeakingDay && base.speakingSecondsToday !== undefined ? finiteInt(base.speakingSecondsToday, 0, 0, 86400) : 0;
    safePatch.speakingSecondsToday = Math.max(minSec, finiteInt(patch.speakingSecondsToday, minSec, 0, 86400));
  }
  if (patch.speakingMinutesToday !== undefined && Number.isFinite(Number(patch.speakingMinutesToday))) {
    const minMin = sameSpeakingDay && base.speakingMinutesToday !== undefined ? finiteInt(base.speakingMinutesToday, 0, 0, 1440) : 0;
    safePatch.speakingMinutesToday = Math.max(minMin, finiteInt(patch.speakingMinutesToday, minMin, 0, 1440));
  }

  const scoreKeys: Array<
    | 'avgQuizScore'
    | 'grammarAccuracy'
    | 'pronunciationScore'
    | 'fluencyScore'
    | 'vocabularyScore'
    | 'comprehensionScore'
    | 'readingScore'
    | 'writingScore'
  > = [
    'avgQuizScore',
    'grammarAccuracy',
    'pronunciationScore',
    'fluencyScore',
    'vocabularyScore',
    'comprehensionScore',
    'readingScore',
    'writingScore',
  ];
  for (const key of scoreKeys) {
    if (patch[key] !== undefined && Number.isFinite(Number(patch[key]))) {
      safePatch[key] = finiteInt(patch[key], 0, 0, 100);
    }
  }
  if (patch.timezone && typeof patch.timezone === 'object') {
    const fallbackTz = detectDeviceTimezone();
    const detected = isValidIanaTimezone(patch.timezone.detected) ? patch.timezone.detected : fallbackTz;
    const preferred = isValidIanaTimezone(patch.timezone.preferred) ? patch.timezone.preferred : detected;
    safePatch.timezone = {
      detected,
      preferred,
      autoSync: patch.timezone.autoSync !== false,
    };
  }

  return safePatch;
}

const ALLOWED_USER_PROFILE_KEYS = new Set<string>([
  'uid', 'displayName', 'email', 'avatarUrl', 'role', 'cefrLevel',
  'assignedTeacherId', 'dailyGoalMinutes', 'xp', 'streakDays', 'lastActiveDate',
  'completedLessonsCount', 'vocabularyLearnedCount', 'speakingSessionsCount',
  'speakingMinutesToday', 'speakingSecondsToday', 'speakingMinutesDate',
  'avgQuizScore', 'grammarAccuracy', 'pronunciationScore', 'fluencyScore',
  'vocabularyScore', 'comprehensionScore', 'readingScore', 'writingScore',
  'subscriptionPlan', 'trialStatus', 'trialStartedAt', 'trialExpiresAt',
  'subscriptionStatus', 'hasUsedTrial', 'trialActivationSource',
  'trialExtensionCount', 'trialLastExtendedAt', 'trialLastExtendedBy',
  'subscriptionConvertedAt', 'billingProvider', 'billingStatus',
  'stripeCustomerId', 'stripeSubscriptionId',
  'subscriptionLifecycle', 'timezone', 'bio', 'createdAt', 'updatedAt',
]);

function buildLegacyRepairPatch(
  raw: Record<string, unknown>,
  base: UserProfile,
  firebaseUser: User,
  existingPatch: Record<string, unknown> = {}
): Record<string, unknown> {
  const repair: Record<string, unknown> = {};

  if (typeof raw.uid !== 'string' || !raw.uid || !/^[a-zA-Z0-9_-]{1,128}$/.test(raw.uid)) {
    repair.uid = firebaseUser.uid;
  }
  if (typeof raw.email !== 'string' || raw.email.length < 3 || raw.email.length > 160) {
    repair.email = firebaseUser.email || base.email;
  }
  if (typeof raw.displayName !== 'string' || raw.displayName.trim().length < 1 || raw.displayName.length > 80) {
    repair.displayName = base.displayName;
  }
  if (raw.role !== 'student' && raw.role !== 'teacher' && raw.role !== 'admin') {
    repair.role = base.role;
  }
  if (raw.subscriptionPlan !== 'free' && raw.subscriptionPlan !== 'pro' && raw.subscriptionPlan !== 'cohort') {
    repair.subscriptionPlan = base.subscriptionPlan;
  }
  if (!VALID_CEFR.has(raw.cefrLevel as CefrLevel)) {
    repair.cefrLevel = base.cefrLevel;
  }
  if (raw.dailyGoalMinutes === undefined || raw.dailyGoalMinutes === null || typeof raw.dailyGoalMinutes !== 'number' || !Number.isInteger(raw.dailyGoalMinutes) || raw.dailyGoalMinutes < 5 || raw.dailyGoalMinutes > 180) {
    repair.dailyGoalMinutes = base.dailyGoalMinutes;
  }
  if (raw.xp === undefined || raw.xp === null || typeof raw.xp !== 'number' || !Number.isInteger(raw.xp) || raw.xp < 0 || raw.xp > 10000000) {
    repair.xp = existingPatch.xp ?? base.xp;
  }
  if (raw.streakDays === undefined || raw.streakDays === null || typeof raw.streakDays !== 'number' || !Number.isInteger(raw.streakDays) || raw.streakDays < 0 || raw.streakDays > 36500) {
    repair.streakDays = existingPatch.streakDays ?? base.streakDays;
  }
  if (raw.createdAt === undefined || raw.createdAt === null) {
    repair.createdAt = serverTimestamp();
  }
  if (raw.avatarUrl === null || (raw.avatarUrl !== undefined && (typeof raw.avatarUrl !== 'string' || raw.avatarUrl.length > 500))) {
    repair.avatarUrl = base.avatarUrl || '';
  }
  if (raw.bio === null || (raw.bio !== undefined && (typeof raw.bio !== 'string' || raw.bio.length > 300))) {
    repair.bio = '';
  }
  if (raw.lastActiveDate !== undefined && raw.lastActiveDate !== null && (typeof raw.lastActiveDate !== 'string' || raw.lastActiveDate.length > 20)) {
    repair.lastActiveDate = base.lastActiveDate || todayDateString();
  }
  if (raw.speakingMinutesDate !== undefined && raw.speakingMinutesDate !== null && (typeof raw.speakingMinutesDate !== 'string' || raw.speakingMinutesDate.length > 20)) {
    repair.speakingMinutesDate = base.speakingMinutesDate || todayDateString();
  }

  const optionalRanges: Array<[keyof UserProfile, number, number]> = [
    ['completedLessonsCount', 0, 10000],
    ['vocabularyLearnedCount', 0, 100000],
    ['speakingSessionsCount', 0, 100000],
    ['speakingMinutesToday', 0, 1440],
    ['speakingSecondsToday', 0, 86400],
    ['avgQuizScore', 0, 100],
    ['grammarAccuracy', 0, 100],
    ['pronunciationScore', 0, 100],
    ['fluencyScore', 0, 100],
    ['vocabularyScore', 0, 100],
    ['comprehensionScore', 0, 100],
    ['readingScore', 0, 100],
    ['writingScore', 0, 100],
  ];
  for (const [key, min, max] of optionalRanges) {
    const val = raw[key as string];
    if (val !== undefined && val !== null && (typeof val !== 'number' || !Number.isFinite(val) || val < min || val > max)) {
      repair[key as string] = existingPatch[key as string] ?? finiteInt(val, min, min, max);
    }
  }

  return repair;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [platformConfig, setPlatformConfig] = useState<PlatformConfig>(DEFAULT_PLATFORM_CONFIG);
  const [authReady, setAuthReady] = useState(false);
  const [authResolved, setAuthResolved] = useState(false);
  const [loadingProfile, setLoadingProfile] = useState(false);
  const [isAdminFlag, setIsAdminFlag] = useState(false);
  const [isTeacherFlag, setIsTeacherFlag] = useState(false);
  const [isOnline, setIsOnline] = useState(() => (typeof navigator !== 'undefined' ? navigator.onLine : true));
  const [serverOffsetMs, setServerOffsetMs] = useState(0);
  const [serverNowMs, setServerNowMs] = useState(() => Date.now());
  const [trialJustStarted, setTrialJustStarted] = useState(false);
  const [trialNotifications, setTrialNotifications] = useState<TrialNotificationItem[]>([]);
  const [entitlements, setEntitlements] = useState<SubscriptionEntitlements | null>(null);
  const [billingPeriodEnd, setBillingPeriodEnd] = useState<string | null>(null);
  const [dismissedNotifIds, setDismissedNotifIds] = useState<Set<string>>(() => {
    try {
      const raw = window.localStorage.getItem('fluentra_dismissed_trial_notifs');
      if (!raw) return new Set<string>();
      const parsed: unknown = JSON.parse(raw);
      return Array.isArray(parsed)
        ? new Set(parsed.filter((item): item is string => typeof item === 'string'))
        : new Set<string>();
    } catch {
      return new Set<string>();
    }
  });

  const [redirectAuthError, setRedirectAuthError] = useState<unknown | null>(null);
  const [pendingOAuthReturn, setPendingOAuthReturn] = useState<PendingOAuthReturnState | null>(null);
  const profileRef = useRef<UserProfile | null>(null);
  const remoteDocExistsRef = useRef<boolean>(false);
  const serverOffsetRef = useRef<number>(0);
  const activatingTrialRef = useRef<boolean>(false);
  const expiringTrialRef = useRef<boolean>(false);
  const authActivationSourceRef = useRef<TrialActivationSource>('auth_login');
  const dismissedNotifIdsRef = useRef<Set<string>>(dismissedNotifIds);
  const googleSignInInFlightRef = useRef<Promise<GoogleSignInOutcome> | null>(null);

  useEffect(() => {
    dismissedNotifIdsRef.current = dismissedNotifIds;
  }, [dismissedNotifIds]);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  const updateProfileState = useCallback((next: UserProfile | null) => {
    profileRef.current = next;
    setProfile(next);
  }, []);

  const applyServerSnapshot = useCallback(
    (snapshot: ServerSubscriptionSnapshot, nextEntitlements?: SubscriptionEntitlements) => {
      if (nextEntitlements) {
        setEntitlements(nextEntitlements);
      }
      if (snapshot.serverNowMs && Number.isFinite(snapshot.serverNowMs)) {
        setServerNowMs(snapshot.serverNowMs);
      }
      if (snapshot.billing?.currentPeriodEnd !== undefined) {
        setBillingPeriodEnd(snapshot.billing.currentPeriodEnd ?? null);
      }
      if (snapshot.billing?.status === 'staff_exempt') {
        return;
      }
      const cur = profileRef.current;
      if (!cur || cur.role === 'admin' || cur.role === 'teacher') return;

      const nextPlan = snapshot.subscriptionPlan ?? cur.subscriptionPlan;
      const nextSubStatus = snapshot.subscriptionStatus ?? cur.subscriptionStatus;
      const nextTrialStatus = snapshot.trialStatus ?? cur.trialStatus;
      const nextLifecycle = snapshot.lifecycleState ?? cur.subscriptionLifecycle;
      const nextCustomerId = snapshot.billing?.customerId ?? cur.stripeCustomerId ?? null;
      const nextSubId = snapshot.billing?.subscriptionId ?? cur.stripeSubscriptionId ?? null;
      const nextProvider = snapshot.billing?.provider ?? cur.billingProvider ?? null;
      const nextBillingStatus = snapshot.billing?.status ?? cur.billingStatus ?? null;
      const nextStartedAt =
        snapshot.trialStartedAtMs !== undefined && snapshot.trialStartedAtMs !== null
          ? snapshot.trialStartedAtMs
          : cur.trialStartedAt;
      const nextExpiresAt =
        snapshot.trialExpiresAtMs !== undefined && snapshot.trialExpiresAtMs !== null
          ? snapshot.trialExpiresAtMs
          : cur.trialExpiresAt;
      const nextExtCount =
        snapshot.trial?.extensionCount !== undefined
          ? snapshot.trial.extensionCount
          : cur.trialExtensionCount;

      updateProfileState({
        ...cur,
        subscriptionPlan: nextPlan,
        subscriptionStatus: nextSubStatus,
        trialStatus: nextTrialStatus,
        hasUsedTrial: snapshot.hasUsedTrial ?? cur.hasUsedTrial,
        trialStartedAt: nextStartedAt,
        trialExpiresAt: nextExpiresAt,
        trialExtensionCount: nextExtCount,
        subscriptionLifecycle: nextLifecycle,
        billingProvider: nextProvider,
        billingStatus: nextBillingStatus,
        stripeCustomerId: nextCustomerId,
        stripeSubscriptionId: nextSubId,
        subscriptionConvertedAt: snapshot.trial?.conversionAt ?? cur.subscriptionConvertedAt,
      });
    },
    [updateProfileState]
  );

  const syncServerTime = useCallback(async (): Promise<number> => {
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? window.setTimeout(() => controller.abort(), 5_000) : null;
    try {
      const before = Date.now();
      const res = await fetch('/api/time', {
        cache: 'no-store',
        ...(controller ? { signal: controller.signal } : {}),
      });
      if (!res.ok) {
        return Date.now() + serverOffsetRef.current;
      }
      const after = Date.now();
      const data = (await res.json()) as { serverNowMs?: unknown };
      const srv = Number(data.serverNowMs);
      if (Number.isFinite(srv) && srv > 0) {
        const midpoint = Math.round((before + after) / 2);
        const offset = srv - midpoint;
        serverOffsetRef.current = offset;
        setServerOffsetMs(offset);
        setServerNowMs(srv);
        return srv;
      }
    } catch {
      // Keep last known server clock offset
    } finally {
      if (timer !== null) window.clearTimeout(timer);
    }
    const fallback = Date.now() + serverOffsetRef.current;
    setServerNowMs(fallback);
    return fallback;
  }, []);

  const refreshPlatformConfig = useCallback(async () => {
    try {
      const snap = await getDoc(doc(db, 'platformConfig', 'settings'));
      if (snap.exists()) {
        const d = snap.data();
        setPlatformConfig({
          dailySpeakingLimitMinutes: Number(d.dailySpeakingLimitMinutes ?? 15),
          dailySpeakingLimitSessions: Number(d.dailySpeakingLimitSessions ?? 12),
          allowNewSignups: Boolean(d.allowNewSignups ?? true),
          starterPriceMonthly: Number(d.starterPriceMonthly ?? 0),
          proPriceMonthly: Number(d.proPriceMonthly ?? 19),
          cohortPriceMonthly: Number(d.cohortPriceMonthly ?? 49),
          announcementBanner: String(d.announcementBanner ?? ''),
          updatedBy: String(d.updatedBy ?? 'system'),
          updatedAt: d.updatedAt,
        });
      }
    } catch {
      // Fall back silently to defaults before admin saves platform config
    }
  }, []);

  const loadProfileAndRoles = useCallback(
    async (firebaseUser: User, preferredLevel?: CefrLevel) => {
      setLoadingProfile(true);
      try {
        const isBootstrapped =
          firebaseUser.emailVerified &&
          firebaseUser.email?.toLowerCase() === BOOTSTRAPPED_ADMIN_EMAIL.toLowerCase();

        let adminStatus = isBootstrapped;
        let teacherStatus = isBootstrapped;

        const userRef = doc(db, 'users', firebaseUser.uid);

        // Fetch role allowlists and user profile in parallel to halve sign-in DB latency
        const [roleResults, snap] = await Promise.all([
          firebaseUser.emailVerified
            ? Promise.all([
                getDoc(doc(db, 'admins', firebaseUser.uid)).catch(() => null),
                getDoc(doc(db, 'teachers', firebaseUser.uid)).catch(() => null),
              ])
            : Promise.resolve<[null, null]>([null, null]),
          getDoc(userRef),
        ]);

        const [adminSnap, teacherSnap] = roleResults;
        if (adminSnap?.exists()) adminStatus = true;
        if (teacherSnap?.exists() || adminStatus) teacherStatus = true;

        setIsAdminFlag(adminStatus);
        setIsTeacherFlag(teacherStatus);

        if (snap.exists()) {
          remoteDocExistsRef.current = true;
          const raw = snap.data() as Record<string, unknown>;
          const normalized = normalizeLoadedProfile(raw, firebaseUser, isBootstrapped);
          if (normalized.role === 'admin' && firebaseUser.emailVerified) setIsAdminFlag(true);
          if ((normalized.role === 'teacher' || normalized.role === 'admin') && firebaseUser.emailVerified) {
            setIsTeacherFlag(true);
          }

          // Combine legacy schema repair and trial-field backfill into a single atomic updateDoc write
          if (firebaseUser.emailVerified) {
            const repairPatch = buildLegacyRepairPatch(raw, normalized, firebaseUser);
            const missingTrialFields =
              !('hasUsedTrial' in raw) &&
              !('trialStartedAt' in raw) &&
              !('trialStatus' in raw);
            if (missingTrialFields) {
              repairPatch.trialStatus = 'not_started';
              repairPatch.trialStartedAt = null;
              repairPatch.trialExpiresAt = null;
              repairPatch.subscriptionStatus =
                normalized.subscriptionPlan === 'pro' || normalized.subscriptionPlan === 'cohort'
                  ? 'active'
                  : 'trial';
              repairPatch.hasUsedTrial = false;
            }
            if (Object.keys(repairPatch).length > 0) {
              repairPatch.updatedAt = serverTimestamp();
              try {
                await updateDoc(userRef, repairPatch);
              } catch (repairErr) {
                console.warn('Could not backfill legacy profile fields:', repairErr);
              }
            }
          }

          updateProfileState(normalized);
        } else {
          remoteDocExistsRef.current = false;
          const detectedTz = detectDeviceTimezone();
          const initialProfile: UserProfile = {
            uid: firebaseUser.uid,
            displayName:
              sanitizeText(firebaseUser.displayName || firebaseUser.email?.split('@')[0] || 'Learner', 80) || 'Learner',
            email: sanitizeText(firebaseUser.email || '', 160) || 'learner@fluentra.app',
            avatarUrl: safeExternalUrl(firebaseUser.photoURL, '').slice(0, 500),
            role: isBootstrapped ? 'admin' : 'student',
            cefrLevel: preferredLevel || 'B1',
            dailyGoalMinutes: 20,
            xp: 0,
            streakDays: 1,
            lastActiveDate: todayDateString(),
            completedLessonsCount: 0,
            vocabularyLearnedCount: 0,
            speakingSessionsCount: 0,
            speakingMinutesToday: 0,
            speakingSecondsToday: 0,
            speakingMinutesDate: todayDateString(),
            avgQuizScore: 0,
            grammarAccuracy: 0,
            pronunciationScore: 0,
            fluencyScore: 0,
            vocabularyScore: 0,
            comprehensionScore: 0,
            readingScore: 0,
            writingScore: 0,
            subscriptionPlan: 'free',
            trialStatus: 'not_started',
            trialStartedAt: null,
            trialExpiresAt: null,
            subscriptionStatus: 'trial',
            hasUsedTrial: false,
            timezone: {
              detected: detectedTz,
              preferred: detectedTz,
              autoSync: true,
            },
            bio: '',
          };

          if (firebaseUser.emailVerified) {
            try {
              await setDoc(userRef, {
                ...initialProfile,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
              remoteDocExistsRef.current = true;
            } catch (err) {
              handleFirestoreError(err, OperationType.CREATE, `users/${firebaseUser.uid}`);
            }
          }
          updateProfileState(initialProfile);
        }

        // Load backend entitlements, sync timezone, and auto-activate eligible free trial upon verified authentication
        if (firebaseUser.emailVerified) {
          const loadedProfile = profileRef.current;
          const detectedTz = detectDeviceTimezone();
          if (
            loadedProfile &&
            (loadedProfile.timezone?.autoSync ?? true) &&
            (loadedProfile.timezone?.detected !== detectedTz || loadedProfile.timezone?.preferred !== detectedTz)
          ) {
            const nextTz = { detected: detectedTz, preferred: detectedTz, autoSync: true };
            updateProfileState({ ...loadedProfile, timezone: nextTz });
            void updateDoc(doc(db, 'users', firebaseUser.uid), {
              timezone: nextTz,
              updatedAt: serverTimestamp(),
            }).catch(() => null);
          }

          // Automatically activate 72h free trial on first successful verified authentication
          const shouldAutoActivate =
            loadedProfile &&
            !adminStatus &&
            !teacherStatus &&
            loadedProfile.role === 'student' &&
            loadedProfile.subscriptionPlan === 'free' &&
            loadedProfile.subscriptionStatus !== 'active' &&
            !loadedProfile.hasUsedTrial &&
            loadedProfile.trialStatus === 'not_started';

          if (shouldAutoActivate && !activatingTrialRef.current) {
            const source = authActivationSourceRef.current || 'auth_login';
            activatingTrialRef.current = true;
            try {
              const res = await authFetch('/api/trial/activate', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ source }),
              });
              let activatedNowByApi = false;
              let handledByApi = false;
              if (res.ok) {
                const payload = (await res.json().catch(() => ({}))) as {
                  activatedNow?: boolean;
                  reason?: string;
                  entitlements?: SubscriptionEntitlements;
                  notifications?: TrialNotificationItem[];
                };
                if (payload.entitlements) setEntitlements(payload.entitlements);
                if (Array.isArray(payload.notifications)) {
                  setTrialNotifications(
                    payload.notifications.filter((n) => !dismissedNotifIdsRef.current.has(n.id))
                  );
                }
                if (payload.activatedNow) {
                  handledByApi = true;
                  activatedNowByApi = true;
                  setTrialJustStarted(true);
                } else if (
                  payload.reason &&
                  payload.reason !== 'profile_unavailable' &&
                  payload.reason !== 'activation_failed' &&
                  payload.reason !== 'profile_not_initialized'
                ) {
                  handledByApi = true;
                }
              }

              const shouldConfirmDoc = !handledByApi || activatedNowByApi;
              if (!handledByApi) {
                const freshServerNowMs = await syncServerTime();
                const expiresAtTs = Timestamp.fromMillis(freshServerNowMs + TRIAL_DURATION_MS - 60_000);
                await updateDoc(doc(db, 'users', firebaseUser.uid), {
                  trialStatus: 'active',
                  trialStartedAt: serverTimestamp(),
                  trialExpiresAt: expiresAtTs,
                  subscriptionStatus: 'trial',
                  hasUsedTrial: true,
                  updatedAt: serverTimestamp(),
                });
                setTrialJustStarted(true);
              }

              if (shouldConfirmDoc) {
                const confirmedSnap = await getDoc(doc(db, 'users', firebaseUser.uid));
                if (confirmedSnap.exists()) {
                  updateProfileState(
                    normalizeLoadedProfile(
                      confirmedSnap.data() as Record<string, unknown>,
                      firebaseUser,
                      isBootstrapped
                    )
                  );
                }
              }
            } catch (autoErr) {
              console.warn('Automatic post-auth trial activation deferred:', autoErr);
            } finally {
              activatingTrialRef.current = false;
            }
          }

          void (async () => {
            try {
              const statusRes = await authFetch('/api/trial/status?fresh=1');
              if (statusRes.ok) {
                const payload = (await statusRes.json()) as ServerSubscriptionSnapshot & {
                  entitlements?: SubscriptionEntitlements;
                  notifications?: TrialNotificationItem[];
                };
                applyServerSnapshot(payload, payload.entitlements);
                if (Array.isArray(payload.notifications)) {
                  setTrialNotifications(
                    payload.notifications.filter((n) => !dismissedNotifIdsRef.current.has(n.id))
                  );
                }
              }
            } catch {
              // Keep existing client state if optional backend sync is temporarily unavailable
            }
          })();
        } else {
          setEntitlements(null);
          setTrialNotifications([]);
          setBillingPeriodEnd(null);
        }
      } catch (err) {
        console.error('Failed loading user profile:', err);
      } finally {
        setLoadingProfile(false);
      }
    },
    [applyServerSnapshot, syncServerTime, updateProfileState]
  );

  useEffect(() => {
    void refreshPlatformConfig();
    void syncServerTime();
    const resyncTimer = window.setInterval(() => {
      void syncServerTime();
      if (auth.currentUser?.emailVerified) {
        void authFetch('/api/trial/status?fresh=1')
          .then(async (res) => {
            if (res.ok && auth.currentUser) {
              const data = (await res.json()) as ServerSubscriptionSnapshot & {
                entitlements?: SubscriptionEntitlements;
                notifications?: TrialNotificationItem[];
              };
              applyServerSnapshot(data, data.entitlements);
              if (Array.isArray(data.notifications)) {
                setTrialNotifications(
                  data.notifications.filter((n) => !dismissedNotifIdsRef.current.has(n.id))
                );
              }
            }
          })
          .catch(() => null);
      }
    }, 60_000);
    let lastResyncAt = Date.now();
    const onReconnectOrFocus = () => {
      if (document.visibilityState === 'hidden') return;
      const now = Date.now();
      if (now - lastResyncAt < 15_000) return;
      lastResyncAt = now;
      void syncServerTime();
      if (auth.currentUser?.emailVerified) {
        void authFetch('/api/trial/status?fresh=1')
          .then(async (res) => {
            if (res.ok && auth.currentUser) {
              const data = (await res.json()) as ServerSubscriptionSnapshot & {
                entitlements?: SubscriptionEntitlements;
                notifications?: TrialNotificationItem[];
              };
              applyServerSnapshot(data, data.entitlements);
              if (Array.isArray(data.notifications)) {
                setTrialNotifications(
                  data.notifications.filter((n) => !dismissedNotifIdsRef.current.has(n.id))
                );
              }
            }
          })
          .catch(() => null);
      }
    };
    const redirectLikelyPending = hasPendingOAuthRedirect();
    let cancelled = false;
    let redirectSettled = !redirectLikelyPending;
    let initialAuthSeen = false;
    let hasCapturedRedirectUser = false;
    let latestAuthUser: User | null = auth.currentUser;
    let pendingMissedRedirectCheck = false;
    let missedRedirectTimer: number | null = null;

    const scheduleMissedRedirectError = () => {
      if (cancelled || latestAuthUser || auth.currentUser || missedRedirectTimer !== null) return;
      missedRedirectTimer = window.setTimeout(() => {
        missedRedirectTimer = null;
        if (!cancelled && !latestAuthUser && !auth.currentUser) {
          setRedirectAuthError({
            code: 'auth/missing-initial-state',
            message: 'Google sign-in redirect did not preserve browser session state.',
          });
        }
      }, 600);
    };

    const maybeMarkReady = () => {
      if (!cancelled && redirectSettled && initialAuthSeen) {
        setAuthReady(true);
      }
    };

    // Hard failsafe so mobile Safari ITP, private mode, in-app WebViews, or slow
    // cellular networks can never leave the user stuck on a blank screen.
    const authReadyFailsafeTimer = window.setTimeout(() => {
      if (!cancelled) {
        redirectSettled = true;
        initialAuthSeen = true;
        if (pendingMissedRedirectCheck && !latestAuthUser && !auth.currentUser) {
          pendingMissedRedirectCheck = false;
          scheduleMissedRedirectError();
        }
        setAuthReady(true);
      }
    }, 3_500);

    const onPageShow = (ev: PageTransitionEvent) => {
      if (ev.persisted) {
        googleSignInInFlightRef.current = null;
      }
    };

    window.addEventListener('online', onReconnectOrFocus);
    document.addEventListener('visibilitychange', onReconnectOrFocus);
    window.addEventListener('pageshow', onPageShow);

    // Only query Firebase's cross-origin redirect iframe when returning from an actual OAuth redirect.
    // Skipping this on regular mobile page loads avoids ITP/WebView hangs and spurious error modals.
    if (redirectLikelyPending) {
      const redirectPromise = getSharedRedirectResult()
        .then((cred) => {
          if (cancelled) return;
          const storedReturn = consumePendingOAuthReturn(safeOAuthReturnStorage());
          if (cred?.user) {
            hasCapturedRedirectUser = true;
            pendingMissedRedirectCheck = false;
            authActivationSourceRef.current = 'google_login';
            setRedirectAuthError(null);
            setPendingOAuthReturn(
              storedReturn || {
                returnPath: '/',
                returnToWorkspace: true,
                ts: Date.now(),
              }
            );
          } else if (storedReturn && (latestAuthUser || auth.currentUser)) {
            pendingMissedRedirectCheck = false;
            setPendingOAuthReturn(storedReturn);
          } else if (storedReturn) {
            // Wait for onAuthStateChanged to fire at least once before surfacing a storage-loss error,
            // preventing false positives on slow mobile IndexedDB hydration.
            if (initialAuthSeen) {
              scheduleMissedRedirectError();
            } else {
              pendingMissedRedirectCheck = true;
            }
          }
        })
        .catch((err) => {
          if (cancelled) return;
          pendingMissedRedirectCheck = false;
          clearPendingOAuthReturn(safeOAuthReturnStorage());
          setRedirectAuthError(err);
        });

      void withTimeout(redirectPromise, 3_500, undefined).finally(() => {
        redirectSettled = true;
        maybeMarkReady();
      });
    }

    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      if (cancelled) return;
      latestAuthUser = nextUser;
      if (nextUser) {
        pendingMissedRedirectCheck = false;
        if (missedRedirectTimer !== null) {
          window.clearTimeout(missedRedirectTimer);
          missedRedirectTimer = null;
        }
        setRedirectAuthError(null);
      } else if (pendingMissedRedirectCheck) {
        pendingMissedRedirectCheck = false;
        scheduleMissedRedirectError();
      }
      setUser(nextUser);
      setAuthResolved(true);
      if (nextUser) {
        if (hasCapturedRedirectUser) {
          authActivationSourceRef.current = 'google_login';
        }
        // Let the profile and server clock finish loading without stalling the
        // initial render forever on slow mobile connections.
        const profileSync = Promise.all([loadProfileAndRoles(nextUser), syncServerTime()]);
        await withTimeout(profileSync, 2_500, undefined);
      } else {
        remoteDocExistsRef.current = false;
        setTrialJustStarted(false);
        updateProfileState(null);
        setIsAdminFlag(false);
        setIsTeacherFlag(false);
        setTrialNotifications([]);
        setEntitlements(null);
        setBillingPeriodEnd(null);
      }
      initialAuthSeen = true;
      maybeMarkReady();
    });
    return () => {
      cancelled = true;
      if (missedRedirectTimer !== null) {
        window.clearTimeout(missedRedirectTimer);
      }
      window.clearTimeout(authReadyFailsafeTimer);
      window.clearInterval(resyncTimer);
      window.removeEventListener('online', onReconnectOrFocus);
      document.removeEventListener('visibilitychange', onReconnectOrFocus);
      window.removeEventListener('pageshow', onPageShow);
      unsubscribe();
    };
  }, [applyServerSnapshot, loadProfileAndRoles, refreshPlatformConfig, syncServerTime, updateProfileState]);

  const clearRedirectAuthError = useCallback(() => {
    setRedirectAuthError(null);
  }, []);

  const consumeOAuthReturn = useCallback((): PendingOAuthReturnState | null => {
    const current = pendingOAuthReturn;
    if (current) {
      setPendingOAuthReturn(null);
    }
    return current;
  }, [pendingOAuthReturn]);

  const signInGoogle = useCallback(async (): Promise<GoogleSignInOutcome> => {
    if (googleSignInInFlightRef.current) {
      return googleSignInInFlightRef.current;
    }

    const run = (async (): Promise<GoogleSignInOutcome> => {
      authActivationSourceRef.current = 'google_login';
      setRedirectAuthError(null);
      // Always prompt Google account selection so students can switch Google accounts cleanly
      googleProvider.setCustomParameters({ prompt: 'select_account' });

      const env = detectGoogleAuthEnvironment(activeFirebaseConfig.authDomain);
      const strategy = decideGoogleAuthStrategy(env);
      const currentRelativeUrl =
        typeof window !== 'undefined'
          ? `${window.location.pathname}${window.location.search}${window.location.hash}`
          : '/';
      const storage = safeOAuthReturnStorage();

      if (strategy === 'redirect') {
        savePendingOAuthReturn(storage, currentRelativeUrl);
        try {
          await signInWithRedirect(auth, googleProvider, browserPopupRedirectResolver);
          return { method: 'redirect' };
        } catch (err) {
          clearPendingOAuthReturn(storage);
          throw err;
        }
      }

      try {
        await signInWithPopup(auth, googleProvider, browserPopupRedirectResolver);
        clearPendingOAuthReturn(storage);
        return { method: 'popup' };
      } catch (popupErr) {
        const code = extractFirebaseErrorCode(popupErr);
        if (
          shouldFallbackToRedirectOnPopupError(code, {
            inIframe: Boolean(env.inIframe),
            storageAvailable: env.storageAvailable,
          })
        ) {
          savePendingOAuthReturn(storage, currentRelativeUrl);
          try {
            await signInWithRedirect(auth, googleProvider, browserPopupRedirectResolver);
            return { method: 'redirect' };
          } catch (redirectErr) {
            clearPendingOAuthReturn(storage);
            throw redirectErr;
          }
        }
        throw popupErr;
      }
    })();

    googleSignInInFlightRef.current = run;
    try {
      return await run;
    } finally {
      if (googleSignInInFlightRef.current === run) {
        googleSignInInFlightRef.current = null;
      }
    }
  }, []);

  const signInEmail = useCallback(async (email: string, password: string) => {
    authActivationSourceRef.current = 'auth_login';
    await signInWithEmailAndPassword(auth, email.trim(), password);
  }, []);

  const registerEmail = useCallback(
    async (name: string, email: string, password: string, level: CefrLevel) => {
      authActivationSourceRef.current = 'auth_register';
      const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
      const cleanName = sanitizeText(name, 80) || 'Learner';
      const cleanEmail = sanitizeText(email, 160);
      const detectedTz = detectDeviceTimezone();
      await updateProfile(cred.user, { displayName: cleanName }).catch(() => null);
      try {
        await sendEmailVerification(cred.user);
      } catch (verifyErr) {
        console.warn('Initial verification email could not be sent immediately:', verifyErr);
      }
      remoteDocExistsRef.current = false;
      updateProfileState({
        uid: cred.user.uid,
        displayName: cleanName,
        email: cleanEmail,
        avatarUrl: '',
        role: 'student',
        cefrLevel: level,
        dailyGoalMinutes: 20,
        xp: 0,
        streakDays: 1,
        lastActiveDate: todayDateString(),
        completedLessonsCount: 0,
        vocabularyLearnedCount: 0,
        speakingSessionsCount: 0,
        speakingMinutesToday: 0,
        speakingSecondsToday: 0,
        speakingMinutesDate: todayDateString(),
        avgQuizScore: 0,
        grammarAccuracy: 0,
        pronunciationScore: 0,
        fluencyScore: 0,
        vocabularyScore: 0,
        comprehensionScore: 0,
        readingScore: 0,
        writingScore: 0,
        subscriptionPlan: 'free',
        trialStatus: 'not_started',
        trialStartedAt: null,
        trialExpiresAt: null,
        subscriptionStatus: 'trial',
        hasUsedTrial: false,
        timezone: {
          detected: detectedTz,
          preferred: detectedTz,
          autoSync: true,
        },
        bio: '',
      });
    },
    [updateProfileState]
  );

  const sendResetEmail = useCallback(async (email: string) => {
    await sendPasswordResetEmail(auth, email.trim());
  }, []);

  const resendVerification = useCallback(async () => {
    if (auth.currentUser && !auth.currentUser.emailVerified) {
      await sendEmailVerification(auth.currentUser);
    }
  }, []);

  const refreshUserVerification = useCallback(async (): Promise<boolean> => {
    if (!auth.currentUser) return false;
    await reload(auth.currentUser);
    const verified = Boolean(auth.currentUser.emailVerified);
    if (verified) {
      // Preserve the real Firebase User class instance so prototype methods (getIdToken, reload, etc.) stay intact
      setUser(auth.currentUser);
      await auth.currentUser.getIdToken(true).catch(() => null);
      await loadProfileAndRoles(auth.currentUser, profileRef.current?.cefrLevel);
    }
    return verified;
  }, [loadProfileAndRoles]);

  const logout = useCallback(async () => {
    clearCsrfToken();
    categoryService.clearCache();
    clearAllFirestoreCache();
    remoteDocExistsRef.current = false;
    setTrialNotifications([]);
    setEntitlements(null);
    setBillingPeriodEnd(null);
    await signOut(auth);
  }, []);

  const refreshProfile = useCallback(async () => {
    if (auth.currentUser) {
      await loadProfileAndRoles(auth.currentUser);
    }
  }, [loadProfileAndRoles]);

  const verifyCheckoutSession = useCallback(
    async (sessionId: string): Promise<{ ok: boolean; error?: string; paymentStatus?: string }> => {
      if (!auth.currentUser) {
        return { ok: false, error: 'Please sign in to verify your payment.' };
      }
      try {
        const res = await authFetch('/api/subscription/verify-session', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ sessionId }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          paymentStatus?: string;
          trial?: ServerSubscriptionSnapshot;
          entitlements?: SubscriptionEntitlements;
        };
        if (!res.ok || !data.ok) {
          return {
            ok: false,
            error: data.error || 'Could not confirm payment status yet.',
            paymentStatus: data.paymentStatus,
          };
        }
        if (data.trial) {
          applyServerSnapshot(data.trial, data.entitlements);
        }
        return { ok: true };
      } catch {
        return { ok: false, error: 'Network error verifying checkout session.' };
      }
    },
    [applyServerSnapshot]
  );

  const updateLocalAndRemoteProfile = useCallback(
    async (patch: Partial<UserProfile>) => {
      const currentUser = auth.currentUser;
      const currentProfile = profileRef.current;
      if (!currentUser || !currentProfile) return;

      const safePatch = buildSafeProfilePatch(patch, currentProfile);
      const nextLocal: UserProfile = { ...currentProfile, ...(safePatch as Partial<UserProfile>) };

      if (!currentUser.emailVerified) {
        updateProfileState(nextLocal);
        return;
      }

      if (Object.keys(safePatch).length === 0) return;

      const userRef = doc(db, 'users', currentUser.uid);

      const createMissingProfileDoc = async (sourceProfile: UserProfile) => {
        const cleanDoc = normalizeLoadedProfile(sourceProfile as unknown as Record<string, unknown>, currentUser, sourceProfile.role === 'admin');
        delete cleanDoc.createdAt;
        delete cleanDoc.updatedAt;
        await setDoc(userRef, {
          ...cleanDoc,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        remoteDocExistsRef.current = true;
        updateProfileState(cleanDoc);
      };

      try {
        if (!remoteDocExistsRef.current) {
          const checkSnap = await getDoc(userRef);
          if (!checkSnap.exists()) {
            await createMissingProfileDoc(nextLocal);
            return;
          }
          remoteDocExistsRef.current = true;
        }

        await updateDoc(userRef, { ...safePatch, updatedAt: serverTimestamp() });
        updateProfileState(nextLocal);
      } catch (firstErr) {
        // Reconcile against live Firestore document (missing doc, stale client state, or legacy incomplete doc)
        try {
          const serverSnap = await getDoc(userRef);
          if (!serverSnap.exists()) {
            await createMissingProfileDoc(nextLocal);
            return;
          }

          remoteDocExistsRef.current = true;
          const rawServer = serverSnap.data() as Record<string, unknown>;
          const serverBase = normalizeLoadedProfile(rawServer, currentUser, currentProfile.role === 'admin');

          // Compute intended deltas relative to currentProfile and apply safely on top of serverBase
          const reconciledDesired: Partial<UserProfile> = { ...patch };
          if (patch.xp !== undefined && Number.isFinite(Number(patch.xp))) {
            const deltaXp = Math.max(0, Math.round(Number(patch.xp) - (Number(currentProfile.xp) || 0)));
            reconciledDesired.xp = serverBase.xp + Math.min(2500, deltaXp);
          }
          if (patch.completedLessonsCount !== undefined && Number.isFinite(Number(patch.completedLessonsCount))) {
            const deltaLessons = Math.max(0, Math.min(1, Math.round(Number(patch.completedLessonsCount) - (Number(currentProfile.completedLessonsCount) || 0))));
            reconciledDesired.completedLessonsCount = (serverBase.completedLessonsCount ?? 0) + deltaLessons;
          }
          if (patch.speakingSessionsCount !== undefined && Number.isFinite(Number(patch.speakingSessionsCount))) {
            const deltaSessions = Math.max(0, Math.min(1, Math.round(Number(patch.speakingSessionsCount) - (Number(currentProfile.speakingSessionsCount) || 0))));
            reconciledDesired.speakingSessionsCount = (serverBase.speakingSessionsCount ?? 0) + deltaSessions;
          }
          if (patch.vocabularyLearnedCount !== undefined && Number.isFinite(Number(patch.vocabularyLearnedCount))) {
            const deltaVocab = Math.max(0, Math.min(50, Math.round(Number(patch.vocabularyLearnedCount) - (Number(currentProfile.vocabularyLearnedCount) || 0))));
            reconciledDesired.vocabularyLearnedCount = (serverBase.vocabularyLearnedCount ?? 0) + deltaVocab;
          }
          if (patch.streakDays !== undefined && Number.isFinite(Number(patch.streakDays))) {
            const deltaStreak = Math.max(0, Math.min(1, Math.round(Number(patch.streakDays) - (Number(currentProfile.streakDays) || 0))));
            reconciledDesired.streakDays = serverBase.streakDays + deltaStreak;
          }

          const reconciledPatch = buildSafeProfilePatch(reconciledDesired, serverBase);
          const legacyRepair = buildLegacyRepairPatch(rawServer, serverBase, currentUser, reconciledPatch);
          const finalPatch: Record<string, unknown> = { ...reconciledPatch, ...legacyRepair };

          try {
            await updateDoc(userRef, { ...finalPatch, updatedAt: serverTimestamp() });
            updateProfileState({ ...serverBase, ...(finalPatch as Partial<UserProfile>) });
          } catch (retryErr) {
            const unknownKeys = Object.keys(rawServer).filter((k) => !ALLOWED_USER_PROFILE_KEYS.has(k));
            console.error('Profile update rejected after reconciliation (non-PII):', {
              patchKeys: Object.keys(finalPatch),
              unknownKeys,
              hasCreatedAt: Boolean(rawServer.createdAt),
              hasEmail: typeof rawServer.email === 'string',
              hasDisplayName: typeof rawServer.displayName === 'string' && rawServer.displayName.length > 0,
              roleValid: rawServer.role === 'student' || rawServer.role === 'teacher' || rawServer.role === 'admin',
              planValid: rawServer.subscriptionPlan === 'free' || rawServer.subscriptionPlan === 'pro' || rawServer.subscriptionPlan === 'cohort',
              trialStatusType: rawServer.trialStatus === undefined ? 'missing' : rawServer.trialStatus === null ? 'null' : typeof rawServer.trialStatus,
              subscriptionStatusType: rawServer.subscriptionStatus === undefined ? 'missing' : rawServer.subscriptionStatus === null ? 'null' : typeof rawServer.subscriptionStatus,
              hasUsedTrialType: rawServer.hasUsedTrial === undefined ? 'missing' : rawServer.hasUsedTrial === null ? 'null' : typeof rawServer.hasUsedTrial,
            });
            handleFirestoreError(retryErr ?? firstErr, OperationType.UPDATE, `users/${currentUser.uid}`);
          }
        } catch (retryErr) {
          handleFirestoreError(retryErr ?? firstErr, OperationType.UPDATE, `users/${currentUser.uid}`);
        }
      }
    },
    [updateProfileState]
  );

  const dismissTrialWelcome = useCallback(() => {
    setTrialJustStarted(false);
  }, []);

  const dismissTrialNotification = useCallback((id: string) => {
    setDismissedNotifIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      try {
        window.localStorage.setItem('fluentra_dismissed_trial_notifs', JSON.stringify(Array.from(next).slice(-40)));
      } catch {
        // Ignore storage restrictions
      }
      return next;
    });
    setTrialNotifications((prev) => prev.filter((n) => n.id !== id));
  }, []);

  const activateTrialIfNeeded = useCallback(async (source: TrialActivationSource = 'dashboard') => {
    const currentUser = auth.currentUser;
    const currentProfile = profileRef.current;
    if (!currentUser || !currentProfile || !currentUser.emailVerified) return;
    if (isAdminFlag || isTeacherFlag || currentProfile.role === 'admin' || currentProfile.role === 'teacher') return;
    if (
      currentProfile.subscriptionPlan === 'pro' ||
      currentProfile.subscriptionPlan === 'cohort' ||
      currentProfile.subscriptionStatus === 'active'
    ) {
      return;
    }
    if (currentProfile.hasUsedTrial || currentProfile.trialStatus === 'active' || currentProfile.trialStatus === 'expired') {
      return;
    }
    if (activatingTrialRef.current) return;
    activatingTrialRef.current = true;

    try {
      const userRef = doc(db, 'users', currentUser.uid);
      const serverSnap = await getDoc(userRef);

      if (!serverSnap.exists()) {
        // Ensure initial document exists with not_started before activating
        await setDoc(userRef, {
          ...normalizeLoadedProfile(currentProfile as unknown as Record<string, unknown>, currentUser, false),
          trialStatus: 'not_started',
          trialStartedAt: null,
          trialExpiresAt: null,
          subscriptionStatus: 'trial',
          hasUsedTrial: false,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        remoteDocExistsRef.current = true;
      } else {
        remoteDocExistsRef.current = true;
        const liveData = serverSnap.data() as Record<string, unknown>;
        if (
          liveData.hasUsedTrial === true ||
          liveData.trialStatus === 'active' ||
          liveData.trialStatus === 'expired' ||
          liveData.subscriptionPlan === 'pro' ||
          liveData.subscriptionPlan === 'cohort' ||
          liveData.subscriptionStatus === 'active'
        ) {
          // Never restart or overwrite an existing/used trial
          updateProfileState(normalizeLoadedProfile(liveData, currentUser, false));
          return;
        }
      }

      // Primary path: idempotent backend activation service using server timestamps
      let handledByApi = false;
      try {
        const res = await authFetch('/api/trial/activate', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ source }),
        });
        if (res.ok) {
          const payload = (await res.json()) as {
            activatedNow?: boolean;
            reason?: string;
            entitlements?: SubscriptionEntitlements;
            notifications?: TrialNotificationItem[];
          };
          if (payload.entitlements) setEntitlements(payload.entitlements);
          if (Array.isArray(payload.notifications)) {
            setTrialNotifications(
              payload.notifications.filter((n) => !dismissedNotifIdsRef.current.has(n.id))
            );
          }
          if (payload.activatedNow) {
            handledByApi = true;
            setTrialJustStarted(true);
          } else if (
            payload.reason &&
            payload.reason !== 'profile_unavailable' &&
            payload.reason !== 'activation_failed' &&
            payload.reason !== 'profile_not_initialized'
          ) {
            // Backend authoritatively confirmed trial is already active, expired, consumed, paid, or staff-exempt
            handledByApi = true;
          }
        }
      } catch {
        // Fall through to rule-locked atomic client commit
      }

      if (!handledByApi) {
        const freshServerNowMs = await syncServerTime();
        const expiresAtMs = freshServerNowMs + TRIAL_DURATION_MS - 60_000;
        const expiresAtTs = Timestamp.fromMillis(expiresAtMs);

        await updateDoc(userRef, {
          trialStatus: 'active',
          trialStartedAt: serverTimestamp(),
          trialExpiresAt: expiresAtTs,
          subscriptionStatus: 'trial',
          hasUsedTrial: true,
          updatedAt: serverTimestamp(),
        });
        setTrialJustStarted(true);
      }

      // Read back the authoritative server timestamps saved by Firestore
      const confirmedSnap = await getDoc(userRef);
      if (confirmedSnap.exists()) {
        updateProfileState(
          normalizeLoadedProfile(confirmedSnap.data() as Record<string, unknown>, currentUser, false)
        );
      }
    } catch (err) {
      console.warn('Could not activate free trial:', err);
    } finally {
      activatingTrialRef.current = false;
    }
  }, [isAdminFlag, isTeacherFlag, syncServerTime, updateProfileState]);

  const trialInfo = computeTrialInfo(profile, serverNowMs, isAdminFlag || isTeacherFlag);

  // Live 1-second server-clock tick while an active free trial countdown is running
  useEffect(() => {
    if (trialInfo.state !== 'active') return;
    const id = window.setInterval(() => {
      setServerNowMs(Date.now() + serverOffsetRef.current);
    }, 1000);
    return () => window.clearInterval(id);
  }, [trialInfo.state]);

  // Automatically persist expired status in Firestore once server time passes 72h
  useEffect(() => {
    const currentUser = auth.currentUser;
    if (!currentUser || !currentUser.emailVerified || !profile) return;
    if (trialInfo.state !== 'expired') return;
    if (profile.trialStatus === 'expired' && profile.subscriptionStatus === 'expired') return;
    if (expiringTrialRef.current) return;

    expiringTrialRef.current = true;
    const persistExpiration = async () => {
      try {
        const userRef = doc(db, 'users', currentUser.uid);
        await updateDoc(userRef, {
          trialStatus: 'expired',
          subscriptionStatus: 'expired',
          updatedAt: serverTimestamp(),
        });
        updateProfileState({
          ...profile,
          trialStatus: 'expired',
          subscriptionStatus: 'expired',
        });
      } catch {
        // Backend already enforces expiration independently even if client write retries later
      } finally {
        expiringTrialRef.current = false;
      }
    };
    void persistExpiration();
  }, [profile, trialInfo.state, updateProfileState]);

  // Sync immediately if any backend API rejects with 403 TRIAL_EXPIRED
  useEffect(() => {
    const onTrialExpired = () => {
      void (async () => {
        await syncServerTime();
        if (auth.currentUser) {
          try {
            const res = await authFetch('/api/trial/status?fresh=1');
            if (res.ok) {
              await loadProfileAndRoles(auth.currentUser);
            }
          } catch {
            // ignore
          }
        }
      })();
    };
    window.addEventListener('fluentra:trial-expired', onTrialExpired);
    return () => window.removeEventListener('fluentra:trial-expired', onTrialExpired);
  }, [loadProfileAndRoles, syncServerTime]);

  const updateTimezonePreference = useCallback(
    async (preferred: string, autoSync: boolean) => {
      const detected = detectDeviceTimezone();
      const safePreferred = isValidIanaTimezone(preferred) ? preferred : detected;
      const nextTz = {
        detected,
        preferred: autoSync ? detected : safePreferred,
        autoSync,
      };
      await updateLocalAndRemoteProfile({ timezone: nextTz });
    },
    [updateLocalAndRemoteProfile]
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        platformConfig,
        authReady,
        authResolved,
        loadingProfile,
        isAdmin: isAdminFlag,
        isTeacher: isTeacherFlag,
        isVerified: Boolean(user?.emailVerified),
        isOnline,
        serverNowMs: serverNowMs || Date.now() + serverOffsetMs,
        trialInfo,
        trialJustStarted,
        trialNotifications,
        entitlements,
        billingPeriodEnd,
        redirectAuthError,
        pendingOAuthReturn,
        clearRedirectAuthError,
        consumeOAuthReturn,
        signInGoogle,
        signInEmail,
        registerEmail,
        sendResetEmail,
        resendVerification,
        refreshUserVerification,
        logout,
        refreshProfile,
        updateLocalAndRemoteProfile,
        updateTimezonePreference,
        refreshPlatformConfig,
        activateTrialIfNeeded,
        verifyCheckoutSession,
        applyServerSnapshot,
        dismissTrialWelcome,
        dismissTrialNotification,
        syncServerTime,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
