import assert from 'node:assert/strict';
import {
  CUSTOMER_SCENARIOS,
  INTERVIEW_QUESTION_BANK,
  detectInterviewRoleplayIntent,
  getInterviewOpeningLine,
  normalizeInterviewCefr,
} from '../src/lib/interviewRoleplay.ts';
import { encodePcm16ToWavBase64 } from '../src/lib/liveAudio.ts';
import {
  buildInterviewSummaryPrompt,
  buildInterviewSystemInstruction,
  buildInterviewTurnAnalysisPrompt,
  sanitizeInterviewConfig,
  sanitizeInterviewReport,
} from '../server/interviewRoleplay.ts';

let passed = 0;
function check(name: string, fn: () => void) {
  fn();
  passed += 1;
  console.log(`PASS: ${name}`);
}

const wrap = (label: string, text: string) => `<learner_input field="${label}">\n${text}\n</learner_input>`;

check('Detects all 4 required activation phrases from normal mode', () => {
  const triggers = [
    'I want to practice a customer service interview.',
    "Let's do a job interview.",
    'Prepare me for a call center job.',
    'Act as an HR recruiter.',
  ];
  for (const t of triggers) {
    const res = detectInterviewRoleplayIntent(t, false);
    assert.equal(res.action, 'enter', `Expected enter for: ${t}`);
    assert.equal(res.phase, 'hr_interview');
  }
});

check('Detects exit intent only when currently inside interview mode', () => {
  assert.equal(detectInterviewRoleplayIntent('Exit interview', true).action, 'exit');
  assert.equal(detectInterviewRoleplayIntent('Back to normal mode', true).action, 'exit');
  assert.equal(detectInterviewRoleplayIntent('Stop roleplay please', true).action, 'exit');
  assert.equal(detectInterviewRoleplayIntent('Exit interview', false).action, 'none');
});

check('Detects all 4 dynamic customer scenario switch intents', () => {
  const checks: Array<[string, string]> = [
    ['Act as an angry customer whose internet stopped working', 'internet_outage'],
    ['Simulate a customer scenario with a double charge', 'double_charge'],
    ['Practice handling a customer demanding an immediate refund', 'immediate_refund'],
    ['Roleplay a customer who is impatient and keeps interrupting', 'impatient_interrupter'],
  ];
  for (const [text, expectedId] of checks) {
    const res = detectInterviewRoleplayIntent(text, true);
    assert.equal(res.action, 'switch_scenario', `Expected switch_scenario for: ${text}`);
    assert.equal(res.scenarioId, expectedId);
  }
});

check('Normal conversation lines do not accidentally trigger roleplay', () => {
  const benign = [
    'Yesterday I went to a coffee shop with my sister.',
    'My job at the office keeps me very busy this week.',
    'I like practicing everyday American English.',
  ];
  for (const b of benign) {
    assert.equal(detectInterviewRoleplayIntent(b, false).action, 'none');
  }
});

check('Covers all 4 interview question categories and 4 customer scenarios', () => {
  const categories = new Set(INTERVIEW_QUESTION_BANK.map((q) => q.category));
  assert.deepEqual(
    Array.from(categories).sort(),
    ['BEHAVIORAL', 'CUSTOMER_SERVICE', 'PERSONAL', 'PROFESSIONAL']
  );
  assert.equal(INTERVIEW_QUESTION_BANK.length, 14);
  assert.equal(CUSTOMER_SCENARIOS.length, 4);
});

check('Adapts CEFR levels cleanly (including mapping A1 to gentle A2)', () => {
  assert.equal(normalizeInterviewCefr('A1'), 'A2');
  assert.equal(normalizeInterviewCefr('A2'), 'A2');
  assert.equal(normalizeInterviewCefr('B1'), 'B1');
  assert.equal(normalizeInterviewCefr('B2'), 'B2');
  assert.equal(normalizeInterviewCefr('C1'), 'C1');
  const a2Opening = getInterviewOpeningLine({ mode: 'interview', phase: 'hr_interview' }, 'A1', 'Elena');
  const c1Opening = getInterviewOpeningLine({ mode: 'interview', phase: 'hr_interview' }, 'C1', 'Elena');
  assert.notEqual(a2Opening, c1Opening);
  assert.ok(a2Opening.includes('easy questions'));
  assert.ok(c1Opening.includes('GlobalDesk Support'));
});

check('Sanitizes interviewConfig strictly against allowlists', () => {
  assert.equal(sanitizeInterviewConfig(null), null);
  assert.equal(sanitizeInterviewConfig({ mode: 'admin_hack' }), null);
  assert.deepEqual(sanitizeInterviewConfig({ mode: 'normal', phase: 'customer_scenario' }), {
    mode: 'normal',
  });
  const sanitized = sanitizeInterviewConfig({
    mode: 'interview',
    feedbackMode: 'invalid_feedback',
    phase: 'customer_scenario',
    activeScenarioId: 'not_real',
  });
  assert.deepEqual(sanitized, {
    mode: 'interview',
    feedbackMode: 'real_interview',
    phase: 'customer_scenario',
    activeScenarioId: 'internet_outage',
  });
});

