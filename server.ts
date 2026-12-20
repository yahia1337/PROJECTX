import 'dotenv/config';
import express from "express";
import type { Request, Response } from "express";
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const isProduction = process.env.NODE_ENV === 'production';

// Shared Gemini client using Interactions API
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

// Dedicated audio client (v1beta required for gemini-3.8-flash-lite-tts & gemini-3.5-transcribe)
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const ALLOWED_CEFR = new Set(['A1', 'A2', 'B1', 'B2', 'C1']);
const ALLOWED_VOICES = new Set(['Kore', 'Puck', 'Zephyr', 'Charon', 'Fenrir']);

function sanitizeString(input: unknown, maxLen: number): string {
  if (typeof input !== 'string') return '';
  return input.trim().slice(0, maxLen);
}

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

function extractGeminiError(err: unknown): { status: number; message: string } {
  const msg = err instanceof Error ? err.message : String(err);
  if (msg.includes('API_KEY_INVALID') || msg.includes('PERMISSION_DENIED') || msg.includes('403')) {
    return {
      status: 403,
      message: 'Gemini API access denied. Please verify your API key in the Settings > Secrets panel.',
    };
  }
  if (msg.includes('RESOURCE_EXHAUSTED') || msg.includes('429')) {
    return {
      status: 429,
      message: 'AI usage limit reached. Please wait a moment and try again.',
    };
  }
  if (!process.env.GEMINI_API_KEY) {
    return {
      status: 503,
      message: 'GEMINI_API_KEY is not configured on the server. Please add it in Settings > Secrets.',
    };
  }
  return {
    status: 500,
    message: msg.length > 260 ? msg.slice(0, 260) : msg || 'Unexpected AI service error.',
  };
}

function ensureApiKey(res: Response): boolean {
  if (!process.env.GEMINI_API_KEY) {
    res.status(503).json({
      error: 'GEMINI_API_KEY is not configured on the server. Please add it in Settings > Secrets.',
    });
    return false;
  }
  return true;
}

const app = express();
app.use(express.json({ limit: '10mb' }));

// Health check
app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ ok: true, aiConfigured: Boolean(process.env.GEMINI_API_KEY) });
});

