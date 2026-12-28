import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';

const MAX_UPLOAD_BYTES = 3 * 1024 * 1024; // 3 MB

const MIME_TO_EXT = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/jpg': '.jpg',
  'image/webp': '.webp',
};

function detectImageType(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null;
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (buffer.subarray(0, 8).toString('hex') === '89504e470d0a1a0a') {
    return { mime: 'image/png', ext: '.png' };
  }
  // JPEG: FF D8 FF
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { mime: 'image/jpeg', ext: '.jpg' };
  }
  // WebP: RIFF....WEBP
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

export function createIllustrationGenerator({ config, clientFactory } = {}) {
  const illustrationsDir = config.ILLUSTRATIONS_DIR;
  let aiClient = null;

  function ensureDir() {
    fs.mkdirSync(illustrationsDir, { recursive: true });
  }

  function getClient() {
    if (aiClient) return aiClient;
    if (clientFactory) {
      aiClient = clientFactory(config.GEMINI_API_KEY);
      return aiClient;
    }
    aiClient = new GoogleGenAI({ apiKey: config.GEMINI_API_KEY });
    return aiClient;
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

  async function generateForDraft(draftId, promptText) {
    const cleanPrompt = String(promptText || '').trim();
    if (!cleanPrompt) {
      const err = new Error('Enter an illustration prompt before generating.');
      err.statusCode = 400;
      throw err;
    }

    if (!config.GEMINI_API_KEY) {
      const err = new Error(
        'GEMINI_API_KEY is not configured. Add a Gemini API key in .env to generate AI illustrations, or upload your own background image.',
      );
      err.statusCode = 400;
      throw err;
    }

    const fullPrompt = buildEditorialImagePrompt(cleanPrompt);
    const ai = getClient();
    const model = config.GEMINI_IMAGE_MODEL || 'gemini-3.1-flash-image-preview';

    let imageBase64 = null;
    let imageMime = 'image/png';

    try {
      const interaction = await ai.interactions.create({
        model,
        input: fullPrompt,
        response_modalities: ['image'],
      });

      if (interaction?.output_image?.data) {
        imageBase64 = interaction.output_image.data;
        imageMime = interaction.output_image.mime_type || 'image/png';
      } else if (Array.isArray(interaction?.outputs)) {
        const imgBlock = interaction.outputs.find((o) => o?.type === 'image' && o?.data);
        if (imgBlock) {
          imageBase64 = imgBlock.data;
          imageMime = imgBlock.mime_type || 'image/png';
        }
      }
    } catch (interactionErr) {
      // Fallback to models.generateContent with IMAGE modality if interactions rejects the image model
      try {
        const response = await ai.models.generateContent({
          model,
          contents: fullPrompt,
          config: { responseModalities: ['IMAGE'] },
        });
        const parts = response?.candidates?.[0]?.content?.parts || [];
        const inline = parts.find((p) => p?.inlineData?.data)?.inlineData;
        if (inline?.data) {
          imageBase64 = inline.data;
          imageMime = inline.mimeType || 'image/png';
        } else {
          throw interactionErr;
        }
      } catch {
        const err = new Error(
          `AI illustration generation failed (${interactionErr?.message || 'model unavailable'}). You can upload a custom background image instead.`,
        );
        err.statusCode = 502;
        throw err;
      }
    }

    if (!imageBase64) {
      const err = new Error(
        'The AI image model did not return image bytes. Try refining the prompt or upload a custom image.',
      );
      err.statusCode = 502;
      throw err;
    }

    const buffer = Buffer.from(imageBase64, 'base64');
    const detected = detectImageType(buffer);
    const ext = detected?.ext || MIME_TO_EXT[imageMime] || '.png';

    ensureDir();
    const targetPath = path.join(illustrationsDir, `draft-${draftId}${ext}`);
    removeOldDraftFiles(draftId, targetPath);
    fs.writeFileSync(targetPath, buffer);

    return {
      filePath: targetPath,
      mime: detected?.mime || imageMime,
      bytes: buffer.length,
      model,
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
