/**
 * Mushaf Madinah QCF V2 & Illuminated Surah Banner Engine
 * Adapted directly from annasarsyi-del/HAFALANKU Mushaf display (QCF V2 15-line layout,
 * SurahNames V4 calligraphy glyphs, ArabesqueWingSVG floral header banner, Arabic Juz names).
 */

const ARABIC_JUZ_NAMES = [
  'الجزء الأول',
  'الجزء الثاني',
  'الجزء الثالث',
  'الجزء الرابع',
  'الجزء الخامس',
  'الجزء السادس',
  'الجزء السابع',
  'الجزء الثامن',
  'الجزء التاسع',
  'الجزء العاشر',
  'الجزء الحادي عشر',
  'الجزء الثاني عشر',
  'الجزء الثالث عشر',
  'الجزء الرابع عشر',
  'الجزء الخامس عشر',
  'الجزء السادس عشر',
  'الجزء السابع عشر',
  'الجزء الثامن عشر',
  'الجزء التاسع عشر',
  'الجزء العشرون',
  'الجزء الحادي والعشرون',
  'الجزء الثاني والعشرون',
  'الجزء الثالث والعشرون',
  'الجزء الرابع والعشرون',
  'الجزء الخامس والعشرون',
  'الجزء السادس والعشرون',
  'الجزء السابع والعشرون',
  'الجزء الثامن والعشرون',
  'الجزء التاسع والعشرون',
  'الجزء الثلاثون'
];

export const BASMALAH_QCF_V2 = ['\uFC41', '\uFC42', '\uFC43', '\uFC44'];
export const BASMALAH_TEXT = 'بِسْمِ اللَّهِ الرَّحْمَٰنِ الرَّحِيمِ';

const LOCAL_QCF_FONTS = {
  1: '/fonts/qcf-p1.woff2',
  2: '/fonts/qcf-p2.woff2',
  604: '/fonts/qcf-p604.woff2'
};

const loadedFonts = new Set();
const inflightFonts = new Map();

export function getArabicJuzName(juzNum) {
  return ARABIC_JUZ_NAMES[(Number(juzNum) || 1) - 1] || `الجزء ${juzNum}`;
}

export function getQcfFontFamily(pageNumber) {
  return `QCF_P${String(pageNumber).padStart(3, '0')}`;
}

export function isQcfFontLoaded(pageNumber) {
  return loadedFonts.has(pageNumber);
}

export async function ensureQcfPageFontLoaded(pageNumber) {
  const p = Number(pageNumber);
  if (!p || p < 1 || p > 604) return false;
  if (loadedFonts.has(p)) return true;
  if (typeof FontFace === 'undefined') return false;
  if (inflightFonts.has(p)) return inflightFonts.get(p);

  const family = getQcfFontFamily(p);
  const urls = [];
  if (LOCAL_QCF_FONTS[p]) urls.push(LOCAL_QCF_FONTS[p]);
  urls.push(`https://verses.quran.foundation/fonts/quran/hafs/v2/woff2/p${p}.woff2`);
  urls.push(`https://static.qurancdn.com/fonts/quran/hafs/v2/woff2/p${p}.woff2`);

  const promise = (async () => {
    for (const url of urls) {
      try {
        const face = new FontFace(family, `url('${url}') format('woff2')`, {
          weight: '400',
          style: 'normal',
          display: 'block'
        });
        const loaded = await face.load();
        document.fonts.add(loaded);
        loadedFonts.add(p);
        return true;
      } catch {
        // Try next mirror
      }
    }
    return false;
  })().finally(() => {
    inflightFonts.delete(p);
  });

  inflightFonts.set(p, promise);
  return promise;
}

export function getSurahCalligraphyGlyph(surahId) {
  if (!Number.isInteger(surahId) || surahId < 1 || surahId > 114) return null;
  // SurahNames V4 PUA: [Surah Name glyph on left] + [سُورَةُ icon U+E000 on right]
  return `${String.fromCodePoint(0xe000 + surahId)}\ue000`;
}

