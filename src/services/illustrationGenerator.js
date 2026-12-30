import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';

const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB
const WIKI_USER_AGENT = 'BajpaiPrintersPosterStudio/1.0 (https://localhost:3000; editorial-archival-fetch)';

const MIME_TO_EXT = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
};

// Exclude obvious non-photo diagrams, flags, icons, coats of arms, signatures, maps, or logos
const NON_PHOTO_FILENAME_RE =
  /\b(flag|logo|coat_of_arms|emblem|seal|signature|autograph|icon|symbol|diagram|chart|locator_map|blank_map|map_of|svg|stamp|postage|coin|banknote|currency)\b/i;

// Common Hinglish / filler words that break literal Wikimedia keyword search
const FILLER_WORDS_RE =
  /\b(in|on|at|of|the|a|an|for|with|from|by|to|and|first|time|photo|image|picture|pic|real|actual|ka|ki|ke|ko|me|mein|se|par|hue|huye|hua|kar|karte|fahrate|fehrata|lehrate|wala|wali|wale|minimalist|editorial|illustration|line\s*art|silhouette|vector|abstract|background|subtle|warm|vintage|geometric|shapes|drawing|paper\s*cut|aesthetic)\b/gi;

// Common spelling / Hinglish entity normalizations for Indian & historical topics
const ENTITY_NORMALIZATIONS = [
  [/\bsubhash\b/gi, 'Subhas'],
  [/\bnetaji\b/gi, 'Subhas Chandra Bose'],
  [/\btiranga\b/gi, 'Indian flag'],
  [/\bgandhiji\b/gi, 'Mahatma Gandhi'],
  [/\bbapu\b/gi, 'Mahatma Gandhi'],
  [/\bsardar\s+patel\b/gi, 'Vallabhbhai Patel'],
  [/\bbhagat\s+singh\b/gi, 'Bhagat Singh'],
  [/\bazad\s+hind\b/gi, 'Indian National Army'],
  [/\bchandrayaan\b/gi, 'Chandrayaan ISRO'],
];

function detectImageType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  if (buffer.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') {
    return { mime: 'image/png', ext: '.png' };
  }
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mime: 'image/jpeg', ext: '.jpg' };
  }
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { mime: 'image/webp', ext: '.webp' };
  }
  return null;
}

function cleanSearchQuery(raw) {
  let text = String(raw || '');
  for (const [pattern, replacement] of ENTITY_NORMALIZATIONS) {
    text = text.replace(pattern, replacement);
  }
  text = text
    .replace(FILLER_WORDS_RE, ' ')
    .replace(/[,.;:|/\\()[\]"']+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  // Deduplicate repeated words (e.g., "Subhas Chandra Bose Subhas Chandra Bose")
  const seen = new Set();
  const deduped = [];
  for (const word of text.split(' ')) {
    const key = word.toLowerCase();
    if (!key || seen.has(key)) continue;
    seen.add(key);
    deduped.push(word);
  }
  return deduped.join(' ');
}

function buildLocalFallbackQueries(raw) {
  const cleaned = cleanSearchQuery(raw);
  const words = cleaned.split(' ').filter(Boolean);
  const queries = [];
  if (cleaned) queries.push(cleaned);
  if (words.length > 3) {
    queries.push(words.slice(0, 3).join(' '));
  }
  if (words.length > 4) {
    queries.push(words.slice(-3).join(' '));
  }
  return [...new Set(queries.filter(Boolean))];
}

async function expandSearchQueriesWithAi(raw, config) {
  if (!config?.GEMINI_API_KEY) return [];
  try {
    const ai = new GoogleGenAI({ apiKey: config.GEMINI_API_KEY });
    const prompt = [
      'Convert this user photo request (may be English, Hindi, or Hinglish) into 3 concise, high-precision English Wikipedia/Wikimedia Commons search queries for REAL historical or documentary photographs.',
      `Request: "${raw}"`,
      'Rules:',
      '- Query 1: exact canonical Wikipedia article title of the main person, monument, or event (e.g. "Subhas Chandra Bose", "Indian National Congress", "Cellular Jail").',
      '- Query 2: main subject + historical context (e.g. "Subhas Chandra Bose Indian National Army").',
      '- Query 3: related iconic place or archival event (e.g. "Port Blair Cellular Jail Andaman").',
      '- Return ONLY a JSON array of 3 short strings, no markdown fences.',
    ].join('\n');

    const interaction = await ai.interactions.create({
      model: config.GEMINI_FALLBACK_MODEL || 'gemini-3.5-flash-lite',
      input: prompt,
      generation_config: {
        max_output_tokens: 120,
        thinking_level: 'low',
      },
    });
    const text = String(interaction?.output_text || '').trim();
    const match = text.match(/\[[\s\S]*\]/);
    if (!match) return [];
    const arr = JSON.parse(match[0]);
    if (!Array.isArray(arr)) return [];
    return arr
      .map((q) => String(q || '').trim())
      .filter((q) => q.length >= 2 && q.length <= 80)
      .slice(0, 3);
  } catch {
    return [];
  }
}

const MAX_REMOTE_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB safety cap

async function fetchWithRetry(fetchImpl, url, options = {}, retries = 1) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt += 1) {
    try {
      const res = await fetchImpl(url, options);
      if ((res.status === 429 || res.status >= 500) && attempt < retries) {
        await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
        continue;
      }
      return res;
    } catch (err) {
      lastErr = err;
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
      }
    }
  }
  throw lastErr || new Error('Network request failed');
}

