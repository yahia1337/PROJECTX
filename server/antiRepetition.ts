import { randomInt, randomUUID } from 'node:crypto';

export type AgentNoveltyKind = 'conversation' | 'interview' | 'ielts' | 'call_center' | 'quiz';

interface ScopeMemory {
  recentLines: string[];
  recentFingerprints: Set<string>;
  recentAngles: string[];
  updatedAt: number;
}

const MAX_SCOPES = 500;
const MAX_LINES_PER_SCOPE = 48;
const MAX_ANGLES_PER_SCOPE = 24;
const SCOPE_TTL_MS = 24 * 60 * 60 * 1000;

const scopeStore = new Map<string, ScopeMemory>();

const ANGLE_POOLS: Record<AgentNoveltyKind, string[]> = {
  conversation: [
    'an unexpected everyday dilemma with two funny choices',
    'a tiny travel mishap or airport/transit story twist',
    'a weird food combination or coffee-habit hot take',
    'a nostalgic childhood memory or outdated technology moment',
    'a spontaneous "what if you suddenly had 48 free hours anywhere" thought',
    'an unspoken social rule people secretly find hilarious',
    'a surprising movie, song, or hobby confession',
    'a playful debate about morning people vs night owls',
    'a chaotic cooking or kitchen experiment gone sideways',
    'an imaginary time-travel postcard to your younger self',
    'a tiny daily annoyance that sparks a funny theory',
    'a dream skill you would download instantly and why',
    'a surprising cultural difference or etiquette puzzle',
    'a rainy-day vs sunny-day mood shift observation',
    'a spontaneous rumor check about an overrated trend',
    'a quirky habit friends tease people about',
    'a last-minute weekend dare or road-trip detour',
    'a mysterious object someone forgot at a café table',
    'a funny misunderstanding caused by texting without tone',
    'a prediction about one everyday thing that disappears in 10 years',
    'a small act of kindness from a stranger that changed a whole day',
    'a weird coincidence you still think about',
    'a wildly unrealistic dream job for just one week',
    'a tiny victory that felt way bigger than it should have',
  ],
  interview: [
    'an unexpected trade-off where neither choice was perfect',
    'a behind-the-scenes mistake that quietly taught a major lesson',
    'a moment someone disagreed with your gut instinct',
    'a constraint where you had less than half the time or info you wanted',
    'a detail on the team dynamic that outsiders rarely notice',
    'a habit or blind spot a close teammate would tease you about',
    'a snap decision made with incomplete data in real time',
    'a time you simplified something others kept overcomplicating',
    'an awkward conversation you chose to have directly instead of dodging',
    'a small signal that tells you a project is quietly drifting off track',
    'a moment you changed your mind mid-discussion after hearing one sentence',
    'what actually drains your focus fastest vs what energizes you',
    'a time you had to explain a messy problem in plain everyday words',
    'a moment you said no to protect quality or trust',
    'how you handle the first 15 minutes of a chaotic morning',
    'a rule or process you broke or rewrote because it stopped helping',
    'a piece of feedback that stung at first but turned out dead right',
    'a situation where listening beat talking by a mile',
    'a surprise curveball thrown by a customer, client, or stakeholder',
    'one thing you would redesign on day one in a fast-moving team',
    'a time you noticed something small before anyone else caught it',
    'a moment where honesty risked short-term comfort for long-term trust',
    'the weirdest or trickiest problem you genuinely enjoyed untangling',
    'what makes someone instantly trustworthy to work alongside',
  ],
  ielts: [
    'long-term generational shifts in how people judge success',
    'the subtle gap between convenience and genuine happiness',
    'how architecture or city design quietly shapes daily mood',
    'whether preserving traditions slows down or grounds innovation',
    'the unintended side effects of always-on digital communication',
    'how personal memory differs from recorded photos and videos',
    'the balance between individual freedom and community responsibility',
    'why certain everyday skills disappear across two decades',
    'how travel changes perception versus reinforcing stereotypes',
    'the psychology behind why people value scarce experiences',
    'how local neighborhoods adapt when remote work takes over',
    'whether curiosity matters more than structured discipline',
    'the changing role of public libraries, parks, and shared spaces',
    'how sleep, pace of life, and climate influence creativity',
    'the trade-off between specialization and broad adaptability',
    'how small habits compound differently for teams versus individuals',
    'why handmade crafts still attract people in an automated era',
    'how language itself shifts when communities move online',
    'whether childhood boredom helped imagination more than constant entertainment',
    'how trust in everyday institutions evolves over time',
  ],
  call_center: [
    'open mid-sigh after waiting on hold while trying to juggle something else',
    'open bluntly right in the middle of explaining what just went wrong',
    'open slightly out of breath, confused about which department they even reached',
    'open half-relieved a human finally picked up, immediately naming the snag',
    'open skeptical after already calling earlier and getting bounced around',
    'open distracted by background noise, apologizing then rushing into the issue',
    'open calm on the surface but clearly running out of patience',
    'open bewildered by an unexpected text/email alert that triggered the call',
    'open urgently worried about a deadline happening later today',
    'open polite and hesitant, unsure if they clicked the wrong option',
    'open frustrated by repeating the same details to automated menus',
    'open startled by a sudden charge, lockout, or delivery twist',
  ],
  quiz: [
    'everyday workplace messaging and subtle tone shifts',
    'travel, airports, hotels, and unplanned detours',
    'casual café, restaurant, and social invitations',
    'tech troubleshooting and clear polite explanations',
    'storytelling connectors, tense shifts, and natural reactions',
    'friendly disagreements, hedging, and diplomacy',
    'shopping, returns, negotiations, and customer care',
    'health, routines, sleep, and lifestyle idioms',
    'creative hobbies, music, cinema, and vivid adjectives',
    'money, budgeting, subscriptions, and everyday math phrasing',
  ],
};

