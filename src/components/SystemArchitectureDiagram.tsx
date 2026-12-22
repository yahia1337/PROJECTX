import { useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  ArrowRight,
  Camera,
  Cloud,
  Cpu,
  Database,
  Flame,
  HardDrive,
  LayoutDashboard,
  Mic,
  Network,
  Sparkles,
  User,
  Webhook,
} from 'lucide-react';
import { categoryService } from '../lib/categoryService';
import { WorkspaceView } from './WorkspaceLayout';

interface ArchNodeDetail {
  id: string;
  title: string;
  layer: string;
  path: string;
  summary: string;
  ctaLabel?: string;
  ctaView?: WorkspaceView;
}

const NODE_DETAILS: Record<string, ArchNodeDetail> = {
  dashboard: {
    id: 'dashboard',
    title: 'Fluentra Dashboard UI',
    layer: 'Frontend (Client)',
    path: 'src/components/StudentDashboard.tsx · SpeakingCoach.tsx',
    summary:
      'Main React application presenting the student workspace, personalized coaching, lessons, writing lab, and live coaching controls.',
    ctaLabel: 'Open Speaking Coach',
    ctaView: 'coach',
  },
  camera: {
    id: 'camera',
    title: 'Visual Inputs — Camera Feed',
    layer: 'AI / Real-time Components',
    path: 'src/lib/gemini-live.ts (LiveCameraEngine)',
    summary:
      'Optional webcam feed captured as lightweight JPEG frames (~0.8 fps) for real-time multimodal expression, posture, and visual coaching.',
    ctaLabel: 'Try Live Camera',
    ctaView: 'coach',
  },
  mic: {
    id: 'mic',
    title: 'Voice Inputs — Microphone / Voice-to-Text',
    layer: 'AI / Real-time Components',
    path: 'src/lib/liveAudio.ts (LiveAudioEngine)',
    summary:
      'Captures 16kHz PCM16 speech audio with echo cancellation, streams live voice to Gemini, and plays back 24kHz coach responses with instant barge-in.',
    ctaLabel: 'Open Voice Studio',
    ctaView: 'coach',
  },
  core: {
    id: 'core',
    title: 'Core AI Integration (gemini-live.ts)',
    layer: 'Frontend (Client)',
    path: 'src/lib/gemini-live.ts (GeminiLiveClient)',
    summary:
      'Central bidirectional WebSocket bridge coordinating audio PCM, camera frames, live transcripts, Firebase token handshakes, and dynamic CEFR updates.',
  },
  gemini: {
    id: 'gemini',
    title: 'Gemini Live API — Multimodal AI Engine',
    layer: 'Google Cloud Platform (GCP)',
    path: 'server.ts (/api/live-coach → gemini-4-live)',
    summary:
      'Server-protected Gemini Live API processing real-time video, audio, and text simultaneously with server-side API keys, origin checks, and rate limits.',
  },
  firestore: {
    id: 'firestore',
    title: 'Firebase / Firestore API & Database',
    layer: 'Google Cloud Platform (GCP)',
    path: 'src/lib/firebase.ts · firestore.rules',
    summary:
      'Cloud database storing user profiles, speaking sessions, transcripts, CEFR lessons, writing submissions, assignments, and role-based access rules.',
    ctaLabel: 'View Progress',
    ctaView: 'progress',
  },
  local: {
    id: 'local',
    title: 'Category Service & Local Data / Cache',
    layer: 'Internal / Local Storage',
    path: 'src/lib/categoryService.ts',
    summary:
      'Versioned TTL browser cache keeping CEFR levels, scenario categories, lesson categories, and recent coach preferences instantly available offline.',
  },
};

interface SystemArchitectureDiagramProps {
  onNavigate?: (view: WorkspaceView) => void;
}

