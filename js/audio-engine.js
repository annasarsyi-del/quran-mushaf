/**
 * Mushaf Al-Qalam — Audio Murottal & Word Pronunciation Engine
 * Supports authentic MP3 recitation per ayah, word-by-word audio,
 * Qari selection, playback speed, and Tahfidz repeat modes (1x, 3x, loop, surah).
 */

export const QARI_LIST = [
  { id: 'ar.alafasy', name: 'Syaikh Mishary Alafasy' },
  { id: 'ar.husary', name: 'Syaikh Al-Husary (Tajwid)' },
  { id: 'ar.mahermuaiqly', name: 'Syaikh Maher Al-Muaiqly' },
  { id: 'ar.minshawi', name: 'Syaikh Al-Minshawi' }
];

export class QuranAudioEngine {
  constructor(callbacks = {}) {
    this.callbacks = callbacks;
    this.audio = new Audio();
    this.audio.preload = 'auto';
    this.wordAudio = new Audio();
    this.wordAudio.preload = 'none';

    this.qari = 'ar.alafasy';
    this.rate = 1.0;
    this.repeatMode = 'surah'; // 'surah' | 'once' | 'repeat3' | 'loop'
    this.repeatCounter = 0;

    this.verses = [];
    this.currentIndex = 0;
    this.isPlaying = false;
    this.fallbackTimer = null;

    this._bindAudioEvents();
  }

  _bindAudioEvents() {
    this.audio.addEventListener('timeupdate', () => {
      const dur = this.audio.duration || 0;
      const cur = this.audio.currentTime || 0;
      this.callbacks.onProgress?.(cur, dur);
    });

    this.audio.addEventListener('ended', () => {
      this._handleAyahEnded();
    });

    this.audio.addEventListener('error', () => {
      // Fallback to Web Speech API if offline / audio stream unreachable
      if (this.isPlaying) {
        this._speakFallback(this.verses[this.currentIndex]);
      }
    });
  }

  setVerses(verses) {
    this.stop();
    this.verses = verses || [];
    this.currentIndex = 0;
    this.repeatCounter = 0;
    this.callbacks.onStateChange?.(this.getState());
  }

  setQari(qariId) {
    this.qari = qariId;
    if (this.isPlaying && this.verses[this.currentIndex]) {
      this.playIndex(this.currentIndex);
    }
  }

  setRate(rate) {
    this.rate = Number(rate) || 1.0;
    this.audio.playbackRate = this.rate;
  }

  setRepeatMode(mode) {
    this.repeatMode = mode;
    this.repeatCounter = 0;
    this.callbacks.onStateChange?.(this.getState());
  }

  playIndex(index) {
    if (!this.verses.length) return;
    const clamped = Math.max(0, Math.min(this.verses.length - 1, index));
    this.currentIndex = clamped;
    this.repeatCounter = 0;
    this._clearFallback();

    const verse = this.verses[this.currentIndex];
    const url = `https://cdn.islamic.network/quran/audio/128/${this.qari}/${verse.g}.mp3`;

    this.isPlaying = true;
    this.audio.src = url;
    this.audio.playbackRate = this.rate;
    this.callbacks.onAyahChange?.(verse, this.currentIndex);
    this.callbacks.onStateChange?.(this.getState());

    const playPromise = this.audio.play();
    if (playPromise && typeof playPromise.catch === 'function') {
      playPromise.catch(() => {
        if (this.isPlaying) {
          this._speakFallback(verse);
        }
      });
    }
  }

  togglePlay() {
    if (!this.verses.length) return;
    if (this.isPlaying) {
      this.pause();
    } else if (this.audio.src && this.audio.currentTime > 0 && !this.audio.ended) {
      this.isPlaying = true;
      this.audio.playbackRate = this.rate;
      this.audio.play().catch(() => this.playIndex(this.currentIndex));
      this.callbacks.onStateChange?.(this.getState());
    } else {
      this.playIndex(this.currentIndex);
    }
  }

  pause() {
    this.isPlaying = false;
    this.audio.pause();
    this._clearFallback();
    this.callbacks.onStateChange?.(this.getState());
  }

