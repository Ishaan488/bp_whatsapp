import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import satori from 'satori';
import { Resvg } from '@resvg/resvg-js';

const FONT_FILES = [
  { name: 'DM Serif Display', weight: 400, style: 'normal', file: 'DMSerifDisplay-Regular.ttf' },
  { name: 'Plus Jakarta Sans', weight: 400, style: 'normal', file: 'PlusJakartaSans-Regular.ttf' },
  { name: 'Plus Jakarta Sans', weight: 600, style: 'normal', file: 'PlusJakartaSans-SemiBold.ttf' },
  { name: 'Plus Jakarta Sans', weight: 700, style: 'normal', file: 'PlusJakartaSans-Bold.ttf' },
];

const CANVAS_SIZE = 1080;
const MAX_CACHE_ENTRIES = 20;

const COLORS = {
  canvas: '#f5f5f0',
  cardBg: '#fafaf6',
  olive: '#4a5d23',
  oliveDeep: '#2d3815',
  sage: '#8ba05f',
  gold: '#c9b27a',
  border: '#d6d4c8',
  textPrimary: '#242b16',
  textBody: '#333b23',
  textMuted: '#656c54',
  footerText: '#f5f5f0',
  footerSub: '#e4dfd0',
};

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

function getTitleFontSize(title) {
  const len = (title || '').length;
  if (len <= 32) return 56;
  if (len <= 48) return 48;
  if (len <= 68) return 44;
  return 38;
}

function getBodyTypography(lines) {
  const count = lines.length;
  const totalChars = lines.reduce((sum, line) => sum + line.length, 0);

  if (count <= 5 && totalChars <= 340) {
    return { fontSize: 27, lineHeight: 1.5, gap: 18 };
  }
  if (count <= 6 && totalChars <= 460) {
    return { fontSize: 24, lineHeight: 1.46, gap: 14 };
  }
  if (count <= 7 && totalChars <= 620) {
    return { fontSize: 21, lineHeight: 1.42, gap: 12 };
  }
  return { fontSize: 19, lineHeight: 1.38, gap: 10 };
}

export function computeVisualKey(draft) {
  const canonical = JSON.stringify({
    badge_text: String(draft.badge_text || '').trim(),
    title: String(draft.title || '').trim(),
    body_text: String(draft.body_text || '').trim(),
    company_name: String(draft.company_name || '').trim(),
    company_tagline: String(draft.company_tagline || '').trim(),
    company_contact: String(draft.company_contact || '').trim(),
  });
  return crypto.createHash('sha256').update(canonical).digest('hex');
}

