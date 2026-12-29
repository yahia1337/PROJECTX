import { useEffect, useState } from 'react';

export type AppLanguage = 'en' | 'ar' | 'de' | 'fr';

export interface LanguageMeta {
  code: AppLanguage;
  name: string;
  nativeName: string;
  flag: string;
  dir: 'ltr' | 'rtl';
}

export const SUPPORTED_LANGUAGES: LanguageMeta[] = [
  {
    code: 'en',
    name: 'English',
    nativeName: 'English',
    flag: '🇺🇸',
    dir: 'ltr',
  },
  {
    code: 'ar',
    name: 'Arabic',
    nativeName: 'العربية',
    flag: '🇸🇦',
    dir: 'rtl',
  },
  {
    code: 'de',
    name: 'German',
    nativeName: 'Deutsch',
    flag: '🇩🇪',
    dir: 'ltr',
  },
  {
    code: 'fr',
    name: 'French',
    nativeName: 'Français',
    flag: '🇫🇷',
    dir: 'ltr',
  },
];

const TRANSLATIONS: Record<AppLanguage, Record<string, string>> = {
  en: {
    // Brand & Global
    'brand.name': 'Fluentra',
    'brand.tagline': 'AI-Powered English Education · A1 to C1',
    'common.settings': 'Settings',
    'common.preferences': 'Preferences',
    'common.language': 'Language',
    'common.changeLanguage': 'Change Language',
    'common.selectLanguage': 'Select Language',
    'common.theme': 'Theme',
    'common.darkTheme': 'Dark Theme',
    'common.lightTheme': 'Light Theme',
    'common.systemTheme': 'System Default',
    'common.soundEffects': 'Sound Effects',
    'common.soundOn': 'Sound Effects On',
    'common.soundOff': 'Sound Effects Muted',
    'common.saveChanges': 'Save Changes',
    'common.saved': 'Settings Saved Successfully',
    'common.close': 'Close',
    'common.cancel': 'Cancel',
    'common.home': 'Home',
    'common.signOut': 'Sign Out',
    'common.getStarted': 'Get Started',
    'common.openWorkspace': 'Open Workspace',
    'common.signIn': 'Sign In',
    'common.minutes': 'min',
    'common.minutesLong': 'minutes',
    'common.streak': 'day streak',
    'common.xp': 'XP',
    'common.level': 'CEFR Level',
    'common.practice': 'Practice',
    'common.start': 'Start',
    'common.completed': 'Completed',
    'common.inProgress': 'In Progress',

    // Navigation Views
    'nav.dashboard': 'Student Dashboard',
    'nav.overview': 'Overview',
    'nav.lessons': 'CEFR Lessons',
    'nav.reading': 'Improve Your Reading',
    'nav.coach': 'AI Speaking Coach',
    'nav.interview': 'Job Interview',
    'nav.writing': 'Writing Lab',
    'nav.ielts': 'IELTS Navigator',
    'nav.progress': 'Progress & Analytics',
    'nav.teacher': 'Teacher Studio',
    'nav.admin': 'Admin Console',
    'nav.settings': 'Settings',

    // Settings Modal
    'settings.title': 'Platform Settings',
    'settings.subtitle': 'Customize display language, visual theme, audio feedback, and learning pace.',
    'settings.appearance': 'Appearance & Interface',
    'settings.themeDesc': 'Switch between high-contrast dark room mode and clean daylight paper mode.',
    'settings.langDesc': 'Choose your interface language. Arabic automatically activates RTL layout.',
    'settings.audioDesc': 'Subtle acoustic feedback for speech milestones and navigation.',
    'settings.learning': 'Learning Preferences',
    'settings.dailyGoal': 'Daily Speaking Goal',
    'settings.dailyGoalDesc': 'Target conversational voice minutes allocated per day with the AI Coach.',
    'settings.account': 'Account & Profile',
    'settings.currentRole': 'Current Role',
    'settings.email': 'Email Address',
    'settings.verified': 'Verified Account',
    'settings.unverified': 'Unverified (Email verification pending)',
    'settings.resendEmail': 'Resend Verification',

    // Quick Action & Feature Highlights
    'dash.welcome': 'Welcome back',
    'dash.speakingTime': 'Daily Speaking Time',
    'dash.timeLeft': 'left today',
    'dash.activeMission': 'Current Learning Mission',
    'dash.quickPractice': 'Quick Voice Session',
    'dash.continueLearning': 'Continue Lesson',

    // Billing & Free Trial
    'billing.title': 'Subscription & Free Trial',
    'billing.subtitle': 'Enjoy 3 days of unlimited Pro access, then upgrade to keep unconstrained AI speaking and IELTS simulations.',
    'billing.trialActive': '3-Day Free Trial Active',
    'billing.trialDaysLeft': 'days remaining in your free trial',
    'billing.trialExpired': 'Free Trial Expired',
    'billing.proPlan': 'Fluentra Pro Plan',
    'billing.cohortPlan': 'Teacher & Cohort Plan',
    'billing.freePlan': 'Free Explorer Tier',
    'billing.upgradeNow': 'Start Pro Subscription',
    'billing.startTrial': 'Start 3-Day Free Trial',
    'billing.activePlan': 'Current Active Plan',
    'billing.priceMonthly': '$19 / month after trial',
    'billing.priceAnnual': '$149 / year (Save 35%)',
    'billing.featureUnlimited': 'Unlimited AI Speaking Coach minutes',
    'billing.featureIelts': 'Full-length timed IELTS exam simulations',
    'billing.featureTeacher': 'Advanced feedback & weakness analytics',
  },

  ar: {
    // Brand & Global
    'brand.name': 'Fluentra',
    'brand.tagline': 'منصة تعليم الإنجليزية بالذكاء الاصطناعي · من A1 إلى C1',
    'common.settings': 'الإعدادات',
    'common.preferences': 'التفضيلات',
    'common.language': 'اللغة',
    'common.changeLanguage': 'تغيير اللغة',
    'common.selectLanguage': 'اختر اللغة',
    'common.theme': 'المظهر',
    'common.darkTheme': 'الوضع الداكن',
    'common.lightTheme': 'الوضع الفاتح',
    'common.systemTheme': 'تلقائي حسب النظام',
    'common.soundEffects': 'المؤثرات الصوتية',
    'common.soundOn': 'المؤثرات الصوتية مفعّلة',
    'common.soundOff': 'المؤثرات الصوتية مكتومة',
    'common.saveChanges': 'حفظ التغييرات',
    'common.saved': 'تم حفظ الإعدادات بنجاح',
    'common.close': 'إغلاق',
    'common.cancel': 'إلغاء',
    'common.home': 'الرئيسية',
    'common.signOut': 'تسجيل الخروج',
    'common.getStarted': 'ابدأ الآن مجاناً',
    'common.openWorkspace': 'فتح مساحة التعلم',
    'common.signIn': 'تسجيل الدخول',
    'common.minutes': 'دقيقة',
    'common.minutesLong': 'دقائق',
    'common.streak': 'أيام متتالية',
    'common.xp': 'نقطة خبرة',
    'common.level': 'مستوى CEFR',
    'common.practice': 'تدرب الآن',
    'common.start': 'ابدأ',
    'common.completed': 'مكتمل',
    'common.inProgress': 'قيد التقدم',

    // Navigation Views
    'nav.dashboard': 'لوحة تحكم الطالب',
    'nav.overview': 'نظرة عامة',
    'nav.lessons': 'دروس المنهج الأوروبي (CEFR)',
    'nav.reading': 'طوّر قراءتك',
    'nav.coach': 'مدرب المحادثة الذكي',
    'nav.interview': 'مقابلة عمل',
    'nav.writing': 'معمل الكتابة الأكاديمية',
    'nav.ielts': 'ملاحة الآيلتس (IELTS)',
    'nav.progress': 'التقدم والتحليلات',
    'nav.teacher': 'استوديو المعلم',
    'nav.admin': 'لوحة الإدارة والأمان',
    'nav.settings': 'الإعدادات',

    // Settings Modal
    'settings.title': 'إعدادات المنصة',
    'settings.subtitle': 'تخصيص لغة الواجهة، المظهر البصري، التغذية الصوتية، ومعدل التعلم اليومي.',
    'settings.appearance': 'المظهر والواجهة',
    'settings.themeDesc': 'التبديل بين الوضع الداكن عالي التباين والوضع الفاتح الأنيق.',
    'settings.langDesc': 'اختر لغة عرض الواجهة. تدعم اللغة العربية اتجاه الكتابة من اليمين إلى اليسار (RTL) تلقائياً.',
    'settings.audioDesc': 'إشارات صوتية هادئة عند إنجاز المهام والتنقل بين الصفحات.',
    'settings.learning': 'تفضيلات التعلم',
    'settings.dailyGoal': 'الهدف اليومي للمحادثة',
    'settings.dailyGoalDesc': 'الدقائق اليومية المخصصة للمحادثة الصوتية التفاعلية مع المدرب الذكي.',
    'settings.account': 'الحساب والملف الشخصي',
    'settings.currentRole': 'الدور الحالي',
    'settings.email': 'البريد الإلكتروني',
    'settings.verified': 'حساب موثق',
    'settings.unverified': 'بانتظار تأكيد البريد الإلكتروني',
    'settings.resendEmail': 'إعادة إرسال رسالة التوثيق',

    // Quick Action & Feature Highlights
    'dash.welcome': 'مرحباً بك مجدداً',
    'dash.speakingTime': 'وقت التحدث اليومي',
    'dash.timeLeft': 'متبقي اليوم',
    'dash.activeMission': 'مهمة التعلم الحالية',
    'dash.quickPractice': 'جلسة صوتية سريعة',
    'dash.continueLearning': 'متابعة الدرس',
  },

  de: {
    // Brand & Global
    'brand.name': 'Fluentra',
    'brand.tagline': 'KI-gestützte Englischbildung · A1 bis C1',
    'common.settings': 'Einstellungen',
    'common.preferences': 'Präferenzen',
    'common.language': 'Sprache',
    'common.changeLanguage': 'Sprache ändern',
    'common.selectLanguage': 'Sprache auswählen',
    'common.theme': 'Design',
    'common.darkTheme': 'Dunkles Design',
    'common.lightTheme': 'Helles Design',
    'common.systemTheme': 'Systemstandard',
    'common.soundEffects': 'Soundeffekte',
    'common.soundOn': 'Soundeffekte an',
    'common.soundOff': 'Soundeffekte stumm',
    'common.saveChanges': 'Änderungen speichern',
    'common.saved': 'Einstellungen erfolgreich gespeichert',
    'common.close': 'Schließen',
    'common.cancel': 'Abbrechen',
    'common.home': 'Startseite',
    'common.signOut': 'Abmelden',
    'common.getStarted': 'Jetzt starten',
    'common.openWorkspace': 'Workspace öffnen',
    'common.signIn': 'Anmelden',
    'common.minutes': 'Min',
    'common.minutesLong': 'Minuten',
    'common.streak': 'Tage in Folge',
    'common.xp': 'XP',
    'common.level': 'CEFR-Niveau',
    'common.practice': 'Üben',
    'common.start': 'Starten',
    'common.completed': 'Abgeschlossen',
    'common.inProgress': 'In Bearbeitung',

    // Navigation Views
    'nav.dashboard': 'Schüler-Dashboard',
    'nav.overview': 'Übersicht',
    'nav.lessons': 'CEFR-Lektionen',
    'nav.reading': 'Lesen verbessern',
    'nav.coach': 'KI-Sprech-Coach',
    'nav.interview': 'Vorstellungsgespräch',
    'nav.writing': 'Schreiblabor',
    'nav.ielts': 'IELTS-Navigator',
    'nav.progress': 'Fortschritt & Analysen',
    'nav.teacher': 'Lehrer-Studio',
    'nav.admin': 'Admin-Konsole',
    'nav.settings': 'Einstellungen',

    // Settings Modal
    'settings.title': 'Plattform-Einstellungen',
    'settings.subtitle': 'Passen Sie Anzeigesprache, visuelles Design, Audio-Feedback und Lerntempo an.',
    'settings.appearance': 'Erscheinungsbild & Benutzeroberfläche',
    'settings.themeDesc': 'Wechseln Sie zwischen kontrastreichem Dunkelmodus und klarem Hellmodus.',
    'settings.langDesc': 'Wählen Sie Ihre Anzeigesprache. Arabisch aktiviert automatisch das RTL-Layout.',
    'settings.audioDesc': 'Dezente akustische Rückmeldungen bei Aktionen und Lern-Meilensteinen.',
    'settings.learning': 'Lernpräferenzen',
    'settings.dailyGoal': 'Tägliches Sprechziel',
    'settings.dailyGoalDesc': 'Empfohlene tägliche Sprachpraxis-Minuten mit dem KI-Coach.',
    'settings.account': 'Konto & Profil',
    'settings.currentRole': 'Aktuelle Rolle',
    'settings.email': 'E-Mail-Adresse',
    'settings.verified': 'Verifiziertes Konto',
    'settings.unverified': 'Nicht verifiziert (Bestätigung ausstehend)',
    'settings.resendEmail': 'Bestätigung erneut senden',

    // Quick Action & Feature Highlights
    'dash.welcome': 'Willkommen zurück',
    'dash.speakingTime': 'Tägliche Sprechzeit',
    'dash.timeLeft': 'heute übrig',
    'dash.activeMission': 'Aktuelle Lernmission',
    'dash.quickPractice': 'Schnelle Sprach-Session',
    'dash.continueLearning': 'Lektion fortsetzen',
  },

  fr: {
    // Brand & Global
    'brand.name': 'Fluentra',
    'brand.tagline': 'Apprentissage de l\'anglais par IA · A1 à C1',
    'common.settings': 'Paramètres',
    'common.preferences': 'Préférences',
    'common.language': 'Langue',
    'common.changeLanguage': 'Changer de langue',
    'common.selectLanguage': 'Choisir la langue',
    'common.theme': 'Thème',
    'common.darkTheme': 'Thème sombre',
    'common.lightTheme': 'Thème clair',
    'common.systemTheme': 'Système par défaut',
    'common.soundEffects': 'Effets sonores',
    'common.soundOn': 'Effets sonores activés',
    'common.soundOff': 'Effets sonores désactivés',
    'common.saveChanges': 'Enregistrer les modifications',
    'common.saved': 'Paramètres enregistrés avec succès',
    'common.close': 'Fermer',
    'common.cancel': 'Annuler',
    'common.home': 'Accueil',
    'common.signOut': 'Déconnexion',
    'common.getStarted': 'Commencer gratuitement',
    'common.openWorkspace': 'Ouvrir l\'espace',
    'common.signIn': 'Connexion',
    'common.minutes': 'min',
    'common.minutesLong': 'minutes',
    'common.streak': 'jours consécutifs',
    'common.xp': 'XP',
    'common.level': 'Niveau CECR',
    'common.practice': 'S\'entraîner',
    'common.start': 'Démarrer',
    'common.completed': 'Terminé',
    'common.inProgress': 'En cours',

    // Navigation Views
    'nav.dashboard': 'Tableau de bord étudiant',
    'nav.overview': 'Vue d\'ensemble',
    'nav.lessons': 'Leçons CECR',
    'nav.reading': 'Améliorer votre lecture',
    'nav.coach': 'Coach d\'expression vocale IA',
    'nav.interview': 'Entretien d\'embauche',
    'nav.writing': 'Laboratoire d\'écriture',
    'nav.ielts': 'Navigateur IELTS',
    'nav.progress': 'Progrès & Analyses',
    'nav.teacher': 'Studio Enseignant',
    'nav.admin': 'Console d\'administration',
    'nav.settings': 'Paramètres',

    // Settings Modal
    'settings.title': 'Paramètres de la plateforme',
    'settings.subtitle': 'Personnalisez la langue d\'affichage, le thème visuel, les signaux sonores et le rythme d\'apprentissage.',
    'settings.appearance': 'Apparence & Interface',
    'settings.themeDesc': 'Basculez entre le mode sombre immersif et le mode clair lumineux.',
    'settings.langDesc': 'Choisissez la langue de l\'interface. L\'arabe active automatiquement l\'orientation RTL.',
    'settings.audioDesc': 'Retour sonore subtil pour les étapes franchies et la navigation.',
    'settings.learning': 'Préférences d\'apprentissage',
    'settings.dailyGoal': 'Objectif quotidien de parole',
    'settings.dailyGoalDesc': 'Minutes quotidiennes recommandées de pratique vocale avec le Coach IA.',
    'settings.account': 'Compte & Profil',
    'settings.currentRole': 'Rôle actuel',
    'settings.email': 'Adresse e-mail',
    'settings.verified': 'Compte vérifié',
    'settings.unverified': 'Non vérifié (Vérification e-mail en attente)',
    'settings.resendEmail': 'Renvoyer l\'e-mail de confirmation',

    // Quick Action & Feature Highlights
    'dash.welcome': 'Bon retour',
    'dash.speakingTime': 'Temps de parole quotidien',
    'dash.timeLeft': 'restant aujourd\'hui',
    'dash.activeMission': 'Mission d\'apprentissage active',
    'dash.quickPractice': 'Session vocale rapide',
    'dash.continueLearning': 'Reprendre la leçon',
  },
};

