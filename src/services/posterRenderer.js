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

const CANVAS_SIZE = 1080;
const MAX_CACHE_ENTRIES = 20;
const DEVANAGARI_RE = /[\u0900-\u097F]/;

export const POSTER_THEMES = {
  charcoal_gold: {
    id: 'charcoal_gold',
    label: 'Charcoal Gold',
    outerBg: '#141311',
    headerText: '#f7f1e3',
    pillBg: '#26221c',
    pillBorder: '#57482d',
    pillText: '#e6c37a',
    cardBg: '#1e1c18',
    cardBorder: '#353027',
    scrimBg: 'rgba(24, 22, 18, 0.42)',
    accentBar: '#d8b062',
    bodyText: '#f2ece0',
    footerBg: '#26221b',
    footerBorder: '#3d3528',
    footerTitle: '#f7f1e3',
    footerSub: '#c5b89e',
    swatch: ['#141311', '#d8b062', '#f7f1e3'],
  },
  warm_paper: {
    id: 'warm_paper',
    label: 'Warm Paper',
    outerBg: '#efe9dd',
    headerText: '#231f1a',
    pillBg: '#f9f5ec',
    pillBorder: '#d3c2a4',
    pillText: '#8f4f28',
    cardBg: '#fcfaf4',
    cardBorder: '#dfd4c1',
    scrimBg: 'rgba(252, 250, 244, 0.48)',
    accentBar: '#b56534',
    bodyText: '#2c261f',
    footerBg: '#25201a',
    footerBorder: '#3b3329',
    footerTitle: '#faf6ee',
    footerSub: '#d2c7b4',
    swatch: ['#efe9dd', '#b56534', '#231f1a'],
  },
  slate_minimal: {
    id: 'slate_minimal',
    label: 'Slate Minimal',
    outerBg: '#eef2f6',
    headerText: '#0f172a',
    pillBg: '#ecfdf5',
    pillBorder: '#a7f3d0',
    pillText: '#065f46',
    cardBg: '#ffffff',
    cardBorder: '#dbe3ec',
    scrimBg: 'rgba(255, 255, 255, 0.5)',
    accentBar: '#059669',
    bodyText: '#1e293b',
    footerBg: '#0f172a',
    footerBorder: '#1e293b',
    footerTitle: '#f8fafc',
    footerSub: '#94a3b8',
    swatch: ['#eef2f6', '#059669', '#0f172a'],
  },
  festive_saffron: {
    id: 'festive_saffron',
    label: 'Festive Saffron',
    outerBg: '#fbf5e9',
    headerText: '#5e1722',
    pillBg: '#fff0d6',
    pillBorder: '#e8b96a',
    pillText: '#9a4308',
    cardBg: '#fffdf8',
    cardBorder: '#ebd8b7',
    scrimBg: 'rgba(255, 253, 248, 0.48)',
    accentBar: '#d97706',
    bodyText: '#331c18',
    footerBg: '#5e1722',
    footerBorder: '#7b2230',
    footerTitle: '#fff7e8',
    footerSub: '#f3d1a3',
    swatch: ['#fbf5e9', '#d97706', '#5e1722'],
  },
};

export const VALID_THEME_IDS = Object.keys(POSTER_THEMES);

