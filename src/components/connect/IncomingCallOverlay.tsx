import { Phone, PhoneOff, Video, X } from 'lucide-react';
import { useConnect } from './ConnectContext';
import { VideoCallModal } from './VideoCallModal';
import { safeExternalUrl } from '../../lib/sanitize';

export function IncomingCallOverlay() {
  const {
    incomingCall,
    activeCall,
    callError,
    clearCallError,
    acceptIncomingCall,
    declineIncomingCall,
  } = useConnect();

  return (
    <>
      {incomingCall && !activeCall && (
        <div
          className="fixed bottom-4 right-4 left-4 sm:left-auto sm:w-96 z-50 rounded-2xl bg-[#0b1026] border border-violet-500/50 shadow-2xl p-4 text-white"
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
                Incoming {incomingCall.mode === 'speaking_partner' ? 'Speaking Partner' : incomingCall.callType === 'video' ? 'Video' : 'Voice'} Call
              </p>
              <h4 className="text-sm font-semibold text-white truncate">{incomingCall.hostName}</h4>
              {incomingCall.topic && (
                <p className="text-xs text-slate-400 truncate">Topic: {incomingCall.topic}</p>
              )}
            </div>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-2.5">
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

      {callError && !activeCall && (
        <div className="fixed bottom-4 right-4 z-40 max-w-sm rounded-xl bg-[#0b1026] border border-amber-500/40 px-4 py-3 text-xs text-amber-200 shadow-xl flex items-center justify-between gap-3">
          <span>{callError}</span>
          <button type="button" onClick={clearCallError} className="text-amber-300 hover:text-white">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {activeCall && <VideoCallModal />}
    </>
  );
}
