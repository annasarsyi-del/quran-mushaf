import { QURAN_SEED } from '../data/quran-seed.js';
import { MushafCanvasEngine } from './canvas-engine.js';
import { QuranAudioEngine, QARI_LIST } from './audio-engine.js';
import {
  buildMadinah15LineSlots,
  ensureQcfPageFontLoaded,
  fitMushafLines,
  getArabicJuzName,
  getQcfFontFamily,
  isQcfFontLoaded,
  renderHafalankuBasmalahHtml,
  renderHafalankuSurahBannerHtml
} from './hafalanku-mushaf.js';

const ARABIC_DIGITS = ['٠', '١', '٢', '٣', '٤', '٥', '٦', '٧', '٨', '٩'];
const NOTES_KEY = 'mushaf_alqalam_notes_v1';
const PAGE_CACHE_PREFIX = 'mushaf_madinah_qcfv2_page_v2:';
const LAST_PAGE_KEY = 'mushaf_madinah_last_page_v1';
const TABLET_SPREAD_KEY = 'mushaf_tablet_spread_v1';
const TOTAL_PAGES = 604;
const DESKTOP_BREAKPOINT = 1100;

const INK_COLORS = [
  { hex: '#241C15', label: 'Tinta Espresso' },
  { hex: '#4A1D24', label: 'Maroon Mushaf' },
  { hex: '#14493F', label: 'Hijau Zamrud' },
  { hex: '#1D4ED8', label: 'Biru Qalqalah' },
  { hex: '#9A671C', label: 'Emas Sepia' }
];

const HIGHLIGHTER_COLORS = [
  { hex: '#facc15', label: 'Stabilo Kuning' },
  { hex: '#4ade80', label: 'Stabilo Hijau (Ghunnah)' },
  { hex: '#fb7185', label: 'Stabilo Merah (Mad)' },
  { hex: '#60a5fa', label: 'Stabilo Biru (Qalqalah)' },
  { hex: '#f59e0b', label: 'Stabilo Amber' }
];

const REPEAT_MODES = [
  { id: 'surah', label: 'Lanjut' },
  { id: 'repeat3', label: 'Ulang 3x' },
  { id: 'loop', label: 'Loop Ayat' },
  { id: 'once', label: '1 Ayat' }
];

const PLAYBACK_RATES = [0.75, 1.0, 1.25];

