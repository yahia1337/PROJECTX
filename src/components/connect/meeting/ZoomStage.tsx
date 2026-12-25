import { useEffect, useRef } from 'react';
import {
  Captions,
  Hand,
  Maximize2,
  MicOff,
  Monitor,
  Pin,
  PinOff,
  Radio,
  Star,
} from 'lucide-react';
import type { CallParticipantTile } from '../../../lib/livekitCallClient';
import type {
  CallType,
  FloatingReactionItem,
  LiveCaptionEntry,
  MeetingParticipantRole,
  ZoomViewMode,
} from '../../../types/connect';

export function VideoElementMount({
  element,
  className,
}: {
  element: HTMLVideoElement | null;
  className?: string;
}) {
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !element) return;
    container.innerHTML = '';
    element.className = className || 'w-full h-full object-cover';
    element.autoplay = true;
    element.playsInline = true;
    container.appendChild(element);
    void element.play().catch(() => null);
    return () => {
      if (element.parentElement === container) {
        container.removeChild(element);
      }
    };
  }, [element, className]);

  return <div ref={containerRef} className="w-full h-full" />;
}

interface ZoomStageProps {
  tiles: CallParticipantTile[];
  callType: CallType;
  viewMode: ZoomViewMode;
  pinnedUid: string | null;
  spotlightUid: string | null;
  hostUid: string;
  handRaisedLocal: boolean;
  raisedHandsRemote: Record<string, string>;
  roleByUid: Record<string, MeetingParticipantRole>;
  captionsOn: boolean;
  liveCaptions: LiveCaptionEntry[];
  interimCaption: string;
  floatingReactions: FloatingReactionItem[];
  activeBreakoutName: string | null;
  breakoutBroadcast: { message: string; senderName: string; ts: number } | null;
  screenStageRef: React.RefObject<HTMLDivElement | null>;
  onTogglePin: (uid: string) => void;
  onStopScreenShare: () => void;
  onScreenFullscreen: () => void;
  onLeaveBreakout: () => void;
  onDismissBroadcast: () => void;
}

