import { useCallback, useEffect, useState } from 'react';
import {
  Ban,
  Check,
  Flag,
  MessageSquare,
  Phone,
  Search,
  Settings,
  Sparkles,
  UserPlus,
  Video,
  X,
} from 'lucide-react';
import type { DocumentData, QueryDocumentSnapshot } from 'firebase/firestore';
import { useAuth } from '../AuthContext';
import { useConnect } from './ConnectContext';
import {
  blockUser,
  discoverStudentsPage,
  formatDefaultUsername,
  getOrCreateDirectConversation,
  sendDirectMessage,
  sendFriendRequest,
  submitAbuseReport,
  updateMyPublicProfile,
} from '../../lib/connectService';
import { safeExternalUrl } from '../../lib/sanitize';
import { CEFR_LEVELS, type CefrLevel } from '../../types/fluentra';
import {
  LEARNING_INTERESTS,
  SPEAKING_PARTNER_TOPICS,
  type AllowCallsFrom,
  type ConversationRecord,
  type PublicStudentProfile,
  type SpeakingTopicOption,
} from '../../types/connect';

interface DiscoverAndPartnersViewProps {
  mode: 'discover' | 'partners';
  onOpenChat: (conversationId: string, initialConv?: ConversationRecord) => void;
}

export function DiscoverAndPartnersView({ mode, onOpenChat }: DiscoverAndPartnersViewProps) {
  const { user, profile } = useAuth();
  const {
    myPublicProfile,
    setMyPublicProfile,
    friendUidSet,
    friendRequests,
    blockedUidSet,
    presenceMap,
    sendUserPing,
    startCall,
  } = useConnect();

  const [students, setStudents] = useState<PublicStudentProfile[]>([]);
  const [cursor, setCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [cefrFilter, setCefrFilter] = useState<CefrLevel | 'ALL'>('ALL');
  const [interestFilter, setInterestFilter] = useState('');
  const [speakingOnly, setSpeakingOnly] = useState(mode === 'partners');
  const [selectedProfile, setSelectedProfile] = useState<PublicStudentProfile | null>(null);
  const [topicModalTarget, setTopicModalTarget] = useState<PublicStudentProfile | null>(null);
  const [chosenTopic, setChosenTopic] = useState<SpeakingTopicOption>(SPEAKING_PARTNER_TOPICS[0]);
  const [reportTarget, setReportTarget] = useState<PublicStudentProfile | null>(null);
  const [reportCategory, setReportCategory] = useState<'harassment' | 'spam' | 'inappropriate_content' | 'impersonation' | 'other'>('harassment');
  const [reportDetails, setReportDetails] = useState('');
  const [feedbackBanner, setFeedbackBanner] = useState('');

  // My Connect profile & privacy editor modal
  const [editingSelf, setEditingSelf] = useState(false);
  const [usernameDraft, setUsernameDraft] = useState('');
  const [bioDraft, setBioDraft] = useState('');
  const [interestsDraft, setInterestsDraft] = useState<string[]>([]);
  const [discoverableDraft, setDiscoverableDraft] = useState(true);
  const [showOnlineDraft, setShowOnlineDraft] = useState(true);
  const [speakingAvailDraft, setSpeakingAvailDraft] = useState(true);
  const [allowCallsDraft, setAllowCallsDraft] = useState<AllowCallsFrom>('everyone');
  const [savingSelf, setSavingSelf] = useState(false);
  const [selfError, setSelfError] = useState('');

  useEffect(() => {
    setSpeakingOnly(mode === 'partners');
  }, [mode]);

  useEffect(() => {
    if (!myPublicProfile) return;
    setUsernameDraft(myPublicProfile.username);
    setBioDraft(myPublicProfile.bio || '');
    setInterestsDraft(myPublicProfile.interests || []);
    setDiscoverableDraft(myPublicProfile.discoverable);
    setShowOnlineDraft(myPublicProfile.showOnlineStatus);
    setSpeakingAvailDraft(myPublicProfile.availableForSpeaking);
    setAllowCallsDraft(myPublicProfile.allowCallsFrom);
  }, [myPublicProfile]);

  const loadStudents = useCallback(
    async (reset = true) => {
      if (!user) return;
      if (reset) setLoading(true);
      else setLoadingMore(true);

      try {
        const res = await discoverStudentsPage({
          viewerUid: user.uid,
          cefrFilter,
          speakingOnly,
          interestFilter,
          searchQuery,
          pageSize: 12,
          cursor: reset ? null : cursor,
        });
        const cleanItems = res.items.filter((s) => !blockedUidSet.has(s.uid));
        setStudents((prev) => (reset ? cleanItems : [...prev, ...cleanItems]));
        setCursor(res.nextCursor);
        setHasMore(res.hasMore);
      } catch (err) {
        console.error('Discover students error:', err);
      } finally {
        setLoading(false);
        setLoadingMore(false);
      }
    },
    [user, cefrFilter, speakingOnly, interestFilter, searchQuery, cursor, blockedUidSet]
  );

  useEffect(() => {
    const t = window.setTimeout(() => {
      void loadStudents(true);
    }, 220);
    return () => window.clearTimeout(t);
  }, [user, cefrFilter, speakingOnly, interestFilter, searchQuery, blockedUidSet]);

  if (!user || !profile) return null;

  const getPendingStatus = (targetUid: string): 'none' | 'outgoing' | 'incoming' | 'friend' => {
    if (friendUidSet.has(targetUid)) return 'friend';
    const pending = friendRequests.find(
      (r) =>
        r.status === 'pending' &&
        ((r.fromUid === user.uid && r.toUid === targetUid) ||
          (r.toUid === user.uid && r.fromUid === targetUid))
    );
    if (!pending) return 'none';
    return pending.fromUid === user.uid ? 'outgoing' : 'incoming';
  };

  const handleAddFriend = async (target: PublicStudentProfile) => {
    const senderSnap = myPublicProfile || {
      uid: user.uid,
      username: formatDefaultUsername(profile.displayName, user.uid),
      usernameLower: formatDefaultUsername(profile.displayName, user.uid).toLowerCase(),
      displayName: profile.displayName || 'Learner',
      displayNameLower: (profile.displayName || 'Learner').toLowerCase(),
      avatarUrl: profile.avatarUrl || '',
      cefrLevel: profile.cefrLevel,
      interests: [],
      speakingTopics: [],
      discoverable: true,
      showOnlineStatus: true,
      onlineStatus: 'online' as const,
      availableForSpeaking: true,
      allowCallsFrom: 'everyone' as const,
      allowSpeakingInvites: true,
    };
    try {
      await sendFriendRequest({ fromProfile: senderSnap, toProfile: target });
      sendUserPing(target.uid, 'friend_request', undefined, `${senderSnap.displayName} sent a friend request`);
      setFeedbackBanner(`Friend request sent to ${target.displayName}.`);
    } catch (err) {
      setFeedbackBanner(err instanceof Error ? err.message : 'Unable to send friend request.');
    }
  };

  const handleStartMessage = async (target: PublicStudentProfile) => {
    try {
      setFeedbackBanner('');
      const myUsername = myPublicProfile?.username || formatDefaultUsername(profile.displayName, user.uid);
      const conv = await getOrCreateDirectConversation(
        {
          uid: user.uid,
          displayName: myPublicProfile?.displayName || profile.displayName || 'Learner',
          username: myUsername,
          avatarUrl: myPublicProfile?.avatarUrl || profile.avatarUrl || '',
          cefrLevel: myPublicProfile?.cefrLevel || profile.cefrLevel,
        },
        {
          uid: target.uid,
          displayName: target.displayName,
          username: target.username,
          avatarUrl: target.avatarUrl || '',
          cefrLevel: target.cefrLevel,
        }
      );
      setSelectedProfile(null);
      onOpenChat(conv.id, conv);
    } catch (err) {
      setFeedbackBanner(err instanceof Error ? err.message : 'Unable to open direct message.');
    }
  };

  const handleLaunchSpeakingPartnerSession = async (target: PublicStudentProfile, callType: 'video' | 'audio') => {
    if (!myPublicProfile) return;
    const conn = await startCall({
      callType,
      mode: 'speaking_partner',
      invitedParticipantIds: [target.uid],
      topic: `${chosenTopic.category}: ${chosenTopic.title}`,
      cefrLevel: target.cefrLevel,
      maxParticipants: 2,
    });
    if (conn) {
      const conv = await getOrCreateDirectConversation(
        {
          uid: myPublicProfile.uid,
          displayName: myPublicProfile.displayName,
          username: myPublicProfile.username,
          avatarUrl: myPublicProfile.avatarUrl,
          cefrLevel: myPublicProfile.cefrLevel,
        },
        {
          uid: target.uid,
          displayName: target.displayName,
          username: target.username,
          avatarUrl: target.avatarUrl,
          cefrLevel: target.cefrLevel,
        }
      );
      await sendDirectMessage({
        conversation: conv,
        senderUid: user.uid,
        senderName: myPublicProfile.displayName,
        senderAvatarUrl: myPublicProfile.avatarUrl,
        text: `Invited you to a Speaking Partner ${callType} session on "${chosenTopic.title}" (${chosenTopic.category})`,
        messageType: 'speaking_invite',
        callMeta: { callSessionId: conn.sessionId, callType },
      }).catch(() => null);
      sendUserPing(target.uid, 'speaking_invite', conn.sessionId, chosenTopic.title);
      setTopicModalTarget(null);
    }
  };

  const handleSaveSelfProfile = async () => {
    if (!myPublicProfile) return;
    setSavingSelf(true);
    setSelfError('');
    try {
      const updated = await updateMyPublicProfile(user.uid, myPublicProfile, {
        username: usernameDraft,
        bio: bioDraft,
        interests: interestsDraft,
        discoverable: discoverableDraft,
        showOnlineStatus: showOnlineDraft,
        availableForSpeaking: speakingAvailDraft,
        allowCallsFrom: allowCallsDraft,
      });
      setMyPublicProfile(updated);
      setEditingSelf(false);
      setFeedbackBanner('Your Connect profile and privacy settings were updated.');
    } catch (err) {
      setSelfError(err instanceof Error ? err.message : 'Unable to save profile.');
    } finally {
      setSavingSelf(false);
    }
  };

  const handleBlock = async (target: PublicStudentProfile) => {
    await blockUser(user.uid, target.uid);
    setSelectedProfile(null);
    setStudents((prev) => prev.filter((s) => s.uid !== target.uid));
    setFeedbackBanner(`Blocked @${target.username}. They can no longer message or call you.`);
  };

  const handleSubmitReport = async () => {
    if (!reportTarget) return;
    try {
      await submitAbuseReport({
        reporterId: user.uid,
        reportedUid: reportTarget.uid,
        category: reportCategory,
        details: reportDetails,
      });
      setReportTarget(null);
      setReportDetails('');
      setFeedbackBanner('Report submitted for moderation review.');
    } catch (err) {
      setFeedbackBanner(err instanceof Error ? err.message : 'Please describe the issue (4+ chars).');
    }
  };

  return (
    <div className="space-y-4">
      {/* Search, Filter & My Profile Bar */}
      <div className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-4 space-y-3">
        <div className="flex flex-col md:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search students by display name, @username, or interest..."
              className="w-full min-h-[44px] bg-[#060918] border border-slate-700/80 rounded-xl pl-10 pr-4 text-sm text-white placeholder:text-slate-500 focus:outline-none focus:border-violet-500"
            />
          </div>

          <div className="grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-2">
            <select
              value={cefrFilter}
              onChange={(e) => setCefrFilter(e.target.value as CefrLevel | 'ALL')}
              className="w-full sm:w-auto min-h-[42px] bg-[#060918] border border-slate-700/80 rounded-xl px-3 text-xs text-white"
              aria-label="Filter by CEFR English level"
            >
              <option value="ALL">All Levels</option>
              {CEFR_LEVELS.map((l) => (
                <option key={l.code} value={l.code}>
                  {l.code} · {l.name}
                </option>
              ))}
            </select>

            <select
              value={interestFilter}
              onChange={(e) => setInterestFilter(e.target.value)}
              className="w-full sm:w-auto min-h-[42px] bg-[#060918] border border-slate-700/80 rounded-xl px-3 text-xs text-white"
              aria-label="Filter by learning interest"
            >
              <option value="">All Interests</option>
              {LEARNING_INTERESTS.map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => setEditingSelf(true)}
              className="col-span-2 sm:col-span-1 w-full sm:w-auto min-h-[42px] px-3.5 rounded-xl bg-white/5 hover:bg-white/10 border border-slate-700/80 text-xs font-medium text-slate-200 flex items-center justify-center sm:justify-start gap-2"
            >
              <Settings className="w-4 h-4 text-violet-300 shrink-0" />
              <span className="truncate">@{myPublicProfile?.username || 'profile'}</span>
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-400">
          <label className="inline-flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={speakingOnly}
              onChange={(e) => setSpeakingOnly(e.target.checked)}
              className="rounded border-slate-600 bg-[#060918] text-violet-500"
            />
            <span>Show students currently open to speaking sessions</span>
          </label>
          <span>Privacy protected · Emails are never shared</span>
        </div>
      </div>

      {feedbackBanner && (
        <div className="rounded-xl bg-violet-500/15 border border-violet-500/35 px-4 py-2.5 text-xs text-violet-100 flex items-center justify-between">
          <span>{feedbackBanner}</span>
          <button type="button" onClick={() => setFeedbackBanner('')} className="text-violet-300 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Results Grid */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
          {[1, 2, 3, 4, 5, 6].map((n) => (
            <div key={n} className="h-44 rounded-2xl bg-[#0b1026] border border-slate-800/80 animate-pulse" />
          ))}
        </div>
      ) : students.length === 0 ? (
        <div className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-10 text-center space-y-2">
          <p className="text-sm font-semibold text-white">No matching learners found</p>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            Try clearing your CEFR level or interest filter, or search by another student&apos;s @username.
          </p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {students.map((student) => {
              const liveStatus = student.showOnlineStatus
                ? presenceMap[student.uid] || student.onlineStatus || 'offline'
                : 'offline';
              const relation = getPendingStatus(student.uid);
              const avatar = safeExternalUrl(student.avatarUrl, '');

              return (
                <article
                  key={student.uid}
                  className="rounded-2xl bg-[#0b1026] border border-slate-800/80 hover:border-slate-700 p-4 flex flex-col justify-between gap-4 transition-colors"
                >
                  <div>
                    <div className="flex items-start justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => setSelectedProfile(student)}
                        className="flex items-center gap-3 min-w-0 text-left group"
                      >
                        <div className="relative shrink-0">
                          {avatar ? (
                            <img
                              src={avatar}
                              alt={student.displayName}
                              className="w-12 h-12 rounded-full object-cover border border-slate-700"
                            />
                          ) : (
                            <div className="w-12 h-12 rounded-full bg-violet-600/25 border border-violet-500/40 flex items-center justify-center text-sm font-bold text-violet-200">
                              {student.displayName.slice(0, 2).toUpperCase()}
                            </div>
                          )}
                          {student.showOnlineStatus && (
                            <span
                              title={
                                liveStatus === 'in_call'
                                  ? 'In a call'
                                  : liveStatus === 'busy'
                                    ? 'Busy'
                                    : liveStatus === 'away'
                                      ? 'Away'
                                      : liveStatus === 'online'
                                        ? 'Online'
                                        : 'Offline'
                              }
                              className={`absolute -bottom-0.5 -right-0.5 w-3.5 h-3.5 rounded-full border-2 border-[#0b1026] ${
                                liveStatus === 'in_call'
                                  ? 'bg-amber-400'
                                  : liveStatus === 'busy'
                                    ? 'bg-rose-400'
                                    : liveStatus === 'away'
                                      ? 'bg-amber-300'
                                      : liveStatus === 'online'
                                        ? 'bg-emerald-400'
                                        : 'bg-slate-600'
                              }`}
                            />
                          )}
                        </div>
                        <div className="min-w-0">
                          <h3 className="text-sm font-semibold text-white truncate group-hover:text-violet-300 transition-colors">
                            {student.displayName}
                          </h3>
                          <p className="text-xs text-slate-400 truncate">
                            @{student.username} · {student.cefrLevel}
                            {student.availableForSpeaking ? ' · Ready to Speak' : ''}
                          </p>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => setSelectedProfile(student)}
                        className="text-xs text-slate-400 hover:text-white px-2 py-1"
                      >
                        Profile
                      </button>
                    </div>

                    {student.bio && (
                      <p className="mt-3 text-xs text-slate-300 line-clamp-2 leading-relaxed">
                        {student.bio}
                      </p>
                    )}

                    {student.interests && student.interests.length > 0 && (
                      <p className="mt-2.5 text-[11px] text-slate-400 truncate">
                        {student.interests.slice(0, 3).join(' · ')}
                      </p>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-800/70">
                    {relation === 'none' && (
                      <button
                        type="button"
                        onClick={() => void handleAddFriend(student)}
                        className="min-h-[40px] px-3 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
                      >
                        <UserPlus className="w-3.5 h-3.5" />
                        Add Friend
                      </button>
                    )}
                    {relation === 'outgoing' && (
                      <span className="min-h-[40px] px-3 rounded-xl bg-white/5 border border-slate-700 text-slate-300 text-xs font-medium flex items-center justify-center gap-1.5">
                        <Check className="w-3.5 h-3.5 text-sky-400" />
                        Request Sent
                      </span>
                    )}
                    <button
                      type="button"
                      onClick={() => void handleStartMessage(student)}
                      className="flex-1 min-h-[40px] px-3 rounded-xl bg-white/10 hover:bg-white/15 border border-slate-700/70 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
                    >
                      <MessageSquare className="w-3.5 h-3.5 text-violet-300" />
                      Send Message
                    </button>

                    {student.availableForSpeaking && student.allowSpeakingInvites && (
                      <button
                        type="button"
                        onClick={() => setTopicModalTarget(student)}
                        className="min-h-[40px] px-3 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/40 text-emerald-200 text-xs font-semibold flex items-center gap-1.5"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        Speak Now
                      </button>
                    )}
                  </div>
                </article>
              );
            })}
          </div>

          {hasMore && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                disabled={loadingMore}
                onClick={() => void loadStudents(false)}
                className="min-h-[44px] px-5 rounded-xl bg-[#0b1026] hover:bg-white/5 border border-slate-700 text-xs font-semibold text-slate-200"
              >
                {loadingMore ? 'Loading more students...' : 'Load More Students'}
              </button>
            </div>
          )}
        </>
      )}

      {/* Speaking Partner Topic Session Modal */}
      {topicModalTarget && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-lg rounded-2xl bg-[#0b1026] border border-slate-700 p-5 space-y-4 text-white">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold">Speaking Session with {topicModalTarget.displayName}</h3>
                <p className="text-xs text-slate-400">Pick a conversation topic prompt to start together</p>
              </div>
              <button type="button" onClick={() => setTopicModalTarget(null)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
              {SPEAKING_PARTNER_TOPICS.map((topic) => (
                <button
                  key={topic.id}
                  type="button"
                  onClick={() => setChosenTopic(topic)}
                  className={`w-full text-left p-3 rounded-xl border transition ${
                    chosenTopic.id === topic.id
                      ? 'bg-violet-600/20 border-violet-500 text-white'
                      : 'bg-[#060918] border-slate-800 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between text-xs font-semibold">
                    <span>{topic.category} · {topic.title}</span>
                    <span className="text-violet-300">{topic.recommendedLevel}</span>
                  </div>
                  <p className="text-[11px] text-slate-400 mt-1">{topic.starterPrompt}</p>
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => void handleLaunchSpeakingPartnerSession(topicModalTarget, 'audio')}
                className="min-h-[44px] rounded-xl bg-white/10 hover:bg-white/15 border border-slate-700 text-xs font-semibold flex items-center justify-center gap-2"
              >
                <Phone className="w-4 h-4" />
                Audio Session
              </button>
              <button
                type="button"
                onClick={() => void handleLaunchSpeakingPartnerSession(topicModalTarget, 'video')}
                className="min-h-[44px] rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-semibold flex items-center justify-center gap-2"
              >
                <Video className="w-4 h-4" />
                Video Session
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Public Profile Drawer Modal */}
      {selectedProfile && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#0b1026] border border-slate-700 p-5 space-y-4 text-white">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-14 h-14 rounded-full bg-violet-600/25 border border-violet-500/40 flex items-center justify-center text-lg font-bold text-violet-200 overflow-hidden">
                  {safeExternalUrl(selectedProfile.avatarUrl, '') ? (
                    <img
                      src={safeExternalUrl(selectedProfile.avatarUrl, '')}
                      alt={selectedProfile.displayName}
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    selectedProfile.displayName.slice(0, 2).toUpperCase()
                  )}
                </div>
                <div>
                  <h3 className="text-base font-semibold">{selectedProfile.displayName}</h3>
                  <p className="text-xs text-slate-400">
                    @{selectedProfile.username} · Level {selectedProfile.cefrLevel}
                  </p>
                </div>
              </div>
              <button type="button" onClick={() => setSelectedProfile(null)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            <p className="text-xs text-slate-300 leading-relaxed">
              {selectedProfile.bio || 'Practicing fluency and conversation on Fluentra.'}
            </p>

            {selectedProfile.interests?.length > 0 && (
              <div className="text-xs text-slate-400">
                <span className="text-slate-300 font-medium">Interests: </span>
                {selectedProfile.interests.join(', ')}
              </div>
            )}

            <div className="flex flex-wrap gap-2 pt-2 border-t border-slate-800">
              {getPendingStatus(selectedProfile.uid) === 'none' && (
                <button
                  type="button"
                  onClick={() => void handleAddFriend(selectedProfile)}
                  className="flex-1 min-h-[42px] rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-semibold flex items-center justify-center gap-1.5"
                >
                  <UserPlus className="w-4 h-4" />
                  Add Friend
                </button>
              )}
              {friendUidSet.has(selectedProfile.uid) && (
                <>
                  <button
                    type="button"
                    onClick={() => {
                      const target = selectedProfile;
                      setSelectedProfile(null);
                      void startCall({
                        callType: 'audio',
                        mode: 'direct',
                        invitedParticipantIds: [target.uid],
                        recipientName: target.displayName,
                        topic: `Voice Call with ${target.displayName}`,
                      });
                    }}
                    className="flex-1 min-h-[42px] rounded-xl bg-sky-600/20 hover:bg-sky-600/35 border border-sky-500/40 text-xs font-semibold text-sky-200 flex items-center justify-center gap-1.5"
                  >
                    <Phone className="w-4 h-4" />
                    Voice Call
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const target = selectedProfile;
                      setSelectedProfile(null);
                      void startCall({
                        callType: 'video',
                        mode: 'direct',
                        invitedParticipantIds: [target.uid],
                        recipientName: target.displayName,
                        topic: `Video Call with ${target.displayName}`,
                      });
                    }}
                    className="flex-1 min-h-[42px] rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-semibold flex items-center justify-center gap-1.5"
                  >
                    <Video className="w-4 h-4" />
                    Video Call
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => void handleStartMessage(selectedProfile)}
                className="flex-1 min-h-[42px] rounded-xl bg-white/10 hover:bg-white/15 text-xs font-semibold flex items-center justify-center gap-1.5"
              >
                <MessageSquare className="w-4 h-4" />
                Send Message
              </button>
              <button
                type="button"
                onClick={() => {
                  setReportTarget(selectedProfile);
                  setSelectedProfile(null);
                }}
                className="min-h-[42px] px-3 rounded-xl bg-white/5 hover:bg-white/10 border border-slate-700 text-xs text-slate-300 flex items-center gap-1"
              >
                <Flag className="w-3.5 h-3.5" />
                Report
              </button>
              <button
                type="button"
                onClick={() => void handleBlock(selectedProfile)}
                className="min-h-[42px] px-3 rounded-xl bg-rose-600/15 hover:bg-rose-600/25 border border-rose-500/30 text-xs text-rose-300 flex items-center gap-1"
              >
                <Ban className="w-3.5 h-3.5" />
                Block
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Report Modal */}
      {reportTarget && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md rounded-2xl bg-[#0b1026] border border-slate-700 p-5 space-y-3 text-white">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">Report @{reportTarget.username}</h3>
              <button type="button" onClick={() => setReportTarget(null)} className="text-slate-400 hover:text-white">
                <X className="w-4 h-4" />
              </button>
            </div>
            <select
              value={reportCategory}
              onChange={(e) => setReportCategory(e.target.value as typeof reportCategory)}
              className="w-full min-h-[42px] bg-[#060918] border border-slate-700 rounded-xl px-3 text-xs text-white"
            >
              <option value="harassment">Harassment or abusive behavior</option>
              <option value="spam">Spam or unsolicited promotion</option>
              <option value="inappropriate_content">Inappropriate content</option>
              <option value="impersonation">Impersonation</option>
              <option value="other">Other safety concern</option>
            </select>
            <textarea
              rows={3}
              value={reportDetails}
              onChange={(e) => setReportDetails(e.target.value)}
              placeholder="Briefly describe what happened..."
              className="w-full bg-[#060918] border border-slate-700 rounded-xl p-3 text-xs text-white"
            />
            <button
              type="button"
              onClick={() => void handleSubmitReport()}
              className="w-full min-h-[42px] rounded-xl bg-rose-600 hover:bg-rose-500 text-xs font-semibold"
            >
              Submit Report
            </button>
          </div>
        </div>
      )}

      {/* Edit My Public Connect Profile & Privacy Settings Modal */}
      {editingSelf && myPublicProfile && (
        <div className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="w-full max-w-lg rounded-2xl bg-[#0b1026] border border-slate-700 p-5 space-y-4 text-white my-auto">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">My Connect Profile & Privacy</h3>
              <button type="button" onClick={() => setEditingSelf(false)} className="text-slate-400 hover:text-white">
                <X className="w-5 h-5" />
              </button>
            </div>

            {selfError && (
              <p className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-lg px-3 py-2">
                {selfError}
              </p>
            )}

            <div className="space-y-3 text-xs">
              <label className="block">
                <span className="text-slate-400 block mb-1">Unique Username (@handle)</span>
                <input
                  value={usernameDraft}
                  onChange={(e) => setUsernameDraft(e.target.value.replace(/[^a-zA-Z0-9_]/g, ''))}
                  maxLength={24}
                  className="w-full min-h-[42px] bg-[#060918] border border-slate-700 rounded-xl px-3 text-white"
                />
              </label>

              <label className="block">
                <span className="text-slate-400 block mb-1">Short Bio</span>
                <textarea
                  rows={2}
                  value={bioDraft}
                  onChange={(e) => setBioDraft(e.target.value)}
                  maxLength={300}
                  placeholder="Share what English goals you're practicing..."
                  className="w-full bg-[#060918] border border-slate-700 rounded-xl p-3 text-white"
                />
              </label>

              <div>
                <span className="text-slate-400 block mb-1.5">Learning Interests (up to 5)</span>
                <div className="flex flex-wrap gap-1.5">
                  {LEARNING_INTERESTS.map((tag) => {
                    const selected = interestsDraft.includes(tag);
                    return (
                      <button
                        key={tag}
                        type="button"
                        onClick={() => {
                          setInterestsDraft((prev) =>
                            selected
                              ? prev.filter((x) => x !== tag)
                              : prev.length < 5
                                ? [...prev, tag]
                                : prev
                          );
                        }}
                        className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-medium transition ${
                          selected
                            ? 'bg-violet-600/30 border-violet-500 text-white'
                            : 'bg-[#060918] border-slate-800 text-slate-400 hover:text-white'
                        }`}
                      >
                        {tag}
                      </button>
                    );
                  })}
                </div>
              </div>

              <label className="block">
                <span className="text-slate-400 block mb-1">Who Can Call Me</span>
                <select
                  value={allowCallsDraft}
                  onChange={(e) => setAllowCallsDraft(e.target.value as AllowCallsFrom)}
                  className="w-full min-h-[42px] bg-[#060918] border border-slate-700 rounded-xl px-3 text-white"
                >
                  <option value="everyone">Verified Fluentra learners</option>
                  <option value="friends">Friends only</option>
                  <option value="nobody">Do not disturb (Disable incoming calls)</option>
                </select>
              </label>

              <div className="space-y-2 pt-1">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={discoverableDraft}
                    onChange={(e) => setDiscoverableDraft(e.target.checked)}
                    className="rounded border-slate-600 bg-[#060918]"
                  />
                  <span>Appear in Student Discovery search</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={showOnlineDraft}
                    onChange={(e) => setShowOnlineDraft(e.target.checked)}
                    className="rounded border-slate-600 bg-[#060918]"
                  />
                  <span>Show my live online status to others</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={speakingAvailDraft}
                    onChange={(e) => setSpeakingAvailDraft(e.target.checked)}
                    className="rounded border-slate-600 bg-[#060918]"
                  />
                  <span>Mark me as Available as a Speaking Partner</span>
                </label>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingSelf(false)}
                className="min-h-[42px] px-4 rounded-xl bg-white/5 hover:bg-white/10 text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={savingSelf}
                onClick={() => void handleSaveSelfProfile()}
                className="min-h-[42px] px-5 rounded-xl bg-violet-600 hover:bg-violet-500 disabled:opacity-50 text-xs font-semibold"
              >
                {savingSelf ? 'Saving...' : 'Save Connect Settings'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