function arabesqueWingSvg(mirrored, isNightMode) {
  const vineStroke = isNightMode ? '#B79654' : '#A98847';
  const bronzeStroke = isNightMode ? '#8C6E3B' : '#8F6A32';
  const goldFill = isNightMode ? '#C8A866' : '#C8A55C';
  const oliveFill = isNightMode ? '#6B744C' : '#7D8256';
  const leafHighlight = isNightMode ? '#2A2E37' : '#F4ECDA';
  const innerAccent = isNightMode ? '#9C7B42' : '#9B7538';
  const op1 = isNightMode ? 0.28 : 0.34;
  const op2 = isNightMode ? 0.45 : 0.52;
  const op3 = isNightMode ? 0.35 : 0.4;
  const op4 = isNightMode ? 0.25 : 0.3;
  const op5 = isNightMode ? 0.35 : 0.42;

  return `
    <svg viewBox="0 0 180 64" preserveAspectRatio="none" aria-hidden="true" class="haf-wing-svg ${mirrored ? 'mirrored' : ''}">
      <path d="M179 2 C164 8, 152 17, 144 32 C152 47, 164 56, 179 62" fill="none" stroke="${vineStroke}" stroke-width="1.25"/>
      <path d="M179 7 C167 13, 158 21, 152 32 C158 43, 167 51, 179 57" fill="none" stroke="${bronzeStroke}" stroke-width="0.95"/>
      <path d="M180 18 C170 21, 164 26, 162 32 C164 38, 170 43, 180 46 Z" fill="${goldFill}" fill-opacity="${op1}" stroke="${vineStroke}" stroke-width="1"/>
      <path d="M180 24 C174 26, 170 29, 169 32 C170 35, 174 38, 180 40 Z" fill="${oliveFill}" fill-opacity="${op2}"/>
      <path d="M0 32 C16 32, 22 14, 38 14 C52 14, 56 26, 70 26 C84 26, 90 10, 110 10 C128 10, 136 22, 150 20 C162 18, 168 9, 178 4" fill="none" stroke="${vineStroke}" stroke-width="1.15" stroke-linecap="round"/>
      <path d="M0 32 C16 32, 22 50, 38 50 C52 50, 56 38, 70 38 C84 38, 90 54, 110 54 C128 54, 136 42, 150 44 C162 46, 168 55, 178 60" fill="none" stroke="${vineStroke}" stroke-width="1.15" stroke-linecap="round"/>
      <path d="M8 24 C20 12, 34 6, 50 11 C64 15, 70 32, 86 32 C102 32, 108 16, 126 16 C140 16, 150 26, 162 24" fill="none" stroke="${bronzeStroke}" stroke-width="0.95" stroke-linecap="round"/>
      <path d="M8 40 C20 52, 34 58, 50 53 C64 49, 70 32, 86 32 C102 32, 108 48, 126 48 C140 48, 150 38, 162 40" fill="none" stroke="${bronzeStroke}" stroke-width="0.95" stroke-linecap="round"/>
      <path d="M0 13 C7 15, 13 21, 16 28 L24 32 L16 36 C13 43, 7 49, 0 51 Z" fill="${leafHighlight}" stroke="${vineStroke}" stroke-width="1.15"/>
      <path d="M0 21 C6 23, 10 27, 13 32 C10 37, 6 41, 0 43 Z" fill="${goldFill}" fill-opacity="${op3}" stroke="${bronzeStroke}" stroke-width="0.9"/>
      <circle cx="6" cy="32" r="2.2" fill="${oliveFill}"/>
      <path d="M34 32 C40 24, 48 21, 56 26 C62 30, 62 34, 56 38 C48 43, 40 40, 34 32 Z" fill="${leafHighlight}" stroke="${vineStroke}" stroke-width="1"/>
      <path d="M42 32 C46 27, 51 27, 55 32 C51 37, 46 37, 42 32 Z" fill="${oliveFill}" fill-opacity="0.78"/>
      <path d="M66 32 C72 24, 82 22, 90 27 C96 31, 96 33, 90 37 C82 42, 72 40, 66 32 Z" fill="${goldFill}" fill-opacity="${op4}" stroke="${bronzeStroke}" stroke-width="0.95"/>
      <path d="M27 17 C31 11, 38 11, 41 16 C37 20, 31 20, 27 17 Z" fill="${oliveFill}" fill-opacity="0.78" stroke="${vineStroke}" stroke-width="0.7"/>
      <path d="M27 47 C31 53, 38 53, 41 48 C37 44, 31 44, 27 47 Z" fill="${oliveFill}" fill-opacity="0.78" stroke="${vineStroke}" stroke-width="0.7"/>
      <path d="M54 14 C59 8, 67 9, 70 15 C65 18, 58 18, 54 14 Z" fill="${goldFill}" fill-opacity="0.55" stroke="${bronzeStroke}" stroke-width="0.75"/>
      <path d="M54 50 C59 56, 67 55, 70 49 C65 46, 58 46, 54 50 Z" fill="${goldFill}" fill-opacity="0.55" stroke="${bronzeStroke}" stroke-width="0.75"/>
      <path d="M84 18 C89 11, 98 11, 102 18 C96 22, 89 22, 84 18 Z" fill="${oliveFill}" fill-opacity="0.82" stroke="${vineStroke}" stroke-width="0.7"/>
      <path d="M84 46 C89 53, 98 53, 102 46 C96 42, 89 42, 84 46 Z" fill="${oliveFill}" fill-opacity="0.82" stroke="${vineStroke}" stroke-width="0.7"/>
      <path d="M106 32 C114 21, 128 19, 138 26 C143 30, 143 34, 138 38 C128 45, 114 43, 106 32 Z" fill="${leafHighlight}" stroke="${vineStroke}" stroke-width="1.05"/>
      <path d="M115 32 C121 25, 129 25, 134 32 C129 39, 121 39, 115 32 Z" fill="${goldFill}" fill-opacity="${op5}" stroke="${innerAccent}" stroke-width="0.85"/>
      <circle cx="124" cy="32" r="2.6" fill="${oliveFill}"/>
      <path d="M126 11 C132 5, 141 6, 144 13 C138 16, 131 16, 126 11 Z" fill="${goldFill}" fill-opacity="0.62" stroke="${bronzeStroke}" stroke-width="0.75"/>
      <path d="M126 53 C132 59, 141 58, 144 51 C138 48, 131 48, 126 53 Z" fill="${goldFill}" fill-opacity="0.62" stroke="${bronzeStroke}" stroke-width="0.75"/>
      <path d="M148 16 C153 10, 161 11, 163 18 C158 21, 152 21, 148 16 Z" fill="${oliveFill}" fill-opacity="0.82" stroke="${vineStroke}" stroke-width="0.7"/>
      <path d="M148 48 C153 54, 161 53, 163 46 C158 43, 152 43, 148 48 Z" fill="${oliveFill}" fill-opacity="0.82" stroke="${vineStroke}" stroke-width="0.7"/>
      <circle cx="21" cy="24" r="1.4" fill="${innerAccent}"/>
      <circle cx="21" cy="40" r="1.4" fill="${innerAccent}"/>
      <circle cx="77" cy="32" r="1.8" fill="${innerAccent}"/>
      <circle cx="100" cy="32" r="1.5" fill="${goldFill}"/>
      <circle cx="147" cy="32" r="1.8" fill="${oliveFill}"/>
      <circle cx="159" cy="32" r="1.6" fill="${goldFill}"/>
    </svg>
  `;
}

