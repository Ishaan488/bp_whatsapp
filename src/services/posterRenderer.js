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
    scrimBg: 'rgba(24, 22, 18, 0.18)',
    accentBar: '#d8b062',
    bodyText: '#f2ece0',
    footerBg: '#fdfcf9',
    footerBorder: '#3d3528',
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
    scrimBg: 'rgba(252, 250, 244, 0.24)',
    accentBar: '#b56534',
    bodyText: '#2c261f',
    footerBg: '#ffffff',
    footerBorder: '#dcd1be',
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
    scrimBg: 'rgba(255, 255, 255, 0.24)',
    accentBar: '#059669',
    bodyText: '#1e293b',
    footerBg: '#ffffff',
    footerBorder: '#d5dee8',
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
    scrimBg: 'rgba(255, 253, 248, 0.24)',
    accentBar: '#d97706',
    bodyText: '#331c18',
    footerBg: '#ffffff',
    footerBorder: '#e7d2ae',
    swatch: ['#fbf5e9', '#d97706', '#5e1722'],
  },
};

export const VALID_THEME_IDS = Object.keys(POSTER_THEMES);

// Authentic Bajpai Printers brand accents
const BRAND = {
  red: '#be2623',
  navy: '#233378',
  ink: '#1e293b',
  muted: '#64748b',
  rule: '#d8dde6',
  cmyk: ['#f5d523', '#e5007e', '#00a3e0', '#18181b'],
};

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
  if (len <= 14) return { fontSize: isHindi ? 70 : 78, lineHeight: isHindi ? 1.16 : 1.04 };
  if (len <= 24) return { fontSize: isHindi ? 58 : 68, lineHeight: isHindi ? 1.16 : 1.06 };
  if (len <= 38) return { fontSize: isHindi ? 48 : 56, lineHeight: isHindi ? 1.18 : 1.08 };
  return { fontSize: isHindi ? 40 : 44, lineHeight: isHindi ? 1.2 : 1.1 };
}

function getBodyTypography(lines, isHindi) {
  const count = lines.length;
  const totalChars = lines.reduce((sum, line) => sum + line.length, 0);
  const lh = isHindi ? 1.54 : 1.48;

  if (count <= 5 && totalChars <= 320) {
    return { fontSize: isHindi ? 29 : 28, lineHeight: lh, gap: 20 };
  }
  if (count <= 6 && totalChars <= 440) {
    return { fontSize: isHindi ? 25 : 24, lineHeight: lh - 0.04, gap: 15 };
  }
  if (count <= 7 && totalChars <= 600) {
    return { fontSize: 21, lineHeight: lh - 0.08, gap: 12 };
  }
  return { fontSize: 18, lineHeight: lh - 0.1, gap: 9 };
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
    v: 2,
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

/**
 * Formats a contact line with navy numbers and crimson parenthetical names,
 * matching the Bajpai Printers brand card: e.g. "8009334488 (Rahul Bajpai)".
 */
function renderStyledContactLine(line, idx) {
  const segments = [];
  const regex = /(\([^)]+\))/g;
  let lastIndex = 0;
  let match;
  let partIdx = 0;

  while ((match = regex.exec(line)) !== null) {
    if (match.index > lastIndex) {
      const chunk = line.slice(lastIndex, match.index).trim();
      if (chunk) {
        segments.push(
          h(
            'span',
            {
              key: `t-${partIdx++}`,
              style: { color: BRAND.navy, fontWeight: 700 },
            },
            chunk,
          ),
        );
      }
    }
    segments.push(
      h(
        'span',
        {
          key: `p-${partIdx++}`,
          style: { color: BRAND.red, fontWeight: 600 },
        },
        match[1],
      ),
    );
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < line.length) {
    const tail = line.slice(lastIndex).trim();
    if (tail) {
      segments.push(
        h(
          'span',
          {
            key: `t-${partIdx++}`,
            style: { color: BRAND.navy, fontWeight: 700 },
          },
          tail,
        ),
      );
    }
  }

  return h(
    'div',
    {
      key: `cl-${idx}`,
      style: {
        display: 'flex',
        flexWrap: 'wrap',
        justifyContent: 'center',
        alignItems: 'center',
        gap: '6px',
        fontFamily: hasDevanagari(line) ? 'Noto Sans Devanagari, Inter' : 'Inter, Noto Sans Devanagari',
        fontSize: '15.5px',
        lineHeight: 1.35,
      },
    },
    ...segments,
  );
}

