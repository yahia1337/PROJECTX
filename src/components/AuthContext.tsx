import {
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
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

const AuthContext = createContext<AuthContextValue | undefined>(undefined);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [platformConfig, setPlatformConfig] = useState<PlatformConfig>(DEFAULT_PLATFORM_CONFIG);
  const [authReady, setAuthReady] = useState(false);
  const [loadingProfile, setLoadingProfile] = useState(false);
  const [isAdminFlag, setIsAdminFlag] = useState(false);
  const [isTeacherFlag, setIsTeacherFlag] = useState(false);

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

  const loadProfileAndRoles = useCallback(async (firebaseUser: User, preferredLevel?: CefrLevel) => {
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
        const data = snap.data() as UserProfile;
        if (data.role === 'admin' && firebaseUser.emailVerified) setIsAdminFlag(true);
        if ((data.role === 'teacher' || data.role === 'admin') && firebaseUser.emailVerified) {
          setIsTeacherFlag(true);
        }
        setProfile(data);
      } else {
        const initialProfile: UserProfile = {
          uid: firebaseUser.uid,
          displayName: (firebaseUser.displayName || firebaseUser.email?.split('@')[0] || 'Learner').slice(0, 80),
          email: (firebaseUser.email || '').slice(0, 160),
          avatarUrl: (firebaseUser.photoURL || '').slice(0, 500),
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
          } catch (err) {
            handleFirestoreError(err, OperationType.CREATE, `users/${firebaseUser.uid}`);
          }
        }
        setProfile(initialProfile);
      }
    } catch (err) {
      console.error('Failed loading user profile:', err);
    } finally {
      setLoadingProfile(false);
    }
  }, []);

  useEffect(() => {
    void refreshPlatformConfig();
    const unsubscribe = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      if (nextUser) {
        await loadProfileAndRoles(nextUser);
      } else {
        setProfile(null);
        setIsAdminFlag(false);
        setIsTeacherFlag(false);
      }
      setAuthReady(true);
    });
    return unsubscribe;
  }, [loadProfileAndRoles, refreshPlatformConfig]);

  const signInGoogle = useCallback(async () => {
    await signInWithPopup(auth, googleProvider);
  }, []);

  const signInEmail = useCallback(async (email: string, password: string) => {
    await signInWithEmailAndPassword(auth, email.trim(), password);
  }, []);

  const registerEmail = useCallback(
    async (name: string, email: string, password: string, level: CefrLevel) => {
      const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
      await updateProfile(cred.user, { displayName: name.trim().slice(0, 80) });
      await sendEmailVerification(cred.user);
      setProfile({
        uid: cred.user.uid,
        displayName: name.trim().slice(0, 80),
        email: email.trim().slice(0, 160),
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
    []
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
      await loadProfileAndRoles(auth.currentUser, profile?.cefrLevel);
    }
    return verified;
  }, [loadProfileAndRoles, profile?.cefrLevel]);

  const logout = useCallback(async () => {
    await signOut(auth);
  }, []);

  const refreshProfile = useCallback(async () => {
    if (auth.currentUser) {
      await loadProfileAndRoles(auth.currentUser);
    }
  }, [loadProfileAndRoles]);

  const updateLocalAndRemoteProfile = useCallback(
    async (patch: Partial<UserProfile>) => {
      if (!auth.currentUser || !profile) return;
      const merged: UserProfile = { ...profile, ...patch };
      setProfile(merged);

      if (!auth.currentUser.emailVerified) return;

      const safePatch: Record<string, unknown> = { updatedAt: serverTimestamp() };
      const allowedKeys: Array<keyof UserProfile> = [
        'displayName',
        'avatarUrl',
        'cefrLevel',
        'dailyGoalMinutes',
        'bio',
        'xp',
        'streakDays',
        'lastActiveDate',
        'completedLessonsCount',
        'vocabularyLearnedCount',
        'speakingSessionsCount',
        'speakingMinutesToday',
        'speakingSecondsToday',
        'speakingMinutesDate',
        'avgQuizScore',
        'grammarAccuracy',
        'pronunciationScore',
        'fluencyScore',
        'vocabularyScore',
        'comprehensionScore',
        'readingScore',
        'writingScore',
      ];
      for (const k of allowedKeys) {
        if (patch[k] !== undefined) {
          safePatch[k] = patch[k];
        }
      }

      try {
        await updateDoc(doc(db, 'users', auth.currentUser.uid), safePatch);
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `users/${auth.currentUser.uid}`);
      }
    },
    [profile]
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
