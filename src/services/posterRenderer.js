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

// 4:5 editorial portrait ratio (1080x1350) matching the reference broadsheet design
const CANVAS_WIDTH = 1080;
const CANVAS_HEIGHT = 1350;
const MAX_CACHE_ENTRIES = 20;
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

export const VALID_THEME_IDS = Object.keys(POSTER_THEMES);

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

function getTheme(themeId) {
  return POSTER_THEMES[themeId] || POSTER_THEMES.warm_paper;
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
  if (len <= 14) return { fontSize: isHindi ? 62 : 68, lineHeight: isHindi ? 1.12 : 1.04 };
  if (len <= 24) return { fontSize: isHindi ? 50 : 54, lineHeight: isHindi ? 1.14 : 1.06 };
  if (len <= 38) return { fontSize: isHindi ? 40 : 44, lineHeight: isHindi ? 1.16 : 1.08 };
  return { fontSize: isHindi ? 34 : 38, lineHeight: 1.18 };
}

function getLeadHeadlineTypography(leadLine, isHindi, hasPhoto) {
  const len = String(leadLine || '').length;
  const boost = hasPhoto ? 0 : 6;
  if (len <= 46) return { fontSize: (isHindi ? 52 : 48) + boost, lineHeight: isHindi ? 1.28 : 1.18 };
  if (len <= 68) return { fontSize: (isHindi ? 49 : 44) + boost, lineHeight: isHindi ? 1.28 : 1.2 };
  if (len <= 95) return { fontSize: (isHindi ? 40 : 37) + boost, lineHeight: isHindi ? 1.3 : 1.22 };
  return { fontSize: (isHindi ? 33 : 31) + boost, lineHeight: 1.3 };
}

function getBulletsTypography(bullets, isHindi, hasPhoto) {
  const count = bullets.length;
  const totalChars = bullets.reduce((sum, b) => sum + b.length, 0);
  const lh = isHindi ? 1.44 : 1.4;

  if (!hasPhoto) {
    if (count <= 4 && totalChars <= 300) return { fontSize: isHindi ? 31 : 29, lineHeight: lh, rowPad: 19 };
    return { fontSize: isHindi ? 27 : 25, lineHeight: lh, rowPad: 15 };
  }

  if (count <= 4 && totalChars <= 290) {
    return { fontSize: isHindi ? 26.5 : 24.5, lineHeight: lh, rowPad: 15 };
  }
  if (count <= 5 && totalChars <= 380) {
    return { fontSize: isHindi ? 23 : 21.5, lineHeight: lh - 0.03, rowPad: 11 };
  }
  return { fontSize: 19.5, lineHeight: 1.35, rowPad: 8 };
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
  if (!Number.isFinite(num)) return 0.98;
  return Math.max(0, Math.min(1, num));
}

