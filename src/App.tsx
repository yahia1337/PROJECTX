import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthProvider, useAuth } from './components/AuthContext';
import { FluentraIntro } from './components/FluentraIntro';
import { LandingPage } from './components/LandingPage';
import { AuthModal } from './components/AuthModal';
import type { WorkspaceView } from './components/WorkspaceLayout';
import { ConnectProvider, useConnect } from './components/connect/ConnectContext';
import { sound } from './lib/sound';
import { MEETING_ID_RE, type MeetingRouteStage } from './types/meeting';

const MeetRouterView = lazy(() =>
  import('./components/meet/MeetRouterView').then((m) => ({ default: m.MeetRouterView }))
);

const WorkspaceLayout = lazy(() =>
  import('./components/WorkspaceLayout').then((m) => ({ default: m.WorkspaceLayout }))
);

const StudentDashboard = lazy(() =>
  import('./components/StudentDashboard').then((m) => ({ default: m.StudentDashboard }))
);
const LearningSystem = lazy(() =>
  import('./components/LearningSystem').then((m) => ({ default: m.LearningSystem }))
);
const SpeakingCoach = lazy(() =>
  import('./components/SpeakingCoach').then((m) => ({ default: m.SpeakingCoach }))
);
const WritingLab = lazy(() =>
  import('./components/WritingLab').then((m) => ({ default: m.WritingLab }))
);
const ProgressAnalytics = lazy(() =>
  import('./components/ProgressAnalytics').then((m) => ({ default: m.ProgressAnalytics }))
);
const IeltsNavigator = lazy(() =>
  import('./components/ielts/IeltsNavigator').then((m) => ({ default: m.IeltsNavigator }))
);
const TeacherDashboard = lazy(() =>
  import('./components/TeacherDashboard').then((m) => ({ default: m.TeacherDashboard }))
);
const AdminDashboard = lazy(() =>
  import('./components/AdminDashboard').then((m) => ({ default: m.AdminDashboard }))
);
const SettingsModal = lazy(() =>
  import('./components/SettingsModal').then((m) => ({ default: m.SettingsModal }))
);
const SubscriptionPage = lazy(() =>
  import('./components/SubscriptionPage').then((m) => ({ default: m.SubscriptionPage }))
);
const ConnectHub = lazy(() =>
  import('./components/connect/ConnectHub').then((m) => ({ default: m.ConnectHub }))
);
const PublicScorecardView = lazy(() =>
  import('./components/PublicScorecardView').then((m) => ({ default: m.PublicScorecardView }))
);
const CallCenterTerminal = lazy(() =>
  import('./components/callcenter/CallCenterTerminal').then((m) => ({ default: m.CallCenterTerminal }))
);
const ReadingPronunciationLab = lazy(() =>
  import('./components/connect/ReadingPronunciationLab').then((m) => ({ default: m.ReadingPronunciationLab }))
);
const JobInterviewLab = lazy(() =>
  import('./components/JobInterviewLab').then((m) => ({ default: m.JobInterviewLab }))
);
const FluentraXEngine = lazy(() =>
  import('./components/fluentrax/FluentraXEngine').then((m) => ({ default: m.FluentraXEngine }))
);

const PREMIUM_WORKSPACE_VIEWS = new Set<WorkspaceView>([
  'lessons',
  'reading',
  'coach',
  'interview',
  'fluentrax',
  'callcenter',
  'writing',
  'ielts',
]);

const WORKSPACE_VIEW_SET = new Set<WorkspaceView>([
  'dashboard',
  'lessons',
  'reading',
  'coach',
  'interview',
  'fluentrax',
  'callcenter',
  'connect',
  'writing',
  'ielts',
  'progress',
  'upgrade',
  'teacher',
  'admin',
  'settings',
]);

function parseMeetRoute(
  pathname: string
): { meetingId: string; stage: MeetingRouteStage } | null {
  const parts = pathname.replace(/\/+$/, '').split('/').filter(Boolean);
  if (parts[0]?.toLowerCase() !== 'meet' || !parts[1]) return null;
  const meetingId = parts[1];
  if (!MEETING_ID_RE.test(meetingId)) return null;
  const sub = parts[2]?.toLowerCase();
  const stage: MeetingRouteStage =
    sub === 'lobby' ? 'lobby' : sub === 'room' ? 'room' : 'entry';
  return { meetingId, stage };
}

