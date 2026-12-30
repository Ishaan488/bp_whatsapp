import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';

const FONT_FILES = [
  { name: 'Instrument Serif', weight: 400, style: 'normal', file: 'InstrumentSerif-Regular.ttf' },
  { name: 'Inter', weight: 400, style: 'normal', file: 'Inter-Regular.ttf' },
  { name: 'Inter', weight: 500, style: 'normal', file: 'Inter-Medium.ttf' },
  { name: 'Inter', weight: 600, style: 'normal', file: 'Inter-SemiBold.ttf' },
  { name: 'Inter', weight: 700, style: 'normal', file: 'Inter-Bold.ttf' },
  { name: 'Noto Sans Devanagari', weight: 400, style: 'normal', file: 'NotoSansDevanagari-Regular.ttf' },
  { name: 'Noto Sans Devanagari', weight: 600, style: 'normal', file: 'NotoSansDevanagari-SemiBold.ttf' },
  { name: 'Noto Sans Devanagari', weight: 700, style: 'normal', file: 'NotoSansDevanagari-Bold.ttf' },
];

export const CANVAS_DIMENSIONS = {
  portrait: { width: 1080, height: 1350, ratioLabel: '4:5' },
  landscape: { width: 1440, height: 1080, ratioLabel: '4:3' },
};

export const VALID_ORIENTATIONS = Object.keys(CANVAS_DIMENSIONS);

const MAX_CACHE_ENTRIES = 24;
const DEVANAGARI_RE = /[\u0900-\u097F]/;

export const POSTER_THEMES = {
  warm_paper: {
    id: 'warm_paper',
    label: 'Heritage Parchment',
    outerMarginBg: '#efe2c8',
    canvasBg: '#f6ebd6',
    frameBorder: '#c9b38c',
    dateText: '#221a13',
    accent: '#8b1619',
    pillText: '#fffaf0',
    photoMatBg: '#faf3e4',
    leadHeadline: '#8b1619',
    bodyText: '#1e1915',
    divider: '#d8c5a3',
    footerRule: '#8b1619',
    footerDarkMode: false,
    swatch: ['#f6ebd6', '#8b1619', '#221a13'],
  },
  festive_saffron: {
    id: 'festive_saffron',
    label: 'Royal Saffron',
    outerMarginBg: '#f2dfbe',
    canvasBg: '#fbf1dc',
    frameBorder: '#d9b882',
    dateText: '#3a1015',
    accent: '#b44308',
    pillText: '#fff9ef',
    photoMatBg: '#fffaf0',
    leadHeadline: '#9a2b0c',
    bodyText: '#261712',
    divider: '#e2c799',
    footerRule: '#9a2b0c',
    footerDarkMode: false,
    swatch: ['#fbf1dc', '#b44308', '#3a1015'],
  },
  slate_minimal: {
    id: 'slate_minimal',
    label: 'Archival Navy',
    outerMarginBg: '#dfe6ef',
    canvasBg: '#f4f7fb',
    frameBorder: '#bcc9da',
    dateText: '#0f172a',
    accent: '#183661',
    pillText: '#f8fafc',
    photoMatBg: '#ffffff',
    leadHeadline: '#183661',
    bodyText: '#1e293b',
    divider: '#cfd9e6',
    footerRule: '#183661',
    footerDarkMode: false,
    swatch: ['#f4f7fb', '#183661', '#0f172a'],
  },
  charcoal_gold: {
    id: 'charcoal_gold',
    label: 'Obsidian Gold',
    outerMarginBg: '#111215',
    canvasBg: '#191b20',
    frameBorder: '#3e3729',
    dateText: '#faf5ea',
    accent: '#dca94b',
    pillText: '#17140e',
    photoMatBg: '#22242b',
    leadHeadline: '#ecc06b',
    bodyText: '#ede8dc',
    divider: '#30333d',
    footerRule: '#594a2e',
    footerDarkMode: true,
    swatch: ['#191b20', '#dca94b', '#faf5ea'],
  },
};

export const VALID_THEME_IDS = ['auto', ...Object.keys(POSTER_THEMES)];

// Permanent locked Bajpai Printers brand identity
const BAJPAI_BRAND = {
  redLight: '#9e191c',
  redDark: '#f05252',
  navyLight: '#16325c',
  navyDark: '#93c5fd',
  inkLight: '#18181b',
  inkDark: '#f4f4f5',
  subInkLight: '#222630',
  subInkDark: '#d4d4d8',
  cmyk: ['#f5d523', '#e5007e', '#00a3e0', '#18181b'],
  cmykDark: ['#f5d523', '#e5007e', '#00a3e0', '#e4e4e7'],
  address: '35, Jagannath Ganj, Unnao - 209 801 (U.P.)',
  contactLine1: '8009334488 (Rahul Bajpai)  |  For Flex: 8604334488 (Saurabh Chauhan)',
  contactLine2: '8090334488 . 7080334488 (Office)',
};

