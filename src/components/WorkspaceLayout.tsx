import { ReactNode, useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  Check,
  Compass,
  CreditCard,
  Globe,
  GraduationCap,
  Headphones,
  Home,
  LayoutDashboard,
  Lock,
  LogOut,
  Menu,
  Mic,
  Moon,
  PenTool,
  RefreshCw,
  Settings,
  ShieldCheck,
  Sun,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useAuth } from './AuthContext';
import { sound } from '../lib/sound';
import { safeExternalUrl } from '../lib/sanitize';
import { SUPPORTED_LANGUAGES, useTranslation } from '../lib/i18n';
import { useTheme } from '../lib/theme';
import { HamburgerIcon } from './LandingMobileNav';
import { GlobalTrialStatusBar } from './GlobalTrialStatusBar';
import { useConnect } from './connect/ConnectContext';
import { IncomingCallOverlay } from './connect/IncomingCallOverlay';

export type WorkspaceView =
  | 'dashboard'
  | 'lessons'
  | 'coach'
  | 'callcenter'
  | 'connect'
  | 'writing'
  | 'ielts'
  | 'progress'
  | 'upgrade'
  | 'teacher'
  | 'admin'
  | 'settings';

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
  callcenter: 'Call Center Shift',
  connect: 'Fluentra Connect',
  writing: 'Writing Lab',
  ielts: 'IELTS Navigator',
  progress: 'Progress & Analytics',
  upgrade: 'Subscription & Plans',
  teacher: 'Teacher Studio',
  admin: 'Admin Console',
  settings: 'Settings & Preferences',
};

const PREMIUM_VIEWS = new Set<WorkspaceView>(['lessons', 'coach', 'callcenter', 'writing', 'ielts']);

