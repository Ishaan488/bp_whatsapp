import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, '..');
const FONTS_DIR = path.join(PROJECT_ROOT, 'assets', 'fonts');

const CSS_URL =
  'https://fonts.googleapis.com/css2?family=Instrument+Serif&family=Inter:wght@400;500;600;700&family=JetBrains+Mono:wght@400;500&family=Noto+Sans+Devanagari:wght@400;600;700&display=swap';

const FONT_TARGETS = [
  { family: 'Instrument Serif', weight: 400, filename: 'InstrumentSerif-Regular.ttf' },
  { family: 'Inter', weight: 400, filename: 'Inter-Regular.ttf' },
  { family: 'Inter', weight: 500, filename: 'Inter-Medium.ttf' },
  { family: 'Inter', weight: 600, filename: 'Inter-SemiBold.ttf' },
  { family: 'Inter', weight: 700, filename: 'Inter-Bold.ttf' },
  { family: 'JetBrains Mono', weight: 400, filename: 'JetBrainsMono-Regular.ttf' },
  { family: 'JetBrains Mono', weight: 500, filename: 'JetBrainsMono-Medium.ttf' },
  { family: 'Noto Sans Devanagari', weight: 400, filename: 'NotoSansDevanagari-Regular.ttf' },
  { family: 'Noto Sans Devanagari', weight: 600, filename: 'NotoSansDevanagari-SemiBold.ttf' },
  { family: 'Noto Sans Devanagari', weight: 700, filename: 'NotoSansDevanagari-Bold.ttf' },
];

function isValidFontBuffer(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 10_000) return false;
  const sig = buf.subarray(0, 4);
  const isTrueType = sig[0] === 0x00 && sig[1] === 0x01 && sig[2] === 0x00 && sig[3] === 0x00;
  const isOpenType = sig.toString('ascii') === 'OTTO';
  return isTrueType || isOpenType;
}

function parseFontFaces(cssText) {
  const faces = [];
  const blockRegex = /@font-face\s*\{([^}]+)\}/g;
  let match;
  while ((match = blockRegex.exec(cssText)) !== null) {
    const block = match[1];
    const familyMatch = block.match(/font-family:\s*['"]?([^'";]+)['"]?/i);
    const weightMatch = block.match(/font-weight:\s*(\d+)/i);
    const styleMatch = block.match(/font-style:\s*(\w+)/i);
    const urlMatch = block.match(/url\((https?:\/\/[^)]+\.ttf)\)/i);
    if (familyMatch && urlMatch) {
      faces.push({
        family: familyMatch[1].trim(),
        weight: weightMatch ? Number(weightMatch[1]) : 400,
        style: styleMatch ? styleMatch[1].trim().toLowerCase() : 'normal',
        url: urlMatch[1].trim(),
      });
    }
  }
  return faces;
}

async function main() {
  const force = process.argv.includes('--force');
  fs.mkdirSync(FONTS_DIR, { recursive: true });

  const missing = FONT_TARGETS.filter((target) => {
    if (force) return true;
    const dest = path.join(FONTS_DIR, target.filename);
    if (!fs.existsSync(dest)) return true;
    try {
      const existing = fs.readFileSync(dest);
      return !isValidFontBuffer(existing);
    } catch {
      return true;
    }
  });

  if (missing.length === 0) {
    console.log(`All ${FONT_TARGETS.length} static TTF fonts already present in ${FONTS_DIR}`);
    return;
  }

  console.log('Fetching font stylesheet from Google Fonts (static TTF mode)...');
  const cssRes = await fetch(CSS_URL, {
    headers: {
      'User-Agent': 'curl/7.64.1',
    },
  });

  if (!cssRes.ok) {
    throw new Error(`Failed to fetch Google Fonts CSS: HTTP ${cssRes.status}`);
  }

  const cssText = await cssRes.text();
  const faces = parseFontFaces(cssText);

  for (const target of missing) {
    const face = faces.find(
      (f) => f.family === target.family && f.weight === target.weight && f.style === 'normal',
    );
    if (!face) {
      throw new Error(
        `Could not locate static TTF URL for ${target.family} (weight ${target.weight}) in Google Fonts CSS response.`,
      );
    }

    const res = await fetch(face.url);
    if (!res.ok) {
      throw new Error(`Failed to download ${target.filename}: HTTP ${res.status}`);
    }

    const buffer = Buffer.from(await res.arrayBuffer());
    if (!isValidFontBuffer(buffer)) {
      throw new Error(
        `Downloaded file ${target.filename} failed TTF/OTF signature or size check (${buffer.length} bytes).`,
      );
    }

    const dest = path.join(FONTS_DIR, target.filename);
    fs.writeFileSync(dest, buffer);
    console.log(`Saved ${target.filename} (${(buffer.length / 1024).toFixed(1)} KB)`);
  }

  console.log(`Done. Fonts ready in ${FONTS_DIR}`);
}

main().catch((err) => {
  console.error('Font fetch failed:', err.message);
  process.exit(1);
});
