import { useEffect, useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthProvider, useAuth } from './components/AuthContext';
import { FluentraIntro } from './components/FluentraIntro';
import { LandingPage } from './components/LandingPage';
import { AuthModal } from './components/AuthModal';
import { WorkspaceLayout, WorkspaceView } from './components/WorkspaceLayout';
import { StudentDashboard } from './components/StudentDashboard';
import { LearningSystem } from './components/LearningSystem';
import { SpeakingCoach } from './components/SpeakingCoach';
import { WritingLab } from './components/WritingLab';
import { ProgressAnalytics } from './components/ProgressAnalytics';
import { IeltsNavigator } from './components/ielts/IeltsNavigator';
import { TeacherDashboard } from './components/TeacherDashboard';
import { AdminDashboard } from './components/AdminDashboard';
import { SettingsModal } from './components/SettingsModal';
import { sound } from './lib/sound';

function FluentraApp() {
  const { user, authReady, platformConfig, isTeacher, isAdmin } = useAuth();
  const [showIntro, setShowIntro] = useState(true);
  const [inWorkspace, setInWorkspace] = useState(false);
  const [activeView, setActiveView] = useState<WorkspaceView>('dashboard');
  const [pendingLessonId, setPendingLessonId] = useState<string | null>(null);
  const [authModal, setAuthModal] = useState<{ open: boolean; mode: 'login' | 'register' }>({
    open: false,
    mode: 'login',
  });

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

  const handleOpenDashboard = () => {
    setInWorkspace(true);
    setActiveView('dashboard');
  };

  const handleStartLesson = (lessonId: string) => {
    setPendingLessonId(lessonId);
    setActiveView('lessons');
  };

  const safeView: WorkspaceView =
    activeView === 'admin' && !isAdmin
      ? 'dashboard'
      : activeView === 'teacher' && !isTeacher
        ? 'dashboard'
        : activeView;

  return (
    <>
      {authReady ? (
        inWorkspace && user ? (
          <WorkspaceLayout
            activeView={safeView}
            onChangeView={setActiveView}
            onGoHome={() => setInWorkspace(false)}
          >
            {safeView === 'dashboard' && (
              <StudentDashboard onNavigate={setActiveView} onStartLesson={handleStartLesson} />
            )}
            {safeView === 'lessons' && (
              <LearningSystem
                initialLessonId={pendingLessonId}
                onClearInitialLesson={() => setPendingLessonId(null)}
              />
            )}
            {safeView === 'coach' && <SpeakingCoach />}
            {safeView === 'writing' && <WritingLab />}
            {safeView === 'ielts' && <IeltsNavigator />}
            {safeView === 'progress' && <ProgressAnalytics />}
            {safeView === 'teacher' && isTeacher && <TeacherDashboard />}
            {safeView === 'admin' && isAdmin && <AdminDashboard />}
            {safeView === 'settings' && (
              <SettingsModal open={true} onClose={() => setActiveView('dashboard')} embedded />
            )}
          </WorkspaceLayout>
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
        <div className="min-h-screen bg-[#060918]" />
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
        <FluentraApp />
      </AuthProvider>
    </ErrorBoundary>
  );
}
