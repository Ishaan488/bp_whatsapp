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
];

const CANVAS_SIZE = 1080;
const MAX_CACHE_ENTRIES = 20;

const COLORS = {
  canvas: '#f4f4f5',
  cardBg: '#ffffff',
  ink: '#09090b',
  inkSoft: '#27272a',
  muted: '#71717a',
  border: '#e4e4e7',
  divider: '#d4d4d8',
  accent: '#059669',
  accentBg: '#ecfdf5',
  accentBorder: '#a7f3d0',
  footerBg: '#18181b',
  footerText: '#fafafa',
  footerSub: '#a1a1aa',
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
  if (len <= 30) return 68;
  if (len <= 46) return 58;
  if (len <= 64) return 52;
  return 44;
}

function getBodyTypography(lines) {
  const count = lines.length;
  const totalChars = lines.reduce((sum, line) => sum + line.length, 0);

  if (count <= 5 && totalChars <= 340) {
    return { fontSize: 26, lineHeight: 1.52, gap: 18 };
  }
  if (count <= 6 && totalChars <= 460) {
    return { fontSize: 23, lineHeight: 1.48, gap: 14 };
  }
  if (count <= 7 && totalChars <= 620) {
    return { fontSize: 20, lineHeight: 1.44, gap: 12 };
  }
  return { fontSize: 18, lineHeight: 1.4, gap: 10 };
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
        fontFamily: 'Inter',
        color: COLORS.ink,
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
          border: `1.5px solid ${COLORS.border}`,
          borderRadius: '16px',
          overflow: 'hidden',
        },
      },
      // Main editorial canvas
      h(
        'div',
        {
          style: {
            display: 'flex',
            flexDirection: 'column',
            flexGrow: 1,
            flexShrink: 1,
            padding: '58px 64px 40px 64px',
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
              marginBottom: '28px',
              boxSizing: 'border-box',
            },
          },
          h(
            'div',
            {
              style: {
                display: 'flex',
                alignItems: 'center',
                gap: '10px',
                padding: '8px 16px',
                borderRadius: '999px',
                border: `1.5px solid ${COLORS.accentBorder}`,
                backgroundColor: COLORS.accentBg,
                color: COLORS.accent,
                fontSize: '14px',
                fontWeight: 600,
                letterSpacing: '0.1em',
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
                color: COLORS.muted,
                fontSize: '13px',
                fontWeight: 500,
                letterSpacing: '0.14em',
              },
            },
            'BRIEFING',
          ),
        ),
        // Subtle hairline divider
        h('div', {
          style: {
            width: '100%',
            height: '1px',
            backgroundColor: COLORS.border,
            marginBottom: '38px',
            display: 'flex',
          },
        }),
        // Instrument Serif display headline
        h(
          'div',
          {
            style: {
              fontFamily: 'Instrument Serif',
              fontSize: `${titleSize}px`,
              lineHeight: 1.08,
              color: COLORS.ink,
              marginBottom: '36px',
              letterSpacing: '-0.02em',
              display: 'flex',
            },
          },
          titleText,
        ),
        // Body lines with crisp emerald accent bar
        h(
          'div',
          {
            style: {
              display: 'flex',
              flexDirection: 'column',
              borderLeft: `3.5px solid ${COLORS.accent}`,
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
                  color: COLORS.inkSoft,
                  boxSizing: 'border-box',
                },
              },
              line,
            ),
          ),
        ),
      ),
      // Pinned carbon footer strip
      h(
        'div',
        {
          style: {
            marginTop: 'auto',
            width: '100%',
            backgroundColor: COLORS.footerBg,
            padding: '28px 64px',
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
                fontSize: '21px',
                fontWeight: 600,
                color: COLORS.footerText,
                letterSpacing: '-0.015em',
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
                    fontSize: '14px',
                    fontWeight: 400,
                    color: COLORS.footerSub,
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
                  fontSize: '15px',
                  fontWeight: 500,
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
