import { GoogleGenAI } from '@google/genai';
import { z } from 'zod';

const colorThemeSchema = z.object({
  name: z.string().min(2).max(40).optional(),
  canvas_bg: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  accent: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
  dark_mode: z.boolean().optional(),
});

const generatedNoteSchema = z.object({
  badge_text: z.string().min(2).max(60),
  title: z.string().min(3).max(140),
  lines: z.array(z.string().min(3).max(240)).min(4).max(6),
  caption: z.string().min(5).max(900),
  illustration_prompt: z.string().min(5).max(320).optional(),
  color_theme: colorThemeSchema.optional(),
});

function inferFallbackColorTheme(text = '') {
  const s = String(text || '').toLowerCase();
  if (/(freedom|independence|bose|gandhi|tiranga|flag|republic|azad|revolution|swaraj|port blair|andaman|स्वतंत्रता|तिरंगा|नेताजी|आज़ादी|सुभाष|पोर्ट ब्लेयर|अंडमान)/.test(s)) {
    return { name: 'Saffron Heritage', canvas_bg: '#fbf2df', accent: '#c2410c', dark_mode: false };
  }
  if (/(space|isro|nasa|moon|rocket|cosmos|astron|satellite|planet|chandrayaan|अंतरिक्ष|चंद्रयान|चंद्रमा|इसरो|उपग्रह)/.test(s)) {
    return { name: 'Cosmic Indigo', canvas_bg: '#141926', accent: '#e2a93b', dark_mode: true };
  }
  if (/(nature|forest|tree|river|ocean|island|environment|earth|plant|botan|green|पर्यावरण|प्रकृति|द्वीप|नदी)/.test(s)) {
    return { name: 'Botanical Sage', canvas_bg: '#f1f6f1', accent: '#1d5c3e', dark_mode: false };
  }
  if (/(science|tech|computer|internet|invent|medical|physics|ai|print|press|विज्ञान|प्रिंट|तकनीक)/.test(s)) {
    return { name: 'Archival Cobalt', canvas_bg: '#f2f6fb', accent: '#1d4675', dark_mode: false };
  }
  if (/(cinema|film|art|music|poet|literature|theatre|culture|सिनेमा|संगीत|कला|साहित्य)/.test(s)) {
    return { name: 'Velvet Burgundy', canvas_bg: '#f9f2ef', accent: '#7f1d38', dark_mode: false };
  }
  if (/(war|battle|army|navy|soldier|fort|empire|king|युद्ध|सेना|किला)/.test(s)) {
    return { name: 'Bronze Chronicle', canvas_bg: '#f5efe3', accent: '#7c2d12', dark_mode: false };
  }
  return { name: 'Editorial Parchment', canvas_bg: '#f6ebd6', accent: '#8b1619', dark_mode: false };
}

const HINDI_MONTHS = [
  'जनवरी',
  'फ़रवरी',
  'मार्च',
  'अप्रैल',
  'मई',
  'जून',
  'जुलाई',
  'अगस्त',
  'सितंबर',
  'अक्टूबर',
  'नवंबर',
  'दिसंबर',
];

export function formatDateInTimezone(date = new Date(), timeZone = 'Asia/Kolkata', language = 'en') {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    month: 'numeric',
    day: 'numeric',
  }).formatToParts(date);

  const monthIdx = Math.max(0, Math.min(11, Number(parts.find((p) => p.type === 'month')?.value || 1) - 1));
  const day = Number(parts.find((p) => p.type === 'day')?.value || 1);

  const enFull = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    day: 'numeric',
    month: 'long',
  }).format(date);

  const enShort = new Intl.DateTimeFormat('en-US', {
    timeZone,
    month: 'short',
    day: 'numeric',
  })
    .format(date)
    .toUpperCase();

  const hiFull = `${day} ${HINDI_MONTHS[monthIdx]}`;

  return {
    enFull,
    enShort,
    hiFull,
    display: language === 'hi' ? hiFull : enFull,
  };
}

function extractJsonObject(rawText) {
  const trimmed = String(rawText || '').trim();
  if (!trimmed) {
    throw new Error('Model returned an empty response.');
  }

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
  if (status === 429 || status === 503 || status === 504) return true;
  const msg = String(err?.message || '');
  return /\b(429|503|504|rate limit|resource_exhausted|unavailable|overloaded|timed out|timeout)\b/i.test(msg);
}