function normalizeFingerprint(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 140);
}

function pruneOldScopes(now: number): void {
  if (scopeStore.size < MAX_SCOPES) return;
  for (const [k, v] of scopeStore.entries()) {
    if (now - v.updatedAt > SCOPE_TTL_MS) {
      scopeStore.delete(k);
    }
  }
  while (scopeStore.size >= MAX_SCOPES) {
    const oldestKey = scopeStore.keys().next().value;
    if (!oldestKey) break;
    scopeStore.delete(oldestKey);
  }
}

function getOrCreateScope(scope: string): ScopeMemory {
  const now = Date.now();
  const safeScope = (scope || 'global').slice(0, 120);
  const existing = scopeStore.get(safeScope);
  if (existing && now - existing.updatedAt <= SCOPE_TTL_MS) {
    existing.updatedAt = now;
    return existing;
  }
  pruneOldScopes(now);
  const created: ScopeMemory = {
    recentLines: [],
    recentFingerprints: new Set<string>(),
    recentAngles: [],
    updatedAt: now,
  };
  scopeStore.set(safeScope, created);
  return created;
}

export function recordAskedLine(scope: string, line: string): void {
  const cleaned = (line || '').replace(/\s+/g, ' ').trim().slice(0, 220);
  if (cleaned.length < 6) return;
  const fp = normalizeFingerprint(cleaned);
  if (!fp) return;

  const mem = getOrCreateScope(scope);
  if (mem.recentFingerprints.has(fp)) return;
  mem.recentLines.push(cleaned);
  mem.recentFingerprints.add(fp);
  while (mem.recentLines.length > MAX_LINES_PER_SCOPE) {
    const dropped = mem.recentLines.shift();
    if (dropped) {
      mem.recentFingerprints.delete(normalizeFingerprint(dropped));
    }
  }
  mem.updatedAt = Date.now();
}

export function getRecentLines(scope: string, limit = 16): string[] {
  const mem = getOrCreateScope(scope);
  return mem.recentLines.slice(-Math.max(1, limit));
}

export function pickFreshAngle(scope: string, kind: AgentNoveltyKind): string {
  const pool = ANGLE_POOLS[kind] || ANGLE_POOLS.conversation;
  const mem = getOrCreateScope(scope);
  const available = pool.filter((a) => !mem.recentAngles.includes(a));
  const candidates = available.length > 0 ? available : pool;
  const chosen = candidates[randomInt(0, candidates.length)];
  mem.recentAngles.push(chosen);
  while (mem.recentAngles.length > Math.min(MAX_ANGLES_PER_SCOPE, Math.max(4, pool.length - 2))) {
    mem.recentAngles.shift();
  }
  mem.updatedAt = Date.now();
  return chosen;
}

export function buildInfiniteNoveltyDirective(
  scope: string,
  kind: AgentNoveltyKind,
  extraSessionLines: string[] = []
): string {
  const angle = pickFreshAngle(scope, kind);
  const nonce = randomUUID().slice(0, 8);
  const seenSet = new Set<string>();
  const combined: string[] = [];

  for (const raw of [...getRecentLines(scope, 14), ...extraSessionLines.slice(-14)]) {
    const cleaned = (raw || '').replace(/\s+/g, ' ').trim().slice(0, 180);
    if (cleaned.length < 6) continue;
    const fp = normalizeFingerprint(cleaned);
    if (!fp || seenSet.has(fp)) continue;
    seenSet.add(fp);
    combined.push(cleaned);
  }

  const bannedBlock = combined.length
    ? `ALREADY USED — STRICTLY FORBIDDEN TO REPEAT, PARAPHRASE, OR RECYCLE:\n${combined
        .slice(-18)
        .map((line, i) => `${i + 1}. "${line}"`)
        .join('\n')}`
    : 'No earlier lines recorded yet — invent a completely original opening from scratch.';

  return `INFINITE NOVELTY & ANTI-REPETITION RULE (MANDATORY · seed=${nonce}):
- Fresh angle seed for THIS exact turn: ${angle}.
- NEVER repeat the same opening greeting, sentence structure, joke, scenario hook, complaint wording, or question — not from this conversation AND not from previous sessions!
- Even if a canned prompt or template was provided earlier, rewrite it into something totally fresh and unscripted — never read canned lines verbatim.
- You are an INFINITE, never-ending question generator: keep inventing brand-new, unexpected, genuinely curious follow-up questions forever. Never loop, never recycle, never run out of fresh directions.
${bannedBlock}`;
}
