import { useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Lock,
  Mic,
  MicOff,
  PhoneOff,
  Shield,
  Sparkles,
  Users,
  Video,
  VideoOff,
  Volume2,
} from 'lucide-react';
import type { MediaDeviceOption } from '../../../lib/livekitCallClient';
import type { ActiveCallConnection } from '../../../types/connect';

interface PreJoinLobbyProps {
  activeCall: ActiveCallConnection;
  userName: string;
  userRoleLabel: string;
  entryStatus: 'idle' | 'waiting' | 'admitted' | 'rejected';
  rejectionReason: string;
  initialMicOn: boolean;
  initialCamOn: boolean;
  noiseSuppression: boolean;
  waitingRoomForHost: boolean;
  onChangeMicOn: (v: boolean) => void;
  onChangeCamOn: (v: boolean) => void;
  onChangeNoiseSuppression: (v: boolean) => void;
  onChangeWaitingRoomForHost: (v: boolean) => void;
  selectedAudioIn: string;
  selectedVideoIn: string;
  onChangeAudioIn: (id: string) => void;
  onChangeVideoIn: (id: string) => void;
  onJoinNow: () => void;
  onCancel: () => void;
}

export function PreJoinLobby({
  activeCall,
  userName,
  userRoleLabel,
  entryStatus,
  rejectionReason,
  initialMicOn,
  initialCamOn,
  noiseSuppression,
  waitingRoomForHost,
  onChangeMicOn,
  onChangeCamOn,
  onChangeNoiseSuppression,
  onChangeWaitingRoomForHost,
  selectedAudioIn,
  selectedVideoIn,
  onChangeAudioIn,
  onChangeVideoIn,
  onJoinNow,
  onCancel,
}: PreJoinLobbyProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [devices, setDevices] = useState<MediaDeviceOption[]>([]);
  const [micLevel, setMicLevel] = useState(0);
  const [mediaNotice, setMediaNotice] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (entryStatus === 'waiting' || entryStatus === 'rejected') return;
    let active = true;
    let audioCtx: AudioContext | null = null;
    let meterTimer: number | null = null;

    const startPreview = async () => {
      try {
        if (streamRef.current) {
          streamRef.current.getTracks().forEach((t) => t.stop());
          streamRef.current = null;
        }
        const wantVideo = activeCall.callType === 'video' && initialCamOn;
        const stream = await navigator.mediaDevices.getUserMedia({
          audio: initialMicOn
            ? {
                ...(selectedAudioIn ? { deviceId: { exact: selectedAudioIn } } : {}),
                noiseSuppression,
                echoCancellation: true,
                autoGainControl: true,
              }
            : false,
          video: wantVideo
            ? {
                ...(selectedVideoIn ? { deviceId: { exact: selectedVideoIn } } : {}),
                width: { ideal: 1280 },
                height: { ideal: 720 },
              }
            : false,
        });
        if (!active) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = wantVideo ? stream : null;
        }
        setMediaNotice('');

        if (initialMicOn && stream.getAudioTracks().length > 0) {
          try {
            const Ctx =
              window.AudioContext ||
              (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
            if (Ctx) {
              audioCtx = new Ctx();
              const src = audioCtx.createMediaStreamSource(stream);
              const analyser = audioCtx.createAnalyser();
              analyser.fftSize = 256;
              src.connect(analyser);
              const buf = new Uint8Array(analyser.fftSize);
              meterTimer = window.setInterval(() => {
                analyser.getByteTimeDomainData(buf);
                let sum = 0;
                for (let i = 0; i < buf.length; i += 1) {
                  const v = (buf[i] - 128) / 128;
                  sum += v * v;
                }
                const rms = Math.sqrt(sum / buf.length);
                setMicLevel(Math.min(100, Math.round(rms * 420)));
              }, 110);
            }
          } catch {
            // ignore Web Audio errors
          }
        } else {
          setMicLevel(0);
        }

        const devs = await navigator.mediaDevices.enumerateDevices().catch(() => []);
        if (active) {
          setDevices(
            devs
              .filter(
                (d): d is MediaDeviceInfo & { kind: 'audioinput' | 'videoinput' | 'audiooutput' } =>
                  d.kind === 'audioinput' || d.kind === 'videoinput' || d.kind === 'audiooutput'
              )
              .map((d, idx) => ({
                deviceId: d.deviceId,
                label: d.label || `${d.kind} ${idx + 1}`,
                kind: d.kind,
              }))
          );
        }
      } catch {
        if (active) {
          setMicLevel(0);
          setMediaNotice('Preview unavailable — check browser camera/mic permissions or join in listen-only mode.');
        }
      }
    };

    void startPreview();

    return () => {
      active = false;
      if (meterTimer !== null) window.clearInterval(meterTimer);
      if (audioCtx) void audioCtx.close().catch(() => null);
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
      }
    };
  }, [
    entryStatus,
    activeCall.callType,
    initialCamOn,
    initialMicOn,
    noiseSuppression,
    selectedAudioIn,
    selectedVideoIn,
  ]);

  const handleCopyInvite = () => {
    const code = activeCall.inviteCode || activeCall.sessionId;
    const url = `${window.location.origin}/?connectInvite=${encodeURIComponent(code)}`;
    void navigator.clipboard.writeText(`${url} (Meeting ID: ${code})`);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };

  if (entryStatus === 'waiting') {
    return (
      <div className="fixed inset-0 z-50 bg-[#050814] text-white flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-2xl bg-[#0b1026] border border-slate-700/80 p-7 text-center space-y-5 shadow-2xl">
          <div className="w-16 h-16 rounded-2xl bg-violet-600/20 border border-violet-500/40 flex items-center justify-center mx-auto">
            <Shield className="w-8 h-8 text-violet-300 animate-pulse" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-lg font-display font-bold">You are in the Waiting Room</h2>
            <p className="text-xs text-slate-400 leading-relaxed">
              Please wait, the meeting host will admit you into{' '}
              <span className="text-slate-200 font-semibold">{activeCall.topic || 'this room'}</span> shortly.
            </p>
          </div>
          <div className="rounded-xl bg-[#060918] border border-slate-800 px-4 py-3 text-xs text-slate-300 flex items-center justify-between">
            <span>Joining as</span>
            <span className="font-semibold text-white">{userName}</span>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="w-full min-h-[44px] rounded-xl bg-rose-600/90 hover:bg-rose-600 text-xs font-semibold flex items-center justify-center gap-2"
          >
            <PhoneOff className="w-4 h-4" />
            Leave Waiting Room
          </button>
        </div>
      </div>
    );
  }

  if (entryStatus === 'rejected') {
    return (
      <div className="fixed inset-0 z-50 bg-[#050814] text-white flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-2xl bg-[#0b1026] border border-rose-500/40 p-7 text-center space-y-5 shadow-2xl">
          <div className="w-14 h-14 rounded-2xl bg-rose-600/20 border border-rose-500/40 flex items-center justify-center mx-auto">
            <Lock className="w-7 h-7 text-rose-300" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-lg font-display font-bold">Unable to Enter Room</h2>
            <p className="text-xs text-slate-300">{rejectionReason || 'Access was declined by the host.'}</p>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="w-full min-h-[44px] rounded-xl bg-white/10 hover:bg-white/15 border border-slate-700 text-xs font-semibold"
          >
            Back to Connect
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-[#050814] text-white flex items-center justify-center p-3 sm:p-6 overflow-y-auto"
      role="dialog"
      aria-label="Pre-join Meeting Studio"
    >
      <div className="w-full max-w-4xl rounded-2xl bg-[#0b1026] border border-slate-800 shadow-2xl overflow-hidden grid grid-cols-1 lg:grid-cols-12 my-auto">
        {/* Left: Live Video & Audio Preview */}
        <div className="lg:col-span-7 bg-[#060918] p-4 sm:p-5 flex flex-col gap-3.5 border-b lg:border-b-0 lg:border-r border-slate-800/80">
          <div className="relative aspect-video rounded-xl overflow-hidden bg-slate-950 border border-slate-800 flex items-center justify-center">
            {activeCall.callType === 'video' && initialCamOn ? (
              <video
                ref={videoRef}
                autoPlay
                muted
                playsInline
                className="w-full h-full object-cover scale-x-[-1]"
              />
            ) : (
              <div className="flex flex-col items-center gap-2.5 text-slate-400">
                <div className="w-20 h-20 rounded-full bg-violet-600/25 border border-violet-500/40 flex items-center justify-center text-2xl font-bold text-violet-200">
                  {userName.slice(0, 2).toUpperCase()}
                </div>
                <span className="text-xs">
                  {activeCall.callType === 'audio' ? 'Voice-Only Room' : 'Camera turned off'}
                </span>
              </div>
            )}

            <div className="absolute top-3 left-3 px-2.5 py-1 rounded-lg bg-black/70 backdrop-blur-sm text-[11px] font-medium text-slate-200 flex items-center gap-1.5">
              <span>{userName}</span>
              <span className="text-violet-300">· {userRoleLabel}</span>
            </div>

            <div className="absolute bottom-3 left-1/2 -translate-x-1/2 flex items-center gap-2">
              <button
                type="button"
                onClick={() => onChangeMicOn(!initialMicOn)}
                className={`min-h-[40px] px-3.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 backdrop-blur-md whitespace-nowrap ${
                  initialMicOn
                    ? 'bg-black/70 hover:bg-black/85 border-slate-600 text-white'
                    : 'bg-rose-600 border-rose-500 text-white'
                }`}
              >
                {initialMicOn ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
                <span>{initialMicOn ? 'Mic On' : 'Muted'}</span>
              </button>

              {activeCall.callType === 'video' && (
                <button
                  type="button"
                  onClick={() => onChangeCamOn(!initialCamOn)}
                  className={`min-h-[40px] px-3.5 rounded-xl border text-xs font-semibold flex items-center gap-1.5 backdrop-blur-md whitespace-nowrap ${
                    initialCamOn
                      ? 'bg-black/70 hover:bg-black/85 border-slate-600 text-white'
                      : 'bg-rose-600 border-rose-500 text-white'
                  }`}
                >
                  {initialCamOn ? <Video className="w-4 h-4" /> : <VideoOff className="w-4 h-4" />}
                  <span>{initialCamOn ? 'Cam On' : 'Cam Off'}</span>
                </button>
              )}
            </div>
          </div>

          {/* Live Microphone Input Meter */}
          <div className="rounded-xl bg-[#0b1026] border border-slate-800/80 px-3.5 py-2.5 flex items-center gap-3">
            <Volume2 className="w-4 h-4 text-emerald-400 shrink-0" />
            <div className="flex-1">
              <div className="flex items-center justify-between text-[11px] text-slate-400 mb-1">
                <span>Live Microphone Test</span>
                <span className="font-mono tabular-nums">{initialMicOn ? `${micLevel}%` : 'Muted'}</span>
              </div>
              <div className="h-1.5 rounded-full bg-slate-800 overflow-hidden">
                <div
                  className="h-full bg-gradient-to-r from-emerald-500 to-sky-400 transition-all duration-100"
                  style={{ width: `${initialMicOn ? micLevel : 0}%` }}
                />
              </div>
            </div>
          </div>

          {mediaNotice && <p className="text-[11px] text-amber-300">{mediaNotice}</p>}
        </div>

        {/* Right: Room Info, Device Setup & Launch */}
        <div className="lg:col-span-5 p-5 flex flex-col justify-between gap-4">
          <div className="space-y-4">
            <div>
              <div className="flex items-center gap-2 text-[11px] font-semibold uppercase tracking-wider text-violet-300">
                {activeCall.isAiLearningRoom ? (
                  <>
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Fluentra AI Learning Room</span>
                  </>
                ) : (
                  <>
                    <Users className="w-3.5 h-3.5" />
                    <span>Fluentra Zoom Room · {activeCall.mode.replace('_', ' ')}</span>
                  </>
                )}
              </div>
              <h2 className="text-lg font-display font-bold text-white mt-1 leading-snug">
                {activeCall.topic || 'Fluentra HD Video Room'}
              </h2>
              <p className="text-xs text-slate-400 mt-1">
                {activeCall.livekitConfigured ? 'LiveKit Multi-Party SFU' : 'Encrypted WebRTC Engine'} · Up to{' '}
                <span className="font-mono tabular-nums text-slate-200">{activeCall.maxParticipants}</span> speakers
              </p>
            </div>

            {activeCall.inviteCode && (
              <button
                type="button"
                onClick={handleCopyInvite}
                className="w-full min-h-[38px] px-3 rounded-xl bg-[#060918] hover:bg-white/5 border border-slate-800 text-xs text-slate-300 flex items-center justify-between gap-2"
              >
                <span className="truncate font-mono">ID: {activeCall.inviteCode}</span>
                <span className="flex items-center gap-1 text-violet-300 shrink-0 font-medium">
                  {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  {copied ? 'Copied' : 'Copy Invite'}
                </span>
              </button>
            )}

            <div className="space-y-2.5 text-xs">
              <label className="block">
                <span className="text-slate-400 block mb-1">Microphone</span>
                <select
                  value={selectedAudioIn}
                  onChange={(e) => onChangeAudioIn(e.target.value)}
                  className="w-full min-h-[38px] bg-[#060918] border border-slate-800 rounded-xl px-2.5 text-white"
                >
                  <option value="">System Default Microphone</option>
                  {devices
                    .filter((d) => d.kind === 'audioinput')
                    .map((d) => (
                      <option key={d.deviceId} value={d.deviceId}>
                        {d.label}
                      </option>
                    ))}
                </select>
              </label>

              {activeCall.callType === 'video' && (
                <label className="block">
                  <span className="text-slate-400 block mb-1">Camera</span>
                  <select
                    value={selectedVideoIn}
                    onChange={(e) => onChangeVideoIn(e.target.value)}
                    className="w-full min-h-[38px] bg-[#060918] border border-slate-800 rounded-xl px-2.5 text-white"
                  >
                    <option value="">System Default Camera</option>
                    {devices
                      .filter((d) => d.kind === 'videoinput')
                      .map((d) => (
                        <option key={d.deviceId} value={d.deviceId}>
                          {d.label}
                        </option>
                      ))}
                  </select>
                </label>
              )}

              <label className="flex items-center justify-between p-2.5 rounded-xl bg-[#060918] border border-slate-800 cursor-pointer">
                <span className="text-slate-200">Studio Noise Suppression</span>
                <input
                  type="checkbox"
                  checked={noiseSuppression}
                  onChange={(e) => onChangeNoiseSuppression(e.target.checked)}
                  className="rounded border-slate-600 bg-slate-900 text-violet-500"
                />
              </label>

              {activeCall.isHost && (
                <label className="flex items-center justify-between p-2.5 rounded-xl bg-[#060918] border border-slate-800 cursor-pointer">
                  <span className="text-slate-200">Enable Host Waiting Room</span>
                  <input
                    type="checkbox"
                    checked={waitingRoomForHost}
                    onChange={(e) => onChangeWaitingRoomForHost(e.target.checked)}
                    className="rounded border-slate-600 bg-slate-900 text-violet-500"
                  />
                </label>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2.5 pt-2">
            <button
              type="button"
              onClick={onCancel}
              className="min-h-[44px] px-4 rounded-xl bg-white/5 hover:bg-white/10 border border-slate-700 text-xs font-semibold text-slate-300 whitespace-nowrap"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={onJoinNow}
              className="flex-1 min-h-[44px] px-5 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-semibold text-white whitespace-nowrap shadow-lg shadow-violet-600/20"
            >
              {activeCall.isHost ? 'Start & Enter Room' : 'Join Meeting'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
