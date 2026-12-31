import { useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import {
  ArrowRight,
  BookOpen,
  Check,
  ChevronDown,
  Globe,
  Headphones,
  MessageSquare,
  Mic,
  PenTool,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { AI_COACHES, CEFR_LEVELS, CefrLevel, PlatformConfig } from '../types/fluentra';
import { sound } from '../lib/sound';
import { safeExternalUrl } from '../lib/sanitize';
import { SUPPORTED_LANGUAGES, useTranslation } from '../lib/i18n';
import {
  LandingMobileNav,
  LandingMobileNavTrigger,
  LandingNavLink,
} from './LandingMobileNav';

const LANDING_NAV_LINKS: LandingNavLink[] = [
  { label: 'Speaking Coach', href: '#coach' },
  { label: 'CEFR Path', href: '#curriculum' },
  { label: 'Skills', href: '#skills' },
  { label: 'Pricing', href: '#pricing' },
];

interface LandingPageProps {
  config: PlatformConfig;
  isAuthenticated: boolean;
  onGetStarted: () => void;
  onSignIn: () => void;
  onOpenDashboard: () => void;
}

const SKILL_SHOWCASE = [
  {
    name: 'Speaking',
    summary: 'Unscripted voice dialogue tuned to your pace with natural follow-up questions.',
    icon: Mic,
    span: 'lg:col-span-2',
  },
  {
    name: 'Listening',
    summary: 'Train your ear for fast connected speech, nuance, and indirect workplace cues.',
    icon: Headphones,
    span: 'lg:col-span-1',
  },
  {
    name: 'Reading',
    summary: 'Dissect editorial essays, briefs, and long-form stories with comprehension checks.',
    icon: BookOpen,
    span: 'lg:col-span-1',
  },
  {
    name: 'Writing',
    summary: 'Draft emails and essays and receive structured rubric feedback plus teacher review.',
    icon: PenTool,
    span: 'lg:col-span-2',
  },
  {
    name: 'Grammar',
    summary: 'See gentle corrections anchored to what you actually tried to say.',
    icon: MessageSquare,
    span: 'lg:col-span-1',
  },
  {
    name: 'Vocabulary',
    summary: 'Upgrade everyday phrases with natural collocations in context.',
    icon: Sparkles,
    span: 'lg:col-span-1',
  },
  {
    name: 'Pronunciation & Idioms',
    summary: 'Master sentence stress, schwa reduction, and contemporary expressions.',
    icon: Volume2,
    span: 'lg:col-span-1',
  },
];

const SAMPLE_TESTIMONIALS = [
  {
    quote:
      'After six weeks of daily 15-minute mock stand-ups with Marcus, I stopped translating in my head during client calls.',
    name: 'Camila Duarte',
    role: 'Product Manager · São Paulo',
    outcome: 'Progressed from B1 to B2 speaking fluency',
  },
  {
    quote:
      'The gentle grammar notes after each turn feel like a thoughtful mentor rather than red ink on a textbook page.',
    name: 'Kenji Takahashi',
    role: 'Staff Engineer · Osaka',
    outcome: 'Raised writing review score from 74% to 91%',
  },
  {
    quote:
      'I assign CEFR lessons and review student writing inside one clean workspace instead of juggling four separate tools.',
    name: 'Hannah Lindholm',
    role: 'Senior English Instructor · Gothenburg',
    outcome: 'Manages 3 international B2–C1 cohorts',
  },
];

const FAQS = [
  {
    q: 'How is Fluentra different from traditional flashcard apps?',
    a: 'Fluentra centers on real conversation, structured CEFR reading/listening/writing modules, and contextual corrections rather than isolated word memorization.',
  },
  {
    q: 'Which CEFR levels does Fluentra support?',
    a: 'Every learner starts at the right point from A1 Beginner through C1 Advanced. Your speaking partner dynamically adjusts vocabulary, idioms, and speed to match your level.',
  },
  {
    q: 'Can I use my microphone to practice speaking?',
    a: 'Yes. Record spoken responses directly in your browser, receive automatic transcription, hear realistic AI voice playback, and review instant grammar and pronunciation tips.',
  },
  {
    q: 'Are teachers and institutions supported?',
    a: 'Yes. Fluentra includes dedicated Teacher and Admin dashboards for creating lessons, drafting quizzes, issuing assignments, reviewing writing, and tracking platform usage.',
  },
];

export function LandingPage({
  config,
  isAuthenticated,
  onGetStarted,
  onSignIn,
  onOpenDashboard,
}: LandingPageProps) {
  const { lang, setLanguage, dir } = useTranslation();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const mobileMenuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const [selectedCefr, setSelectedCefr] = useState<CefrLevel>('B1');
  const [mobilePlanTab, setMobilePlanTab] = useState<'Starter' | 'Pro Learner' | 'Teacher & Cohort'>('Pro Learner');
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [imgFailed, setImgFailed] = useState<Record<string, boolean>>({});
  const [soundOn, setSoundOn] = useState(() => sound.isEnabled());

  useEffect(() => {
    return sound.subscribe(setSoundOn);
  }, []);

  const activeLevel = CEFR_LEVELS.find((l) => l.code === selectedCefr) || CEFR_LEVELS[2];

  const handlePrimaryAction = () => {
    if (isAuthenticated) {
      onOpenDashboard();
    } else {
      onGetStarted();
    }
  };

  return (
    <div className="min-h-[100dvh] bg-[#060918] text-slate-100 overflow-x-clip" dir={dir}>
      {/* Announcement Banner (admin controlled) */}
      {config.announcementBanner && (
        <div className="bg-violet-950/60 border-b border-violet-500/20 px-4 sm:px-6 py-2 text-center text-xs text-violet-200">
          {config.announcementBanner}
        </div>
      )}

      {/* Strict 3-Zone Top Bar Contract (Desktop unchanged + Classic Mobile Hamburger) */}
      <header className="sticky top-0 z-40 border-b border-slate-800/70 bg-[#060918]/85 backdrop-blur-md safe-pt">
        <div className="max-w-7xl mx-auto safe-header-px h-12 sm:h-16 flex items-center justify-between gap-4 sm:gap-8">
          {/* Zone 1: Single text element wordmark */}
          <a
            href="#top"
            className="font-display text-lg font-bold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            Fluentra
          </a>

          {/* Zone 2: 4 concise single-line nav links (Desktop) */}
          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-400">
            {LANDING_NAV_LINKS.map((link) => (
              <a
                key={link.href}
                href={link.href}
                className="hover:text-white transition-colors whitespace-nowrap shrink-0"
              >
                {link.label}
              </a>
            ))}
          </nav>

          {/* Zone 3: Desktop primary action + Mobile quick sign-in / animated hamburger trigger */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            {!isAuthenticated && (
              <button
                type="button"
                onClick={onSignIn}
                className="sm:hidden min-h-[38px] px-2 text-xs font-semibold text-slate-300 active:text-white transition-colors whitespace-nowrap"
              >
                Sign in
              </button>
            )}
            <button
              onClick={handlePrimaryAction}
              className="inline-flex items-center justify-center px-3 sm:px-4 py-1.5 sm:py-2 min-h-[38px] sm:min-h-0 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
            >
              {isAuthenticated ? 'Open Workspace' : 'Get Started'}
            </button>
            <LandingMobileNavTrigger
              isOpen={mobileMenuOpen}
              onToggle={() => setMobileMenuOpen((v) => !v)}
              buttonRef={mobileMenuTriggerRef}
            />
          </div>
        </div>
      </header>

      <LandingMobileNav
        isOpen={mobileMenuOpen}
        onClose={() => setMobileMenuOpen(false)}
        triggerRef={mobileMenuTriggerRef}
        links={LANDING_NAV_LINKS}
        isAuthenticated={isAuthenticated}
        onGetStarted={onGetStarted}
        onOpenDashboard={onOpenDashboard}
      />

      <main id="top">
        {/* Hero Section */}
        <section className="hero-radial pt-5 pb-8 sm:pt-16 sm:pb-20 lg:pt-24 lg:pb-28 border-b border-slate-800/60">
          <div className="max-w-7xl mx-auto px-4 sm:px-6">
            <div className="grid lg:grid-cols-12 gap-5 sm:gap-8 lg:gap-12 items-center">
              <motion.div
                initial={{ opacity: 0, y: 18 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.45, ease: [0.16, 1, 0.3, 1] }}
                className="lg:col-span-6 min-w-0"
              >
                <p className="text-[11px] sm:text-sm font-medium text-sky-300 mb-2 sm:mb-4 tracking-wide">
                  AI-Powered English Education · A1 to C1
                </p>
                <h1
                  className="font-display font-bold tracking-tight text-white leading-[1.08] mb-3 sm:mb-6"
                  style={{ fontSize: 'clamp(1.75rem, 5vw, 4rem)', textWrap: 'balance' }}
                >
                  Your English. Your World. Your Fluentra.
                </h1>
                <p className="text-sm sm:text-base lg:text-lg text-slate-300 leading-relaxed max-w-xl mb-5 sm:mb-8">
                  Practice real spoken English with adaptive AI conversation partners, structured CEFR modules,
                  writing feedback, and personal progress analytics built for serious learners.
                </p>

                <div className="flex flex-col sm:flex-row sm:flex-wrap sm:items-center gap-2 sm:gap-4">
                  <button
                    onClick={handlePrimaryAction}
                    className="fluentra-tap w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 sm:px-6 py-3 min-h-[48px] sm:min-h-[44px] rounded-xl sm:rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-sm font-semibold transition-colors whitespace-nowrap shadow-lg shadow-violet-950/40 sm:shadow-none"
                  >
                    {isAuthenticated ? 'Continue Learning' : 'Start 3-Day Free Trial'}
                    <ArrowRight className="w-4 h-4" />
                  </button>
                  {!isAuthenticated && (
                    <button
                      onClick={onSignIn}
                      className="inline-flex items-center justify-center text-sm font-medium text-slate-400 hover:text-white underline-offset-4 hover:underline transition-colors whitespace-nowrap px-2 py-2 min-h-[44px]"
                    >
                      Sign in
                    </button>
                  )}
                </div>
              </motion.div>

              <motion.div
                initial={{ opacity: 0, y: 20 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.55, delay: 0.08, ease: [0.16, 1, 0.3, 1] }}
                className="lg:col-span-6 min-w-0"
              >
                <div className="relative rounded-2xl overflow-hidden border border-slate-700/60 bg-[#0b1026] subtle-glow">
                  {!imgFailed.hero ? (
                    <img
                      src="/src/assets/images/hero_fluentra_studio_1797688315670.jpg"
                      alt="Fluentra modern twilight language studio"
                      referrerPolicy="no-referrer"
                      onError={() => setImgFailed((p) => ({ ...p, hero: true }))}
                      className="w-full h-[200px] sm:h-[320px] lg:h-[420px] object-cover"
                    />
                  ) : (
                    <div className="w-full h-[200px] sm:h-[320px] lg:h-[420px] bg-gradient-to-br from-violet-950 via-[#0b1026] to-sky-950 flex items-center justify-center">
                      <Mic className="w-10 h-10 sm:w-12 sm:h-12 text-violet-300/60" />
                    </div>
                  )}
                  <div className="absolute inset-0 bg-gradient-to-t from-[#060918]/90 via-[#060918]/20 to-transparent" />
                  <div className="absolute bottom-3.5 left-3.5 right-3.5 sm:bottom-5 sm:left-5 sm:right-5 flex items-end justify-between gap-2.5 sm:gap-4">
                    <div className="min-w-0">
                      <p className="text-[11px] sm:text-xs text-slate-300 mb-0.5 sm:mb-1 truncate">Live Coaching Studio · B2 Workplace Track</p>
                      <p className="font-display text-sm sm:text-lg font-semibold text-white leading-snug">
                        “Let’s walk through how you pitched that roadmap decision.”
                      </p>
                    </div>
                    <span className="inline-block font-mono text-[11px] sm:text-xs text-sky-300 tabular-nums whitespace-nowrap shrink-0">
                      94% clarity
                    </span>
                  </div>
                </div>
              </motion.div>
            </div>

            {/* Clean Proof Metrics Row */}
            <div className="mt-8 pt-6 sm:mt-14 sm:pt-8 border-t border-slate-800/70 grid grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-8">
              <div>
                <p className="font-display text-lg sm:text-2xl font-bold text-white tabular-nums">A1 – C1</p>
                <p className="text-[11px] sm:text-xs text-slate-400 mt-0.5 sm:mt-1">Structured CEFR progression</p>
              </div>
              <div>
                <p className="font-display text-lg sm:text-2xl font-bold text-white tabular-nums">8 Core Skills</p>
                <p className="text-[11px] sm:text-xs text-slate-400 mt-0.5 sm:mt-1">Speaking through subtle idioms</p>
              </div>
              <div>
                <p className="font-display text-lg sm:text-2xl font-bold text-white tabular-nums">3 AI Partners</p>
                <p className="text-[11px] sm:text-xs text-slate-400 mt-0.5 sm:mt-1">Distinct voices and roleplay styles</p>
              </div>
              <div>
                <p className="font-display text-lg sm:text-2xl font-bold text-white tabular-nums">3 Role Workspaces</p>
                <p className="text-[11px] sm:text-xs text-slate-400 mt-0.5 sm:mt-1">Student, Teacher &amp; Admin portals</p>
              </div>
            </div>
          </div>
        </section>

        {/* AI Speaking Coach Showcase */}
        <section id="coach" className="py-12 sm:py-16 lg:py-24 border-b border-slate-800/60">
          <div className="max-w-7xl mx-auto px-4 sm:px-6">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-4 sm:gap-6 mb-8 sm:mb-14">
              <div className="max-w-2xl">
                <p className="text-xs font-medium text-violet-300 tracking-wide mb-1.5 sm:mb-2">AI Speaking Coach</p>
                <h2
                  className="font-display text-2xl sm:text-3xl lg:text-4xl font-bold text-white tracking-tight"
                  style={{ textWrap: 'balance' }}
                >
                  Practice with natural conversation partners, not robotic drills.
                </h2>
              </div>
              <p className="text-xs sm:text-sm text-slate-400 max-w-md leading-relaxed">
                Choose a coach, step into a realistic scenario, speak via microphone or text, and receive gentle
                grammar corrections, vocabulary upgrades, and pronunciation notes after each turn.
              </p>
            </div>

            <div className="flex overflow-x-auto no-scrollbar snap-rail gap-3.5 -mx-4 px-4 pb-2 md:mx-0 md:px-0 md:pb-0 md:grid md:grid-cols-3 md:gap-6 md:overflow-visible">
              {AI_COACHES.map((coach) => (
                <article
                  key={coach.id}
                  className="w-[78vw] max-w-[300px] shrink-0 md:w-auto md:max-w-none md:shrink rounded-2xl overflow-hidden border border-slate-800 bg-[#0b1026] hover:border-violet-500/40 transition-colors flex flex-col"
                >
                  <div className="aspect-[16/10] sm:aspect-square overflow-hidden bg-[#0e1430] relative">
                    {!imgFailed[coach.id] && safeExternalUrl(coach.avatarUrl) ? (
                      <img
                        src={safeExternalUrl(coach.avatarUrl)}
                        alt={`${coach.name}, ${coach.role}`}
                        referrerPolicy="no-referrer"
                        onError={() => setImgFailed((p) => ({ ...p, [coach.id]: true }))}
                        className="w-full h-full object-cover object-top"
                      />
                    ) : (
                      <div className="w-full h-full bg-gradient-to-br from-violet-950 to-slate-900 flex items-center justify-center">
                        <span className="font-display text-3xl font-bold text-violet-200">{coach.name[0]}</span>
                      </div>
                    )}
                    <div className="absolute inset-0 bg-gradient-to-t from-[#0b1026] via-transparent to-transparent" />
                  </div>
                  <div className="p-4 sm:p-6 flex-1 flex flex-col">
                    <div className="flex items-baseline justify-between gap-2 mb-1">
                      <h3 className="font-display text-lg sm:text-xl font-bold text-white">{coach.name}</h3>
                      <span className="text-[11px] sm:text-xs text-slate-400">{coach.accent}</span>
                    </div>
                    <p className="text-xs font-medium text-violet-300 mb-2 sm:mb-3">{coach.role}</p>
                    <p className="text-xs sm:text-sm text-slate-400 leading-relaxed mb-4 sm:mb-5 flex-1">{coach.specialty}</p>
                    <button
                      onClick={handlePrimaryAction}
                      className="text-left text-xs font-semibold text-sky-300 hover:text-white inline-flex items-center gap-1.5 transition-colors min-h-[40px]"
                    >
                      Start conversation with {coach.name}
                      <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </article>
              ))}
            </div>
          </div>
        </section>

        {/* CEFR Learning Journey (A1 to C1) */}
        <section id="curriculum" className="py-12 sm:py-16 lg:py-24 bg-[#080d20] border-b border-slate-800/60">
          <div className="max-w-7xl mx-auto px-4 sm:px-6">
            <div className="max-w-2xl mb-6 sm:mb-10">
              <p className="text-xs font-medium text-sky-300 tracking-wide mb-1.5 sm:mb-2">CEFR Curriculum</p>
              <h2
                className="font-display text-2xl sm:text-3xl lg:text-4xl font-bold text-white tracking-tight mb-2.5 sm:mb-4"
                style={{ textWrap: 'balance' }}
              >
                A clear path from first phrases to fluent executive command.
              </h2>
              <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
                Explore what learners master at each stage of the Common European Framework of Reference.
              </p>
            </div>

            {/* Interactive Segmented Level Selector (horizontally scrollable on phones) */}
            <div className="flex items-center gap-1 p-1 rounded-xl bg-[#0b1026] border border-slate-800 mb-5 sm:mb-8 overflow-x-auto no-scrollbar max-w-full sm:w-fit">
              {CEFR_LEVELS.map((lvl) => (
                <button
                  key={lvl.code}
                  onClick={() => setSelectedCefr(lvl.code)}
                  className={`px-3 sm:px-4 py-1.5 sm:py-2 min-h-[38px] sm:min-h-[40px] rounded-lg text-xs sm:text-sm font-semibold transition-colors whitespace-nowrap shrink-0 ${
                    selectedCefr === lvl.code
                      ? 'bg-violet-600 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {lvl.code} · {lvl.name}
                </button>
              ))}
            </div>

            <div className="grid lg:grid-cols-12 gap-5 sm:gap-8 items-stretch">
              <div className="lg:col-span-7 rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6 lg:p-8 flex flex-col justify-between">
                <div>
                  <p className="text-[11px] sm:text-xs text-slate-400 mb-1.5 sm:mb-2">
                    Level {activeLevel.code} · {activeLevel.vocabularyTarget}
                  </p>
                  <h3 className="font-display text-xl sm:text-2xl font-bold text-white mb-2.5 sm:mb-4">
                    {activeLevel.code} {activeLevel.name}
                  </h3>
                  <p className="text-sm sm:text-base text-slate-300 leading-relaxed mb-5 sm:mb-8">{activeLevel.summary}</p>
                </div>
                <div className="pt-4 sm:pt-6 border-t border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4">
                  <div>
                    <p className="text-[11px] sm:text-xs text-slate-500">Speaking Milestone</p>
                    <p className="text-xs sm:text-sm font-semibold text-white mt-0.5">{activeLevel.milestone}</p>
                  </div>
                  <button
                    onClick={handlePrimaryAction}
                    className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[42px] rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold transition-colors whitespace-nowrap"
                  >
                    Start {activeLevel.code} Track
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div className="lg:col-span-5 rounded-2xl overflow-hidden border border-slate-800 bg-[#0b1026] relative min-h-[190px] sm:min-h-[260px]">
                {!imgFailed.hub ? (
                  <img
                    src="/src/assets/images/fluentra_learning_hub_1797688316624.jpg"
                    alt="Quiet modern Fluentra study lounge"
                    referrerPolicy="no-referrer"
                    onError={() => setImgFailed((p) => ({ ...p, hub: true }))}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="w-full h-full bg-gradient-to-br from-slate-900 to-violet-950" />
                )}
                <div className="absolute inset-0 bg-gradient-to-t from-[#060918]/90 via-[#060918]/30 to-transparent" />
                <div className="absolute bottom-4 left-4 right-4 sm:bottom-6 sm:left-6 sm:right-6">
                  <p className="text-[11px] sm:text-xs text-sky-300 mb-0.5 sm:mb-1">Interactive Lessons + Quizzes</p>
                  <p className="font-display text-base sm:text-lg font-semibold text-white">
                    Structured modules calibrated automatically to {activeLevel.code}.
                  </p>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* 8 Core Skills Bento Grid */}
        <section id="skills" className="py-12 sm:py-16 lg:py-24 border-b border-slate-800/60">
          <div className="max-w-7xl mx-auto px-4 sm:px-6">
            <div className="max-w-2xl mb-8 sm:mb-12">
              <p className="text-xs font-medium text-violet-300 tracking-wide mb-1.5 sm:mb-2">Complete Language System</p>
              <h2
                className="font-display text-2xl sm:text-3xl lg:text-4xl font-bold text-white tracking-tight"
                style={{ textWrap: 'balance' }}
              >
                Every skill connected inside one calm workspace.
              </h2>
            </div>

            <div className="flex overflow-x-auto no-scrollbar snap-rail gap-3 -mx-4 px-4 pb-2 md:mx-0 md:px-0 md:pb-0 md:grid md:grid-cols-2 lg:grid-cols-3 md:gap-5 md:overflow-visible">
              {SKILL_SHOWCASE.map((skill) => {
                const Icon = skill.icon;
                return (
                  <div
                    key={skill.name}
                    className={`${skill.span} w-[72vw] max-w-[272px] shrink-0 md:w-auto md:max-w-none md:shrink rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6 lg:p-7 hover:border-slate-700 transition-colors`}
                  >
                    <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-lg bg-violet-500/10 text-violet-300 flex items-center justify-center mb-3 sm:mb-5">
                      <Icon className="w-4 h-4 sm:w-5 sm:h-5" />
                    </div>
                    <h3 className="font-display text-base sm:text-lg font-bold text-white mb-1.5 sm:mb-2">{skill.name}</h3>
                    <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">{skill.summary}</p>
                  </div>
                );
              })}
            </div>

            {/* How It Works */}
            <div className="mt-10 pt-10 sm:mt-20 sm:pt-16 border-t border-slate-800/70 grid md:grid-cols-3 gap-6 sm:gap-10">
              <div>
                <p className="font-mono text-xs text-violet-300 mb-2 sm:mb-3">01. Assess &amp; Personalize</p>
                <h3 className="font-display text-base sm:text-lg font-bold text-white mb-1.5 sm:mb-2">Set your starting CEFR level</h3>
                <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
                  Choose your daily practice target and Fluentra immediately tailors lessons, prompts, and speaking partner complexity.
                </p>
              </div>
              <div>
                <p className="font-mono text-xs text-sky-300 mb-2 sm:mb-3">02. Converse &amp; Practice</p>
                <p className="font-display text-base sm:text-lg font-bold text-white mb-1.5 sm:mb-2">Speak, write, and solve real tasks</p>
                <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
                  Move between unscripted AI speaking sessions, interactive quizzes, and AI-evaluated writing labs without friction.
                </p>
              </div>
              <div>
                <p className="font-mono text-xs text-violet-300 mb-2 sm:mb-3">03. Track &amp; Advance</p>
                <h3 className="font-display text-base sm:text-lg font-bold text-white mb-1.5 sm:mb-2">See measurable skill growth</h3>
                <p className="text-xs sm:text-sm text-slate-400 leading-relaxed">
                  Monitor grammar accuracy, streaks, quiz averages, and teacher feedback in one unified progress record.
                </p>
              </div>
            </div>
          </div>
        </section>

        {/* Sample Testimonials (Clearly Labeled) */}
        <section className="py-12 sm:py-16 lg:py-24 bg-[#080d20] border-b border-slate-800/60">
          <div className="max-w-7xl mx-auto px-4 sm:px-6">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2 sm:gap-4 mb-8 sm:mb-12">
              <div>
                <p className="text-xs font-medium text-sky-300 tracking-wide mb-1.5 sm:mb-2">Learner Outcomes</p>
                <h2 className="font-display text-2xl sm:text-3xl font-bold text-white tracking-tight">
                  Built for real conversations at work and abroad.
                </h2>
              </div>
              <p className="text-xs text-slate-500">Illustrative sample testimonials</p>
            </div>

            <div className="flex overflow-x-auto no-scrollbar snap-rail gap-3.5 -mx-4 px-4 pb-2 md:mx-0 md:px-0 md:pb-0 md:grid md:grid-cols-3 md:gap-6 md:overflow-visible">
              {SAMPLE_TESTIMONIALS.map((item) => (
                <figure
                  key={item.name}
                  className="w-[82vw] max-w-[320px] shrink-0 md:w-auto md:max-w-none md:shrink rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6 lg:p-7 flex flex-col justify-between"
                >
                  <blockquote className="text-xs sm:text-sm text-slate-300 leading-relaxed mb-4 sm:mb-6">
                    “{item.quote}”
                  </blockquote>
                  <figcaption className="pt-3.5 sm:pt-4 border-t border-slate-800/80">
                    <p className="text-sm font-semibold text-white">{item.name}</p>
                    <p className="text-xs text-slate-400 mt-0.5">{item.role}</p>
                    <p className="text-xs text-violet-300 mt-1.5 sm:mt-2">{item.outcome}</p>
                  </figcaption>
                </figure>
              ))}
            </div>
          </div>
        </section>

        {/* Admin-Editable Pricing Section */}
        <section id="pricing" className="py-10 sm:py-16 lg:py-24 border-b border-slate-800/60">
          <div className="max-w-7xl mx-auto px-4 sm:px-6">
            <div className="max-w-2xl mb-6 sm:mb-12">
              <p className="text-xs font-medium text-violet-300 tracking-wide mb-1.5 sm:mb-2">Flexible Plans</p>
              <h2 className="font-display text-2xl sm:text-3xl lg:text-4xl font-bold text-white tracking-tight mb-2 sm:mb-3">
                Transparent pricing for learners and teams.
              </h2>
              <p className="text-xs sm:text-sm text-slate-400">
                Plan prices are managed dynamically from the Fluentra Admin Console.
              </p>
            </div>

            {(() => {
              const plans = [
                {
                  name: 'Starter' as const,
                  shortLabel: 'Starter',
                  audience: 'For independent beginners',
                  price: config.starterPriceMonthly,
                  features: [
                    'Full A1–C1 lesson library access',
                    'Interactive quizzes & XP tracking',
                    'Daily speaking practice quota',
                    'Progress analytics dashboard',
                  ],
                  featured: false,
                },
                {
                  name: 'Pro Learner' as const,
                  shortLabel: 'Pro',
                  audience: 'For rapid fluency growth',
                  price: config.proPriceMonthly,
                  features: [
                    'Everything in Starter',
                    'Extended daily AI Speaking Coach time',
                    'AI voice playback & transcription',
                    'Unlimited AI writing rubric reviews',
                  ],
                  featured: true,
                },
                {
                  name: 'Teacher & Cohort' as const,
                  shortLabel: 'Team',
                  audience: 'For classrooms & schools',
                  price: config.cohortPriceMonthly,
                  features: [
                    'Everything in Pro Learner',
                    'Lesson & AI quiz builder tools',
                    'Student progress monitoring',
                    'Writing grading & assignment studio',
                  ],
                  featured: false,
                },
              ];
              const mobileActivePlan = plans.find((p) => p.name === mobilePlanTab) || plans[1];

              return (
                <>
                  {/* Mobile-only Interactive Plan Switcher (clean 1-card focus without vertical bloat) */}
                  <div className="md:hidden space-y-4">
                    <div className="grid grid-cols-3 gap-1 p-1 rounded-xl bg-[#0b1026] border border-slate-800">
                      {plans.map((p) => (
                        <button
                          key={p.name}
                          type="button"
                          onClick={() => setMobilePlanTab(p.name)}
                          className={`fluentra-tap min-h-[42px] px-1.5 rounded-lg text-[11px] sm:text-xs font-semibold transition-colors whitespace-nowrap truncate ${
                            mobilePlanTab === p.name
                              ? 'bg-violet-600 text-white'
                              : 'text-slate-400 active:text-white'
                          }`}
                        >
                          {p.shortLabel} · ${p.price}
                        </button>
                      ))}
                    </div>

                    <div
                      key={mobileActivePlan.name}
                      className={`fluentra-view-enter rounded-2xl p-5 flex flex-col border ${
                        mobileActivePlan.featured
                          ? 'bg-[#101633] border-violet-500/60'
                          : 'bg-[#0b1026] border-slate-800'
                      }`}
                    >
                      <p className="text-xs text-slate-400 mb-1">{mobileActivePlan.audience}</p>
                      <h3 className="font-display text-xl font-bold text-white mb-3">{mobileActivePlan.name}</h3>
                      <div className="flex items-baseline gap-1 mb-5">
                        <span className="font-display text-3xl font-bold text-white tabular-nums">
                          ${mobileActivePlan.price}
                        </span>
                        <span className="text-xs text-slate-400">/ month</span>
                      </div>
                      <ul className="space-y-2.5 text-xs text-slate-300 mb-6">
                        {mobileActivePlan.features.map((f) => (
                          <li key={f} className="flex items-start gap-2.5">
                            <Check className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
                            <span>{f}</span>
                          </li>
                        ))}
                      </ul>
                      <button
                        onClick={handlePrimaryAction}
                        className={`fluentra-tap w-full py-3 min-h-[46px] px-4 rounded-xl text-sm font-semibold transition-colors ${
                          mobileActivePlan.featured
                            ? 'bg-violet-600 hover:bg-violet-500 text-white'
                            : 'bg-white/5 hover:bg-white/10 text-white border border-slate-700'
                        }`}
                      >
                        {mobileActivePlan.price === 0 ? 'Start Free' : `Choose ${mobileActivePlan.name}`}
                      </button>
                    </div>
                  </div>

                  {/* Desktop 3-Column Pricing Grid (Unchanged) */}
                  <div className="hidden md:grid md:grid-cols-3 gap-6">
                    {plans.map((plan) => (
                      <div
                        key={plan.name}
                        className={`rounded-2xl p-7 lg:p-8 flex flex-col border ${
                          plan.featured
                            ? 'bg-[#101633] border-violet-500/60'
                            : 'bg-[#0b1026] border-slate-800'
                        }`}
                      >
                        <p className="text-xs text-slate-400 mb-1">{plan.audience}</p>
                        <h3 className="font-display text-xl font-bold text-white mb-4">{plan.name}</h3>
                        <div className="flex items-baseline gap-1 mb-6">
                          <span className="font-display text-4xl font-bold text-white tabular-nums">
                            ${plan.price}
                          </span>
                          <span className="text-xs text-slate-400">/ month</span>
                        </div>
                        <ul className="space-y-3 text-sm text-slate-300 mb-8 flex-1">
                          {plan.features.map((f) => (
                            <li key={f} className="flex items-start gap-2.5">
                              <Check className="w-4 h-4 text-sky-400 shrink-0 mt-0.5" />
                              <span>{f}</span>
                            </li>
                          ))}
                        </ul>
                        <button
                          onClick={handlePrimaryAction}
                          className={`w-full py-2.5 min-h-[42px] px-4 rounded-lg text-sm font-semibold transition-colors ${
                            plan.featured
                              ? 'bg-violet-600 hover:bg-violet-500 text-white'
                              : 'bg-white/5 hover:bg-white/10 text-white border border-slate-700'
                          }`}
                        >
                          {plan.price === 0 ? 'Start Free' : `Choose ${plan.name}`}
                        </button>
                      </div>
                    ))}
                  </div>
                </>
              );
            })()}
          </div>
        </section>

        {/* FAQ */}
        <section className="py-12 sm:py-16 lg:py-24 border-b border-slate-800/60">
          <div className="max-w-3xl mx-auto px-4 sm:px-6">
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-white tracking-tight text-center mb-8 sm:mb-12">
              Frequently asked questions
            </h2>
            <div className="divide-y divide-slate-800 border-y border-slate-800">
              {FAQS.map((item, idx) => {
                const isOpen = openFaq === idx;
                return (
                  <div key={item.q}>
                    <button
                      onClick={() => setOpenFaq(isOpen ? null : idx)}
                      className="w-full py-4 sm:py-5 flex items-center justify-between gap-4 text-left"
                    >
                      <span className="text-xs sm:text-sm font-semibold text-white">{item.q}</span>
                      <ChevronDown
                        className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${
                          isOpen ? 'rotate-180 text-violet-300' : ''
                        }`}
                      />
                    </button>
                    {isOpen && (
                      <p className="pb-4 sm:pb-5 text-xs sm:text-sm text-slate-400 leading-relaxed">{item.a}</p>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        </section>
      </main>

      {/* Clean, Organized Multi-Column Footer */}
      <footer className="bg-[#080d20]/60 border-t border-slate-800/70 pt-9 sm:pt-14 pb-6 sm:pb-8 safe-pb">
        <div className="max-w-7xl mx-auto safe-header-px">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-6 sm:gap-8 lg:gap-10 pb-8 sm:pb-10 border-b border-slate-800/70">
            {/* Brand Column */}
            <div className="sm:col-span-2 lg:col-span-5 max-w-sm">
              <a
                href="#top"
                className="font-display text-lg font-bold tracking-tight text-white hover:text-violet-300 transition-colors"
              >
                Fluentra
              </a>
              <p className="text-sm text-slate-400 leading-relaxed mt-3">
                AI-powered English education from A1 Beginner to C1 Advanced — built for real spoken fluency and measurable progress.
              </p>
            </div>

            {/* Explore Links */}
            <div className="lg:col-span-3">
              <p className="text-xs font-semibold uppercase tracking-wider text-slate-300 mb-3.5">
                Explore
              </p>
              <ul className="space-y-2.5 text-sm text-slate-400">
                {LANDING_NAV_LINKS.map((link) => (
                  <li key={link.href}>
                    <a href={link.href} className="hover:text-white transition-colors">
                      {link.label}
                    </a>
                  </li>
                ))}
              </ul>
            </div>

            {/* Language & Sound */}
            <div className="sm:col-span-2 lg:col-span-4">
              <div className="flex items-center justify-between gap-2 mb-3.5">
                <p className="text-xs font-semibold uppercase tracking-wider text-slate-300 inline-flex items-center gap-1.5">
                  <Globe className="w-3.5 h-3.5 text-sky-400" />
                  <span>Language</span>
                </p>
                <button
                  type="button"
                  data-sound="none"
                  onClick={() => sound.toggle()}
                  aria-label={soundOn ? 'Mute UI sound effects' : 'Enable UI sound effects'}
                  className="inline-flex items-center gap-1.5 text-xs text-slate-400 hover:text-white transition-colors"
                >
                  {soundOn ? (
                    <Volume2 className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <VolumeX className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span>{soundOn ? 'Sound On' : 'Muted'}</span>
                </button>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 gap-2">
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
                      className={`inline-flex items-center justify-center gap-2 px-3 py-2 min-h-[38px] rounded-lg border text-xs font-medium whitespace-nowrap transition-colors ${
                        active
                          ? 'bg-violet-600/20 text-white border-violet-500/50'
                          : 'bg-[#0b1026] text-slate-400 hover:text-white border-slate-800 hover:border-slate-700'
                      }`}
                    >
                      <span>{item.flag}</span>
                      <span>{item.nativeName}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Clean Bottom Bar */}
          <div className="pt-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2 text-xs text-slate-500">
            <p>© 2026 Fluentra. All rights reserved.</p>
            <p className="tabular-nums">CEFR A1 – C1 · Interactive English Studio</p>
          </div>
        </div>
      </footer>
    </div>
  );
}
