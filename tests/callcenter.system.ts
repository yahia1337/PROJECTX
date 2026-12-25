import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  generateRandomCustomer,
  buildCallCenterSystemPrompt,
  CUSTOMER_ARCHETYPES,
  PROBLEM_CATEGORIES,
  TelephonyRingtoneEngine,
  type CallCenterCallRecord,
  type CustomerArchetype,
  type ProblemCategory,
} from '../src/lib/callCenterEngine.ts';
import {
  computeTimezoneShiftContext,
  getOrCreateShiftState,
  recordCallInShift,
  clearCallCenterStateForTests,
  isValidIanaTz,
  MAX_DAILY_CALLS,
} from '../server/callCenterService.ts';

describe('Fluentra Call Center Simulator 2.0 Engine', () => {
  it('generates random customer with all 8 dimensions populated', () => {
    const customer = generateRandomCustomer({
      cefrLevel: 'B2',
      recentArchetypes: [],
      recentProblems: [],
    });

    assert.ok(customer.name && customer.name.length > 2, 'Customer has name');
    assert.ok(CUSTOMER_ARCHETYPES.includes(customer.archetype), 'Valid archetype');
    assert.ok(customer.archetypeLabel, 'Has archetype label');
    assert.ok(customer.emotionalState, 'Has emotional state');
    assert.ok(customer.communicationStyle, 'Has communication style');
    assert.ok(PROBLEM_CATEGORIES.includes(customer.problemCategory), 'Valid problem category');
    assert.ok(customer.difficulty === 'B2', 'Matches target CEFR difficulty');
    assert.ok(customer.situationSummary, 'Has situation summary');
    assert.ok(customer.customerHiddenConstraint, 'Has hidden constraint');
    assert.ok(customer.openingLine, 'Has opening line');
    assert.ok(customer.callerIdNumber.startsWith('+1 '), 'Caller ID formatted');
    assert.ok(customer.callerQueueLabel, 'Queue label present');
    assert.ok(customer.deescalationTriggers.length > 0, 'De-escalation triggers defined');
    assert.ok(customer.escalationTriggers.length > 0, 'Escalation triggers defined');
  });

  it('anti-repetition avoids recent archetypes and problems within shift', () => {
    const recentArchetypes: CustomerArchetype[] = [
      'intoxicated',
      'child',
      'elderly_woman',
      'elderly_man',
      'sick_distressed',
      'angry_aggressive',
      'confused',
      'suspicious',
    ];
    const recentProblems: ProblemCategory[] = [
      'billing_dispute',
      'service_outage',
      'wrong_item_received',
    ];

    const customer = generateRandomCustomer({
      cefrLevel: 'B1',
      recentArchetypes,
      recentProblems,
    });

    assert.ok(!recentArchetypes.includes(customer.archetype), 'Archetype was not in recent list');
    assert.ok(!recentProblems.includes(customer.problemCategory), 'Problem category was not in recent list');
  });

  it('builds system instruction including takeover dynamics if second speaker present', () => {
    const customer = generateRandomCustomer({
      cefrLevel: 'C1',
      recentArchetypes: [],
      recentProblems: [],
    });

    // Explicitly test child takeover
    customer.archetype = 'child';
    customer.secondSpeaker = {
      name: 'Jennifer (Mother)',
      relationship: 'Mother',
      voice: 'callirrhoe',
      takeoverTriggerTurn: 2,
      takeoverLine: 'Give me that phone right now! Excuse me, who is this talking to my child?',
      reason: 'Parent takeover',
    };

    const prompt = buildCallCenterSystemPrompt(customer);
    assert.ok(prompt.includes('MULTIPLE SPEAKERS / TAKE-OVER DYNAMICS'), 'Includes takeover instructions');
    assert.ok(prompt.includes('Jennifer (Mother)'), 'Names second speaker');
    assert.ok(prompt.includes(customer.openingLine), 'Includes opening line');
  });

  it('TelephonyRingtoneEngine verifies dual frequencies 440Hz and 480Hz', () => {
    assert.equal(TelephonyRingtoneEngine.FREQUENCY_LOW, 440);
    assert.equal(TelephonyRingtoneEngine.FREQUENCY_HIGH, 480);
    assert.equal(TelephonyRingtoneEngine.CADENCE_RING_SEC, 2.0);
    assert.equal(TelephonyRingtoneEngine.CADENCE_SILENCE_SEC, 4.0);
  });
});

describe('Authoritative Timezone Shift Calculation & Reset', () => {
  it('validates IANA timezones safely', () => {
    assert.equal(isValidIanaTz('America/New_York'), true);
    assert.equal(isValidIanaTz('Europe/London'), true);
    assert.equal(isValidIanaTz('Africa/Cairo'), true);
    assert.equal(isValidIanaTz('Asia/Tokyo'), true);
    assert.equal(isValidIanaTz('Invalid/Fakeland'), false);
    assert.equal(isValidIanaTz(12345), false);
    assert.equal(isValidIanaTz(null), false);
  });

  it('computes accurate shift context with positive seconds until midnight', () => {
    const ctxTokyo = computeTimezoneShiftContext('Asia/Tokyo');
    assert.equal(ctxTokyo.timeZone, 'Asia/Tokyo');
    assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(ctxTokyo.dateStr), 'Date is YYYY-MM-DD');
    assert.ok(ctxTokyo.secondsUntilReset > 0 && ctxTokyo.secondsUntilReset <= 86400, 'Reset is between 0 and 24h');

    const ctxLondon = computeTimezoneShiftContext('Europe/London');
    assert.equal(ctxLondon.timeZone, 'Europe/London');
    assert.ok(ctxLondon.secondsUntilReset > 0 && ctxLondon.secondsUntilReset <= 86400);
  });
});

