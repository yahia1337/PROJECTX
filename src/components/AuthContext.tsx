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
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  reload,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  User,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  OperationType,
  todayDateString,
} from '../lib/firebase';
import {
  BOOTSTRAPPED_ADMIN_EMAIL,
  CefrLevel,
  DEFAULT_PLATFORM_CONFIG,
  PlatformConfig,
  UserProfile,
} from '../types/fluentra';
import { safeExternalUrl, sanitizeText } from '../lib/sanitize';
import { clearCsrfToken } from '../lib/authFetch';
import { categoryService } from '../lib/categoryService';
import { clearAllFirestoreCache } from '../lib/firestoreCache';

interface AuthContextValue {
  user: User | null;
  profile: UserProfile | null;
  platformConfig: PlatformConfig;
  authReady: boolean;
  loadingProfile: boolean;
  isAdmin: boolean;
  isTeacher: boolean;
  isVerified: boolean;
  signInGoogle: () => Promise<void>;
  signInEmail: (email: string, password: string) => Promise<void>;
  registerEmail: (name: string, email: string, password: string, level: CefrLevel) => Promise<void>;
  sendResetEmail: (email: string) => Promise<void>;
  resendVerification: () => Promise<void>;
  refreshUserVerification: () => Promise<boolean>;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  updateLocalAndRemoteProfile: (patch: Partial<UserProfile>) => Promise<void>;
  refreshPlatformConfig: () => Promise<void>;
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

