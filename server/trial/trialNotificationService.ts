import { persistTrialNotificationDoc } from './firestoreRest.ts';
import type {
  SubscriptionSnapshot,
  TrialNotificationEventType,
  TrialNotificationRecord,
  TrialRuntimeConfig,
} from './types.ts';

// Idempotent per-user notification registry (prevents duplicate alerts across logins/polling)
const sentNotificationsByUid = new Map<string, Map<TrialNotificationEventType, TrialNotificationRecord>>();

export interface EmailNotificationAdapter {
  send: (input: {
    toUserId: string;
    eventType: TrialNotificationEventType;
    title: string;
    message: string;
  }) => Promise<boolean>;
}

let emailAdapter: EmailNotificationAdapter | null = null;

export function registerEmailNotificationAdapter(adapter: EmailNotificationAdapter | null): void {
  emailAdapter = adapter;
}

export function clearTrialNotificationsForTests(): void {
  sentNotificationsByUid.clear();
}

const HOUR_MS = 60 * 60 * 1000;

interface MilestoneTemplate {
  eventType: TrialNotificationEventType;
  title: string;
  message: string;
  severity: TrialNotificationRecord['severity'];
}

function resolveMilestoneTemplate(snapshot: SubscriptionSnapshot): MilestoneTemplate | null {
  if (snapshot.lifecycleState === 'CONVERTED_TO_PAID') {
    return {
      eventType: 'subscription_activated',
      title: 'Fluentra Subscription Active',
      message: 'Your subscription is active and all learning tools, AI Coach, and IELTS prep are unlocked.',
      severity: 'success',
    };
  }
  if (snapshot.isExpired) {
    return {
      eventType: 'trial_expired',
      title: 'Your 3-Day Free Trial Has Ended',
      message: 'Your progress, XP, streaks, and learning history are safely saved. Subscribe anytime to continue learning.',
      severity: 'alert',
    };
  }
  if (snapshot.lifecycleState === 'ACTIVE' || snapshot.lifecycleState === 'ADMIN_EXTENDED') {
    const rem = snapshot.remainingMs;
    if (rem > 0 && rem <= 6 * HOUR_MS) {
      return {
        eventType: 'trial_6h_remaining',
        title: '6 Hours Left in Your Free Trial',
        message: 'You have less than 6 hours left of full access. All your progress remains saved automatically.',
        severity: 'warning',
      };
    }
    if (rem > 6 * HOUR_MS && rem <= 24 * HOUR_MS) {
      return {
        eventType: 'trial_24h_remaining',
        title: '24 Hours Left in Your Free Trial',
        message: 'One day remains on your Fluentra full-access trial. Keep enjoying every feature normally.',
        severity: 'info',
      };
    }
    if (rem > 24 * HOUR_MS && rem <= 48 * HOUR_MS) {
      return {
        eventType: 'trial_48h_remaining',
        title: '2 Days Remaining on Your Free Trial',
        message: 'You are making great progress. Full access continues with zero restrictions.',
        severity: 'info',
      };
    }
    return {
      eventType: 'trial_activated',
      title: 'Fluentra Full Access Trial Started',
      message: 'You have 72 hours of full, unrestricted access to AI Coach, lessons, writing lab, and IELTS prep.',
      severity: 'success',
    };
  }
  return null;
}

export async function emitIdempotentTrialNotification(
  cfg: TrialRuntimeConfig,
  uid: string,
  eventType: TrialNotificationEventType,
  template: Omit<MilestoneTemplate, 'eventType'>,
  idToken?: string
): Promise<{ emitted: boolean; record: TrialNotificationRecord }> {
  let userMap = sentNotificationsByUid.get(uid);
  if (!userMap) {
    userMap = new Map<TrialNotificationEventType, TrialNotificationRecord>();
    sentNotificationsByUid.set(uid, userMap);
  }

  const existing = userMap.get(eventType);
  if (existing) {
    return { emitted: false, record: existing };
  }

  const now = cfg.isIsolatedTestMode() && cfg.getTestHooks()?.nowMs
    ? cfg.getTestHooks()!.nowMs!()
    : Date.now();
  const record: TrialNotificationRecord = {
    id: `${uid}_${eventType}`,
    userId: uid,
    eventType,
    title: template.title,
    message: template.message,
    severity: template.severity,
    channel: 'in_app',
    createdAtMs: now,
    createdAtIso: new Date(now).toISOString(),
  };

  userMap.set(eventType, record);

  if (idToken) {
    void persistTrialNotificationDoc(cfg, record, idToken);
  }
  if (emailAdapter) {
    void emailAdapter.send({
      toUserId: uid,
      eventType,
      title: template.title,
      message: template.message,
    }).catch(() => false);
  }

  return { emitted: true, record };
}

export async function evaluateMilestoneNotifications(
  cfg: TrialRuntimeConfig,
  uid: string,
  snapshot: SubscriptionSnapshot,
  idToken?: string
): Promise<TrialNotificationRecord[]> {
  const tpl = resolveMilestoneTemplate(snapshot);
  if (tpl) {
    await emitIdempotentTrialNotification(
      cfg,
      uid,
      tpl.eventType,
      { title: tpl.title, message: tpl.message, severity: tpl.severity },
      idToken
    );
  }
  return getUserTrialNotifications(uid);
}

export function getUserTrialNotifications(uid: string): TrialNotificationRecord[] {
  const map = sentNotificationsByUid.get(uid);
  if (!map) return [];
  return Array.from(map.values()).sort((a, b) => b.createdAtMs - a.createdAtMs);
}
