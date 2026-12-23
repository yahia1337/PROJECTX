import { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Award,
  BookOpen,
  CheckCircle2,
  Clock,
  Compass,
  Headphones,
  Mic,
  PenTool,
  RotateCcw,
  Sparkles,
  Target,
  Volume2,
  X,
  XCircle,
} from 'lucide-react';
import { useAuth } from '../AuthContext';
import { authFetch } from '../../lib/authFetch';
import { IeltsSkill, IeltsTrack, formatBand } from '../../types/ielts';
import { PhonemePronunciationCoach } from '../PhonemePronunciationCoach';

interface WeaknessDrillStudioProps {
  track: IeltsTrack;
  initialSkill?: IeltsSkill;
  weaknessLabel?: string;
  onClose?: () => void;
  onFinishDrill?: (xpEarned: number) => void;
}

type DrillCategory = 'distractors' | 'tfng' | 'cohesion' | 'phonemes';

interface DrillItem {
  id: string;
  category: DrillCategory;
  skill: IeltsSkill;
  title: string;
  scenario: string;
  passageOrPrompt: string;
  question: string;
  options: string[];
  correctIndex: number;
  trapExplanation: string;
  bandLiftTip: string;
}

const DRILL_BANK: DrillItem[] = [
  // Distractor Traps (Listening)
  {
    id: 'dt_1',
    category: 'distractors',
    skill: 'listening',
    title: 'Numerical Price Trap (Past vs Current Rate)',
    scenario: 'IELTS Listening Part 1 · Registration enquiry with multiple numbers spoken',
    passageOrPrompt:
      'Maya: "Last spring the eight-week evening photography course was £85, but this term the standard fee is £92. However, local library cardholders receive a £10 reduction upon enrolment."',
    question: 'How much does a library cardholder pay for this term’s course?',
    options: ['£85', '£92', '£82', '£75'],
    correctIndex: 2,
    trapExplanation:
      '£85 is last spring’s historical price (distractor). £92 is standard price. £92 - £10 discount = £82.',
    bandLiftTip: 'Always listen for time markers ("last term", "originally", "discounted to") before writing numbers.',
  },
  {
    id: 'dt_2',
    category: 'distractors',
    skill: 'listening',
    title: 'Self-Correction Trap (Speaker Revision)',
    scenario: 'IELTS Listening Part 1 · Booking date self-correction',
    passageOrPrompt:
      'Caller: "We initially aimed to depart on Friday the twelfth, but my colleague’s conference runs late, so we confirmed Tuesday the sixteenth instead."',
    question: 'What is the confirmed departure date?',
    options: ['Friday the 12th', 'Saturday the 13th', 'Tuesday the 16th', 'Thursday the 18th'],
    correctIndex: 2,
    trapExplanation:
      'The speaker offers "Friday the 12th" first, then explicitly corrects with "but... confirmed Tuesday the 16th instead".',
    bandLiftTip: 'Never ink your answer until the sentence ends; IELTS speakers frequently self-correct with "actually" or "instead".',
  },

  // TFNG / YNNG Logic (Reading)
  {
    id: 'tf_1',
    category: 'tfng',
    skill: 'reading',
    title: 'FALSE vs NOT GIVEN: Direct Contradiction Test',
    scenario: 'IELTS Academic Reading Passage · Forest acoustics',
    passageOrPrompt:
      'Text: "Thick woodland moss absorbs low-frequency traffic rumble not because the plants are heavy, but because countless microscopic air pockets trap vibrating molecules."',
    question:
      'Statement: "Dense forest moss absorbs traffic noise primarily due to the heavy weight of damp soil beneath it."',
    options: ['TRUE', 'FALSE', 'NOT GIVEN'],
    correctIndex: 1,
    trapExplanation:
      'FALSE because the passage directly contradicts the claim: "not because the plants are heavy, but because microscopic air pockets trap molecules".',
    bandLiftTip: 'If the text explicitly refutes the statement, the answer is FALSE. If the text never mentions weight at all, it would be NOT GIVEN.',
  },
  {
    id: 'tf_2',
    category: 'tfng',
    skill: 'reading',
    title: 'NOT GIVEN Trap: Plausible Real-World Assumptions',
    scenario: 'IELTS General Training Reading · Mass timber housing',
    passageOrPrompt:
      'Text: "Furnace testing shows thick mass-timber panels burn slowly: the outer three centimetres form an insulating char layer that allows structures to satisfy ninety-minute fire codes without chemical sprays."',
    question:
      'Statement: "Engineered mass-timber apartments sell for higher market resale prices than concrete buildings."',
    options: ['TRUE', 'FALSE', 'NOT GIVEN'],
    correctIndex: 2,
    trapExplanation:
      'NOT GIVEN. Although higher resale prices might be plausible in real estate, the passage discusses only fire testing and building codes—it says zero about market resale prices.',
    bandLiftTip: 'Never bring external general knowledge into IELTS Reading. If the passage does not confirm or deny the assertion, it is NOT GIVEN.',
  },

  // Writing Cohesion & Lexical Precision
  {
    id: 'wr_1',
    category: 'cohesion',
    skill: 'writing',
    title: 'Academic Overview vs Incomplete List',
    scenario: 'IELTS Writing Task 1 · Energy generation trend report',
    passageOrPrompt:
      'Data summary: Between 2010 and 2025, coal fell from 48% to 4%, while wind expanded from 11% to 47%. Gas and solar experienced intermediate shifts.',
    question: 'Which sentence serves as the strongest Band 8 Academic Task 1 Overview?',
    options: [
      'Coal was 48% in 2010 and wind was 11%, then both changed in 2025.',
      'Overall, the period witnessed a dramatic structural transition away from fossil fuels toward renewables, with wind overtaking coal as the dominant power source.',
      'First coal went down and second wind went up because politicians passed environmental laws.',
      'There are four sources of power in the chart and all of them produced percentages.',
    ],
    correctIndex: 1,
    trapExplanation:
      'Option B highlights the overall structural transition and inverse trend without cluttering the overview with raw data or unproven political speculation.',
    bandLiftTip: 'An Overview must describe the main trend or contrast without citing individual numbers (save raw data for body paragraphs).',
  },
  {
    id: 'wr_2',
    category: 'cohesion',
    skill: 'writing',
    title: 'Hedging and Nuanced Task 2 Argumentation',
    scenario: 'IELTS Writing Task 2 · City traffic restrictions',
    passageOrPrompt:
      'Prompt: "Some believe cars should be banned from historic centres to protect monuments, while others say this hurts local retail."',
    question: 'Which thesis statement demonstrates the most sophisticated lexical precision and grammatical balance?',
    options: [
      'I totally agree that cars must be destroyed from every street forever.',
      'While completely closing historic corridors presents valid delivery challenges for retailers, a targeted pedestrianization policy paired with zero-emission access windows strikes the most sustainable balance.',
      'Banning cars is bad for shops, so both sides are right and wrong.',
      'Cars pollute monuments and people buy things in shops.',
    ],
    correctIndex: 1,
    trapExplanation:
      'Option B uses a concession clause ("While completely closing..."), precise collocations ("targeted pedestrianization policy", "zero-emission access windows"), and takes a clear balanced stance.',
    bandLiftTip: 'Band 8 essays avoid absolute generalizations ("cars must be destroyed"); use conditional concessions ("While X presents challenges, Y offers a more sustainable solution").',
  },
];

