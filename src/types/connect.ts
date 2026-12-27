import type { CefrLevel } from './fluentra';

export type OnlinePresence = 'online' | 'away' | 'busy' | 'in_call' | 'offline';
export type AllowCallsFrom = 'everyone' | 'friends' | 'nobody';
export type FriendRequestStatus = 'pending' | 'accepted' | 'declined' | 'canceled';
export type MessageType = 'text' | 'image' | 'file' | 'call_event' | 'speaking_invite';
export type CallType = 'audio' | 'video';
export type CallMode = 'direct' | 'group' | 'speaking_partner';
export type CallStatus = 'ringing' | 'active' | 'ended' | 'declined' | 'missed';
export type CallLifecyclePhase =
  | 'initiating'
  | 'ringing'
  | 'accepted'
  | 'connecting'
  | 'connected'
  | 'declined'
  | 'missed'
  | 'ended'
  | 'failed';
export type ConnectTab =
  | 'engine'
  | 'calls'
  | 'partners'
  | 'discover'
  | 'friends'
  | 'groups'
  | 'requests'
  | 'messages'
  | 'reading'
  | 'analytics'
  | 'notifications';

export type ZoomViewMode = 'gallery' | 'speaker';
export type MeetingParticipantRole = 'student' | 'teacher' | 'admin';

export interface BreakoutRoomItem {
  id: string;
  name: string;
  topic?: string;
  participantUids: string[];
}

export interface WaitingRoomEntry {
  uid: string;
  displayName: string;
  requestedAtMs: number;
}

export interface MeetingPollOption {
  id: string;
  text: string;
  voterUids: string[];
}

export interface MeetingPoll {
  id: string;
  question: string;
  options: MeetingPollOption[];
  createdByUid: string;
  createdByName: string;
  closed: boolean;
  createdAtMs: number;
}

export interface LiveCaptionEntry {
  id: string;
  uid: string;
  displayName: string;
  text: string;
  isFinal: boolean;
  ts: number;
}

export interface FloatingReactionItem {
  id: string;
  uid: string;
  displayName: string;
  emoji: string;
  ts: number;
}

export interface MeetingRoomSnapshot {
  sessionId: string;
  hostUid: string;
  locked: boolean;
  waitingRoomEnabled: boolean;
  muteAllLocked: boolean;
  spotlightUid: string | null;
  waitingUsers: WaitingRoomEntry[];
  admittedUids: string[];
  joinedUids: string[];
  breakoutActive: boolean;
  breakoutRooms: BreakoutRoomItem[];
  activePoll: MeetingPoll | null;
  roleByUid: Record<string, MeetingParticipantRole>;
  lastBroadcast: { message: string; senderName: string; ts: number } | null;
}

export interface SavedStudyGroup {
  id: string;
  name: string;
  topic: string;
  memberUids: string[];
  callType: CallType;
  createdAtMs: number;
}

export const LEARNING_INTERESTS = [
  'Daily Conversation',
  'Travel & Culture',
  'Business English',
  'Job Interviews',
  'Customer Service',
  'IELTS Prep',
  'Tech & Startups',
  'Movies & Podcasts',
  'Public Speaking',
  'Academic Writing',
] as const;

export interface SpeakingTopicOption {
  id: string;
  category: string;
  title: string;
  starterPrompt: string;
  recommendedLevel: CefrLevel;
}

export const SPEAKING_PARTNER_TOPICS: SpeakingTopicOption[] = [
  {
    id: 'daily_life',
    category: 'Daily Life',
    title: 'Everyday Routines & Culture',
    starterPrompt: 'Compare morning habits, favorite local food, and what makes a great weekend in your city.',
    recommendedLevel: 'A2',
  },
  {
    id: 'travel',
    category: 'Travel',
    title: 'Travel Stories & Airport Situations',
    starterPrompt: 'Share an unexpected travel twist and practice polite hotel or airline problem-solving.',
    recommendedLevel: 'B1',
  },
  {
    id: 'business_english',
    category: 'Business English',
    title: 'Meetings & Workplace Updates',
    starterPrompt: 'Practice giving clear 60-second project updates and politely disagreeing in team syncs.',
    recommendedLevel: 'B2',
  },
  {
    id: 'job_interviews',
    category: 'Job Interviews',
    title: 'Mock Behavioral Interviews',
    starterPrompt: 'Take turns asking STAR-method interview questions and giving constructive feedback.',
    recommendedLevel: 'B2',
  },
  {
    id: 'customer_service',
    category: 'Customer Service',
    title: 'Customer Support Roleplay',
    starterPrompt: 'Practice calming upset callers, confirming billing details, and offering clear solutions.',
    recommendedLevel: 'B1',
  },
  {
    id: 'ielts_speaking',
    category: 'IELTS Speaking',
    title: 'IELTS Part 2 & 3 Cue Cards',
    starterPrompt: 'Speak for 2 minutes on a cue card while your partner times you and asks follow-ups.',
    recommendedLevel: 'B2',
  },
  {
    id: 'debate_discussion',
    category: 'Debate & Discussion',
    title: 'Friendly Debates & Nuance',
    starterPrompt: 'Explore thoughtful pros and cons around remote work, AI tools, or city life.',
    recommendedLevel: 'C1',
  },
];