function getInitialMeetRoute(): { meetingId: string; stage: MeetingRouteStage } | null {
  if (typeof window === 'undefined') return null;
  return parseMeetRoute(window.location.pathname);
}

function parseWorkspaceRoute(pathname: string): { inWorkspace: boolean; view: WorkspaceView } {
  const clean = pathname.replace(/\/+$/, '').toLowerCase();
  if (!clean || clean === '/') {
    return { inWorkspace: false, view: 'dashboard' };
  }
  const segment = clean.slice(1).split('/')[0] as WorkspaceView;
  if (WORKSPACE_VIEW_SET.has(segment)) {
    return { inWorkspace: true, view: segment };
  }
  return { inWorkspace: false, view: 'dashboard' };
}

function getInitialRoute(): { inWorkspace: boolean; view: WorkspaceView } {
  if (typeof window === 'undefined') {
    return { inWorkspace: false, view: 'dashboard' };
  }
  return parseWorkspaceRoute(window.location.pathname);
}

function syncBrowserUrl(
  inWorkspace: boolean,
  view: WorkspaceView,
  mode: 'push' | 'replace' = 'replace'
): void {
  if (typeof window === 'undefined') return;
  const targetPath = inWorkspace ? `/${view}` : '/';
  const currentPath = window.location.pathname.replace(/\/+$/, '') || '/';
  if (currentPath === targetPath) return;
  const nextUrl = `${targetPath}${window.location.search}${window.location.hash}`;
  try {
    if (mode === 'push') {
      window.history.pushState({}, '', nextUrl);
    } else {
      window.history.replaceState({}, '', nextUrl);
    }
  } catch {
    // Ignore history restrictions cleanly on restricted mobile WebViews
  }
}

function WorkspaceRouteSkeleton() {
  return (
    <div className="space-y-5 animate-pulse" aria-busy="true" aria-label="Loading workspace view">
      <div className="h-32 sm:h-40 rounded-2xl bg-[#0b1026] border border-slate-800/80" />
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
        <div className="h-24 rounded-xl bg-[#0b1026] border border-slate-800/80" />
        <div className="h-24 rounded-xl bg-[#0b1026] border border-slate-800/80" />
        <div className="h-24 rounded-xl bg-[#0b1026] border border-slate-800/80" />
        <div className="h-24 rounded-xl bg-[#0b1026] border border-slate-800/80" />
      </div>
      <div className="h-56 rounded-2xl bg-[#0b1026] border border-slate-800/80" />
    </div>
  );
}

function AuthInitializingScreen({ label = 'Checking your session…' }: { label?: string }) {
  return (
    <div className="min-h-screen bg-[#060918] flex items-center justify-center p-6">
      <div className="flex flex-col items-center gap-3 text-slate-400">
        <div className="w-7 h-7 rounded-full border-2 border-slate-700 border-t-violet-400 animate-spin" />
        <span className="text-xs tracking-wide">{label}</span>
      </div>
    </div>
  );
}

