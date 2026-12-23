import { useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Download,
  FileText,
  Globe2,
  Lock,
  Share2,
} from 'lucide-react';
import { useAuth } from './AuthContext';
import { downloadScorecardPdf } from '../lib/scorecardPdf';
import {
  buildPublicScorecardUrl,
  createAndSaveScorecard,
  setScorecardPublicStatus,
} from '../lib/scorecardService';
import type { CreateScorecardInput, ScorecardRecord } from '../types/fluentra';

interface SessionScorecardPanelProps {
  draft: Omit<CreateScorecardInput, 'ownerUid' | 'studentDisplayName' | 'cefrLevel'> & {
    cefrLevel?: CreateScorecardInput['cefrLevel'];
  };
  compact?: boolean;
}

export function SessionScorecardPanel({ draft, compact = false }: SessionScorecardPanelProps) {
  const { user, profile, isVerified } = useAuth();
  const [savedCard, setSavedCard] = useState<ScorecardRecord | null>(null);
  const [saving, setSaving] = useState(false);
  const [togglingPublic, setTogglingPublic] = useState(false);
  const [copied, setCopied] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const previewScorecard = useMemo<ScorecardRecord>(() => {
    if (savedCard) return savedCard;
    return {
      id: 'local-preview',
      ownerUid: user?.uid || 'guest',
      studentDisplayName: profile?.displayName || user?.displayName || 'Fluentra Learner',
      cefrLevel: draft.cefrLevel || profile?.cefrLevel || 'B1',
      sessionType: draft.sessionType,
      title: draft.title,
      subtitle: draft.subtitle,
      overallScoreLabel: draft.overallScoreLabel,
      overallScoreNumeric: draft.overallScoreNumeric,
      durationSeconds: draft.durationSeconds,
      xpEarned: draft.xpEarned,
      metrics: draft.metrics,
      strengths: draft.strengths,
      focusAreas: draft.focusAreas,
      corrections: draft.corrections,
      summaryText: draft.summaryText,
      isPublic: false,
      createdAtIso: new Date().toISOString(),
    };
  }, [savedCard, user, profile, draft]);

  async function handleSaveScorecard(makePublic = false): Promise<ScorecardRecord | null> {
    if (!user || !isVerified) {
      setErrorMessage('Verify your email to save and share scorecards online.');
      return null;
    }
    if (savedCard) return savedCard;

    setSaving(true);
    setErrorMessage(null);
    setStatusMessage(null);
    try {
      const created = await createAndSaveScorecard({
        ...draft,
        ownerUid: user.uid,
        studentDisplayName: profile?.displayName || user.displayName || 'Fluentra Learner',
        cefrLevel: draft.cefrLevel || profile?.cefrLevel || 'B1',
        isPublic: makePublic,
      });
      setSavedCard(created);
      setStatusMessage(
        makePublic
          ? 'Scorecard saved with a public share link.'
          : 'Scorecard saved privately to your account.'
      );
      return created;
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Unable to save scorecard right now.');
      return null;
    } finally {
      setSaving(false);
    }
  }

  async function handleEnablePublicAndCopy() {
    setErrorMessage(null);
    setStatusMessage(null);
    let target = savedCard;
    if (!target) {
      target = await handleSaveScorecard(true);
      if (!target) return;
    } else if (!target.isPublic) {
      setTogglingPublic(true);
      try {
        await setScorecardPublicStatus(target.id, true);
        target = { ...target, isPublic: true };
        setSavedCard(target);
      } catch (err) {
        setErrorMessage(err instanceof Error ? err.message : 'Could not enable public sharing.');
        setTogglingPublic(false);
        return;
      }
      setTogglingPublic(false);
    }

    const shareUrl = buildPublicScorecardUrl(target.id);
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopied(true);
      setStatusMessage('Public share link copied to clipboard.');
      window.setTimeout(() => setCopied(false), 2600);
    } catch {
      setStatusMessage(`Public link ready: ${shareUrl}`);
    }
  }

  async function handleToggleVisibility() {
    if (!savedCard) {
      await handleSaveScorecard(false);
      return;
    }
    setTogglingPublic(true);
    setErrorMessage(null);
    try {
      const next = !savedCard.isPublic;
      await setScorecardPublicStatus(savedCard.id, next);
      setSavedCard({ ...savedCard, isPublic: next });
      setStatusMessage(
        next ? 'Public link enabled. Anyone with the URL can view this scorecard.' : 'Scorecard switched back to private.'
      );
    } catch (err) {
      setErrorMessage(err instanceof Error ? err.message : 'Could not update visibility.');
    } finally {
      setTogglingPublic(false);
    }
  }

  const shareUrl = savedCard?.isPublic ? buildPublicScorecardUrl(savedCard.id) : null;

  return (
    <section
      className={`rounded-2xl border border-slate-800 bg-[#0b1026] ${
        compact ? 'p-3.5 sm:p-4' : 'p-4 sm:p-5'
      } space-y-3`}
    >
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="space-y-0.5 min-w-0">
          <p className="text-xs font-semibold text-sky-300 flex items-center gap-1.5">
            <FileText className="w-3.5 h-3.5 shrink-0" />
            PDF & Shareable Scorecard
          </p>
          <p className="text-xs text-slate-400 leading-relaxed">
            Export a formatted PDF report or share a non-PII scorecard link with a teacher or mentor.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => downloadScorecardPdf(previewScorecard)}
            className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-xl bg-sky-500 hover:bg-sky-400 text-slate-950 text-xs font-semibold transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            Download PDF Scorecard
          </button>

          {user && isVerified && (
            <button
              type="button"
              onClick={() => void handleEnablePublicAndCopy()}
              disabled={saving || togglingPublic}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-xl border border-violet-500/45 bg-violet-500/15 hover:bg-violet-500/25 text-violet-100 text-xs font-semibold transition-colors whitespace-nowrap disabled:opacity-50"
            >
              {copied ? <Check className="w-3.5 h-3.5 text-emerald-300" /> : <Share2 className="w-3.5 h-3.5" />}
              {saving
                ? 'Saving...'
                : savedCard?.isPublic
                  ? copied
                    ? 'Link Copied'
                    : 'Copy Share Link'
                  : 'Create Share Link'}
            </button>
          )}
        </div>
      </div>

      {savedCard && (
        <div className="pt-2.5 border-t border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
          <div className="flex items-center gap-2 min-w-0 text-slate-300">
            {savedCard.isPublic ? (
              <Globe2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            ) : (
              <Lock className="w-3.5 h-3.5 text-slate-400 shrink-0" />
            )}
            <span className="truncate">
              {shareUrl ? shareUrl : 'Saved privately (only visible to you and your teacher)'}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {shareUrl && (
              <button
                type="button"
                onClick={() => void handleEnablePublicAndCopy()}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-700 hover:border-slate-500 text-slate-200 text-[11px] font-medium"
              >
                <Copy className="w-3 h-3" />
                Copy
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleToggleVisibility()}
              disabled={togglingPublic}
              className="px-2.5 py-1 rounded-lg border border-slate-700 hover:border-slate-500 text-slate-300 hover:text-white text-[11px] font-medium disabled:opacity-50"
            >
              {savedCard.isPublic ? 'Make Private' : 'Enable Public Link'}
            </button>
          </div>
        </div>
      )}

      {statusMessage && <p className="text-xs text-emerald-300">{statusMessage}</p>}
      {errorMessage && <p className="text-xs text-rose-300">{errorMessage}</p>}
    </section>
  );
}
