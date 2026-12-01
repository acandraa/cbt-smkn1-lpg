# ExamBrowser Android - CBT SMK Negeri 1 Lempuing

Aplikasi ExamBrowser Android (Kotlin + WebView) yang dikhususkan untuk mengakses portal CBT:
- URL Target: `https://acandraa.github.io/cbt-smkn1-lpg/index.html`

## Fitur Keamanan yang Diterapkan

1. **Blokir Screenshot & Screen Recording**: Mengaktifkan `WindowManager.LayoutParams.FLAG_SECURE`.
2. **Deteksi & Blokir Floating App / Overlay**:
   - Mengaktifkan `window.setHideOverlayWindows(true)` pada Android 12+.
   - Memfilter dan memblokir sentuhan saat layar tertutup overlay (`FLAG_WINDOW_IS_OBSCURED` / `FLAG_WINDOW_IS_PARTIALLY_OBSCURED`).
   - Memantau kehilangan fokus layar (`onWindowFocusChanged`).
3. **Anti Split-Screen & Perpindahan Aplikasi**:
   - `android:resizeableActivity="false"` + pemeriksaan `isInMultiWindowMode` / `isInPictureInPictureMode`.
   - `onUserLeaveHint()` dan watchdog mencatat pelanggaran dan menutup tampilan soal saat siswa berpindah aplikasi.
   - Mendukung **Kunci Layar (`startLockTask`)** dan membutuhkan **PIN Pengawas** untuk keluar saat ujian sedang aktif.
4. **Deteksi Accessibility Service**:
   - Memeriksa `AccessibilityManager.getEnabledAccessibilityServiceList(...)` dan menahan akses ujian jika ada layanan Aksesibilitas aktif, lengkap dengan tombol pintasan ke Pengaturan Aksesibilitas.
5. **Whitelist Domain**:
   - Navigasi utama hanya diizinkan pada `https://acandraa.github.io/cbt-smkn1-lpg/*` (sumber daya API Supabase/CDN tetap berjalan di latar belakang).

## Konfigurasi Sebelum Rilis

Edit file `app/src/main/java/sch/id/smkn1lempuing/exambrowser/ExamConfig.kt`:
- `START_URL`: URL awal portal CBT.
- `PROCTOR_EXIT_PIN`: PIN Pengawas untuk keluar saat ujian berlangsung (default: `123456` — **wajib diganti** sebelum dibagikan ke siswa).

## Cara Build Menjadi File APK

### Cara 1: Otomatis via GitHub Actions (Tanpa Install Android Studio)
1. Push folder ini ke GitHub (bisa menggunakan `upload-ke-github.bat`).
2. Buka repositori GitHub Anda -> tab **Actions**.
3. Pilih workflow **Build ExamBrowser Android APK** (atau klik **Run workflow**).
4. Setelah selesai, unduh file `.apk` di bagian **Artifacts** (`ExamBrowser-SMKN1-Lempuing-APK`).

### Cara 2: Lokal Menggunakan Android Studio
1. Buka folder `exambrowser-android` di Android Studio.
2. Tunggu Gradle sync selesai (membutuhkan JDK 17 & Android SDK 34).
3. Pilih menu **Build > Build Bundle(s) / APK(s) > Build APK(s)**.