function FluentraApp() {
  const {
    user,
    profile,
    authReady,
    authResolved,
    platformConfig,
    isTeacher,
    isAdmin,
    trialInfo,
    redirectAuthError,
    pendingOAuthReturn,
    consumeOAuthReturn,
  } = useAuth();
  const [meetRoute, setMeetRoute] = useState<{
    meetingId: string;
    stage: MeetingRouteStage;
  } | null>(() => getInitialMeetRoute());
  const [showIntro, setShowIntro] = useState(
    () => !getInitialMeetRoute() && !getInitialRoute().inWorkspace
  );
  const [inWorkspace, setInWorkspace] = useState<boolean>(() => getInitialRoute().inWorkspace);
  const [activeView, setActiveView] = useState<WorkspaceView>(() => getInitialRoute().view);
  const [pendingLoginRedirect, setPendingLoginRedirect] = useState(false);
  const [pendingLessonId, setPendingLessonId] = useState<string | null>(null);
  const hadUserRef = useRef(false);
  const [checkoutReturn, setCheckoutReturn] = useState<{
    status: 'success' | 'cancelled' | 'portal_return';
    sessionId?: string;
  } | null>(() => {
    if (typeof window === 'undefined') return null;
    const params = new URLSearchParams(window.location.search);
    const status = params.get('checkout');
    if (status === 'success' || status === 'cancelled' || status === 'portal_return') {
      const sessionId = params.get('session_id')?.trim();
      return {
        status,
        ...(sessionId && /^cs_(test|live)_[a-zA-Z0-9_]{8,160}$/.test(sessionId) ? { sessionId } : {}),
      };
    }
    return null;
  });
  const [sharedScorecardId, setSharedScorecardId] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const param = new URLSearchParams(window.location.search).get('scorecard');
    return param && /^sc_[a-zA-Z0-9_-]{15,58}$/.test(param) ? param : null;
  });
  const [authModal, setAuthModal] = useState<{ open: boolean; mode: 'login' | 'register' }>({
    open: false,
    mode: 'login',
  });
  const [loginFlowError, setLoginFlowError] = useState('');

  const { joinCallByInvite } = useConnect();

  useEffect(() => {
    const handleGlobalClick = (ev: MouseEvent) => {
      const target = ev.target as HTMLElement | null;
      if (!target) return;
      const interactive = target.closest('button, a, [role="button"], select');
      if (!interactive) return;
      if ((interactive as HTMLButtonElement).disabled) return;
      if (interactive.getAttribute('data-sound') === 'none') return;
      sound.playClick();
    };
    window.addEventListener('click', handleGlobalClick, true);
    return () => window.removeEventListener('click', handleGlobalClick, true);
  }, []);

  // Keep workspace & meeting route state synced with browser Back/Forward navigation
  useEffect(() => {
    const handlePopState = () => {
      const nextMeet = parseMeetRoute(window.location.pathname);
      setMeetRoute(nextMeet);
      if (nextMeet) {
        setShowIntro(false);
        return;
      }
      const parsed = parseWorkspaceRoute(window.location.pathname);
      setInWorkspace(parsed.inWorkspace);
      setActiveView(parsed.view);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  // Firebase onAuthStateChanged is the single source of truth for protected route access & post-login redirects.
  // Never redirect away from /dashboard (or any protected route) while auth is still initializing.
  useEffect(() => {
    if (meetRoute) {
      // Public Zoom-style meeting links preserve their URL for both guests and signed-in users.
      if (user) hadUserRef.current = true;
      return;
    }

    if (user) {
      hadUserRef.current = true;
      if (pendingLoginRedirect) {
        setPendingLoginRedirect(false);
        setLoginFlowError('');
        setShowIntro(false);
        setInWorkspace(true);
        setActiveView('dashboard');
        syncBrowserUrl(true, 'dashboard', 'replace');
      } else if (inWorkspace) {
        syncBrowserUrl(true, activeView, 'replace');
      }
      return;
    }

    if (!authResolved) {
      return;
    }

    // Only redirect once Firebase onAuthStateChanged has confirmed the user is signed out.
    if (pendingLoginRedirect) {
      return;
    }

    if (inWorkspace || hadUserRef.current) {
      hadUserRef.current = false;
      setInWorkspace(false);
      syncBrowserUrl(false, 'dashboard', 'replace');
    }
  }, [meetRoute, user, authResolved, pendingLoginRedirect, inWorkspace, activeView]);

  // Safety timeout: if a login action succeeded but onAuthStateChanged never confirmed a user
  // (e.g. blocked browser storage), return to the sign-in modal with a visible error instead of
  // silently bouncing the user back to the homepage.
  useEffect(() => {
    if (!pendingLoginRedirect || user) return;
    const timer = window.setTimeout(() => {
      setPendingLoginRedirect(false);
      setInWorkspace(false);
      syncBrowserUrl(false, 'dashboard', 'replace');
      setLoginFlowError(
        'Sign-in completed, but your browser did not confirm the session. Please make sure cookies and site storage are enabled, then try again.'
      );
      setAuthModal({ open: true, mode: 'login' });
    }, 8_000);
    return () => window.clearTimeout(timer);
  }, [pendingLoginRedirect, user]);

  // Automatically route Stripe Checkout & Billing Portal return URLs once authenticated
  useEffect(() => {
    if (!authResolved || !user || !checkoutReturn) return;
    const params = new URLSearchParams(window.location.search);
    if (params.has('checkout') || params.has('session_id')) {
      params.delete('checkout');
      params.delete('session_id');
      const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}`;
      window.history.replaceState({}, '', nextUrl);
    }
    setInWorkspace(true);
    setActiveView('upgrade');
    syncBrowserUrl(true, 'upgrade', 'replace');
  }, [authResolved, user, checkoutReturn]);

  // Automatically handle ?connectInvite=... call invite deep links once authenticated
  useEffect(() => {
    if (!authResolved || !user) return;
    const params = new URLSearchParams(window.location.search);
    const inviteCode = params.get('connectInvite');
    if (inviteCode && inviteCode.startsWith('fc_')) {
      params.delete('connectInvite');
      const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}`;
      window.history.replaceState({}, '', nextUrl);
      setInWorkspace(true);
      setActiveView('connect');
      syncBrowserUrl(true, 'connect', 'replace');
      void joinCallByInvite(inviteCode).catch(() => null);
    }
  }, [authResolved, user, joinCallByInvite]);

  // Automatically restore original URL and enter workspace when returning from Google OAuth redirect
  useEffect(() => {
    if (!authResolved || !user || !pendingOAuthReturn) return;
    const restored = consumeOAuthReturn();
    if (!restored) return;
    if (
      typeof window !== 'undefined' &&
      restored.returnPath &&
      restored.returnPath !== `${window.location.pathname}${window.location.search}${window.location.hash}`
    ) {
      try {
        window.history.replaceState({}, '', restored.returnPath);
      } catch {
        // Ignore history restrictions cleanly
      }
    }
    setShowIntro(false);
    setPendingLoginRedirect(false);
    if (restored.returnToWorkspace) {
      const parsed = parseWorkspaceRoute(restored.returnPath.split('?')[0] || '/');
      const nextView = parsed.inWorkspace ? parsed.view : 'dashboard';
      setInWorkspace(true);
      setActiveView(nextView);
      syncBrowserUrl(true, nextView, 'replace');
    }
    setAuthModal((prev) => (prev.open ? { ...prev, open: false } : prev));
  }, [authResolved, user, pendingOAuthReturn, consumeOAuthReturn]);

  // Surface OAuth redirect errors immediately inside AuthModal so the user can see the reason and retry
  useEffect(() => {
    if (!authReady || user || !redirectAuthError) return;
    setShowIntro(false);
    setAuthModal({ open: true, mode: 'login' });
  }, [authReady, user, redirectAuthError]);

  // Automatically redirect expired free-trial students away from restricted premium features to Upgrade page
  useEffect(() => {
    if (!inWorkspace || !user || !trialInfo.isExpired) return;
    if (PREMIUM_WORKSPACE_VIEWS.has(activeView)) {
      setActiveView('upgrade');
      syncBrowserUrl(true, 'upgrade', 'replace');
    }
  }, [inWorkspace, user, trialInfo.isExpired, activeView]);

  const handleAuthSuccess = useCallback(() => {
    setLoginFlowError('');
    setShowIntro(false);
    if (meetRoute) {
      // Keep users inside the meeting link they opened when signing in
      setPendingLoginRedirect(false);
      setAuthModal((prev) => ({ ...prev, open: false }));
      return;
    }
    if (user) {
      setPendingLoginRedirect(false);
      setInWorkspace(true);
      setActiveView('dashboard');
      syncBrowserUrl(true, 'dashboard', 'replace');
    } else {
      // Wait for Firebase onAuthStateChanged to emit the authenticated user before pushing /dashboard
      setPendingLoginRedirect(true);
    }
  }, [meetRoute, user]);

  const handleNavigateMeetStage = useCallback(
    (nextStage: MeetingRouteStage, replace = false) => {
      if (!meetRoute) return;
      const suffix = nextStage === 'entry' ? '' : `/${nextStage}`;
      const nextPath = `/meet/${encodeURIComponent(meetRoute.meetingId)}${suffix}`;
      try {
        if (replace) {
          window.history.replaceState({}, '', nextPath);
        } else {
          window.history.pushState({}, '', nextPath);
        }
      } catch {
        // Ignore restricted WebView history errors
      }
      setMeetRoute({ meetingId: meetRoute.meetingId, stage: nextStage });
    },
    [meetRoute]
  );

  const handleExitMeetRoute = useCallback(() => {
    setMeetRoute(null);
    if (user) {
      setInWorkspace(true);
      setActiveView('connect');
      syncBrowserUrl(true, 'connect', 'push');
    } else {
      setInWorkspace(false);
      syncBrowserUrl(false, 'dashboard', 'push');
    }
  }, [user]);

  const handleOpenDashboard = useCallback(() => {
    setShowIntro(false);
    if (!user) {
      setAuthModal({ open: true, mode: 'login' });
      return;
    }
    setPendingLoginRedirect(false);
    setInWorkspace(true);
    setActiveView('dashboard');
    syncBrowserUrl(true, 'dashboard', 'push');
  }, [user]);

  const handleGoHome = useCallback(() => {
    setPendingLoginRedirect(false);
    setInWorkspace(false);
    syncBrowserUrl(false, 'dashboard', 'push');
  }, []);

  const handleNavigate = useCallback(
    (nextView: WorkspaceView) => {
      const targetView =
        trialInfo.isExpired && PREMIUM_WORKSPACE_VIEWS.has(nextView) ? 'upgrade' : nextView;
      setActiveView(targetView);
      syncBrowserUrl(true, targetView, 'push');
    },
    [trialInfo.isExpired]
  );

  const handleStartLesson = useCallback(
    (lessonId: string) => {
      if (trialInfo.isExpired) {
        setActiveView('upgrade');
        syncBrowserUrl(true, 'upgrade', 'push');
        return;
      }
      setPendingLessonId(lessonId);
      setActiveView('lessons');
      syncBrowserUrl(true, 'lessons', 'push');
    },
    [trialInfo.isExpired]
  );

  const safeView: WorkspaceView =
    activeView === 'admin' && !isAdmin
      ? 'dashboard'
      : activeView === 'teacher' && !isTeacher
        ? 'dashboard'
        : trialInfo.isExpired && PREMIUM_WORKSPACE_VIEWS.has(activeView)
          ? 'upgrade'
          : activeView;

  const handleDismissSharedScorecard = () => {
    setSharedScorecardId(null);
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      params.delete('scorecard');
      const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}`;
      window.history.replaceState({}, '', nextUrl);
    }
  };

  const waitingForProtectedAuth = (inWorkspace || pendingLoginRedirect) && !user && (!authResolved || pendingLoginRedirect);

  return (
    <>
      {meetRoute ? (
        <>
          <Suspense fallback={<AuthInitializingScreen label="Opening meeting…" />}>
            <MeetRouterView
              meetingId={meetRoute.meetingId}
              stage={meetRoute.stage}
              currentUser={
                user
                  ? {
                      uid: user.uid,
                      displayName: profile?.displayName || user.displayName || user.email?.split('@')[0] || 'Fluentra Member',
                      email: user.email || undefined,
                      avatarUrl: user.photoURL || undefined,
                    }
                  : null
              }
              authReady={authResolved}
              onNavigateStage={handleNavigateMeetStage}
              onOpenAuth={() => setAuthModal({ open: true, mode: 'login' })}
              onExitToApp={handleExitMeetRoute}
            />
          </Suspense>
          <AuthModal
            open={authModal.open}
            initialMode={authModal.mode}
            initialError={loginFlowError}
            onClearInitialError={() => setLoginFlowError('')}
            onClose={() => setAuthModal((p) => ({ ...p, open: false }))}
            onSuccess={handleAuthSuccess}
          />
        </>
      ) : sharedScorecardId ? (
        <Suspense fallback={<WorkspaceRouteSkeleton />}>
          <PublicScorecardView
            scorecardId={sharedScorecardId}
            onExit={handleDismissSharedScorecard}
          />
        </Suspense>
      ) : waitingForProtectedAuth ? (
        <AuthInitializingScreen
          label={pendingLoginRedirect ? 'Signing you in…' : 'Loading workspace…'}
        />
      ) : inWorkspace && user ? (
        <Suspense fallback={<AuthInitializingScreen label="Loading workspace…" />}>
          <WorkspaceLayout
            activeView={safeView}
            onChangeView={handleNavigate}
            onGoHome={handleGoHome}
          >
            <Suspense fallback={<WorkspaceRouteSkeleton />}>
              {safeView === 'dashboard' && (
                <StudentDashboard onNavigate={handleNavigate} onStartLesson={handleStartLesson} />
              )}
              {safeView === 'lessons' && (
                <LearningSystem
                  initialLessonId={pendingLessonId}
                  onClearInitialLesson={() => setPendingLessonId(null)}
                />
              )}
              {safeView === 'reading' && <ReadingPronunciationLab />}
              {safeView === 'coach' && (
                <SpeakingCoach onNavigateTab={(tab) => handleNavigate(tab as WorkspaceView)} />
              )}
              {safeView === 'interview' && (
                <JobInterviewLab
                  userId={user?.uid}
                  userCefrLevel={profile?.cefrLevel}
                  onNavigateTab={(tab) => handleNavigate(tab as WorkspaceView)}
                />
              )}
              {safeView === 'fluentrax' && (
                <FluentraXEngine
                  userId={user?.uid}
                  userName={profile?.displayName}
                  userCefrLevel={profile?.cefrLevel}
                />
              )}
              {safeView === 'callcenter' && (
                <CallCenterTerminal
                  userId={user?.uid}
                  userCefrLevel={profile?.cefrLevel}
                  userTimezone={profile?.timezone?.preferred || profile?.timezone?.detected}
                  userName={profile?.displayName}
                  onNavigateTab={(tab) => handleNavigate(tab as WorkspaceView)}
                />
              )}
              {safeView === 'connect' && <ConnectHub />}
              {safeView === 'writing' && <WritingLab />}
              {safeView === 'ielts' && <IeltsNavigator />}
              {safeView === 'progress' && <ProgressAnalytics />}
              {safeView === 'upgrade' && (
                <SubscriptionPage
                  onNavigate={handleNavigate}
                  checkoutReturn={checkoutReturn}
                  onClearCheckoutReturn={() => setCheckoutReturn(null)}
                />
              )}
              {safeView === 'teacher' && isTeacher && <TeacherDashboard />}
              {safeView === 'admin' && isAdmin && <AdminDashboard />}
              {safeView === 'settings' && (
                <SettingsModal open={true} onClose={() => handleNavigate('dashboard')} embedded />
              )}
            </Suspense>
          </WorkspaceLayout>
        </Suspense>
      ) : (
        <>
          <LandingPage
            config={platformConfig}
            isAuthenticated={Boolean(user)}
            onGetStarted={() => setAuthModal({ open: true, mode: 'register' })}
            onSignIn={() => setAuthModal({ open: true, mode: 'login' })}
            onOpenDashboard={handleOpenDashboard}
          />
          <AuthModal
            open={authModal.open}
            initialMode={authModal.mode}
            initialError={loginFlowError}
            onClearInitialError={() => setLoginFlowError('')}
            onClose={() => setAuthModal((p) => ({ ...p, open: false }))}
            onSuccess={handleAuthSuccess}
          />
        </>
      )}

      {showIntro && (
        <FluentraIntro ready={authReady} onFinish={() => setShowIntro(false)} />
      )}
    </>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <AuthProvider>
        <ConnectProvider>
          <FluentraApp />
        </ConnectProvider>
      </AuthProvider>
    </ErrorBoundary>
  );
}
