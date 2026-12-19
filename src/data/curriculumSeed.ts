import { LessonItem } from '../types/fluentra';

export const STARTER_CURRICULUM: Omit<LessonItem, 'createdAt' | 'updatedAt'>[] = [
  {
    id: 'a1-first-impressions',
    title: 'Confident Introductions & Greetings',
    description: 'Master natural greetings, talking about where you are from, and polite follow-up questions.',
    cefrLevel: 'A1',
    category: 'Speaking',
    durationMinutes: 12,
    difficultyOrder: 1,
    xpReward: 60,
    status: 'published',
    authorId: 'system',
    objectives: [
      'Introduce yourself in formal and casual settings',
      'Ask and answer basic questions about nationality and work',
      'Use warm closing phrases naturally',
    ],
    contentMarkdown: `## Natural First Impressions

When meeting someone for the first time in English, tone matters as much as grammar.

### Core Phrases
- **Casual:** "Hi, I'm Sofia. Nice to meet you — what brings you here today?"
- **Professional:** "Good morning, I'm David. I work in product design based in Madrid."
- **Keeping it going:** "Oh, really? How long have you been doing that?"

### Practice Tip
Link **"Nice to meet you"** smoothly so it sounds like one gentle rhythm rather than four separate words. Try recording yourself once and listening back.`,
    quizQuestions: [
      {
        question: 'Which response sounds most natural after someone says "Nice to meet you"?',
        options: ['I am agree.', 'Nice to meet you too!', 'Yes, goodbye.', 'How old are you?'],
        correctIndex: 1,
        explanation: '"Nice to meet you too!" is the standard warm reply when introduced to someone.',
      },
      {
        question: 'Choose the best sentence to tell someone about your city:',
        options: ["I'm coming from Lisbon.", "I'm from Lisbon.", 'I from Lisbon.', 'Me Lisbon is from.'],
        correctIndex: 1,
        explanation: 'Use "I\'m from + city" to express your origin naturally.',
      },
    ],
  },
  {
    id: 'a2-past-stories',
    title: 'Telling Stories with Past Simple',
    description: 'Connect past events smoothly using regular/irregular verbs and natural time markers.',
    cefrLevel: 'A2',
    category: 'Grammar',
    durationMinutes: 15,
    difficultyOrder: 2,
    xpReward: 75,
    status: 'published',
    authorId: 'system',
    objectives: [
      'Distinguish regular (-ed) and common irregular verbs',
      'Sequence events with "then", "after that", and "by the end of the day"',
      'React naturally to a friend’s story',
    ],
    contentMarkdown: `## Sequencing Real Stories

Strong A2 speakers move past short bullet-point sentences by linking events together.

### Time Markers
1. **First**, we took the early train to the coast.
2. **After that**, we walked along the harbor and grabbed coffee.
3. **Suddenly**, it started raining, so we found a small bookshop.
4. **In the end**, it became the best part of the trip.

### High-Frequency Irregulars
- go → **went** · see → **saw** · buy → **bought** · take → **took** · catch → **caught**`,
    quizQuestions: [
      {
        question: 'Complete the sentence: "Last Saturday, we _____ a wonderful little cafe near the river."',
        options: ['find', 'founded', 'found', 'finding'],
        correctIndex: 2,
        explanation: 'The past simple of "find" is "found" ("founded" means established a company/institution).',
      },
      {
        question: 'Which marker introduces the final outcome of a story?',
        options: ['Suddenly', 'In the end', 'Before', 'Tomorrow'],
        correctIndex: 1,
        explanation: '"In the end" signals how the sequence of events concluded.',
      },
    ],
  },
  {
    id: 'b1-active-listening-work',
    title: 'Following Fast Team Meetings',
    description: 'Catch key decisions, polite disagreements, and action items in international stand-ups.',
    cefrLevel: 'B1',
    category: 'Listening',
    durationMinutes: 18,
    difficultyOrder: 3,
    xpReward: 95,
    status: 'published',
    authorId: 'system',
    objectives: [
      'Identify indirect disagreement cues in spoken English',
      'Recognize natural contractions ("we\'ll", "might\'ve", "gonna")',
      'Ask clarifying questions without sounding abrupt',
    ],
    contentMarkdown: `## Listening Between the Lines

In international workplaces, native and fluent speakers rarely say "No, that's wrong." They soften disagreement with framing phrases.

### Common Signals
- *"That's an interesting angle — my only concern is the timeline."* (Polite pushback)
- *"Just to make sure we're aligned, I'll own the first draft by Thursday."* (Action item)
- *"Could you unpack that last point a little?"* (Clarification request)

### Connected Speech Watchout
In fast speech, **"going to check"** often sounds like **"gonna check"**, and **"did you"** blends into **"didja"**. Focus on stressed content words (verbs, nouns, deadlines).`,
    quizQuestions: [
      {
        question: 'What does a colleague usually mean by "My only concern is the timeline"?',
        options: [
          'They have no concerns at all.',
          'They politely think the deadline may be too tight.',
          'They want to cancel the entire company.',
          'They are asking what time lunch starts.',
        ],
        correctIndex: 1,
        explanation: 'Phrasing pushback around a "concern" is a diplomatic way to signal a risk or disagreement.',
      },
      {
        question: 'Which phrase politely asks someone to explain an idea more clearly?',
        options: [
          'Speak better please.',
          'Could you unpack that last point?',
          'That makes zero sense.',
          'Stop talking now.',
        ],
        correctIndex: 1,
        explanation: '"Unpack" is a natural workplace verb meaning to explain details step by step.',
      },
    ],
  },
  {
    id: 'b1-connected-pronunciation',
    title: 'Word Stress & Rhythm Essentials',
    description: 'Sound clearer and more effortless by mastering sentence stress and schwa reduction.',
    cefrLevel: 'B1',
    category: 'Pronunciation',
    durationMinutes: 14,
    difficultyOrder: 4,
    xpReward: 90,
    status: 'published',
    authorId: 'system',
    objectives: [
      'Spot stressed content words versus unstressed function words',
      'Use the neutral schwa sound (/ə/) in everyday phrasing',
      'Improve intelligibility on multi-syllable words',
    ],
    contentMarkdown: `## Why Rhythm Beats Perfect Accent

English is a **stress-timed** language. Listeners rely on rhythm to process your meaning quickly.

### Stress Content Words
Say this sentence aloud, hitting only the **bold** words slightly louder and longer:
- *"I **sent** the **up**dated **deck** to the **cli**ent **yes**terday."*

Notice how **"the"** and **"to"** shrink naturally into soft /ə/ sounds (*thuh*, *tuh*).

### Common Word Stress Pairs
- **PRE**-sent (noun: a gift) vs. pre-**SENT** (verb: to show)
- **RE**-cord (noun) vs. re-**CORD** (verb)`,
    quizQuestions: [
      {
        question: 'Which syllable carries primary stress in the verb "to present"?',
        options: ['First syllable: PRE-sent', 'Second syllable: pre-SENT', 'Both equally', 'Neither'],
        correctIndex: 1,
        explanation: 'Many two-syllable noun/verb pairs stress the first syllable as a noun and the second as a verb.',
      },
      {
        question: 'Which words are usually stressed in an English sentence?',
        options: [
          'Articles and prepositions (the, to, of)',
          'Content words (main verbs, nouns, adjectives)',
          'Pronouns only',
          'Auxiliary verbs only',
        ],
        correctIndex: 1,
        explanation: 'Content words carry core meaning and anchor the rhythm of spoken English.',
      },
    ],
  },
  {
    id: 'b2-persuasive-reading',
    title: 'Dissecting Editorial Arguments',
    description: 'Read analytical essays faster by tracking thesis pivots, hedging language, and nuance.',
    cefrLevel: 'B2',
    category: 'Reading',
    durationMinutes: 20,
    difficultyOrder: 5,
    xpReward: 110,
    status: 'published',
    authorId: 'system',
    objectives: [
      'Recognize hedging verbs ("suggest", "indicate", "appear to")',
      'Spot counter-arguments introduced with "granted" or "admittedly"',
      'Infer author tone from subtle adjective choices',
    ],
    contentMarkdown: `## Reading Like an Analyst

Long-form journalism and research briefs rely on **hedging** and **concession** to build credibility.

### Mini Excerpt
> *"Granted, automated workflows save hours of routine drafting. Yet teams that confuse speed with clarity often pay the price in rework. The data appears to favor hybrid editing models where judgment stays human."*

### Structural Signals
- **Granted, ...** concedes a fair opposing point before the real thesis.
- **Yet ...** pivots sharply to the author's main claim.
- **appears to favor** signals careful evidence rather than absolute certainty.`,
    quizQuestions: [
      {
        question: 'In the excerpt, what function does the word "Granted" perform?',
        options: [
          'It rejects all evidence.',
          'It acknowledges a valid opposing point before pivoting.',
          'It introduces a humorous joke.',
          'It ends the paragraph permanently.',
        ],
        correctIndex: 1,
        explanation: '"Granted" signals concession, strengthening the writer’s credibility before presenting a counterpoint.',
      },
      {
        question: 'Why do analysts write "appears to favor" instead of "proves"?',
        options: [
          'They forgot the word "proves".',
          'To express cautious, evidence-based reasoning.',
          'Because English forbids strong verbs.',
          'To make the sentence longer.',
        ],
        correctIndex: 1,
        explanation: 'Hedging avoids overclaiming when data suggests a trend rather than an absolute law.',
      },
    ],
  },
  {
    id: 'b2-high-impact-vocabulary',
    title: 'Precision Vocabulary for Work & Tech',
    description: 'Replace vague words like "good", "fix", and "big" with sharper executive phrasing.',
    cefrLevel: 'B2',
    category: 'Vocabulary',
    durationMinutes: 16,
    difficultyOrder: 6,
    xpReward: 100,
    status: 'published',
    authorId: 'system',
    objectives: [
      'Upgrade everyday adjectives with precise collocations',
      'Use action verbs accurately in emails and updates',
      'Remember words in natural chunks, not isolated lists',
    ],
    contentMarkdown: `## Swap Vague Words for Precision

Instead of memorizing random obscure words, upgrade the phrases you already reach for every day.

| Instead of | Try | Example |
|---|---|---|
| a **big** impact | a **measurable** impact | "The redesign drove a measurable impact on retention." |
| **fix** the issue | **resolve** the bottleneck | "Engineering resolved the bottleneck before launch." |
| **make** it better | **streamline** the flow | "We streamlined onboarding from six steps to two." |
| **very** clear | **transparent** / **explicit** | "Let's be explicit about ownership this sprint." |`,
    quizQuestions: [
      {
        question: 'Which phrase is the sharpest upgrade for "We made the signup process better"?',
        options: [
          'We did good signup.',
          'We streamlined the onboarding flow.',
          'We bigged the signup.',
          'We stopped the process.',
        ],
        correctIndex: 1,
        explanation: '"Streamlined" concisely communicates making a process simpler and faster.',
      },
      {
        question: 'What is the best collocation with "bottleneck"?',
        options: ['Resolve the bottleneck', 'Drink the bottleneck', 'Listen the bottleneck', 'Laugh the bottleneck'],
        correctIndex: 0,
        explanation: 'Teams "identify", "ease", or "resolve" a bottleneck.',
      },
    ],
  },
  {
    id: 'b2-structured-writing',
    title: 'Writing Crisp Executive Summaries',
    description: 'Structure persuasive emails and memos using conclusion-first clarity.',
    cefrLevel: 'B2',
    category: 'Writing',
    durationMinutes: 20,
    difficultyOrder: 7,
    xpReward: 115,
    status: 'published',
    authorId: 'system',
    objectives: [
      'Lead with your core recommendation in sentence one',
      'Cut filler adverbs and passive padding',
      'Close with concrete owners and next dates',
    ],
    contentMarkdown: `## Bottom Line Up Front

Busy readers skim first. Put your recommendation before the backstory.

### Before
> *"I wanted to reach out because we have been looking at the metrics for a while and there were some things we thought might be worth considering for next quarter."*

### After
> *"Recommendation: Shift 20% of Q2 webinar spend to interactive workshops. Trial workshops converted twice as many attendees over the past 60 days."*

### Quick Checklist
- One concrete ask per paragraph
- Specific dates instead of "soon"
- Active verbs ("We propose", "Please confirm")`,
    quizQuestions: [
      {
        question: 'What should appear in the very first sentence of an executive summary?',
        options: [
          'Full historical background from 5 years ago',
          'The core recommendation or key takeaway',
          'An apology for sending an email',
          'Small talk about the weather',
        ],
        correctIndex: 1,
        explanation: 'Leading with the bottom line lets busy readers grasp your point immediately.',
      },
      {
        question: 'Which closing line is strongest?',
        options: [
          'Let me know whenever.',
          'Please confirm approval by Thursday at 3 PM so we can lock the schedule.',
          'Hope this finds you well soon.',
          'Maybe we can talk about it later.',
        ],
        correctIndex: 1,
        explanation: 'Concrete deadlines and clear actions prevent stalled communication.',
      },
    ],
  },
  {
    id: 'c1-modern-idioms',
    title: 'Idioms That Actually Sound Natural',
    description: 'Use subtle, contemporary idiomatic expressions without sounding forced or dated.',
    cefrLevel: 'C1',
    category: 'Idioms',
    durationMinutes: 15,
    difficultyOrder: 8,
    xpReward: 125,
    status: 'published',
    authorId: 'system',
    objectives: [
      'Use contemporary workplace and social idioms naturally',
      'Avoid overused textbook clichés',
      'Read register accurately (boardroom vs. friends)',
    ],
    contentMarkdown: `## Subtle Idiomatic Fluency

C1 fluency isn't about squeezing "raining cats and dogs" into conversation. It's about effortless, modern phrasing.

### High-Value Expressions
- **Move the needle** — create a noticeable difference.
  *"Let's prioritize features that genuinely move the needle for learners."*
- **Read between the lines** — notice what someone implies without saying directly.
- **Play it by ear** — decide as the situation unfolds instead of over-planning.
- **On the same page** — aligned in understanding.
- **Cut corners** — sacrifice quality to save time or effort.`,
    quizQuestions: [
      {
        question: 'What does "move the needle" mean in a product discussion?',
        options: [
          'Repair a sewing machine',
          'Produce a noticeable, measurable change',
          'Delay a project until next year',
          'Cancel a meeting early',
        ],
        correctIndex: 1,
        explanation: 'Think of a gauge needle moving visibly — it signals meaningful impact.',
      },
      {
        question: 'If a team decides to "play it by ear" on Friday, they will:',
        options: [
          'Strictly follow a minute-by-minute schedule',
          'Decide plans flexibly based on how things go',
          'Wear headphones all day',
          'Cancel the event permanently',
        ],
        correctIndex: 1,
        explanation: '"Play it by ear" means improvising rather than committing to a rigid plan.',
      },
    ],
  },
];