function toArabicNum(n) {
  return String(n).replace(/\d/g, (d) => ARABIC_DIGITS[Number(d)]);
}

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function formatTime(sec) {
  if (!Number.isFinite(sec) || sec <= 0) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

/**
 * Strict Tablet-Only Detection:
 * - True on iPadOS (including desktop-class Safari UA with maxTouchPoints > 1) and Android Tablets.
 * - False on Phones (minSide < 600px) and Laptops/Desktops (pointer: fine / non-tablet UA).
 */
function isTabletDevice() {
  const ua = navigator.userAgent || '';
  const maxTouch = navigator.maxTouchPoints || 0;
  const coarsePrimary = window.matchMedia?.('(pointer: coarse)').matches || false;
  const isIPad = /iPad/i.test(ua) || (/Macintosh/i.test(ua) && maxTouch > 1);
  const isAndroidTablet = /Android/i.test(ua) && !/Mobile/i.test(ua);
  const isGenericTablet = /Tablet|PlayBook|Silk|Kindle/i.test(ua);
  const minSide = Math.min(window.innerWidth, window.innerHeight);
  const maxSide = Math.max(window.innerWidth, window.innerHeight);
  const isTouchTabletViewport = coarsePrimary && minSide >= 600 && maxSide <= 1450;
  return isIPad || isAndroidTablet || isGenericTablet || isTouchTabletViewport;
}

function isTabletLandscape() {
  return (
    isTabletDevice() &&
    window.innerWidth > window.innerHeight &&
    window.innerWidth >= 820 &&
    window.innerHeight >= 540
  );
}

class MushafMadinahApp {
  constructor() {
    this.chapters = QURAN_SEED.chapters;
    this.chaptersById = {};
    this.globalOffsets = {};
    let acc = 0;
    for (const c of this.chapters) {
      this.chaptersById[c.id] = c;
      this.globalOffsets[c.id] = acc;
      acc += c.versesCount;
    }
    this.juzPages = QURAN_SEED.juzPages || [];
    this.pageCache = { ...(QURAN_SEED.pages || {}) };

    this.currentPage = this._loadLastPage();
    this.rightPage = this.currentPage;
    this.leftPage = null;
    this.rightVerses = [];
    this.leftVerses = [];
    this.currentVerses = [];

    this.viewMode = 'mushaf';
    this.interactionMode = 'read';
    this.drawerTab = 'surah';
    this.theme = 'parchment';
    this.fontScaleIndex = 1;
    this.fontScales = [0.88, 1.0, 1.12, 1.24];
    this.tabletSpreadPref = this._loadTabletSpreadPref(); // 'two' | 'one' (default 'two' on Tablet Landscape)
    this.wasTwoPageActive = false;

    this.selectedVerseIndex = 0;
    this.selectedWordIndex = 0;
    this.playingVerseIndex = -1;
    this.notes = this._loadNotes();
    this.toastTimer = null;
    this.resizeTimer = null;
    this.mushafZoom = 1;
    this.zoomBaseWidth = 0;
    this.zoomBaseHeight = 0;
    this.isPinching = false;
    this.authUser = null;
    this.authConfigured = false;
    this.authRedirectUri = `${window.location.origin}/api/auth/callback`;
    this.hasUnsavedChanges = false;
    this.isSaving = false;

    this._cacheDom();
    this._initEngines();
    this._bindUI();
    this._bindSwipePageFlip();
    this._bindPinchZoom();
    this._renderSwatches();
    this._syncSpreadClasses();
    this._syncSpreadButtons();
    this._applyTheme('parchment');
    this._syncInitialMeaningState();
    this._renderDrawerBody();
    this._initAuth();

    ensureQcfPageFontLoaded(1);
    this.loadPage(this.currentPage);
  }

  _loadLastPage() {
    try {
      const p = Number(localStorage.getItem(LAST_PAGE_KEY));
      if (p >= 1 && p <= TOTAL_PAGES) return p;
    } catch {}
    return 1;
  }

  _loadTabletSpreadPref() {
    try {
      const saved = localStorage.getItem(TABLET_SPREAD_KEY);
      if (saved === 'one' || saved === 'two') return saved;
    } catch {}
    return 'two';
  }

  isTwoPageActive() {
    return isTabletLandscape() && this.tabletSpreadPref === 'two' && this.viewMode === 'mushaf';
  }

  _isDesktopWide() {
    return window.innerWidth >= DESKTOP_BREAKPOINT && !this.isTwoPageActive();
  }

  _syncSpreadClasses() {
    const tabletLand = isTabletLandscape() && this.viewMode === 'mushaf';
    const twoActive = this.isTwoPageActive();
    document.body.classList.toggle('is-tablet-landscape', tabletLand);
    document.body.classList.toggle('spread-two-active', twoActive);
    this.wasTwoPageActive = twoActive;
  }

  _syncSpreadButtons() {
    const isTwo = this.tabletSpreadPref === 'two';
    this.el.spreadTwoBtn?.classList.toggle('active', isTwo);
    this.el.spreadOneBtn?.classList.toggle('active', !isTwo);
    this.el.settingsPopover?.querySelectorAll('[data-pop-spread]').forEach((b) => {
      b.classList.toggle('active', b.dataset.popSpread === this.tabletSpreadPref);
    });
  }

  _syncInitialMeaningState() {
    const open = this._isDesktopWide();
    this._setMeaningPanelOpen(open, false);
  }

  _cacheDom() {
    this.el = {
      surahPickerBtn: document.getElementById('surahPickerBtn'),
      surahPickerTitle: document.getElementById('surahPickerTitle'),
      surahPickerSub: document.getElementById('surahPickerSub'),
      drawerBackdrop: document.getElementById('drawerBackdrop'),
      surahDrawer: document.getElementById('surahDrawer'),
      closeDrawerBtn: document.getElementById('closeDrawerBtn'),
      tabSurahBtn: document.getElementById('tabSurahBtn'),
      tabJuzBtn: document.getElementById('tabJuzBtn'),
      tabPageBtn: document.getElementById('tabPageBtn'),
      drawerSearchWrap: document.getElementById('drawerSearchWrap'),
      surahSearchInput: document.getElementById('surahSearchInput'),
      surahList: document.getElementById('surahList'),

      modeReadBtn: document.getElementById('modeReadBtn'),
      modeDrawBtn: document.getElementById('modeDrawBtn'),
      spreadTwoBtn: document.getElementById('spreadTwoBtn'),
      spreadOneBtn: document.getElementById('spreadOneBtn'),
      viewMushafBtn: document.getElementById('viewMushafBtn'),
      viewPerkataBtn: document.getElementById('viewPerkataBtn'),
      viewTerjemahBtn: document.getElementById('viewTerjemahBtn'),
      toggleMeaningBtn: document.getElementById('toggleMeaningBtn'),
      themeBtn: document.getElementById('themeBtn'),
      fontDecBtn: document.getElementById('fontDecBtn'),
      fontIncBtn: document.getElementById('fontIncBtn'),

      settingsPopoverBtn: document.getElementById('settingsPopoverBtn'),
      settingsPopover: document.getElementById('settingsPopover'),
      popFontDecBtn: document.getElementById('popFontDecBtn'),
      popFontIncBtn: document.getElementById('popFontIncBtn'),
      popMeaningBtn: document.getElementById('popMeaningBtn'),
      popExitWriteBtn: document.getElementById('popExitWriteBtn'),
      popAccountBtn: document.getElementById('popAccountBtn'),

      authAccountBtn: document.getElementById('authAccountBtn'),
      authAccountLabel: document.getElementById('authAccountLabel'),
      authAccountAvatar: document.getElementById('authAccountAvatar'),
      authModalBackdrop: document.getElementById('authModalBackdrop'),
      authModal: document.getElementById('authModal'),
      closeAuthModalBtn: document.getElementById('closeAuthModalBtn'),
      authModalBody: document.getElementById('authModalBody'),

      writeFloatingDock: document.getElementById('writeFloatingDock'),
      dockSurahBtn: document.getElementById('dockSurahBtn'),
      dockToolsToggleBtn: document.getElementById('dockToolsToggleBtn'),
      dockColorDot: document.getElementById('dockColorDot'),
      dockUndoBtn: document.getElementById('dockUndoBtn'),
      dockSaveBtn: document.getElementById('dockSaveBtn'),
      dockAudioToggleBtn: document.getElementById('dockAudioToggleBtn'),
      dockMoreMenuBtn: document.getElementById('dockMoreMenuBtn'),
      dockExitWriteBtn: document.getElementById('dockExitWriteBtn'),

      drawToolbar: document.getElementById('drawToolbar'),
      toolPenBtn: document.getElementById('toolPenBtn'),
      toolCalligraphyBtn: document.getElementById('toolCalligraphyBtn'),
      toolHighlighterBtn: document.getElementById('toolHighlighterBtn'),
      toolEraserBtn: document.getElementById('toolEraserBtn'),
      swatchContainer: document.getElementById('swatchContainer'),
      strokeSizeSlider: document.getElementById('strokeSizeSlider'),
      sizeDotPreview: document.getElementById('sizeDotPreview'),
      traceOpacitySlider: document.getElementById('traceOpacitySlider'),
      traceOpacityVal: document.getElementById('traceOpacityVal'),
      pencilOnlyBtn: document.getElementById('pencilOnlyBtn'),
      undoBtn: document.getElementById('undoBtn'),
      redoBtn: document.getElementById('redoBtn'),
      toggleStrokesBtn: document.getElementById('toggleStrokesBtn'),
      clearStrokesBtn: document.getElementById('clearStrokesBtn'),
      saveStrokesBtn: document.getElementById('saveStrokesBtn'),
      exportPngBtn: document.getElementById('exportPngBtn'),

      mushafViewport: document.getElementById('mushafViewport'),
      mushafZoomSizer: document.getElementById('mushafZoomSizer'),
      madinahPageSheet: document.getElementById('madinahPageSheet'),
      zoomResetBtn: document.getElementById('zoomResetBtn'),
      zoomResetLabel: document.getElementById('zoomResetLabel'),
      madinahHeaderSurah: document.getElementById('madinahHeaderSurah'),
      madinahHeaderJuz: document.getElementById('madinahHeaderJuz'),
      mushafStage: document.getElementById('mushafStage'),
      mushafContent: document.getElementById('mushafContent'),
      annotationCanvas: document.getElementById('annotationCanvas'),

      madinahHeaderSurahLeft: document.getElementById('madinahHeaderSurahLeft'),
      madinahHeaderJuzLeft: document.getElementById('madinahHeaderJuzLeft'),
      mushafStageLeft: document.getElementById('mushafStageLeft'),
      mushafContentLeft: document.getElementById('mushafContentLeft'),
      annotationCanvasLeft: document.getElementById('annotationCanvasLeft'),

      pointerStatusChip: document.getElementById('pointerStatusChip'),
      strokeCountChip: document.getElementById('strokeCountChip'),

      prevPageBtn: document.getElementById('prevPageBtn'),
      nextPageBtn: document.getElementById('nextPageBtn'),
      nextSpreadBtn: document.getElementById('nextSpreadBtn'),
      pageNumberMedallion: document.getElementById('pageNumberMedallion'),
      pageNumArabic: document.getElementById('pageNumArabic'),
      pageNumLatin: document.getElementById('pageNumLatin'),
      pageNumberMedallionLeft: document.getElementById('pageNumberMedallionLeft'),
      pageNumArabicLeft: document.getElementById('pageNumArabicLeft'),
      pageNumLatinLeft: document.getElementById('pageNumLatinLeft'),

      meaningBackdrop: document.getElementById('meaningBackdrop'),
      meaningPanel: document.getElementById('meaningPanel'),
      closeMeaningBtn: document.getElementById('closeMeaningBtn'),
      meaningPanelBody: document.getElementById('meaningPanelBody'),

      playPauseBtn: document.getElementById('playPauseBtn'),
      prevAyahBtn: document.getElementById('prevAyahBtn'),
      nextAyahBtn: document.getElementById('nextAyahBtn'),
      audioAyahLabel: document.getElementById('audioAyahLabel'),
      audioTimeLabel: document.getElementById('audioTimeLabel'),
      audioTrack: document.getElementById('audioTrack'),
      audioTrackFill: document.getElementById('audioTrackFill'),
      qariSelect: document.getElementById('qariSelect'),
      speedBtn: document.getElementById('speedBtn'),
      repeatBtn: document.getElementById('repeatBtn'),
      audioPopoverBtn: document.getElementById('audioPopoverBtn'),
      audioPopover: document.getElementById('audioPopover'),
      mobileQariSelect: document.getElementById('mobileQariSelect'),
      mobileSpeedBtn: document.getElementById('mobileSpeedBtn'),
      mobileRepeatBtn: document.getElementById('mobileRepeatBtn'),
      toast: document.getElementById('toast')
    };
  }

  _forEachCanvas(fn) {
    if (this.canvasEngine) fn(this.canvasEngine);
    if (this.canvasEngineLeft) fn(this.canvasEngineLeft);
  }

  _syncHistoryUI() {
    const rightCount = this.canvasEngine ? this.canvasEngine.strokes.length : 0;
    const leftCount = this.isTwoPageActive() && this.canvasEngineLeft ? this.canvasEngineLeft.strokes.length : 0;
    const total = rightCount + leftCount;
    const canUndo = Boolean(
      (this.canvasEngine && this.canvasEngine.strokes.length > 0) ||
      (this.isTwoPageActive() && this.canvasEngineLeft && this.canvasEngineLeft.strokes.length > 0)
    );
    const canRedo = Boolean(
      (this.canvasEngine && this.canvasEngine.redoStack.length > 0) ||
      (this.isTwoPageActive() && this.canvasEngineLeft && this.canvasEngineLeft.redoStack.length > 0)
    );
    this.el.undoBtn.disabled = !canUndo;
    if (this.el.dockUndoBtn) this.el.dockUndoBtn.disabled = !canUndo;
    this.el.redoBtn.disabled = !canRedo;
    const pageLabel = this.isTwoPageActive() && this.leftPage
      ? `Hal. ${this.rightPage}–${this.leftPage}`
      : `Hal. ${this.currentPage}`;
    this.el.strokeCountChip.textContent = `${total} coretan · ${pageLabel}`;
  }

  _initEngines() {
    const onPointerActivity = (canvasRef) => (pointerType, active) => {
      this.lastActiveCanvas = canvasRef;
      const labels = {
        pen: 'Apple Pencil / Stylus aktif',
        touch: 'Menulis dengan Jari',
        mouse: 'Menulis dengan Mouse'
      };
      if (active) {
        this.el.pointerStatusChip.textContent = labels[pointerType] || 'Menulis aktif';
        this.el.pointerStatusChip.classList.add('pen-live');
      } else {
        this._setUnsavedState(true);
        this._updatePointerChipIdle();
      }
    };

    this.canvasEngine = new MushafCanvasEngine(
      this.el.annotationCanvas,
      this.el.mushafStage,
      {
        onHistoryChange: () => this._syncHistoryUI(),
        onPointerActivity: (pt, act) => onPointerActivity(this.canvasEngine)(pt, act)
      }
    );

    this.canvasEngineLeft = new MushafCanvasEngine(
      this.el.annotationCanvasLeft,
      this.el.mushafStageLeft,
      {
        onHistoryChange: () => this._syncHistoryUI(),
        onPointerActivity: (pt, act) => onPointerActivity(this.canvasEngineLeft)(pt, act)
      }
    );

    this.lastActiveCanvas = this.canvasEngine;

    this.audioEngine = new QuranAudioEngine({
      onAyahChange: (verse, idx) => {
        this.playingVerseIndex = idx;
        this.selectedVerseIndex = idx;
        this.selectedWordIndex = 0;
        this._highlightPlayingAyah(idx);
        this._renderMeaningPanel();
        this._updateAudioMeta();
      },
      onProgress: (cur, dur) => {
        const pct = dur > 0 ? Math.min(100, (cur / dur) * 100) : 0;
        this.el.audioTrackFill.style.width = `${pct}%`;
        this.el.audioTimeLabel.textContent = `${formatTime(cur)} / ${formatTime(dur)}`;
      },
      onStateChange: (state) => {
        this._updateAudioButtons(state);
        this._highlightPlayingAyah(state.isPlaying ? state.currentIndex : -1);
      },
      onPageFinished: async () => {
        const nextTarget = this.isTwoPageActive()
          ? (this.leftPage ? this.leftPage + 1 : TOTAL_PAGES + 1)
          : this.currentPage + 1;
        if (nextTarget <= TOTAL_PAGES) {
          await this.loadPage(nextTarget, { autoPlay: true });
        } else {
          this._updateAudioButtons(this.audioEngine.getState());
        }
      },
      onNotice: (msg) => this.showToast(msg)
    });

    const qariOptions = QARI_LIST.map(
      (q) => `<option value="${q.id}">${escapeHtml(q.name)}</option>`
    ).join('');
    this.el.qariSelect.innerHTML = qariOptions;
    this.el.mobileQariSelect.innerHTML = qariOptions;
  }

  _closeAllPopovers() {
    this.el.settingsPopover?.classList.remove('open');
    this.el.settingsPopoverBtn?.classList.remove('active');
    this.el.dockMoreMenuBtn?.classList.remove('active');
    this.el.dockMoreMenuBtn?.setAttribute('aria-expanded', 'false');
    this.el.audioPopover?.classList.remove('open');
    this.el.audioPopoverBtn?.classList.remove('active');
  }

  _setDrawToolbarOpen(open) {
    this.el.drawToolbar?.classList.toggle('collapsed', !open);
    this.el.dockToolsToggleBtn?.classList.toggle('active', open);
    this.el.dockToolsToggleBtn?.setAttribute('aria-expanded', String(open));
  }

  _syncDockColorDot() {
    if (!this.el.dockColorDot || !this.canvasEngine) return;
    this.el.dockColorDot.style.background =
      this.canvasEngine.tool === 'eraser' ? 'var(--ink-muted)' : this.canvasEngine.color;
  }

  _setMeaningPanelOpen(open, triggerRefit = true) {
    this.el.meaningPanel.classList.toggle('collapsed', !open);
    this.el.toggleMeaningBtn.classList.toggle('active', open);
    const showBackdrop = open && !this._isDesktopWide();
    this.el.meaningBackdrop?.classList.toggle('open', showBackdrop);

    if (triggerRefit) {
      setTimeout(() => this._refitAllStages(), 270);
    }
  }

  _refitAllStages() {
    if (this.viewMode === 'mushaf') {
      fitMushafLines(this.el.mushafContent);
      if (this.isTwoPageActive()) fitMushafLines(this.el.mushafContentLeft);
    }
    this._forEachCanvas((c) => c.resize());
  }

  _stepPage(delta) {
    const step = this.isTwoPageActive() ? delta * 2 : delta;
    const base = this.isTwoPageActive() ? this.rightPage : this.currentPage;
    const target = Math.max(1, Math.min(TOTAL_PAGES, base + step));
    if (target !== base) {
      this.loadPage(target);
    }
  }

  setTabletSpreadPref(pref) {
    if (pref !== 'two' && pref !== 'one') return;
    this.tabletSpreadPref = pref;
    try { localStorage.setItem(TABLET_SPREAD_KEY, pref); } catch {}
    this._syncSpreadButtons();
    this._syncSpreadClasses();
    if (this.isTwoPageActive()) {
      this._setMeaningPanelOpen(false, false);
    }
    this.loadPage(this.currentPage);
    this.showToast(pref === 'two' ? 'Mode 2 Halaman Mushaf aktif' : 'Mode 1 Halaman Mushaf aktif');
  }

  _bindUI() {
    // Navigation Drawer
    this.el.surahPickerBtn.addEventListener('click', () => {
      this._closeAllPopovers();
      this._toggleDrawer(true);
    });
    const openPageJump = () => {
      this._closeAllPopovers();
      this._switchDrawerTab('page');
      this._toggleDrawer(true);
    };
    this.el.pageNumberMedallion.addEventListener('click', openPageJump);
    this.el.pageNumberMedallionLeft?.addEventListener('click', openPageJump);
    this.el.closeDrawerBtn.addEventListener('click', () => this._toggleDrawer(false));
    this.el.drawerBackdrop.addEventListener('click', () => this._toggleDrawer(false));

    this.el.tabSurahBtn.addEventListener('click', () => this._switchDrawerTab('surah'));
    this.el.tabJuzBtn.addEventListener('click', () => this._switchDrawerTab('juz'));
    this.el.tabPageBtn.addEventListener('click', () => this._switchDrawerTab('page'));
    this.el.surahSearchInput.addEventListener('input', () => this._renderDrawerBody());

    // Page Flipper (works for both 1-page and 2-page spread!)
    this.el.prevPageBtn.addEventListener('click', () => this._stepPage(-1));
    this.el.nextPageBtn.addEventListener('click', () => this._stepPage(1));
    this.el.nextSpreadBtn?.addEventListener('click', () => this._stepPage(1));

    // Tablet Landscape 2-Page / 1-Page Toggle
    this.el.spreadTwoBtn?.addEventListener('click', () => this.setTabletSpreadPref('two'));
    this.el.spreadOneBtn?.addEventListener('click', () => this.setTabletSpreadPref('one'));
    this.el.settingsPopover?.querySelectorAll('[data-pop-spread]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.setTabletSpreadPref(btn.dataset.popSpread);
        this._closeAllPopovers();
      });
    });

    // Mode Read / Draw
    this.el.modeReadBtn.addEventListener('click', () => this.setInteractionMode('read'));
    this.el.modeDrawBtn.addEventListener('click', () => this.setInteractionMode('draw'));

    // View Modes
    this.el.viewMushafBtn.addEventListener('click', () => this.setViewMode('mushaf'));
    this.el.viewPerkataBtn.addEventListener('click', () => this.setViewMode('perkata'));
    this.el.viewTerjemahBtn.addEventListener('click', () => this.setViewMode('terjemah'));
    this.el.settingsPopover.querySelectorAll('[data-pop-view]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.setViewMode(btn.dataset.popView);
        this._closeAllPopovers();
      });
    });

    // Themes
    this.el.themeBtn.addEventListener('click', () => {
      const order = ['parchment', 'clean', 'night'];
      const next = order[(order.indexOf(this.theme) + 1) % order.length];
      this._applyTheme(next);
      const names = { parchment: 'Kertas Mushaf', clean: 'Kertas Cerah', night: 'Mode Malam' };
      this.showToast(names[next]);
    });
    this.el.settingsPopover.querySelectorAll('[data-pop-theme]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this._applyTheme(btn.dataset.popTheme);
        this._closeAllPopovers();
      });
    });

    // Font Size
    const decFont = () => {
      if (this.fontScaleIndex > 0) {
        this.fontScaleIndex -= 1;
        this._applyFontScale();
      }
    };
    const incFont = () => {
      if (this.fontScaleIndex < this.fontScales.length - 1) {
        this.fontScaleIndex += 1;
        this._applyFontScale();
      }
    };
    this.el.fontDecBtn.addEventListener('click', decFont);
    this.el.fontIncBtn.addEventListener('click', incFont);
    this.el.popFontDecBtn.addEventListener('click', decFont);
    this.el.popFontIncBtn.addEventListener('click', incFont);

    // Popovers
    this.el.settingsPopoverBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = !this.el.settingsPopover.classList.contains('open');
      this._closeAllPopovers();
      if (willOpen) {
        this.el.settingsPopover.classList.add('open');
        this.el.settingsPopoverBtn.classList.add('active');
      }
    });

    this.el.audioPopoverBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = !this.el.audioPopover.classList.contains('open');
      this._closeAllPopovers();
      if (willOpen) {
        this.el.audioPopover.classList.add('open');
        this.el.audioPopoverBtn.classList.add('active');
      }
    });

    document.addEventListener('click', (e) => {
      if (
        !e.target.closest('#settingsPopover') &&
        !e.target.closest('#settingsPopoverBtn') &&
        !e.target.closest('#dockMoreMenuBtn') &&
        !e.target.closest('#audioPopover') &&
        !e.target.closest('#audioPopoverBtn')
      ) {
        this._closeAllPopovers();
      }
      if (
        this.interactionMode === 'draw' &&
        !this.el.drawToolbar.classList.contains('collapsed') &&
        !e.target.closest('#drawToolbar') &&
        !e.target.closest('#writeFloatingDock')
      ) {
        this._setDrawToolbarOpen(false);
      }
    });

    // Floating Write-Mode Compact Dock
    this.el.dockSurahBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this._closeAllPopovers();
      this._setDrawToolbarOpen(false);
      this._toggleDrawer(true);
    });

    this.el.dockToolsToggleBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = this.el.drawToolbar.classList.contains('collapsed');
      this._closeAllPopovers();
      this._setDrawToolbarOpen(willOpen);
    });

    this.el.dockUndoBtn?.addEventListener('click', () => this._performUndo());
    this.el.dockSaveBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this._saveCurrentStrokes();
    });
    this.el.saveStrokesBtn?.addEventListener('click', () => this._saveCurrentStrokes());

    // Account / Google Login Modal triggers
    this.el.authAccountBtn?.addEventListener('click', () => this._openAuthModal());
    this.el.popAccountBtn?.addEventListener('click', () => {
      this._closeAllPopovers();
      this._openAuthModal();
    });
    this.el.closeAuthModalBtn?.addEventListener('click', () => this._closeAuthModal());
    this.el.authModalBackdrop?.addEventListener('click', () => this._closeAuthModal());

    this.el.dockAudioToggleBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = !document.body.classList.contains('write-audio-open');
      document.body.classList.toggle('write-audio-open', willOpen);
      this.el.dockAudioToggleBtn.classList.toggle('active', willOpen);
      this.el.dockAudioToggleBtn.setAttribute('aria-expanded', String(willOpen));
      setTimeout(() => this._forEachCanvas((c) => c.resize()), 60);
    });

    this.el.dockMoreMenuBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      const willOpen = !this.el.settingsPopover.classList.contains('open');
      this._setDrawToolbarOpen(false);
      this._closeAllPopovers();
      if (willOpen) {
        this.el.settingsPopover.classList.add('open');
        this.el.dockMoreMenuBtn.classList.add('active');
        this.el.dockMoreMenuBtn.setAttribute('aria-expanded', 'true');
      }
    });

    this.el.dockExitWriteBtn?.addEventListener('click', () => this.setInteractionMode('read'));
    this.el.popExitWriteBtn?.addEventListener('click', () => {
      this._closeAllPopovers();
      this.setInteractionMode('read');
    });
    this.el.popMeaningBtn?.addEventListener('click', () => {
      this._closeAllPopovers();
      const isCollapsed = this.el.meaningPanel.classList.contains('collapsed');
      this._setMeaningPanelOpen(isCollapsed, true);
    });

    // Auto-tuck floating menus the moment user starts writing on the canvas
    const onCanvasTouchStart = () => {
      if (this.interactionMode !== 'draw') return;
      if (!this.el.drawToolbar.classList.contains('collapsed')) this._setDrawToolbarOpen(false);
      if (this.el.settingsPopover.classList.contains('open')) this._closeAllPopovers();
    };
    this.el.mushafStage?.addEventListener('pointerdown', onCanvasTouchStart, { capture: true });
    this.el.mushafStageLeft?.addEventListener('pointerdown', onCanvasTouchStart, { capture: true });

    // Makna Panel
    this.el.toggleMeaningBtn.addEventListener('click', () => {
      this._closeAllPopovers();
      const isCollapsed = this.el.meaningPanel.classList.contains('collapsed');
      this._setMeaningPanelOpen(isCollapsed, true);
    });
    this.el.closeMeaningBtn.addEventListener('click', () => this._setMeaningPanelOpen(false, true));
    this.el.meaningBackdrop.addEventListener('click', () => this._setMeaningPanelOpen(false, true));

    // Drawing tools (synced to both Right & Left canvases!)
    this.el.toolPenBtn.addEventListener('click', () => this._selectTool('pen'));
    this.el.toolCalligraphyBtn.addEventListener('click', () => this._selectTool('calligraphy'));
    this.el.toolHighlighterBtn.addEventListener('click', () => this._selectTool('highlighter'));
    this.el.toolEraserBtn.addEventListener('click', () => this._selectTool('eraser'));

    this.el.strokeSizeSlider.addEventListener('input', (e) => {
      const val = Number(e.target.value);
      this._forEachCanvas((c) => c.setSize(val));
      const dot = Math.max(4, Math.min(15, val * 1.7));
      this.el.sizeDotPreview.style.width = `${dot}px`;
      this.el.sizeDotPreview.style.height = `${dot}px`;
    });

    // Mode Jiplak Opacity Slider
    const savedRaw = localStorage.getItem('mushaf_trace_opacity_v1');
    const savedTrace = savedRaw !== null ? Number(savedRaw) : 22;
    this._applyTraceOpacity(Number.isFinite(savedTrace) ? savedTrace : 22);
    this.el.traceOpacitySlider?.addEventListener('input', (e) => {
      this._applyTraceOpacity(Number(e.target.value));
    });

    this.el.pencilOnlyBtn.addEventListener('click', () => {
      const next = !this.canvasEngine.pencilOnly;
      this._forEachCanvas((c) => c.setPencilOnly(next));
      this.el.pencilOnlyBtn.classList.toggle('active', next);
      this._updatePointerChipIdle();
      this.showToast(next ? 'Palm Rejection aktif: khusus Apple Pencil' : 'Mode Jari & Apple Pencil aktif');
    });

    this.el.undoBtn.addEventListener('click', () => this._performUndo());
    this.el.redoBtn.addEventListener('click', () => this._performRedo());

    this.el.toggleStrokesBtn.addEventListener('click', () => {
      const next = !this.canvasEngine.visible;
      this._forEachCanvas((c) => c.setVisible(next));
      this.el.toggleStrokesBtn.classList.toggle('active', !next);
      this.showToast(next ? 'Coretan ditampilkan' : 'Coretan disembunyikan sementara');
    });

    this.el.clearStrokesBtn.addEventListener('click', () => {
      const hasAny = this.canvasEngine.strokes.length > 0 || (this.isTwoPageActive() && this.canvasEngineLeft.strokes.length > 0);
      if (!hasAny) return;
      this.canvasEngine.clear();
      if (this.isTwoPageActive()) this.canvasEngineLeft.clear();
      this._setUnsavedState(true);
      this.showToast('Coretan halaman dibersihkan (klik Undo untuk kembalikan)');
    });

    this.el.exportPngBtn.addEventListener('click', () => {
      const target = this.lastActiveCanvas || this.canvasEngine;
      const pNum = target === this.canvasEngineLeft && this.leftPage ? this.leftPage : this.rightPage;
      target.exportAnnotationsPNG(`mushaf-madinah-hal-${pNum}`);
      this.showToast(`Coretan Hal. ${pNum} diunduh sebagai PNG`);
    });

    // Audio controls
    this.el.playPauseBtn.addEventListener('click', () => this.audioEngine.togglePlay());
    this.el.prevAyahBtn.addEventListener('click', () => this.audioEngine.prev());
    this.el.nextAyahBtn.addEventListener('click', () => this.audioEngine.next());

    const onQariChange = (val, label) => {
      this.el.qariSelect.value = val;
      this.el.mobileQariSelect.value = val;
      this.audioEngine.setQari(val);
      this.showToast(`Qari: ${label}`);
    };
    this.el.qariSelect.addEventListener('change', (e) => {
      onQariChange(e.target.value, e.target.options[e.target.selectedIndex].text);
    });
    this.el.mobileQariSelect.addEventListener('change', (e) => {
      onQariChange(e.target.value, e.target.options[e.target.selectedIndex].text);
    });

    this.el.audioTrack.addEventListener('click', (e) => {
      const rect = this.el.audioTrack.getBoundingClientRect();
      const ratio = (e.clientX - rect.left) / Math.max(1, rect.width);
      this.audioEngine.seekRatio(ratio);
    });

    const cycleSpeed = () => {
      const idx = (PLAYBACK_RATES.indexOf(this.audioEngine.rate) + 1) % PLAYBACK_RATES.length;
      const r = PLAYBACK_RATES[idx];
      this.audioEngine.setRate(r);
      this.el.speedBtn.textContent = `${r}x`;
      this.el.mobileSpeedBtn.textContent = `Kecepatan: ${r}x`;
    };
    this.el.speedBtn.addEventListener('click', cycleSpeed);
    this.el.mobileSpeedBtn.addEventListener('click', cycleSpeed);

    const cycleRepeat = () => {
      const curIdx = REPEAT_MODES.findIndex((m) => m.id === this.audioEngine.repeatMode);
      const next = REPEAT_MODES[(curIdx + 1) % REPEAT_MODES.length];
      this.audioEngine.setRepeatMode(next.id);
      this.el.repeatBtn.textContent = next.label;
      this.el.mobileRepeatBtn.textContent = `Ulang: ${next.label}`;
      const isSpecial = next.id === 'repeat3' || next.id === 'loop';
      this.el.repeatBtn.classList.toggle('active', isSpecial);
      this.el.mobileRepeatBtn.classList.toggle('active', isSpecial);
    };
    this.el.repeatBtn.addEventListener('click', cycleRepeat);
    this.el.mobileRepeatBtn.addEventListener('click', cycleRepeat);

    // Responsive Refit & Automatic Tablet Portrait <-> Landscape 2-Page Spread Switching
    const handleViewportChange = () => {
      clearTimeout(this.resizeTimer);
      this.resizeTimer = setTimeout(() => {
        const prevTwo = this.wasTwoPageActive;
        this._syncSpreadClasses();
        const nowTwo = this.isTwoPageActive();

        if (prevTwo !== nowTwo) {
          if (nowTwo) this._setMeaningPanelOpen(false, false);
          this.loadPage(this.currentPage);
          return;
        }

        const isOpen = !this.el.meaningPanel.classList.contains('collapsed');
        this.el.meaningBackdrop.classList.toggle('open', isOpen && !this._isDesktopWide());
        this._refitAllStages();
      }, 100);
    };
    window.addEventListener('resize', handleViewportChange);
    window.addEventListener('orientationchange', handleViewportChange);

    // Keyboard Shortcuts
    window.addEventListener('keydown', (e) => {
      const tag = (e.target && e.target.tagName) || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;

      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) this._performRedo();
        else this._performUndo();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        this._performRedo();
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        this._saveCurrentStrokes();
      } else if ((e.metaKey || e.ctrlKey) && e.key === '0') {
        e.preventDefault();
        this._resetMushafZoom();
      } else if (e.code === 'Space') {
        e.preventDefault();
        this.audioEngine.togglePlay();
      } else if (e.key === 'ArrowLeft') {
        this._stepPage(1);
      } else if (e.key === 'ArrowRight') {
        this._stepPage(-1);
      } else if (e.key === 'Escape') {
        this._closeAllPopovers();
        this._closeAuthModal();
        if (this.interactionMode === 'draw') this._setDrawToolbarOpen(false);
        this._toggleDrawer(false);
        if (!this._isDesktopWide()) this._setMeaningPanelOpen(false, false);
      }
    });
  }

  _performUndo() {
    const primary = this.lastActiveCanvas || this.canvasEngine;
    if (primary.undo()) {
      this._setUnsavedState(true);
      return;
    }
    const other = primary === this.canvasEngine ? this.canvasEngineLeft : this.canvasEngine;
    if (this.isTwoPageActive() && other && other.undo()) {
      this._setUnsavedState(true);
    }
  }

  _performRedo() {
    const primary = this.lastActiveCanvas || this.canvasEngine;
    if (primary.redo()) {
      this._setUnsavedState(true);
      return;
    }
    const other = primary === this.canvasEngine ? this.canvasEngineLeft : this.canvasEngine;
    if (this.isTwoPageActive() && other && other.redo()) {
      this._setUnsavedState(true);
    }
  }

  _bindSwipePageFlip() {
    let startX = 0;
    let startY = 0;
    let tracking = false;

    this.el.mushafViewport.addEventListener('touchstart', (e) => {
      if (this.interactionMode === 'draw' || this.isPinching || this.mushafZoom > 1.02 || e.touches.length !== 1) return;
      const t = e.touches[0];
      if (t.touchType === 'stylus') return;
      startX = t.clientX;
      startY = t.clientY;
      tracking = true;
    }, { passive: true });

    this.el.mushafViewport.addEventListener('touchend', (e) => {
      if (!tracking || this.interactionMode === 'draw' || this.isPinching || this.mushafZoom > 1.02) return;
      tracking = false;
      const t = e.changedTouches[0];
      if (!t) return;
      const dx = t.clientX - startX;
      const dy = t.clientY - startY;
      if (Math.abs(dx) > 76 && Math.abs(dy) < 48) {
        if (dx > 0) this._stepPage(1);
        else this._stepPage(-1);
      }
    }, { passive: true });
  }

  _bindPinchZoom() {
    const vp = this.el.mushafViewport;
    const sizer = this.el.mushafZoomSizer;
    if (!vp || !sizer) return;

    let startDist = 0;
    let startZoom = 1;
    let anchorX = 0;
    let anchorY = 0;
    let pinchReleaseTimer = null;

    const getTouchMetrics = (touches) => {
      const t0 = touches[0];
      const t1 = touches[1];
      const dx = t1.clientX - t0.clientX;
      const dy = t1.clientY - t0.clientY;
      return {
        dist: Math.max(1, Math.hypot(dx, dy)),
        midX: (t0.clientX + t1.clientX) / 2,
        midY: (t0.clientY + t1.clientY) / 2
      };
    };

    vp.addEventListener('touchstart', (e) => {
      if (e.touches.length === 2) {
        clearTimeout(pinchReleaseTimer);
        this.isPinching = true;
        this._forEachCanvas((c) => c.setPinching(true));
        e.preventDefault();

        const { dist, midX, midY } = getTouchMetrics(e.touches);
        startDist = dist;
        startZoom = this.mushafZoom;

        if (startZoom <= 1.001) {
          this.zoomBaseWidth = this.el.madinahPageSheet.offsetWidth;
          this.zoomBaseHeight = this.el.madinahPageSheet.offsetHeight;
        }
        const sizerRect = sizer.getBoundingClientRect();
        anchorX = (midX - sizerRect.left) / startZoom;
        anchorY = (midY - sizerRect.top) / startZoom;
      }
    }, { capture: true, passive: false });

    vp.addEventListener('touchmove', (e) => {
      if (!this.isPinching || e.touches.length !== 2) return;
      e.preventDefault();

      const { dist, midX, midY } = getTouchMetrics(e.touches);
      const nextZoom = Math.max(1, Math.min(3.5, startZoom * (dist / startDist)));
      this._setMushafZoom(nextZoom);

      const newSizerRect = sizer.getBoundingClientRect();
      const currentScreenX = newSizerRect.left + anchorX * nextZoom;
      const currentScreenY = newSizerRect.top + anchorY * nextZoom;
      vp.scrollLeft += (currentScreenX - midX);
      vp.scrollTop += (currentScreenY - midY);
    }, { capture: true, passive: false });

    const onPinchEnd = (e) => {
      if (!this.isPinching) return;
      if (e.touches.length === 2) {
        const { dist, midX, midY } = getTouchMetrics(e.touches);
        startDist = dist;
        startZoom = this.mushafZoom;
        const sizerRect = sizer.getBoundingClientRect();
        anchorX = (midX - sizerRect.left) / startZoom;
        anchorY = (midY - sizerRect.top) / startZoom;
        return;
      }
      if (e.touches.length === 0) {
        if (this.mushafZoom < 1.06) {
          this._resetMushafZoom(true);
        }
        clearTimeout(pinchReleaseTimer);
        pinchReleaseTimer = setTimeout(() => {
          this.isPinching = false;
          this._forEachCanvas((c) => c.setPinching(false));
        }, 90);
      }
    };

    vp.addEventListener('touchend', onPinchEnd, { capture: true, passive: true });
    vp.addEventListener('touchcancel', onPinchEnd, { capture: true, passive: true });

    // Trackpad pinch / Ctrl + Wheel zoom on desktop & laptop
    vp.addEventListener('wheel', (e) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const prevZoom = this.mushafZoom;
      if (prevZoom <= 1.001) {
        this.zoomBaseWidth = this.el.madinahPageSheet.offsetWidth;
        this.zoomBaseHeight = this.el.madinahPageSheet.offsetHeight;
      }
      const sizerRect = sizer.getBoundingClientRect();
      const ax = (e.clientX - sizerRect.left) / prevZoom;
      const ay = (e.clientY - sizerRect.top) / prevZoom;

      const factor = Math.exp(-e.deltaY * 0.008);
      const nextZoom = Math.max(1, Math.min(3.5, prevZoom * factor));
      if (nextZoom < 1.03) {
        this._resetMushafZoom(true);
        return;
      }
      this._setMushafZoom(nextZoom);

      const newRect = sizer.getBoundingClientRect();
      vp.scrollLeft += (newRect.left + ax * nextZoom) - e.clientX;
      vp.scrollTop += (newRect.top + ay * nextZoom) - e.clientY;
    }, { passive: false });

    this.el.zoomResetBtn?.addEventListener('click', () => this._resetMushafZoom());
  }

  _setMushafZoom(scale) {
    const z = Math.max(1, Math.min(3.5, Number(scale) || 1));
    const sheet = this.el.madinahPageSheet;
    const sizer = this.el.mushafZoomSizer;
    const vp = this.el.mushafViewport;
    if (!sheet || !sizer || !vp) return;

    if (z <= 1.001) {
      this._resetMushafZoom(true);
      return;
    }

    if (!this.zoomBaseWidth || !this.zoomBaseHeight) {
      this.zoomBaseWidth = sheet.offsetWidth;
      this.zoomBaseHeight = sheet.offsetHeight;
    }

    this.mushafZoom = z;
    vp.classList.add('is-zoomed');
    sheet.style.width = `${this.zoomBaseWidth}px`;
    sheet.style.transform = `scale(${z})`;
    sizer.style.width = `${Math.ceil(this.zoomBaseWidth * z)}px`;
    sizer.style.height = `${Math.ceil(this.zoomBaseHeight * z)}px`;

    if (this.el.zoomResetLabel) {
      this.el.zoomResetLabel.textContent = `${Math.round(z * 100)}%`;
    }
    this.el.zoomResetBtn?.classList.add('visible');
  }

  _resetMushafZoom(silent = false) {
    const wasZoomed = this.mushafZoom > 1.001;
    this.mushafZoom = 1;
    this.zoomBaseWidth = 0;
    this.zoomBaseHeight = 0;
    this.el.mushafViewport?.classList.remove('is-zoomed');
    if (this.el.madinahPageSheet) {
      this.el.madinahPageSheet.style.width = '';
      this.el.madinahPageSheet.style.transform = '';
    }
    if (this.el.mushafZoomSizer) {
      this.el.mushafZoomSizer.style.width = '';
      this.el.mushafZoomSizer.style.height = '';
    }
    this.el.zoomResetBtn?.classList.remove('visible');
    if (wasZoomed && !silent) {
      this.showToast('Zoom dikembalikan ke 100%');
    }
  }

  _toggleDrawer(open) {
    this.el.surahDrawer.classList.toggle('open', open);
    this.el.drawerBackdrop.classList.toggle('open', open);
    if (open) {
      this._renderDrawerBody();
      if (this.drawerTab === 'surah') setTimeout(() => this.el.surahSearchInput.focus(), 80);
    }
  }

  _switchDrawerTab(tab) {
    this.drawerTab = tab;
    this.el.tabSurahBtn.classList.toggle('active', tab === 'surah');
    this.el.tabJuzBtn.classList.toggle('active', tab === 'juz');
    this.el.tabPageBtn.classList.toggle('active', tab === 'page');
    this.el.drawerSearchWrap.style.display = tab === 'surah' ? 'block' : 'none';
    this._renderDrawerBody();
  }

  _renderDrawerBody() {
    if (this.drawerTab === 'surah') {
      const q = (this.el.surahSearchInput.value || '').trim().toLowerCase();
      const numVal = Number(q);
      let jumpBanner = '';
      if (q && Number.isInteger(numVal) && numVal >= 1 && numVal <= TOTAL_PAGES) {
        jumpBanner = `
          <button class="surah-item active" data-jump-page="${numVal}">
            <span class="surah-num-badge">Hal</span>
            <span class="surah-item-info">
              <span class="surah-item-name">Buka Halaman ${numVal}</span>
              <span class="surah-item-sub">Mushaf Madinah · Hal. ${numVal} / 604</span>
            </span>
            <span class="surah-item-ar">${toArabicNum(numVal)}</span>
          </button>
        `;
      }

      const filtered = this.chapters.filter((c) => {
        if (!q) return true;
        return (
          String(c.id) === q ||
          String(c.page) === q ||
          c.name.toLowerCase().includes(q) ||
          c.meaning.toLowerCase().includes(q) ||
          c.arabic.includes(q)
        );
      });

      const activeChIds = new Set(this.currentVerses.map((v) => v.c));

      this.el.surahList.innerHTML = jumpBanner + filtered.map((c) => `
        <button class="surah-item ${activeChIds.has(c.id) ? 'active' : ''}" data-jump-page="${c.page}">
          <span class="surah-num-badge">${c.id}</span>
          <span class="surah-item-info">
            <span class="surah-item-name">${escapeHtml(c.name)}</span>
            <span class="surah-item-sub">Hal. ${c.page} · ${escapeHtml(c.meaning)} · ${c.versesCount} Ayat</span>
          </span>
          <span class="surah-item-ar">${escapeHtml(c.arabic)}</span>
        </button>
      `).join('');

      this.el.surahList.querySelectorAll('[data-jump-page]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this._toggleDrawer(false);
          this.loadPage(Number(btn.dataset.jumpPage));
        });
      });
    } else if (this.drawerTab === 'juz') {
      const activeJuz = this.currentVerses[0]?.j || 1;
      this.el.surahList.innerHTML = this.juzPages.map((startPage, idx) => {
        const jNum = idx + 1;
        return `
          <button class="surah-item ${jNum === activeJuz ? 'active' : ''}" data-jump-page="${startPage}">
            <span class="surah-num-badge">${jNum}</span>
            <span class="surah-item-info">
              <span class="surah-item-name">Juz ${jNum}</span>
              <span class="surah-item-sub">Mulai Halaman ${startPage} Mushaf Madinah</span>
            </span>
            <span class="surah-item-ar">${escapeHtml(getArabicJuzName(jNum))}</span>
          </button>
        `;
      }).join('');

      this.el.surahList.querySelectorAll('[data-jump-page]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this._toggleDrawer(false);
          this.loadPage(Number(btn.dataset.jumpPage));
        });
      });
    } else {
      const popular = [1, 2, 3, 22, 42, 62, 82, 102, 121, 142, 162, 182, 201, 222, 242, 262, 282, 293, 302, 322, 342, 362, 382, 402, 422, 440, 442, 462, 482, 502, 522, 531, 542, 562, 582, 596, 601, 603, 604];
      this.el.surahList.innerHTML = `
        <form id="pageJumpForm" class="page-quick-form">
          <input id="pageJumpInput" type="number" min="1" max="604" value="${this.currentPage}" placeholder="Nomor halaman (1–604)" />
          <button type="submit" class="btn-pill">Buka</button>
        </form>
        <div class="section-label" style="padding:2px 4px;">Halaman Cepat (Awal Juz &amp; Surah Populer)</div>
        <div class="page-jump-grid">
          ${popular.map((p) => `<button class="page-jump-btn ${p === this.currentPage ? 'active' : ''}" data-jump-page="${p}">${p}</button>`).join('')}
        </div>
      `;

      document.getElementById('pageJumpForm')?.addEventListener('submit', (e) => {
        e.preventDefault();
        const val = Number(document.getElementById('pageJumpInput')?.value);
        if (val >= 1 && val <= TOTAL_PAGES) {
          this._toggleDrawer(false);
          this.loadPage(val);
        } else {
          this.showToast('Masukkan nomor halaman antara 1 sampai 604');
        }
      });

      this.el.surahList.querySelectorAll('[data-jump-page]').forEach((btn) => {
        btn.addEventListener('click', () => {
          this._toggleDrawer(false);
          this.loadPage(Number(btn.dataset.jumpPage));
        });
      });
    }
  }

  async _getOrFetchPageVerses(p) {
    let verses = this.pageCache[String(p)];
    if (!verses) {
      try {
        const cached = localStorage.getItem(PAGE_CACHE_PREFIX + p);
        if (cached) {
          verses = JSON.parse(cached);
          this.pageCache[String(p)] = verses;
        }
      } catch {}
    }
    if (!verses) {
      verses = await this._fetchMadinahPage(p);
      this.pageCache[String(p)] = verses;
      try { localStorage.setItem(PAGE_CACHE_PREFIX + p, JSON.stringify(verses)); } catch {}
    }
    return verses;
  }

  async loadPage(pageNum, options = {}) {
    this._resetMushafZoom(true);
    const p = Math.max(1, Math.min(TOTAL_PAGES, Number(pageNum) || 1));
    this._syncSpreadClasses();
    const twoActive = this.isTwoPageActive();

    const rightP = twoActive ? (p % 2 === 1 ? p : p - 1) : p;
    const leftP = twoActive && rightP < TOTAL_PAGES ? rightP + 1 : null;

    this.currentPage = p;
    this.rightPage = rightP;
    this.leftPage = leftP;
    try { localStorage.setItem(LAST_PAGE_KEY, String(p)); } catch {}

    // Update page numbers & navigation state
    this.el.pageNumArabic.textContent = toArabicNum(rightP);
    this.el.pageNumLatin.textContent = `${rightP} / ${TOTAL_PAGES}`;
    this.el.prevPageBtn.disabled = rightP <= 1;
    this.el.nextPageBtn.disabled = rightP >= TOTAL_PAGES;

    if (leftP) {
      this.el.pageNumArabicLeft.textContent = toArabicNum(leftP);
      this.el.pageNumLatinLeft.textContent = `${leftP} / ${TOTAL_PAGES}`;
      if (this.el.nextSpreadBtn) this.el.nextSpreadBtn.disabled = leftP >= TOTAL_PAGES;
    }

    const fontPromises = [ensureQcfPageFontLoaded(rightP), ensureQcfPageFontLoaded(1)];
    if (leftP) fontPromises.push(ensureQcfPageFontLoaded(leftP));

    if (!this.pageCache[String(rightP)]) {
      this.el.mushafContent.innerHTML = `<div class="loading-state">Memuat Halaman ${rightP} Mushaf Madinah...</div>`;
    }
    if (leftP && !this.pageCache[String(leftP)]) {
      this.el.mushafContentLeft.innerHTML = `<div class="loading-state">Memuat Halaman ${leftP} Mushaf Madinah...</div>`;
    }

    let rightV = [];
    let leftV = [];
    try {
      const dataPromises = [this._getOrFetchPageVerses(rightP)];
      if (leftP) dataPromises.push(this._getOrFetchPageVerses(leftP));
      const [rRes, lRes] = await Promise.all(dataPromises);
      rightV = rRes || [];
      leftV = lRes || [];
    } catch {
      this.el.mushafContent.innerHTML = `<div class="loading-state">Tidak dapat memuat Halaman ${rightP} saat offline. Halaman 1, 2, 3, 562, 603, dan 604 tersedia offline.</div>`;
      this.showToast('Koneksi dibutuhkan untuk memuat halaman ini');
      return;
    }

    await Promise.all(fontPromises);
    if (this.rightPage !== rightP || this.leftPage !== leftP) return;

    this.rightVerses = rightV;
    this.leftVerses = leftV;
    this.currentVerses = leftP ? [...rightV, ...leftV] : [...rightV];
    this.selectedVerseIndex = 0;
    this.selectedWordIndex = 0;
    this.playingVerseIndex = -1;

    // Update Right Page Header & Top Picker
    const rCh = this.chaptersById[rightV[0]?.c] || this.chapters[0];
    const rJuz = rightV[0]?.j || 1;
    this.el.madinahHeaderSurah.textContent = `سُورَةُ ${rCh.arabic}`;
    this.el.madinahHeaderJuz.textContent = getArabicJuzName(rJuz);

    if (leftP && leftV.length) {
      const lCh = this.chaptersById[leftV[0]?.c] || rCh;
      const lJuz = leftV[0]?.j || rJuz;
      this.el.madinahHeaderSurahLeft.textContent = `سُورَةُ ${lCh.arabic}`;
      this.el.madinahHeaderJuzLeft.textContent = getArabicJuzName(lJuz);
      this.el.surahPickerTitle.textContent = `${rCh.name} · Hal. ${rightP}–${leftP}`;
      this.el.surahPickerSub.textContent = `Juz ${rJuz} · 2 Halaman Mushaf`;
    } else {
      const chIds = [...new Set(rightV.map((v) => v.c))];
      this.el.surahPickerTitle.textContent = `${rCh.name} · Hal. ${rightP}`;
      this.el.surahPickerSub.textContent = `Juz ${rJuz} · ${chIds.length > 1 ? chIds.length + ' Surah' : rCh.meaning}`;
    }

    this.audioEngine.setVerses(this.currentVerses);
    this._renderMushafContent();
    this._renderMeaningPanel();
    this._updateAudioMeta();

    this.canvasEngine.loadPage(`p${rightP}`, this.viewMode);
    if (leftP) {
      this.canvasEngineLeft.loadPage(`p${leftP}`, 'mushaf');
    }
    this._setUnsavedState(false);
    this._loadCloudStrokesForCurrentPage();
    this.el.mushafViewport.scrollTop = 0;

    if (options.autoPlay && this.currentVerses.length) {
      this.audioEngine.playIndex(0);
    }

    // Quietly prefetch next page(s)
    const prefetchStart = leftP ? leftP + 1 : rightP + 1;
    const prefetchList = leftP ? [prefetchStart, prefetchStart + 1] : [prefetchStart];
    for (const np of prefetchList) {
      if (np <= TOTAL_PAGES) {
        ensureQcfPageFontLoaded(np);
        if (!this.pageCache[String(np)]) {
          this._getOrFetchPageVerses(np).catch(() => {});
        }
      }
    }
  }

  async _fetchMadinahPage(pageNum) {
    const url = `https://api.quran.com/api/v4/verses/by_page/${pageNum}?language=id&words=true&translations=33&per_page=50&word_fields=code_v2,text_uthmani,line_number,translation,transliteration&fields=text_uthmani,chapter_id,juz_number,hizb_number`;
    const res = await fetch(url);
    if (!res.ok) throw new Error('API Error');
    const data = await res.json();
    const verses = [];
    for (const v of data.verses || []) {
      const cid = Number(v.verse_key.split(':')[0]);
      const vnum = v.verse_number;
      const offset = this.globalOffsets[cid] || 0;
      const transRaw = v.translations?.[0]?.text || '';
      const transClean = transRaw.replace(/<sup[^>]*>.*?<\/sup>/g, '').replace(/<[^>]+>/g, '').trim();
      const words = [];
      let endLine = null;
      let endV2 = '';
      for (const w of v.words || []) {
        if (w.char_type_name === 'end') {
          endLine = w.line_number;
          endV2 = w.code_v2 || '';
          continue;
        }
        if (w.char_type_name !== 'word') continue;
        words.push({
          ar: w.text_uthmani || w.text || '',
          v2: w.code_v2 || '',
          ln: w.line_number || 1,
          tr: w.transliteration?.text || '',
          id: w.translation?.text || '',
          au: w.audio_url || ''
        });
      }
      if (!endLine && words.length) endLine = words[words.length - 1].ln;
      verses.push({
        c: cid,
        n: vnum,
        g: offset + vnum,
        k: v.verse_key,
        p: pageNum,
        j: v.juz_number || 1,
        h: v.hizb_number || 1,
        el: endLine || 1,
        ev2: endV2,
        ar: v.text_uthmani || '',
        id: transClean,
        w: words
      });
    }
    return verses;
  }

  setViewMode(mode) {
    if (this.viewMode === mode) return;
    this.viewMode = mode;
    this.el.viewMushafBtn.classList.toggle('active', mode === 'mushaf');
    this.el.viewPerkataBtn.classList.toggle('active', mode === 'perkata');
    this.el.viewTerjemahBtn.classList.toggle('active', mode === 'terjemah');
    this.el.settingsPopover.querySelectorAll('[data-pop-view]').forEach((b) => {
      b.classList.toggle('active', b.dataset.popView === mode);
    });
    this._syncSpreadClasses();
    this.loadPage(this.currentPage);
  }

  setInteractionMode(mode) {
    this.interactionMode = mode;
    const isDraw = mode === 'draw';
    this.el.modeReadBtn.classList.toggle('active', !isDraw);
    this.el.modeDrawBtn.classList.toggle('active', isDraw);
    document.body.classList.toggle('write-focus-mode', isDraw);
    if (!isDraw) {
      document.body.classList.remove('write-audio-open');
      this.el.dockAudioToggleBtn?.classList.remove('active');
      this.el.dockAudioToggleBtn?.setAttribute('aria-expanded', 'false');
    }
    this._closeAllPopovers();
    // In Write Focus Mode, keep the full draw toolbar collapsed by default
    // so only the tiny floating icon dock hangs at the top until clicked.
    this._setDrawToolbarOpen(false);
    this.el.mushafContent.classList.toggle('tracing-mode', isDraw);
    this.el.mushafContentLeft?.classList.toggle('tracing-mode', isDraw);
    this._forEachCanvas((c) => c.setMode(mode));
    this._updatePointerChipIdle();
    this._syncDockColorDot();
    if (isDraw) {
      this._setMeaningPanelOpen(false, false);
      this.showToast('Mode Tulis fokus aktif — ketuk ikon di atas untuk alat tulis & menu');
    }
    setTimeout(() => this._refitAllStages(), 60);
  }

  _applyTraceOpacity(pct) {
    const clamped = Math.max(0, Math.min(100, Number(pct) || 0));
    document.documentElement.style.setProperty('--trace-opacity', String(clamped / 100));
    if (this.el.traceOpacitySlider) this.el.traceOpacitySlider.value = String(clamped);
    if (this.el.traceOpacityVal) this.el.traceOpacityVal.textContent = `${clamped}%`;
    try { localStorage.setItem('mushaf_trace_opacity_v1', String(clamped)); } catch {}
  }

  _updatePointerChipIdle() {
    this.el.pointerStatusChip.classList.remove('pen-live');
    if (this.interactionMode === 'read') {
      this.el.pointerStatusChip.textContent = 'Ketuk kata untuk makna · Apple Pencil siap menulis langsung';
    } else if (this.canvasEngine.pencilOnly) {
      this.el.pointerStatusChip.textContent = 'Palm Rejection Aktif · Tulis dengan Apple Pencil';
    } else {
      this.el.pointerStatusChip.textContent = 'Mode Jiplak Aktif · Tulis dengan jari, Apple Pencil, atau mouse';
    }
  }

  _selectTool(tool) {
    this._forEachCanvas((c) => c.setTool(tool));
    this.el.toolPenBtn.classList.toggle('active', tool === 'pen');
    this.el.toolCalligraphyBtn.classList.toggle('active', tool === 'calligraphy');
    this.el.toolHighlighterBtn.classList.toggle('active', tool === 'highlighter');
    this.el.toolEraserBtn.classList.toggle('active', tool === 'eraser');

    if (tool === 'highlighter') {
      const ok = HIGHLIGHTER_COLORS.some((c) => c.hex === this.canvasEngine.color);
      if (!ok) this._forEachCanvas((c) => c.setColor(HIGHLIGHTER_COLORS[0].hex));
    } else if (tool === 'pen' || tool === 'calligraphy') {
      const ok = INK_COLORS.some((c) => c.hex === this.canvasEngine.color);
      if (!ok) this._forEachCanvas((c) => c.setColor(INK_COLORS[1].hex));
    }
    this._renderSwatches();
  }

  _renderSwatches() {
    const palette = this.canvasEngine.tool === 'highlighter' ? HIGHLIGHTER_COLORS : INK_COLORS;
    this.el.swatchContainer.innerHTML = palette.map((c) => {
      const active = this.canvasEngine.color.toLowerCase() === c.hex.toLowerCase() ? 'active' : '';
      return `<button class="swatch ${active}" style="background:${c.hex}" title="${escapeHtml(c.label)}" data-color="${c.hex}" aria-label="${escapeHtml(c.label)}"></button>`;
    }).join('');

    this.el.swatchContainer.querySelectorAll('.swatch').forEach((btn) => {
      btn.addEventListener('click', () => {
        this._forEachCanvas((c) => c.setColor(btn.dataset.color));
        if (this.canvasEngine.tool === 'eraser') this._selectTool('pen');
        else this._renderSwatches();
      });
    });
    this._syncDockColorDot();
  }

  _applyTheme(theme) {
    this.theme = theme;
    if (theme === 'parchment') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', theme);
    this.el.settingsPopover.querySelectorAll('[data-pop-theme]').forEach((b) => {
      b.classList.toggle('active', b.dataset.popTheme === theme);
    });
    if (this.currentVerses.length) this._renderMushafContent();
    this._forEachCanvas((c) => c.render());
  }

  _applyFontScale() {
    document.documentElement.style.setProperty('--madinah-scale', String(this.fontScales[this.fontScaleIndex]));
    requestAnimationFrame(() => {
      this._refitAllStages();
    });
  }

  _renderMushafContent() {
    if (!this.rightVerses.length) return;
    const isNight = this.theme === 'night';

    if (this.viewMode === 'mushaf') {
      this.el.mushafContent.innerHTML = this._build15LinePageHtml(this.rightPage, this.rightVerses, 0, isNight);
      if (this.isTwoPageActive() && this.leftPage && this.leftVerses.length) {
        this.el.mushafContentLeft.innerHTML = this._build15LinePageHtml(
          this.leftPage,
          this.leftVerses,
          this.rightVerses.length,
          isNight
        );
      } else {
        this.el.mushafContentLeft.innerHTML = '';
      }
    } else if (this.viewMode === 'perkata') {
      const html = this.currentVerses.map((v, vIdx) => {
        const ch = this.chaptersById[v.c];
        const headerHtml = v.n === 1 ? renderHafalankuSurahBannerHtml(v.c, `سُورَةُ ${ch?.arabic || ''}`, isNight) : '';
        const tiles = v.w.map((w, wIdx) => {
          const isSel = vIdx === this.selectedVerseIndex && wIdx === this.selectedWordIndex;
          return `
            <div class="word-tile ${isSel ? 'active-word' : ''}" data-vi="${vIdx}" data-wi="${wIdx}">
              <span class="word-tile-ar">${escapeHtml(w.ar)}</span>
              <span class="word-tile-tr">${escapeHtml(w.tr)}</span>
              <span class="word-tile-id">${escapeHtml(w.id)}</span>
            </div>
          `;
        }).join('');
        const playingCls = vIdx === this.playingVerseIndex ? 'playing' : '';
        const selectedCls = vIdx === this.selectedVerseIndex ? 'selected-ayah' : '';
        return `
          ${headerHtml}
          <article class="ayah-card ${playingCls} ${selectedCls}" data-ayah-idx="${vIdx}">
            <div class="ayah-card-head">
              <span class="ayah-badge">${escapeHtml(ch?.name || '')} · Ayat ${v.n}</span>
              <button class="btn-pill secondary" data-play-ayah="${vIdx}">Putar Ayat</button>
            </div>
            <div class="word-grid-rtl">${tiles}</div>
            <div class="ayah-translation-box">
              <span class="ayah-translation-label">Makna Kalimat (Kemenag RI)</span>
              ${escapeHtml(v.id)}
            </div>
          </article>
        `;
      }).join('');
      this.el.mushafContent.innerHTML = `<div class="interlinear-list">${html}</div>`;
      this.el.mushafContentLeft.innerHTML = '';
    } else {
      const html = this.currentVerses.map((v, vIdx) => {
        const ch = this.chaptersById[v.c];
        const headerHtml = v.n === 1 ? renderHafalankuSurahBannerHtml(v.c, `سُورَةُ ${ch?.arabic || ''}`, isNight) : '';
        const wordsHtml = v.w.map((w, wIdx) => {
          const isSel = vIdx === this.selectedVerseIndex && wIdx === this.selectedWordIndex;
          return `<span class="mushaf-qcf-word ${isSel ? 'active-word' : ''}" data-vi="${vIdx}" data-wi="${wIdx}">${escapeHtml(w.ar)}</span>`;
        }).join(' ');
        const playingCls = vIdx === this.playingVerseIndex ? 'playing' : '';
        const selectedCls = vIdx === this.selectedVerseIndex ? 'selected-ayah' : '';
        return `
          ${headerHtml}
          <article class="ayah-card ${playingCls} ${selectedCls}" data-ayah-idx="${vIdx}">
            <div class="ayah-card-head">
              <span class="ayah-badge">${escapeHtml(ch?.name || '')} · QS. ${escapeHtml(v.k)}</span>
              <button class="btn-pill secondary" data-play-ayah="${vIdx}">Putar Ayat</button>
            </div>
            <div class="ayah-arabic-block">${wordsHtml} <span class="mushaf-qcf-end" data-ayah-medallion="${vIdx}">۝${toArabicNum(v.n)}</span></div>
            <div class="ayah-translation-box">
              <span class="ayah-translation-label">Makna Kalimat</span>
              ${escapeHtml(v.id)}
            </div>
          </article>
        `;
      }).join('');
      this.el.mushafContent.innerHTML = `<div class="interlinear-list">${html}</div>`;
      this.el.mushafContentLeft.innerHTML = '';
    }

    this._bindMushafInteractions(this.el.mushafContent);
    if (this.isTwoPageActive()) this._bindMushafInteractions(this.el.mushafContentLeft);

    requestAnimationFrame(() => {
      this._refitAllStages();
    });
  }

  _build15LinePageHtml(p, verses, viOffset, isNight) {
    const isOpening = p === 1 || p === 2;
    const qcfReady = isQcfFontLoaded(p);
    const qcfP1Ready = isQcfFontLoaded(1);
    const qcfFamily = getQcfFontFamily(p);
    const slots = buildMadinah15LineSlots(p, verses, this.chaptersById);

    const rowsHtml = slots.map((slot) => {
      if (slot.kind === 'surah_header') {
        const ch = this.chaptersById[slot.surahId];
        return `
          <div class="mushaf-line-row" style="justify-content:center;">
            ${renderHafalankuSurahBannerHtml(slot.surahId, `سُورَةُ ${ch?.arabic || ''}`, isNight)}
          </div>
        `;
      }

      if (slot.kind === 'basmalah') {
        return renderHafalankuBasmalahHtml(qcfP1Ready);
      }

      if (slot.kind === 'empty') {
        return `<div class="mushaf-line-row mushaf-line-row--empty" aria-hidden="true">&nbsp;</div>`;
      }

      const alignCls = slot.centered ? 'mushaf-line-text--centered' : 'mushaf-line-text--justified';
      const fallbackCls = qcfReady ? '' : 'mushaf-line-text--fallback';
      const fontStyle = qcfReady
        ? `font-family:'${qcfFamily}', 'Amiri Quran', 'Amiri', serif;`
        : '';

      const tokensHtml = slot.words.map((tok) => {
        const globalVi = tok.vi + viOffset;
        const isPlay = globalVi === this.playingVerseIndex;
        const isSelAyah = globalVi === this.selectedVerseIndex;
        if (tok.type === 'end') {
          const glyph = (qcfReady && tok.v2) ? tok.v2 : toArabicNum(tok.n);
          return `<span class="mushaf-qcf-end ${isPlay ? 'playing-word' : ''}" data-ayah-medallion="${globalVi}" data-ayah-idx="${globalVi}" title="Ayat ${tok.n} — klik untuk makna & audio">${escapeHtml(glyph)}</span>`;
        }
        const isSelWord = isSelAyah && tok.wi === this.selectedWordIndex;
        const cls = [
          'mushaf-qcf-word',
          isPlay ? 'playing-word' : '',
          isSelAyah ? 'selected-ayah-word' : '',
          isSelWord ? 'active-word' : ''
        ].filter(Boolean).join(' ');
        const glyph = (qcfReady && tok.v2) ? tok.v2 : tok.ar;
        return `<span class="${cls}" data-vi="${globalVi}" data-wi="${tok.wi}" data-ayah-idx="${globalVi}">${escapeHtml(glyph)}</span>`;
      }).join('');

      return `
        <div class="mushaf-line-row" data-line="${slot.lineNumber}">
          <div class="mushaf-line-text ${alignCls} ${fallbackCls}" style="${fontStyle}">
            ${tokensHtml}
          </div>
        </div>
      `;
    }).join('');

    return `
      <div dir="rtl" lang="ar" class="mushaf-lines-stage ${isOpening ? 'mushaf-lines-stage--opening' : ''}">
        ${rowsHtml}
      </div>
    `;
  }

  _bindMushafInteractions(containerEl) {
    if (!containerEl) return;
    containerEl.querySelectorAll('[data-vi][data-wi]').forEach((node) => {
      node.addEventListener('click', (e) => {
        if (this.interactionMode === 'draw' && !this.canvasEngine.pencilOnly) return;
        e.stopPropagation();
        this.selectWord(Number(node.dataset.vi), Number(node.dataset.wi), true);
      });
    });

    containerEl.querySelectorAll('[data-ayah-medallion]').forEach((node) => {
      node.addEventListener('click', (e) => {
        if (this.interactionMode === 'draw' && !this.canvasEngine.pencilOnly) return;
        e.stopPropagation();
        this.selectWord(Number(node.dataset.ayahMedallion), 0, true);
      });
    });

    containerEl.querySelectorAll('[data-play-ayah]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this.audioEngine.playIndex(Number(btn.dataset.playAyah));
      });
    });
  }

  selectWord(vIdx, wIdx, openPanel = false) {
    if (!this.currentVerses[vIdx]) return;
    this.selectedVerseIndex = vIdx;
    this.selectedWordIndex = Math.max(0, Math.min(this.currentVerses[vIdx].w.length - 1, wIdx));

    const root = this.el.madinahPageSheet;
    root.querySelectorAll('.active-word').forEach((n) => n.classList.remove('active-word'));
    root.querySelectorAll('.selected-ayah-word').forEach((n) => n.classList.remove('selected-ayah-word'));
    root.querySelectorAll('.selected-ayah').forEach((n) => n.classList.remove('selected-ayah'));

    root.querySelectorAll(`[data-ayah-idx="${vIdx}"]`).forEach((n) => {
      if (n.classList.contains('mushaf-qcf-word')) n.classList.add('selected-ayah-word');
      else if (n.classList.contains('ayah-card')) n.classList.add('selected-ayah');
    });

    const wordEl = root.querySelector(`[data-vi="${vIdx}"][data-wi="${this.selectedWordIndex}"]`);
    if (wordEl) wordEl.classList.add('active-word');

    if (openPanel && this.el.meaningPanel.classList.contains('collapsed')) {
      this._setMeaningPanelOpen(true, true);
    }

    this._renderMeaningPanel();
    if (!this.audioEngine.isPlaying) {
      this.audioEngine.currentIndex = vIdx;
      this._updateAudioMeta();
    }
  }

  _highlightPlayingAyah(idx) {
    const root = this.el.madinahPageSheet;
    root.querySelectorAll('.playing, .playing-word').forEach((n) => {
      n.classList.remove('playing', 'playing-word');
    });
    if (idx >= 0) {
      const nodes = root.querySelectorAll(`[data-ayah-idx="${idx}"]`);
      nodes.forEach((n) => {
        if (n.classList.contains('ayah-card')) n.classList.add('playing');
        else n.classList.add('playing-word');
      });
      if (nodes[0]) nodes[0].scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  _renderMeaningPanel() {
    const verse = this.currentVerses[this.selectedVerseIndex];
    if (!verse) {
      this.el.meaningPanelBody.innerHTML = `<div class="loading-state">Ketuk kata atau ayat pada Mushaf Madinah untuk melihat makna kata dan makna kalimat.</div>`;
      return;
    }

    const ch = this.chaptersById[verse.c];
    const word = verse.w[this.selectedWordIndex] || verse.w[0] || { ar: '', tr: '', id: '' };
    const noteText = this.notes[verse.k] || '';

    const chipsHtml = verse.w.map((w, idx) => `
      <button class="mini-word-chip ${idx === this.selectedWordIndex ? 'active' : ''}" data-chip-wi="${idx}">
        <span class="ar">${escapeHtml(w.ar)}</span>
        <span class="id">${escapeHtml(w.id)}</span>
      </button>
    `).join('');

    this.el.meaningPanelBody.innerHTML = `
      <div class="word-spotlight">
        <div class="section-label" style="justify-content:center;margin-bottom:2px;">
          Makna Kata · ${escapeHtml(ch?.name || '')} Ayat ${verse.n}
        </div>
        <div class="word-spotlight-ar">${escapeHtml(word.ar)}</div>
        <div class="word-spotlight-tr">${escapeHtml(word.tr)}</div>
        <div class="word-spotlight-meaning">"${escapeHtml(word.id)}"</div>
        <div class="word-spotlight-actions">
          <button class="btn-pill" id="playWordBtn">Dengar Kata</button>
          <button class="btn-pill secondary" id="playSelectedAyahBtn">Putar Ayat ${verse.n}</button>
        </div>
      </div>

      <div class="section-card">
        <div class="section-label">
          <span>Makna Kalimat (QS. ${escapeHtml(verse.k)})</span>
          <span>Hal. ${verse.p} · Juz ${verse.j}</span>
        </div>
        <p class="sentence-meaning-text">${escapeHtml(verse.id)}</p>
      </div>

      <div class="section-card">
        <div class="section-label">
          <span>Bedah Kata dalam Kalimat</span>
          <span>${verse.w.length} kata</span>
        </div>
        <div class="word-breakdown-chips">${chipsHtml}</div>
      </div>

      <div class="section-card">
        <div class="section-label">
          <span>Catatan Tadabbur QS. ${escapeHtml(verse.k)}</span>
          <span id="noteSavedTag" style="color:var(--accent)">Tersimpan</span>
        </div>
        <textarea id="tadabburNoteInput" class="tadabbur-textarea" placeholder="Tulis catatan tajwid, tafsir ringkas, atau renungan ayat ini...">${escapeHtml(noteText)}</textarea>
      </div>
    `;

    document.getElementById('playWordBtn')?.addEventListener('click', () => this.audioEngine.playWord(word));
    document.getElementById('playSelectedAyahBtn')?.addEventListener('click', () => this.audioEngine.playIndex(this.selectedVerseIndex));

    this.el.meaningPanelBody.querySelectorAll('[data-chip-wi]').forEach((chip) => {
      chip.addEventListener('click', () => {
        const wi = Number(chip.dataset.chipWi);
        this.selectWord(this.selectedVerseIndex, wi, false);
        const wObj = verse.w[wi];
        if (wObj) this.audioEngine.playWord(wObj);
      });
    });

    const noteInput = document.getElementById('tadabburNoteInput');
    const savedTag = document.getElementById('noteSavedTag');
    noteInput?.addEventListener('input', () => {
      this.notes[verse.k] = noteInput.value;
      this._saveNotes();
      if (savedTag) savedTag.textContent = 'Tersimpan ✓';
    });
  }

  _updateAudioMeta() {
    const v = this.currentVerses[this.audioEngine.currentIndex];
    if (v) {
      const ch = this.chaptersById[v.c];
      this.el.audioAyahLabel.textContent = `Hal. ${v.p} · ${ch?.name || ''} Ayat ${v.n}`;
    }
  }

  _updateAudioButtons(state) {
    this.el.playPauseBtn.innerHTML = state.isPlaying
      ? '<svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>'
      : '<svg width="17" height="17" viewBox="0 0 24 24" fill="currentColor"><polygon points="6,4 20,12 6,20"/></svg>';
    this.el.playPauseBtn.setAttribute('aria-label', state.isPlaying ? 'Jeda murottal' : 'Putar murottal');
    this._updateAudioMeta();
  }

  _loadNotes() {
    try { return JSON.parse(localStorage.getItem(NOTES_KEY) || '{}'); }
    catch { return {}; }
  }

  _saveNotes() {
    try { localStorage.setItem(NOTES_KEY, JSON.stringify(this.notes)); } catch {}
  }

  // =========================================================================
  // GOOGLE AUTH & CLOUD SAVE (Cloudflare Worker + D1)
  // =========================================================================
  async _initAuth() {
    const params = new URLSearchParams(window.location.search);
    const authParam = params.get('auth');
    if (authParam) {
      const cleanUrl = window.location.pathname + window.location.hash;
      window.history.replaceState({}, '', cleanUrl);
      if (authParam === 'success') {
        this.showToast('Berhasil masuk dengan akun Google');
      } else if (authParam === 'cancelled') {
        this.showToast('Login Google dibatalkan');
      } else {
        this.showToast('Gagal login Google, silakan coba lagi');
      }
    }

    try {
      const res = await fetch('/api/auth/me', { credentials: 'same-origin' });
      if (res.ok) {
        const data = await res.json();
        this.authConfigured = Boolean(data.configured);
        this.authUser = data.user || null;
        if (data.redirectUri) this.authRedirectUri = data.redirectUri;
      }
    } catch {
      // Offline or static-only dev preview; local saving still works seamlessly
    }

    this._renderAuthUI();
    if (this.authUser) {
      this._loadCloudStrokesForCurrentPage();
    }
  }

  _renderAuthUI() {
    const btn = this.el.authAccountBtn;
    const label = this.el.authAccountLabel;
    const avatar = this.el.authAccountAvatar;
    const popBtn = this.el.popAccountBtn;

    if (this.authUser) {
      btn?.classList.add('signed-in');
      if (label) label.textContent = (this.authUser.name || this.authUser.email || 'Akun').split(' ')[0];
      if (avatar && this.authUser.picture) {
        avatar.src = this.authUser.picture;
      }
      if (btn) btn.title = `Masuk sebagai ${this.authUser.email} (klik untuk kelola)`;
      if (popBtn) popBtn.textContent = `${this.authUser.name || this.authUser.email} ✓`;
    } else {
      btn?.classList.remove('signed-in');
      if (label) label.textContent = 'Masuk';
      if (avatar) avatar.removeAttribute('src');
      if (btn) btn.title = 'Masuk dengan Google untuk simpan tulisan ke cloud';
      if (popBtn) popBtn.textContent = 'Masuk Google';
    }
  }

  _openAuthModal() {
    this._renderAuthModalBody();
    this.el.authModalBackdrop?.classList.add('open');
    this.el.authModal?.classList.add('open');
  }

  _closeAuthModal() {
    this.el.authModalBackdrop?.classList.remove('open');
    this.el.authModal?.classList.remove('open');
  }

  _renderAuthModalBody() {
    const body = this.el.authModalBody;
    if (!body) return;

    if (this.authUser) {
      body.innerHTML = `
        <div class="auth-profile-card">
          ${this.authUser.picture ? `<img src="${escapeHtml(this.authUser.picture)}" alt="" />` : ''}
          <div>
            <div class="auth-profile-name">${escapeHtml(this.authUser.name || 'Pengguna Google')}</div>
            <div class="auth-profile-email">${escapeHtml(this.authUser.email || '')}</div>
          </div>
        </div>
        <span class="auth-status-badge">● Tersinkron ke akun Google</span>
        <p style="margin:0;">Tulisan &amp; jiplakan mushaf yang Anda simpan melalui tombol <strong>Simpan</strong> akan tersimpan di akun Google Anda dan bisa dilanjutkan kapan saja dari perangkat lain.</p>
        <div class="auth-modal-actions">
          <button id="modalSyncNowBtn" class="btn-pill">Simpan Halaman Ini</button>
          <button id="modalLogoutBtn" class="btn-pill secondary">Keluar</button>
        </div>
      `;

      document.getElementById('modalSyncNowBtn')?.addEventListener('click', async () => {
        await this._saveCurrentStrokes();
        this._closeAuthModal();
      });

      document.getElementById('modalLogoutBtn')?.addEventListener('click', async () => {
        try {
          await fetch('/api/auth/logout', { method: 'POST', credentials: 'same-origin' });
        } catch {}
        this.authUser = null;
        this._renderAuthUI();
        this._closeAuthModal();
        this.showToast('Berhasil keluar dari akun Google');
      });
      return;
    }

    const googleIconSvg = `<svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true"><path fill="#4285F4" d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17z"/><path fill="#34A853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24z"/><path fill="#FBBC05" d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14z"/><path fill="#EA4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96z"/></svg>`;

    if (this.authConfigured) {
      body.innerHTML = `
        <p style="margin:0;">Masuk dengan akun Google untuk menyimpan tulisan mushaf Anda ke cloud dan melanjutkannya kapan saja dari perangkat lain.</p>
        <button id="modalGoogleSignInBtn" class="google-signin-cta">
          ${googleIconSvg}
          <span>Lanjutkan dengan Google</span>
        </button>
        <p style="margin:0;font-size:0.75rem;color:var(--ink-muted);">Tanpa login, tombol <strong>Simpan</strong> tetap menyimpan tulisan Anda di perangkat ini.</p>
      `;
      document.getElementById('modalGoogleSignInBtn')?.addEventListener('click', () => {
        window.location.href = '/api/auth/google';
      });
    } else {
      body.innerHTML = `
        <p style="margin:0;">Tombol <strong>Simpan</strong> sudah aktif menyimpan tulisan Anda di perangkat ini. Untuk mengaktifkan <strong>Login Google &amp; Simpan Cloud</strong> antar perangkat, admin perlu menambahkan kredensial Google OAuth di Cloudflare Worker:</p>
        <div class="auth-setup-box">
          <div><strong>1.</strong> Buat OAuth 2.0 Client ID (Web) di Google Cloud Console dengan Authorized Redirect URI:</div>
          <div class="auth-code-line">
            <span id="redirectUriText">${escapeHtml(this.authRedirectUri)}</span>
            <button id="copyRedirectUriBtn" class="chip-toggle" style="flex-shrink:0;">Salin</button>
          </div>
          <div><strong>2.</strong> Jalankan di terminal proyek:</div>
          <div class="auth-code-line"><span>npx wrangler secret put GOOGLE_CLIENT_ID<br/>npx wrangler secret put GOOGLE_CLIENT_SECRET</span></div>
        </div>
      `;
      document.getElementById('copyRedirectUriBtn')?.addEventListener('click', async () => {
        try {
          await navigator.clipboard.writeText(this.authRedirectUri);
          this.showToast('Redirect URI disalin');
        } catch {
          this.showToast('Salin URL secara manual dari kotak di atas');
        }
      });
    }
  }

  _setUnsavedState(unsaved) {
    this.hasUnsavedChanges = Boolean(unsaved);
    this.el.dockSaveBtn?.classList.toggle('has-unsaved', this.hasUnsavedChanges);
  }

  async _saveCurrentStrokes() {
    if (this.isSaving) return;
    this.isSaving = true;

    try {
      const targets = [this.canvasEngine];
      if (this.isTwoPageActive() && this.canvasEngineLeft) {
        targets.push(this.canvasEngineLeft);
      }

      for (const c of targets) {
        c.save();
      }

      const pageLabel = this.isTwoPageActive() && this.leftPage
        ? `Hal. ${this.rightPage}–${this.leftPage}`
        : `Hal. ${this.currentPage}`;

      if (this.authUser) {
        let allSynced = true;
        for (const c of targets) {
          const res = await fetch('/api/strokes', {
            method: 'PUT',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              storageKey: c.storageKey,
              strokes: c.strokes
            })
          });
          if (!res.ok) allSynced = false;
        }
        if (allSynced) {
          this._setUnsavedState(false);
          this._flashSaveSuccess();
          this.showToast(`Tersimpan ke akun Google (${pageLabel})`);
        } else {
          this.showToast(`Tersimpan lokal (${pageLabel}) · sinkron cloud gagal`);
        }
      } else {
        this._setUnsavedState(false);
        this._flashSaveSuccess();
        this.showToast(`Tersimpan di perangkat (${pageLabel})`);
      }
    } catch {
      this.showToast('Tersimpan di perangkat (offline)');
    } finally {
      this.isSaving = false;
    }
  }

  _flashSaveSuccess() {
    this.el.dockSaveBtn?.classList.add('saved-flash');
    setTimeout(() => this.el.dockSaveBtn?.classList.remove('saved-flash'), 1100);
  }

  async _loadCloudStrokesForCurrentPage() {
    if (!this.authUser) return;
    const targets = [this.canvasEngine];
    if (this.isTwoPageActive() && this.canvasEngineLeft) {
      targets.push(this.canvasEngineLeft);
    }

    for (const c of targets) {
      const expectedKey = c.storageKey;
      try {
        const res = await fetch(`/api/strokes?key=${encodeURIComponent(expectedKey)}`, {
          credentials: 'same-origin'
        });
        if (!res.ok) continue;
        const data = await res.json();
        if (c.storageKey !== expectedKey) continue;
        if (Array.isArray(data.strokes)) {
          c.setStrokes(data.strokes, true);
        }
      } catch {
        // Keep local strokes if network fails
      }
    }
  }

  showToast(message) {
    this.el.toast.textContent = message;
    this.el.toast.classList.add('show');
    clearTimeout(this.toastTimer);
    this.toastTimer = setTimeout(() => this.el.toast.classList.remove('show'), 2400);
  }
}

window.addEventListener('DOMContentLoaded', () => {
  window.mushafApp = new MushafMadinahApp();
});