  stop() {
    this.isPlaying = false;
    this.audio.pause();
    this.audio.currentTime = 0;
    this._clearFallback();
    this.callbacks.onProgress?.(0, 0);
    this.callbacks.onStateChange?.(this.getState());
  }

  prev() {
    if (!this.verses.length) return;
    const nextIdx = Math.max(0, this.currentIndex - 1);
    this.playIndex(nextIdx);
  }

  next() {
    if (!this.verses.length) return;
    const nextIdx = Math.min(this.verses.length - 1, this.currentIndex + 1);
    this.playIndex(nextIdx);
  }

  seekRatio(ratio) {
    if (this.audio.duration && Number.isFinite(this.audio.duration)) {
      this.audio.currentTime = Math.max(0, Math.min(1, ratio)) * this.audio.duration;
    }
  }

  playWord(wordObj) {
    if (!wordObj) return;
    this.wordAudio.pause();
    if (wordObj.au) {
      this.wordAudio.src = `https://audio.qurancdn.com/${wordObj.au}`;
      this.wordAudio.playbackRate = Math.min(1.15, Math.max(0.8, this.rate));
      this.wordAudio.play().catch(() => this._speakWordFallback(wordObj.ar));
    } else {
      this._speakWordFallback(wordObj.ar);
    }
  }

  _speakWordFallback(arabicText) {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window && arabicText) {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(arabicText);
      u.lang = 'ar-SA';
      u.rate = 0.85;
      window.speechSynthesis.speak(u);
    }
  }

  _speakFallback(verse) {
    this._clearFallback();
    if (!verse) return;
    this.callbacks.onNotice?.('Menggunakan audio offline (Speech/Simulasi)');
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try {
        window.speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(verse.ar);
        u.lang = 'ar-SA';
        u.rate = 0.85 * this.rate;
        u.onend = () => {
          if (this.isPlaying) this._handleAyahEnded();
        };
        window.speechSynthesis.speak(u);
        return;
      } catch {
        // fall through to timer
      }
    }
    const ms = Math.max(2500, (verse.w?.length || 5) * 650 / this.rate);
    const start = Date.now();
    this.fallbackTimer = setInterval(() => {
      const elapsed = Date.now() - start;
      this.callbacks.onProgress?.(elapsed / 1000, ms / 1000);
      if (elapsed >= ms) {
        this._clearFallback();
        if (this.isPlaying) this._handleAyahEnded();
      }
    }, 100);
  }

  _clearFallback() {
    if (this.fallbackTimer) {
      clearInterval(this.fallbackTimer);
      this.fallbackTimer = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      try { window.speechSynthesis.cancel(); } catch {}
    }
  }

  _handleAyahEnded() {
    if (!this.isPlaying) return;

    if (this.repeatMode === 'loop') {
      this.audio.currentTime = 0;
      this.audio.play().catch(() => this._speakFallback(this.verses[this.currentIndex]));
      return;
    }

    if (this.repeatMode === 'repeat3') {
      this.repeatCounter += 1;
      if (this.repeatCounter < 3) {
        this.audio.currentTime = 0;
        this.audio.play().catch(() => this._speakFallback(this.verses[this.currentIndex]));
        return;
      }
      this.repeatCounter = 0;
    }

    if (this.repeatMode === 'once') {
      this.isPlaying = false;
      this.callbacks.onStateChange?.(this.getState());
      return;
    }

    // Continuous mode (or finished 3x repeat)
    if (this.currentIndex < this.verses.length - 1) {
      this.playIndex(this.currentIndex + 1);
    } else if (this.callbacks.onPageFinished) {
      this.isPlaying = false;
      this.callbacks.onPageFinished();
    } else {
      this.isPlaying = false;
      this.callbacks.onStateChange?.(this.getState());
    }
  }

  getState() {
    return {
      isPlaying: this.isPlaying,
      currentIndex: this.currentIndex,
      currentVerse: this.verses[this.currentIndex] || null,
      totalVerses: this.verses.length,
      qari: this.qari,
      rate: this.rate,
      repeatMode: this.repeatMode
    };
  }
}