// 1. AI Speaking Coach Chat Turn
app.post('/api/coach/chat', async (req: Request, res: Response) => {
  if (!ensureApiKey(res)) return;

  try {
    const coachName = sanitizeString(req.body?.coachName, 40) || 'Elena';
    const coachPersona = sanitizeString(req.body?.coachPersona, 300) || 'Warm, natural English conversation partner.';
    const scenarioTitle = sanitizeString(req.body?.scenarioTitle, 100) || 'Everyday Conversation';
    const scenarioPrompt = sanitizeString(req.body?.scenarioPrompt, 400) || 'Have a realistic everyday dialogue.';
    const rawLevel = sanitizeString(req.body?.cefrLevel, 4).toUpperCase();
    const cefrLevel = ALLOWED_CEFR.has(rawLevel) ? rawLevel : 'B1';
    const userMessage = sanitizeString(req.body?.userMessage, 1200);
    const rawMessages = Array.isArray(req.body?.messages) ? req.body.messages.slice(-16) : [];

    if (!userMessage) {
      res.status(400).json({ error: 'Please provide a message to send to your coach.' });
      return;
    }

    const transcript = rawMessages
      .filter((m: unknown) => m && typeof m === 'object')
      .map((m: { role?: string; text?: string }) => {
        const speaker = m.role === 'assistant' ? coachName : 'Learner';
        return `${speaker}: ${sanitizeString(m.text, 600)}`;
      })
      .join('\n');

    const systemInstruction = `You are ${coachName}, a natural, empathetic human English conversation partner inside Fluentra.
Persona: ${coachPersona}
Scenario: ${scenarioTitle} — ${scenarioPrompt}
Target CEFR level for the learner: ${cefrLevel}.

Guidelines:
- Keep your conversational reply authentic, warm, and concise (2 to 4 sentences max). Match vocabulary and idiom complexity strictly to ${cefrLevel}.
- Ask one natural follow-up question to keep the dialogue flowing smoothly.
- Never sound like a robotic textbook or list grammar rules inside your spoken "reply".
- Separately evaluate ONLY the learner's latest message for grammar/phrasing corrections, up to 2 useful vocabulary upgrades tailored to ${cefrLevel}, one brief pronunciation/rhythm tip (stress, intonation, or tricky sounds relevant to what they said), and a grammar score from 0 to 100.
- If the learner's sentence is already natural and accurate, return an empty corrections array and give a high grammarScore (92-100).`;

    const promptInput = transcript
      ? `Conversation so far:\n${transcript}\n\nLearner's latest message: "${userMessage}"\n\nRespond strictly in the requested JSON schema.`
      : `The learner just started the scenario "${scenarioTitle}" by saying: "${userMessage}"\n\nRespond strictly in the requested JSON schema.`;

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: promptInput,
      system_instruction: systemInstruction,
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            reply: { type: 'string' },
            corrections: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  original: { type: 'string' },
                  corrected: { type: 'string' },
                  explanation: { type: 'string' },
                },
                required: ['original', 'corrected', 'explanation'],
              },
            },
            vocabularySuggestions: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  word: { type: 'string' },
                  meaning: { type: 'string' },
                  example: { type: 'string' },
                },
                required: ['word', 'meaning', 'example'],
              },
            },
            pronunciationTip: { type: 'string' },
            grammarScore: { type: 'integer' },
            fluencyNote: { type: 'string' },
          },
          required: [
            'reply',
            'corrections',
            'vocabularySuggestions',
            'pronunciationTip',
            'grammarScore',
            'fluencyNote',
          ],
        },
      },
    });

    const rawText = interaction.output_text?.trim() || '{}';
    const parsed = JSON.parse(rawText);

    res.json({
      reply: String(parsed.reply || ''),
      corrections: Array.isArray(parsed.corrections) ? parsed.corrections.slice(0, 4) : [],
      vocabularySuggestions: Array.isArray(parsed.vocabularySuggestions)
        ? parsed.vocabularySuggestions.slice(0, 3)
        : [],
      pronunciationTip: String(parsed.pronunciationTip || ''),
      grammarScore: Math.max(0, Math.min(100, Number(parsed.grammarScore ?? 88))),
      fluencyNote: String(parsed.fluencyNote || ''),
      usage: {
        model: 'gemini-helium',
        estimatedTokens: estimateTokens(systemInstruction + promptInput + rawText),
      },
    });
  } catch (err) {
    const info = extractGeminiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

// 2. AI Speaking Coach Session Summary
app.post('/api/coach/summary', async (req: Request, res: Response) => {
  if (!ensureApiKey(res)) return;

  try {
    const scenarioTitle = sanitizeString(req.body?.scenarioTitle, 100) || 'Conversation Practice';
    const rawLevel = sanitizeString(req.body?.cefrLevel, 4).toUpperCase();
    const cefrLevel = ALLOWED_CEFR.has(rawLevel) ? rawLevel : 'B1';
    const rawMessages = Array.isArray(req.body?.messages) ? req.body.messages.slice(-40) : [];

    if (rawMessages.length < 2) {
      res.status(400).json({ error: 'Have at least one exchange before generating a session summary.' });
      return;
    }

    const transcript = rawMessages
      .filter((m: unknown) => m && typeof m === 'object')
      .map((m: { role?: string; text?: string }) =>
        `${m.role === 'assistant' ? 'Coach' : 'Learner'}: ${sanitizeString(m.text, 600)}`
      )
      .join('\n');

    const promptInput = `Analyze this English conversation practice session at CEFR level ${cefrLevel} (Scenario: ${scenarioTitle}).

Transcript:
${transcript}

Provide an honest, constructive coaching summary strictly matching the JSON schema.`;

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: promptInput,
      system_instruction:
        'You are an experienced CEFR English speaking examiner and supportive coach. Be specific, cite patterns from the transcript, and keep feedback encouraging and actionable.',
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            overallScore: { type: 'integer' },
            grammarAccuracy: { type: 'integer' },
            vocabularyRange: { type: 'string' },
            summary: { type: 'string' },
            strengths: { type: 'array', items: { type: 'string' } },
            focusAreas: { type: 'array', items: { type: 'string' } },
            recommendedNextTopic: { type: 'string' },
          },
          required: [
            'overallScore',
            'grammarAccuracy',
            'vocabularyRange',
            'summary',
            'strengths',
            'focusAreas',
            'recommendedNextTopic',
          ],
        },
      },
    });

    const rawText = interaction.output_text?.trim() || '{}';
    const parsed = JSON.parse(rawText);

    res.json({
      overallScore: Math.max(0, Math.min(100, Number(parsed.overallScore ?? 82))),
      grammarAccuracy: Math.max(0, Math.min(100, Number(parsed.grammarAccuracy ?? 84))),
      vocabularyRange: String(parsed.vocabularyRange || `${cefrLevel} functional range`),
      summary: String(parsed.summary || ''),
      strengths: Array.isArray(parsed.strengths) ? parsed.strengths.slice(0, 4) : [],
      focusAreas: Array.isArray(parsed.focusAreas) ? parsed.focusAreas.slice(0, 4) : [],
      recommendedNextTopic: String(parsed.recommendedNextTopic || ''),
      usage: {
        model: 'gemini-helium',
        estimatedTokens: estimateTokens(promptInput + rawText),
      },
    });
  } catch (err) {
    const info = extractGeminiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

// 3. Text-to-Speech via gemini-3.8-flash-lite-tts (v1beta)
app.post('/api/coach/tts', async (req: Request, res: Response) => {
  if (!ensureApiKey(res)) return;

  try {
    const text = sanitizeString(req.body?.text, 800);
    const requestedVoice = sanitizeString(req.body?.voice, 20) || 'Kore';
    const voice = ALLOWED_VOICES.has(requestedVoice) ? requestedVoice : 'Kore';
    const style = sanitizeString(req.body?.style, 120) || 'Warm, natural, articulate English conversation coach';

    if (!text) {
      res.status(400).json({ error: 'Text is required for speech synthesis.' });
      return;
    }

    const interaction = await audioAi.interactions.create({
      model: 'gemini-3.8-flash-lite-tts',
      input: [
        {
          type: 'text',
          text,
          annotations: [{ type: 'speech_metadata', style }],
        },
      ],
      response_format: { type: 'audio' },
      generation_config: {
        speech_config: [{ language: 'en-US', voice }],
      },
      store: false,
    });

    const audio = interaction.output_audio;
    if (!audio?.data) {
      res.status(502).json({ error: 'Speech model returned no audio data.' });
      return;
    }

    res.json({
      audioBase64: audio.data,
      mimeType: 'audio/wav',
      usage: {
        model: 'gemini-3.8-flash-lite-tts',
        estimatedTokens: estimateTokens(text) + 40,
      },
    });
  } catch (err) {
    const info = extractGeminiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

// 4. Audio Transcription via gemini-3.5-transcribe (v1beta)
app.post('/api/coach/transcribe', async (req: Request, res: Response) => {
  if (!ensureApiKey(res)) return;

  try {
    const audioBase64 = typeof req.body?.audioBase64 === 'string' ? req.body.audioBase64 : '';
    const mimeType = sanitizeString(req.body?.mimeType, 40) || 'audio/webm';

    if (!audioBase64 || audioBase64.length > 7_000_000) {
      res.status(400).json({ error: 'Invalid or oversized audio payload.' });
      return;
    }

    const interaction = await audioAi.interactions.create({
      model: 'gemini-3.5-transcribe',
      input: [
        {
          type: 'audio',
          data: audioBase64,
          mime_type: mimeType,
        },
        {
          type: 'text',
          text: 'Transcribe the spoken English accurately without commentary. Return only the transcribed words.',
        },
      ],
      store: false,
    });

    const transcript = (interaction.output_text || '').trim();
    res.json({
      transcript,
      usage: {
        model: 'gemini-3.5-transcribe',
        estimatedTokens: 120,
      },
    });
  } catch (err) {
    const info = extractGeminiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

// 5. AI Writing Evaluation
app.post('/api/writing/review', async (req: Request, res: Response) => {
  if (!ensureApiKey(res)) return;

  try {
    const promptTitle = sanitizeString(req.body?.promptTitle, 140) || 'Writing Practice';
    const rawLevel = sanitizeString(req.body?.cefrLevel, 4).toUpperCase();
    const cefrLevel = ALLOWED_CEFR.has(rawLevel) ? rawLevel : 'B1';
    const content = sanitizeString(req.body?.content, 5000);

    if (content.length < 20) {
      res.status(400).json({ error: 'Please write at least 20 characters for an accurate review.' });
      return;
    }

    const promptInput = `Evaluate this student writing submission for the prompt "${promptTitle}" (target CEFR level: ${cefrLevel}):

"""
${content}
"""

Return structured JSON feedback with realistic CEFR-calibrated scoring.`;

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: promptInput,
      system_instruction:
        'You are a supportive CEFR English writing evaluator. Give clear, specific grammar fixes, stronger vocabulary choices, coherence advice, and a polished version matching the target level.',
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            score: { type: 'integer' },
            cefrEstimate: { type: 'string' },
            summary: { type: 'string' },
            grammarIssues: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  original: { type: 'string' },
                  suggested: { type: 'string' },
                  reason: { type: 'string' },
                },
                required: ['original', 'suggested', 'reason'],
              },
            },
            vocabularyUpgrades: { type: 'array', items: { type: 'string' } },
            rewrittenSample: { type: 'string' },
          },
          required: ['score', 'cefrEstimate', 'summary', 'grammarIssues', 'vocabularyUpgrades', 'rewrittenSample'],
        },
      },
    });

    const rawText = interaction.output_text?.trim() || '{}';
    const parsed = JSON.parse(rawText);

    res.json({
      score: Math.max(0, Math.min(100, Number(parsed.score ?? 80))),
      cefrEstimate: String(parsed.cefrEstimate || cefrLevel),
      summary: String(parsed.summary || ''),
      grammarIssues: Array.isArray(parsed.grammarIssues) ? parsed.grammarIssues.slice(0, 6) : [],
      vocabularyUpgrades: Array.isArray(parsed.vocabularyUpgrades) ? parsed.vocabularyUpgrades.slice(0, 6) : [],
      rewrittenSample: String(parsed.rewrittenSample || ''),
      usage: {
        model: 'gemini-helium',
        estimatedTokens: estimateTokens(promptInput + rawText),
      },
    });
  } catch (err) {
    const info = extractGeminiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

// 6. AI Quiz Draft Generator for Teachers
app.post('/api/lessons/generate-quiz', async (req: Request, res: Response) => {
  if (!ensureApiKey(res)) return;

  try {
    const topic = sanitizeString(req.body?.topic, 140);
    const category = sanitizeString(req.body?.category, 40) || 'Grammar';
    const rawLevel = sanitizeString(req.body?.cefrLevel, 4).toUpperCase();
    const cefrLevel = ALLOWED_CEFR.has(rawLevel) ? rawLevel : 'B1';

    if (!topic) {
      res.status(400).json({ error: 'Topic is required to generate quiz questions.' });
      return;
    }

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      input: `Create 3 high-quality multiple-choice English quiz questions for CEFR ${cefrLevel} learners focused on "${topic}" (category: ${category}). Each question must have 4 options, 1 correct index (0-3), and a brief explanation.`,
      system_instruction:
        'You are a senior English curriculum designer. Write clear, unambiguous multiple-choice questions calibrated strictly to the requested CEFR level.',
      store: false,
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            questions: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  question: { type: 'string' },
                  options: { type: 'array', items: { type: 'string' } },
                  correctIndex: { type: 'integer' },
                  explanation: { type: 'string' },
                },
                required: ['question', 'options', 'correctIndex', 'explanation'],
              },
            },
          },
          required: ['questions'],
        },
      },
    });

    const rawText = interaction.output_text?.trim() || '{"questions":[]}';
    const parsed = JSON.parse(rawText);

    res.json({
      questions: Array.isArray(parsed.questions) ? parsed.questions.slice(0, 5) : [],
      usage: {
        model: 'gemini-helium',
        estimatedTokens: estimateTokens(topic + rawText),
      },
    });
  } catch (err) {
    const info = extractGeminiError(err);
    res.status(info.status).json({ error: info.message });
  }
});

// Mount Vite in dev or static dist in production
async function startServer() {
  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Fluentra server running on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start Fluentra server:', err);
  process.exit(1);
});