function buildMockNote({ mode, topic, language, dateInfo }) {
  if (language === 'hi') {
    if (mode === 'article') {
      const cleanTopic = String(topic || 'नियमित संवाद से बढ़ता भरोसा').trim();
      return {
        source: 'mock',
        model: 'mock-local-sample',
        mode: 'article',
        language: 'hi',
        topic: cleanTopic,
        badge_text: 'साप्ताहिक विचार',
        title: cleanTopic.length > 48 ? `${cleanTopic.slice(0, 45)}...` : cleanTopic,
        body_text: [
          'ग्राहकों से छोटे लेकिन उपयोगी संदेश नियमित रूप से साझा करना भरोसा बढ़ाता है।',
          'हर संदेश में एक स्पष्ट और व्यावहारिक बात रखें जिसे पढ़ते ही समझा जा सके।',
          'पाँच सटीक पंक्तियाँ लंबे विज्ञापन से कहीं अधिक प्रभाव छोड़ती हैं।',
          'निरंतरता आपके ब्रांड को ग्राहक की रोज़मर्रा की याद में बनाए रखती है।',
          'किसी भी विषय या प्रिंटिंग सहायता के लिए हमें सीधे उत्तर दें।',
        ].join('\n'),
        caption: `[सैंपल ड्राफ्ट] ${cleanTopic} — इस सप्ताह का छोटा सा विचार। बंद करने के लिए STOP लिखें।`,
        illustration_prompt: 'Offset printing press machine',
        color_theme: inferFallbackColorTheme(cleanTopic),
      };
    }

    return {
      source: 'mock',
      model: 'mock-local-sample',
      mode: 'history',
      language: 'hi',
      topic: dateInfo.hiFull,
      badge_text: 'आज का इतिहास',
      title: dateInfo.hiFull,
      body_text: [
        `${dateInfo.hiFull} 1895 को पेरिस में ल्यूमियर बंधुओं ने विश्व का पहला सार्वजनिक चलचित्र प्रदर्शन किया।`,
        'लगभग तीस दर्शकों ने पहली बार परदे पर चलती-फिरती दस लघु फ़िल्में देखीं।',
        'कारखाने से निकलते मज़दूरों जैसे साधारण दृश्य देखकर दर्शक मंत्रमुग्ध हो गए।',
        'कुछ ही महीनों में इस छोटी शुरुआत ने दुनिया के मनोरंजन और कहानी कहने का रूप बदल दिया।',
        'इतिहास सिखाता है कि एक साधारण और ईमानदार पहल भी नया युग शुरू कर सकती है।',
      ].join('\n'),
      caption: `[सैंपल ड्राफ्ट] आज का इतिहास (${dateInfo.hiFull}): कैसे एक छोटे कमरे से आधुनिक सिनेमा की शुरुआत हुई। बंद करने के लिए STOP लिखें।`,
      illustration_prompt: 'Lumiere brothers 1895',
      color_theme: { name: 'Parisian Cinema', canvas_bg: '#f8f1ee', accent: '#7f1d38', dark_mode: false },
    };
  }

  if (language === 'hinglish') {
    if (mode === 'article') {
      const cleanTopic = String(topic || 'Consistent Updates Se Trust Kaise Banta Hai').trim();
      return {
        source: 'mock',
        model: 'mock-local-sample',
        mode: 'article',
        language: 'hinglish',
        topic: cleanTopic,
        badge_text: 'WEEKLY NOTE',
        title: cleanTopic.length > 48 ? `${cleanTopic.slice(0, 45)}...` : cleanTopic,
        body_text: [
          'Chhote aur useful weekly updates loud ads se zyada trust build karte hain.',
          'Har note mein sirf ek clear aur practical takeaway rakhein jo turant kaam aaye.',
          'Lambi paragraphs ke bajaye 5 crisp lines log end tak padhte hain.',
          'Consistency aapke brand ko clients ke top-of-mind mein rakhti hai.',
          'Kisi bhi sawaal ya agle topic ke suggestion ke liye seedha reply karein.',
        ].join('\n'),
        caption: `[Sample Draft] ${cleanTopic} — Is hafte ke 5 quick points. Opt out ke liye STOP reply karein.`,
        illustration_prompt: 'Offset printing press machine',
        color_theme: inferFallbackColorTheme(cleanTopic),
      };
    }

    return {
      source: 'mock',
      model: 'mock-local-sample',
      mode: 'history',
      language: 'hinglish',
      topic: dateInfo.enFull,
      badge_text: 'ON THIS DAY',
      title: dateInfo.enFull,
      body_text: [
        `${dateInfo.enFull}, 1895 ko Paris mein Lumiere brothers ne duniya ka pehla public film show rakha.`,
        'Sirf tees curious guests ne linen screen par das chhoti silent reels dekhi.',
        'Factory se nikalte workers jaise simple scenes dekh kar sab hairan reh gaye.',
        'Kuch hi mahino mein us ek room ne global cinema aur storytelling ko badal diya.',
        'History yaad dilati hai ki chhoti shuruaat bhi badi industry khadi kar sakti hai.',
      ].join('\n'),
      caption: `[Sample Draft] On This Day (${dateInfo.enFull}): Paris ke ek chhote room se cinema ki shuruaat. Opt out ke liye STOP reply karein.`,
      illustration_prompt: 'Lumiere brothers 1895',
      color_theme: { name: 'Parisian Cinema', canvas_bg: '#f8f1ee', accent: '#7f1d38', dark_mode: false },
    };
  }

  // English default
  if (mode === 'article') {
    const cleanTopic = String(topic || 'Consistent Weekly Communication').trim();
    return {
      source: 'mock',
      model: 'mock-local-sample',
      mode: 'article',
      language: 'en',
      topic: cleanTopic,
      badge_text: 'WEEKLY NOTE',
      title: cleanTopic.length > 52 ? `${cleanTopic.slice(0, 49)}...` : cleanTopic,
      body_text: [
        'Small, thoughtful updates build far more trust than loud sales pitches.',
        'Focus each note on one practical takeaway your reader can apply today.',
        'Clarity beats length: five crisp lines get read from start to finish.',
        'Consistency turns an occasional message into a familiar weekly habit.',
        'Reply anytime with questions or topics you would like us to cover next.',
      ].join('\n'),
      caption: `[Sample Draft] ${cleanTopic} — Five quick thoughts worth sharing this week. Reply STOP to opt out.`,
      illustration_prompt: 'Offset printing press machine',
      color_theme: inferFallbackColorTheme(cleanTopic),
    };
  }

  return {
    source: 'mock',
    model: 'mock-local-sample',
    mode: 'history',
    language: 'en',
    topic: dateInfo.enFull,
    badge_text: 'ON THIS DAY',
    title: dateInfo.enFull,
    body_text: [
      `On ${dateInfo.enFull}, 1895, the Lumiere brothers hosted a landmark film screening in Paris.`,
      'Roughly thirty curious guests watched ten short silent reels flicker onto a linen screen.',
      'Scenes as simple as workers leaving a factory left audiences genuinely astonished.',
      'Within months, that single ticketed room sparked a global storytelling revolution.',
      'History reminds us that modest first releases can quietly reshape entire industries.',
    ].join('\n'),
    caption: `[Sample Draft] On This Day (${dateInfo.enFull}): How a quiet room in Paris launched modern cinema. Reply STOP to opt out.`,
    illustration_prompt: 'Lumiere brothers 1895',
    color_theme: { name: 'Parisian Cinema', canvas_bg: '#f8f1ee', accent: '#7f1d38', dark_mode: false },
  };
}

