# Mushaf Al-Qalam — Al-Qur'an Digital Interaktif

Aplikasi web (PWA) Mushaf Al-Qur'an yang mendukung:

- **Tulis langsung di atas Mushaf** menggunakan jari, **Apple Pencil**, stylus, atau mouse (dilengkapi tekanan *pressure sensitivity* kaligrafi, stabilo tajwid tembus pandang, *Palm Rejection / Khusus Apple Pencil*, *Auto-Tulis Apple Pencil* di mode baca, Undo/Redo, simpan otomatis ke `localStorage`, dan ekspor PNG).
- **Audio Murottal & Pengucapan Kata** (4 pilihan Qari: Syaikh Mishary Alafasy, Al-Husary, Maher Al-Muaiqly, Al-Minshawi; kontrol kecepatan `0.75x`/`1x`/`1.25x`; mode pengulangan Tahfidz `Lanjut`, `Ulang 3x`, `Loop Ayat`, `1 Ayat`).
- **Makna Kalimat & Bedah Per-Kata** (3 mode tampilan: Mushaf Klasik, Per-Kata Interlinear, Ayat & Makna; terjemahan Kemenag RI; transliterasi; catatan tadabbur per ayat; 114 Surah lengkap dengan 12 Surah siap offline).

## Deploy ke Cloudflare Pages

Aplikasi ini 100% statis (tanpa tahap build wajib), sehingga bisa langsung di-deploy ke **Cloudflare Pages**:
- **Build command**: *(kosongkan)*
- **Build output directory**: `/` (root)