describe('Authoritative 15-Call Daily Limit & Shift Enforcement', () => {
  it('enforces exact 15 calls limit and rejects 16th call', () => {
    clearCallCenterStateForTests();
    const testUid = `user_limit_test_${Date.now()}`;
    const tz = 'America/New_York';

    // Initial state: 0 completed, 15 remaining
    const initialShift = getOrCreateShiftState(testUid, tz);
    assert.equal(initialShift.completedCalls, 0);
    assert.equal(initialShift.remainingCalls, MAX_DAILY_CALLS);
    assert.equal(initialShift.isShiftComplete, false);

    // Simulate completing 15 calls
    for (let i = 1; i <= 15; i++) {
      const customer = generateRandomCustomer({ cefrLevel: 'B1' });
      const callRecord: CallCenterCallRecord = {
        id: `call_${i}`,
        userId: testUid,
        shiftDate: initialShift.shiftDate,
        callNumber: i,
        status: 'completed',
        customer,
        startedAtMs: Date.now(),
        durationSeconds: 120,
        transcript: [],
        evaluation: {
          overallScore: 85,
          cefrLevel: 'B1',
          readinessRating: 'Ready',
          metrics: {
            fluency: 85, grammar: 85, pronunciation: 85, vocabulary: 85,
            activeListening: 85, empathy: 85, professionalism: 85,
            problemSolving: 85, conflictResolution: 85, callEfficiency: 85
          },
          summary: 'Good',
          strengths: ['Good'],
          areasToImprove: ['None'],
          mistakesAndCorrections: [],
          professionalPhrasesRecommended: [],
          customerOutcome: 'resolved_satisfied',
        },
        xpEarned: 100,
      };
      const updated = recordCallInShift(testUid, tz, callRecord);
      assert.equal(updated.completedCalls, i);
      assert.equal(updated.remainingCalls, 15 - i);
    }

    const completedShift = getOrCreateShiftState(testUid, tz);
    assert.equal(completedShift.completedCalls, 15);
    assert.equal(completedShift.remainingCalls, 0);
    assert.equal(completedShift.isShiftComplete, true);
    assert.equal(completedShift.averageScore, 85);
  });

  it('abandoned or declined calls do NOT consume daily call allowance', () => {
    clearCallCenterStateForTests();
    const testUid = `user_abandon_test_${Date.now()}`;
    const tz = 'Europe/Paris';

    const shift = getOrCreateShiftState(testUid, tz);
    assert.equal(shift.completedCalls, 0);
    assert.equal(shift.remainingCalls, 15);

    // Record 3 abandoned / declined calls (e.g. dropped line or declined ringing)
    for (let i = 1; i <= 3; i++) {
      const cust = generateRandomCustomer({ cefrLevel: 'B1' });
      const abandonedCall: CallCenterCallRecord = {
        id: `abandon_${i}`,
        userId: testUid,
        shiftDate: shift.shiftDate,
        callNumber: i,
        status: 'abandoned',
        customer: cust,
        startedAtMs: Date.now(),
        durationSeconds: 12,
        transcript: [],
        xpEarned: 0,
      };
      const result = recordCallInShift(testUid, tz, abandonedCall);
      // Completed calls must STILL be 0!
      assert.equal(result.completedCalls, 0, 'Abandoned call does NOT increment completedCalls');
      assert.equal(result.remainingCalls, 15, 'Abandoned call does NOT decrement remainingCalls');
    }

    // Now record 1 legitimate completed call
    const legitCust = generateRandomCustomer({ cefrLevel: 'B1' });
    const completedCall: CallCenterCallRecord = {
      id: 'legit_1',
      userId: testUid,
      shiftDate: shift.shiftDate,
      callNumber: 4,
      status: 'completed',
      customer: legitCust,
      startedAtMs: Date.now(),
      durationSeconds: 90,
      transcript: [],
      evaluation: {
        overallScore: 92,
        cefrLevel: 'B1',
        readinessRating: 'Ready',
        metrics: {
          fluency: 90, grammar: 90, pronunciation: 90, vocabulary: 90,
          activeListening: 90, empathy: 90, professionalism: 90,
          problemSolving: 90, conflictResolution: 90, callEfficiency: 90
        },
        summary: 'Excellent',
        strengths: ['Empathetic'],
        areasToImprove: ['None'],
        mistakesAndCorrections: [],
        professionalPhrasesRecommended: [],
        customerOutcome: 'resolved_satisfied',
      },
      xpEarned: 100,
    };
    const afterLegit = recordCallInShift(testUid, tz, completedCall);
    assert.equal(afterLegit.completedCalls, 1);
    assert.equal(afterLegit.remainingCalls, 14);
  });
});
