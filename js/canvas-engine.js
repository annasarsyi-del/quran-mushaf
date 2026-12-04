/**
 * Mushaf Al-Qalam — Apple Pencil, Touch & Mouse Vector Annotation Engine
 * Supports pressure sensitivity, coalesced 120Hz/240Hz Apple Pencil events,
 * palm rejection, auto-draw with Apple Pencil in Read mode, multiply highlighter,
 * pixel-accurate eraser on transparent layer, undo/redo, and localStorage persistence.
 */

const STORAGE_PREFIX = 'mushaf_alqalam_strokes_v1:';

export class MushafCanvasEngine {
  constructor(canvasEl, stageEl, callbacks = {}) {
    this.canvas = canvasEl;
    this.stage = stageEl;
    // Note: Do NOT pass desynchronized:true — on Safari/iPadOS WebKit it causes a solid black opaque canvas buffer over DOM content.
    this.ctx = canvasEl.getContext('2d', { alpha: true });
    this.callbacks = callbacks;

    this.mode = 'read'; // 'read' | 'draw'
    this.tool = 'pen'; // 'pen' | 'calligraphy' | 'highlighter' | 'eraser'
    this.color = '#154c42';
    this.size = 3.2;
    this.pencilOnly = false; // Palm rejection mode
    this.autoPencil = true;  // Auto-draw when Apple Pencil touches in Read mode
    this.visible = true;

    this.storageKey = '1:mushaf';
    this.strokes = [];
    this.redoStack = [];
    this.activeStroke = null;
    this.activePointerId = null;
    this.lastPointerType = null;
    this.isPinching = false;

    this.width = 1;
    this.height = 1;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2.5);