export function WorkspaceLayout({
  activeView,
  onChangeView,
  onGoHome,
  children,
}: WorkspaceLayoutProps) {
  const { profile, isTeacher, isAdmin, isVerified, trialInfo, resendVerification, refreshUserVerification, logout } = useAuth();
  const { pendingIncomingRequestsCount, unreadMessagesCount, unreadNotificationsCount } = useConnect();
  const connectBadgeCount = pendingIncomingRequestsCount + unreadMessagesCount + unreadNotificationsCount;
  const { lang, setLanguage, t, dir } = useTranslation();
  const { isDark, toggleTheme } = useTheme();

  const [mobileOpen, setMobileOpen] = useState(false);
  const [langMenuOpen, setLangMenuOpen] = useState(false);
  const [verifyMsg, setVerifyMsg] = useState('');
  const [verifyBusy, setVerifyBusy] = useState(false);
  const [soundOn, setSoundOn] = useState(() => sound.isEnabled());
  const langMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    return sound.subscribe(setSoundOn);
  }, []);

  useEffect(() => {
    if (!langMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (langMenuRef.current && !langMenuRef.current.contains(e.target as Node)) {
        setLangMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [langMenuOpen]);

  // Mobile drawer: lock background scroll & dismiss on Escape or desktop resize
  useEffect(() => {
    if (!mobileOpen) return;
    const html = document.documentElement;
    const body = document.body;
    const prevHtml = html.style.overflow;
    const prevBody = body.style.overflow;
    html.style.overflow = 'hidden';
    body.style.overflow = 'hidden';

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMobileOpen(false);
    };
    const mq = window.matchMedia?.('(min-width: 1024px)');
    const onMq = (ev: MediaQueryListEvent) => {
      if (ev.matches) setMobileOpen(false);
    };

    document.addEventListener('keydown', onKey);
    mq?.addEventListener?.('change', onMq);
    return () => {
      html.style.overflow = prevHtml;
      body.style.overflow = prevBody;
      document.removeEventListener('keydown', onKey);
      mq?.removeEventListener?.('change', onMq);
    };
  }, [mobileOpen]);

  const navItems: Array<{ id: WorkspaceView; label: string; icon: typeof LayoutDashboard; show: boolean }> = [
    { id: 'dashboard', label: t('nav.overview', 'Overview'), icon: LayoutDashboard, show: true },
    { id: 'lessons', label: t('nav.lessons', 'CEFR Lessons'), icon: BookOpen, show: true },
    { id: 'coach', label: t('nav.coach', 'Speaking Coach'), icon: Mic, show: true },
    { id: 'callcenter', label: 'Call Center Shift', icon: Headphones, show: true },
    { id: 'connect', label: 'Connect & Calls', icon: Users, show: true },
    { id: 'writing', label: t('nav.writing', 'Writing Lab'), icon: PenTool, show: true },
    { id: 'ielts', label: t('nav.ielts', 'IELTS Navigator'), icon: Compass, show: true },
    { id: 'progress', label: t('nav.progress', 'Progress'), icon: BarChart3, show: true },
    { id: 'upgrade', label: trialInfo.isExpired ? 'Subscribe' : 'Subscription', icon: CreditCard, show: !isTeacher && !isAdmin && (trialInfo.isExpired || trialInfo.state === 'paid') },
    { id: 'teacher', label: t('nav.teacher', 'Teacher Studio'), icon: GraduationCap, show: isTeacher },
    { id: 'admin', label: t('nav.admin', 'Admin Console'), icon: ShieldCheck, show: isAdmin },
    { id: 'settings', label: t('nav.settings', 'Settings'), icon: Settings, show: true },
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
      <div className="h-12 sm:h-14 lg:h-16 px-4 sm:px-6 flex items-center justify-between border-b border-slate-800/70">
        <button
          onClick={onGoHome}
          className="font-display text-lg font-bold tracking-tight text-white hover:text-violet-300 transition-colors whitespace-nowrap"
        >
          Fluentra
        </button>
        <button
          onClick={() => setMobileOpen(false)}
          className="lg:hidden min-w-[40px] min-h-[40px] flex items-center justify-center rounded-lg text-slate-400 hover:text-white"
          aria-label="Close navigation menu"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <nav className="flex-1 p-2.5 sm:p-4 space-y-1 overflow-y-auto">
        {navItems
          .filter((item) => item.show)
          .map((item) => {
            const Icon = item.icon;
            const active = activeView === item.id;
            const locked = trialInfo.isExpired && PREMIUM_VIEWS.has(item.id);
            return (
              <button
                key={item.id}
                onClick={() => handleNav(locked ? 'upgrade' : item.id)}
                className={`w-full flex items-center justify-between gap-2 px-3 sm:px-3.5 py-2 sm:py-2.5 min-h-[42px] sm:min-h-[44px] rounded-lg text-xs sm:text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-violet-600/20 text-white border border-violet-500/40'
                    : locked
                      ? 'text-slate-500 hover:text-slate-300 hover:bg-white/5 border border-transparent'
                      : 'text-slate-400 hover:text-white hover:bg-white/5 border border-transparent'
                }`}
              >
                <span className="flex items-center gap-3 min-w-0">
                  <Icon className={`w-4 h-4 shrink-0 ${active ? 'text-violet-300' : locked ? 'text-slate-600' : 'text-slate-400'}`} />
                  <span className="truncate">{item.label}</span>
                </span>
                {locked && <Lock className="w-3.5 h-3.5 text-rose-400/80 shrink-0" />}
                {item.id === 'connect' && connectBadgeCount > 0 && (
                  <span className="px-1.5 py-0.5 rounded-full bg-violet-600 text-[10px] font-bold text-white tabular-nums shrink-0">
                    {connectBadgeCount > 99 ? '99+' : connectBadgeCount}
                  </span>
                )}
                {item.id === 'upgrade' && trialInfo.state === 'active' && (
                  <span className={`text-[10px] font-mono shrink-0 ${trialInfo.isExpiringSoon ? 'text-amber-300' : 'text-sky-300'}`}>
                    {trialInfo.shortLabel}
                  </span>
                )}
                {item.id === 'upgrade' && trialInfo.isExpired && (
                  <span className="text-[10px] font-semibold text-rose-300 shrink-0">
                    Expired
                  </span>
                )}
              </button>
            );
          })}

        {/* Mobile-only quick language, theme & sound controls inside drawer */}
        <div className="lg:hidden pt-4 mt-4 border-t border-slate-800/70 space-y-2.5 px-1">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500 px-2">
            {t('common.settings', 'Preferences')}
          </p>
          <div className="grid grid-cols-4 gap-1.5 px-1">
            {SUPPORTED_LANGUAGES.map((item) => (
              <button
                key={item.code}
                type="button"
                onClick={() => {
                  sound.playTab();
                  setLanguage(item.code);
                }}
                className={`min-h-[40px] rounded-lg border text-xs font-medium flex flex-col items-center justify-center gap-0.5 transition ${
                  lang === item.code
                    ? 'border-violet-500 bg-violet-600/20 text-white'
                    : 'border-slate-800 bg-white/5 text-slate-300'
                }`}
                aria-label={item.nativeName}
              >
                <span className="text-sm leading-none">{item.flag}</span>
                <span className="text-[10px] uppercase font-mono">{item.code}</span>
              </button>
            ))}
          </div>
          <div className="flex items-center gap-2 px-1">
            <button
              type="button"
              onClick={() => {
                sound.playClick();
                toggleTheme();
              }}
              className="flex-1 min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-800 bg-white/5 text-xs font-medium text-slate-200"
            >
              {isDark ? <Sun className="w-3.5 h-3.5 text-amber-400" /> : <Moon className="w-3.5 h-3.5 text-violet-400" />}
              <span>{isDark ? t('common.lightTheme', 'Light') : t('common.darkTheme', 'Dark')}</span>
            </button>
            <button
              type="button"
              data-sound="none"
              onClick={() => sound.toggle()}
              className="flex-1 min-h-[40px] inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-800 bg-white/5 text-xs font-medium text-slate-200"
            >
              {soundOn ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
              <span>{soundOn ? 'Sound On' : 'Muted'}</span>
            </button>
          </div>
        </div>
      </nav>

      <div className="p-4 border-t border-slate-800/70 space-y-3 safe-pb">
        <div className="flex items-center gap-3 px-2">
          {safeExternalUrl(profile?.avatarUrl) ? (
            <img
              src={safeExternalUrl(profile?.avatarUrl)}
              alt={profile?.displayName || 'Learner'}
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

  const currentLangMeta = SUPPORTED_LANGUAGES.find((l) => l.code === lang) || SUPPORTED_LANGUAGES[0];

  const mobileBottomItems: Array<{ id: WorkspaceView; label: string; icon: typeof LayoutDashboard }> = [
    { id: 'dashboard', label: t('nav.overview', 'Home'), icon: LayoutDashboard },
    { id: 'lessons', label: t('nav.lessons', 'Learn'), icon: BookOpen },
    { id: 'coach', label: t('nav.coach', 'AI Coach'), icon: Mic },
    { id: 'progress', label: t('nav.progress', 'Progress'), icon: BarChart3 },
  ];

  const isDrawerSecondaryActive = !mobileBottomItems.some((item) => item.id === activeView);

  return (
    <div className="min-h-[100dvh] bg-[#060918] text-slate-100 flex overflow-x-clip" dir={dir}>
      {/* Desktop Sidebar */}
      <aside className="hidden lg:block w-64 shrink-0 border-e border-slate-800/70 bg-[#080d20] sticky top-0 h-screen">
        {sidebarContent}
      </aside>

      {/* Smooth Animated Mobile Drawer */}
      <div
        className={`fixed inset-0 z-50 lg:hidden ${
          mobileOpen ? 'pointer-events-auto' : 'pointer-events-none'
        }`}
        aria-hidden={!mobileOpen}
      >
        <div
          onClick={() => setMobileOpen(false)}
          className="fluentra-nav-overlay absolute inset-0 touch-none"
          data-open={mobileOpen ? 'true' : 'false'}
        />
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Workspace navigation"
          data-open={mobileOpen ? 'true' : 'false'}
          data-dir={dir}
          className="fluentra-nav-panel absolute top-0 bottom-0 end-0 bg-[#080d20] border-s border-slate-800 shadow-2xl safe-pt"
        >
          {sidebarContent}
        </div>
      </div>

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 border-b border-slate-800/70 bg-[#060918]/85 backdrop-blur-md safe-pt">
          <div className="h-12 sm:h-14 lg:h-16 px-2.5 sm:px-4 lg:px-8 flex items-center justify-between gap-2 sm:gap-4">
            <div className="flex items-center gap-1.5 sm:gap-3 min-w-0">
              <button
                type="button"
                onClick={() => {
                  sound.playClick();
                  setMobileOpen((v) => !v);
                }}
                className="lg:hidden min-w-[40px] min-h-[40px] flex items-center justify-center rounded-xl text-slate-200 active:scale-95 active:bg-white/10 transition-[transform,background-color] shrink-0"
                aria-label={mobileOpen ? 'Close menu' : 'Open menu'}
                aria-expanded={mobileOpen}
              >
                <HamburgerIcon open={mobileOpen} />
              </button>
              <div className="flex items-center gap-2 text-sm min-w-0">
                <span className="text-slate-500 hidden sm:inline">Fluentra</span>
                <span className="text-slate-600 hidden sm:inline">/</span>
                <h1 className="font-display font-semibold text-white truncate text-sm sm:text-base">
                  {VIEW_LABELS[activeView]}
                </h1>
              </div>
            </div>

          <div className="flex items-center gap-1 sm:gap-2.5 shrink-0 text-xs text-slate-400 tabular-nums">
            <span className="hidden md:inline">
              {profile?.streakDays ?? 1} {t('common.streak', 'day streak')}
            </span>
            <span className="hidden md:inline text-slate-700">·</span>
            <span className="font-mono text-sky-300 font-medium whitespace-nowrap text-[11px] sm:text-xs px-1">
              {profile?.xp ?? 0} {t('common.xp', 'XP')}
            </span>

            {/* Language Selector Dropdown (header on tablet/desktop, drawer on compact phone) */}
            <div className="relative hidden sm:block" ref={langMenuRef}>
              <button
                type="button"
                onClick={() => setLangMenuOpen((v) => !v)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-700/80 bg-white/5 hover:bg-white/10 text-xs font-medium text-slate-200 transition"
                title={t('common.changeLanguage')}
              >
                <Globe className="w-3.5 h-3.5 text-sky-400" />
                <span className="text-sm">{currentLangMeta.flag}</span>
                <span className="hidden sm:inline uppercase text-[11px] font-mono">{lang}</span>
              </button>

              {langMenuOpen && (
                <div className="absolute right-0 rtl:right-auto rtl:left-0 mt-1.5 w-40 py-1 rounded-xl bg-[#080d20] border border-slate-700 shadow-2xl z-50">
                  {SUPPORTED_LANGUAGES.map((item) => (
                    <button
                      key={item.code}
                      type="button"
                      onClick={() => {
                        sound.playTab();
                        setLanguage(item.code);
                        setLangMenuOpen(false);
                      }}
                      className={`w-full flex items-center justify-between px-3 py-2 text-xs text-left rtl:text-right transition ${
                        lang === item.code
                          ? 'text-violet-300 font-semibold bg-violet-600/15'
                          : 'text-slate-300 hover:text-white hover:bg-white/5'
                      }`}
                    >
                      <span className="flex items-center gap-2">
                        <span>{item.flag}</span>
                        <span>{item.nativeName}</span>
                      </span>
                      {lang === item.code && <Check className="w-3.5 h-3.5 text-violet-400" />}
                    </button>
                  ))}
                </div>
              )}
            </div>

            {/* Dark / Light Theme Toggle */}
            <button
              type="button"
              onClick={() => {
                sound.playClick();
                toggleTheme();
              }}
              aria-label={isDark ? t('common.lightTheme') : t('common.darkTheme')}
              title={isDark ? t('common.lightTheme') : t('common.darkTheme')}
              className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/5 transition-colors"
            >
              {isDark ? (
                <Sun className="w-4 h-4 text-amber-400" />
              ) : (
                <Moon className="w-4 h-4 text-violet-400" />
              )}
            </button>

            {/* Sound Toggle (hidden on narrow phone, available in drawer) */}
            <button
              type="button"
              data-sound="none"
              onClick={() => sound.toggle()}
              aria-label={soundOn ? t('common.soundOff') : t('common.soundOn')}
              title={soundOn ? t('common.soundOn') : t('common.soundOff')}
              className="hidden sm:inline-flex p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/5 transition-colors"
            >
              {soundOn ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
            </button>
          </div>
          </div>

          {/* Global always-visible real-time trial status bar synchronized to server time & local IANA timezone */}
          <GlobalTrialStatusBar onNavigate={handleNav} />
        </header>

        {/* Email verification notice for unverified email/password accounts */}
        {!isVerified && (
          <div className="bg-amber-500/10 border-b border-amber-500/25 px-3 sm:px-4 lg:px-8 py-2 sm:py-2.5 flex flex-wrap items-center justify-between gap-2 sm:gap-3 text-[11px] sm:text-xs">
            <p className="text-amber-200">
              Please verify your email address to enable full cloud saving across devices.
              {verifyMsg ? ` — ${verifyMsg}` : ''}
            </p>
            <div className="flex items-center gap-2">
              <button
                onClick={() => void handleResend()}
                disabled={verifyBusy}
                className="px-2.5 py-1 sm:px-3 sm:py-1.5 rounded-md bg-amber-500/20 hover:bg-amber-500/30 text-amber-100 font-medium transition-colors whitespace-nowrap"
              >
                Resend Email
              </button>
              <button
                onClick={() => void handleCheckVerified()}
                disabled={verifyBusy}
                className="inline-flex items-center gap-1 px-2.5 py-1 sm:px-3 sm:py-1.5 rounded-md border border-amber-500/40 text-amber-100 hover:bg-amber-500/15 font-medium transition-colors whitespace-nowrap"
              >
                <RefreshCw className="w-3 h-3" />
                I&apos;ve Verified
              </button>
            </div>
          </div>
        )}

        <main className="flex-1 min-w-0 p-3 sm:p-5 lg:p-8 pb-[74px] lg:pb-8 max-w-7xl w-full mx-auto">
          {children}
        </main>
      </div>

      {/* Mobile Bottom Navigation Bar (thumb-reachable, compact <=15% total sticky chrome) */}
      <nav
        aria-label="Mobile quick navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 border-t border-slate-800/80 bg-[#080d20]/95 backdrop-blur-md safe-pb"
      >
        <div className="grid grid-cols-5 h-[52px]">
          {mobileBottomItems.map((item) => {
            const Icon = item.icon;
            const active = activeView === item.id;
            const locked = trialInfo.isExpired && PREMIUM_VIEWS.has(item.id);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNav(locked ? 'upgrade' : item.id)}
                className={`relative flex flex-col items-center justify-center gap-0.5 min-h-[44px] px-1 transition-colors active:scale-95 ${
                  active ? 'text-violet-300' : locked ? 'text-slate-600' : 'text-slate-400 active:text-white'
                }`}
              >
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute top-0 w-7 h-0.5 rounded-full bg-violet-400"
                  />
                )}
                <Icon className="w-4 h-4 shrink-0" />
                <span className="text-[10px] font-medium truncate max-w-full leading-tight">
                  {item.label}
                </span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setMobileOpen(true)}
            className={`relative flex flex-col items-center justify-center gap-0.5 min-h-[44px] px-1 transition-colors active:scale-95 ${
              isDrawerSecondaryActive ? 'text-violet-300' : 'text-slate-400 active:text-white'
            }`}
            aria-label="Open full navigation menu"
          >
            {isDrawerSecondaryActive && (
              <span
                aria-hidden="true"
                className="absolute top-0 w-7 h-0.5 rounded-full bg-violet-400"
              />
            )}
            <Menu className="w-4 h-4 shrink-0" />
            <span className="text-[10px] font-medium leading-tight">More</span>
          </button>
        </div>
      </nav>

      {/* Global Real-Time Incoming Call & Active LiveKit Video Call Overlay */}
      <IncomingCallOverlay />
    </div>
  );
}