export function IeltsWeaknessDrillStudio({
  track,
  initialSkill = 'reading',
  weaknessLabel,
  onClose,
  onFinishDrill,
}: WeaknessDrillStudioProps) {
  const { user } = useAuth();
  const [activeCategory, setActiveCategory] = useState<DrillCategory>('distractors');
  const [drillIndex, setDrillIndex] = useState<number>(0);
  const [selectedOption, setSelectedOption] = useState<number | null>(null);
  const [checked, setChecked] = useState<boolean>(false);
  const [scoreHistory, setScoreHistory] = useState<Array<{ id: string; correct: boolean }>>([]);
  const [showPhonemeModal, setShowPhonemeModal] = useState<boolean>(false);

  const filteredDrills = useMemo(
    () => DRILL_BANK.filter((d) => d.category === activeCategory),
    [activeCategory]
  );

  const currentDrill = filteredDrills[drillIndex] ?? filteredDrills[0] ?? DRILL_BANK[0];

  function handleSelectOption(idx: number) {
    if (checked) return;
    setSelectedOption(idx);
  }

  function handleVerifyAnswer() {
    if (selectedOption === null || checked) return;
    const isCorrect = selectedOption === currentDrill.correctIndex;
    setChecked(true);
    setScoreHistory((prev) => [...prev, { id: currentDrill.id, correct: isCorrect }]);
  }

  function handleNextDrill() {
    setSelectedOption(null);
    setChecked(false);
    if (drillIndex + 1 < filteredDrills.length) {
      setDrillIndex((i) => i + 1);
    } else {
      // Completed category batch
      if (onFinishDrill) {
        onFinishDrill(60);
      }
    }
  }

  const correctCount = scoreHistory.filter((s) => s.correct).length;
  const isFinishedBatch = checked && drillIndex + 1 >= filteredDrills.length;

  return (
    <div className="space-y-4 sm:space-y-6">
      {/* Top Banner */}
      <div className="rounded-2xl border border-slate-800/90 bg-[#0b1026]/95 p-4 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3 sm:gap-4 border-b border-slate-800/80 pb-3.5 sm:pb-4">
          <div>
            <div className="flex items-center gap-2 text-[11px] sm:text-xs font-mono text-sky-300">
              <Target className="h-3.5 w-3.5 sm:h-4 sm:w-4 shrink-0" />
              <span>IELTS Diagnostic Remediation</span>
              <span>·</span>
              <span>{track === 'academic' ? 'Academic' : 'General Training'}</span>
            </div>
            <h2 className="mt-1 text-xl sm:text-2xl font-semibold tracking-tight text-white">
              Targeted Weakness Drill Studio
            </h2>
            <p className="mt-1 text-xs text-slate-300 leading-relaxed">
              Fast-paced micro-drills isolating specific exam failure points: Distractor Traps, TFNG vs Not Given boundaries, Academic Task 1 Overviews, and Phoneme accuracy.
            </p>
          </div>

          <div className="flex items-center gap-2 sm:gap-3">
            {weaknessLabel && (
              <div className="rounded-xl border border-amber-500/40 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-200">
                Weakness Anchor: {weaknessLabel}
              </div>
            )}
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                className="rounded-lg border border-slate-700 bg-[#080d20] min-w-[38px] min-h-[38px] flex items-center justify-center text-slate-400 hover:text-white"
                aria-label="Close weakness drill studio"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        {/* Drill Category Tabs */}
        <div className="mt-3.5 sm:mt-4 flex flex-col sm:flex-row sm:flex-wrap sm:items-center justify-between gap-2.5 sm:gap-3">
          <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto no-scrollbar pb-1 sm:pb-0 sm:flex-wrap max-w-full">
            {[
              { id: 'distractors', label: 'Listening Traps & Corrections', icon: Headphones },
              { id: 'tfng', label: 'TFNG vs NOT GIVEN Logic', icon: BookOpen },
              { id: 'cohesion', label: 'Writing Overviews & Hedging', icon: PenTool },
            ].map((tab) => {
              const Icon = tab.icon;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setActiveCategory(tab.id as DrillCategory);
                    setDrillIndex(0);
                    setSelectedOption(null);
                    setChecked(false);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 sm:px-3.5 py-2 min-h-[38px] text-xs font-medium whitespace-nowrap shrink-0 transition ${
                    activeCategory === tab.id
                      ? 'border-violet-500 bg-violet-600/20 text-white'
                      : 'border-slate-800 bg-[#080d20] text-slate-400 hover:text-slate-200'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 text-sky-400 shrink-0" />
                  {tab.label}
                </button>
              );
            })}

            <button
              type="button"
              onClick={() => setShowPhonemeModal(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-sky-500/50 bg-sky-500/10 px-3 sm:px-3.5 py-2 min-h-[38px] text-xs font-semibold text-sky-200 hover:bg-sky-500/20 whitespace-nowrap shrink-0"
            >
              <Mic className="h-3.5 w-3.5 text-sky-300 shrink-0" />
              Phoneme Accent Sound Lab
            </button>
          </div>

          <div className="font-mono text-xs text-slate-400 tabular-nums">
            Drill {drillIndex + 1} of {filteredDrills.length} · {scoreHistory.length} solved (
            {correctCount} correct)
          </div>
        </div>
      </div>

      {/* Main Interactive Drill Card */}
      <div className="rounded-2xl border border-slate-800/90 bg-[#0b1026]/95 p-4 sm:p-6 space-y-4 sm:space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
          <div>
            <span className="font-mono text-[11px] sm:text-xs text-violet-300">{currentDrill.scenario}</span>
            <h3 className="mt-0.5 text-base sm:text-lg font-semibold text-white">{currentDrill.title}</h3>
          </div>
          <span className="rounded-md border border-slate-700 bg-[#080d20] px-2.5 py-1 text-xs font-mono uppercase text-slate-300">
            {currentDrill.skill}
          </span>
        </div>

        {/* Excerpt Box */}
        <div className="rounded-xl border border-slate-800 bg-[#080d20] p-3.5 sm:p-4 text-xs sm:text-sm leading-relaxed text-slate-200 font-serif">
          {currentDrill.passageOrPrompt}
        </div>

        {/* Question Prompt */}
        <p className="text-xs sm:text-sm font-semibold text-white">{currentDrill.question}</p>

        {/* Selectable Options */}
        <div className="space-y-2 sm:space-y-2.5">
          {currentDrill.options.map((opt, idx) => {
            const isSelected = selectedOption === idx;
            const isCorrect = currentDrill.correctIndex === idx;

            let borderBg =
              'border-slate-800 bg-[#080d20] text-slate-200 hover:border-slate-700';
            if (checked) {
              if (isCorrect) {
                borderBg = 'border-emerald-500/70 bg-emerald-500/15 text-white';
              } else if (isSelected) {
                borderBg = 'border-rose-500/70 bg-rose-500/15 text-rose-200';
              } else {
                borderBg = 'border-slate-800/60 bg-[#080d20]/50 text-slate-500';
              }
            } else if (isSelected) {
              borderBg = 'border-violet-500 bg-violet-600/20 text-white';
            }

            return (
              <button
                key={idx}
                type="button"
                onClick={() => handleSelectOption(idx)}
                className={`w-full rounded-xl border p-3 sm:p-4 min-h-[44px] text-left text-xs sm:text-sm font-medium transition ${borderBg}`}
              >
                <div className="flex items-center justify-between gap-3">
                  <span>{opt}</span>
                  {checked && (
                    <span>
                      {isCorrect ? (
                        <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
                      ) : isSelected ? (
                        <XCircle className="h-4 w-4 text-rose-400 shrink-0" />
                      ) : null}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>

        {/* Post-Check Diagnostic Commentary */}
        {checked && (
          <div className="rounded-xl border border-slate-800 bg-[#080d20] p-4 space-y-2.5">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-amber-300">
              <Sparkles className="h-4 w-4" />
              Examiner Trap Breakdown
            </div>
            <p className="text-sm leading-relaxed text-slate-200">{currentDrill.trapExplanation}</p>
            <div className="border-t border-slate-800 pt-2 text-xs text-sky-300">
              <span className="font-semibold">IELTS Strategy Tip: </span>
              {currentDrill.bandLiftTip}
            </div>
          </div>
        )}

        {/* Action Controls */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-800 pt-4">
          <button
            type="button"
            onClick={() => {
              setSelectedOption(null);
              setChecked(false);
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 px-3.5 py-2 text-xs font-medium text-slate-400 hover:text-white"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset Question
          </button>

          <div className="flex items-center gap-2">
            {!checked ? (
              <button
                type="button"
                onClick={handleVerifyAnswer}
                disabled={selectedOption === null}
                className="inline-flex items-center gap-2 rounded-xl bg-violet-600 px-5 py-2.5 text-xs font-semibold text-white hover:bg-violet-500 disabled:opacity-50"
              >
                Check Answer
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            ) : (
              <button
                type="button"
                onClick={handleNextDrill}
                className="inline-flex items-center gap-2 rounded-xl bg-emerald-600 px-5 py-2.5 text-xs font-semibold text-white hover:bg-emerald-500"
              >
                {isFinishedBatch ? 'Finish Category Drills' : 'Next Drill'}
                <ArrowRight className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Phoneme Accent Lab Modal */}
      {showPhonemeModal && (
        <PhonemePronunciationCoach onClose={() => setShowPhonemeModal(false)} />
      )}
    </div>
  );
}
