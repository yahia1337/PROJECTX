import { ReactNode, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  GraduationCap,
  Home,
  LayoutDashboard,
  LogOut,
  Menu,
  Mic,
  PenTool,
  RefreshCw,
  ShieldCheck,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useEffect } from 'react';
import { useAuth } from './AuthContext';
import { sound } from '../lib/sound';

export type WorkspaceView =
  | 'dashboard'
  | 'lessons'
  | 'coach'
  | 'writing'
  | 'progress'
  | 'teacher'
  | 'admin';

interface WorkspaceLayoutProps {
  activeView: WorkspaceView;
  onChangeView: (view: WorkspaceView) => void;
  onGoHome: () => void;
  children: ReactNode;
}

const VIEW_LABELS: Record<WorkspaceView, string> = {
  dashboard: 'Student Dashboard',
  lessons: 'CEFR Learning Hub',
  coach: 'AI Speaking Coach',
  writing: 'Writing Lab',
  progress: 'Progress & Analytics',
  teacher: 'Teacher Studio',
  admin: 'Admin Console',
};

export function WorkspaceLayout({
  activeView,
  onChangeView,
  onGoHome,
  children,
}: WorkspaceLayoutProps) {
  const { profile, isTeacher, isAdmin, isVerified, resendVerification, refreshUserVerification, logout } = useAuth();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [verifyMsg, setVerifyMsg] = useState('');
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [soundOn, setSoundOn] = useState(() => sound.isEnabled());

  useEffect(() => {
    return sound.subscribe(setSoundOn);
  }, []);

  const navItems: Array<{ id: WorkspaceView; label: string; icon: typeof LayoutDashboard; show: boolean }> = [
    { id: 'dashboard', label: 'Overview', icon: LayoutDashboard, show: true },
    { id: 'lessons', label: 'CEFR Lessons', icon: BookOpen, show: true },
    { id: 'coach', label: 'Speaking Coach', icon: Mic, show: true },
    { id: 'writing', label: 'Writing Lab', icon: PenTool, show: true },
    { id: 'progress', label: 'Progress', icon: BarChart3, show: true },
    { id: 'teacher', label: 'Teacher Studio', icon: GraduationCap, show: isTeacher },
    { id: 'admin', label: 'Admin Console', icon: ShieldCheck, show: isAdmin },
  ];

  const handleNav = (id: WorkspaceView) => {
    sound.playTab();
    onChangeView(id);
    setMobileOpen(false);
  };

  const handleResend = async () => {
    setVerifyBusy(true);
    try {
      await resendVerification();
      setVerifyMsg('Verification email sent. Check your inbox and spam folder.');
    } catch {
      setVerifyMsg('Please wait a moment before requesting another email.');
    } finally {
      setVerifyBusy(false);
    }
  };

  const handleCheckVerified = async () => {
    setVerifyBusy(true);
    const ok = await refreshUserVerification();
    setVerifyMsg(ok ? 'Email verified! Cloud saving is now active.' : 'Still awaiting verification click.');
    setVerifyBusy(false);
  };

  const sidebarContent = (
    <div className="flex flex-col h-full">
      <div className="h-16 px-6 flex items-center justify-between border-b border-slate-800/70">
        <button
          onClick={onGoHome}
          className="font-display text-lg font-bold tracking-tight text-white hover:text-violet-300 transition-colors whitespace-nowrap"
        >
          Fluentra
        </button>
        <button
          onClick={() => setMobileOpen(false)}
          className="lg:hidden p-1.5 rounded-lg text-slate-400 hover:text-white"
          aria-label="Close navigation menu"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="flex-1 p-4 space-y-1 overflow-y-auto">
        {navItems
          .filter((item) => item.show)
          .map((item) => {
            const Icon = item.icon;
            const active = activeView === item.id;
            return (
              <button
                key={item.id}
                onClick={() => handleNav(item.id)}
                className={`w-full flex items-center gap-3 px-3.5 py-2.5 rounded-lg text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-violet-600/20 text-white border border-violet-500/40'
                    : 'text-slate-400 hover:text-white hover:bg-white/5 border border-transparent'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-violet-300' : 'text-slate-400'}`} />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
      </nav>

      <div className="p-4 border-t border-slate-800/70 space-y-3">
        <div className="flex items-center gap-3 px-2">
          {profile?.avatarUrl ? (
            <img
              src={profile.avatarUrl}
              alt={profile.displayName}
              referrerPolicy="no-referrer"
              className="w-9 h-9 rounded-full object-cover border border-slate-700"
            />
          ) : (
            <div className="w-9 h-9 rounded-full bg-violet-600/25 border border-violet-500/40 text-violet-200 flex items-center justify-center font-display font-bold text-sm shrink-0">
              {(profile?.displayName || 'L')[0].toUpperCase()}
            </div>
          )}
          <div className="min-w-0">
            <p className="text-sm font-semibold text-white truncate">{profile?.displayName || 'Learner'}</p>
            <p className="text-xs text-slate-400 capitalize truncate">
              {profile?.role || 'student'} · {profile?.cefrLevel || 'B1'}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={onGoHome}
            className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium text-slate-300 hover:text-white bg-white/5 hover:bg-white/10 transition-colors whitespace-nowrap"
          >
            <Home className="w-3.5 h-3.5" />
            Home
          </button>
          <button
            onClick={() => void logout()}
            className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium text-slate-300 hover:text-rose-200 bg-white/5 hover:bg-rose-500/15 transition-colors whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" />
            Sign Out
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-[#060918] text-slate-100 flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 border-r border-slate-800/70 bg-[#080d20] sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div className="w-64 max-w-[80vw] bg-[#080d20] border-r border-slate-800 h-full">
            {sidebarContent}
          </div>
          <div className="flex-1 bg-black/60 backdrop-blur-sm" onClick={() => setMobileOpen(false)} />
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-16 sticky top-0 z-30 border-b border-slate-800/70 bg-[#060918]/85 backdrop-blur-md px-4 lg:px-8 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              onClick={() => setMobileOpen(true)}
              className="lg:hidden p-2 rounded-lg text-slate-300 hover:bg-white/5"
              aria-label="Open menu"
            >
              <Menu className="w-5 h-5" />
            </button>
            <div className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-slate-500 hidden sm:inline">Fluentra</span>
              <span className="text-slate-600 hidden sm:inline">/</span>
              <h1 className="font-display font-semibold text-white truncate">
                {VIEW_LABELS[activeView]}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-4 shrink-0 text-xs text-slate-400 tabular-nums">
            <span className="hidden sm:inline">
              {profile?.streakDays ?? 1} day streak
            </span>
            <span className="hidden sm:inline text-slate-700">·</span>
            <span className="font-mono text-sky-300 font-medium whitespace-nowrap">
              {profile?.xp ?? 0} XP
            </span>
            <button
              type="button"
              data-sound="none"
              onClick={() => sound.toggle()}
              aria-label={soundOn ? 'Mute UI sound effects' : 'Enable UI sound effects'}
              title={soundOn ? 'Sound effects on' : 'Sound effects muted'}
              className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/5 transition-colors"
            >
              {soundOn ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            </button>
          </div>
        </header>

        {/* Email verification notice for unverified email/password accounts */}
        {!isVerified && (
          <div className="bg-amber-500/10 border-b border-amber-500/25 px-4 lg:px-8 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
            <p className="text-amber-200">
              Please verify your email address to enable full cloud saving across devices.
              {verifyMsg ? ` — ${verifyMsg}` : ''}
            </p>
            <div className="flex items-center gap-2">
              <button
                onClick={() => void handleResend()}
                disabled={verifyBusy}
                className="px-3 py-1.5 rounded-md bg-amber-500/20 hover:bg-amber-500/30 text-amber-100 font-medium transition-colors whitespace-nowrap"
              >
                Resend Email
              </button>
              <button
                onClick={() => void handleCheckVerified()}
                disabled={verifyBusy}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-md border border-amber-500/40 text-amber-100 hover:bg-amber-500/15 font-medium transition-colors whitespace-nowrap"
              >
                <RefreshCw className="w-3 h-3" />
                I&apos;ve Verified
              </button>
            </div>
          </div>
        )}

        <main className="flex-1 p-4 sm:p-6 lg:p-8 max-w-7xl w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
}
