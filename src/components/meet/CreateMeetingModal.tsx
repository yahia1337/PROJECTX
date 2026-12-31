import React, { useMemo, useState } from 'react';
import {
  Calendar,
  Check,
  Copy,
  Link2,
  Loader2,
  Share2,
  Users,
  Video,
  X,
} from 'lucide-react';
import {
  buildMeetingInvitationText,
  buildMeetingUrl,
  type HostMeetingSummary,
  type MeetingType,
} from '../../types/meeting';
import { copyTextSafe, createMeeting, shareMeetingNative } from '../../lib/meetingClient';

interface CreateMeetingModalProps {
  open: boolean;
  hostName: string;
  hostAvatarUrl?: string;
  initialType?: MeetingType;
  onClose: () => void;
  onCreated?: (meeting: HostMeetingSummary) => void;
  onStartMeeting?: (meetingId: string) => void;
}

function defaultScheduledLocalValue(): string {
  const d = new Date(Date.now() + 60 * 60 * 1000);
  d.setMinutes(Math.ceil(d.getMinutes() / 15) * 15, 0, 0);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(
    d.getHours()
  )}:${pad(d.getMinutes())}`;
}

function randomPasscode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const buf = new Uint8Array(6);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(buf);
  } else {
    for (let i = 0; i < buf.length; i += 1) {
      buf[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(buf, (b) => chars[b % chars.length]).join('');
}

export const CreateMeetingModal: React.FC<CreateMeetingModalProps> = ({
  open,
  hostName,
  hostAvatarUrl,
  initialType = 'instant',
  onClose,
  onCreated,
  onStartMeeting,
}) => {
  const [type, setType] = useState<MeetingType>(initialType);
  const [title, setTitle] = useState('');
  const [scheduledLocal, setScheduledLocal] = useState(defaultScheduledLocalValue);
  const [durationMinutes, setDurationMinutes] = useState(60);
  const [passcode, setPasscode] = useState('');
  const [expiresInHours, setExpiresInHours] = useState<string>('24');
  const [maxParticipants, setMaxParticipants] = useState(8);
  const [allowGuests, setAllowGuests] = useState(true);
  const [requireAuth, setRequireAuth] = useState(false);
  const [waitingRoomEnabled, setWaitingRoomEnabled] = useState(true);
  const [regeneratePersonalId, setRegeneratePersonalId] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [createdMeeting, setCreatedMeeting] = useState<HostMeetingSummary | null>(null);
  const [wasReused, setWasReused] = useState(false);
  const [copiedState, setCopiedState] = useState<'link' | 'invite' | 'share' | null>(null);

  React.useEffect(() => {
    if (open && !createdMeeting) {
      setType(initialType);
    }
  }, [open, initialType, createdMeeting]);

  const invitationText = useMemo(() => {
    if (!createdMeeting) return '';
    return buildMeetingInvitationText({
      title: createdMeeting.title,
      hostName: createdMeeting.hostName,
      meetingId: createdMeeting.meetingId,
      passcode: createdMeeting.passcodePreview || passcode || null,
    });
  }, [createdMeeting, passcode]);

  if (!open) return null;

  const resetAndClose = () => {
    setError(null);
    setCreatedMeeting(null);
    setWasReused(false);
    setCopiedState(null);
    onClose();
  };

  const handleToggleRequireAuth = (checked: boolean) => {
    setRequireAuth(checked);
    if (checked) setAllowGuests(false);
  };

  const handleToggleAllowGuests = (checked: boolean) => {
    setAllowGuests(checked);
    if (checked) setRequireAuth(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedCode = passcode.trim();
    if (trimmedCode && trimmedCode.length < 4) {
      setError('Passcode must be at least 4 characters, or leave empty.');
      return;
    }

    setSubmitting(true);
    try {
      const scheduledAtIso =
        type === 'scheduled' && scheduledLocal ? new Date(scheduledLocal).toISOString() : null;
      const expiryValue =
        type === 'personal'
          ? null
          : expiresInHours === 'never'
            ? null
            : Number(expiresInHours) || 24;

      const result = await createMeeting({
        type,
        title:
          title.trim() ||
          (type === 'personal'
            ? `${hostName}'s Personal Room`
            : type === 'scheduled'
              ? 'Scheduled Fluentra Meeting'
              : 'Fluentra Meeting'),
        scheduledAtIso,
        durationMinutes: type === 'scheduled' ? durationMinutes : undefined,
        passcode: trimmedCode,
        expiresInHours: expiryValue,
        maxParticipants,
        allowGuests: requireAuth ? false : allowGuests,
        requireAuth,
        waitingRoomEnabled,
        hostName,
        hostAvatarUrl,
        regeneratePersonalId: type === 'personal' ? regeneratePersonalId : undefined,
      });

      setCreatedMeeting(result.meeting);
      setWasReused(result.reused);
      setRegeneratePersonalId(false);
      onCreated?.(result.meeting);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create meeting.');
    } finally {
      setSubmitting(false);
    }
  };

  const triggerCopiedBadge = (kind: 'link' | 'invite' | 'share') => {
    setCopiedState(kind);
    window.setTimeout(() => {
      setCopiedState((prev) => (prev === kind ? null : prev));
    }, 2000);
  };

  const handleCopyLink = async () => {
    if (!createdMeeting) return;
    if (await copyTextSafe(buildMeetingUrl(createdMeeting.meetingId, 'entry'))) {
      triggerCopiedBadge('link');
    }
  };

  const handleCopyInvite = async () => {
    if (!createdMeeting) return;
    if (await copyTextSafe(invitationText)) {
      triggerCopiedBadge('invite');
    }
  };

  const handleShare = async () => {
    if (!createdMeeting) return;
    const outcome = await shareMeetingNative({
      title: createdMeeting.title,
      hostName: createdMeeting.hostName,
      meetingId: createdMeeting.meetingId,
      passcode: createdMeeting.passcodePreview || passcode || null,
    });
    if (outcome !== 'failed') triggerCopiedBadge('share');
  };

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-black/75 p-3 backdrop-blur-sm sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-meeting-title"
    >
      <div className="relative flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-white/10 bg-[#181B20] text-slate-100 shadow-2xl">
        {/* Clean Zoom-style Header */}
        <div className="flex items-center justify-between border-b border-white/[0.08] px-5 py-4">
          <div className="min-w-0">
            <h2 id="create-meeting-title" className="text-base font-semibold text-white">
              {createdMeeting ? 'Meeting Ready' : 'New Meeting'}
            </h2>
            <p className="mt-0.5 text-xs text-slate-400">
              {createdMeeting
                ? `${createdMeeting.title} · ID ${createdMeeting.meetingId}`
                : 'Set up your meeting link and security options.'}
            </p>
          </div>
          <button
            type="button"
            onClick={resetAndClose}
            className="flex h-9 w-9 items-center justify-center rounded-lg text-slate-400 transition hover:bg-white/[0.07] hover:text-white"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="overflow-y-auto px-5 py-5">
          {createdMeeting ? (
            <div className="space-y-4">
              {wasReused && (
                <p className="text-xs text-[#6BA8FF]">
                  Your Personal Meeting Room was updated and is ready to start.
                </p>
              )}

              <div>
                <p className="text-base font-semibold text-white">{createdMeeting.title}</p>
                <p className="mt-1 text-xs text-slate-400">
                  Meeting ID:{' '}
                  <span className="font-mono tabular-nums text-slate-200">
                    {createdMeeting.meetingId}
                  </span>
                  {createdMeeting.passcodePreview ? (
                    <>
                      {' '}
                      · Passcode:{' '}
                      <span className="font-mono tabular-nums text-slate-200">
                        {createdMeeting.passcodePreview}
                      </span>
                    </>
                  ) : null}
                  {' · '}
                  {createdMeeting.waitingRoomEnabled ? 'Waiting Room On' : 'Direct Entry'}
                </p>
              </div>

              <div className="flex items-center gap-2 rounded-xl border border-white/10 bg-[#111317] px-3 py-2">
                <Link2 className="h-4 w-4 shrink-0 text-[#0E72ED]" />
                <span className="min-w-0 flex-1 truncate font-mono text-xs text-slate-200">
                  {buildMeetingUrl(createdMeeting.meetingId, 'entry')}
                </span>
                <button
                  type="button"
                  onClick={handleCopyLink}
                  className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-lg bg-[#0E72ED] px-3 text-xs font-semibold text-white transition hover:bg-[#1A7FF5]"
                >
                  {copiedState === 'link' ? (
                    <>
                      <Check className="h-3.5 w-3.5" /> Copied
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" /> Copy Link
                    </>
                  )}
                </button>
              </div>

              <div className="rounded-xl border border-white/[0.08] bg-[#111317] p-3.5">
                <pre className="whitespace-pre-wrap break-words font-sans text-xs leading-relaxed text-slate-300">
                  {invitationText}
                </pre>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={handleCopyInvite}
                  className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-3 text-xs font-semibold text-white transition hover:bg-white/[0.08]"
                >
                  {copiedState === 'invite' ? (
                    <Check className="h-4 w-4 text-emerald-400" />
                  ) : (
                    <Copy className="h-4 w-4 text-slate-300" />
                  )}
                  {copiedState === 'invite' ? 'Invitation Copied' : 'Copy Invitation'}
                </button>
                <button
                  type="button"
                  onClick={handleShare}
                  className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/[0.04] px-3 text-xs font-semibold text-white transition hover:bg-white/[0.08]"
                >
                  {copiedState === 'share' ? (
                    <Check className="h-4 w-4 text-emerald-400" />
                  ) : (
                    <Share2 className="h-4 w-4 text-slate-300" />
                  )}
                  {copiedState === 'share' ? 'Shared' : 'Share'}
                </button>
              </div>

              <div className="flex flex-col gap-2.5 border-t border-white/[0.08] pt-4 sm:flex-row">
                <button
                  type="button"
                  onClick={() => {
                    const id = createdMeeting.meetingId;
                    resetAndClose();
                    onStartMeeting?.(id);
                  }}
                  className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-[#0E72ED] px-5 text-sm font-semibold text-white transition hover:bg-[#1A7FF5]"
                >
                  <Video className="h-4 w-4" />
                  Start Meeting
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCreatedMeeting(null);
                    setCopiedState(null);
                  }}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-white/10 bg-transparent px-4 text-xs font-medium text-slate-300 transition hover:bg-white/[0.06] hover:text-white"
                >
                  Create Another
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4">
              {/* Zoom Segmented Tabs */}
              <div className="grid grid-cols-3 gap-1 rounded-xl bg-[#111317] p-1">
                {(
                  [
                    { id: 'instant', label: 'Instant', icon: Video },
                    { id: 'scheduled', label: 'Schedule', icon: Calendar },
                    { id: 'personal', label: 'Personal Room', icon: Users },
                  ] as const
                ).map((item) => {
                  const Icon = item.icon;
                  const active = type === item.id;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setType(item.id)}
                      className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-semibold transition ${
                        active
                          ? 'bg-[#0E72ED] text-white'
                          : 'text-slate-400 hover:bg-white/[0.05] hover:text-slate-200'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5 shrink-0" />
                      <span className="truncate">{item.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Topic */}
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-300">Topic</label>
                <input
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  maxLength={120}
                  placeholder={
                    type === 'personal'
                      ? `${hostName}'s Personal Room`
                      : type === 'scheduled'
                        ? 'Weekly English Conversation'
                        : `${hostName}'s Meeting`
                  }
                  className="min-h-[42px] w-full rounded-xl border border-white/10 bg-[#111317] px-3.5 text-sm text-white placeholder-slate-500 outline-none focus:border-[#0E72ED]"
                />
              </div>

              {type === 'scheduled' && (
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-300">When</label>
                    <input
                      type="datetime-local"
                      value={scheduledLocal}
                      onChange={(e) => setScheduledLocal(e.target.value)}
                      className="min-h-[42px] w-full rounded-xl border border-white/10 bg-[#111317] px-3 text-sm text-white outline-none focus:border-[#0E72ED]"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-300">
                      Duration
                    </label>
                    <select
                      value={durationMinutes}
                      onChange={(e) => setDurationMinutes(Number(e.target.value))}
                      className="min-h-[42px] w-full rounded-xl border border-white/10 bg-[#111317] px-3 text-sm text-white outline-none focus:border-[#0E72ED]"
                    >
                      <option value={30}>30 minutes</option>
                      <option value={45}>45 minutes</option>
                      <option value={60}>1 hour</option>
                      <option value={90}>1 hr 30 min</option>
                      <option value={120}>2 hours</option>
                    </select>
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-300">
                    Passcode (optional)
                  </label>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={passcode}
                      onChange={(e) => setPasscode(e.target.value)}
                      maxLength={32}
                      placeholder="None"
                      className="min-h-[42px] min-w-0 flex-1 rounded-xl border border-white/10 bg-[#111317] px-3 font-mono text-sm text-white placeholder-slate-500 outline-none focus:border-[#0E72ED]"
                    />
                    <button
                      type="button"
                      onClick={() => setPasscode(randomPasscode())}
                      className="min-h-[42px] shrink-0 rounded-xl border border-white/10 bg-white/[0.04] px-3 text-xs font-medium text-slate-200 hover:bg-white/[0.08]"
                    >
                      Generate
                    </button>
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-300">
                    {type === 'personal' ? 'Max Participants' : 'Link Expiry'}
                  </label>
                  {type === 'personal' ? (
                    <select
                      value={maxParticipants}
                      onChange={(e) => setMaxParticipants(Number(e.target.value))}
                      className="min-h-[42px] w-full rounded-xl border border-white/10 bg-[#111317] px-3 text-sm text-white outline-none focus:border-[#0E72ED]"
                    >
                      {[2, 4, 6, 8, 12, 16].map((n) => (
                        <option key={n} value={n}>
                          {n} participants
                        </option>
                      ))}
                    </select>
                  ) : (
                    <select
                      value={expiresInHours}
                      onChange={(e) => setExpiresInHours(e.target.value)}
                      className="min-h-[42px] w-full rounded-xl border border-white/10 bg-[#111317] px-3 text-sm text-white outline-none focus:border-[#0E72ED]"
                    >
                      <option value="2">2 hours</option>
                      <option value="6">6 hours</option>
                      <option value="24">24 hours</option>
                      <option value="168">7 days</option>
                      <option value="never">Never expire</option>
                    </select>
                  )}
                </div>
              </div>

              {type !== 'personal' && (
                <div>
                  <label className="mb-1.5 block text-xs font-medium text-slate-300">
                    Max Participants
                  </label>
                  <select
                    value={maxParticipants}
                    onChange={(e) => setMaxParticipants(Number(e.target.value))}
                    className="min-h-[42px] w-full rounded-xl border border-white/10 bg-[#111317] px-3 text-sm text-white outline-none focus:border-[#0E72ED]"
                  >
                    {[2, 4, 6, 8, 12, 16].map((n) => (
                      <option key={n} value={n}>
                        {n} participants
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Clean Hairline-Divided Security Options */}
              <div className="divide-y divide-white/[0.07] border-t border-b border-white/[0.08] py-1">
                <label className="flex cursor-pointer items-center justify-between gap-3 py-2.5">
                  <div>
                    <p className="text-sm font-medium text-white">Waiting Room</p>
                    <p className="text-xs text-slate-400">
                      Only people admitted by the host can enter
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={waitingRoomEnabled}
                    onChange={(e) => setWaitingRoomEnabled(e.target.checked)}
                    className="h-4 w-4 accent-[#0E72ED]"
                  />
                </label>

                <label className="flex cursor-pointer items-center justify-between gap-3 py-2.5">
                  <div>
                    <p className="text-sm font-medium text-white">Allow Guests</p>
                    <p className="text-xs text-slate-400">
                      Anyone with the link can join using a display name
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={allowGuests && !requireAuth}
                    onChange={(e) => handleToggleAllowGuests(e.target.checked)}
                    className="h-4 w-4 accent-[#0E72ED]"
                  />
                </label>

                <label className="flex cursor-pointer items-center justify-between gap-3 py-2.5">
                  <div>
                    <p className="text-sm font-medium text-white">Require Sign-In</p>
                    <p className="text-xs text-slate-400">
                      Only authenticated Fluentra accounts can join
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={requireAuth}
                    onChange={(e) => handleToggleRequireAuth(e.target.checked)}
                    className="h-4 w-4 accent-[#0E72ED]"
                  />
                </label>

                {type === 'personal' && (
                  <label className="flex cursor-pointer items-center justify-between gap-3 py-2.5">
                    <div>
                      <p className="text-sm font-medium text-white">Generate New Personal ID</p>
                      <p className="text-xs text-slate-400">Replace your previous personal link</p>
                    </div>
                    <input
                      type="checkbox"
                      checked={regeneratePersonalId}
                      onChange={(e) => setRegeneratePersonalId(e.target.checked)}
                      className="h-4 w-4 accent-[#0E72ED]"
                    />
                  </label>
                )}
              </div>

              {error && (
                <p className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2 text-xs text-rose-200">
                  {error}
                </p>
              )}

              <div className="flex flex-col-reverse gap-2.5 pt-1 sm:flex-row sm:justify-end">
                <button
                  type="button"
                  onClick={resetAndClose}
                  className="inline-flex min-h-[42px] items-center justify-center rounded-xl border border-white/10 px-4 text-xs font-semibold text-slate-300 transition hover:bg-white/[0.06]"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl bg-[#0E72ED] px-5 text-sm font-semibold text-white transition hover:bg-[#1A7FF5] disabled:opacity-60"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" /> Saving...
                    </>
                  ) : type === 'personal' ? (
                    'Save Personal Room'
                  ) : type === 'scheduled' ? (
                    'Schedule Meeting'
                  ) : (
                    'Create Meeting'
                  )}
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