    this._bindEvents();
    this._observeResize();
  }

  _bindEvents() {
    // Capture pointer events on stage so Apple Pencil works even in Read or Pencil-Only mode
    this.stage.addEventListener('pointerdown', (e) => this._onPointerDown(e), { capture: true, passive: false });
    window.addEventListener('pointermove', (e) => this._onPointerMove(e), { passive: false });
    window.addEventListener('pointerup', (e) => this._onPointerUp(e));
    window.addEventListener('pointercancel', (e) => this._onPointerUp(e));

    // Prevent iOS Safari scrolling when Apple Pencil touches the stage (touchType === 'stylus')
    this.stage.addEventListener('touchstart', (e) => {
      if (this.mode === 'draw' && !this.pencilOnly) {
        if (e.touches.length === 1) e.preventDefault();
        return;
      }
      for (const t of e.touches) {
        if (t.touchType === 'stylus') {
          e.preventDefault();
          break;
        }
      }
    }, { passive: false });

    this.stage.addEventListener('touchmove', (e) => {
      if (this.activeStroke) {
        e.preventDefault();
      }
    }, { passive: false });
  }

  _observeResize() {
    if (typeof ResizeObserver !== 'undefined') {
      this.ro = new ResizeObserver(() => this.resize());
      this.ro.observe(this.stage);
    }
    window.addEventListener('resize', () => this.resize());
  }

  resize() {
    const w = Math.max(1, Math.round(this.stage.clientWidth || this.stage.offsetWidth || 1));
    const h = Math.max(1, Math.round(this.stage.clientHeight || this.stage.offsetHeight || 1));
    if (w === this.width && h === this.height && this.canvas.width === Math.round(w * this.dpr)) {
      return;
    }
    this.width = w;
    this.height = h;
    this.dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    this.canvas.width = Math.round(w * this.dpr);
    this.canvas.height = Math.round(h * this.dpr);
    this.canvas.style.width = `${w}px`;
    this.canvas.style.height = `${h}px`;
    this.render();
  }

  setMode(mode) {
    this.mode = mode;
    this._syncCanvasClasses();
  }

  setTool(tool) {
    this.tool = tool;
    this._syncCanvasClasses();
  }

  setColor(color) {
    this.color = color;
  }

  setSize(size) {
    this.size = Number(size) || 3;
  }

  setPencilOnly(enabled) {
    this.pencilOnly = Boolean(enabled);
    this._syncCanvasClasses();
  }

  setAutoPencil(enabled) {
    this.autoPencil = Boolean(enabled);
  }

  setVisible(visible) {
    this.visible = Boolean(visible);
    this.canvas.classList.toggle('hidden-strokes', !this.visible);
  }

  setPinching(pinching) {
    this.isPinching = Boolean(pinching);
    if (this.isPinching) this.cancelActiveStroke();
  }

  cancelActiveStroke() {
    if (!this.activeStroke) return;
    this.activeStroke = null;
    this.activePointerId = null;
    this.render();
    this.callbacks.onPointerActivity?.(this.lastPointerType || 'touch', false);
  }

  _syncCanvasClasses() {
    const isDrawing = this.mode === 'draw';
    this.canvas.classList.toggle('drawing-active', isDrawing && !this.pencilOnly);
    this.canvas.classList.toggle('pencil-only', isDrawing && this.pencilOnly);
  }

  loadPage(surahId, viewMode) {
    this.storageKey = `${surahId}:${viewMode}`;
    this.redoStack = [];
    this.activeStroke = null;
    try {
      const raw = localStorage.getItem(STORAGE_PREFIX + this.storageKey);
      this.strokes = raw ? JSON.parse(raw) : [];
    } catch {
      this.strokes = [];
    }
    requestAnimationFrame(() => {
      this.resize();
      this.render();
      this._notifyHistory();
    });
  }

  setStrokes(strokes, saveLocal = true) {
    if (!Array.isArray(strokes)) return;
    this.strokes = strokes;
    this.redoStack = [];
    this.activeStroke = null;
    if (saveLocal) this.save();
    this.render();
    this._notifyHistory();
  }

  save() {
    try {
      localStorage.setItem(STORAGE_PREFIX + this.storageKey, JSON.stringify(this.strokes));
    } catch {
      // Ignore quota errors gracefully
    }
  }

  _shouldAcceptPointer(e) {
    if (e.button !== 0 && e.pointerType === 'mouse') return false;
    if (!this.visible) return false;
    if (this.isPinching && e.pointerType === 'touch') return false;

    const isPen = e.pointerType === 'pen';
    const isTouch = e.pointerType === 'touch';

    if (this.mode === 'read') {
      // Allow Apple Pencil to draw automatically even while in Read mode
      return isPen && this.autoPencil;
    }

    // Draw mode
    if (this.pencilOnly) {
      // Reject finger/palm touch, accept Apple Pencil (and mouse for desktop testing)
      return !isTouch;
    }

    return true;
  }

  _getNormalizedPoint(e) {
    const rect = this.stage.getBoundingClientRect();
    const x = (e.clientX - rect.left) / Math.max(1, rect.width);
    const y = (e.clientY - rect.top) / Math.max(1, rect.height);
    let p = typeof e.pressure === 'number' && e.pressure > 0 ? e.pressure : 0.5;
    if (e.pointerType === 'mouse') p = 0.52;
    return {
      x: Math.max(0, Math.min(1, x)),
      y: Math.max(0, Math.min(1, y)),
      p: Math.max(0.1, Math.min(1, p))
    };
  }

  _onPointerDown(e) {
    if (!this._shouldAcceptPointer(e)) return;

    // Ignore clicks on interactive controls inside the stage if any
    if (e.target && e.target.closest && e.target.closest('button, input, select')) {
      return;
    }

    e.preventDefault();
    e.stopPropagation();

    this.activePointerId = e.pointerId;
    this.lastPointerType = e.pointerType;

    const pt = this._getNormalizedPoint(e);
    const strokeSize = this.tool === 'highlighter'
      ? Math.max(14, this.size * 4.2)
      : this.tool === 'eraser'
        ? Math.max(14, this.size * 4.5)
        : this.size;

    this.activeStroke = {
      tool: this.tool,
      color: this.color,
      size: strokeSize,
      pointerType: e.pointerType,
      points: [pt]
    };

    this.redoStack = [];
    this.render();
    this.callbacks.onPointerActivity?.(e.pointerType, true);
  }

  _onPointerMove(e) {
    if (!this.activeStroke || e.pointerId !== this.activePointerId) return;
    e.preventDefault();

    const events = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [e];
    const list = events && events.length ? events : [e];

    for (const ev of list) {
      const pt = this._getNormalizedPoint(ev);
      const prev = this.activeStroke.points[this.activeStroke.points.length - 1];
      const dx = (pt.x - prev.x) * this.width;
      const dy = (pt.y - prev.y) * this.height;
      if (dx * dx + dy * dy >= 1.8) {
        this.activeStroke.points.push(pt);
      }
    }
    this.render();
  }

  _onPointerUp(e) {
    if (!this.activeStroke || e.pointerId !== this.activePointerId) return;
    const finalPt = this._getNormalizedPoint(e);
    if (this.activeStroke.points.length === 1) {
      this.activeStroke.points.push({
        x: finalPt.x + 0.0005,
        y: finalPt.y + 0.0005,
        p: finalPt.p
      });
    }
    this.strokes.push(this.activeStroke);
    this.activeStroke = null;
    this.activePointerId = null;
    this.save();
    this.render();
    this._notifyHistory();
    this.callbacks.onPointerActivity?.(e.pointerType, false);
  }

  render() {
    const ctx = this.ctx;
    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, this.width, this.height);

    const isNight = document.documentElement.getAttribute('data-theme') === 'night';

    for (const s of this.strokes) {
      this._drawStroke(ctx, s, isNight);
    }
    if (this.activeStroke) {
      this._drawStroke(ctx, this.activeStroke, isNight);
    }
    ctx.restore();
  }

  _drawStroke(ctx, stroke, isNight) {
    const pts = stroke.points;
    if (!pts || pts.length === 0) return;

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    if (stroke.tool === 'eraser') {
      ctx.globalCompositeOperation = 'destination-out';
      ctx.strokeStyle = 'rgba(0,0,0,1)';
      ctx.lineWidth = stroke.size;
      this._traceSmoothPath(ctx, pts);
      ctx.stroke();
      ctx.restore();
      return;
    }

    if (stroke.tool === 'highlighter') {
      ctx.globalCompositeOperation = isNight ? 'screen' : 'multiply';
      ctx.globalAlpha = isNight ? 0.34 : 0.38;
      ctx.strokeStyle = stroke.color;
      ctx.lineWidth = stroke.size;
      this._traceSmoothPath(ctx, pts);
      ctx.stroke();
      ctx.restore();
      return;
    }

    // Pen & Pressure-sensitive Calligraphy
    ctx.globalCompositeOperation = 'source-over';
    ctx.strokeStyle = stroke.color;
    ctx.fillStyle = stroke.color;

    if (stroke.tool === 'calligraphy' || stroke.pointerType === 'pen') {
      // Variable pressure segments with smooth quadratic midpoints
      if (pts.length === 1) {
        const p0 = pts[0];
        ctx.beginPath();
        ctx.arc(p0.x * this.width, p0.y * this.height, Math.max(1, stroke.size * p0.p), 0, Math.PI * 2);
        ctx.fill();
        ctx.restore();
        return;
      }

      for (let i = 1; i < pts.length; i++) {
        const prev = pts[i - 1];
        const curr = pts[i];
        const prevX = prev.x * this.width;
        const prevY = prev.y * this.height;
        const currX = curr.x * this.width;
        const currY = curr.y * this.height;

        const avgP = (prev.p + curr.p) * 0.5;
        const mult = stroke.tool === 'calligraphy'
          ? 0.35 + avgP * 1.45
          : 0.72 + avgP * 0.6;
        ctx.lineWidth = Math.max(1, stroke.size * mult);
        ctx.beginPath();
        ctx.moveTo(prevX, prevY);
        ctx.lineTo(currX, currY);
        ctx.stroke();
      }
    } else {
      ctx.lineWidth = stroke.size;
      this._traceSmoothPath(ctx, pts);
      ctx.stroke();
    }

    ctx.restore();
  }

  _traceSmoothPath(ctx, pts) {
    ctx.beginPath();
    const x0 = pts[0].x * this.width;
    const y0 = pts[0].y * this.height;
    ctx.moveTo(x0, y0);

    if (pts.length === 2) {
      ctx.lineTo(pts[1].x * this.width, pts[1].y * this.height);
      return;
    }

    for (let i = 1; i < pts.length - 1; i++) {
      const xc = (pts[i].x + pts[i + 1].x) * 0.5 * this.width;
      const yc = (pts[i].y + pts[i + 1].y) * 0.5 * this.height;
      ctx.quadraticCurveTo(pts[i].x * this.width, pts[i].y * this.height, xc, yc);
    }
    const last = pts[pts.length - 1];
    ctx.lineTo(last.x * this.width, last.y * this.height);
  }

  undo() {
    if (this.strokes.length === 0) return false;
    this.redoStack.push(this.strokes.pop());
    this.save();
    this.render();
    this._notifyHistory();
    return true;
  }

  redo() {
    if (this.redoStack.length === 0) return false;
    this.strokes.push(this.redoStack.pop());
    this.save();
    this.render();
    this._notifyHistory();
    return true;
  }

  clear() {
    if (this.strokes.length === 0) return;
    this.redoStack = [...this.strokes].reverse();
    this.strokes = [];
    this.save();
    this.render();
    this._notifyHistory();
  }

  exportAnnotationsPNG(surahName) {
    const link = document.createElement('a');
    link.download = `coretan-mushaf-${surahName.toLowerCase().replace(/\s+/g, '-')}.png`;
    link.href = this.canvas.toDataURL('image/png');
    link.click();
  }

  _notifyHistory() {
    this.callbacks.onHistoryChange?.({
      canUndo: this.strokes.length > 0,
      canRedo: this.redoStack.length > 0,
      strokeCount: this.strokes.length
    });
  }
}