export function SystemArchitectureDiagram({ onNavigate }: SystemArchitectureDiagramProps) {
  const [selectedId, setSelectedId] = useState<string>('core');
  const [aiHealthy, setAiHealthy] = useState<boolean | null>(null);
  const [cacheStats, setCacheStats] = useState(() => categoryService.getCacheStats());

  useEffect(() => {
    categoryService.getCategories();
    setCacheStats(categoryService.getCacheStats());
    fetch('/api/health')
      .then((r) => r.json())
      .then((d: { ok?: boolean; aiConfigured?: boolean }) => {
        setAiHealthy(Boolean(d.ok && d.aiConfigured));
      })
      .catch(() => setAiHealthy(false));
  }, []);

  const selected = NODE_DETAILS[selectedId] || NODE_DETAILS.core;
  const ring = (id: string) =>
    selectedId === id
      ? 'ring-2 ring-sky-400 border-sky-400/70'
      : 'border-slate-700/80 hover:border-sky-400/50';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-semibold text-sky-300 uppercase tracking-wider mb-1">
            Live System Blueprint
          </p>
          <h2 className="font-display text-2xl sm:text-3xl font-bold text-white">
            Fluentra: System Architecture Diagram
          </h2>
          <p className="text-sm text-slate-400 mt-1">
            Click any block below to inspect how Fluentra connects real-time video, voice, Gemini Live API, Firestore, and local caching.
          </p>
        </div>
        <span className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-[#0b1026] border border-slate-700 text-xs text-slate-300">
          <span
            className={`w-2 h-2 rounded-full ${
              aiHealthy === null
                ? 'bg-slate-500'
                : aiHealthy
                  ? 'bg-emerald-400'
                  : 'bg-amber-400'
            }`}
          />
          {aiHealthy === null ? 'Checking API…' : aiHealthy ? 'Live Engine Connected' : 'Server Check Pending'}
        </span>
      </div>

      {/* Main Architecture Canvas matching the reference diagram layout */}
      <div className="rounded-2xl border border-slate-800 bg-[#080d20] p-4 sm:p-6 overflow-x-auto">
        <div className="min-w-[860px] grid grid-cols-12 gap-4 items-stretch">
          {/* LEFT ZONE: FRONTEND (Client) */}
          <div className="col-span-5 rounded-2xl border-2 border-sky-500/40 bg-[#0b122b] p-4 flex flex-col gap-3">
            <div className="text-center pb-2 border-b border-slate-800">
              <p className="text-xs font-bold tracking-wider uppercase text-sky-200">
                FRONTEND (Client)
              </p>
            </div>

            <div className="flex items-center gap-2 px-1 text-xs font-semibold text-slate-200">
              <span className="w-6 h-6 rounded bg-rose-500/20 border border-rose-500/40 flex items-center justify-center text-rose-300 font-display font-bold">
                F
              </span>
              React Application (Fluentra)
            </div>

            {/* Dashboard UI */}
            <button
              type="button"
              onClick={() => setSelectedId('dashboard')}
              className={`w-full rounded-xl border bg-[#0f1735] p-3 text-center transition-all ${ring('dashboard')}`}
            >
              <div className="flex items-center justify-center gap-2 text-sm font-semibold text-white">
                <LayoutDashboard className="w-4 h-4 text-violet-300" />
                Fluentra Dashboard UI
              </div>
            </button>

            {/* Inner Row: AI/Real-time Components <==> WebSocket <==> Core AI Integration */}
            <div className="flex-1 grid grid-cols-11 gap-2 items-center pt-1">
              {/* AI / Real-time Components */}
              <div className="col-span-5 rounded-xl border border-sky-500/30 bg-[#0a1026] p-2.5 space-y-2.5 h-full flex flex-col justify-between">
                <div className="flex items-center gap-1.5 text-[11px] font-bold text-sky-200 leading-tight">
                  <Sparkles className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                  <span>AI / Real-time Components</span>
                </div>

                {/* Visual Inputs */}
                <button
                  type="button"
                  onClick={() => setSelectedId('camera')}
                  className={`w-full rounded-lg border bg-[#0e1633] p-2 text-left transition-all ${ring('camera')}`}
                >
                  <p className="text-[10px] font-bold text-slate-300 mb-1">Visual Inputs</p>
                  <div className="flex items-center gap-1.5 text-[11px] text-sky-200">
                    <Camera className="w-3.5 h-3.5 shrink-0" />
                    <span>Camera Feed</span>
                  </div>
                </button>

                {/* Voice Inputs */}
                <button
                  type="button"
                  onClick={() => setSelectedId('mic')}
                  className={`w-full rounded-lg border bg-[#0e1633] p-2 text-left transition-all ${ring('mic')}`}
                >
                  <p className="text-[10px] font-bold text-slate-300 mb-1">Voice Inputs</p>
                  <div className="flex items-center gap-1.5 text-[11px] text-emerald-200">
                    <Mic className="w-3.5 h-3.5 shrink-0" />
                    <span>Mic / Voice-to-Text</span>
                  </div>
                </button>
              </div>

              {/* WebSocket Bidirectional Connector */}
              <div className="col-span-2 flex flex-col items-center justify-center text-center gap-1">
                <span className="text-[9px] font-semibold text-sky-300 leading-tight">
                  WebSocket Connection
                </span>
                <div className="w-full h-7 rounded bg-sky-500/20 border border-sky-400/50 flex items-center justify-center">
                  <ArrowLeftRight className="w-4 h-4 text-sky-300" />
                </div>
              </div>

              {/* Core AI Integration: gemini-live.ts */}
              <button
                type="button"
                onClick={() => setSelectedId('core')}
                className={`col-span-4 rounded-xl border bg-[#0f1735] p-3 text-center transition-all flex flex-col items-center justify-center gap-1.5 min-h-[150px] ${ring('core')}`}
              >
                <Network className="w-5 h-5 text-sky-300" />
                <p className="text-xs font-bold text-white leading-tight">Core AI Integration</p>
                <code className="text-[10px] font-mono text-sky-300">gemini-live.ts</code>
              </button>
            </div>
          </div>

          {/* CENTER ZONE: BIDIRECTIONAL CONNECTORS */}
          <div className="col-span-2 flex flex-col justify-between py-10 px-1">
            {/* Secure API Calls / Data Streaming */}
            <div className="flex flex-col items-center text-center gap-1.5">
              <span className="text-[10px] font-bold text-slate-200 leading-tight">
                Secure API Calls / Data Streaming
              </span>
              <div className="w-full h-8 rounded-md bg-gradient-to-r from-sky-500/30 via-blue-500/40 to-sky-500/30 border border-sky-400/60 flex items-center justify-center">
                <ArrowLeftRight className="w-5 h-5 text-sky-200" />
              </div>
            </div>

            {/* Real-time Dialogue */}
            <div className="flex flex-col items-center text-center gap-1">
              <span className="text-[10px] font-bold text-violet-200">Real-time Dialogue</span>
              <div className="w-full h-6 rounded-md bg-violet-500/25 border border-violet-400/50 flex items-center justify-center">
                <ArrowLeftRight className="w-4 h-4 text-violet-200" />
              </div>
            </div>

            {/* Data Storage / Retrieval */}
            <div className="flex flex-col items-center text-center gap-1.5">
              <span className="text-[10px] font-bold text-emerald-200">
                Data Storage / Retrieval
              </span>
              <div className="w-full h-7 rounded-md bg-emerald-500/20 border border-emerald-400/50 flex items-center justify-center">
                <ArrowLeftRight className="w-4 h-4 text-emerald-200" />
              </div>
            </div>
          </div>

          {/* RIGHT ZONE: GOOGLE CLOUD PLATFORM (GCP) */}
          <div className="col-span-5 rounded-2xl border-2 border-sky-500/40 bg-[#0b122b] p-4 flex flex-col gap-3">
            <div className="text-center pb-2 border-b border-slate-800 flex items-center justify-center gap-2">
              <Cloud className="w-4 h-4 text-sky-300" />
              <p className="text-xs font-bold tracking-wider uppercase text-sky-200">
                GOOGLE CLOUD PLATFORM (GCP)
              </p>
            </div>

            {/* Gemini Live API Box */}
            <button
              type="button"
              onClick={() => setSelectedId('gemini')}
              className={`w-full rounded-xl border bg-[#0f1735] p-3 text-left transition-all space-y-2.5 ${ring('gemini')}`}
            >
              <div className="flex items-center gap-2 text-xs font-bold text-white">
                <Sparkles className="w-4 h-4 text-sky-300" />
                Gemini Live API
              </div>
              <div className="rounded-lg border border-sky-500/30 bg-[#091026] p-3 space-y-1.5">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold text-sky-200">
                  <Cpu className="w-3.5 h-3.5" />
                  AI Engine (gemini-4-live)
                </div>
                <div className="rounded-md bg-sky-500/10 border border-sky-400/25 p-2 text-center">
                  <p className="text-xs font-bold text-white">Multimodal Analysis</p>
                  <p className="text-[10px] text-slate-300 mt-0.5">
                    (Real-time Video, Audio, Text Processing)
                  </p>
                </div>
              </div>
            </button>

            {/* Firebase / Firestore API Box */}
            <button
              type="button"
              onClick={() => setSelectedId('firestore')}
              className={`w-full rounded-xl border bg-[#0f1735] p-3 text-left transition-all space-y-2.5 flex-1 flex flex-col justify-between ${ring('firestore')}`}
            >
              <div className="flex items-center gap-2 text-xs font-bold text-white">
                <Flame className="w-4 h-4 text-amber-400" />
                Firebase / Firestore API
              </div>
              <div className="grid grid-cols-12 gap-2 items-stretch">
                <div className="col-span-7 rounded-lg border border-amber-500/30 bg-[#091026] p-2.5 flex items-center gap-2">
                  <Database className="w-4 h-4 text-sky-300 shrink-0" />
                  <span className="text-xs font-semibold text-white">Firestore Database</span>
                </div>
                <div className="col-span-5 rounded-lg border border-slate-700 bg-[#091026] p-2 flex items-center justify-center text-center">
                  <span className="text-[10px] text-slate-300 leading-tight">
                    Sessions, Progress, Lessons &amp; Categories
                  </span>
                </div>
              </div>
            </button>
          </div>
        </div>

        {/* BOTTOM ROW: INTERNAL/LOCAL STORAGE + LEGEND */}
        <div className="min-w-[860px] grid grid-cols-12 gap-4 mt-4 items-center">
          <div className="col-span-4 flex items-center justify-end pr-2">
            <div className="inline-flex items-center gap-2 text-[11px] font-semibold text-sky-300">
              <ArrowLeftRight className="w-4 h-4" />
              <span>Local Read / Write Cache</span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setSelectedId('local')}
            className={`col-span-4 rounded-2xl border-2 bg-[#0b122b] p-3.5 text-left transition-all ${ring('local')}`}
          >
            <p className="text-center text-[11px] font-bold tracking-wider uppercase text-sky-200 pb-2 mb-2 border-b border-slate-800">
              INTERNAL / LOCAL STORAGE
            </p>
            <div className="grid grid-cols-2 gap-2">
              <div className="rounded-lg border border-slate-700 bg-[#0f1735] p-2 text-center">
                <p className="text-[11px] font-semibold text-white">Category Service</p>
                <p className="text-[10px] text-slate-400 font-mono">categoryService.ts</p>
              </div>
              <div className="rounded-lg border border-slate-700 bg-[#0f1735] p-2 text-center">
                <p className="text-[11px] font-semibold text-white">Local Data / Cache</p>
                <p className="text-[10px] text-emerald-300 font-mono tabular-nums">
                  {cacheStats.entryCount} keys cached
                </p>
              </div>
            </div>
          </button>

          {/* Bottom-Right Legend matching the reference image */}
          <div className="col-span-4 rounded-xl border border-slate-800 bg-[#0b1026] px-4 py-3 flex items-center justify-between gap-2 text-[10px] text-slate-300">
            <div className="flex flex-col items-center gap-1">
              <User className="w-4 h-4 text-sky-300" />
              <span>User/Input</span>
            </div>
            <div className="flex flex-col items-center gap-1">
              <Webhook className="w-4 h-4 text-violet-300" />
              <span>API</span>
            </div>
            <div className="flex flex-col items-center gap-1">
              <Cpu className="w-4 h-4 text-emerald-300" />
              <span>Processing</span>
            </div>
            <div className="flex flex-col items-center gap-1">
              <HardDrive className="w-4 h-4 text-amber-300" />
              <span>Storage</span>
            </div>
            <div className="flex flex-col items-center gap-1">
              <ArrowLeftRight className="w-4 h-4 text-sky-400" />
              <span>Bidirectional</span>
            </div>
          </div>
        </div>
      </div>

      {/* Selected Component Inspector Card */}
      <section className="rounded-2xl border border-slate-800 bg-[#0b1026] p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold text-violet-300">{selected.layer}</span>
            <span className="text-slate-600">·</span>
            <code className="font-mono text-sky-300">{selected.path}</code>
          </div>
          <h3 className="font-display text-lg font-bold text-white">{selected.title}</h3>
          <p className="text-sm text-slate-400 max-w-2xl leading-relaxed">{selected.summary}</p>
        </div>

        {selected.ctaView && selected.ctaLabel && onNavigate && (
          <button
            type="button"
            onClick={() => onNavigate(selected.ctaView!)}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-sm font-semibold transition-colors shrink-0 whitespace-nowrap"
          >
            {selected.ctaLabel}
            <ArrowRight className="w-4 h-4" />
          </button>
        )}
      </section>
    </div>
  );
}