export function computeVisualKey(draft) {
  const clarity = normalizePhotoClarity(draft.bg_opacity);

  const canonical = JSON.stringify({
    v: 7,
    theme: getTheme(draft.theme).id,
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
function buildPermanentBajpaiFooter(theme) {
  const dark = Boolean(theme.footerDarkMode);
  const wordmarkColor = dark ? BAJPAI_BRAND.redDark : BAJPAI_BRAND.redLight;
  const navyColor = dark ? BAJPAI_BRAND.navyDark : BAJPAI_BRAND.navyLight;
  const inkColor = dark ? BAJPAI_BRAND.inkDark : BAJPAI_BRAND.inkLight;
  const subColor = dark ? BAJPAI_BRAND.subInkDark : BAJPAI_BRAND.subInkLight;
  const cmykPalette = dark ? BAJPAI_BRAND.cmykDark : BAJPAI_BRAND.cmyk;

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
    // Centered Brand Lockup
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
      // Top micro-row: "With best Compliments from" + 4-color CMYK registration strip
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
          {
            style: {
              display: 'flex',
              alignItems: 'center',
            },
          },
          ...cmykPalette.map((hex, i) =>
            h('div', {
              key: `cmyk-${i}`,
              style: {
                width: '36px',
                height: '8.5px',
                backgroundColor: hex,
                display: 'flex',
              },
            }),
          ),
        ),
      ),
      // Main bold "bajpai printers" wordmark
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
      // "Serving Since 1962" tucked cleanly under right side of "printers"
      h(
        'div',
        {
          style: {
            display: 'flex',
            justifyContent: 'flex-end',
            marginTop: '-2px',
          },
        },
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

    // Fixed Address & Contact Block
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

function buildPosterTree(draft, bgDataUri) {
  const theme = getTheme(draft.theme);
  const badgeText = String(draft.badge_text || 'आज का इतिहास').trim();
  const titleText = String(draft.title || '28 दिसंबर').trim();
  const allLines = String(draft.body_text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const safeLines =
    allLines.length > 0 ? allLines : ['अपनी पोस्टर सामग्री यहाँ लिखें।'];

  // Line 1 becomes the bold centered hero headline; remaining lines become structured bullet points
  const leadHeadline = safeLines[0];
  const bulletLines = safeLines.slice(1);

  const titleIsDevanagari = hasDevanagari(titleText);
  const leadIsDevanagari = hasDevanagari(leadHeadline);
  const bulletsDevanagari = bulletLines.some(hasDevanagari) || draft.language === 'hi';
  const badgeIsDevanagari = hasDevanagari(badgeText);

  const photoClarity = normalizePhotoClarity(draft.bg_opacity);
  const showPhoto = Boolean(bgDataUri && photoClarity > 0.02);

  const headerStyle = getHeaderTypography(titleText, titleIsDevanagari);
  const leadStyle = getLeadHeadlineTypography(leadHeadline, leadIsDevanagari, showPhoto);
  const bulletStyle = getBulletsTypography(bulletLines, bulletsDevanagari, showPhoto);

  return h(
    'div',
    {
      style: {
        width: `${CANVAS_WIDTH}px`,
        height: `${CANVAS_HEIGHT}px`,
        backgroundColor: theme.outerMarginBg,
        padding: '14px',
        display: 'flex',
        flexDirection: 'column',
        boxSizing: 'border-box',
      },
    },
    // Unified Framed Broadsheet Surface
    h(
      'div',
      {
        style: {
          width: '100%',
          height: '100%',
          backgroundColor: theme.canvasBg,
          border: `2px solid ${theme.frameBorder}`,
          padding: '32px 42px 26px 42px',
          display: 'flex',
          flexDirection: 'column',
          boxSizing: 'border-box',
        },
      },
      // 1. TOP MASTHEAD ROW: Vertical Accent + Date/Title + Connecting Rule + Solid Pill
      h(
        'div',
        {
          style: {
            width: '100%',
            display: 'flex',
            alignItems: 'center',
            gap: '18px',
            marginBottom: '22px',
            boxSizing: 'border-box',
            flexShrink: 0,
          },
        },
        h('div', {
          style: {
            width: '10px',
            height: `${Math.round(headerStyle.fontSize * 0.94)}px`,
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
        // Connecting editorial hairline rule (meets pill cleanly)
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
        // Category Pill
        h(
          'div',
          {
            style: {
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              padding: '11px 28px',
              borderRadius: '999px',
              backgroundColor: theme.accent,
              color: theme.pillText,
              fontFamily: badgeIsDevanagari ? 'Noto Sans Devanagari' : 'Inter',
              fontSize: badgeIsDevanagari ? '23px' : '16px',
              fontWeight: 700,
              letterSpacing: badgeIsDevanagari ? '0.01em' : '0.1em',
              flexShrink: 0,
              boxSizing: 'border-box',
            },
          },
          badgeIsDevanagari ? badgeText : badgeText.toUpperCase(),
        ),
      ),

      // 2. DOUBLE-MATTED ARCHIVAL PHOTOGRAPH FRAME
      showPhoto
        ? h(
            'div',
            {
              style: {
                width: '100%',
                borderRadius: '14px',
                border: `2.5px solid ${theme.accent}`,
                backgroundColor: theme.photoMatBg,
                padding: '12px',
                display: 'flex',
                marginBottom: '26px',
                boxSizing: 'border-box',
                flexShrink: 0,
              },
            },
            h(
              'div',
              {
                style: {
                  width: '100%',
                  height: '364px',
                  overflow: 'hidden',
                  borderRadius: '6px',
                  display: 'flex',
                  backgroundColor: theme.outerMarginBg,
                },
              },
              h('img', {
                src: bgDataUri,
                style: {
                  width: '100%',
                  height: '100%',
                  objectFit: 'cover',
                  objectPosition: 'center 22%',
                  opacity: photoClarity,
                },
              }),
            ),
          )
        : null,

      // 3. DYNAMIC STORY BODY (Centered Hero Lead Headline + Left-Aligned Bullet Points)
      h(
        'div',
        {
          style: {
            width: '100%',
            flexGrow: 1,
            display: 'flex',
            flexDirection: 'column',
            justifyContent: showPhoto ? 'flex-start' : 'center',
            boxSizing: 'border-box',
          },
        },
        // Centered Lead Display Headline (Line 1)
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
              padding: '0 44px',
              marginBottom: bulletLines.length > 0 ? '22px' : '0px',
              boxSizing: 'border-box',
            },
          },
          leadHeadline,
        ),

        // Structured Bullet Points (Lines 2..N)
        bulletLines.length > 0
          ? h(
              'div',
              {
                style: {
                  width: '100%',
                  display: 'flex',
                  flexDirection: 'column',
                  padding: '0 6px',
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
                      borderBottom:
                        idx < bulletLines.length - 1 ? `1.5px solid ${theme.divider}` : 'none',
                      boxSizing: 'border-box',
                    },
                  },
                  h('div', {
                    style: {
                      width: '12px',
                      height: '12px',
                      backgroundColor: theme.accent,
                      marginTop: `${Math.round(bulletStyle.fontSize * 0.45)}px`,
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
            )
          : null,
      ),

      // 4. PERMANENT LOCKED BAJPAI PRINTERS SIGNATURE FOOTER
      buildPermanentBajpaiFooter(theme),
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
      width: CANVAS_WIDTH,
      height: CANVAS_HEIGHT,
      fonts,
    });

    const resvg = new Resvg(svg, {
      fitTo: { mode: 'width', value: CANVAS_WIDTH },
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