check('System instruction honors Real Interview deferral vs Practice Mode coaching', () => {
  const realPrompt = buildInterviewSystemInstruction({
    coachName: 'Elena',
    cefrLevel: 'B1',
    studentName: 'Alex',
    interviewConfig: {
      mode: 'interview',
      feedbackMode: 'real_interview',
      phase: 'hr_interview',
    },
    wrapUntrusted: wrap,
  });
  assert.ok(realPrompt.includes('ZERO MID-INTERVIEW CORRECTIONS'));
  assert.ok(realPrompt.includes('STRICTLY ONE question per turn'));
  assert.ok(realPrompt.includes('<learner_input field="student_name">'));

  const practicePrompt = buildInterviewSystemInstruction({
    coachName: 'Elena',
    cefrLevel: 'B2',
    interviewConfig: {
      mode: 'interview',
      feedbackMode: 'practice',
      phase: 'customer_scenario',
      activeScenarioId: 'double_charge',
    },
    wrapUntrusted: wrap,
  });
  assert.ok(practicePrompt.includes('FEEDBACK MODE: PRACTICE MODE'));
  assert.ok(practicePrompt.includes('Double Charge'));
});

check('Report sanitizer clamps out-of-range scores and keeps 6 breakdown fields', () => {
  const sanitized = sanitizeInterviewReport(
    {
      customerServiceReadinessScore: 145,
      customerServiceReadiness: 'Empathetic and calm.',
      englishCommunication: 'Clear tone.',
      grammarAndVocabulary: 'Strong phrasing.',
      pronunciationAndFluency: 'Steady pacing.',
      strongestAnswer: { quote: 'I understand how frustrating that is.', reason: 'Empathy first.' },
      weakestAnswer: { quote: 'Maybe tomorrow.', reason: 'Too vague.' },
      breakdowns: [
        {
          originalAnswer: 'I am sorry for internet bad.',
          mistakesAndExplanations: [{ issue: 'Word order', explanation: 'Use "your internet issue".' }],
          improvedNaturalAnswer: "I'm really sorry you're dealing with an internet outage.",
          vocabularyAlternatives: ['take ownership', 'walk you through'],
          modelResponse: "I'm really sorry this happened right before your meeting—let's troubleshoot it together right now.",
          recommendations: ['Acknowledge the impact before troubleshooting.'],
        },
      ],
      practiceExercises: ['Practice 3 empathy openers for angry callers.'],
    },
    84
  );
  assert.ok(sanitized);
  assert.equal(sanitized.overallScore, 84);
  assert.equal(sanitized.customerServiceReadinessScore, 100);
  assert.equal(sanitized.breakdowns.length, 1);
  assert.equal(sanitized.breakdowns[0].vocabularyAlternatives.length, 2);
});

check('Turn & summary prompts inject acoustic telemetry and turn-by-turn ledger with zero skipping', () => {
  const turnPrompt = buildInterviewTurnAnalysisPrompt({
    cefrLevel: 'B2',
    scenarioTitle: 'HR Interview',
    interviewConfig: { mode: 'interview', feedbackMode: 'real_interview', phase: 'hr_interview' },
    wordCount: 18,
    uniqueCount: 15,
    lexicalRatio: 83,
    recentContext: '',
    lastTeacherText: 'Tell me about yourself.',
    studentText: 'I worked two years in support.',
    speechMetrics: {
      durationMs: 7400,
      activeSpeechMs: 6200,
      wpm: 145,
      pauseCount: 2,
      longestPauseMs: 900,
      hasAudio: true,
    },
    wrapUntrusted: wrap,
  });
  assert.ok(turnPrompt.includes('RAW SPOKEN AUDIO ATTACHED'));
  assert.ok(turnPrompt.includes('145 WPM'));

  const summaryPrompt = buildInterviewSummaryPrompt({
    cefrLevel: 'B2',
    scenarioTitle: 'HR Interview',
    interviewConfig: { mode: 'interview', feedbackMode: 'real_interview', phase: 'hr_interview' },
    studentTurnCount: 2,
    studentWordCount: 40,
    avgWordsPerTurn: 20,
    uniqueWordCount: 30,
    transcript: 'Teacher: Hello\nStudent: Hi there.',
    turnEvaluations: [
      {
        studentText: 'Hi there, glad to meet you.',
        audioVerified: true,
        wpm: 142,
        pauseCount: 1,
        pronunciation: 82,
        fluency: 80,
        grammar: 88,
        vocabulary: 79,
        comprehension: 90,
      },
    ],
    wrapUntrusted: wrap,
  });
  assert.ok(summaryPrompt.includes('Verified Turn-by-Turn Acoustic & Linguistic Ledger'));
  assert.ok(summaryPrompt.includes('142 WPM'));
  assert.ok(summaryPrompt.includes('skipping none'));
});

check('encodePcm16ToWavBase64 builds a valid 44-byte RIFF/WAVE header + payload', () => {
  const samples = new Int16Array([0, 1200, -1200, 32767, -32768]);
  const b64 = encodePcm16ToWavBase64(samples, 16000);
  const bytes = Buffer.from(b64, 'base64');
  assert.equal(bytes.length, 44 + samples.length * 2);
  assert.equal(bytes.subarray(0, 4).toString('ascii'), 'RIFF');
  assert.equal(bytes.subarray(8, 12).toString('ascii'), 'WAVE');
  assert.equal(bytes.readUInt32LE(24), 16000);
  assert.equal(bytes.readUInt16LE(34), 16);
});

console.log(`\nInterview roleplay tests passed: ${passed}/${passed}`);