export function renderHafalankuSurahBannerHtml(surahId, arabicTitle, isNightMode = false) {
  const glyph = getSurahCalligraphyGlyph(surahId);
  return `
    <div dir="ltr" class="haf-surah-banner ${isNightMode ? 'night' : 'day'}" data-surah-banner="${surahId}">
      <div class="haf-wing-wrap">${arabesqueWingSvg(false, isNightMode)}</div>
      <div class="haf-surah-center-outer">
        <div class="haf-surah-center-inner">
          ${glyph
            ? `<span dir="ltr" aria-hidden="true" class="font-surah-name haf-surah-glyph">${glyph}</span><span class="sr-only" lang="ar" dir="rtl">${arabicTitle}</span>`
            : `<span dir="rtl" lang="ar" class="font-arabic haf-surah-fallback">${arabicTitle}</span>`
          }
        </div>
      </div>
      <div class="haf-wing-wrap">${arabesqueWingSvg(true, isNightMode)}</div>
    </div>
  `;
}

export function renderHafalankuBasmalahHtml(qcfP1Ready) {
  if (qcfP1Ready) {
    return `
      <div class="mushaf-line-row justify-center">
        <div class="mushaf-line-text mushaf-line-text--centered haf-basmalah" style="font-family:'QCF_P001', 'Amiri Quran', 'Amiri', serif;">
          ${BASMALAH_QCF_V2.map((g) => `<span class="mushaf-qcf-word">${g}</span>`).join('')}
        </div>
      </div>
    `;
  }
  return `
    <div class="mushaf-line-row justify-center">
      <div class="mushaf-line-text mushaf-line-text--centered mushaf-line-text--fallback haf-basmalah">
        <span>${BASMALAH_TEXT}</span>
      </div>
    </div>
  `;
}