const STORAGE_KEY = 'fluentra_language';
type Listener = (lang: AppLanguage) => void;
const listeners = new Set<Listener>();

function getInitialLanguage(): AppLanguage {
  if (typeof window === 'undefined') return 'en';
  try {
    const saved = localStorage.getItem(STORAGE_KEY) as AppLanguage | null;
    if (saved && (saved === 'en' || saved === 'ar' || saved === 'de' || saved === 'fr')) {
      return saved;
    }
    const navLang = navigator.language?.toLowerCase() || '';
    if (navLang.startsWith('ar')) return 'ar';
    if (navLang.startsWith('de')) return 'de';
    if (navLang.startsWith('fr')) return 'fr';
  } catch {
    // ignore
  }
  return 'en';
}

let currentLanguage: AppLanguage = getInitialLanguage();

function applyLanguageToDocument(lang: AppLanguage) {
  if (typeof document === 'undefined') return;
  const meta = SUPPORTED_LANGUAGES.find((l) => l.code === lang) || SUPPORTED_LANGUAGES[0];
  document.documentElement.lang = meta.code;
  document.documentElement.dir = meta.dir;
}

// Initial application
if (typeof document !== 'undefined') {
  applyLanguageToDocument(currentLanguage);
}

export const i18n = {
  getLanguage(): AppLanguage {
    return currentLanguage;
  },

  getLanguageMeta(lang: AppLanguage = currentLanguage): LanguageMeta {
    return SUPPORTED_LANGUAGES.find((l) => l.code === lang) || SUPPORTED_LANGUAGES[0];
  },

  setLanguage(lang: AppLanguage) {
    if (lang === currentLanguage) return;
    currentLanguage = lang;
    try {
      localStorage.setItem(STORAGE_KEY, lang);
    } catch {
      // ignore
    }
    applyLanguageToDocument(lang);
    listeners.forEach((fn) => fn(lang));
  },

  t(key: string, fallback?: string): string {
    const dict = TRANSLATIONS[currentLanguage] || TRANSLATIONS.en;
    if (dict[key]) return dict[key];
    if (TRANSLATIONS.en[key]) return TRANSLATIONS.en[key];
    return fallback ?? key;
  },

  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

export function useTranslation() {
  const [lang, setLang] = useState<AppLanguage>(() => i18n.getLanguage());

  useEffect(() => {
    return i18n.subscribe((newLang) => {
      setLang(newLang);
    });
  }, []);

  return {
    lang,
    dir: i18n.getLanguageMeta(lang).dir,
    t: (key: string, fallback?: string) => i18n.t(key, fallback),
    setLanguage: (newLang: AppLanguage) => i18n.setLanguage(newLang),
    supportedLanguages: SUPPORTED_LANGUAGES,
  };
}
