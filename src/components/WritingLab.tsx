import { useEffect, useState } from 'react';
import { CheckCircle2, PenTool, Send, Sparkles } from 'lucide-react';
import {
  addDoc,
  collection,
  DocumentData,
  QueryDocumentSnapshot,
  serverTimestamp,
  where,
} from 'firebase/firestore';
import { useAuth } from './AuthContext';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { fetchPaginatedDocs, invalidateCachePrefix } from '../lib/firestoreCache';
import { logAiUsage } from '../lib/aiUsage';
import { authFetch } from '../lib/authFetch';
import { sound } from '../lib/sound';
import { CefrLevel, WRITING_PROMPTS, WritingSubmissionRecord } from '../types/fluentra';

interface WritingAiReview {
  score: number;
  cefrEstimate: string;
  summary: string;
  grammarIssues: Array<{ original: string; suggested: string; reason: string }>;
  vocabularyUpgrades: string[];
  rewrittenSample: string;
}

export function WritingLab() {
  const { user, profile, isVerified, updateLocalAndRemoteProfile } = useAuth();
  const [selectedPrompt, setSelectedPrompt] = useState(WRITING_PROMPTS[1]);
  const [customTitle, setCustomTitle] = useState('');
  const [content, setContent] = useState('');
  const [cefrLevel, setCefrLevel] = useState<CefrLevel>(profile?.cefrLevel ?? 'B1');
  const [review, setReview] = useState<WritingAiReview | null>(null);
  const [submissions, setSubmissions] = useState<WritingSubmissionRecord[]>([]);
  const [subCursor, setSubCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMoreSubs, setHasMoreSubs] = useState(false);
  const [loadingMoreSubs, setLoadingMoreSubs] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const wordCount = content.trim() ? content.trim().split(/\s+/).length : 0;

  useEffect(() => {
    if (!user) return;
    const load = async () => {
      try {
        const page = await fetchPaginatedDocs<WritingSubmissionRecord>({
          collectionPath: 'writingSubmissions',
          constraints: [where('userId', '==', user.uid)],
          orderByField: 'createdAt',
          orderDirection: 'desc',
          pageSize: 10,
          cacheKey: `writing:subs:${user.uid}:p1`,
          ttlMs: 45_000,
          mapDoc: (d) => ({ id: d.id, ...(d.data() as Omit<WritingSubmissionRecord, 'id'>) }),
        });
        setSubmissions(page.items);
        setSubCursor(page.nextCursor);
        setHasMoreSubs(page.hasMore);
      } catch (err) {
        console.error('Writing load error:', err);
      }
    };
    void load();
  }, [user]);

  const handleLoadMoreSubs = async () => {
    if (!user || !subCursor || loadingMoreSubs) return;
    setLoadingMoreSubs(true);
    try {
      const next = await fetchPaginatedDocs<WritingSubmissionRecord>({
        collectionPath: 'writingSubmissions',
        constraints: [where('userId', '==', user.uid)],
        orderByField: 'createdAt',
        orderDirection: 'desc',
        pageSize: 10,
        cursor: subCursor,
        mapDoc: (d) => ({ id: d.id, ...(d.data() as Omit<WritingSubmissionRecord, 'id'>) }),
      });
      setSubmissions((prev) => [...prev, ...next.items]);
      setSubCursor(next.nextCursor);
      setHasMoreSubs(next.hasMore);
    } finally {
      setLoadingMoreSubs(false);
    }
  };

  const handleGetAiReview = async () => {
    setError('');
    setNotice('');
    if (content.trim().length < 20) {
      setError('Write at least 20 characters before requesting an AI writing review.');
      return;
    }
    setReviewing(true);
    try {
      const res = await authFetch('/api/writing/review', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          promptTitle: customTitle.trim() || selectedPrompt.title,
          cefrLevel,
          content: content.trim(),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || 'Could not evaluate writing.');
      setReview(data);
      if (data.usage) {
        void logAiUsage('writing_review', data.usage.model, data.usage.estimatedTokens);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to review writing.');
    } finally {
      setReviewing(false);
    }
  };

  const handleSaveSubmission = async () => {
    if (!user) return;
    setError('');
    setNotice('');
    if (content.trim().length < 15) {
      sound.playError();
      setError('Please write a full paragraph before submitting for teacher review.');
      return;
    }
    if (!isVerified) {
      sound.playError();
      setError('Please verify your email address before saving submissions.');
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        userId: user.uid,
        studentName: (profile?.displayName || 'Student').slice(0, 80),
        promptTitle: (customTitle.trim() || selectedPrompt.title).slice(0, 140),
        cefrLevel,
        content: content.trim().slice(0, 5000),
        wordCount: Math.max(1, Math.min(2000, wordCount)),
        status: 'submitted' as const,
        ...(review
          ? {
              aiScore: review.score,
              aiFeedback: review.summary.slice(0, 2000),
            }
          : {}),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };

      const docRef = await addDoc(collection(db, 'writingSubmissions'), payload);
      await addDoc(collection(db, 'activities'), {
        userId: user.uid,
        type: 'writing',
        title: `Submitted writing: ${payload.promptTitle}`.slice(0, 160),
        xpEarned: 55,
        ...(review ? { score: review.score } : {}),
        createdAt: serverTimestamp(),
      });

      const priorScores = submissions
        .map((s) => s.teacherGrade ?? s.aiScore)
        .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);
      const nextWritingScore = review
        ? Math.round(
            [...priorScores, review.score].reduce((sum, v) => sum + v, 0) / (priorScores.length + 1)
          )
        : priorScores.length > 0
          ? Math.round(priorScores.reduce((sum, v) => sum + v, 0) / priorScores.length)
          : profile?.writingScore ?? 0;

      await updateLocalAndRemoteProfile({
        xp: (profile?.xp ?? 0) + 55,
        writingScore: nextWritingScore,
      });

      setSubmissions((prev) => [{ id: docRef.id, ...payload }, ...prev]);
      invalidateCachePrefix(`writing:subs:${user.uid}`);
      invalidateCachePrefix(`count:writings:${user.uid}`);
      invalidateCachePrefix(`activities:${user.uid}`);
      sound.playSuccess();
      setNotice('Submission saved (+55 XP) and shared with your teacher.');
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, 'writingSubmissions');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-5 sm:space-y-8">
      <div className="grid lg:grid-cols-12 gap-5 sm:gap-6">
        {/* Composer */}
        <section className="lg:col-span-7 rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6 space-y-4 sm:space-y-5">
          <div>
            <h2 className="font-display text-lg sm:text-xl font-bold text-white">Writing Studio</h2>
            <p className="text-xs text-slate-400 mt-1">
              Choose a prompt or write your own response, get instant AI feedback, and submit for teacher grading.
            </p>
          </div>

          <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-1 sm:pb-0 sm:flex-wrap max-w-full">
            {WRITING_PROMPTS.map((p) => (
              <button
                key={p.title}
                onClick={() => {
                  setSelectedPrompt(p);
                  setCustomTitle('');
                  setCefrLevel(p.level);
                }}
                className={`text-xs px-3.5 py-2 min-h-[38px] sm:min-h-[40px] shrink-0 rounded-xl border transition-colors whitespace-nowrap ${
                  selectedPrompt.title === p.title && !customTitle
                    ? 'border-violet-500 bg-violet-600/20 text-white'
                    : 'border-slate-800 text-slate-400 hover:text-white'
                }`}
              >
                {p.level} · {p.title}
              </button>
            ))}
          </div>

          <div className="rounded-xl bg-[#080d20] border border-slate-800 p-3.5 sm:p-4">
            <p className="text-xs text-sky-300 font-medium mb-1">Active Prompt ({cefrLevel})</p>
            <p className="text-sm text-slate-300 leading-relaxed">{selectedPrompt.prompt}</p>
          </div>

          <input
            type="text"
            value={customTitle}
            onChange={(e) => setCustomTitle(e.target.value)}
            placeholder="Optional custom title..."
            maxLength={140}
            className="w-full min-h-[44px] px-3.5 py-2.5 rounded-xl bg-[#080d20] border border-slate-800 text-sm text-white placeholder-slate-500 focus:outline-none focus:border-violet-500"
          />

          <div>
            <textarea
              value={content}
              onChange={(e) => setContent(e.target.value)}
              rows={8}
              maxLength={5000}
              placeholder="Write your response clearly and naturally..."
              className="w-full px-4 py-3 rounded-xl bg-[#080d20] border border-slate-800 text-sm text-slate-100 placeholder-slate-500 leading-relaxed focus:outline-none focus:border-violet-500 resize-y"
            />
            <div className="flex items-center justify-between text-xs text-slate-500 mt-2 tabular-nums">
              <span>{wordCount} words</span>
              <span>{content.length} / 5000 characters</span>
            </div>
          </div>

          {error && (
            <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-3.5 py-2.5 text-xs text-rose-200">
              {error}
            </div>
          )}
          {notice && (
            <div className="rounded-lg bg-emerald-500/10 border border-emerald-500/30 px-3.5 py-2.5 text-xs text-emerald-200 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              {notice}
            </div>
          )}

          <div className="grid grid-cols-1 sm:flex sm:flex-wrap items-center gap-3">
            <button
              onClick={() => void handleGetAiReview()}
              disabled={reviewing}
              className="min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-sm font-semibold transition-colors disabled:opacity-50"
            >
              <Sparkles className="w-4 h-4" />
              {reviewing ? 'Evaluating...' : 'Review with AI'}
            </button>
            <button
              onClick={() => void handleSaveSubmission()}
              disabled={submitting}
              className="min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl border border-slate-700 hover:border-slate-500 text-slate-200 hover:text-white text-sm font-semibold transition-colors disabled:opacity-50"
            >
              <Send className="w-4 h-4" />
              {submitting ? 'Submitting...' : 'Submit to Teacher'}
            </button>
          </div>
        </section>

        {/* AI Review Panel */}
        <section className="lg:col-span-5 rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6">
          <h3 className="font-display text-base sm:text-lg font-bold text-white mb-3.5 sm:mb-4">AI Writing Feedback</h3>
          {!review ? (
            <div className="h-56 sm:h-80 rounded-xl border border-dashed border-slate-800 flex flex-col items-center justify-center text-center p-4 sm:p-6">
              <PenTool className="w-7 h-7 text-slate-600 mb-3" />
              <p className="text-sm font-medium text-slate-300">Ready when you are</p>
              <p className="text-xs text-slate-500 mt-1">
                Click &ldquo;Review with AI&rdquo; for grammar edits, CEFR calibration, stronger vocabulary, and a polished sample rewrite.
              </p>
            </div>
          ) : (
            <div className="space-y-5 text-sm">
              <div className="flex items-center justify-between pb-4 border-b border-slate-800">
                <div>
                  <p className="text-xs text-slate-400">Estimated Level</p>
                  <p className="font-display text-xl font-bold text-white">{review.cefrEstimate}</p>
                </div>
                <div className="text-right">
                  <p className="text-xs text-slate-400">Rubric Score</p>
                  <p className="font-display text-2xl font-bold text-sky-300 tabular-nums">{review.score}%</p>
                </div>
              </div>

              <p className="text-slate-300 leading-relaxed text-xs">{review.summary}</p>

              {review.grammarIssues.length > 0 && (
                <div>
                  <p className="text-xs font-semibold text-violet-300 mb-2">Grammar &amp; Style Notes</p>
                  <div className="space-y-2">
                    {review.grammarIssues.map((g, i) => (
                      <div key={i} className="rounded-lg bg-[#080d20] border border-slate-800 p-3 text-xs">
                        <p className="text-rose-300 line-through">{g.original}</p>
                        <p className="text-emerald-300 font-medium mt-0.5">{g.suggested}</p>
                        <p className="text-slate-400 mt-1">{g.reason}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {review.vocabularyUpgrades.length > 0 && (
                <div>
                  <p className="text-xs font-semibold text-sky-300 mb-2">Vocabulary Upgrades</p>
                  <p className="text-xs text-slate-300 leading-relaxed">
                    {review.vocabularyUpgrades.join(' · ')}
                  </p>
                </div>
              )}

              <div>
                <p className="text-xs font-semibold text-slate-300 mb-2">Polished Sample</p>
                <p className="rounded-lg bg-[#080d20] border border-slate-800 p-3.5 text-xs text-slate-200 leading-relaxed">
                  {review.rewrittenSample}
                </p>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Submission History */}
      <section className="rounded-2xl border border-slate-800 bg-[#0b1026] p-4 sm:p-6">
        <div className="flex items-center justify-between gap-4 mb-4">
          <h3 className="font-display text-lg font-bold text-white">Your Writing History</h3>
          {hasMoreSubs && (
            <button
              onClick={() => void handleLoadMoreSubs()}
              disabled={loadingMoreSubs}
              className="px-3.5 py-2 min-h-[38px] rounded-lg border border-slate-700 hover:border-violet-500/60 text-xs font-medium text-slate-300 hover:text-white transition-colors disabled:opacity-50"
            >
              {loadingMoreSubs ? 'Loading...' : 'Load More'}
            </button>
          )}
        </div>
        {submissions.length === 0 ? (
          <p className="text-sm text-slate-400">No saved writing submissions yet.</p>
        ) : (
          <>
            {/* Mobile Card Stack */}
            <div className="md:hidden space-y-3">
              {submissions.map((s) => (
                <div key={s.id} className="rounded-xl border border-slate-800 bg-[#080d20] p-4 space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-sm font-semibold text-white leading-snug">{s.promptTitle}</p>
                    <span className="font-mono text-xs font-bold text-sky-300 shrink-0 tabular-nums">
                      {typeof s.aiScore === 'number' ? `${Math.round(s.aiScore)}%` : '—'}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-400">
                    <span>Level {s.cefrLevel}</span>
                    <span>·</span>
                    <span className="tabular-nums">{s.wordCount} words</span>
                    <span>·</span>
                    <span className="capitalize text-slate-300">
                      {s.status === 'graded' && typeof s.teacherGrade === 'number'
                        ? `Graded (${Math.round(s.teacherGrade)}%)`
                        : s.status}
                    </span>
                  </div>
                  <p className="text-xs text-slate-400 pt-1 border-t border-slate-800/80">
                    {s.teacherFeedback || 'Awaiting teacher review'}
                  </p>
                </div>
              ))}
            </div>

            {/* Desktop Table (Unchanged) */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-800 text-xs text-slate-400">
                    <th className="py-2.5 pr-4 font-medium">Prompt</th>
                    <th className="py-2.5 pr-4 font-medium">Level</th>
                    <th className="py-2.5 pr-4 font-medium">Words</th>
                    <th className="py-2.5 pr-4 font-medium">AI Score</th>
                    <th className="py-2.5 pr-4 font-medium">Status</th>
                    <th className="py-2.5 font-medium">Teacher Feedback</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-800/70">
                  {submissions.map((s) => (
                    <tr key={s.id} className="hover:bg-white/[0.02]">
                      <td className="py-3 pr-4 text-white font-medium">{s.promptTitle}</td>
                      <td className="py-3 pr-4 text-slate-400">{s.cefrLevel}</td>
                      <td className="py-3 pr-4 text-slate-400 tabular-nums">{s.wordCount}</td>
                      <td className="py-3 pr-4 text-sky-300 tabular-nums">
                        {typeof s.aiScore === 'number' ? `${Math.round(s.aiScore)}%` : '—'}
                      </td>
                      <td className="py-3 pr-4 text-xs capitalize text-slate-300">
                        {s.status === 'graded' && typeof s.teacherGrade === 'number'
                          ? `Graded (${Math.round(s.teacherGrade)}%)`
                          : s.status}
                      </td>
                      <td className="py-3 text-xs text-slate-400 max-w-xs">
                        {s.teacherFeedback || 'Awaiting teacher review'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
