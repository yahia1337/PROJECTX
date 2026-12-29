import { Suspense, lazy, useEffect, useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthProvider, useAuth } from './components/AuthContext';
import { FluentraIntro } from './components/FluentraIntro';
import { LandingPage } from './components/LandingPage';
import { AuthModal } from './components/AuthModal';
import type { WorkspaceView } from './components/WorkspaceLayout';
import { ConnectProvider, useConnect } from './components/connect/ConnectContext';
import { sound } from './lib/sound';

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

const PREMIUM_WORKSPACE_VIEWS = new Set<WorkspaceView>(['lessons', 'reading', 'coach', 'interview', 'callcenter', 'writing', 'ielts']);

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

function FluentraApp() {
  const {
    user,
    profile,
    authReady,
    platformConfig,
    isTeacher,
    isAdmin,
    trialInfo,
    redirectAuthError,
    pendingOAuthReturn,
    consumeOAuthReturn,
  } = useAuth();
  const [showIntro, setShowIntro] = useState(true);
  const [inWorkspace, setInWorkspace] = useState(false);
  const [activeView, setActiveView] = useState<WorkspaceView>('dashboard');
  const [pendingLessonId, setPendingLessonId] = useState<string | null>(null);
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

  // Automatically route Stripe Checkout & Billing Portal return URLs once authenticated
  useEffect(() => {
    if (!authReady || !user || !checkoutReturn) return;
    const params = new URLSearchParams(window.location.search);
    if (params.has('checkout') || params.has('session_id')) {
      params.delete('checkout');
      params.delete('session_id');
      const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}`;
      window.history.replaceState({}, '', nextUrl);
    }
    setInWorkspace(true);
    setActiveView('upgrade');
  }, [authReady, user, checkoutReturn]);

  // Automatically handle ?connectInvite=... call invite deep links once authenticated
  useEffect(() => {
    if (!authReady || !user) return;
    const params = new URLSearchParams(window.location.search);
    const inviteCode = params.get('connectInvite');
    if (inviteCode && inviteCode.startsWith('fc_')) {
      params.delete('connectInvite');
      const nextUrl = `${window.location.pathname}${params.toString() ? `?${params.toString()}` : ''}`;
      window.history.replaceState({}, '', nextUrl);
      setInWorkspace(true);
      setActiveView('connect');
      void joinCallByInvite(inviteCode).catch(() => null);
    }
  }, [authReady, user, joinCallByInvite]);

  // Automatically restore original URL and enter workspace when returning from Google OAuth redirect
  useEffect(() => {
    if (!authReady || !user || !pendingOAuthReturn) return;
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
    if (restored.returnToWorkspace) {
      setInWorkspace(true);
    }
    setAuthModal((prev) => (prev.open ? { ...prev, open: false } : prev));
  }, [authReady, user, pendingOAuthReturn, consumeOAuthReturn]);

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
    }
  }, [inWorkspace, user, trialInfo.isExpired, activeView]);

  const handleOpenDashboard = () => {
    setInWorkspace(true);
    setActiveView('dashboard');
  };

  const handleNavigate = (nextView: WorkspaceView) => {
    if (trialInfo.isExpired && PREMIUM_WORKSPACE_VIEWS.has(nextView)) {
      setActiveView('upgrade');
      return;
    }
    setActiveView(nextView);
  };

  const handleStartLesson = (lessonId: string) => {
    if (trialInfo.isExpired) {
      setActiveView('upgrade');
      return;
    }
    setPendingLessonId(lessonId);
    setActiveView('lessons');
  };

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

  return (
    <>
      {sharedScorecardId ? (
        <Suspense fallback={<WorkspaceRouteSkeleton />}>
          <PublicScorecardView
            scorecardId={sharedScorecardId}
            onExit={handleDismissSharedScorecard}
          />
        </Suspense>
      ) : authReady ? (
        inWorkspace && user ? (
          <Suspense
            fallback={
              <div className="min-h-screen bg-[#060918] flex items-center justify-center p-6">
                <div className="flex flex-col items-center gap-3 text-slate-400">
                  <div className="w-7 h-7 rounded-full border-2 border-slate-700 border-t-violet-400 animate-spin" />
                  <span className="text-xs tracking-wide">Loading workspace…</span>
                </div>
              </div>
            }
          >
            <WorkspaceLayout
              activeView={safeView}
              onChangeView={handleNavigate}
              onGoHome={() => setInWorkspace(false)}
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
              onClose={() => setAuthModal((p) => ({ ...p, open: false }))}
              onSuccess={handleOpenDashboard}
            />
          </>
        )
      ) : (
        <div className="min-h-screen bg-[#060918] flex items-center justify-center p-6">
          <div className="flex flex-col items-center gap-3 text-slate-400">
            <div className="w-7 h-7 rounded-full border-2 border-slate-700 border-t-violet-400 animate-spin" />
            <span className="text-xs tracking-wide">Loading Fluentra…</span>
          </div>
        </div>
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
