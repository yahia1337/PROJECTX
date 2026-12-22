import { useEffect, useRef } from 'react';
import { ArrowRight, Globe, Moon, Sun } from 'lucide-react';
import { SUPPORTED_LANGUAGES, useTranslation } from '../lib/i18n';
import { useTheme } from '../lib/theme';
import { sound } from '../lib/sound';

export interface LandingNavLink {
  label: string;
  href: string;
}

interface HamburgerIconProps {
  open: boolean;
}

/**
 * Classic three-line hamburger icon with smooth GPU-composited morph to an X.
 * Uses pure transform + opacity with zero overshoot or bounce.
 */
export function HamburgerIcon({ open }: HamburgerIconProps) {
  return (
    <span className="fluentra-hamburger" data-open={open ? 'true' : 'false'} aria-hidden="true">
      <span className="fluentra-hamburger-line fluentra-hamburger-line--top" />
      <span className="fluentra-hamburger-line fluentra-hamburger-line--mid" />
      <span className="fluentra-hamburger-line fluentra-hamburger-line--bot" />
    </span>
  );
}

interface LandingMobileNavTriggerProps {
  isOpen: boolean;
  onToggle: () => void;
  buttonRef: React.RefObject<HTMLButtonElement | null>;
}

export function LandingMobileNavTrigger({
  isOpen,
  onToggle,
  buttonRef,
}: LandingMobileNavTriggerProps) {
  return (
    <button
      ref={buttonRef}
      type="button"
      onClick={() => {
        sound.playClick();
        onToggle();
      }}
      aria-label={isOpen ? 'Close navigation menu' : 'Open navigation menu'}
      aria-expanded={isOpen}
      aria-controls="fluentra-mobile-nav-panel"
      className="md:hidden inline-flex items-center justify-center w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl text-slate-200 active:scale-95 active:bg-white/10 transition-[transform,background-color] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
    >
      <HamburgerIcon open={isOpen} />
    </button>
  );
}

interface LandingMobileNavProps {
  isOpen: boolean;
  onClose: () => void;
  triggerRef: React.RefObject<HTMLButtonElement | null>;
  links: LandingNavLink[];
  isAuthenticated: boolean;
  onGetStarted: () => void;
  onSignIn: () => void;
  onOpenDashboard: () => void;
}