/**
 * Builds the exact 15-row Mushaf Madinah slots (surah_header, basmalah, text, empty)
 * matching HAFALANKU's QcfLineSlot algorithm.
 */
export function buildMadinah15LineSlots(pageNum, verses, chaptersById) {
  const isOpening = pageNum === 1 || pageNum === 2;
  const slotMap = new Map();

  // Populate text lines from each word's exact KFGQPC line_number (1..15)
  verses.forEach((v, vi) => {
    v.w.forEach((w, wi) => {
      const ln = Math.max(1, Math.min(15, w.ln || 1));
      if (!slotMap.has(ln)) {
        slotMap.set(ln, { lineNumber: ln, kind: 'text', words: [], centered: isOpening });
      }
      slotMap.get(ln).words.push({
        type: 'word',
        vi,
        wi,
        ar: w.ar,
        v2: w.v2 || '',
        surahId: v.c,
        ayahNumber: v.n
      });
    });

    const eln = Math.max(1, Math.min(15, v.el || v.w[v.w.length - 1]?.ln || 1));
    if (!slotMap.has(eln)) {
      slotMap.set(eln, { lineNumber: eln, kind: 'text', words: [], centered: isOpening });
    }
    slotMap.get(eln).words.push({
      type: 'end',
      vi,
      n: v.n,
      v2: v.ev2 || '',
      surahId: v.c,
      ayahNumber: v.n
    });
  });

  // Insert Surah Header & Basmalah slots above each surah starting on this page
  const insertedSurahs = new Set();
  for (const v of verses) {
    if (v.n !== 1 || insertedSurahs.has(v.c)) continue;
    insertedSurahs.add(v.c);
    const ch = chaptersById[v.c];
    const firstLn = v.w[0]?.ln || 1;
    const hasBasmalah = Boolean(ch?.bismillahPre);

    if (hasBasmalah) {
      const basLine = Math.max(1, firstLn - 1);
      const hdrLine = Math.max(1, firstLn - 2);
      if (!slotMap.has(basLine)) {
        slotMap.set(basLine, { lineNumber: basLine, kind: 'basmalah', surahId: v.c });
      }
      if (!slotMap.has(hdrLine)) {
        slotMap.set(hdrLine, { lineNumber: hdrLine, kind: 'surah_header', surahId: v.c });
      }
    } else {
      const hdrLine = Math.max(1, firstLn - 1);
      if (!slotMap.has(hdrLine)) {
        slotMap.set(hdrLine, { lineNumber: hdrLine, kind: 'surah_header', surahId: v.c });
      }
    }
  }

  const maxLine = isOpening ? 8 : 15;
  const slots = [];
  for (let ln = 1; ln <= maxLine; ln++) {
    if (slotMap.has(ln)) {
      slots.push(slotMap.get(ln));
    } else {
      slots.push({ lineNumber: ln, kind: 'empty' });
    }
  }

  // Mark short concluding lines of a surah (or short opening lines) as centered
  for (let i = 0; i < slots.length; i++) {
    const s = slots[i];
    if (s.kind !== 'text') continue;
    if (isOpening) {
      s.centered = true;
      continue;
    }
    const nextSlot = slots[i + 1];
    const endsWithAyah = s.words[s.words.length - 1]?.type === 'end';
    const nextIsNewSurahOrEnd = !nextSlot || nextSlot.kind === 'surah_header' || nextSlot.kind === 'empty';
    const wordCount = s.words.filter((x) => x.type === 'word').length;
    if (endsWithAyah && nextIsNewSurahOrEnd && wordCount <= 5) {
      s.centered = true;
    }
  }

  return slots;
}

/**
 * Smoothly shrinks any line whose natural QCF V2 glyph width slightly exceeds the row width
 * (ported from HAFALANKU MushafTextLine measurement logic so lines never wrap or clip).
 */
export function fitMushafLines(stageEl) {
  if (!stageEl) return;
  const rows = stageEl.querySelectorAll('.mushaf-line-text');
  rows.forEach((row) => {
    row.style.fontSize = '1em';
    const avail = row.clientWidth;
    const needed = row.scrollWidth;
    if (avail > 0 && needed > avail + 1) {
      const scale = Math.max(0.62, (avail / needed) * 0.985);
      row.style.fontSize = `${scale.toFixed(4)}em`;
    }
  });
}
