import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';

const generatedNoteSchema = z.object({
  badge_text: z.string().min(2).max(60),
  title: z.string().min(4).max(120),
  lines: z.array(z.string().min(3).max(200)).min(4).max(6),
  caption: z.string().min(5).max(900),
});

export function formatDateInTimezone(date = new Date(), timeZone = 'Asia/Kolkata') {
  const full = new Intl.DateTimeFormat('en-US', {
    timeZone,
    month: 'long',
    day: 'numeric',
  }).format(date);

  const short = new Intl.DateTimeFormat('en-US', {
    timeZone,
    month: 'short',
    day: 'numeric',
  })
    .format(date)
    .toUpperCase();

  return { full, short };
}

function extractJsonObject(rawText) {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) {
    throw new Error('Model returned an empty response.');
  }

  // Strip accidental markdown code fences
  const withoutFences = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const start = withoutFences.indexOf('{');
  const end = withoutFences.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) {
    throw new Error('Model output did not contain a valid JSON object.');
  }

  return JSON.parse(withoutFences.slice(start, end + 1));
}

function isRetryableModelError(err) {
  const status = Number(err?.status || err?.statusCode || err?.code || 0);
  if (status === 429 || status === 503) return true;
  const msg = String(err?.message || '');
  return /\b(429|503|rate limit|resource_exhausted|unavailable|overloaded)\b/i.test(msg);
}

function buildMockNote({ mode, topic, dateInfo }) {
  if (mode === 'article') {
    const cleanTopic = String(topic || 'Consistent Weekly Communication').trim();
    return {
      source: 'mock',
      model: 'mock-local-sample',
      mode: 'article',
      topic: cleanTopic,
      badge_text: 'WEEKLY NOTE',
      title: cleanTopic.length > 60 ? `${cleanTopic.slice(0, 57)}...` : cleanTopic,
      body_text: [
        'Small, thoughtful updates build far more trust than loud sales pitches.',
        'Focus each note on one practical takeaway your reader can apply today.',
        'Clarity beats length: five crisp lines get read from start to finish.',
        'Consistency turns an occasional message into a familiar weekly habit.',
        'Reply anytime with questions or topics you would like us to cover next.',
      ].join('\n'),
      caption: `[Sample Draft] ${cleanTopic} — Five quick thoughts worth sharing this week. Reply STOP to opt out.`,
    };
  }

  return {
    source: 'mock',
    model: 'mock-local-sample',
    mode: 'history',
    topic: dateInfo.full,
    badge_text: `ON THIS DAY • ${dateInfo.short}`,
    title: 'Cinema Takes Its First Public Step',
    body_text: [
      `On ${dateInfo.full}, 1895, the Lumiere brothers hosted a landmark film screening in Paris.`,
      'Roughly thirty curious guests watched ten short silent reels flicker onto a linen screen.',
      'Scenes as simple as workers leaving a factory left audiences genuinely astonished.',
      'Within months, that single ticketed room sparked a global storytelling revolution.',
      'History reminds us that modest first releases can quietly reshape entire industries.',
    ].join('\n'),
    caption: `[Sample Draft] On This Day (${dateInfo.full}): How a quiet room in Paris launched modern cinema. Reply STOP to opt out.`,
  };
}

function buildPrompt({ mode, topic, dateInfo }) {
  if (mode === 'article') {
    return [
      'You are a crisp editorial writer creating a single square poster note to share with business clients on WhatsApp.',
      `Topic: "${topic}"`,
      'Return ONLY a valid JSON object with no markdown fences and exact keys:',
      '{',
      '  "badge_text": "WEEKLY NOTE" (short uppercase label, 2-4 words),',
      '  "title": "Compelling concise headline (4-8 words)",',
      '  "lines": [5 distinct crisp short sentences, each 8-16 words, practical and readable],',
      '  "caption": "Friendly 1-2 sentence WhatsApp caption ending with: Reply STOP to opt out."',
      '}',
      'Keep tone warm, intelligent, grounded, and non-salesy.',
    ].join('\n');
  }

  return [
    'You are a crisp editorial writer creating an "On This Day in History" square poster note for business clients on WhatsApp.',
    `Date: ${dateInfo.full}`,
    `Pick one verified, memorable, broadly interesting historical event that actually happened on ${dateInfo.full}.`,
    'Return ONLY a valid JSON object with no markdown fences and exact keys:',
    '{',
    `  "badge_text": "ON THIS DAY • ${dateInfo.short}",`,
    '  "title": "Compelling concise headline (4-8 words)",',
    '  "lines": [exactly 5 crisp short narrative lines telling the story, each 8-16 words, final line a brief reflection],',
    '  "caption": "Friendly 1-2 sentence WhatsApp caption ending with: Reply STOP to opt out."',
    '}',
    'Avoid unverified trivia. Keep tone warm, accurate, and editorial.',
  ].join('\n');
}

export function createAiGenerator({ config, clientFactory } = {}) {
  let aiClient = null;

  function getClient() {
    if (aiClient) return aiClient;
    if (clientFactory) {
      aiClient = clientFactory(config.GEMINI_API_KEY);
      return aiClient;
    }
    aiClient = new GoogleGenAI({ apiKey: config.GEMINI_API_KEY });
    return aiClient;
  }

  async function callModel(model, prompt) {
    const ai = getClient();
    const interaction = await ai.interactions.create({
      model,
      input: prompt,
      generation_config: {
        max_output_tokens: 1024,
        thinking_level: 'low',
      },
    });
    return interaction?.output_text ?? '';
  }

  async function generateNote({ mode = 'history', topic = '', useMock = false } = {}) {
    const normalizedMode = mode === 'article' ? 'article' : 'history';
    const dateInfo = formatDateInTimezone(new Date(), config.CRON_TIMEZONE);
    const cleanTopic = normalizedMode === 'article' ? String(topic || '').trim() : dateInfo.full;

    if (normalizedMode === 'article' && !cleanTopic) {
      const err = new Error('A topic is required when generating an article draft.');
      err.statusCode = 400;
      throw err;
    }

    if (useMock || !config.GEMINI_API_KEY) {
      return buildMockNote({ mode: normalizedMode, topic: cleanTopic, dateInfo });
    }

    const prompt = buildPrompt({ mode: normalizedMode, topic: cleanTopic, dateInfo });
    let usedModel = config.GEMINI_PRIMARY_MODEL;
    let rawOutput;

    try {
      rawOutput = await callModel(usedModel, prompt);
    } catch (err) {
      if (isRetryableModelError(err) && config.GEMINI_FALLBACK_MODEL && config.GEMINI_FALLBACK_MODEL !== usedModel) {
        usedModel = config.GEMINI_FALLBACK_MODEL;
        rawOutput = await callModel(usedModel, prompt);
      } else {
        throw err;
      }
    }

    const parsedJson = extractJsonObject(rawOutput);
    const validated = generatedNoteSchema.parse(parsedJson);

    return {
      source: 'gemini',
      model: usedModel,
      mode: normalizedMode,
      topic: cleanTopic,
      badge_text: validated.badge_text.trim().toUpperCase(),
      title: validated.title.trim(),
      body_text: validated.lines.map((l) => l.trim()).join('\n'),
      caption: validated.caption.trim(),
    };
  }

  return {
    isConfigured() {
      return Boolean(config.GEMINI_API_KEY);
    },
    generateNote,
  };
}