export function LandingMobileNav({
  isOpen,
  onClose,
  triggerRef,
  links,
  isAuthenticated,
  onGetStarted,
  onSignIn,
  onOpenDashboard,
}: LandingMobileNavProps) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const closeBtnRef = useRef<HTMLButtonElement | null>(null);
  const wasOpenRef = useRef(false);

  const { lang, setLanguage, dir } = useTranslation();
  const { isDark, toggleTheme } = useTheme();

  // Auto-close when viewport grows past mobile breakpoint (e.g., foldable unfolded or tablet rotated)
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(min-width: 768px)');
    const handleViewportChange = (e: MediaQueryListEvent) => {
      if (e.matches && isOpen) {
        onClose();
      }
    };
    if (mq.addEventListener) {
      mq.addEventListener('change', handleViewportChange);
      return () => mq.removeEventListener('change', handleViewportChange);
    }
    mq.addListener(handleViewportChange);
    return () => mq.removeListener(handleViewportChange);
  }, [isOpen, onClose]);

  // Body & root scroll lock (preserves scroll position cleanly on iOS Safari & Android browsers)
  useEffect(() => {
    if (!isOpen) return;

    const html = document.documentElement;
    const body = document.body;
    const prevHtmlOverflow = html.style.overflow;
    const prevBodyOverflow = body.style.overflow;
    const prevBodyOverscroll = body.style.overscrollBehavior;

    html.style.overflow = 'hidden';
    body.style.overflow = 'hidden';
    body.style.overscrollBehavior = 'none';

    return () => {
      html.style.overflow = prevHtmlOverflow;
      body.style.overflow = prevBodyOverflow;
      body.style.overscrollBehavior = prevBodyOverscroll;
    };
  }, [isOpen]);

  // Focus management, Escape key dismissal, and Tab focus trap
  useEffect(() => {
    if (isOpen) {
      wasOpenRef.current = true;
      const focusTimer = window.setTimeout(() => {
        closeBtnRef.current?.focus({ preventScroll: true });
      }, 60);

      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === 'Escape') {
          e.preventDefault();
          onClose();
          return;
        }

        if (e.key === 'Tab' && panelRef.current) {
          const focusable = panelRef.current.querySelectorAll<HTMLElement>(
            'a[href], button:not([disabled]), [tabindex]:not([tabindex="-1"])'
          );
          if (focusable.length === 0) return;

          const first = focusable[0];
          const last = focusable[focusable.length - 1];
          const active = document.activeElement as HTMLElement | null;

          if (e.shiftKey) {
            if (!active || active === first || !panelRef.current.contains(active)) {
              e.preventDefault();
              last.focus();
            }
          } else if (!active || active === last || !panelRef.current.contains(active)) {
            e.preventDefault();
            first.focus();
          }
        }
      };

      document.addEventListener('keydown', handleKeyDown);
      return () => {
        window.clearTimeout(focusTimer);
        document.removeEventListener('keydown', handleKeyDown);
      };
    }

    if (wasOpenRef.current) {
      wasOpenRef.current = false;
      triggerRef.current?.focus({ preventScroll: true });
    }
  }, [isOpen, onClose, triggerRef]);

  const handleLinkClick = () => {
    sound.playTab();
    onClose();
  };

  const handleAction = (action: () => void) => {
    sound.playClick();
    onClose();
    // Run right after closing frame begins so transitions remain crisp
    window.setTimeout(action, 90);
  };

  const authDelayStart = 70 + links.length * 45 + 35;

  return (
    <div
      className={`md:hidden fixed inset-0 z-[60] ${
        isOpen ? 'pointer-events-auto' : 'pointer-events-none'
      }`}
      aria-hidden={!isOpen}
      dir={dir}
    >
      {/* Sophisticated semi-transparent overlay with gentle fade */}
      <div
        onClick={onClose}
        aria-hidden="true"
        className="fluentra-nav-overlay absolute inset-0 touch-none"
        data-open={isOpen ? 'true' : 'false'}
      />

      {/* Slide-in navigation panel */}
      <div
        ref={panelRef}
        id="fluentra-mobile-nav-panel"
        role="dialog"
        aria-modal="true"
        aria-label="Fluentra mobile navigation"
        data-open={isOpen ? 'true' : 'false'}
        data-dir={dir}
        className="fluentra-nav-panel absolute top-0 bottom-0 end-0 flex flex-col bg-[#080d20] border-s border-slate-800/80 shadow-[-16px_0_48px_-12px_rgba(0,0,0,0.5)] rtl:shadow-[16px_0_48px_-12px_rgba(0,0,0,0.5)]"
      >
        {/* Top bar aligned with landing navbar and honoring safe-area-inset-top */}
        <div className="safe-pt shrink-0 border-b border-slate-800/70">
          <div className="h-14 px-5 flex items-center justify-between gap-4">
            <a
              href="#top"
              onClick={handleLinkClick}
              className="font-display text-lg font-bold tracking-tight text-white whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 rounded-md px-0.5"
              tabIndex={isOpen ? 0 : -1}
            >
              Fluentra
            </a>
            <button
              ref={closeBtnRef}
              type="button"
              onClick={() => {
                sound.playClick();
                onClose();
              }}
              aria-label="Close navigation menu"
              tabIndex={isOpen ? 0 : -1}
              className="inline-flex items-center justify-center w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl text-slate-200 active:scale-95 active:bg-white/10 transition-[transform,background-color] duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
            >
              <HamburgerIcon open={isOpen} />
            </button>
          </div>
        </div>

        {/* Scrollable inner body ensures accessibility on short/landscape screens */}
        <div className="flex-1 overflow-y-auto overscroll-contain px-5 py-6 flex flex-col justify-between gap-8">
          <div>
            <nav aria-label="Primary mobile navigation" className="flex flex-col">
              {links.map((item, idx) => (
                <a
                  key={item.href}
                  href={item.href}
                  onClick={handleLinkClick}
                  tabIndex={isOpen ? 0 : -1}
                  data-open={isOpen ? 'true' : 'false'}
                  style={{
                    transitionDelay: isOpen ? `${70 + idx * 45}ms` : '0ms',
                  }}
                  className="fluentra-nav-item group flex items-center justify-between py-3.5 min-h-[50px] border-b border-slate-800/60 text-base font-display font-semibold tracking-tight text-slate-100 active:text-violet-300 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 rounded-sm"
                >
                  <span>{item.label}</span>
                  <ArrowRight className="w-4 h-4 text-slate-500 rtl:rotate-180 shrink-0 transition-transform duration-200 group-active:translate-x-1 rtl:group-active:-translate-x-1" />
                </a>
              ))}
            </nav>

            {/* Primary & Secondary Authentication Actions */}
            <div className="mt-7 flex flex-col gap-3">
              <button
                type="button"
                onClick={() =>
                  handleAction(isAuthenticated ? onOpenDashboard : onGetStarted)
                }
                tabIndex={isOpen ? 0 : -1}
                data-open={isOpen ? 'true' : 'false'}
                style={{
                  transitionDelay: isOpen ? `${authDelayStart}ms` : '0ms',
                }}
                className="fluentra-nav-item w-full min-h-[48px] px-5 py-3 rounded-xl bg-violet-600 active:bg-violet-500 text-white text-sm font-semibold inline-flex items-center justify-center gap-2 transition-[background-color,transform] duration-150 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
              >
                <span>{isAuthenticated ? 'Open Workspace' : 'Start 3-Day Free Trial'}</span>
                <ArrowRight className="w-4 h-4 rtl:rotate-180 shrink-0" />
              </button>

              {!isAuthenticated && (
                <button
                  type="button"
                  onClick={() => handleAction(onSignIn)}
                  tabIndex={isOpen ? 0 : -1}
                  data-open={isOpen ? 'true' : 'false'}
                  style={{
                    transitionDelay: isOpen ? `${authDelayStart + 45}ms` : '0ms',
                  }}
                  className="fluentra-nav-item w-full min-h-[48px] px-5 py-3 rounded-xl border border-slate-700/80 bg-transparent active:bg-white/5 text-slate-100 text-sm font-semibold inline-flex items-center justify-center transition-[background-color,transform] duration-150 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
                >
                  Sign In
                </button>
              )}
            </div>
          </div>

          {/* Refined Language & Theme controls */}
          <div
            data-open={isOpen ? 'true' : 'false'}
            style={{
              transitionDelay: isOpen ? `${authDelayStart + 90}ms` : '0ms',
            }}
            className="fluentra-nav-item pt-5 border-t border-slate-800/70 space-y-3"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-slate-400">
                <Globe className="w-3.5 h-3.5" />
                Language
              </span>
              <button
                type="button"
                onClick={() => {
                  sound.playClick();
                  toggleTheme();
                }}
                tabIndex={isOpen ? 0 : -1}
                className="inline-flex items-center gap-1.5 min-h-[36px] px-3 rounded-lg border border-slate-700/70 text-xs font-medium text-slate-200 active:bg-white/10 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
              >
                {isDark ? (
                  <Sun className="w-3.5 h-3.5 text-amber-400" />
                ) : (
                  <Moon className="w-3.5 h-3.5 text-violet-400" />
                )}
                <span>{isDark ? 'Light' : 'Dark'}</span>
              </button>
            </div>

            <div className="grid grid-cols-4 gap-1.5">
              {SUPPORTED_LANGUAGES.map((item) => {
                const active = lang === item.code;
                return (
                  <button
                    key={item.code}
                    type="button"
                    onClick={() => {
                      sound.playTab();
                      setLanguage(item.code);
                    }}
                    tabIndex={isOpen ? 0 : -1}
                    aria-label={item.nativeName}
                    className={`min-h-[42px] rounded-lg border text-xs font-medium flex flex-col items-center justify-center gap-0.5 transition-colors active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 ${
                      active
                        ? 'border-violet-500/70 bg-violet-600/15 text-white'
                        : 'border-slate-800 bg-transparent text-slate-400 active:bg-white/5'
                    }`}
                  >
                    <span className="text-sm leading-none">{item.flag}</span>
                    <span className="text-[10px] font-mono uppercase">{item.code}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        {/* Bottom safe-area cushion for iPhone home indicator / Android gesture bar */}
        <div className="safe-pb shrink-0 px-5 pb-3 pt-1">
          <p className="text-[11px] text-slate-500 text-center">
            Fluentra · A1 to C1 English Mastery
          </p>
        </div>
      </div>
    </div>
  );
}