/* --- Pure-JS Color Math for WCAG-Safe Topic-Adaptive Palettes --- */
function parseHex(hex) {
  if (typeof hex !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(hex.trim())) return null;
  const clean = hex.trim().slice(1);
  return {
    r: parseInt(clean.slice(0, 2), 16),
    g: parseInt(clean.slice(2, 4), 16),
    b: parseInt(clean.slice(4, 6), 16),
  };
}

function rgbToHex({ r, g, b }) {
  const clamp = (n) => Math.max(0, Math.min(255, Math.round(n)));
  return `#${[clamp(r), clamp(g), clamp(b)].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
}

function mixHex(hexA, hexB, weightB = 0.5) {
  const a = parseHex(hexA);
  const b = parseHex(hexB);
  if (!a || !b) return hexA;
  const w = Math.max(0, Math.min(1, weightB));
  return rgbToHex({
    r: a.r * (1 - w) + b.r * w,
    g: a.g * (1 - w) + b.g * w,
    b: a.b * (1 - w) + b.b * w,
  });
}

function relativeLuminance(hex) {
  const rgb = parseHex(hex);
  if (!rgb) return 0.5;
  const toLinear = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * toLinear(rgb.r) + 0.7152 * toLinear(rgb.g) + 0.0722 * toLinear(rgb.b);
}

function contrastRatio(hexA, hexB) {
  const l1 = relativeLuminance(hexA);
  const l2 = relativeLuminance(hexB);
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function ensureReadableAccent(accentHex, canvasHex, isDark) {
  let candidate = accentHex;
  const target = isDark ? '#ffffff' : '#120e0c';
  for (let i = 0; i < 12; i += 1) {
    if (contrastRatio(candidate, canvasHex) >= 4.6) return candidate;
    candidate = mixHex(candidate, target, 0.14);
  }
  return candidate;
}

function inferTopicPaletteFromText(text = '') {
  const s = String(text || '').toLowerCase();
  if (/(freedom|independence|bose|gandhi|tiranga|flag|republic|azad|revolution|swaraj|port blair|andaman|स्वतंत्रता|तिरंगा|नेताजी|आज़ादी|सुभाष|पोर्ट ब्लेयर|अंडमान)/.test(s)) {
    return { name: 'Saffron Heritage', canvas_bg: '#fbf2df', accent: '#b8420c', dark_mode: false };
  }
  if (/(space|isro|nasa|moon|rocket|cosmos|astron|satellite|planet|chandrayaan|अंतरिक्ष|चंद्रयान|चंद्रमा|इसरो|उपग्रह)/.test(s)) {
    return { name: 'Cosmic Indigo', canvas_bg: '#141926', accent: '#e2a93b', dark_mode: true };
  }
  if (/(nature|forest|tree|river|ocean|island|environment|earth|plant|botan|green|पर्यावरण|प्रकृति|द्वीप|नदी)/.test(s)) {
    return { name: 'Botanical Sage', canvas_bg: '#eff5f0', accent: '#1d5c3e', dark_mode: false };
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
  return { name: 'Heritage Parchment', canvas_bg: '#f6ebd6', accent: '#8b1619', dark_mode: false };
}

function parseCustomPalette(raw) {
  if (!raw) return null;
  if (typeof raw === 'object') return raw;
  if (typeof raw === 'string') {
    try {
      return JSON.parse(raw);
    } catch {
      return null;
    }
  }
  return null;
}

export function deriveThemeFromCustomPalette(rawPalette, fallbackText = '') {
  const parsed = parseCustomPalette(rawPalette);
  const base =
    parsed?.canvas_bg && parsed?.accent && parseHex(parsed.canvas_bg) && parseHex(parsed.accent)
      ? parsed
      : inferTopicPaletteFromText(fallbackText);

  const rawLum = relativeLuminance(base.canvas_bg);
  const isDark = typeof base.dark_mode === 'boolean' ? base.dark_mode && rawLum < 0.35 : rawLum < 0.25;

  let canvasBg = base.canvas_bg;
  if (!isDark && relativeLuminance(canvasBg) < 0.8) {
    canvasBg = mixHex(canvasBg, '#fcfaf5', 0.65);
  } else if (isDark && relativeLuminance(canvasBg) > 0.08) {
    canvasBg = mixHex(canvasBg, '#111216', 0.55);
  }

  const accent = ensureReadableAccent(base.accent, canvasBg, isDark);
  const pillText = contrastRatio('#fffdf9', accent) >= contrastRatio('#161412', accent) ? '#fffdf9' : '#161412';

  if (isDark) {
    const outerMarginBg = mixHex(canvasBg, '#07080a', 0.38);
    const frameBorder = mixHex(canvasBg, accent, 0.32);
    const divider = mixHex(canvasBg, '#ffffff', 0.14);
    const photoMatBg = mixHex(canvasBg, '#ffffff', 0.06);
    const dateText = '#faf5ea';
    const bodyText = '#ede8dc';
    return {
      id: 'auto',
      label: base.name || 'Topic palette',
      outerMarginBg,
      canvasBg,
      frameBorder,
      dateText,
      accent,
      pillText,
      photoMatBg,
      leadHeadline: mixHex(accent, '#ffffff', 0.18),
      bodyText,
      divider,
      footerRule: mixHex(accent, canvasBg, 0.35),
      footerDarkMode: true,
      swatch: [canvasBg, accent, dateText],
    };
  }

  const outerMarginBg = mixHex(canvasBg, accent, 0.075);
  const frameBorder = mixHex(canvasBg, accent, 0.28);
  const divider = mixHex(canvasBg, accent, 0.17);
  const photoMatBg = mixHex(canvasBg, '#ffffff', 0.6);
  const dateText = mixHex('#181512', accent, 0.12);
  const bodyText = '#1e1a17';

  return {
    id: 'auto',
    label: base.name || 'Topic palette',
    outerMarginBg,
    canvasBg,
    frameBorder,
    dateText,
    accent,
    pillText,
    photoMatBg,
    leadHeadline: accent,
    bodyText,
    divider,
    footerRule: accent,
    footerDarkMode: false,
    swatch: [canvasBg, accent, dateText],
  };
}

export function resolveDraftTheme(draft = {}) {
  const themeId = draft.theme || 'auto';
  if (themeId !== 'auto' && POSTER_THEMES[themeId]) {
    return POSTER_THEMES[themeId];
  }
  const fallbackText = `${draft.topic || ''} ${draft.title || ''} ${draft.body_text || ''}`;
  return deriveThemeFromCustomPalette(draft.custom_palette, fallbackText);
}

function getOrientation(raw) {
  return raw === 'landscape' ? 'landscape' : 'portrait';
}

function h(type, props = {}, ...children) {
  const flatChildren = children.flat().filter((c) => c !== null && c !== undefined && c !== false);
  const finalProps = { ...props };
  if (flatChildren.length === 1) {
    finalProps.children = flatChildren[0];
  } else if (flatChildren.length > 1) {
    finalProps.children = flatChildren;
  }
  return { type, props: finalProps };
}

function hasDevanagari(text) {
  return DEVANAGARI_RE.test(String(text || ''));
}

function getHeaderTypography(title, isHindi, isLandscape) {
  const len = String(title || '').length;
  const scale = isLandscape ? 0.92 : 1;
  if (len <= 14) return { fontSize: Math.round((isHindi ? 62 : 68) * scale), lineHeight: isHindi ? 1.12 : 1.04 };
  if (len <= 24) return { fontSize: Math.round((isHindi ? 50 : 54) * scale), lineHeight: isHindi ? 1.14 : 1.06 };
  if (len <= 38) return { fontSize: Math.round((isHindi ? 40 : 44) * scale), lineHeight: isHindi ? 1.16 : 1.08 };
  return { fontSize: Math.round((isHindi ? 34 : 38) * scale), lineHeight: 1.18 };
}

function getLeadHeadlineTypography(leadLine, isHindi, hasPhoto, isLandscape) {
  const len = String(leadLine || '').length;
  if (isLandscape) {
    if (len <= 44) return { fontSize: isHindi ? 52 : 48, lineHeight: isHindi ? 1.24 : 1.15 };
    if (len <= 68) return { fontSize: isHindi ? 48 : 44, lineHeight: isHindi ? 1.26 : 1.16 };
    if (len <= 95) return { fontSize: isHindi ? 42 : 38, lineHeight: isHindi ? 1.28 : 1.18 };
    return { fontSize: 34, lineHeight: 1.26 };
  }

  const boost = hasPhoto ? 0 : 6;
  if (len <= 46) return { fontSize: (isHindi ? 52 : 48) + boost, lineHeight: isHindi ? 1.26 : 1.18 };
  if (len <= 68) return { fontSize: (isHindi ? 48 : 44) + boost, lineHeight: isHindi ? 1.28 : 1.2 };
  if (len <= 95) return { fontSize: (isHindi ? 40 : 37) + boost, lineHeight: isHindi ? 1.3 : 1.22 };
  return { fontSize: (isHindi ? 34 : 31) + boost, lineHeight: 1.28 };
}

function getBulletsTypography(bullets, isHindi, hasPhoto, isLandscape) {
  const count = bullets.length;
  const totalChars = bullets.reduce((sum, b) => sum + b.length, 0);
  const lh = isHindi ? 1.44 : 1.4;

  if (isLandscape) {
    if (count <= 4 && totalChars <= 260) return { fontSize: isHindi ? 30.5 : 28.5, lineHeight: lh, rowPad: 22 };
    if (count <= 4 && totalChars <= 340) return { fontSize: isHindi ? 28.5 : 26.5, lineHeight: lh, rowPad: 19 };
    if (count <= 5 && totalChars <= 420) return { fontSize: isHindi ? 25 : 23.5, lineHeight: 1.38, rowPad: 15 };
    return { fontSize: 22, lineHeight: 1.34, rowPad: 12 };
  }

  if (!hasPhoto) {
    if (count <= 4 && totalChars <= 300) return { fontSize: isHindi ? 32 : 30, lineHeight: lh, rowPad: 20 };
    return { fontSize: isHindi ? 28 : 26, lineHeight: lh, rowPad: 16 };
  }

  if (count <= 4 && totalChars <= 250) {
    return { fontSize: isHindi ? 28.5 : 26.5, lineHeight: lh, rowPad: 18 };
  }
  if (count <= 4 && totalChars <= 330) {
    return { fontSize: isHindi ? 26.5 : 24.5, lineHeight: lh, rowPad: 15 };
  }
  if (count <= 5 && totalChars <= 400) {
    return { fontSize: isHindi ? 23.5 : 22, lineHeight: lh - 0.02, rowPad: 12 };
  }
  return { fontSize: 20, lineHeight: 1.35, rowPad: 9 };
}

function getMimeFromExt(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  return 'image/png';
}

function getImageDimensions(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 24) return null;
  // PNG: IHDR width/height at bytes 16..23
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  // JPEG: scan SOF0/SOF1/SOF2 markers
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < buf.length) {
      if (buf[offset] !== 0xff) break;
      const marker = buf[offset + 1];
      const len = buf.readUInt16BE(offset + 2);
      if ((marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7)) {
        return { height: buf.readUInt16BE(offset + 5), width: buf.readUInt16BE(offset + 7) };
      }
      if (len < 2) break;
      offset += 2 + len;
    }
  }
  return null;
}

function loadBgMedia(bgImagePath) {
  if (!bgImagePath || typeof bgImagePath !== 'string') return null;
  try {
    if (!fs.existsSync(bgImagePath)) return null;
    const buf = fs.readFileSync(bgImagePath);
    if (!buf.length) return null;
    const mime = getMimeFromExt(bgImagePath);
    const dims = getImageDimensions(buf);
    return {
      dataUri: `data:${mime};base64,${buf.toString('base64')}`,
      naturalWidth: dims?.width || 0,
      naturalHeight: dims?.height || 0,
    };
  } catch {
    return null;
  }
}

function getBgFileStamp(bgImagePath) {
  if (!bgImagePath || typeof bgImagePath !== 'string') return '';
  try {
    const stat = fs.statSync(bgImagePath);
    return `${bgImagePath}:${stat.size}:${Math.round(stat.mtimeMs)}`;
  } catch {
    return '';
  }
}

function normalizePhotoClarity(rawOpacity) {
  const num = Number(rawOpacity);
  if (!Number.isFinite(num)) return 0.98;
  return Math.max(0, Math.min(1, num));
}

export function computeVisualKey(draft) {
  const clarity = normalizePhotoClarity(draft.bg_opacity);
  const resolved = resolveDraftTheme(draft);

  const canonical = JSON.stringify({
    v: 9,
    orientation: getOrientation(draft.orientation),
    theme: draft.theme || 'auto',
    resolvedSwatch: resolved.swatch,
    language: String(draft.language || 'hi'),
    badge_text: String(draft.badge_text || '').trim(),
    title: String(draft.title || '').trim(),
    body_text: String(draft.body_text || '').trim(),
    bg_opacity: Number(clarity.toFixed(3)),
    bg_file: getBgFileStamp(draft.bg_image_path),
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

/**
 * Permanent, unchanging Bajpai Printers signature footer integrated directly onto the broadsheet canvas.
 */
function buildPermanentBajpaiFooter(theme, isLandscape = false) {
  const dark = Boolean(theme.footerDarkMode);
  const wordmarkColor = dark ? BAJPAI_BRAND.redDark : BAJPAI_BRAND.redLight;
  const navyColor = dark ? BAJPAI_BRAND.navyDark : BAJPAI_BRAND.navyLight;
  const inkColor = dark ? BAJPAI_BRAND.inkDark : BAJPAI_BRAND.inkLight;
  const subColor = dark ? BAJPAI_BRAND.subInkDark : BAJPAI_BRAND.subInkLight;
  const cmykPalette = dark ? BAJPAI_BRAND.cmykDark : BAJPAI_BRAND.cmyk;

  if (isLandscape) {
    return h(
      'div',
      {
        style: {
          marginTop: 'auto',
          width: '100%',
          display: 'flex',
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '28px',
          paddingTop: '14px',
          borderTop: `2.5px solid ${theme.footerRule}`,
          boxSizing: 'border-box',
          flexShrink: 0,
        },
      },
      // Left: Brand Lockup
      h(
        'div',
        {
          style: {
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'stretch',
            flexShrink: 0,
          },
        },
        h(
          'div',
          {
            style: {
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: '-2px',
            },
          },
          h(
            'div',
            {
              style: {
                display: 'flex',
                fontFamily: 'Instrument Serif, Inter',
                fontSize: '16px',
                color: subColor,
              },
            },
            'With best Compliments from',
          ),
          h(
            'div',
            { style: { display: 'flex', alignItems: 'center' } },
            ...cmykPalette.map((hex, i) =>
              h('div', {
                key: `cmyk-l-${i}`,
                style: { width: '30px', height: '7.5px', backgroundColor: hex, display: 'flex' },
              }),
            ),
          ),
        ),
        h(
          'div',
          {
            style: {
              display: 'flex',
              fontFamily: 'Inter',
              fontSize: '54px',
              fontWeight: 700,
              color: wordmarkColor,
              letterSpacing: '-0.032em',
              lineHeight: 0.98,
            },
          },
          'bajpai printers',
        ),
        h(
          'div',
          { style: { display: 'flex', justifyContent: 'flex-end', marginTop: '-2px' } },
          h(
            'span',
            {
              style: {
                fontFamily: 'Instrument Serif, Inter',
                fontSize: '20px',
                color: navyColor,
              },
            },
            'Serving Since 1962',
          ),
        ),
      ),

      // Right: Address & Contact Block (right-aligned cleanly)
      h(
        'div',
        {
          style: {
            display: 'flex',
            flexDirection: 'column',
            alignItems: 'flex-end',
            gap: '5px',
            fontFamily: 'Inter',
          },
        },
        h(
          'div',
          {
            style: {
              display: 'flex',
              fontSize: '21px',
              fontWeight: 600,
              color: inkColor,
              letterSpacing: '-0.01em',
            },
          },
          BAJPAI_BRAND.address,
        ),
        h(
          'div',
          {
            style: {
              display: 'flex',
              fontSize: '19px',
              fontWeight: 500,
              color: inkColor,
              letterSpacing: '-0.01em',
            },
          },
          BAJPAI_BRAND.contactLine1,
        ),
        h(
          'div',
          {
            style: {
              display: 'flex',
              fontSize: '20px',
              fontWeight: 600,
              color: inkColor,
              letterSpacing: '-0.005em',
            },
          },
          BAJPAI_BRAND.contactLine2,
        ),
      ),
    );
  }

  // Portrait Centered Footer
  return h(
    'div',
    {
      style: {
        marginTop: 'auto',
        width: '100%',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        paddingTop: '18px',
        borderTop: `2.5px solid ${theme.footerRule}`,
        boxSizing: 'border-box',
        flexShrink: 0,
      },
    },
    h(
      'div',
      {
        style: {
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'stretch',
          boxSizing: 'border-box',
        },
      },
      h(
        'div',
        {
          style: {
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            marginBottom: '-3px',
          },
        },
        h(
          'div',
          {
            style: {
              display: 'flex',
              fontFamily: 'Instrument Serif, Inter',
              fontSize: '18px',
              color: subColor,
              letterSpacing: '0.01em',
            },
          },
          'With best Compliments from',
        ),
        h(
          'div',
          { style: { display: 'flex', alignItems: 'center' } },
          ...cmykPalette.map((hex, i) =>
            h('div', {
              key: `cmyk-${i}`,
              style: { width: '36px', height: '8.5px', backgroundColor: hex, display: 'flex' },
            }),
          ),
        ),
      ),
      h(
        'div',
        {
          style: {
            display: 'flex',
            justifyContent: 'center',
            fontFamily: 'Inter',
            fontSize: '64px',
            fontWeight: 700,
            color: wordmarkColor,
            letterSpacing: '-0.032em',
            lineHeight: 0.98,
          },
        },
        'bajpai printers',
      ),
      h(
        'div',
        { style: { display: 'flex', justifyContent: 'flex-end', marginTop: '-2px' } },
        h(
          'span',
          {
            style: {
              fontFamily: 'Instrument Serif, Inter',
              fontSize: '23px',
              color: navyColor,
              letterSpacing: '0.01em',
            },
          },
          'Serving Since 1962',
        ),
      ),
    ),
    h(
      'div',
      {
        style: {
          width: '100%',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: '5px',
          marginTop: '6px',
          fontFamily: 'Inter',
        },
      },
      h(
        'div',
        {
          style: {
            display: 'flex',
            fontSize: '21px',
            fontWeight: 600,
            color: inkColor,
            letterSpacing: '-0.01em',
          },
        },
        BAJPAI_BRAND.address,
      ),
      h(
        'div',
        {
          style: {
            display: 'flex',
            fontSize: '19.5px',
            fontWeight: 500,
            color: inkColor,
            letterSpacing: '-0.01em',
          },
        },
        BAJPAI_BRAND.contactLine1,
      ),
      h(
        'div',
        {
          style: {
            display: 'flex',
            fontSize: '21px',
            fontWeight: 600,
            color: inkColor,
            letterSpacing: '-0.005em',
          },
        },
        BAJPAI_BRAND.contactLine2,
      ),
    ),
  );
}

function buildMasthead(titleText, badgeText, theme, headerStyle, titleIsDevanagari, badgeIsDevanagari, marginBottom) {
  return h(
    'div',
    {
      style: {
        width: '100%',
        display: 'flex',
        alignItems: 'center',
        gap: '18px',
        marginBottom: `${marginBottom}px`,
        boxSizing: 'border-box',
        flexShrink: 0,
      },
    },
    h('div', {
      style: {
        width: '10px',
        height: `${Math.round(headerStyle.fontSize * 0.92)}px`,
        backgroundColor: theme.accent,
        flexShrink: 0,
        display: 'flex',
      },
    }),
    h(
      'div',
      {
        style: {
          display: 'flex',
          fontFamily: titleIsDevanagari ? 'Noto Sans Devanagari' : 'Instrument Serif, Inter',
          fontWeight: 700,
          fontSize: `${headerStyle.fontSize}px`,
          lineHeight: headerStyle.lineHeight,
          letterSpacing: titleIsDevanagari ? '-0.01em' : '-0.02em',
          color: theme.dateText,
          flexShrink: 0,
        },
      },
      titleText,
    ),
    h('div', {
      style: {
        flexGrow: 1,
        height: '2px',
        backgroundColor: theme.accent,
        opacity: 0.78,
        marginLeft: '8px',
        marginRight: '-18px',
        display: 'flex',
      },
    }),
    h(
      'div',
      {
        style: {
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '10px 26px',
          borderRadius: '999px',
          backgroundColor: theme.accent,
          color: theme.pillText,
          fontFamily: badgeIsDevanagari ? 'Noto Sans Devanagari' : 'Inter',
          fontSize: badgeIsDevanagari ? '22px' : '16px',
          fontWeight: 700,
          letterSpacing: badgeIsDevanagari ? '0.01em' : '0.1em',
          flexShrink: 0,
          boxSizing: 'border-box',
        },
      },
      badgeIsDevanagari ? badgeText : badgeText.toUpperCase(),
    ),
  );
}

/**
 * Pixel-exact double-matted archival photograph frame (eliminates Satori % flex alignment drift).
 * Automatically uses upper-third focal positioning when a portrait/square photo sits in a wide frame
 * so faces and heads are never cropped off.
 */
function buildPhotoFrame({ bgMedia, theme, photoClarity, frameWidth, imgHeight, marginBottom = 0 }) {
  const borderW = 2;
  const matPad = 10;
  const innerWidth = frameWidth - borderW * 2 - matPad * 2;

  const boxRatio = innerWidth / imgHeight;
  const imgRatio =
    bgMedia?.naturalWidth && bgMedia?.naturalHeight
      ? bgMedia.naturalWidth / bgMedia.naturalHeight
      : 1.33;
  // Portrait or square photo inside a wide horizontal box -> frame upper third to protect faces
  const focalPos = boxRatio > 1.4 && imgRatio < 1.15 ? 'center 18%' : 'center';

  return h(
    'div',
    {
      style: {
        width: `${frameWidth}px`,
        borderRadius: '14px',
        border: `${borderW}px solid ${theme.accent}`,
        backgroundColor: theme.photoMatBg,
        padding: `${matPad}px`,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        marginBottom: marginBottom ? `${marginBottom}px` : '0px',
        boxSizing: 'border-box',
        flexShrink: 0,
      },
    },
    h(
      'div',
      {
        style: {
          width: `${innerWidth}px`,
          height: `${imgHeight}px`,
          overflow: 'hidden',
          borderRadius: '6px',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: theme.outerMarginBg,
          flexShrink: 0,
        },
      },
      h('img', {
        src: bgMedia.dataUri,
        width: innerWidth,
        height: imgHeight,
        style: {
          width: `${innerWidth}px`,
          height: `${imgHeight}px`,
          objectFit: 'cover',
          objectPosition: focalPos,
          opacity: photoClarity,
        },
      }),
    ),
  );
}

function buildBulletList(bulletLines, bulletStyle, theme, { stretch = false } = {}) {
  if (bulletLines.length === 0) return null;
  return h(
    'div',
    {
      style: {
        width: '100%',
        flexGrow: stretch ? 1 : 0,
        display: 'flex',
        flexDirection: 'column',
        justifyContent: stretch ? 'space-between' : 'flex-start',
        boxSizing: 'border-box',
      },
    },
    ...bulletLines.map((line, idx) =>
      h(
        'div',
        {
          key: String(idx),
          style: {
            width: '100%',
            display: 'flex',
            alignItems: 'flex-start',
            gap: '16px',
            paddingTop: idx === 0 ? '4px' : `${bulletStyle.rowPad}px`,
            paddingBottom: idx < bulletLines.length - 1 ? `${bulletStyle.rowPad}px` : '4px',
            borderBottom: idx < bulletLines.length - 1 ? `1.5px solid ${theme.divider}` : 'none',
            boxSizing: 'border-box',
          },
        },
        h('div', {
          style: {
            width: '11px',
            height: '11px',
            backgroundColor: theme.accent,
            marginTop: `${Math.round(bulletStyle.fontSize * 0.46)}px`,
            flexShrink: 0,
            display: 'flex',
          },
        }),
        h(
          'div',
          {
            style: {
              display: 'flex',
              flexGrow: 1,
              fontFamily: hasDevanagari(line)
                ? 'Noto Sans Devanagari, Inter'
                : 'Inter, Noto Sans Devanagari',
              fontSize: `${bulletStyle.fontSize}px`,
              fontWeight: 500,
              lineHeight: bulletStyle.lineHeight,
              color: theme.bodyText,
            },
          },
          line,
        ),
      ),
    ),
  );
}

function buildPosterTree(draft, bgMedia) {
  const theme = resolveDraftTheme(draft);
  const orientation = getOrientation(draft.orientation);
  const isLandscape = orientation === 'landscape';
  const dims = CANVAS_DIMENSIONS[orientation];

  const badgeText = String(draft.badge_text || 'आज का इतिहास').trim();
  const titleText = String(draft.title || '28 दिसंबर').trim();
  const allLines = String(draft.body_text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const safeLines = allLines.length > 0 ? allLines : ['अपनी पोस्टर सामग्री यहाँ लिखें।'];
  const leadHeadline = safeLines[0];
  const bulletLines = safeLines.slice(1);

  const titleIsDevanagari = hasDevanagari(titleText);
  const leadIsDevanagari = hasDevanagari(leadHeadline);
  const bulletsDevanagari = bulletLines.some(hasDevanagari) || draft.language === 'hi';
  const badgeIsDevanagari = hasDevanagari(badgeText);

  const photoClarity = normalizePhotoClarity(draft.bg_opacity);
  const showPhoto = Boolean(bgMedia?.dataUri && photoClarity > 0.02);

  const headerStyle = getHeaderTypography(titleText, titleIsDevanagari, isLandscape);
  const leadStyle = getLeadHeadlineTypography(leadHeadline, leadIsDevanagari, showPhoto, isLandscape);
  const bulletStyle = getBulletsTypography(bulletLines, bulletsDevanagari, showPhoto, isLandscape);

  if (isLandscape) {
    // 1440 x 1080 (4:3) Landscape Editorial Broadsheet Spread
    // Exact photo frame outer height = 620 + 20 (mat) + 4 (border) = 644px
    const photoFrameWidth = 532;
    const photoImgHeight = 620;
    const spreadHeight = photoImgHeight + 24;

    return h(
      'div',
      {
        style: {
          width: `${dims.width}px`,
          height: `${dims.height}px`,
          backgroundColor: theme.outerMarginBg,
          padding: '14px',
          display: 'flex',
          flexDirection: 'column',
          boxSizing: 'border-box',
        },
      },
      h(
        'div',
        {
          style: {
            width: '100%',
            height: '100%',
            backgroundColor: theme.canvasBg,
            border: `2px solid ${theme.frameBorder}`,
            padding: '26px 40px 20px 40px',
            display: 'flex',
            flexDirection: 'column',
            boxSizing: 'border-box',
          },
        },
        buildMasthead(titleText, badgeText, theme, headerStyle, titleIsDevanagari, badgeIsDevanagari, 22),

        // Middle 2-Column Editorial Spread (exact height alignment between photo & copy)
        h(
          'div',
          {
            style: {
              width: '100%',
              flexGrow: 1,
              display: 'flex',
              flexDirection: 'row',
              alignItems: 'center',
              gap: '38px',
              paddingBottom: '18px',
              boxSizing: 'border-box',
            },
          },
          showPhoto
            ? buildPhotoFrame({
                bgMedia,
                theme,
                photoClarity,
                frameWidth: photoFrameWidth,
                imgHeight: photoImgHeight,
              })
            : null,
          h(
            'div',
            {
              style: {
                flexGrow: 1,
                height: `${spreadHeight}px`,
                display: 'flex',
                flexDirection: 'column',
                justifyContent: 'space-between',
                paddingTop: '10px',
                paddingBottom: '10px',
                boxSizing: 'border-box',
              },
            },
            h(
              'div',
              {
                style: {
                  width: '100%',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '14px',
                  marginBottom: bulletLines.length > 0 ? '20px' : '0px',
                  boxSizing: 'border-box',
                },
              },
              h('div', {
                style: {
                  width: '72px',
                  height: '4px',
                  backgroundColor: theme.accent,
                  display: 'flex',
                },
              }),
              h(
                'div',
                {
                  style: {
                    width: '100%',
                    display: 'flex',
                    justifyContent: showPhoto ? 'flex-start' : 'center',
                    textAlign: showPhoto ? 'left' : 'center',
                    fontFamily: leadIsDevanagari ? 'Noto Sans Devanagari, Inter' : 'Instrument Serif, Inter',
                    fontSize: `${leadStyle.fontSize}px`,
                    fontWeight: 700,
                    lineHeight: leadStyle.lineHeight,
                    color: theme.leadHeadline,
                    boxSizing: 'border-box',
                  },
                },
                leadHeadline,
              ),
            ),
            buildBulletList(bulletLines, bulletStyle, theme, { stretch: true }),
          ),
        ),

        buildPermanentBajpaiFooter(theme, true),
      ),
    );
  }

  // 1080 x 1350 (4:5) Portrait Editorial Broadsheet
  // Inner content width = 1080 - 28 (outer) - 4 (border) - 84 (horiz pad) = 964px
  const portraitFrameWidth = 964;
  const portraitPhotoHeight = 388;

  return h(
    'div',
    {
      style: {
        width: `${dims.width}px`,
        height: `${dims.height}px`,
        backgroundColor: theme.outerMarginBg,
        padding: '14px',
        display: 'flex',
        flexDirection: 'column',
        boxSizing: 'border-box',
      },
    },
    h(
      'div',
      {
        style: {
          width: '100%',
          height: '100%',
          backgroundColor: theme.canvasBg,
          border: `2px solid ${theme.frameBorder}`,
          padding: '28px 42px 24px 42px',
          display: 'flex',
          flexDirection: 'column',
          boxSizing: 'border-box',
        },
      },
      buildMasthead(titleText, badgeText, theme, headerStyle, titleIsDevanagari, badgeIsDevanagari, 20),

      showPhoto
        ? buildPhotoFrame({
            bgMedia,
            theme,
            photoClarity,
            frameWidth: portraitFrameWidth,
            imgHeight: portraitPhotoHeight,
            marginBottom: 14,
          })
        : null,

      // Vertically balanced story block — fills available space evenly with zero awkward bottom void
      h(
        'div',
        {
          style: {
            width: '100%',
            flexGrow: 1,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            paddingTop: '6px',
            paddingBottom: '12px',
            boxSizing: 'border-box',
          },
        },
        h(
          'div',
          {
            style: {
              width: '100%',
              display: 'flex',
              justifyContent: 'center',
              textAlign: 'center',
              fontFamily: leadIsDevanagari ? 'Noto Sans Devanagari, Inter' : 'Instrument Serif, Inter',
              fontSize: `${leadStyle.fontSize}px`,
              fontWeight: 700,
              lineHeight: leadStyle.lineHeight,
              color: theme.leadHeadline,
              padding: '0 28px',
              marginBottom: bulletLines.length > 0 ? '24px' : '0px',
              boxSizing: 'border-box',
            },
          },
          leadHeadline,
        ),
        buildBulletList(bulletLines, bulletStyle, theme),
      ),

      buildPermanentBajpaiFooter(theme, false),
    ),
  );
}

export function createPosterRenderer({ fontsDir }) {
  let cachedFonts = null;
  const pngCache = new Map();

  function loadFonts() {
    if (cachedFonts) return cachedFonts;

    const loaded = [];
    const missing = [];

    for (const spec of FONT_FILES) {
      const fullPath = path.join(fontsDir, spec.file);
      if (!fs.existsSync(fullPath)) {
        missing.push(fullPath);
        continue;
      }
      loaded.push({
        name: spec.name,
        data: fs.readFileSync(fullPath),
        weight: spec.weight,
        style: spec.style,
      });
    }

    if (missing.length > 0) {
      throw new Error(
        `Missing required poster font file(s): ${missing.join(', ')}. Run "node scripts/fetch-fonts.js" (or "npm run fetch-fonts") first.`,
      );
    }

    cachedFonts = loaded;
    return cachedFonts;
  }

  async function renderPoster(draft) {
    const visualKey = computeVisualKey(draft);
    const cached = pngCache.get(visualKey);
    if (cached) {
      pngCache.delete(visualKey);
      pngCache.set(visualKey, cached);
      return cached;
    }

    const fonts = loadFonts();
    const bgMedia = loadBgMedia(draft.bg_image_path);
    const orientation = getOrientation(draft.orientation);
    const dims = CANVAS_DIMENSIONS[orientation];
    const element = buildPosterTree(draft, bgMedia);

    const svg = await satori(element, {
      width: dims.width,
      height: dims.height,
      fonts,
    });

    const resvg = new Resvg(svg, {
      fitTo: { mode: 'width', value: dims.width },
    });
    const pngData = resvg.render();
    const pngBuffer = Buffer.from(pngData.asPng());
    const mediaHash = crypto.createHash('sha256').update(pngBuffer).digest('hex');

    const result = { pngBuffer, mediaHash, width: dims.width, height: dims.height };
    pngCache.set(visualKey, result);
    if (pngCache.size > MAX_CACHE_ENTRIES) {
      const oldestKey = pngCache.keys().next().value;
      pngCache.delete(oldestKey);
    }

    return result;
  }

  return {
    renderPoster,
    computeVisualKey,
    resolveDraftTheme,
    themes: POSTER_THEMES,
  };
}