async function fetchImageBuffer(url, timeoutMs = 15000) {
  const res = await fetchWithRetry(
    fetch,
    url,
    {
      headers: {
        'User-Agent': WIKI_USER_AGENT,
        Accept: 'image/jpeg,image/png,image/webp,image/*;q=0.8',
      },
      signal: AbortSignal.timeout(timeoutMs),
    },
    1,
  );
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching image`);
  }
  const contentLength = Number(res.headers.get('content-length') || 0);
  if (contentLength > MAX_REMOTE_IMAGE_BYTES) {
    throw new Error('Remote photograph exceeds the 10 MB safety limit.');
  }
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_REMOTE_IMAGE_BYTES) {
    throw new Error('Remote photograph exceeds the 10 MB safety limit.');
  }
  const detected = detectImageType(buf);
  if (!detected) {
    throw new Error('Fetched resource is not a valid JPEG, PNG, or WebP photograph.');
  }
  if (buf.length < 4000) {
    throw new Error('Fetched image is too small to use as a photograph.');
  }
  return { buffer: buf, ...detected };
}

async function listWikipediaPhotoCandidates(query, fetchImpl, limit = 6) {
  if (!query) return [];
  const params = new URLSearchParams({
    action: 'query',
    generator: 'search',
    gsrsearch: query,
    gsrlimit: String(limit),
    prop: 'pageimages',
    piprop: 'thumbnail|original',
    pithumbsize: '1280',
    format: 'json',
  });

  const res = await fetchImpl(`https://en.wikipedia.org/w/api.php?${params.toString()}`, {
    headers: { 'User-Agent': WIKI_USER_AGENT },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) return [];

  const data = await res.json().catch(() => null);
  const pages = Object.values(data?.query?.pages || {}).sort(
    (a, b) => (a.index ?? 99) - (b.index ?? 99),
  );

  const results = [];
  for (const page of pages) {
    const origUrl = String(page?.original?.source || '');
    const thumbUrl = String(page?.thumbnail?.source || '');
    const checkStr = `${origUrl} ${thumbUrl}`;
    if (!thumbUrl && !origUrl) continue;
    if (/\.svg(\?|$)/i.test(origUrl) || NON_PHOTO_FILENAME_RE.test(checkStr)) continue;
    const width = Number(page?.thumbnail?.width || page?.original?.width || 0);
    const height = Number(page?.thumbnail?.height || page?.original?.height || 0);
    if (width && height && (width < 260 || height < 200)) continue;

    results.push({
      url: thumbUrl || origUrl,
      thumbUrl: thumbUrl || origUrl,
      title: String(page.title || query),
      engine: 'wikipedia-photo',
      priority: 100 - (page.index ?? 10),
    });
  }
  return results;
}

