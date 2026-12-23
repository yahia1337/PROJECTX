import { useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  CreditCard,
  Globe,
  Languages,
  Laptop,
  Moon,
  Shield,
  Sparkles,
  Sun,
  User,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import { AppLanguage, SUPPORTED_LANGUAGES, useTranslation } from '../lib/i18n';
import { AppTheme, useTheme } from '../lib/theme';
import { sound } from '../lib/sound';
import { useAuth } from './AuthContext';
import {
  COMMON_TIMEZONES,
  detectDeviceTimezone,
  formatTimezoneShortOffset,
} from '../lib/trial';

interface SettingsModalProps {
  open: boolean;
  onClose: () => void;
  embedded?: boolean;
}

export function SettingsModal({ open, onClose, embedded = false }: SettingsModalProps) {
  const { lang, setLanguage, t, dir } = useTranslation();
  const { theme, setTheme, isDark } = useTheme();
  const { user, profile, isVerified, trialInfo, updateTimezonePreference } = useAuth();

  const [soundEnabled, setSoundEnabled] = useState(() => sound.isEnabled());
  const [dailyMinutes, setDailyMinutes] = useState(profile?.dailyGoalMinutes ?? 15);
  const [savedToast, setSavedToast] = useState(false);
  const [tzSaving, setTzSaving] = useState(false);

  const detectedTz = detectDeviceTimezone();
  const autoSyncTz = profile?.timezone?.autoSync ?? true;
  const preferredTz = profile?.timezone?.preferred || detectedTz;
  const timezoneOptions = COMMON_TIMEZONES.some((z) => z.id === detectedTz)
    ? COMMON_TIMEZONES
    : [{ id: detectedTz, label: `Detected (${detectedTz})` }, ...COMMON_TIMEZONES];

  if (!open && !embedded) return null;

  const handleLanguageChange = (code: AppLanguage) => {
    sound.playTab();
    setLanguage(code);
    triggerSaved();
  };

  const handleThemeChange = (newTheme: AppTheme) => {
    sound.playTab();
    setTheme(newTheme);
    triggerSaved();
  };

  const handleToggleSound = () => {
    const next = !soundEnabled;
    sound.setEnabled(next);
    setSoundEnabled(next);
    if (next) sound.playClick();
    triggerSaved();
  };

  const triggerSaved = () => {
    setSavedToast(true);
    setTimeout(() => setSavedToast(false), 2400);
  };

  const modalBody = (
    <div className="space-y-4 sm:space-y-6">
      {/* Header */}
      <div className="flex items-start justify-between gap-3 sm:gap-4 border-b border-slate-800 pb-3.5 sm:pb-4">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-violet-300">
            <Globe className="h-4 w-4 text-violet-400" />
            <span>{t('settings.title')}</span>
          </div>
          <h2 className="mt-1 font-display text-lg sm:text-xl font-bold text-white">
            {t('common.settings')}
          </h2>
          <p className="mt-0.5 text-xs text-slate-400">
            {t('settings.subtitle')}
          </p>
        </div>

        {!embedded && (
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 flex items-center justify-center rounded-lg border border-slate-700 text-slate-400 hover:border-slate-500 hover:text-white transition shrink-0"
            aria-label={t('common.close')}
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {/* Section 1: Change Language */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <label className="text-sm font-semibold text-white flex items-center gap-2">
            <Languages className="h-4 w-4 text-sky-400" />
            <span>{t('common.changeLanguage')}</span>
          </label>
          <span className="text-xs text-slate-400 font-mono">
            {SUPPORTED_LANGUAGES.find((l) => l.code === lang)?.nativeName}
          </span>
        </div>
        <p className="text-xs text-slate-400">
          {t('settings.langDesc')}
        </p>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-2.5 pt-1">
          {SUPPORTED_LANGUAGES.map((item) => {
            const active = lang === item.code;
            return (
              <button
                key={item.code}
                type="button"
                onClick={() => handleLanguageChange(item.code)}
                className={`flex flex-col items-start justify-between p-2.5 sm:p-3 rounded-xl border text-left transition-all ${
                  active
                    ? 'border-violet-500 bg-violet-600/15 ring-1 ring-violet-500/50 shadow-sm'
                    : 'border-slate-800 bg-[#080d20] hover:border-slate-700 text-slate-300'
                }`}
              >
                <div className="flex items-center justify-between w-full">
                  <span className="text-xl" role="img" aria-label={item.name}>
                    {item.flag}
                  </span>
                  {active && <Check className="h-4 w-4 text-violet-400" />}
                </div>
                <div className="mt-2 min-w-0">
                  <p className="font-semibold text-xs text-white truncate">{item.nativeName}</p>
                  <p className="text-[11px] text-slate-400 truncate">{item.name}</p>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Section 2: Dark Theme / Light Theme */}
      <section className="space-y-3 pt-4 border-t border-slate-800/80">
        <div className="flex items-center justify-between">
          <label className="text-sm font-semibold text-white flex items-center gap-2">
            {isDark ? (
              <Moon className="h-4 w-4 text-violet-400" />
            ) : (
              <Sun className="h-4 w-4 text-amber-400" />
            )}
            <span>{t('common.theme')}</span>
          </label>
          <span className="text-xs text-slate-400 capitalize">
            {theme === 'dark'
              ? t('common.darkTheme')
              : theme === 'light'
                ? t('common.lightTheme')
                : t('common.systemTheme')}
          </span>
        </div>
        <p className="text-xs text-slate-400">
          {t('settings.themeDesc')}
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 sm:gap-2.5 pt-1">
          {/* Dark Theme Button */}
          <button
            type="button"
            onClick={() => handleThemeChange('dark')}
            className={`flex items-center justify-between p-3 sm:p-3.5 rounded-xl border text-left transition-all ${
              theme === 'dark'
                ? 'border-violet-500 bg-violet-600/15 ring-1 ring-violet-500/50'
                : 'border-slate-800 bg-[#080d20] hover:border-slate-700 text-slate-300'
            }`}
          >
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-slate-900 border border-slate-700 flex items-center justify-center shrink-0">
                <Moon className="h-4 w-4 text-violet-300" />
              </div>
              <div>
                <p className="text-xs font-semibold text-white">{t('common.darkTheme')}</p>
                <p className="text-[10px] text-slate-400">Deep Navy Space</p>
              </div>
            </div>
            {theme === 'dark' && <Check className="h-4 w-4 text-violet-400" />}
          </button>

          {/* Light Theme Button */}
          <button
            type="button"
            onClick={() => handleThemeChange('light')}
            className={`flex items-center justify-between p-3 sm:p-3.5 rounded-xl border text-left transition-all ${
              theme === 'light'
                ? 'border-violet-500 bg-violet-600/15 ring-1 ring-violet-500/50'
                : 'border-slate-800 bg-[#080d20] hover:border-slate-700 text-slate-300'
            }`}
          >
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-slate-100 border border-slate-300 flex items-center justify-center shrink-0">
                <Sun className="h-4 w-4 text-amber-500" />
              </div>
              <div>
                <p className="text-xs font-semibold text-white">{t('common.lightTheme')}</p>
                <p className="text-[10px] text-slate-400">Crisp Daylight Paper</p>
              </div>
            </div>
            {theme === 'light' && <Check className="h-4 w-4 text-violet-400" />}
          </button>

          {/* System Default */}
          <button
            type="button"
            onClick={() => handleThemeChange('system')}
            className={`flex items-center justify-between p-3 sm:p-3.5 rounded-xl border text-left transition-all ${
              theme === 'system'
                ? 'border-violet-500 bg-violet-600/15 ring-1 ring-violet-500/50'
                : 'border-slate-800 bg-[#080d20] hover:border-slate-700 text-slate-300'
            }`}
          >
            <div className="flex items-center gap-2.5">
              <div className="w-8 h-8 rounded-lg bg-slate-800/80 border border-slate-700 flex items-center justify-center shrink-0">
                <Laptop className="h-4 w-4 text-sky-400" />
              </div>
              <div>
                <p className="text-xs font-semibold text-white">{t('common.systemTheme')}</p>
                <p className="text-[10px] text-slate-400">Auto match OS</p>
              </div>
            </div>
            {theme === 'system' && <Check className="h-4 w-4 text-violet-400" />}
          </button>
        </div>
      </section>

      {/* Section 3: Audio & Sound Cues */}
      <section className="space-y-3 pt-4 border-t border-slate-800/80">
        <div className="flex items-center justify-between">
          <div>
            <label className="text-sm font-semibold text-white flex items-center gap-2">
              {soundEnabled ? (
                <Volume2 className="h-4 w-4 text-emerald-400" />
              ) : (
                <VolumeX className="h-4 w-4 text-slate-500" />
              )}
              <span>{t('common.soundEffects')}</span>
            </label>
            <p className="text-xs text-slate-400 mt-0.5">
              {t('settings.audioDesc')}
            </p>
          </div>

          <button
            type="button"
            onClick={handleToggleSound}
            className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
              soundEnabled ? 'bg-violet-600' : 'bg-slate-700'
            }`}
            role="switch"
            aria-checked={soundEnabled}
          >
            <span
              className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                soundEnabled ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>
      </section>

      {/* Section 4: Daily Learning Target */}
      <section className="space-y-3 pt-4 border-t border-slate-800/80">
        <div className="flex items-center justify-between">
          <label className="text-sm font-semibold text-white flex items-center gap-2">
            <Clock className="h-4 w-4 text-sky-400" />
            <span>{t('settings.dailyGoal')}</span>
          </label>
          <span className="font-mono text-xs text-sky-300 font-semibold tabular-nums">
            {dailyMinutes} {t('common.minutesLong')}
          </span>
        </div>
        <p className="text-xs text-slate-400">
          {t('settings.dailyGoalDesc')}
        </p>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
          {[10, 15, 20, 30].map((mins) => {
            const active = dailyMinutes === mins;
            return (
              <button
                key={mins}
                type="button"
                onClick={() => {
                  sound.playTab();
                  setDailyMinutes(mins);
                  triggerSaved();
                }}
                className={`py-2 px-3 rounded-lg border text-xs font-semibold transition ${
                  active
                    ? 'border-violet-500 bg-violet-600 text-white'
                    : 'border-slate-800 bg-[#080d20] text-slate-300 hover:border-slate-700'
                }`}
              >
                {mins} {t('common.minutes')}
              </button>
            );
          })}
        </div>
      </section>

      {/* Section 5: Timezone & Trial Clock Display */}
      {user && (
        <section className="space-y-3 pt-4 border-t border-slate-800/80">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="text-sm font-semibold text-white flex items-center gap-2">
              <Globe className="h-4 w-4 text-violet-300" />
              <span>Timezone &amp; Trial Clock</span>
            </label>
            <span className="text-[11px] font-mono text-sky-300">
              {trialInfo.activeTimezone} ({formatTimezoneShortOffset(trialInfo.expiresAtMs, trialInfo.activeTimezone)})
            </span>
          </div>
          <p className="text-xs text-slate-400">
            Dates and your local trial expiration time automatically follow your device timezone. Changing timezone only changes display — your UTC trial duration never shifts.
          </p>

          <div className="rounded-xl border border-slate-800 bg-[#080d20] p-3.5 space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-xs font-semibold text-white">Auto-detect timezone</p>
                <p className="text-[11px] text-slate-400">Detected: {detectedTz}</p>
              </div>
              <button
                type="button"
                disabled={tzSaving}
                onClick={async () => {
                  sound.playTab();
                  setTzSaving(true);
                  try {
                    const nextAuto = !autoSyncTz;
                    await updateTimezonePreference(nextAuto ? detectedTz : preferredTz, nextAuto);
                    triggerSaved();
                  } finally {
                    setTzSaving(false);
                  }
                }}
                className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors disabled:opacity-50 ${
                  autoSyncTz ? 'bg-violet-600' : 'bg-slate-700'
                }`}
                role="switch"
                aria-checked={autoSyncTz}
                aria-label="Auto-detect timezone"
              >
                <span
                  className={`inline-block h-4 w-4 transform rounded-full bg-white transition-transform ${
                    autoSyncTz ? 'translate-x-6' : 'translate-x-1'
                  }`}
                />
              </button>
            </div>

            {!autoSyncTz && (
              <div className="space-y-1.5 pt-2 border-t border-slate-800/80">
                <label className="block text-[11px] font-medium text-slate-300" htmlFor="fluentra-tz-select">
                  Preferred Display Timezone
                </label>
                <select
                  id="fluentra-tz-select"
                  disabled={tzSaving}
                  value={preferredTz}
                  onChange={async (e) => {
                    const nextTz = e.target.value;
                    setTzSaving(true);
                    try {
                      await updateTimezonePreference(nextTz, false);
                      triggerSaved();
                    } finally {
                      setTzSaving(false);
                    }
                  }}
                  className="w-full min-h-[40px] px-3 py-2 rounded-lg bg-[#0b1026] border border-slate-700 text-xs text-white"
                >
                  {timezoneOptions.map((tz) => (
                    <option key={tz.id} value={tz.id}>
                      {tz.label}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {trialInfo.expiresAtLabel && (
              <p className="text-[11px] text-slate-300 pt-1">
                {trialInfo.isExpired ? 'Trial ended:' : 'Local trial expiration:'}{' '}
                <span className="font-semibold text-white">{trialInfo.expiresAtLabel}</span>
              </p>
            )}
          </div>
        </section>
      )}

      {/* Section 6: Account info if logged in */}
      {user && (
        <section className="space-y-3 pt-4 border-t border-slate-800/80">
          <label className="text-sm font-semibold text-white flex items-center gap-2">
            <User className="h-4 w-4 text-slate-400" />
            <span>{t('settings.account')}</span>
          </label>

          <div className="rounded-xl border border-slate-800 bg-[#080d20] p-4 text-xs space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-slate-400">{t('settings.email')}:</span>
              <span className="font-mono text-slate-200 break-all">{user.email}</span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-400">{t('settings.currentRole')}:</span>
              <span className="capitalize text-violet-300 font-medium">
                {profile?.role || 'student'} · CEFR {profile?.cefrLevel || 'B1'}
              </span>
            </div>
            <div className="flex items-center justify-between pt-1 border-t border-slate-800/80">
              <span className="text-slate-400">Status:</span>
              <span
                className={`inline-flex items-center gap-1 font-medium ${
                  isVerified ? 'text-emerald-400' : 'text-amber-400'
                }`}
              >
                <Shield className="h-3 w-3" />
                {isVerified ? t('settings.verified') : t('settings.unverified')}
              </span>
            </div>
          </div>
        </section>
      )}

      {/* Feedback Toast */}
      {savedToast && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 p-3 text-xs text-emerald-200">
          <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
          <span>{t('common.saved')}</span>
        </div>
      )}

      {/* Footer */}
      <div className="flex items-center justify-end gap-3 pt-2">
        <button
          type="button"
          onClick={onClose}
          className="px-4 py-2 rounded-lg bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold transition"
        >
          {t('common.close')}
        </button>
      </div>
    </div>
  );

  if (embedded) {
    return (
      <div className="rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6 max-w-2xl mx-auto" dir={dir}>
        {modalBody}
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-2 sm:p-4 bg-black/80 backdrop-blur-sm overflow-y-auto"
      dir={dir}
    >
      <div className="w-full max-w-xl max-h-[92dvh] overflow-y-auto my-auto rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6 shadow-2xl safe-pb">
        {modalBody}
      </div>
    </div>
  );
}
