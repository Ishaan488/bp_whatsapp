import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
import { Resvg } from '@resvg/resvg-js';

const MAX_UPLOAD_BYTES = 3 * 1024 * 1024; // 3 MB

const MIME_TO_EXT = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
};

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

function buildEditorialImagePrompt(rawPrompt) {
  const clean = String(rawPrompt || '').trim();
  return [
    clean,
    'Style: minimalist editorial background illustration, subtle low-contrast artistic composition, soft tonal depth, clean negative space.',
    'Strict constraints: NO text, NO letters, NO words, NO numbers, NO typography, NO watermark, NO logos.',
  ].join(' ');
}

function buildSvgIllustrationPrompt(rawPrompt) {
  return [
    'Create a bold, clean editorial vector illustration as a standalone SVG.',
    `Subject: "${rawPrompt}"`,
    'Technical requirements:',
    '- Root element MUST be <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 640" width="1000" height="640">',
    '- Use bold, rich, high-contrast FULL-OPACITY (opacity="1") vector shapes (<path>, <circle>, <ellipse>, <rect>, <line>, <polygon>, <g>) with warm editorial colors (deep amber #c98a2c, terracotta #b84a39, slate #2c3e50, forest #3b6b52). Do NOT make shapes faint — the poster renderer applies background opacity separately.',
    '- Draw a recognizable, tasteful editorial illustration of the subject positioned cleanly on the right half (x: 420 to 960) so left-aligned text stays balanced.',
    '- NEVER include any <text>, <tspan>, letters, numbers, words, external images, scripts, or filters.',
    '- Output ONLY the raw <svg>...</svg> markup with no markdown fences and no explanation.',
  ].join('\n');
}

