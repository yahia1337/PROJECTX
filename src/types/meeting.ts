export type MeetingType = 'instant' | 'scheduled' | 'personal';
export type MeetingStatus = 'active' | 'scheduled' | 'ended';
export type MeetingRole = 'host' | 'cohost' | 'participant';
export type MeetingRouteStage = 'entry' | 'lobby' | 'room';

export interface PublicMeetingInfo {
  meetingId: string;
  title: string;
  hostName: string;
  hostAvatarUrl?: string;
  type: MeetingType;
  status: MeetingStatus;
  scheduledAtIso: string | null;
  durationMinutes: number | null;
  expiresAtMs: number | null;
  isExpired: boolean;
  requiresPasscode: boolean;
  allowGuests: boolean;
  requireAuth: boolean;
  waitingRoomEnabled: boolean;
  locked: boolean;
  maxParticipants: number;
  participantCount: number;
  isHost: boolean;
  isCoHost: boolean;
  livekitConfigured: boolean;
  createdAtMs: number;
}

export interface HostMeetingSummary extends PublicMeetingInfo {
  passcodePreview?: string;
  joinUrl?: string;
}

export interface MeetingParticipant {
  participantId: string;
  displayName: string;
  avatarUrl?: string;
  role: MeetingRole;
  isGuest: boolean;
  micMuted: boolean;
  camOff: boolean;
  screenSharing: boolean;
  handRaised: boolean;
  joinedAtMs: number;
}

export interface MeetingWaitingEntry {
  participantId: string;
  displayName: string;
  isGuest: boolean;
  requestedAtMs: number;
}

export interface MeetingChatMessage {
  id: string;
  participantId: string;
  senderName: string;
  senderRole: MeetingRole;
  text: string;
  ts: number;
}

export interface MeetingRoomStatePayload {
  meetingId: string;
  title: string;
  hostName: string;
  hostAvatarUrl?: string;
  type: MeetingType;
  status: MeetingStatus;
  locked: boolean;
  allowGuests: boolean;
  requireAuth: boolean;
  waitingRoomEnabled: boolean;
  maxParticipants: number;
  expiresAtMs: number | null;
  participants: MeetingParticipant[];
  waitingList: MeetingWaitingEntry[];
  chatHistory?: MeetingChatMessage[];
}

export interface MeetingJoinResponse {
  ok: true;
  meetingId: string;
  participantId: string;
  meetToken: string;
  role: MeetingRole;
  isGuest: boolean;
  displayName: string;
  entryState: 'admitted' | 'waiting';
  meeting: PublicMeetingInfo;
  livekitConfigured: boolean;
  livekitUrl: string | null;
  livekitToken: string | null;
}

export interface CreateMeetingInput {
  title: string;
  type: MeetingType;
  scheduledAtIso?: string | null;
  durationMinutes?: number;
  passcode?: string;
  expiresInHours?: number | null;
  maxParticipants?: number;
  allowGuests?: boolean;
  requireAuth?: boolean;
  waitingRoomEnabled?: boolean;
}

export const MEETING_ID_RE = /^[A-Za-z0-9]{8,16}$/;

export function buildMeetingUrl(meetingId: string, stage: MeetingRouteStage = 'entry'): string {
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://fluentra.app';
  const suffix = stage === 'entry' ? '' : `/${stage}`;
  return `${origin}/meet/${encodeURIComponent(meetingId)}${suffix}`;
}

export function buildMeetingInvitationText(opts: {
  title: string;
  hostName: string;
  meetingId: string;
  passcode?: string | null;
}): string {
  const url = buildMeetingUrl(opts.meetingId, 'entry');
  const lines = [
    "You're invited to a Fluentra meeting!",
    '',
    `Meeting: ${opts.title.trim() || 'Fluentra Meeting'}`,
    `Host: ${opts.hostName.trim() || 'Fluentra Host'}`,
    `Join here: ${url}`,
  ];
  const cleanCode = (opts.passcode || '').trim();
  if (cleanCode) {
    lines.push(`Passcode: ${cleanCode}`);
  }
  return lines.join('\n');
}

export function extractMeetingIdFromInput(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const pathMatch = trimmed.match(/\/meet\/([A-Za-z0-9]{8,16})(?:\/|$|\?|#)/i);
  if (pathMatch && MEETING_ID_RE.test(pathMatch[1])) {
    return pathMatch[1];
  }
  if (MEETING_ID_RE.test(trimmed)) {
    return trimmed;
  }
  return null;
}
