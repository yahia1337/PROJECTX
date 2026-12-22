import { addDoc, collection, serverTimestamp } from 'firebase/firestore';
import { auth, db } from './firebase';

export async function logAiUsage(
  feature:
    | 'coach_live'
    | 'coach_chat'
    | 'coach_summary'
    | 'coach_tts'
    | 'coach_transcribe'
    | 'writing_review'
    | 'quiz_gen'
    | 'ielts_speaking'
    | 'ielts_writing'
    | 'ielts_listening'
    | 'ielts_explain',
  model: string,
  estimatedTokens: number
): Promise<void> {
  const user = auth.currentUser;
  if (!user || !user.emailVerified) return;
  try {
    await addDoc(collection(db, 'aiUsageLogs'), {
      userId: user.uid,
      feature,
      model: model.slice(0, 60),
      estimatedTokens: Math.max(1, Math.min(200000, Math.round(estimatedTokens || 100))),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    // Non-critical telemetry failure should never interrupt learner UX
    console.warn('AI usage log skipped:', err);
  }
}