function buildCompanyFooter(draft, theme) {
  const companyName = String(draft.company_name || 'bajpai printers').trim();
  const companyTagline = String(draft.company_tagline || '35, Jagannath Ganj, Unnao - 209 801 (U.P.)').trim();
  const rawContact = String(draft.company_contact || '').trim();

  // Support both newline-separated and pipe-separated contact lines
  const contactLines = rawContact
    ? rawContact
        .split(/\r?\n|\s*\|\s*/)
        .map((s) => s.trim())
        .filter(Boolean)
        .slice(0, 2)
    : [];

  const nameIsDevanagari = hasDevanagari(companyName);
  const displayWordmark = nameIsDevanagari ? companyName : companyName.toLowerCase();

  return h(
    'div',
    {
      style: {
        width: '100%',
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
        backgroundColor: theme.footerBg,
        border: `1.5px solid ${theme.footerBorder}`,
        borderRadius: '24px',
        padding: '18px 34px 20px 34px',
        boxSizing: 'border-box',
        flexShrink: 0,
      },
    },
    // Top micro-header: "With best compliments from" + CMYK print registration bar
    h(
      'div',
      {
        style: {
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          boxSizing: 'border-box',
        },
      },
      h(
        'div',
        {
          style: {
            display: 'flex',
            fontFamily: 'Inter',
            fontSize: '13px',
            fontWeight: 500,
            color: BRAND.muted,
            letterSpacing: '0.02em',
          },
        },
        'With best compliments from',
      ),
      // Iconic 4-color CMYK print registration strip
      h(
        'div',
        {
          style: {
            display: 'flex',
            alignItems: 'center',
            gap: '3px',
          },
        },
        ...BRAND.cmyk.map((hex, i) =>
          h('div', {
            key: `cmyk-${i}`,
            style: {
              width: '22px',
              height: '7px',
              borderRadius: '2px',
              backgroundColor: hex,
              display: 'flex',
            },
          }),
        ),
      ),
    ),

    // Brand wordmark + Serving Since 1962 heritage badge
    h(
      'div',
      {
        style: {
          width: '100%',
          display: 'flex',
          alignItems: 'baseline',
          justifyContent: 'space-between',
          gap: '16px',
          marginTop: '-4px',
          boxSizing: 'border-box',
        },
      },
      h(
        'div',
        {
          style: {
            display: 'flex',
            fontFamily: nameIsDevanagari ? 'Noto Sans Devanagari, Inter' : 'Inter',
            fontSize: nameIsDevanagari ? '36px' : '40px',
            fontWeight: 700,
            color: BRAND.red,
            letterSpacing: nameIsDevanagari ? '0em' : '-0.03em',
            lineHeight: 1.05,
          },
        },
        displayWordmark,
      ),
      h(
        'div',
        {
          style: {
            display: 'flex',
            alignItems: 'baseline',
            gap: '6px',
            flexShrink: 0,
          },
        },
        h(
          'span',
          {
            style: {
              fontFamily: 'Instrument Serif, Inter',
              fontSize: '21px',
              color: BRAND.navy,
              letterSpacing: '0.01em',
            },
          },
          'Serving Since',
        ),
        h(
          'span',
          {
            style: {
              fontFamily: 'Instrument Serif, Inter',
              fontSize: '22px',
              color: BRAND.red,
            },
          },
          '1962',
        ),
      ),
    ),

    // Address line
    companyTagline
      ? h(
          'div',
          {
            style: {
              width: '100%',
              display: 'flex',
              justifyContent: 'center',
              fontFamily: hasDevanagari(companyTagline) ? 'Noto Sans Devanagari, Inter' : 'Inter',
              fontSize: '16px',
              fontWeight: 600,
              color: BRAND.ink,
              letterSpacing: '-0.01em',
            },
          },
          companyTagline,
        )
      : null,

    // Hairline divider with centered "Contact Nos."
    contactLines.length > 0
      ? h(
          'div',
          {
            style: {
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              gap: '12px',
              marginTop: '2px',
            },
          },
          h('div', {
            style: {
              flexGrow: 1,
              height: '1px',
              backgroundColor: BRAND.rule,
              display: 'flex',
            },
          }),
          h(
            'div',
            {
              style: {
                display: 'flex',
                fontFamily: 'Inter',
                fontSize: '12.5px',
                fontWeight: 700,
                color: BRAND.navy,
                letterSpacing: '0.06em',
                textTransform: 'uppercase',
              },
            },
            'Contact Nos.',
          ),
          h('div', {
            style: {
              flexGrow: 1,
              height: '1px',
              backgroundColor: BRAND.rule,
              display: 'flex',
            },
          }),
        )
      : null,

    // Styled Contact Lines
    contactLines.length > 0
      ? h(
          'div',
          {
            style: {
              width: '100%',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '4px',
            },
          },
          ...contactLines.map((line, idx) => renderStyledContactLine(line, idx)),
        )
      : null,
  );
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

  const titleIsDevanagari = hasDevanagari(titleText);
  const bodyIsDevanagari = safeLines.some(hasDevanagari) || draft.language === 'hi';
  const badgeIsDevanagari = hasDevanagari(badgeText);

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
        padding: '36px',
        display: 'flex',
        flexDirection: 'column',
        gap: '18px',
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
          padding: '2px 8px 0 8px',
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
          padding: '38px 46px',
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
            paddingLeft: '28px',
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

    // ZONE 3: BAJPAI PRINTERS BRANDED ROUNDED FOOTER CARD
    buildCompanyFooter(draft, theme),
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
