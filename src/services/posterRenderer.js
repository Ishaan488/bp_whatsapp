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
    outerBg: '#121316',
    headerText: '#faf6ed',
    headerAccent: '#e2b455',
    pillBg: '#232019',
    pillBorder: '#5e4d2c',
    pillText: '#ecc36d',
    cardBg: '#1a1c21',
    cardBorder: '#2e313a',
    photoBg: '#101114',
    photoBorder: '#343844',
    bullet: '#e2b455',
    leadText: '#ffffff',
    bodyText: '#e7e2d8',
    divider: '#2c2f38',
    footerBg: '#ffffff',
    footerBorder: '#383b45',
    swatch: ['#121316', '#e2b455', '#faf6ed'],
  },
  warm_paper: {
    id: 'warm_paper',
    label: 'Warm Paper',
    outerBg: '#dfd4c1',
    headerText: '#1f1914',
    headerAccent: '#a83825',
    pillBg: '#a83825',
    pillBorder: '#8e2d1c',
    pillText: '#fff9f2',
    cardBg: '#fffdf9',
    cardBorder: '#cabaa0',
    photoBg: '#efe7d8',
    photoBorder: '#d8cbb5',
    bullet: '#a83825',
    leadText: '#18130f',
    bodyText: '#332a22',
    divider: '#ece3d3',
    footerBg: '#ffffff',
    footerBorder: '#cabaa0',
    swatch: ['#dfd4c1', '#a83825', '#1f1914'],
  },
  slate_minimal: {
    id: 'slate_minimal',
    label: 'Slate Minimal',
    outerBg: '#d8e2ee',
    headerText: '#0f172a',
    headerAccent: '#0f766e',
    pillBg: '#0f172a',
    pillBorder: '#1e293b',
    pillText: '#f8fafc',
    cardBg: '#ffffff',
    cardBorder: '#bfd0e2',
    photoBg: '#eef3f8',
    photoBorder: '#cbd8e6',
    bullet: '#0f766e',
    leadText: '#0f172a',
    bodyText: '#263449',
    divider: '#e8eef5',
    footerBg: '#ffffff',
    footerBorder: '#bfd0e2',
    swatch: ['#d8e2ee', '#0f766e', '#0f172a'],
  },
  festive_saffron: {
    id: 'festive_saffron',
    label: 'Festive Saffron',
    outerBg: '#f0dec0',
    headerText: '#5c131f',
    headerAccent: '#c85a08',
    pillBg: '#5c131f',
    pillBorder: '#470d16',
    pillText: '#fff6e6',
    cardBg: '#fffdf8',
    cardBorder: '#dfc49a',
    photoBg: '#f6ebd7',
    photoBorder: '#e4cca4',
    bullet: '#c85a08',
    leadText: '#3b0c14',
    bodyText: '#35201b',
    divider: '#f1e4cd',
    footerBg: '#ffffff',
    footerBorder: '#dfc49a',
    swatch: ['#f0dec0', '#c85a08', '#5c131f'],
  },
};

export const VALID_THEME_IDS = Object.keys(POSTER_THEMES);

const BRAND = {
  red: '#c22723',
  navy: '#233378',
  ink: '#1a202c',
  rule: '#cbd5e1',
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
  if (len <= 14) return { fontSize: isHindi ? 60 : 68, lineHeight: isHindi ? 1.14 : 1.04 };
  if (len <= 24) return { fontSize: isHindi ? 50 : 58, lineHeight: isHindi ? 1.14 : 1.06 };
  if (len <= 38) return { fontSize: isHindi ? 42 : 48, lineHeight: isHindi ? 1.16 : 1.08 };
  return { fontSize: isHindi ? 36 : 40, lineHeight: isHindi ? 1.18 : 1.1 };
}

function getBodyTypography(lines, isHindi, hasPhoto) {
  const count = lines.length;
  const totalChars = lines.reduce((sum, line) => sum + line.length, 0);

  if (hasPhoto) {
    const lh = isHindi ? 1.44 : 1.4;
    if (count <= 5 && totalChars <= 340) {
      return { fontSize: isHindi ? 25.5 : 24, lineHeight: lh, gap: 13 };
    }
    if (count <= 6 && totalChars <= 460) {
      return { fontSize: isHindi ? 22 : 21, lineHeight: lh - 0.03, gap: 10 };
    }
    return { fontSize: 18.5, lineHeight: 1.34, gap: 8 };
  }

  const lh = isHindi ? 1.52 : 1.46;
  if (count <= 5 && totalChars <= 340) {
    return { fontSize: isHindi ? 28 : 27, lineHeight: lh, gap: 18 };
  }
  if (count <= 6 && totalChars <= 460) {
    return { fontSize: isHindi ? 24 : 23, lineHeight: lh - 0.04, gap: 14 };
  }
  return { fontSize: 20, lineHeight: 1.38, gap: 10 };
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

function normalizePhotoClarity(rawOpacity) {
  const num = Number(rawOpacity);
  if (!Number.isFinite(num)) return 0.96;
  return Math.max(0, Math.min(1, num));
}

export function computeVisualKey(draft) {
  const clarity = normalizePhotoClarity(draft.bg_opacity);

  const canonical = JSON.stringify({
    v: 5,
    theme: getTheme(draft.theme).id,
    language: String(draft.language || 'hi'),
    badge_text: String(draft.badge_text || '').trim(),
    title: String(draft.title || '').trim(),
    body_text: String(draft.body_text || '').trim(),
    company_name: String(draft.company_name || '').trim(),
    company_tagline: String(draft.company_tagline || '').trim(),
    company_contact: String(draft.company_contact || '').trim(),
    bg_opacity: Number(clarity.toFixed(3)),
    bg_file: getBgFileStamp(draft.bg_image_path),
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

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
        lineHeight: 1.3,
      },
    },
    ...segments,
  );
}