export interface PublicStudentProfile {
  uid: string;
  username: string;
  usernameLower: string;
  displayName: string;
  displayNameLower: string;
  avatarUrl?: string;
  cefrLevel: CefrLevel;
  interests: string[];
  speakingTopics: string[];
  bio?: string;
  discoverable: boolean;
  showOnlineStatus: boolean;
  onlineStatus: OnlinePresence;
  availableForSpeaking: boolean;
  allowCallsFrom: AllowCallsFrom;
  allowSpeakingInvites: boolean;
  lastSeenAt?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface FriendRequestRecord {
  id: string;
  fromUid: string;
  toUid: string;
  participantIds: string[];
  fromName: string;
  fromUsername: string;
  fromAvatarUrl?: string;
  fromCefr: CefrLevel;
  toName: string;
  toUsername: string;
  toAvatarUrl?: string;
  toCefr: CefrLevel;
  message?: string;
  status: FriendRequestStatus;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface FriendProfileSnapshot {
  uid: string;
  displayName: string;
  username: string;
  avatarUrl?: string;
  cefrLevel: CefrLevel;
}

export interface FriendshipRecord {
  id: string;
  userA: string;
  userB: string;
  userIds: string[];
  profiles?: Record<string, FriendProfileSnapshot>;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ConversationRecord {
  id: string;
  type: 'direct';
  participantIds: string[];
  participantsMap?: Record<string, FriendProfileSnapshot>;
  lastMessageText?: string;
  lastMessageEncrypted?: string;
  lastMessageAt?: unknown;
  lastMessageBy?: string;
  unreadCounts?: Record<string, number>;
  lastReadAt?: Record<string, unknown>;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface DirectMessageRecord {
  id: string;
  senderId: string;
  senderName: string;
  participantIds: string[];
  text: string;
  messageType: MessageType;
  e2eeVersion?: 1;
  ciphertext?: string;
  iv?: string;
  senderPubKey?: string;
  recipientPubKey?: string;
  recipientKeyId?: string;
  attachmentId?: string;
  attachmentName?: string;
  attachmentMime?: string;
  attachmentSize?: number;
  callSessionId?: string;
  callType?: CallType;
  readBy: string[];
  reactions?: Record<string, string[]>;
  createdAt?: unknown;
}

export interface ConnectAttachmentDoc {
  conversationId: string;
  uploaderId: string;
  participantIds: string[];
  fileName: string;
  mimeType: 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf' | 'text/plain';
  sizeBytes: number;
  dataBase64: string;
  isEncrypted?: boolean;
  fileIv?: string;
  createdAt?: unknown;
}

export interface CallSessionRecord {
  id: string;
  roomName: string;
  callType: CallType;
  mode: CallMode;
  hostId: string;
  hostName: string;
  hostAvatarUrl?: string;
  topic?: string;
  cefrLevel?: CefrLevel;
  invitedParticipantIds: string[];
  activeParticipantIds: string[];
  status: CallStatus;
  maxParticipants: number;
  inviteCode?: string;
  inviteExpiresAt?: unknown;
  aiConsentByUid?: Record<string, boolean>;
  aiSummaryText?: string;
  startedAt?: unknown;
  endedAt?: unknown;
  createdAt?: unknown;
  updatedAt?: unknown;
}

export interface ConnectNotificationRecord {
  id: string;
  recipientId: string;
  senderId: string;
  senderName: string;
  senderAvatarUrl?: string;
  type: 'friend_request' | 'friend_accepted' | 'message' | 'incoming_call' | 'speaking_invite';
  title: string;
  body: string;
  targetId?: string;
  read: boolean;
  createdAt?: unknown;
}

export interface UserBlockRecord {
  id: string;
  blockerId: string;
  blockedId: string;
  createdAt?: unknown;
}

export interface IncomingCallAlert {
  sessionId: string;
  roomName: string;
  callType: CallType;
  mode: CallMode;
  hostId: string;
  hostName: string;
  hostAvatarUrl?: string;
  topic?: string;
  cefrLevel?: CefrLevel;
  inviteCode?: string;
  createdAtMs: number;
  expiresAtMs?: number;
}

export interface OutgoingCallAlert {
  sessionId: string;
  recipientUid: string;
  recipientName: string;
  callType: CallType;
  phase: CallLifecyclePhase;
  startedAtMs: number;
}

export interface ActiveCallConnection {
  sessionId: string;
  roomName: string;
  callType: CallType;
  mode: CallMode;
  hostId: string;
  isHost: boolean;
  topic?: string;
  inviteCode?: string;
  inviteExpiresAtMs?: number;
  maxParticipants: number;
  waitingRoomEnabled?: boolean;
  isAiLearningRoom?: boolean;
  livekitConfigured: boolean;
  livekitToken: string | null;
  livekitUrl: string | null;
}

export interface ConnectConfigInfo {
  livekitConfigured: boolean;
  livekitUrl: string | null;
  maxGroupParticipants: number;
  aiCoachAvailable: boolean;
  maxAttachmentBytes: number;
  allowedAttachmentMimes: string[];
}

export interface CallPostReport {
  summary: string;
  vocabularyUpgrades: Array<{ word: string; meaning: string; example: string }>;
  grammarFeedback: Array<{ original: string; improved: string; reason: string }>;
  nextPracticePrompt: string;
}