async function listWikimediaCommonsCandidates(query, fetchImpl, limit = 8) {
  if (!query) return [];
  const params = new URLSearchParams({
    action: 'query',
    generator: 'search',
    gsrnamespace: '6',
    gsrsearch: `filetype:bitmap -fileres:0 ${query}`,
    gsrlimit: String(limit),
    prop: 'imageinfo',
    iiprop: 'url|mime|size|dimensions',
    iiurlwidth: '1280',
    format: 'json',
  });

  const res = await fetchImpl(`https://commons.wikimedia.org/w/api.php?${params.toString()}`, {
    headers: { 'User-Agent': WIKI_USER_AGENT },
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) return [];

  const data = await res.json().catch(() => null);
  const pages = Object.values(data?.query?.pages || {}).sort(
    (a, b) => (a.index ?? 99) - (b.index ?? 99),
  );

  const results = [];
  for (const page of pages) {
    const title = String(page.title || '').replace(/^File:/i, '');
    if (NON_PHOTO_FILENAME_RE.test(title)) continue;

    const info = page.imageinfo?.[0];
    if (!info) continue;
    const mime = String(info.mime || '').toLowerCase();
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(mime)) continue;
    if (info.width && info.height && (info.width < 360 || info.height < 240)) continue;

    const candidateUrl = info.thumburl || info.url;
    if (!candidateUrl) continue;

    results.push({
      url: candidateUrl,
      thumbUrl: candidateUrl,
      title: title.replace(/\.[a-z0-9]+$/i, '').replace(/[_-]+/g, ' ').trim(),
      engine: 'wikimedia-commons',
      priority: 70 - (page.index ?? 10),
    });
  }
  return results;
}