function buildCompanyFooter(draft, theme) {
  const companyName = String(draft.company_name || 'bajpai printers').trim();
  const companyTagline = String(draft.company_tagline || '35, Jagannath Ganj, Unnao - 209 801 (U.P.)').trim();
  const rawContact = String(
    draft.company_contact ||
      '8009334488 (Rahul Bajpai) 8090334488, 7080334488 (Office) | For Flex : 8604334488 (Saurabh Chauhan)',
  ).trim();

  const contactLines = rawContact
    .split(/\r?\n|\s*\|\s*/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 2);

  const nameIsDevanagari = hasDevanagari(companyName);
  const displayWordmark = nameIsDevanagari ? companyName : companyName.toLowerCase();

  return h(
    'div',
    {
      style: {
        width: '100%',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        gap: '5px',
        backgroundColor: theme.footerBg,
        border: `1.5px solid ${theme.footerBorder}`,
        borderRadius: '22px',
        padding: '13px 34px 15px 34px',
        boxSizing: 'border-box',
        flexShrink: 0,
      },
    },
    // Authentic Bajpai Printers Lockup (CMYK above right edge of wordmark, Serving Since 1962 tucked right below)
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
            marginBottom: '-2px',
          },
        },
        h(
          'div',
          {
            style: {
              display: 'flex',
              fontFamily: 'Inter',
              fontSize: '13.5px',
              fontWeight: 500,
              color: BRAND.ink,
            },
          },
          'With best Compliments from',
        ),
        h(
          'div',
          {
            style: {
              display: 'flex',
              alignItems: 'center',
            },
          },
          ...BRAND.cmyk.map((hex, i) =>
            h('div', {
              key: `cmyk-${i}`,
              style: {
                width: '32px',
                height: '8px',
                backgroundColor: hex,
                display: 'flex',
              },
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
            fontFamily: nameIsDevanagari ? 'Noto Sans Devanagari, Inter' : 'Inter',
            fontSize: nameIsDevanagari ? '48px' : '64px',
            fontWeight: 700,
            color: BRAND.red,
            letterSpacing: nameIsDevanagari ? '0em' : '-0.03em',
            lineHeight: 1.0,
          },
        },
        displayWordmark,
      ),
      h(
        'div',
        {
          style: {
            display: 'flex',
            justifyContent: 'flex-end',
            alignItems: 'baseline',
            gap: '6px',
            marginTop: '-3px',
          },
        },
        h(
          'span',
          {
            style: {
              fontFamily: 'Instrument Serif, Inter',
              fontSize: '21px',
              color: BRAND.navy,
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

    companyTagline
      ? h(
          'div',
          {
            style: {
              width: '100%',
              display: 'flex',
              justifyContent: 'center',
              fontFamily: hasDevanagari(companyTagline) ? 'Noto Sans Devanagari, Inter' : 'Inter',
              fontSize: '17px',
              fontWeight: 700,
              color: BRAND.ink,
              letterSpacing: '-0.01em',
            },
          },
          companyTagline,
        )
      : null,

    contactLines.length > 0
      ? h(
          'div',
          {
            style: {
              width: '100%',
              maxWidth: '820px',
              display: 'flex',
              alignItems: 'center',
              gap: '14px',
            },
          },
          h('div', {
            style: {
              flexGrow: 1,
              height: '1.5px',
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
                fontSize: '15px',
                fontWeight: 700,
                color: BRAND.navy,
              },
            },
            'Contact Nos.',
          ),
          h('div', {
            style: {
              flexGrow: 1,
              height: '1.5px',
              backgroundColor: BRAND.rule,
              display: 'flex',
            },
          }),
        )
      : null,

    contactLines.length > 0
      ? h(
          'div',
          {
            style: {
              width: '100%',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              gap: '2px',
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

  const photoClarity = normalizePhotoClarity(draft.bg_opacity);
  const showPhoto = Boolean(bgDataUri && photoClarity > 0.02);

  const headerStyle = getHeaderTypography(titleText, titleIsDevanagari);
  const bodyStyle = getBodyTypography(safeLines, bodyIsDevanagari, showPhoto);

  return h(
    'div',
    {
      style: {
        width: `${CANVAS_SIZE}px`,
        height: `${CANVAS_SIZE}px`,
        backgroundColor: theme.outerBg,
        padding: '28px 32px',
        display: 'flex',
        flexDirection: 'column',
        gap: '14px',
        boxSizing: 'border-box',
        fontFamily: bodyIsDevanagari ? 'Noto Sans Devanagari, Inter' : 'Inter, Noto Sans Devanagari',
        color: theme.bodyText,
      },
    },
    // ZONE 1: EDITORIAL MASTHEAD ROW
    h(
      'div',
      {
        style: {
          width: '100%',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '20px',
          padding: '2px 4px',
          boxSizing: 'border-box',
          flexShrink: 0,
        },
      },
      h(
        'div',
        {
          style: {
            display: 'flex',
            alignItems: 'center',
            gap: '16px',
            maxWidth: '72%',
          },
        },
        h('div', {
          style: {
            width: '7px',
            height: `${Math.round(headerStyle.fontSize * 0.82)}px`,
            borderRadius: '4px',
            backgroundColor: theme.headerAccent,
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
              fontWeight: titleIsDevanagari ? 700 : 400,
              fontSize: `${headerStyle.fontSize}px`,
              lineHeight: headerStyle.lineHeight,
              letterSpacing: titleIsDevanagari ? '0em' : '-0.02em',
              color: theme.headerText,
            },
          },
          titleText,
        ),
      ),
      h(
        'div',
        {
          style: {
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '10px 22px',
            borderRadius: '999px',
            backgroundColor: theme.pillBg,
            border: `1.5px solid ${theme.pillBorder}`,
            color: theme.pillText,
            fontFamily: badgeIsDevanagari ? 'Noto Sans Devanagari' : 'Inter',
            fontSize: badgeIsDevanagari ? '18px' : '14.5px',
            fontWeight: 700,
            letterSpacing: badgeIsDevanagari ? '0.02em' : '0.11em',
            flexShrink: 0,
            boxSizing: 'border-box',
          },
        },
        badgeIsDevanagari ? badgeText : badgeText.toUpperCase(),
      ),
    ),

    // ZONE 2: FEATURE STORY CARD (Dedicated Framed Real Photograph + Structured 5-Point Briefing)
    h(
      'div',
      {
        style: {
          width: '100%',
          flexGrow: 1,
          flexShrink: 1,
          display: 'flex',
          flexDirection: 'column',
          backgroundColor: theme.cardBg,
          border: `1.5px solid ${theme.cardBorder}`,
          borderRadius: '24px',
          overflow: 'hidden',
          boxSizing: 'border-box',
        },
      },
      // Real Archival / Documentary Photograph Showcase Window
      showPhoto
        ? h(
            'div',
            {
              style: {
                width: '100%',
                padding: '14px 14px 0 14px',
                display: 'flex',
                boxSizing: 'border-box',
                flexShrink: 0,
              },
            },
            h(
              'div',
              {
                style: {
                  width: '100%',
                  height: '302px',
                  borderRadius: '16px',
                  overflow: 'hidden',
                  backgroundColor: theme.photoBg,
                  border: `1px solid ${theme.photoBorder}`,
                  display: 'flex',
                  position: 'relative',
                  boxSizing: 'border-box',
                },
              },
              h('img', {
                src: bgDataUri,
                style: {
                  width: '100%',
                  height: '100%',
                  objectFit: 'cover',
                  objectPosition: 'center 25%',
                  opacity: photoClarity,
                },
              }),
            ),
          )
        : null,

      // Structured 5-Point Story Body
      h(
        'div',
        {
          style: {
            width: '100%',
            flexGrow: 1,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: 'center',
            padding: showPhoto ? '18px 32px 20px 32px' : '38px 46px',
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
                width: '100%',
                display: 'flex',
                alignItems: 'flex-start',
                gap: '14px',
                paddingBottom: idx < safeLines.length - 1 ? `${Math.max(6, Math.round(bodyStyle.gap * 0.6))}px` : '0px',
                borderBottom: idx < safeLines.length - 1 ? `1px solid ${theme.divider}` : 'none',
                boxSizing: 'border-box',
              },
            },
            h('div', {
              style: {
                width: '8px',
                height: '8px',
                borderRadius: '2px',
                backgroundColor: theme.bullet,
                marginTop: `${Math.round(bodyStyle.fontSize * 0.46)}px`,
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
                  fontFamily: hasDevanagari(line) ? 'Noto Sans Devanagari, Inter' : 'Inter, Noto Sans Devanagari',
                  fontSize: `${bodyStyle.fontSize}px`,
                  lineHeight: bodyStyle.lineHeight,
                  fontWeight: idx === 0 ? 600 : 400,
                  color: idx === 0 ? theme.leadText : theme.bodyText,
                },
              },
              line,
            ),
          ),
        ),
      ),
    ),

    // ZONE 3: BAJPAI PRINTERS BRANDED COMPLIMENTS CARD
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