function extractSafeSvg(rawText) {
  const cleaned = String(rawText || '')
    .replace(/^```(?:svg|xml|html)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  const start = cleaned.indexOf('<svg');
  const end = cleaned.lastIndexOf('</svg>');
  if (start === -1 || end === -1 || end <= start) {
    return null;
  }

  let svg = cleaned.slice(start, end + 6);
  // Strip any accidental text/script/foreignObject tags for safety and strict text-free guarantee
  svg = svg
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/<text[\s\S]*?<\/text>/gi, '')
    .replace(/<image[^>]*>/gi, '');

  if (!/xmlns=/i.test(svg)) {
    svg = svg.replace('<svg', '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  return svg;
}

function buildFallbackGeometricSvg(promptText) {
  const hash = crypto.createHash('sha256').update(String(promptText || 'editorial')).digest();
  const cx1 = 720 + (hash[0] % 110);
  const cy1 = 190 + (hash[1] % 110);
  const r1 = 175 + (hash[2] % 65);
  const cx2 = 570 + (hash[3] % 140);
  const cy2 = 390 + (hash[4] % 90);
  const r2 = 125 + (hash[5] % 65);
  const angle = -16 + (hash[6] % 32);

  // Full-opacity bold editorial shapes so poster bg_opacity (14%-35%) makes it unmistakably visible
  return `
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 640" width="1000" height="640">
  <g>
    <circle cx="${cx1}" cy="${cy1}" r="${r1}" fill="#c98a2c"/>
    <circle cx="${cx1}" cy="${cy1}" r="${Math.round(r1 * 0.72)}" fill="none" stroke="#8f5b14" stroke-width="6"/>
    <circle cx="${cx2}" cy="${cy2}" r="${r2}" fill="#2f5d50"/>
    <g transform="rotate(${angle} 740 320)" stroke="#b84a39" stroke-width="5" fill="none">
      <rect x="560" y="110" width="310" height="390" rx="26"/>
      <rect x="600" y="150" width="230" height="310" rx="16" stroke="#c98a2c" stroke-width="4"/>
      <line x1="520" y1="305" x2="920" y2="305" stroke="#8f5b14" stroke-width="4"/>
    </g>
    <path d="M 430 570 Q 670 360 980 460" fill="none" stroke="#b84a39" stroke-width="8"/>
    <path d="M 470 610 Q 710 415 990 505" fill="none" stroke="#c98a2c" stroke-width="5"/>
  </g>
</svg>`.trim();
}

function rasterizeSvgToPng(svgString) {
  const resvg = new Resvg(svgString, {
    fitTo: { mode: 'width', value: 1000 },
  });
  return Buffer.from(resvg.render().asPng());
}

export function createIllustrationGenerator({ config, clientFactory } = {}) {
  const illustrationsDir = config.ILLUSTRATIONS_DIR;
  let aiV1Client = null;
  let aiBetaClient = null;

  function ensureDir() {
    fs.mkdirSync(illustrationsDir, { recursive: true });
  }

  function getClient(apiVersion = undefined) {
    if (clientFactory) {
      return clientFactory(config.GEMINI_API_KEY, apiVersion);
    }
    if (apiVersion === 'v1beta') {
      if (!aiBetaClient) {
        aiBetaClient = new GoogleGenAI({ apiKey: config.GEMINI_API_KEY, apiVersion: 'v1beta' });
      }
      return aiBetaClient;
    }
    if (!aiV1Client) {
      aiV1Client = new GoogleGenAI({ apiKey: config.GEMINI_API_KEY });
    }
    return aiV1Client;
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
      const err = new Error('Image exceeds the 3 MB limit. Please upload a smaller image.');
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

  async function tryNativeImageModel(promptText) {
    const aiBeta = getClient('v1beta');
    const model = config.GEMINI_IMAGE_MODEL || 'gemini-3.1-flash-image';
    const fullPrompt = buildEditorialImagePrompt(promptText);

    const interaction = await aiBeta.interactions.create(
      {
        model,
        input: fullPrompt,
        response_modalities: ['image'],
      },
      { maxRetries: 0 },
    );

    if (interaction?.output_image?.data) {
      return {
        buffer: Buffer.from(interaction.output_image.data, 'base64'),
        mime: interaction.output_image.mime_type || 'image/png',
        model,
        engine: 'gemini-image',
      };
    }

    if (Array.isArray(interaction?.outputs)) {
      const imgBlock = interaction.outputs.find((o) => o?.type === 'image' && o?.data);
      if (imgBlock) {
        return {
          buffer: Buffer.from(imgBlock.data, 'base64'),
          mime: imgBlock.mime_type || 'image/png',
          model,
          engine: 'gemini-image',
        };
      }
    }

    return null;
  }

  async function tryGeminiSvgIllustration(promptText) {
    const ai = getClient();
    // Try fast flash-lite first for snappy vector illustration generation, fallback to primary model
    const fastModel = config.GEMINI_FALLBACK_MODEL || 'gemini-3.5-flash-lite';
    const primary = config.GEMINI_PRIMARY_MODEL || 'gemini-3.8-flash';
    const svgPrompt = buildSvgIllustrationPrompt(promptText);

    let usedModel = fastModel;
    let rawOutput = '';

    const extractText = (interaction) => {
      if (interaction?.output_text) return interaction.output_text;
      if (Array.isArray(interaction?.outputs)) {
        return interaction.outputs
          .filter((o) => o?.type === 'text' && typeof o?.text === 'string')
          .map((o) => o.text)
          .join('\n');
      }
      return '';
    };

    try {
      const interaction = await ai.interactions.create(
        {
          model: usedModel,
          input: svgPrompt,
          generation_config: {
            max_output_tokens: 2048,
            thinking_level: 'low',
          },
        },
        { maxRetries: 0, timeout: 22000 },
      );
      rawOutput = extractText(interaction);
    } catch {
      usedModel = primary;
      const interaction = await ai.interactions.create(
        {
          model: usedModel,
          input: svgPrompt,
          generation_config: {
            max_output_tokens: 2048,
            thinking_level: 'low',
          },
        },
        { maxRetries: 0, timeout: 22000 },
      );
      rawOutput = extractText(interaction);
    }

    const svg = extractSafeSvg(rawOutput);
    if (!svg) return null;

    const pngBuffer = rasterizeSvgToPng(svg);
    return {
      buffer: pngBuffer,
      mime: 'image/png',
      model: `${usedModel} (vector art)`,
      engine: 'gemini-svg',
    };
  }

  async function generateForDraft(draftId, promptText) {
    const cleanPrompt = String(promptText || '').trim();
    if (!cleanPrompt) {
      const err = new Error('Enter an illustration prompt before generating.');
      err.statusCode = 400;
      throw err;
    }

    let result = null;

    if (config.GEMINI_API_KEY) {
      // 1. Try native Gemini image model (works on paid tiers with image quota)
      try {
        result = await tryNativeImageModel(cleanPrompt);
      } catch {
        // Free Tier often returns 429 (limit: 0) on image models — fall back cleanly to Gemini SVG vector art
      }

      // 2. $0 Free-Tier fallback: Gemini 3.8 Flash editorial SVG illustration -> Resvg PNG
      if (!result) {
        try {
          result = await tryGeminiSvgIllustration(cleanPrompt);
        } catch {
          // Fall through to deterministic geometric motif
        }
      }
    }

    // 3. Offline / no-key fallback: clean deterministic minimalist editorial geometry
    if (!result) {
      const svg = buildFallbackGeometricSvg(cleanPrompt);
      result = {
        buffer: rasterizeSvgToPng(svg),
        mime: 'image/png',
        model: 'local-editorial-motif',
        engine: 'local-fallback',
      };
    }

    const detected = detectImageType(result.buffer);
    const ext = detected?.ext || MIME_TO_EXT[result.mime] || '.png';

    ensureDir();
    const targetPath = path.join(illustrationsDir, `draft-${draftId}${ext}`);
    removeOldDraftFiles(draftId, targetPath);
    fs.writeFileSync(targetPath, result.buffer);

    return {
      filePath: targetPath,
      mime: detected?.mime || result.mime,
      bytes: result.buffer.length,
      model: result.model,
      engine: result.engine,
    };
  }

  function removeForDraft(draftId, currentPath = null) {
    removeFileSafe(currentPath);
    removeOldDraftFiles(draftId);
  }

  return {
    isConfigured() {
      return Boolean(config.GEMINI_API_KEY);
    },
    generateForDraft,
    saveUploadedBase64,
    removeForDraft,
  };
}