  return safePatch;
}

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [platformConfig, setPlatformConfig] = useState<PlatformConfig>(DEFAULT_PLATFORM_CONFIG);
  const [authReady, setAuthReady] = useState(false);
  const [loadingProfile, setLoadingProfile] = useState(false);
  const [isAdminFlag, setIsAdminFlag] = useState(false);
  const [isTeacherFlag, setIsTeacherFlag] = useState(false);

  const profileRef = useRef<UserProfile | null>(null);
  const remoteDocExistsRef = useRef<boolean>(false);

  const updateProfileState = useCallback((next: UserProfile | null) => {
    profileRef.current = next;
    setProfile(next);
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

        if (firebaseUser.emailVerified) {
          try {
            const [adminSnap, teacherSnap] = await Promise.all([
              getDoc(doc(db, 'admins', firebaseUser.uid)),
              getDoc(doc(db, 'teachers', firebaseUser.uid)),
            ]);
            if (adminSnap.exists()) adminStatus = true;
            if (teacherSnap.exists() || adminStatus) teacherStatus = true;
          } catch {
            // Allowlist check may be absent for regular students
          }
        }

        setIsAdminFlag(adminStatus);
        setIsTeacherFlag(teacherStatus);

        const userRef = doc(db, 'users', firebaseUser.uid);
        const snap = await getDoc(userRef);

        if (snap.exists()) {
          remoteDocExistsRef.current = true;
          const raw = snap.data() as Record<string, unknown>;
          const normalized = normalizeLoadedProfile(raw, firebaseUser, isBootstrapped);
          if (normalized.role === 'admin' && firebaseUser.emailVerified) setIsAdminFlag(true);
          if ((normalized.role === 'teacher' || normalized.role === 'admin') && firebaseUser.emailVerified) {
            setIsTeacherFlag(true);
          }

          // Silently backfill legacy user documents missing newly required schema fields
          if (firebaseUser.emailVerified) {
            const repairPatch: Record<string, unknown> = {};
            if (typeof raw.uid !== 'string' || !raw.uid) repairPatch.uid = normalized.uid;
            if (typeof raw.email !== 'string' || !raw.email) repairPatch.email = normalized.email;
            if (typeof raw.displayName !== 'string' || !raw.displayName.trim()) {
              repairPatch.displayName = normalized.displayName;
            }
            if (raw.role !== 'student' && raw.role !== 'teacher' && raw.role !== 'admin') {
              repairPatch.role = normalized.role;
            }
            if (!VALID_CEFR.has(raw.cefrLevel as CefrLevel)) {
              repairPatch.cefrLevel = normalized.cefrLevel;
            }
            if (raw.subscriptionPlan !== 'free' && raw.subscriptionPlan !== 'pro' && raw.subscriptionPlan !== 'cohort') {
              repairPatch.subscriptionPlan = normalized.subscriptionPlan;
            }
            if (typeof raw.dailyGoalMinutes !== 'number' || !Number.isInteger(raw.dailyGoalMinutes)) {
              repairPatch.dailyGoalMinutes = normalized.dailyGoalMinutes;
            }
            if (typeof raw.xp !== 'number' || !Number.isInteger(raw.xp) || raw.xp < 0) {
              repairPatch.xp = normalized.xp;
            }
            if (typeof raw.streakDays !== 'number' || !Number.isInteger(raw.streakDays) || raw.streakDays < 0) {
              repairPatch.streakDays = normalized.streakDays;
            }
            if (!raw.createdAt) {
              repairPatch.createdAt = serverTimestamp();
            }
            if (raw.avatarUrl === null) {
              repairPatch.avatarUrl = normalized.avatarUrl || '';
            }
            if (raw.bio === null) {
              repairPatch.bio = '';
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
      } catch (err) {
        console.error('Failed loading user profile:', err);
      } finally {
        setLoadingProfile(false);
      }
    },
    [updateProfileState]
  );

  useEffect(() => {
    void refreshPlatformConfig();
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      if (nextUser) {
        await loadProfileAndRoles(nextUser);
      } else {
        remoteDocExistsRef.current = false;
        updateProfileState(null);
        setIsAdminFlag(false);
        setIsTeacherFlag(false);
      }
      setAuthReady(true);
    });
    return unsubscribe;
  }, [loadProfileAndRoles, refreshPlatformConfig, updateProfileState]);

  const signInGoogle = useCallback(async () => {
    await signInWithPopup(auth, googleProvider);
  }, []);

  const signInEmail = useCallback(async (email: string, password: string) => {
    await signInWithEmailAndPassword(auth, email.trim(), password);
  }, []);

  const registerEmail = useCallback(
    async (name: string, email: string, password: string, level: CefrLevel) => {
      const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
      const cleanName = sanitizeText(name, 80) || 'Learner';
      const cleanEmail = sanitizeText(email, 160);
      await updateProfile(cred.user, { displayName: cleanName });
      await sendEmailVerification(cred.user);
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
      setUser({ ...auth.currentUser } as User);
      await loadProfileAndRoles(auth.currentUser, profileRef.current?.cefrLevel);
    }
    return verified;
  }, [loadProfileAndRoles]);

  const logout = useCallback(async () => {
    clearCsrfToken();
    categoryService.clearCache();
    clearAllFirestoreCache();
    remoteDocExistsRef.current = false;
    await signOut(auth);
  }, []);

  const refreshProfile = useCallback(async () => {
    if (auth.currentUser) {
      await loadProfileAndRoles(auth.currentUser);
    }
  }, [loadProfileAndRoles]);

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
          if (typeof rawServer.uid !== 'string' || !rawServer.uid) reconciledPatch.uid = serverBase.uid;
          if (typeof rawServer.email !== 'string' || !rawServer.email) reconciledPatch.email = serverBase.email;
          if (rawServer.role !== 'student' && rawServer.role !== 'teacher' && rawServer.role !== 'admin') {
            reconciledPatch.role = serverBase.role;
          }
          if (rawServer.subscriptionPlan !== 'free' && rawServer.subscriptionPlan !== 'pro' && rawServer.subscriptionPlan !== 'cohort') {
            reconciledPatch.subscriptionPlan = serverBase.subscriptionPlan;
          }
          if (!VALID_CEFR.has(rawServer.cefrLevel as CefrLevel)) {
            reconciledPatch.cefrLevel = serverBase.cefrLevel;
          }
          if (typeof rawServer.dailyGoalMinutes !== 'number' || !Number.isInteger(rawServer.dailyGoalMinutes)) {
            reconciledPatch.dailyGoalMinutes = serverBase.dailyGoalMinutes;
          }
          if (typeof rawServer.xp !== 'number' || !Number.isInteger(rawServer.xp)) {
            reconciledPatch.xp = reconciledPatch.xp ?? serverBase.xp;
          }
          if (typeof rawServer.streakDays !== 'number' || !Number.isInteger(rawServer.streakDays)) {
            reconciledPatch.streakDays = reconciledPatch.streakDays ?? serverBase.streakDays;
          }
          if (!rawServer.createdAt) {
            reconciledPatch.createdAt = serverTimestamp();
          }
          if (rawServer.avatarUrl === null) {
            reconciledPatch.avatarUrl = serverBase.avatarUrl || '';
          }
          if (rawServer.bio === null) {
            reconciledPatch.bio = '';
          }

          await updateDoc(userRef, { ...reconciledPatch, updatedAt: serverTimestamp() });
          updateProfileState({ ...serverBase, ...(reconciledPatch as Partial<UserProfile>) });
        } catch (retryErr) {
          handleFirestoreError(retryErr ?? firstErr, OperationType.UPDATE, `users/${currentUser.uid}`);
        }
      }
    },
    [updateProfileState]
  );

  return (
    <AuthContext.Provider
      value={{
        user,
        profile,
        platformConfig,
        authReady,
        loadingProfile,
        isAdmin: isAdminFlag,
        isTeacher: isTeacherFlag,
        isVerified: Boolean(user?.emailVerified),
        signInGoogle,
        signInEmail,
        registerEmail,
        sendResetEmail,
        resendVerification,
        refreshUserVerification,
        logout,
        refreshProfile,
        updateLocalAndRemoteProfile,
        refreshPlatformConfig,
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