export function createIllustrationGenerator({ config, fetchImpl = fetch } = {}) {
  const illustrationsDir = config.ILLUSTRATIONS_DIR;

  function ensureDir() {
    fs.mkdirSync(illustrationsDir, { recursive: true });
  }

  function removeFileSafe(filePath) {
    if (!filePath) return;
    try {
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    } catch {
      // Non-fatal cleanup
    }
  }

  function removeOldDraftFiles(draftId, keepPath = null) {
    ensureDir();
    for (const ext of ['.png', '.jpg', '.webp']) {
      const candidate = path.join(illustrationsDir, `draft-${draftId}${ext}`);
      if (candidate !== keepPath) {
        removeFileSafe(candidate);
      }
    }
  }

  function saveUploadedBase64(draftId, dataUrlOrBase64) {
    const raw = String(dataUrlOrBase64 || '').trim();
    if (!raw) {
      const err = new Error('Image payload is empty.');
      err.statusCode = 400;
      throw err;
    }

    let base64Part = raw;
    const dataUrlMatch = raw.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/s);
    if (dataUrlMatch) {
      const declaredMime = dataUrlMatch[1].toLowerCase();
      if (!MIME_TO_EXT[declaredMime]) {
        const err = new Error(`Unsupported image type "${declaredMime}". Upload PNG, JPEG, or WebP.`);
        err.statusCode = 400;
        throw err;
      }
      base64Part = dataUrlMatch[2];
    }

    const buffer = Buffer.from(base64Part, 'base64');
    if (!buffer.length) {
      const err = new Error('Could not decode base64 image data.');
      err.statusCode = 400;
      throw err;
    }
    if (buffer.length > MAX_UPLOAD_BYTES) {
      const err = new Error('Image exceeds the 5 MB limit. Please upload a smaller image.');
      err.statusCode = 400;
      throw err;
    }

    const detected = detectImageType(buffer);
    if (!detected) {
      const err = new Error('Invalid image file. Only PNG, JPEG, and WebP images are supported.');
      err.statusCode = 400;
      throw err;
    }

    ensureDir();
    const targetPath = path.join(illustrationsDir, `draft-${draftId}${detected.ext}`);
    removeOldDraftFiles(draftId, targetPath);
    fs.writeFileSync(targetPath, buffer);

    return {
      filePath: targetPath,
      mime: detected.mime,
      bytes: buffer.length,
    };
  }

  async function searchCandidates(rawQuery, { maxCandidates = 6 } = {}) {
    const aiQueries = await expandSearchQueriesWithAi(rawQuery, config);
    const localQueries = buildLocalFallbackQueries(rawQuery);
    const queries = [...new Set([...aiQueries, ...localQueries])].slice(0, 4);

    const allCandidates = [];
    const seenUrls = new Set();

    function pushUnique(items) {
      for (const item of items) {
        const normKey = String(item.url || '').split('?')[0].toLowerCase();
        if (!normKey || seenUrls.has(normKey)) continue;
        seenUrls.add(normKey);
        allCandidates.push(item);
      }
    }

    // 1. Curated Wikipedia article lead photographs FIRST (highest historical & subject accuracy)
    for (const q of queries.slice(0, 3)) {
      const wikiItems = await listWikipediaPhotoCandidates(q, fetchImpl, 5).catch(() => []);
      pushUnique(wikiItems);
      if (allCandidates.length >= maxCandidates) break;
    }

    // 2. Wikimedia Commons real photographs to fill out visual choices
    for (const q of queries.slice(0, 2)) {
      if (allCandidates.length >= maxCandidates + 2) break;
      const commonsItems = await listWikimediaCommonsCandidates(q, fetchImpl, 6).catch(() => []);
      pushUnique(commonsItems);
    }

    return {
      queries,
      candidates: allCandidates
        .sort((a, b) => (b.priority || 0) - (a.priority || 0))
        .slice(0, maxCandidates)
        .map(({ url, thumbUrl, title, engine }) => ({ url, thumbUrl, title, engine })),
    };
  }

  async function applyCandidateUrl(draftId, imageUrl, title = 'Selected photograph', engine = 'selected-candidate') {
    const cleanUrl = String(imageUrl || '').trim();
    if (!/^https?:\/\/\S+/i.test(cleanUrl)) {
      const err = new Error('A valid HTTPS image URL is required.');
      err.statusCode = 400;
      throw err;
    }

    const downloaded = await fetchImageBuffer(cleanUrl, 15000);
    ensureDir();
    const targetPath = path.join(illustrationsDir, `draft-${draftId}${downloaded.ext}`);
    removeOldDraftFiles(draftId, targetPath);
    fs.writeFileSync(targetPath, downloaded.buffer);

    return {
      filePath: targetPath,
      mime: downloaded.mime,
      bytes: downloaded.buffer.length,
      model: title,
      engine,
      selectedUrl: cleanUrl,
    };
  }

  /**
   * Fetches curated real photographs (Wikipedia lead photos first, then Wikimedia Commons)
   * with AI + Hinglish query normalization, applies the best match, and returns up to 6
   * visual candidates so the user can swap in 1 click if desired.
   */
  async function generateForDraft(draftId, queryOrUrl) {
    const raw = String(queryOrUrl || '').trim();
    if (!raw) {
      const err = new Error('Enter a photo search topic (e.g. "Subhas Chandra Bose") or paste an image URL.');
      err.statusCode = 400;
      throw err;
    }

    // Direct HTTPS image URL pasted by user
    if (/^https?:\/\/\S+/i.test(raw)) {
      const applied = await applyCandidateUrl(draftId, raw, 'Direct image URL', 'direct-url');
      return { ...applied, candidates: [] };
    }

    const { queries, candidates } = await searchCandidates(raw, { maxCandidates: 6 });

    for (const candidate of candidates) {
      try {
        const applied = await applyCandidateUrl(draftId, candidate.url, candidate.title, candidate.engine);
        return {
          ...applied,
          queries,
          candidates,
        };
      } catch {
        // Try next downloadable candidate
      }
    }

    const err = new Error(
      `No real photograph found for "${raw}". Try a clearer subject name (e.g. "Subhas Chandra Bose", "Taj Mahal Agra") or upload a photo from your device.`,
    );
    err.statusCode = 404;
    throw err;
  }

  function removeForDraft(draftId, currentPath = null) {
    removeFileSafe(currentPath);
    removeOldDraftFiles(draftId);
  }

  return {
    isConfigured() {
      return true;
    },
    searchCandidates,
    applyCandidateUrl,
    generateForDraft,
    saveUploadedBase64,
    removeForDraft,
  };
}
