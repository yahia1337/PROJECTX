import { useEffect, useRef, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { Volume2, VolumeX } from 'lucide-react';
import { sound } from '../lib/sound';

interface FluentraIntroProps {
  ready: boolean;
  onFinish: () => void;
}

const LETTERS = ['F', 'l', 'u', 'e', 'n', 't', 'r', 'a'];

export function FluentraIntro({ ready, onFinish }: FluentraIntroProps) {
  const [minElapsed, setMinElapsed] = useState(false);
  const [exiting, setExiting] = useState(false);
  const [soundOn, setSoundOn] = useState(() => sound.isEnabled());
  const onFinishRef = useRef(onFinish);
  onFinishRef.current = onFinish;

  useEffect(() => {
    const unsub = sound.subscribe(setSoundOn);
    // Attempt immediate gentle chime (plays if browser allows autoplay)
    const played = sound.playIntroChime();
    const unlockOnce = () => {
      if (!played) {
        sound.unlock();
        sound.playIntroChime();
      }
      window.removeEventListener('pointerdown', unlockOnce);
      window.removeEventListener('keydown', unlockOnce);
    };
    if (!played) {
      window.addEventListener('pointerdown', unlockOnce, { once: true });
      window.addEventListener('keydown', unlockOnce, { once: true });
    }

    const prefersReduced =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const timer = window.setTimeout(() => setMinElapsed(true), prefersReduced ? 300 : 1400);
    let maxDoneTimer: number | null = null;
    const maxTimer = window.setTimeout(() => {
      setMinElapsed(true);
      setExiting(true);
      maxDoneTimer = window.setTimeout(() => onFinishRef.current(), 220);
    }, 3200);
    return () => {
      unsub();
      window.clearTimeout(timer);
      window.clearTimeout(maxTimer);
      if (maxDoneTimer !== null) window.clearTimeout(maxDoneTimer);
      window.removeEventListener('pointerdown', unlockOnce);
      window.removeEventListener('keydown', unlockOnce);
    };
  }, []);

  useEffect(() => {
    if (minElapsed && !exiting) {
      setExiting(true);
      const done = window.setTimeout(() => onFinishRef.current(), 420);
      return () => window.clearTimeout(done);
    }
  }, [minElapsed, ready, exiting]);

  const handleSkip = () => {
    if (exiting) return;
    sound.playTab();
    setExiting(true);
    window.setTimeout(onFinish, 220);
  };

  const handleToggleSound = () => {
    const next = sound.toggle();
    if (next) sound.playIntroChime(true);
  };

  return (
    <AnimatePresence>
      {!exiting && (
        <motion.div
          key="fluentra-intro"
          initial={{ opacity: 1 }}
          exit={{ opacity: 0, y: -12 }}
          transition={{ duration: 0.42, ease: [0.16, 1, 0.3, 1] }}
          className="fixed inset-0 z-[100] flex flex-col items-center justify-center overflow-hidden select-none"
          style={{ backgroundColor: '#060918', color: '#f8fafc' }}
          role="status"
          aria-label="Loading Fluentra"
        >
          {/* Ambient radial violet & blue bloom */}
          <motion.div
            initial={{ opacity: 0.7, scale: 0.92 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.9, ease: [0.16, 1, 0.3, 1] }}
            className="pointer-events-none absolute w-[520px] h-[520px] rounded-full"
            style={{
              background:
                'radial-gradient(circle, rgba(124,58,237,0.22) 0%, rgba(56,189,248,0.08) 42%, rgba(6,9,24,0) 72%)',
            }}
          />

          <div dir="ltr" className="relative flex flex-col items-center">
            {/* Minimalist Fluentra Monogram */}
            <motion.div
              initial={{ opacity: 1, scale: 0.92, y: 4 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
              className="mb-5 w-14 h-14 rounded-2xl border border-violet-400/30 flex items-center justify-center shadow-[0_0_40px_-10px_rgba(124,58,237,0.55)]"
              style={{ backgroundColor: 'rgba(13, 19, 48, 0.9)' }}
            >
              <svg
                viewBox="0 0 36 36"
                className="w-8 h-8"
                fill="none"
                aria-hidden="true"
              >
                <defs>
                  <linearGradient id="fluentraLogoGrad" x1="4" y1="4" x2="32" y2="32" gradientUnits="userSpaceOnUse">
                    <stop offset="0%" stopColor="#a78bfa" />
                    <stop offset="100%" stopColor="#38bdf8" />
                  </linearGradient>
                </defs>
                <motion.path
                  d="M10 26V11C10 9.89543 10.8954 9 12 9H26"
                  stroke="url(#fluentraLogoGrad)"
                  strokeWidth="3.2"
                  strokeLinecap="round"
                  initial={{ pathLength: 0 }}
                  animate={{ pathLength: 1 }}
                  transition={{ duration: 0.75, ease: [0.16, 1, 0.3, 1] }}
                />
                <motion.path
                  d="M10 18H21.5"
                  stroke="url(#fluentraLogoGrad)"
                  strokeWidth="3.2"
                  strokeLinecap="round"
                  initial={{ pathLength: 0 }}
                  animate={{ pathLength: 1 }}
                  transition={{ duration: 0.6, delay: 0.2, ease: [0.16, 1, 0.3, 1] }}
                />
              </svg>
            </motion.div>

            {/* Staggered Wordmark (explicit LTR so RTL locale never reverses letter order) */}
            <div dir="ltr" className="flex items-center overflow-hidden py-1" aria-hidden="true">
              {LETTERS.map((char, idx) => (
                <motion.span
                  key={`${char}-${idx}`}
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{
                    duration: 0.45,
                    delay: 0.22 + idx * 0.045,
                    ease: [0.16, 1, 0.3, 1],
                  }}
                  className="font-display text-4xl sm:text-5xl font-bold tracking-tight text-white"
                >
                  {char}
                </motion.span>
              ))}
            </div>
            <span className="sr-only">Fluentra</span>

            {/* Quiet Tagline */}
            <motion.p
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.55, delay: 0.68, ease: [0.16, 1, 0.3, 1] }}
              className="mt-3 text-xs sm:text-sm text-slate-400 tracking-wide"
            >
              Your English. Your World.
            </motion.p>

            {/* Minimal Hairline Progress Track */}
            <div className="mt-8 w-44 h-[2px] rounded-full bg-slate-800/90 overflow-hidden">
              <motion.div
                initial={{ scaleX: 0 }}
                animate={{ scaleX: 1 }}
                transition={{ duration: 1.65, delay: 0.15, ease: [0.22, 1, 0.36, 1] }}
                className="h-full w-full origin-left bg-gradient-to-r from-violet-500 to-sky-400"
              />
            </div>
          </div>

          <div dir="ltr" className="absolute bottom-[calc(1.5rem+env(safe-area-inset-bottom,0px))] flex items-center gap-4">
            <button
              type="button"
              data-sound="none"
              onClick={handleToggleSound}
              aria-label={soundOn ? 'Mute sound effects' : 'Enable sound effects'}
              className="inline-flex items-center gap-1.5 min-h-[44px] text-xs text-slate-500 hover:text-slate-300 transition-colors px-3 py-2"
            >
              {soundOn ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
              <span>{soundOn ? 'Sound on' : 'Muted'}</span>
            </button>
            <span className="text-slate-700" aria-hidden="true">·</span>
            <button
              type="button"
              data-sound="none"
              onClick={handleSkip}
              className="min-h-[44px] text-xs text-slate-500 hover:text-slate-300 transition-colors px-3 py-2"
            >
              Skip intro
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