function getTheme(themeId) {
  return POSTER_THEMES[themeId] || POSTER_THEMES.charcoal_gold;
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

function getHeaderTypography(title, isHindi) {
  const len = String(title || '').length;
  if (len <= 14) return { fontSize: isHindi ? 76 : 84, lineHeight: isHindi ? 1.18 : 1.04 };
  if (len <= 24) return { fontSize: isHindi ? 64 : 74, lineHeight: isHindi ? 1.18 : 1.06 };
  if (len <= 38) return { fontSize: isHindi ? 52 : 60, lineHeight: isHindi ? 1.2 : 1.08 };
  return { fontSize: isHindi ? 44 : 48, lineHeight: isHindi ? 1.22 : 1.1 };
}

function getBodyTypography(lines, isHindi) {
  const count = lines.length;
  const totalChars = lines.reduce((sum, line) => sum + line.length, 0);
  const lh = isHindi ? 1.56 : 1.48;

  if (count <= 5 && totalChars <= 300) {
    return { fontSize: isHindi ? 28 : 27, lineHeight: lh, gap: 20 };
  }
  if (count <= 6 && totalChars <= 440) {
    return { fontSize: isHindi ? 24 : 24, lineHeight: lh - 0.04, gap: 15 };
  }
  if (count <= 7 && totalChars <= 600) {
    return { fontSize: 21, lineHeight: lh - 0.08, gap: 12 };
  }
  return { fontSize: 19, lineHeight: lh - 0.1, gap: 10 };
}

function getMimeFromExt(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  return 'image/png';
}

function loadBgDataUri(bgImagePath) {
  if (!bgImagePath || typeof bgImagePath !== 'string') return null;
  try {
    if (!fs.existsSync(bgImagePath)) return null;
    const buf = fs.readFileSync(bgImagePath);
    if (!buf.length) return null;
    const mime = getMimeFromExt(bgImagePath);
    return `data:${mime};base64,${buf.toString('base64')}`;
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

export function computeVisualKey(draft) {
  const opacity = Number.isFinite(Number(draft.bg_opacity))
    ? Math.max(0, Math.min(0.35, Number(draft.bg_opacity)))
    : 0.14;

  const canonical = JSON.stringify({
    theme: getTheme(draft.theme).id,
    language: String(draft.language || 'hi'),
    badge_text: String(draft.badge_text || '').trim(),
    title: String(draft.title || '').trim(),
    body_text: String(draft.body_text || '').trim(),
    company_name: String(draft.company_name || '').trim(),
    company_tagline: String(draft.company_tagline || '').trim(),
    company_contact: String(draft.company_contact || '').trim(),
    bg_opacity: Number(opacity.toFixed(3)),
    bg_file: getBgFileStamp(draft.bg_image_path),
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

function buildPosterTree(draft, bgDataUri) {
  const theme = getTheme(draft.theme);
  const badgeText = String(draft.badge_text || 'ON THIS DAY').trim();
  const titleText = String(draft.title || 'Untitled Note').trim();
  const lines = String(draft.body_text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const safeLines = lines.length > 0 ? lines : ['Add your note lines in Compose Studio.'];
  const companyName = String(draft.company_name || 'Your Company').trim();
  const companyTagline = String(draft.company_tagline || '').trim();
  const companyContact = String(draft.company_contact || '').trim();

  const titleIsDevanagari = hasDevanagari(titleText);
  const bodyIsDevanagari = safeLines.some(hasDevanagari) || draft.language === 'hi';
  const badgeIsDevanagari = hasDevanagari(badgeText);
  const footerIsDevanagari =
    hasDevanagari(companyName) || hasDevanagari(companyTagline) || hasDevanagari(companyContact);

  const headerStyle = getHeaderTypography(titleText, titleIsDevanagari);
  const bodyStyle = getBodyTypography(safeLines, bodyIsDevanagari);
  const bgOpacity = Number.isFinite(Number(draft.bg_opacity))
    ? Math.max(0, Math.min(0.35, Number(draft.bg_opacity)))
    : 0.14;

  return h(
    'div',
    {
      style: {
        width: `${CANVAS_SIZE}px`,
        height: `${CANVAS_SIZE}px`,
        backgroundColor: theme.outerBg,
        padding: '40px',
        display: 'flex',
        flexDirection: 'column',
        gap: '22px',
        boxSizing: 'border-box',
        fontFamily: bodyIsDevanagari ? 'Noto Sans Devanagari, Inter' : 'Inter, Noto Sans Devanagari',
        color: theme.bodyText,
      },
    },
    // ZONE 1: TOP HEADER ROW
    h(
      'div',
      {
        style: {
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '20px',
          padding: '4px 8px 0 8px',
          boxSizing: 'border-box',
          flexShrink: 0,
        },
      },
      h(
        'div',
        {
          style: {
            display: 'flex',
            fontFamily: titleIsDevanagari ? 'Noto Sans Devanagari' : 'Instrument Serif, Inter',
            fontWeight: titleIsDevanagari ? 700 : 400,
            fontSize: `${headerStyle.fontSize}px`,
            lineHeight: headerStyle.lineHeight,
            letterSpacing: titleIsDevanagari ? '0em' : '-0.02em',
            color: theme.headerText,
            maxWidth: '72%',
          },
        },
        titleText,
      ),
      h(
        'div',
        {
          style: {
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '10px 20px',
            borderRadius: '999px',
            backgroundColor: theme.pillBg,
            border: `1.5px solid ${theme.pillBorder}`,
            color: theme.pillText,
            fontFamily: badgeIsDevanagari ? 'Noto Sans Devanagari' : 'Inter',
            fontSize: badgeIsDevanagari ? '18px' : '15px',
            fontWeight: 700,
            letterSpacing: badgeIsDevanagari ? '0.02em' : '0.12em',
            flexShrink: 0,
            boxSizing: 'border-box',
          },
        },
        badgeIsDevanagari ? badgeText : badgeText.toUpperCase(),
      ),
    ),

    // ZONE 2: MIDDLE ROUNDED CONTENT CARD (with optional low-opacity background illustration)
    h(
      'div',
      {
        style: {
          position: 'relative',
          width: '100%',
          flexGrow: 1,
          flexShrink: 1,
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'center',
          backgroundColor: theme.cardBg,
          border: `1.5px solid ${theme.cardBorder}`,
          borderRadius: '28px',
          overflow: 'hidden',
          padding: '46px 52px',
          boxSizing: 'border-box',
        },
      },
      // Background illustration layer
      bgDataUri && bgOpacity > 0
        ? h('img', {
            src: bgDataUri,
            style: {
              position: 'absolute',
              top: '0px',
              left: '0px',
              width: '100%',
              height: '100%',
              objectFit: 'cover',
              opacity: bgOpacity,
            },
          })
        : null,
      // Subtle contrast scrim when background image is active
      bgDataUri && bgOpacity > 0
        ? h('div', {
            style: {
              position: 'absolute',
              top: '0px',
              left: '0px',
              width: '100%',
              height: '100%',
              backgroundColor: theme.scrimBg,
              display: 'flex',
            },
          })
        : null,
      // Foreground 5-line content block
      h(
        'div',
        {
          style: {
            position: 'relative',
            display: 'flex',
            flexDirection: 'column',
            borderLeft: `5px solid ${theme.accentBar}`,
            paddingLeft: '30px',
            gap: `${bodyStyle.gap}px`,
            boxSizing: 'border-box',
          },
        },
        ...safeLines.map((line, idx) =>
          h(
            'div',
            {
              key: String(idx),
              style: {
                display: 'flex',
                fontFamily: hasDevanagari(line) ? 'Noto Sans Devanagari, Inter' : 'Inter, Noto Sans Devanagari',
                fontSize: `${bodyStyle.fontSize}px`,
                lineHeight: bodyStyle.lineHeight,
                fontWeight: 400,
                color: theme.bodyText,
                boxSizing: 'border-box',
              },
            },
            line,
          ),
        ),
      ),
    ),

    // ZONE 3: SEPARATE BOTTOM ROUNDED FOOTER BAR
    h(
      'div',
      {
        style: {
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '20px',
          backgroundColor: theme.footerBg,
          border: `1.5px solid ${theme.footerBorder}`,
          borderRadius: '24px',
          padding: '24px 36px',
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
            gap: '4px',
            maxWidth: '58%',
            boxSizing: 'border-box',
          },
        },
        h(
          'div',
          {
            style: {
              display: 'flex',
              fontFamily: footerIsDevanagari ? 'Noto Sans Devanagari, Inter' : 'Inter, Noto Sans Devanagari',
              fontSize: footerIsDevanagari ? '24px' : '22px',
              fontWeight: 700,
              color: theme.footerTitle,
              letterSpacing: footerIsDevanagari ? '0em' : '-0.015em',
            },
          },
          companyName,
        ),
        companyTagline
          ? h(
              'div',
              {
                style: {
                  display: 'flex',
                  fontFamily: hasDevanagari(companyTagline) ? 'Noto Sans Devanagari, Inter' : 'Inter, Noto Sans Devanagari',
                  fontSize: '15px',
                  fontWeight: 400,
                  color: theme.footerSub,
                },
              },
              companyTagline,
            )
          : null,
      ),
      companyContact
        ? h(
            'div',
            {
              style: {
                display: 'flex',
                fontFamily: hasDevanagari(companyContact) ? 'Noto Sans Devanagari, Inter' : 'Inter, Noto Sans Devanagari',
                fontSize: '16px',
                fontWeight: 600,
                color: theme.footerSub,
                textAlign: 'right',
                maxWidth: '40%',
              },
            },
            companyContact,
          )
        : null,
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
    const bgDataUri = loadBgDataUri(draft.bg_image_path);
    const element = buildPosterTree(draft, bgDataUri);
    const svg = await satori(element, {
      width: CANVAS_SIZE,
      height: CANVAS_SIZE,
      fonts,
    });

    const resvg = new Resvg(svg, {
      fitTo: { mode: 'width', value: CANVAS_SIZE },
    });
    const pngData = resvg.render();
    const pngBuffer = Buffer.from(pngData.asPng());
    const mediaHash = crypto.createHash('sha256').update(pngBuffer).digest('hex');

    const result = { pngBuffer, mediaHash };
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
    themes: POSTER_THEMES,
  };
}