function getLanguageInstruction(language, dateInfo) {
  if (language === 'hi') {
    return {
      langRule: 'Write badge_text, title, lines, and caption in clean, natural Hindi using Devanagari script (हिंदी).',
      dateLabel: dateInfo.hiFull,
      historyBadge: 'आज का इतिहास',
      articleBadge: 'साप्ताहिक विचार',
      optOut: 'बंद करने के लिए STOP लिखें।',
    };
  }
  if (language === 'hinglish') {
    return {
      langRule: 'Write lines and caption in natural conversational Hinglish (Hindi written in clean Latin/English alphabet).',
      dateLabel: dateInfo.enFull,
      historyBadge: 'ON THIS DAY',
      articleBadge: 'WEEKLY NOTE',
      optOut: 'Opt out ke liye STOP reply karein.',
    };
  }
  return {
    langRule: 'Write badge_text, title, lines, and caption in crisp, natural English.',
    dateLabel: dateInfo.enFull,
    historyBadge: 'ON THIS DAY',
    articleBadge: 'WEEKLY NOTE',
    optOut: 'Reply STOP to opt out.',
  };
}

function buildPrompt({ mode, topic, language, dateInfo }) {
  const lang = getLanguageInstruction(language, dateInfo);

  if (mode === 'article') {
    return [
      'You are a crisp editorial writer creating a square WhatsApp poster note for business clients.',
      lang.langRule,
      `Topic: "${topic}"`,
      'Return ONLY a valid JSON object with no markdown fences and exact keys:',
      '{',
      `  "badge_text": "${lang.articleBadge}" (short 2-3 word label),`,
      '  "title": "Compelling concise headline (3-7 words)",',
      '  "lines": [exactly 5 crisp short sentences, each 8-16 words, practical and easy to read],',
      `  "caption": "Friendly 1-2 sentence WhatsApp caption ending with: ${lang.optOut}",`,
      '  "illustration_prompt": "Concise 2-5 word English Wikipedia/Wikimedia search query for a REAL photograph matching this topic (e.g. Offset printing press, Gutenberg Bible, Business handshake)",',
      '  "color_theme": { "name": "2-3 word theme name fitting this topic", "canvas_bg": "#hex (tasteful very light archival paper tint OR rich dark ink surface)", "accent": "#hex (distinctive editorial accent color matching the topic mood — vary across saffron, forest green, royal navy, teal, burgundy, bronze, indigo, etc.)", "dark_mode": false }',
      '}',
      'Keep tone warm, intelligent, grounded, and non-salesy.',
    ].join('\n');
  }

  return [
    'You are a crisp editorial writer creating an "On This Day in History" square WhatsApp poster note for business clients.',
    lang.langRule,
    `Date: ${lang.dateLabel} (${dateInfo.enFull})`,
    `Pick one verified, memorable, broadly interesting historical event that actually happened on ${dateInfo.enFull}.`,
    'Return ONLY a valid JSON object with no markdown fences and exact keys:',
    '{',
    `  "badge_text": "${lang.historyBadge}",`,
    `  "title": "${lang.dateLabel}" (use this exact date as the bold poster header),`,
    '  "lines": [exactly 5 crisp short narrative lines telling the story, each 8-16 words, final line a brief reflection],',
    `  "caption": "Friendly 1-2 sentence WhatsApp caption ending with: ${lang.optOut}",`,
    '  "illustration_prompt": "Concise 2-5 word English Wikipedia/Wikimedia search query for a REAL historical archival photograph of this exact event, person, or monument (e.g. Indian National Congress 1885, Lumiere brothers 1895, Dandi March 1930)",',
    '  "color_theme": { "name": "2-3 word theme name fitting this historical event", "canvas_bg": "#hex (tasteful light archival paper tint OR rich dark surface if space/night)", "accent": "#hex (distinctive editorial accent matching the event — e.g. deep saffron, forest emerald, naval indigo, burgundy, teal, warm bronze)", "dark_mode": false }',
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

  async function callModel(model, prompt, timeoutMs = 25000) {
    const ai = getClient();
    const requestPromise = ai.interactions.create({
      model,
      input: prompt,
      generation_config: {
        max_output_tokens: 1024,
        thinking_level: 'low',
      },
    });
    const timeoutPromise = new Promise((_, reject) => {
      setTimeout(() => reject(new Error(`Gemini model "${model}" timed out after ${timeoutMs}ms`)), timeoutMs).unref();
    });
    const interaction = await Promise.race([requestPromise, timeoutPromise]);
    if (interaction?.output_text) return interaction.output_text;
    if (Array.isArray(interaction?.outputs)) {
      return interaction.outputs
        .filter((o) => o?.type === 'text' && typeof o?.text === 'string')
        .map((o) => o.text)
        .join('\n');
    }
    return '';
  }

  async function generateNote({ mode = 'history', topic = '', language = 'hi', useMock = false } = {}) {
    const normalizedMode = mode === 'article' ? 'article' : 'history';
    const normalizedLang = ['en', 'hi', 'hinglish'].includes(language) ? language : 'hi';
    const dateInfo = formatDateInTimezone(new Date(), config.CRON_TIMEZONE, normalizedLang);
    const cleanTopic = normalizedMode === 'article' ? String(topic || '').trim() : dateInfo.display;

    if (normalizedMode === 'article' && !cleanTopic) {
      const err = new Error('A topic is required when generating an article draft.');
      err.statusCode = 400;
      throw err;
    }

    if (useMock || !config.GEMINI_API_KEY) {
      return buildMockNote({
        mode: normalizedMode,
        topic: cleanTopic,
        language: normalizedLang,
        dateInfo,
      });
    }

    const prompt = buildPrompt({
      mode: normalizedMode,
      topic: cleanTopic,
      language: normalizedLang,
      dateInfo,
    });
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

    const bodyText = validated.lines.map((l) => l.trim()).join('\n');
    const fallbackTheme = inferFallbackColorTheme(`${cleanTopic} ${validated.title} ${bodyText}`);
    const aiTheme = validated.color_theme;
    const color_theme =
      aiTheme?.canvas_bg && aiTheme?.accent
        ? {
            name: (aiTheme.name || fallbackTheme.name).trim(),
            canvas_bg: aiTheme.canvas_bg,
            accent: aiTheme.accent,
            dark_mode: Boolean(aiTheme.dark_mode),
          }
        : fallbackTheme;

    return {
      source: 'gemini',
      model: usedModel,
      mode: normalizedMode,
      language: normalizedLang,
      topic: cleanTopic,
      badge_text: validated.badge_text.trim(),
      title: validated.title.trim(),
      body_text: bodyText,
      caption: validated.caption.trim(),
      illustration_prompt:
        validated.illustration_prompt?.trim() || cleanTopic,
      color_theme,
    };
  }

  return {
    isConfigured() {
      return Boolean(config.GEMINI_API_KEY);
    },
    generateNote,
  };
}
