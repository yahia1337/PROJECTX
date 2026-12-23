import type {
  AccessTier,
  EntitlementKey,
  EntitlementMap,
  SubscriptionSnapshot,
} from './types.ts';

const LIMITED_ACCESS_FEATURES = new Set<EntitlementKey>([
  'dashboard_overview',
  'progress_analytics',
  'account_settings',
]);

const FULL_STUDENT_FEATURES: EntitlementKey[] = [
  'dashboard_overview',
  'progress_analytics',
  'account_settings',
  'cefr_lessons',
  'ai_coach_live',
  'ai_coach_chat',
  'writing_lab',
  'ielts_navigator',
  'adaptive_plan',
];

export function resolveEntitlements(
  snapshot: SubscriptionSnapshot,
  role: 'admin' | 'teacher' | 'student'
): EntitlementMap {
  const tier: AccessTier = role === 'admin' || role === 'teacher' ? 'full' : snapshot.access.tier;
  const features: Record<EntitlementKey, boolean> = {
    dashboard_overview: true,
    progress_analytics: true,
    account_settings: true,
    cefr_lessons: false,
    ai_coach_live: false,
    ai_coach_chat: false,
    writing_lab: false,
    ielts_navigator: false,
    adaptive_plan: false,
    teacher_studio: role === 'teacher' || role === 'admin',
    admin_console: role === 'admin',
  };

  if (tier === 'full') {
    for (const key of FULL_STUDENT_FEATURES) {
      features[key] = true;
    }
  } else {
    for (const key of LIMITED_ACCESS_FEATURES) {
      features[key] = true;
    }
  }

  return {
    tier,
    features,
    resolvedAt: new Date(snapshot.serverNowMs).toISOString(),
    lifecycleState: snapshot.lifecycleState,
  };
}

export function hasFeatureEntitlement(
  snapshot: SubscriptionSnapshot,
  role: 'admin' | 'teacher' | 'student',
  feature: EntitlementKey
): boolean {
  const map = resolveEntitlements(snapshot, role);
  return Boolean(map.features[feature]);
}
