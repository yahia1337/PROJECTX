import { useMemo } from 'react';
import {
  BarChart,
  Bar,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  BarChart3,
  MessageSquare,
  Sparkles,
  Users,
  Video,
} from 'lucide-react';
import { useAuth } from '../AuthContext';
import { useConnect } from './ConnectContext';

interface ConnectAnalyticsViewProps {
  onStartMeeting: () => void;
}

export function ConnectAnalyticsView({ onStartMeeting }: ConnectAnalyticsViewProps) {
  const { profile } = useAuth();
  const { callHistory, friends, conversations, savedGroups, configInfo } = useConnect();

  const stats = useMemo(() => {
    const totalCalls = callHistory.length;
    const videoCalls = callHistory.filter((c) => c.callType === 'video').length;
    const audioCalls = callHistory.filter((c) => c.callType === 'audio').length;
    const groupCalls = callHistory.filter((c) => c.mode === 'group').length;
    const partnerCalls = callHistory.filter((c) => c.mode === 'speaking_partner').length;
    const directCalls = callHistory.filter((c) => c.mode === 'direct').length;
    const aiReviewedCalls = callHistory.filter((c) => Boolean(c.aiSummaryText));
    return {
      totalCalls,
      videoCalls,
      audioCalls,
      groupCalls,
      partnerCalls,
      directCalls,
      aiReviewedCalls,
    };
  }, [callHistory]);

  const chartData = useMemo(
    () => [
      { category: 'Video', count: stats.videoCalls },
      { category: 'Audio', count: stats.audioCalls },
      { category: 'Group', count: stats.groupCalls },
      { category: 'AI / Partner', count: stats.partnerCalls },
      { category: 'Direct 1:1', count: stats.directCalls },
      { category: 'AI Reviewed', count: stats.aiReviewedCalls.length },
    ],
    [stats]
  );

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Total Meetings</span>
            <Video className="w-4 h-4 text-violet-400" />
          </div>
          <p className="mt-2 text-2xl font-bold text-white font-mono tabular-nums">{stats.totalCalls}</p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            {stats.videoCalls} video · {stats.audioCalls} audio
          </p>
        </div>

        <div className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>AI Learning Reviews</span>
            <Sparkles className="w-4 h-4 text-emerald-400" />
          </div>
          <p className="mt-2 text-2xl font-bold text-white font-mono tabular-nums">
            {stats.aiReviewedCalls.length}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Level {profile?.cefrLevel || 'B1'} · Consented summaries
          </p>
        </div>

        <div className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Network & Groups</span>
            <Users className="w-4 h-4 text-sky-400" />
          </div>
          <p className="mt-2 text-2xl font-bold text-white font-mono tabular-nums">
            {friends.length}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            Friends · {savedGroups.length} study groups
          </p>
        </div>

        <div className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-4">
          <div className="flex items-center justify-between text-xs text-slate-400">
            <span>Conversations</span>
            <MessageSquare className="w-4 h-4 text-amber-400" />
          </div>
          <p className="mt-2 text-2xl font-bold text-white font-mono tabular-nums">
            {conversations.length}
          </p>
          <p className="text-[11px] text-slate-500 mt-0.5">
            {configInfo?.livekitConfigured ? 'LiveKit SFU active' : 'WebRTC P2P ready'}
          </p>
        </div>
      </div>

      <div className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div>
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <BarChart3 className="w-4 h-4 text-violet-400" />
              <span>Real-Time Communication Breakdown</span>
            </h3>
            <p className="text-xs text-slate-400 mt-0.5">
              Distribution across meeting formats, partner sessions, and AI-assisted feedback
            </p>
          </div>
        </div>

        {stats.totalCalls === 0 ? (
          <div className="py-10 text-center space-y-3">
            <p className="text-xs text-slate-400">
              No meeting history recorded yet. Launch a Zoom meeting or AI Learning Room to build your real analytics.
            </p>
            <button
              type="button"
              onClick={onStartMeeting}
              className="min-h-[40px] px-4 rounded-xl bg-violet-600 hover:bg-violet-500 text-xs font-semibold text-white inline-flex items-center gap-2"
            >
              <Video className="w-4 h-4" />
              <span>Start Your First Meeting</span>
            </button>
          </div>
        ) : (
          <div className="h-60 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top: 10, right: 12, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                <XAxis dataKey="category" stroke="#94a3b8" fontSize={11} />
                <YAxis stroke="#94a3b8" fontSize={11} allowDecimals={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#060918',
                    borderColor: '#334155',
                    borderRadius: '12px',
                    fontSize: '12px',
                    color: '#f8fafc',
                  }}
                />
                <Bar dataKey="count" fill="#8b5cf6" radius={[8, 8, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </div>

      {stats.aiReviewedCalls.length > 0 && (
        <div className="rounded-2xl bg-[#0b1026] border border-slate-800/80 p-5 space-y-3">
          <h3 className="text-sm font-semibold text-white">Recent AI Learning Room Feedback</h3>
          <div className="space-y-2.5">
            {stats.aiReviewedCalls.slice(0, 6).map((call) => (
              <div
                key={call.id}
                className="p-3.5 rounded-xl bg-[#060918] border border-slate-800 space-y-1"
              >
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-white truncate">
                    {call.topic || `Session with ${call.hostName}`}
                  </span>
                  <span className="text-[11px] text-emerald-300 font-mono">
                    {call.cefrLevel || 'B1'}
                  </span>
                </div>
                <p className="text-xs text-slate-300 leading-relaxed">{call.aiSummaryText}</p>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
