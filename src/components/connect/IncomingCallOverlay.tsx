import { lazy, Suspense, useEffect, useState } from 'react';
import { Phone, PhoneOff, Video, X } from 'lucide-react';
import { useConnect } from './ConnectContext';
import { safeExternalUrl } from '../../lib/sanitize';

const VideoCallModal = lazy(() =>
  import('./VideoCallModal').then((m) => ({ default: m.VideoCallModal }))
);

export function IncomingCallOverlay() {
  const {
    incomingCall,
    outgoingCall,
    activeCall,
    callError,
    clearCallError,
    acceptIncomingCall,
    declineIncomingCall,
    cancelOutgoingCall,
  } = useConnect();

  const [ringProgressPct, setRingProgressPct] = useState(100);
  const [ringSecondsLeft, setRingSecondsLeft] = useState(45);

  // Gentle Web Audio chime loop while an incoming call is actively ringing
  useEffect(() => {
    if (!incomingCall || activeCall) return;
    let ctx: AudioContext | null = null;
    let stopped = false;

    const playChime = () => {
      if (stopped) return;
      try {
        const AudioCtx =
          window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        if (!ctx) ctx = new AudioCtx();
        if (ctx.state === 'suspended') {
          void ctx.resume().catch(() => null);
        }
        const now = ctx.currentTime;
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(523.25, now);
        osc.frequency.setValueAtTime(659.25, now + 0.16);
        gain.gain.setValueAtTime(0.0001, now);
        gain.gain.exponentialRampToValueAtTime(0.06, now + 0.04);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.48);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now);
        osc.stop(now + 0.52);
      } catch {
        // browsers may block autoplay until user interacts
      }
    };

    playChime();
    const interval = window.setInterval(playChime, 2600);

    return () => {
      stopped = true;
      window.clearInterval(interval);
      if (ctx) {
        void ctx.close().catch(() => null);
      }
    };
  }, [incomingCall?.sessionId, activeCall]);

  // Countdown bar for incoming call timeout
  useEffect(() => {
    if (!incomingCall || activeCall) return;
    const totalMs = Math.max(
      1000,
      (incomingCall.expiresAtMs || incomingCall.createdAtMs + 45_000) - incomingCall.createdAtMs
    );
    const update = () => {
      const remaining = Math.max(
        0,
        (incomingCall.expiresAtMs || incomingCall.createdAtMs + 45_000) - Date.now()
      );
      setRingProgressPct(Math.round((remaining / totalMs) * 100));
      setRingSecondsLeft(Math.ceil(remaining / 1000));
    };
    update();
    const t = window.setInterval(update, 250);
    return () => window.clearInterval(t);
  }, [incomingCall, activeCall]);

  return (
    <>
      {incomingCall && !activeCall && (
        <div
          className="fixed bottom-4 right-4 left-4 sm:left-auto sm:w-96 z-50 rounded-2xl bg-[#0b1026] border border-violet-500/50 shadow-2xl p-4 text-white overflow-hidden"
          role="alertdialog"
          aria-label="Incoming call"
        >
          <div className="flex items-center gap-3.5">
            {safeExternalUrl(incomingCall.hostAvatarUrl, '') ? (
              <img
                src={safeExternalUrl(incomingCall.hostAvatarUrl, '')}
                alt={incomingCall.hostName}
                className="w-12 h-12 rounded-full object-cover border border-violet-400/50 shrink-0"
              />
            ) : (
              <div className="w-12 h-12 rounded-full bg-violet-600/30 border border-violet-400/50 flex items-center justify-center font-bold text-sm text-violet-200 shrink-0">
                {incomingCall.hostName.slice(0, 2).toUpperCase()}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <p className="text-xs font-medium text-violet-300 flex items-center gap-1.5">
                {incomingCall.callType === 'video' ? (
                  <Video className="w-3.5 h-3.5" />
                ) : (
                  <Phone className="w-3.5 h-3.5" />
                )}
                Incoming{' '}
                {incomingCall.mode === 'speaking_partner'
                  ? 'Speaking Partner'
                  : incomingCall.callType === 'video'
                    ? 'Video'
                    : 'Voice'}{' '}
                Call · {ringSecondsLeft}s
              </p>
              <h4 className="text-sm font-semibold text-white truncate">{incomingCall.hostName}</h4>
              {incomingCall.topic && (
                <p className="text-xs text-slate-400 truncate">Topic: {incomingCall.topic}</p>
              )}
            </div>
          </div>

          <div className="mt-3 h-1 w-full rounded-full bg-slate-800 overflow-hidden">
            <div
              className="h-full bg-violet-500 transition-all duration-200"
              style={{ width: `${ringProgressPct}%` }}
            />
          </div>

          <div className="mt-3 grid grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => void declineIncomingCall()}
              className="min-h-[44px] rounded-xl bg-rose-600/20 hover:bg-rose-600/30 border border-rose-500/40 text-rose-200 text-xs font-semibold flex items-center justify-center gap-1.5"
            >
              <PhoneOff className="w-4 h-4" />
              Decline
            </button>
            <button
              type="button"
              onClick={() => void acceptIncomingCall()}
              className="min-h-[44px] rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
            >
              <Phone className="w-4 h-4" />
              Accept
            </button>
          </div>
        </div>
      )}

      {outgoingCall && (
        <div
          className="fixed top-16 right-4 left-4 sm:left-auto sm:w-80 z-[60] rounded-2xl bg-[#0b1026]/95 backdrop-blur-md border border-sky-500/40 shadow-2xl px-4 py-3 text-white flex items-center justify-between gap-3"
          role="status"
          aria-live="polite"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span className="w-2.5 h-2.5 rounded-full bg-sky-400 animate-pulse shrink-0" />
            <div className="min-w-0">
              <p className="text-xs font-semibold text-white truncate">
                Ringing {outgoingCall.recipientName}...
              </p>
              <p className="text-[11px] text-slate-400">
                {outgoingCall.callType === 'video' ? 'Video' : 'Voice'} call
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void cancelOutgoingCall()}
            className="min-h-[36px] px-3 rounded-xl bg-rose-600/25 hover:bg-rose-600/40 border border-rose-500/40 text-rose-200 text-xs font-semibold flex items-center gap-1 shrink-0"
          >
            <PhoneOff className="w-3.5 h-3.5" />
            Cancel
          </button>
        </div>
      )}

      {callError && !activeCall && (
        <div className="fixed bottom-4 right-4 z-40 max-w-sm rounded-xl bg-[#0b1026] border border-amber-500/40 px-4 py-3 text-xs text-amber-200 shadow-xl flex items-center justify-between gap-3">
          <span>{callError}</span>
          <button type="button" onClick={clearCallError} className="text-amber-300 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {activeCall && (
        <Suspense
          fallback={
            <div className="fixed inset-0 z-50 bg-[#060918]/90 flex items-center justify-center p-6">
              <div className="flex flex-col items-center gap-3 text-slate-300">
                <div className="w-7 h-7 rounded-full border-2 border-slate-700 border-t-violet-400 animate-spin" />
                <span className="text-xs">Connecting call…</span>
              </div>
            </div>
          }
        >
          <VideoCallModal />
        </Suspense>
      )}
    </>
  );
}