function buildPosterTree(draft) {
  const badgeText = String(draft.badge_text || 'WEEKLY NOTE').trim().toUpperCase();
  const titleText = String(draft.title || 'Untitled Note').trim();
  const lines = String(draft.body_text || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const safeLines = lines.length > 0 ? lines : ['Add your editorial note lines in the dashboard.'];
  const companyName = String(draft.company_name || 'Your Company').trim();
  const companyTagline = String(draft.company_tagline || '').trim();
  const companyContact = String(draft.company_contact || '').trim();

  const titleSize = getTitleFontSize(titleText);
  const bodyStyle = getBodyTypography(safeLines);

  return h(
    'div',
    {
      style: {
        width: `${CANVAS_SIZE}px`,
        height: `${CANVAS_SIZE}px`,
        backgroundColor: COLORS.canvas,
        padding: '44px',
        display: 'flex',
        flexDirection: 'column',
        boxSizing: 'border-box',
        fontFamily: 'Plus Jakarta Sans',
        color: COLORS.textPrimary,
      },
    },
    h(
      'div',
      {
        style: {
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          boxSizing: 'border-box',
          backgroundColor: COLORS.cardBg,
          border: `2px solid ${COLORS.sage}`,
          overflow: 'hidden',
        },
      },
      // Inner gold hairline accent along top edge
      h('div', {
        style: {
          width: '100%',
          height: '8px',
          backgroundColor: COLORS.olive,
          display: 'flex',
          boxSizing: 'border-box',
        },
      }),
      // Main editorial content area
      h(
        'div',
        {
          style: {
            display: 'flex',
            flexDirection: 'column',
            flexGrow: 1,
            flexShrink: 1,
            padding: '54px 62px 40px 62px',
            boxSizing: 'border-box',
            overflow: 'hidden',
          },
        },
        // Header badge row
        h(
          'div',
          {
            style: {
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              marginBottom: '26px',
              boxSizing: 'border-box',
            },
          },
          h(
            'div',
            {
              style: {
                display: 'flex',
                alignItems: 'center',
                padding: '9px 18px',
                border: `1.5px solid ${COLORS.gold}`,
                backgroundColor: COLORS.canvas,
                color: COLORS.olive,
                fontSize: '15px',
                fontWeight: 700,
                letterSpacing: '0.16em',
                boxSizing: 'border-box',
              },
            },
            badgeText,
          ),
          h(
            'div',
            {
              style: {
                display: 'flex',
                alignItems: 'center',
                color: COLORS.textMuted,
                fontSize: '14px',
                fontWeight: 600,
                letterSpacing: '0.12em',
              },
            },
            'BRIEFING',
          ),
        ),
        // Gold horizontal divider rule
        h('div', {
          style: {
            width: '100%',
            height: '2px',
            backgroundColor: COLORS.gold,
            marginBottom: '38px',
            display: 'flex',
          },
        }),
        // Serif headline
        h(
          'div',
          {
            style: {
              fontFamily: 'DM Serif Display',
              fontSize: `${titleSize}px`,
              lineHeight: 1.15,
              color: COLORS.oliveDeep,
              marginBottom: '38px',
              letterSpacing: '-0.01em',
              display: 'flex',
            },
          },
          titleText,
        ),
        // Body lines with subtle gold/sage left accent bar
        h(
          'div',
          {
            style: {
              display: 'flex',
              flexDirection: 'column',
              borderLeft: `5px solid ${COLORS.gold}`,
              paddingLeft: '28px',
              gap: `${bodyStyle.gap}px`,
              boxSizing: 'border-box',
              flexShrink: 1,
            },
          },
          ...safeLines.map((line, idx) =>
            h(
              'div',
              {
                key: String(idx),
                style: {
                  display: 'flex',
                  fontSize: `${bodyStyle.fontSize}px`,
                  lineHeight: bodyStyle.lineHeight,
                  fontWeight: 400,
                  color: COLORS.textBody,
                  boxSizing: 'border-box',
                },
              },
              line,
            ),
          ),
        ),
      ),
      // Pinned bottom company footer strip
      h(
        'div',
        {
          style: {
            marginTop: 'auto',
            width: '100%',
            backgroundColor: COLORS.olive,
            borderTop: `3px solid ${COLORS.gold}`,
            padding: '28px 62px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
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
              boxSizing: 'border-box',
              maxWidth: '58%',
            },
          },
          h(
            'div',
            {
              style: {
                display: 'flex',
                fontSize: '23px',
                fontWeight: 700,
                color: COLORS.footerText,
                letterSpacing: '0.02em',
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
                    fontSize: '15px',
                    fontWeight: 400,
                    color: COLORS.footerSub,
                    letterSpacing: '0.04em',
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
                  fontSize: '16px',
                  fontWeight: 600,
                  color: COLORS.footerSub,
                  textAlign: 'right',
                  maxWidth: '40%',
                },
              },
              companyContact,
            )
          : null,
      ),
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
      // Refresh LRU insertion order
      pngCache.delete(visualKey);
      pngCache.set(visualKey, cached);
      return cached;
    }

    const fonts = loadFonts();
    const element = buildPosterTree(draft);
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
  };
}