export function ZoomStage({
  tiles,
  callType,
  viewMode,
  pinnedUid,
  spotlightUid,
  hostUid,
  handRaisedLocal,
  raisedHandsRemote,
  roleByUid,
  captionsOn,
  liveCaptions,
  interimCaption,
  floatingReactions,
  activeBreakoutName,
  breakoutBroadcast,
  screenStageRef,
  onTogglePin,
  onStopScreenShare,
  onScreenFullscreen,
  onLeaveBreakout,
  onDismissBroadcast,
}: ZoomStageProps) {
  const screenTile =
    tiles.find((t) => !t.isLocal && t.screenSharing && t.screenEl) ||
    tiles.find((t) => t.screenSharing && t.screenEl);

  // Determine focal participant for Speaker View
  const focalTile =
    (pinnedUid && tiles.find((t) => t.identity === pinnedUid)) ||
    (spotlightUid && tiles.find((t) => t.identity === spotlightUid)) ||
    tiles.find((t) => !t.isLocal && t.isSpeaking) ||
    tiles.find((t) => !t.isLocal) ||
    tiles[0] ||
    null;

  const stripTiles =
    viewMode === 'speaker' && focalTile && tiles.length > 1
      ? tiles.filter((t) => t.identity !== focalTile.identity)
      : tiles;

  const gridCols =
    tiles.length <= 1
      ? 'grid-cols-1 max-w-3xl mx-auto w-full'
      : tiles.length === 2
        ? 'grid-cols-1 md:grid-cols-2'
        : tiles.length <= 4
          ? 'grid-cols-2'
          : tiles.length <= 6
            ? 'grid-cols-2 lg:grid-cols-3'
            : 'grid-cols-2 md:grid-cols-3 lg:grid-cols-4';

  const latestFinalCaptions = liveCaptions.slice(-2);

  const renderTileCard = (tile: CallParticipantTile, isHero = false) => {
    const raised = tile.isLocal ? handRaisedLocal : Boolean(raisedHandsRemote[tile.identity]);
    const isPinned = pinnedUid === tile.identity;
    const isSpotlight = spotlightUid === tile.identity;
    const isTileHost = tile.identity === hostUid;
    const role = roleByUid[tile.identity];

    return (
      <div
        key={tile.identity}
        className={`relative rounded-2xl overflow-hidden bg-[#0b1026] border transition-all group flex items-center justify-center ${
          isHero ? 'w-full h-full min-h-[260px]' : 'aspect-video'
        } ${
          tile.isSpeaking
            ? 'border-emerald-400 ring-2 ring-emerald-400/45 shadow-lg shadow-emerald-500/10'
            : isSpotlight
              ? 'border-amber-400 ring-1 ring-amber-400/40'
              : 'border-slate-800/90'
        }`}
      >
        {tile.videoEnabled && tile.videoEl ? (
          <VideoElementMount
            element={tile.videoEl}
            className={`w-full h-full object-cover ${tile.isLocal ? 'scale-x-[-1]' : ''}`}
          />
        ) : (
          <div className="flex flex-col items-center gap-2 text-slate-400">
            <div
              className={`rounded-full bg-violet-600/25 border border-violet-500/40 flex items-center justify-center font-bold text-violet-200 ${
                isHero ? 'w-24 h-24 text-2xl' : 'w-14 h-14 text-lg'
              }`}
            >
              {tile.name.slice(0, 2).toUpperCase()}
            </div>
            <span className="text-xs text-slate-400">
              {callType === 'audio' ? 'Voice Active' : 'Camera Off'}
            </span>
          </div>
        )}

        {/* Top-left Status Markers */}
        <div className="absolute top-2.5 left-2.5 flex flex-wrap items-center gap-1.5">
          {raised && (
            <span className="px-2 py-0.5 rounded-lg bg-amber-500 text-slate-950 text-[11px] font-semibold flex items-center gap-1 shadow">
              <Hand className="w-3 h-3" />
              Hand Raised
            </span>
          )}
          {isSpotlight && (
            <span className="px-2 py-0.5 rounded-lg bg-amber-500/90 text-slate-950 text-[11px] font-semibold flex items-center gap-1 shadow">
              <Star className="w-3 h-3" />
              Spotlight
            </span>
          )}
        </div>

        {/* Top-right Pin Button */}
        {tiles.length > 1 && (
          <button
            type="button"
            onClick={() => onTogglePin(tile.identity)}
            className={`absolute top-2.5 right-2.5 p-1.5 rounded-lg border text-xs transition ${
              isPinned
                ? 'bg-violet-600 border-violet-400 text-white opacity-100'
                : 'bg-black/65 border-slate-700 text-slate-200 opacity-0 group-hover:opacity-100 focus:opacity-100'
            }`}
            aria-label={isPinned ? `Unpin ${tile.name}` : `Pin ${tile.name}`}
            title={isPinned ? 'Unpin speaker' : 'Pin speaker'}
          >
            {isPinned ? <PinOff className="w-3.5 h-3.5" /> : <Pin className="w-3.5 h-3.5" />}
          </button>
        )}

        {/* Bottom Zoom Nameplate + Live Audio Meter */}
        <div className="absolute bottom-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2 pointer-events-none">
          <span className="px-2.5 py-1 rounded-lg bg-black/70 backdrop-blur-sm text-xs font-medium text-white flex items-center gap-1.5 truncate">
            {!tile.audioEnabled ? (
              <MicOff className="w-3.5 h-3.5 text-rose-400 shrink-0" />
            ) : (
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  tile.isSpeaking ? 'bg-emerald-400 animate-ping' : 'bg-emerald-500/70'
                }`}
              />
            )}
            <span className="truncate">
              {tile.name} {tile.isLocal ? '(You)' : ''}
            </span>
            {isTileHost && (
              <span className="text-[10px] text-violet-300 font-semibold whitespace-nowrap">Host</span>
            )}
            {role === 'teacher' && (
              <span className="text-[10px] text-sky-300 font-semibold whitespace-nowrap">Teacher</span>
            )}
          </span>
        </div>
      </div>
    );
  };

  return (
    <div className="relative flex-1 min-w-0 p-3 sm:p-4 flex flex-col gap-3 overflow-y-auto">
      {/* Breakout Room Indicator Bar */}
      {activeBreakoutName && (
        <div className="rounded-xl bg-sky-600/20 border border-sky-500/40 px-3.5 py-2 text-xs text-sky-100 flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-2 font-semibold">
            <Radio className="w-4 h-4 text-sky-400 animate-pulse" />
            You are inside Breakout Room: {activeBreakoutName}
          </span>
          <button
            type="button"
            onClick={onLeaveBreakout}
            className="px-3 py-1 rounded-lg bg-sky-600 hover:bg-sky-500 text-white font-semibold whitespace-nowrap"
          >
            Return to Main Room
          </button>
        </div>
      )}

      {/* Host Broadcast Banner */}
      {breakoutBroadcast && (
        <div className="rounded-xl bg-amber-500/20 border border-amber-400/40 px-3.5 py-2 text-xs text-amber-100 flex items-center justify-between gap-2">
          <span>
            <strong className="text-amber-300">Host Broadcast ({breakoutBroadcast.senderName}): </strong>
            {breakoutBroadcast.message}
          </span>
          <button type="button" onClick={onDismissBroadcast} className="text-amber-200 hover:text-white text-[11px] font-semibold">
            Dismiss
          </button>
        </div>
      )}

      {/* Screen Share Stage */}
      {screenTile && screenTile.screenEl && (
        <div className="flex-1 min-h-[280px] flex flex-col lg:flex-row gap-3">
          <div
            ref={screenStageRef}
            className="flex-1 min-h-[260px] rounded-2xl overflow-hidden bg-black border border-emerald-500/45 relative"
          >
            <VideoElementMount element={screenTile.screenEl} className="w-full h-full object-contain" />
            <div className="absolute top-3 left-3 px-2.5 py-1 rounded-lg bg-black/75 backdrop-blur-sm text-xs font-medium text-emerald-300 flex items-center gap-1.5">
              <Monitor className="w-3.5 h-3.5" />
              {screenTile.isLocal ? 'Your shared screen' : `${screenTile.name}'s shared screen`}
            </div>
            <div className="absolute top-3 right-3 flex items-center gap-2">
              {screenTile.isLocal && (
                <button
                  type="button"
                  onClick={onStopScreenShare}
                  className="px-3 py-1.5 rounded-lg bg-rose-600 hover:bg-rose-500 text-xs font-semibold text-white whitespace-nowrap"
                >
                  Stop Sharing
                </button>
              )}
              <button
                type="button"
                onClick={onScreenFullscreen}
                className="p-2 rounded-lg bg-black/70 hover:bg-black/90 border border-slate-700 text-white"
                aria-label="Fullscreen shared screen"
              >
                <Maximize2 className="w-4 h-4" />
              </button>
            </div>
          </div>

          <div className="lg:w-56 grid grid-cols-2 lg:grid-cols-1 gap-2 overflow-y-auto">
            {tiles.map((t) => renderTileCard(t, false))}
          </div>
        </div>
      )}

      {/* Speaker View (when not screen sharing) */}
      {!screenTile && viewMode === 'speaker' && focalTile && (
        <div className="flex-1 min-h-0 flex flex-col gap-3">
          {tiles.length > 1 && (
            <div className="flex items-center gap-2.5 overflow-x-auto pb-1 shrink-0">
              {stripTiles.map((t) => (
                <div key={t.identity} className="w-44 shrink-0">
                  {renderTileCard(t, false)}
                </div>
              ))}
            </div>
          )}
          <div className="flex-1 min-h-0">{renderTileCard(focalTile, true)}</div>
        </div>
      )}

      {/* Gallery View (when not screen sharing) */}
      {!screenTile && viewMode === 'gallery' && (
        <div className={`grid ${gridCols} gap-3 flex-1 items-center`}>{tiles.map((t) => renderTileCard(t, false))}</div>
      )}

      {/* Live Floating Emoji Reactions */}
      {floatingReactions.length > 0 && (
        <div className="pointer-events-none absolute bottom-20 right-5 flex flex-col items-end gap-1.5 z-10">
          {floatingReactions.slice(-5).map((r) => (
            <div
              key={r.id}
              className="px-3 py-1 rounded-full bg-black/75 border border-slate-700/80 backdrop-blur-md text-xs flex items-center gap-1.5 shadow-lg animate-bounce"
            >
              <span className="text-base leading-none">{r.emoji}</span>
              <span className="text-slate-200 font-medium">{r.displayName}</span>
            </div>
          ))}
        </div>
      )}

      {/* Zoom-Style Live Closed Captions (CC) Overlay */}
      {captionsOn && (latestFinalCaptions.length > 0 || interimCaption) && (
        <div className="pointer-events-none absolute bottom-4 left-1/2 -translate-x-1/2 w-[92%] max-w-2xl rounded-xl bg-black/85 border border-slate-700/80 backdrop-blur-md px-4 py-2.5 shadow-2xl space-y-1 z-10">
          <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-emerald-300 font-semibold">
            <Captions className="w-3.5 h-3.5" />
            Live Captions
          </div>
          {latestFinalCaptions.map((c) => (
            <p key={c.id} className="text-xs sm:text-sm text-white leading-snug">
              <span className="text-violet-300 font-semibold">{c.displayName}: </span>
              {c.text}
            </p>
          ))}
          {interimCaption && (
            <p className="text-xs sm:text-sm text-slate-300 italic leading-snug">{interimCaption}</p>
          )}
        </div>
      )}
    </div>
  );
}
