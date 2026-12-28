import fs from 'node:fs';
import path from 'node:path';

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
  /\b(flag|logo|coat_of_arms|emblem|seal|signature|autograph|icon|symbol|diagram|chart|locator_map|blank_map|svg)\b/i;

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
  return String(raw || '')
    .replace(/\b(minimalist|editorial|illustration|line\s*art|silhouette|vector|abstract|background|subtle|warm|vintage|geometric|shapes|drawing|paper\s*cut|aesthetic)\b/gi, ' ')
    .replace(/[,.;:|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchImageBuffer(url, timeoutMs = 15000) {
  const res = await fetch(url, {
    headers: {
      'User-Agent': WIKI_USER_AGENT,
      Accept: 'image/jpeg,image/png,image/webp,image/*;q=0.8',
    },
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} fetching image`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  const detected = detectImageType(buf);
  if (!detected) {
    throw new Error('Fetched resource is not a valid JPEG, PNG, or WebP photograph.');
  }
  if (buf.length < 4000) {
    throw new Error('Fetched image is too small to use as a photograph.');
  }
  return { buffer: buf, ...detected };
}

async function searchWikimediaCommonsPhoto(query, fetchImpl) {
  const clean = cleanSearchQuery(query);
  if (!clean) return null;

  const params = new URLSearchParams({
    action: 'query',
    generator: 'search',
    gsrnamespace: '6',
    gsrsearch: `filetype:bitmap -fileres:0 ${clean}`,
    gsrlimit: '10',
    prop: 'imageinfo',
    iiprop: 'url|mime|size|dimensions',
    iiurlwidth: '1280',
    format: 'json',
  });

  const res = await fetchImpl(`https://commons.wikimedia.org/w/api.php?${params.toString()}`, {
    headers: { 'User-Agent': WIKI_USER_AGENT },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) return null;

  const data = await res.json().catch(() => null);
  const pages = Object.values(data?.query?.pages || {}).sort(
    (a, b) => (a.index ?? 99) - (b.index ?? 99),
  );

  for (const page of pages) {
    const title = String(page.title || '');
    if (NON_PHOTO_FILENAME_RE.test(title)) continue;

    const info = page.imageinfo?.[0];
    if (!info) continue;
    const mime = String(info.mime || '').toLowerCase();
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(mime)) continue;
    if (info.width && info.height && (info.width < 320 || info.height < 220)) continue;

    const candidateUrl = info.thumburl || info.url;
    if (!candidateUrl) continue;

    try {
      const downloaded = await fetchImageBuffer(candidateUrl, 14000);
      return {
        ...downloaded,
        sourceTitle: title.replace(/^File:/i, ''),
        sourceUrl: candidateUrl,
        engine: 'wikimedia-commons',
      };
    } catch {
      // Try next result
    }
  }

  return null;
}

async function searchWikipediaArticlePhoto(query, fetchImpl) {
  const clean = cleanSearchQuery(query);
  if (!clean) return null;

  const params = new URLSearchParams({
    action: 'query',
    generator: 'search',
    gsrsearch: clean,
    gsrlimit: '8',
    prop: 'pageimages',
    piprop: 'thumbnail|original',
    pithumbsize: '1280',
    format: 'json',
  });

  const res = await fetchImpl(`https://en.wikipedia.org/w/api.php?${params.toString()}`, {
    headers: { 'User-Agent': WIKI_USER_AGENT },
    signal: AbortSignal.timeout(12000),
  });
  if (!res.ok) return null;

  const data = await res.json().catch(() => null);
  const pages = Object.values(data?.query?.pages || {}).sort(
    (a, b) => (a.index ?? 99) - (b.index ?? 99),
  );

  for (const page of pages) {
    const origUrl = String(page?.original?.source || '');
    const thumbUrl = String(page?.thumbnail?.source || '');
    const checkStr = `${origUrl} ${thumbUrl}`;
    if (!thumbUrl && !origUrl) continue;
    if (/\.svg(\?|$)/i.test(origUrl) || NON_PHOTO_FILENAME_RE.test(checkStr)) continue;

    const targetUrl = thumbUrl || origUrl;
    try {
      const downloaded = await fetchImageBuffer(targetUrl, 14000);
      return {
        ...downloaded,
        sourceTitle: String(page.title || clean),
        sourceUrl: targetUrl,
        engine: 'wikipedia-photo',
      };
    } catch {
      // Try next article
    }
  }

  return null;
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

  /**
   * Fetches an actual real photograph (from a direct HTTPS image URL, Wikimedia Commons,
   * or Wikipedia archival article photos) — never synthetic cartoon/clip-art SVGs.
   */
  async function generateForDraft(draftId, queryOrUrl) {
    const raw = String(queryOrUrl || '').trim();
    if (!raw) {
      const err = new Error('Enter a photo search topic (e.g. "Indian National Congress 1885") or paste an image URL.');
      err.statusCode = 400;
      throw err;
    }

    let result = null;

    // 1. Direct HTTPS image URL pasted by user
    if (/^https?:\/\/\S+/i.test(raw)) {
      const downloaded = await fetchImageBuffer(raw, 15000);
      result = {
        ...downloaded,
        sourceTitle: 'Direct image URL',
        engine: 'direct-url',
      };
    } else {
      // 2. Wikimedia Commons real bitmap photograph search
      result = await searchWikimediaCommonsPhoto(raw, fetchImpl);

      // 3. Fallback to Wikipedia article lead photograph
      if (!result) {
        result = await searchWikipediaArticlePhoto(raw, fetchImpl);
      }

      // 4. Broadened keyword fallback (first 3 meaningful words) if specific query had no photo
      if (!result) {
        const shorter = cleanSearchQuery(raw).split(' ').slice(0, 3).join(' ');
        if (shorter && shorter !== cleanSearchQuery(raw)) {
          result =
            (await searchWikimediaCommonsPhoto(shorter, fetchImpl)) ||
            (await searchWikipediaArticlePhoto(shorter, fetchImpl));
        }
      }
    }

    if (!result) {
      const err = new Error(
        `No real photograph found for "${raw}". Try a clearer English search phrase (e.g. "Taj Mahal Agra", "Dandi March 1930") or upload a photo from your device.`,
      );
      err.statusCode = 404;
      throw err;
    }

    ensureDir();
    const targetPath = path.join(illustrationsDir, `draft-${draftId}${result.ext}`);
    removeOldDraftFiles(draftId, targetPath);
    fs.writeFileSync(targetPath, result.buffer);

    return {
      filePath: targetPath,
      mime: result.mime,
      bytes: result.buffer.length,
      model: result.sourceTitle,
      engine: result.engine,
    };
  }

  function removeForDraft(draftId, currentPath = null) {
    removeFileSafe(currentPath);
    removeOldDraftFiles(draftId);
  }

  return {
    isConfigured() {
      return true;
    },
    generateForDraft,
    saveUploadedBase64,
    removeForDraft,
  };
}
