// Ujian (Student Exam Portal) Controller

let studentProfile = null;
let currentIndex = 0;
let totalSoalCount = 0;

let allQuestions = [];
let savedAnswers = {}; // { soalId: { jawaban: 'A', ragu_ragu: false } }
let hasPendingSync = false;
let isSyncingInProgress = false;
let batchSyncInterval = null;
let debouncedSyncTimer = null;
let sessionWatchdogInterval = null;
let sessionKickedOut = false;

let timerInterval = null;
let examTimerEndTimestamp = null;
let submitUnlockTimestamp = null;
let submitUnlockTimeLabel = '';
let passingGradeVal = 60.00;
let tampilkanNilaiVal = true;
let isAcakSoalEnabled = false;
let currentActivePaket = null;

function getLocalAnswerStorageKey() {
  if (!studentProfile || !currentActivePaket) return null;
  return `CBT_LOCAL_ANS_${studentProfile.id}_${currentActivePaket.id}`;
}

function saveAnswersToLocalStorage() {
  const key = getLocalAnswerStorageKey();
  if (!key) return;
  try {
    localStorage.setItem(key, JSON.stringify(savedAnswers));
  } catch (err) {
    console.warn("Gagal menyimpan ke localStorage:", err);
  }
}

// Bersihkan seluruh cache lokal ujian (jawaban lama, timer lama, & pilihan mapel/agama lama) milik siswa ini
function clearStudentExamLocalCache(pesertaId) {
  const pid = pesertaId || (studentProfile && studentProfile.id);
  if (!pid) return;
  try {
    localStorage.removeItem(`CBT_TIMER_END_${pid}`);
    localStorage.removeItem(`CBT_IN_PROGRESS_PAKET_${pid}`);
    localStorage.removeItem(`CBT_SELECTED_PAKET_${pid}`);
    localStorage.removeItem(`CBT_STUDENT_AGAMA_${pid}`);
    localStorage.removeItem(`CBT_PENDING_HASIL_${pid}`);
    const ansPrefix = `CBT_LOCAL_ANS_${pid}_`;
    const keysToRemove = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(ansPrefix)) {
        keysToRemove.push(k);
      }
    }
    keysToRemove.forEach(k => localStorage.removeItem(k));
  } catch (e) {}

  try {
    sessionStorage.removeItem('CBT_PESERTA_PROFILE_CACHE');
    const fbRaw = sessionStorage.getItem('CBT_PESERTA_FALLBACK_SESSION');
    if (fbRaw) {
      const fb = JSON.parse(fbRaw);
      if (fb && fb.profile && String(fb.profile.id) === String(pid)) {
        fb.profile.status_ujian = 'Belum Ujian';
        fb.profile.pelanggaran = 0;
        fb.profile.is_locked = false;
        sessionStorage.setItem('CBT_PESERTA_FALLBACK_SESSION', JSON.stringify(fb));
      }
    }
  } catch (e) {}

  chosenAgamaKey = null;
  savedAnswers = {};
  if (typeof DB !== 'undefined' && typeof DB.clearSoalCache === 'function') {
    DB.clearSoalCache();
  }
  hasPendingSync = false;
  examTimerEndTimestamp = null;
  submitUnlockTimestamp = null;
  submitUnlockTimeLabel = '';
}

// Hentikan paksa tampilan soal & kembalikan ke halaman awal ketika sesi di-reset oleh Admin/Pengawas
async function handleRemoteExamResetByAdmin() {
  if (sessionKickedOut) return;
  sessionKickedOut = true;
  isExamActive = false;
  if (typeof syncNativeExamBrowserState === 'function') syncNativeExamBrowserState(false);
  hasPendingSync = false;

  if (timerInterval) clearInterval(timerInterval);
  if (batchSyncInterval) clearInterval(batchSyncInterval);
  if (debouncedSyncTimer) clearTimeout(debouncedSyncTimer);
  if (typeof fullscreenWarningInterval !== 'undefined' && fullscreenWarningInterval) {
    clearInterval(fullscreenWarningInterval);
    fullscreenWarningInterval = null;
  }
  if (typeof clearBlurGraceTimer === 'function') clearBlurGraceTimer();
  isViolationModalOpen = false;
  isTokenPembebasModalOpen = false;
  if (typeof securityWatchdogInterval !== 'undefined' && securityWatchdogInterval) {
    clearInterval(securityWatchdogInterval);
  }
  if (sessionWatchdogInterval) clearInterval(sessionWatchdogInterval);

  if (studentProfile && studentProfile.id) {
    clearStudentExamLocalCache(studentProfile.id);
  }

  // Langsung sembunyikan tampilan soal lama agar tidak lagi terlihat di layar siswa
  try {
    const viewExam = document.getElementById('view-exam');
    if (viewExam) viewExam.classList.add('d-none');
    document.body.classList.remove('exam-active');
    if (typeof hideSecurityBlackout === 'function') hideSecurityBlackout();
    if (typeof exitFullscreen === 'function') exitFullscreen();
    if (typeof Swal !== 'undefined' && Swal.isVisible()) {
      Swal.close();
    }
  } catch (e) {}

  try {
    await Swal.fire({
      icon: 'info',
      title: 'Sesi Ujian Telah Direset',
      html: 'Pengawas telah mereset sesi ujian Anda.<br><small class="text-muted">Mengembalikan ke halaman login awal...</small>',
      timer: 1800,
      timerProgressBar: true,
      allowOutsideClick: false,
      showConfirmButton: true,
      confirmButtonText: 'OK',
      confirmButtonColor: '#0d6efd'
    });
  } catch (e) {}

  if (typeof Auth !== 'undefined' && typeof Auth.logout === 'function') {
    await Auth.logout({ skipClearRemoteToken: true });
  } else {
    window.location.href = 'index.html';
  }
}

document.addEventListener("DOMContentLoaded", async () => {
  // Periksa status Buka/Tutup Link & Wajib ExamBrowser dari pengaturan Admin
  if (typeof Auth !== 'undefined' && typeof Auth.enforceExamBrowserForStudentPage === 'function') {
    const allowed = await Auth.enforceExamBrowserForStudentPage();
    if (!allowed) {
      const ov = document.getElementById('loading-overlay');
      if (ov) ov.classList.add('d-none');
      return;
    }
  }

  // Validate student session via DB adapter (supports local mock & cloud)
  const authSession = await DB.checkSession('peserta');
  if (!authSession) return;

  studentProfile = authSession.profile;
  violationCount = parseInt(studentProfile.pelanggaran || 0);

  // Initialize Participant Dashboard fields
  document.getElementById('dash-avatar').innerText = studentProfile.nama_lengkap.charAt(0).toUpperCase();
  document.getElementById('dash-nama').innerText = studentProfile.nama_lengkap;
  document.getElementById('dash-username').innerText = studentProfile.username;
  document.getElementById('dash-jurusan').innerText = studentProfile.jurusan || '-';
  document.getElementById('dash-kelas').innerText = studentProfile.kelas || '-';
  document.getElementById('dash-ruang').innerText = studentProfile.ruang || '-';
  document.getElementById('dash-sesi').innerText = studentProfile.sesi || '-';
  document.getElementById('dash-status').innerText = studentProfile.status_ujian;

  // Sync statuses style
  let statusBadge = document.getElementById('dash-status');
  statusBadge.className = "badge";
  if (studentProfile.status_ujian === 'Belum Ujian') statusBadge.classList.add('bg-secondary');
  if (studentProfile.status_ujian === 'Sedang Ujian') statusBadge.classList.add('bg-warning', 'text-dark');
  if (studentProfile.status_ujian === 'Sudah Ujian') statusBadge.classList.add('bg-success');

  // Pulihkan & kirim otomatis hasil ujian yang tertunda (misal sempat putus koneksi saat submit sebelumnya)
  await flushPendingHasilIfAny();

  // Load Exam stats and existing results
  await loadExamSetupAndVerify();

  // Sinkronkan token sesi lokal jika halaman direfresh pada perangkat yang sama, lalu aktifkan pengawas sesi tunggal ringan
  initSingleDeviceSessionGuard();

  // Hide loading spinner
  document.getElementById('loading-overlay').classList.add('d-none');
});

// Pengawas Sesi Live & Deteksi Reset Pengawas (~1 SELECT <120 byte tiap 25-35 detik acak, anti-tumpuk)
let lastLiveStateCheckMs = 0;
let isCheckingLiveSession = false;

function initSingleDeviceSessionGuard() {
  if (!studentProfile || !studentProfile.id) return;

  // Jika halaman direfresh di perangkat yang sama & siswa memang sedang ujian, pulihkan token sesi lokal
  let localToken = sessionStorage.getItem('CBT_ACTIVE_SESSION_TOKEN') || '';
  if (!localToken && studentProfile.status_ujian !== 'Belum Ujian' && studentProfile.active_session_token && typeof Auth !== 'undefined' && Auth.getOrCreateDeviceId) {
    const myDevId = Auth.getOrCreateDeviceId();
    const remoteDevId = String(studentProfile.active_session_token).split('|')[0];
    if (remoteDevId && remoteDevId === myDevId) {
      localToken = String(studentProfile.active_session_token);
      sessionStorage.setItem('CBT_ACTIVE_SESSION_TOKEN', localToken);
    }
  }

  if (sessionWatchdogInterval) clearInterval(sessionWatchdogInterval);

  // Jeda acak 45–60 detik agar beban request & Log Ingestion per server tetap ringan
  const intervalMs = 45000 + Math.floor(Math.random() * 15000);
  sessionWatchdogInterval = setInterval(() => {
    // Hemat kuota & baterai jika tab sedang diminimize (kecuali siswa sedang terkunci menunggu unlock pengawas)
    if (document.visibilityState === 'hidden' && !isTokenPembebasModalOpen) return;
    checkSingleDeviceSession();
  }, intervalMs);

  // Cek seketika saat tab/jendela kembali terlihat (dibatasi minimal jeda 10 detik)
  const onQuickCheck = () => {
    if (document.visibilityState === 'visible' && Date.now() - lastLiveStateCheckMs > 10000) {
      checkSingleDeviceSession();
    }
  };
  window.addEventListener('focus', onQuickCheck);
  document.addEventListener('visibilitychange', onQuickCheck);
}

async function checkSingleDeviceSession() {
  if (!studentProfile || !studentProfile.id || sessionKickedOut || isCheckingLiveSession) return;
  if (!navigator.onLine) return; // Fail-open saat sinyal lemah/putus agar tidak salah tendang
  if (typeof DB === 'undefined') return;

  isCheckingLiveSession = true;
  lastLiveStateCheckMs = Date.now();

  try {
    let live = null;
    if (typeof DB.getPesertaLiveState === 'function') {
      live = await DB.getPesertaLiveState(studentProfile.id);
    } else if (typeof DB.getPesertaSessionToken === 'function') {
      const tokRes = await DB.getPesertaSessionToken(studentProfile.id);
      if (tokRes && tokRes.supported) {
        live = {
          status_ujian: studentProfile.status_ujian,
          is_locked: Boolean(studentProfile.is_locked),
          pelanggaran: parseInt(studentProfile.pelanggaran || 0),
          active_session_token: tokRes.token,
          tokenSupported: true
        };
      }
    }

    if (!live) return;

    // 1. DETEKSI INSTAN RESET OLEH ADMIN / PENGAWAS:
    // Jika siswa sedang di layar soal (isExamActive) atau sebelumnya berstatus Sedang/Sudah Ujian,
    // namun di database server statusnya telah dikembalikan ke 'Belum Ujian', segera tutup soal & bersihkan cache!
    if ((isExamActive || studentProfile.status_ujian !== 'Belum Ujian') && live.status_ujian === 'Belum Ujian') {
      await handleRemoteExamResetByAdmin();
      return;
    }

    // 2. DETEKSI BUKA BLOKIR / UNLOCK DARI ADMIN:
    // Jika sebelumnya siswa terkunci di modal Token Pembebas lalu Admin membuka blokir dari Dashboard
    if ((studentProfile.is_locked || isTokenPembebasModalOpen) && live.is_locked === false && live.status_ujian !== 'Belum Ujian') {
      studentProfile.is_locked = false;
      violationCount = parseInt(live.pelanggaran || 0);
      if (isTokenPembebasModalOpen) {
        isTokenPembebasModalOpen = false;
        isViolationModalOpen = false;
        if (typeof clearBlurGraceTimer === 'function') clearBlurGraceTimer();
        if (typeof Swal !== 'undefined' && Swal.isVisible()) Swal.close();
        if (typeof hideSecurityBlackout === 'function') hideSecurityBlackout();
        if (isExamActive && typeof requestFullscreen === 'function') requestFullscreen();
      }
    }

    // 3. DETEKSI PINDAH PERANGKAT (SINGLE-DEVICE SESSION):
    const localToken = sessionStorage.getItem('CBT_ACTIVE_SESSION_TOKEN') || '';
    if (localToken && live.tokenSupported && live.active_session_token !== localToken) {
      sessionKickedOut = true;
      isExamActive = false;
      if (typeof syncNativeExamBrowserState === 'function') syncNativeExamBrowserState(false);

      if (timerInterval) clearInterval(timerInterval);
      if (batchSyncInterval) clearInterval(batchSyncInterval);
      if (debouncedSyncTimer) clearTimeout(debouncedSyncTimer);
      if (typeof securityWatchdogInterval !== 'undefined' && securityWatchdogInterval) {
        clearInterval(securityWatchdogInterval);
      }
      if (sessionWatchdogInterval) clearInterval(sessionWatchdogInterval);

      // PENTING: Hanya simpan jawaban lokal jika status di server masih 'Sedang Ujian' (pindah HP).
      // Jika status sudah 'Belum Ujian' (direset), bersihkan cache lokal!
      if (live.status_ujian === 'Sedang Ujian') {
        saveAnswersToLocalStorage();
      } else {
        clearStudentExamLocalCache(studentProfile.id);
      }

      const viewExam = document.getElementById('view-exam');
      if (viewExam) viewExam.classList.add('d-none');

      await Swal.fire({
        icon: 'warning',
        title: 'Sesi Perangkat Dihentikan',
        html: `Akun Anda telah <strong>dibuka di perangkat lain</strong> atau <strong>di-reset oleh Pengawas</strong>.`,
        timer: 2200,
        timerProgressBar: true,
        allowOutsideClick: false,
        confirmButtonText: 'Kembali ke Halaman Login',
        confirmButtonColor: '#0d6efd'
      });

      // PENTING: skipClearRemoteToken = true agar tidak menghapus token milik HP baru!
      await Auth.logout({ skipClearRemoteToken: true });
    }
  } catch (e) {
    // Abaikan error jaringan sesaat agar kelancaran ujian tidak terganggu
  } finally {
    isCheckingLiveSession = false;
  }
}

// Helper: Normalisasi alias jurusan (misal AKUNTANSI <-> AKL, TJKT <-> TKJ) agar siswa & paket selalu cocok
function normalizeJurusanAlias(raw) {
  const s = String(raw || '').toLowerCase().trim();
  if (!s || s === 'semua' || s === 'semua jurusan') return 'semua';
  if (s === 'akl' || s === 'akuntansi' || s.startsWith('akuntansi ')) return 'akl';
  if (s === 'tkj' || s === 'tjkt') return 'tkj';
  if (s === 'tkro' || s === 'tkr') return 'tkro';
  if (s === 'tbsm' || s === 'tsm') return 'tbsm';
  return s;
}

// Helper: Mengecek apakah paket kelas cocok dengan kelas siswa (mendukung Tingkat X, XI, XII, daftar kelas, atau rombel spesifik)
function checkKelasMatch(pKelas, studentKelas) {
  if (!pKelas || pKelas === "" || pKelas.toLowerCase() === "semua") {
    return { match: true, specificity: 0 };
  }
  if (!studentKelas) return { match: false, specificity: 0 };

  const s = studentKelas.toLowerCase().trim();
  const parts = pKelas.toLowerCase().split(',').map(x => x.trim()).filter(Boolean);

  // 1. Cocok persis (cth: "x tkj 1" === "x tkj 1" atau ada dalam daftar rombel)
  if (parts.includes(s)) {
    return { match: true, specificity: 3 };
  }

  // Pengaman Anti-Bocor: Jika suatu tingkat (misal X) sudah memiliki rombel spesifik di daftar `parts`
  // (cth: "TINGKAT:X, X AKL 1, X AKL 2"), maka token "TINGKAT:X" diabaikan agar tidak bocor ke rombel X guru lain!
  const specificGrades = new Set();
  for (const part of parts) {
    if (part.startsWith("tingkat:") || part.startsWith("tingkat ")) continue;
    if (['x', 'xi', 'xii', '10', '11', '12'].includes(part)) continue;
    const pTokens = part.split(/[\s\-_]+/);
    let g = pTokens[0] || "";
    if (g === "kelas" && pTokens.length > 1) g = pTokens[1];
    if (['x', 'xi', 'xii', '10', '11', '12'].includes(g)) {
      specificGrades.add(g);
    }
  }

  // 2. Cocok per Tingkat / Jenjang Angkatan (cth: "tingkat:x", "tingkat:xi", "tingkat:xii", atau "x", "xi", "xii")
  const sTokens = s.split(/[\s\-_]+/);
  let sTingkat = sTokens[0] || "";
  if (sTingkat === "kelas" && sTokens.length > 1) sTingkat = sTokens[1];

  for (const part of parts) {
    let targetTingkat = "";
    if (part.startsWith("tingkat:")) {
      targetTingkat = part.replace("tingkat:", "").trim();
    } else if (part.startsWith("tingkat ")) {
      targetTingkat = part.replace("tingkat ", "").trim();
    } else if (['x', 'xi', 'xii', '10', '11', '12'].includes(part)) {
      targetTingkat = part;
    }

    if (targetTingkat && specificGrades.has(targetTingkat)) {
      continue;
    }

    if (targetTingkat && sTingkat === targetTingkat) {
      return { match: true, specificity: 2 };
    }
  }

  return { match: false, specificity: 0 };
}

// -------------------------------------------------------------
// MODUL UJIAN AGAMA & MULTI-PAKET AKTIF
// -------------------------------------------------------------

let candidateActivePakets = []; // Seluruh paket yang aktif saat ini untuk rombel siswa
let candidateAgamaPakets = [];   // Khusus paket ujian agama aktif
let finishedActivePaketIds = new Set(); // Paket aktif yang sudah selesai dikerjakan siswa
let chosenAgamaKey = null;       // Pilihan agama siswa (misal: 'islam', 'kristen')

// Daftar 6 agama resmi di Indonesia (mendukung mapel PAI maupun varian mapel lain per agama seperti Kepramukaan Islam/Katolik/Protestan/Hindu + toleransi typo pengetikan guru)
const AGAMA_DEFINITIONS = [
  { key: 'islam', name: 'Agama Islam', icon: 'bi-moon-stars-fill', iconText: '🕌', color: 'success', regex: /\b(islam|pai|paibp|muslim)\b/i },
  { key: 'kristen', name: 'Agama Kristen / Protestan', icon: 'bi-cross', iconText: '✝️', color: 'primary', regex: /\b(kristen|protestan|potestan|pakp|pak)\b/i },
  { key: 'katolik', name: 'Agama Katolik', icon: 'bi-hospital', iconText: '⛪', color: 'danger', regex: /\b(katolik|katholik|katoiik|kathoiik)\b/i },
  { key: 'hindu', name: 'Agama Hindu', iconText: '🕉️', color: 'warning', regex: /\b(hindu|hlndu|pah)\b/i },
  { key: 'buddha', name: 'Agama Buddha', iconText: '☸️', color: 'info', regex: /\b(buddha|budha|pab)\b/i },
  { key: 'konghucu', name: 'Agama Konghucu', iconText: '☯️', color: 'secondary', regex: /\b(konghucu|khonghucu)\b/i }
];

// Deteksi kategori agama dari nama paket (aman dari false-positive kata 'paket' vs 'pak')
function detectAgamaCategory(namaPaket) {
  if (!namaPaket) return null;
  const s = String(namaPaket);
  for (const a of AGAMA_DEFINITIONS) {
    if (a.regex.test(s)) {
      return a;
    }
  }
  return null;
}

// Deteksi apakah nama paket merupakan paket varian berdasarkan Agama (PAI maupun mapel berbasis agama seperti Kepramukaan Islam/Katolik/dll)
function isAgamaPaket(namaPaket) {
  if (!namaPaket) return false;
  return /\bagama\b/i.test(String(namaPaket)) || Boolean(detectAgamaCategory(namaPaket));
}

// Helper: Mencocokkan seluruh paket soal aktif untuk siswa berdasarkan jadwal, jurusan, dan kelas
function findAllActivePaketsForStudent(allPaket, profile) {
  if (!allPaket || allPaket.length === 0 || !profile) return [];
  const now = new Date();
  const studentJurusan = normalizeJurusanAlias(profile.jurusan);
  const studentKelas = (profile.kelas || "").toLowerCase().trim();

  const matching = [];

  for (const p of allPaket) {
    if (!p.jadwal_mulai) continue;
    const start = new Date(p.jadwal_mulai);
    const end = p.jadwal_selesai ? new Date(p.jadwal_selesai) : new Date('2099-12-31');

    if (now >= start && now <= end) {
      const pJurusan = (p.jurusan || "").toLowerCase().trim();
      const jurParts = pJurusan.split(',').map(x => normalizeJurusanAlias(x)).filter(Boolean);
      const jurusanMatch = (pJurusan === "" || pJurusan === "semua" || jurParts.includes('semua') || jurParts.includes(studentJurusan));
      const kelasResult = checkKelasMatch(p.kelas, studentKelas);

      // Pengaman Distribusi: Jika rombel siswa cocok persis (specificity === 3, misal "X TKJ 1"),
      // tetap nyatakan cocok meskipun guru lupa mencentang jurusan "TKJ" pada paket soal tersebut!
      if ((jurusanMatch || kelasResult.specificity === 3) && kelasResult.match) {
        let score = 0;
        if ((pJurusan && pJurusan !== "semua" && !jurParts.includes('semua') && jurParts.includes(studentJurusan)) || kelasResult.specificity === 3) {
          score += 4;
        }
        score += kelasResult.specificity;
        const soalCount = Number(p.total_soal !== undefined ? p.total_soal : (p.soal_count || 0)) || 0;
        matching.push({ ...p, matchScore: score, _soalCount: soalCount });
      }
    }
  }

  // Prioritaskan paket yang sudah berisi soal (> 0 soal), lalu skor kecocokan tertinggi
  matching.sort((a, b) => {
    const aHasSoal = a._soalCount > 0 ? 1 : 0;
    const bHasSoal = b._soalCount > 0 ? 1 : 0;
    if (bHasSoal !== aHasSoal) return bHasSoal - aHasSoal;
    if (b.matchScore !== a.matchScore) return b.matchScore - a.matchScore;
    return b._soalCount - a._soalCount;
  });
  return matching;
}

// Ekstrak nama dasar mapel tanpa kata agama/tingkat agar beberapa mapel berbasis agama (misal PAI vs Kepramukaan) bisa dibedakan dengan rapi
function getAgamaSubjectBaseKey(namaPaket) {
  return String(namaPaket || '')
    .toLowerCase()
    .replace(/\b(pendidikan|agama| dan |budi|pekerti|islam|pai|paibp|muslim|kristen|protestan|potestan|pakp|pak|katolik|katholik|katoiik|kathoiik|hindu|hlndu|pah|buddha|budha|pab|konghucu|khonghucu|tingkat|kelas|x|xi|xii|10|11|12)\b/gi, ' ')
    .replace(/[\-\(\)\[\]:\/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim() || 'agama';
}

function getAgamaVariantsForPaket(basePaket) {
  if (!basePaket || !isAgamaPaket(basePaket.nama_paket)) return [];
  const targetBase = getAgamaSubjectBaseKey(basePaket.nama_paket);
  const matching = candidateAgamaPakets.filter(p => getAgamaSubjectBaseKey(p.nama_paket) === targetBase);
  return matching.length > 0 ? matching : candidateAgamaPakets;
}

function shouldShowMultiMapelSelector() {
  if (!candidateActivePakets || candidateActivePakets.length <= 1) return false;
  const nonAgamaCount = candidateActivePakets.filter(p => !isAgamaPaket(p.nama_paket)).length;
  // Jika ada mapel umum sekaligus mapel agama terbuka bersamaan, atau >1 mapel umum terbuka
  if (nonAgamaCount > 1) return true;
  if (nonAgamaCount >= 1 && candidateAgamaPakets.length >= 1) return true;
  // Jika ada lebih dari 1 kelompok mapel berbasis agama berbeda (misal PAI + Kepramukaan aktif bersamaan)
  const agamaBases = new Set(candidateAgamaPakets.map(p => getAgamaSubjectBaseKey(p.nama_paket)));
  return agamaBases.size > 1;
}

// Render Opsi Pemilihan Agama di Dashboard Siswa
function renderAgamaSelector(agamaPakets) {
  const container = document.getElementById('card-pilih-agama');
  const listEl = document.getElementById('list-opsi-agama');
  const countBadge = document.getElementById('badge-agama-count');
  if (!container || !listEl) return;

  if (!agamaPakets || agamaPakets.length === 0) {
    container.classList.add('d-none');
    return;
  }

  container.classList.remove('d-none');
  if (countBadge) countBadge.innerText = `${agamaPakets.length} Paket Agama Tersedia`;

  // Sinkronkan highlight pilihan agama dengan paket aktif saat ini atau preferensi tersimpan
  const activeCat = currentActivePaket ? detectAgamaCategory(currentActivePaket.nama_paket) : null;
  if (activeCat) {
    chosenAgamaKey = activeCat.key;
  } else {
    const savedAgama = localStorage.getItem(`CBT_STUDENT_AGAMA_${studentProfile.id}`);
    if (savedAgama) chosenAgamaKey = savedAgama;
  }

  listEl.innerHTML = '';

  AGAMA_DEFINITIONS.forEach(def => {
    // Cari apakah paket soal agama ini dijadwalkan oleh admin
    const matchedPaket = agamaPakets.find(p => {
      const cat = detectAgamaCategory(p.nama_paket);
      return cat && cat.key === def.key;
    });

    const isAvailable = Boolean(matchedPaket);
    const isSelected = isAvailable && (chosenAgamaKey === def.key || (!chosenAgamaKey && def.key === 'islam'));
    if (isSelected) {
      chosenAgamaKey = def.key;
    }

    const cardCol = document.createElement('div');
    cardCol.className = 'col-md-6 col-12';
    
    const iconDisplay = def.iconText ? `<span class="fs-5 me-2">${def.iconText}</span>` : `<i class="bi ${def.icon} fs-5 me-2 text-${def.color}"></i>`;
    const doneBadge = (isAvailable && finishedActivePaketIds.has(String(matchedPaket.id)))
      ? `<span class="badge bg-success-subtle text-success border border-success-subtle ms-1" style="font-size:0.65rem;">Selesai</span>`
      : '';

    if (isAvailable) {
      cardCol.innerHTML = `
        <div class="card p-3 border rounded-3 h-100 cursor-pointer shadow-sm transition-all agama-option-card ${isSelected ? 'border-primary bg-primary-subtle' : 'bg-white'}" 
             style="cursor: pointer; transition: all 0.2s ease;"
             onclick="selectStudentAgama('${def.key}')">
          <div class="d-flex align-items-center justify-content-between">
            <div class="d-flex align-items-center">
              ${iconDisplay}
              <div>
                <strong class="text-dark d-block">${def.name}${doneBadge}</strong>
                <small class="text-muted">${escapeHtml(matchedPaket.nama_paket)}</small>
              </div>
            </div>
            <div class="form-check m-0">
              <input class="form-check-input" type="radio" name="radioAgama" id="radio-agama-${def.key}" value="${def.key}" ${isSelected ? 'checked' : ''} onchange="selectStudentAgama('${def.key}')">
            </div>
          </div>
        </div>
      `;
    } else {
      cardCol.innerHTML = `
        <div class="card p-3 border rounded-3 h-100 bg-light opacity-50" style="cursor: not-allowed;" title="Paket soal belum dibuat atau belum dijadwalkan oleh sekolah">
          <div class="d-flex align-items-center justify-content-between">
            <div class="d-flex align-items-center">
              ${iconDisplay}
              <div>
                <span class="text-secondary fw-semibold d-block">${def.name}</span>
                <small class="text-muted fst-italic">Belum dijadwalkan</small>
              </div>
            </div>
            <span class="badge bg-secondary-subtle text-secondary small">Kosong</span>
          </div>
        </div>
      `;
    }
    listEl.appendChild(cardCol);
  });
}

// Siswa mengklik salah satu pilihan agama
async function selectStudentAgama(agamaKey) {
  chosenAgamaKey = agamaKey;
  localStorage.setItem(`CBT_STUDENT_AGAMA_${studentProfile.id}`, agamaKey);

  const pool = (currentActivePaket && isAgamaPaket(currentActivePaket.nama_paket))
    ? getAgamaVariantsForPaket(currentActivePaket)
    : candidateAgamaPakets;

  const matchedPaket = pool.find(p => {
    const cat = detectAgamaCategory(p.nama_paket);
    return cat && cat.key === agamaKey;
  }) || candidateAgamaPakets.find(p => {
    const cat = detectAgamaCategory(p.nama_paket);
    return cat && cat.key === agamaKey;
  });

  if (matchedPaket) {
    currentActivePaket = matchedPaket;
    localStorage.setItem(`CBT_SELECTED_PAKET_${studentProfile.id}`, matchedPaket.id);
    await updateDashboardForSelectedPaket(matchedPaket);
    renderAgamaSelector(getAgamaVariantsForPaket(matchedPaket));
    if (shouldShowMultiMapelSelector()) {
      renderPaketSelector(candidateActivePakets);
    }
  }
}

// Render dropdown jika ada beberapa mata pelajaran aktif serentak agar siswa bebas memilih mapel
function renderPaketSelector(pakets) {
  const container = document.getElementById('card-pilih-paket');
  const selEl = document.getElementById('select-active-paket');
  if (!container || !selEl) return;

  if (!pakets || pakets.length <= 1) {
    container.classList.add('d-none');
    return;
  }

  container.classList.remove('d-none');
  selEl.innerHTML = '';
  pakets.forEach((p, idx) => {
    const isSel = currentActivePaket && String(currentActivePaket.id) === String(p.id) ? 'selected' : '';
    const isDone = finishedActivePaketIds.has(String(p.id));
    const suffix = isDone ? ' — [Sudah Selesai]' : '';
    selEl.innerHTML += `<option value="${p.id}" ${isSel}>${idx + 1}. ${escapeHtml(p.nama_paket)}${suffix}</option>`;
  });
}

async function switchActivePaketManually(paketId) {
  const target = candidateActivePakets.find(p => String(p.id) === String(paketId));
  if (target) {
    currentActivePaket = target;
    localStorage.setItem(`CBT_SELECTED_PAKET_${studentProfile.id}`, target.id);
    if (isAgamaPaket(target.nama_paket)) {
      const cat = detectAgamaCategory(target.nama_paket);
      if (cat) {
        chosenAgamaKey = cat.key;
        localStorage.setItem(`CBT_STUDENT_AGAMA_${studentProfile.id}`, cat.key);
      }
      renderAgamaSelector(getAgamaVariantsForPaket(target));
    } else {
      renderAgamaSelector([]);
    }
    await updateDashboardForSelectedPaket(target);
  }
}

// Update tampilan informasi dashboard ketika paket soal berubah / terpilih
async function updateDashboardForSelectedPaket(activePaket) {
  if (!activePaket) return;
  currentActivePaket = activePaket;

  const mapelEl = document.getElementById('dash-mapel');
  if (mapelEl) mapelEl.innerText = activePaket.nama_paket;

  let questions = [];
  try {
    questions = await DB.getSoalByPaket(activePaket.id);
  } catch (e) {
    console.warn("Gagal getSoalByPaket:", e);
  }

  // Pengaman Anti-Paket Ganda Kosong:
  // Jika paket yang terpilih ternyata 0 soal padahal ada kandidat paket kembar lain yang aktif dan berisi soal (> 0),
  // otomatis alihkan ke paket yang berisi soal agar siswa tidak terjebak di paket kosong!
  if ((!questions || questions.length === 0) && candidateActivePakets && candidateActivePakets.length > 1) {
    const isAgama = isAgamaPaket(activePaket.nama_paket);
    const activeCat = isAgama ? detectAgamaCategory(activePaket.nama_paket) : null;
    for (const alt of candidateActivePakets) {
      if (String(alt.id) === String(activePaket.id)) continue;
      if (isAgama) {
        const altCat = detectAgamaCategory(alt.nama_paket);
        if (!altCat || !activeCat || altCat.key !== activeCat.key) continue;
      } else if (isAgamaPaket(alt.nama_paket)) {
        continue;
      }
      try {
        const altQuestions = await DB.getSoalByPaket(alt.id);
        if (Array.isArray(altQuestions) && altQuestions.length > 0) {
          activePaket = alt;
          currentActivePaket = alt;
          questions = altQuestions;
          if (mapelEl) mapelEl.innerText = activePaket.nama_paket;
          break;
        }
      } catch (e) {}
    }
  }

  totalSoalCount = questions.length;
  document.getElementById('dash-soal-count').innerText = totalSoalCount;

  // Display Schedule Info
  const dashJadwal = document.getElementById('dash-jadwal');
  let jadwalStr = `${activePaket.nama_paket} (Terbuka)`;
  if (activePaket.jadwal_mulai && activePaket.jadwal_selesai) {
    const start = new Date(activePaket.jadwal_mulai).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });
    const end = new Date(activePaket.jadwal_selesai).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });
    jadwalStr = `${activePaket.nama_paket}: ${start} — ${end}`;
  } else if (activePaket.jadwal_mulai) {
    const start = new Date(activePaket.jadwal_mulai).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });
    jadwalStr = `${activePaket.nama_paket}: Mulai dari ${start}`;
  }
  if (dashJadwal) dashJadwal.innerText = jadwalStr;

  // Cek apakah siswa sudah pernah menyelesaikan paket soal ini sebelumnya
  const existingHasil = await DB.checkExistingHasil(studentProfile.id, activePaket.id);
  const alertDone = document.getElementById('alert-already-done');
  const btnMulai = document.getElementById('btn-mulai-ujian');

  if (existingHasil) {
    const completedTextEl = document.getElementById('completed-alert-text');
    if (completedTextEl) {
      completedTextEl.innerHTML = `Selamat, Anda telah menyelesaikan ujian <strong>${escapeHtml(activePaket.nama_paket)}</strong>. Terima kasih telah mengikuti ujian dengan tertib.`;
    }
    if (alertDone) alertDone.classList.remove('d-none');
    if (btnMulai) {
      btnMulai.disabled = true;
      btnMulai.innerHTML = `<i class="bi bi-check-circle me-1"></i> Ujian Sudah Selesai`;
      btnMulai.className = 'btn btn-secondary w-100 py-3 rounded-3 shadow-sm';
    }
  } else {
    if (alertDone) alertDone.classList.add('d-none');
    if (questions.length === 0) {
      if (btnMulai) {
        btnMulai.disabled = true;
        btnMulai.innerHTML = `Paket Soal Masih Kosong`;
        btnMulai.className = 'btn btn-secondary w-100 py-3 rounded-3 shadow-sm';
      }
    } else {
      if (btnMulai) {
        btnMulai.disabled = false;
        const isSedangUjian = studentProfile.status_ujian === 'Sedang Ujian';
        btnMulai.innerHTML = isSedangUjian
          ? `Lanjutkan Ujian <i class="bi bi-arrow-right-circle-fill ms-2"></i>`
          : `Mulai Ujian <i class="bi bi-play-circle-fill ms-2"></i>`;
        btnMulai.className = 'btn btn-primary-custom text-white w-100 py-3 rounded-3 shadow-sm';
      }
    }
  }
}

// Load config settings and verify if they can start the exam
async function loadExamSetupAndVerify() {
  try {
    // 1. Dapatkan daftar seluruh paket soal yang ada
    const allPaket = await DB.getPaketList();

    // 2. Dapatkan seluruh paket yang aktif & cocok dengan rombel/jurusan siswa saat ini
    candidateActivePakets = findAllActivePaketsForStudent(allPaket, studentProfile);
    candidateAgamaPakets = candidateActivePakets.filter(p => isAgamaPaket(p.nama_paket));

    // 3. Tentukan paket aktif yang akan digunakan:
    // PENTING: Jika status siswa di server adalah 'Belum Ujian' (baru mulai / habis di-reset Admin),
    // WAJIB bersihkan seluruh cache paket, timer, jawaban, & pilihan mapel/agama lama di localStorage agar siswa bisa memilih mapel/agama dari awal!
    if (studentProfile.status_ujian !== 'Sedang Ujian') {
      clearStudentExamLocalCache(studentProfile.id);
    }

    // Cek paralel paket mana saja yang sudah pernah diselesaikan siswa (jika habis Reset Total / Reset Ujian, finishedActivePaketIds otomatis kosong!)
    finishedActivePaketIds = new Set();
    if (candidateActivePakets.length > 0) {
      await Promise.all(candidateActivePakets.map(async (p) => {
        try {
          const done = await DB.checkExistingHasil(studentProfile.id, p.id);
          if (done) finishedActivePaketIds.add(String(p.id));
        } catch (e) {}
      }));
    }

    let activePaket = null;
    if (studentProfile.status_ujian === 'Sedang Ujian') {
      const inProgressId = localStorage.getItem(`CBT_IN_PROGRESS_PAKET_${studentProfile.id}`);
      if (inProgressId) {
        // Hanya lanjutkan paket jika masih masuk dalam daftar paket yang aktif & cocok saat ini
        activePaket = candidateActivePakets.find(p => String(p.id) === String(inProgressId)) || null;
        if (!activePaket) {
          localStorage.removeItem(`CBT_IN_PROGRESS_PAKET_${studentProfile.id}`);
          localStorage.removeItem(`CBT_TIMER_END_${studentProfile.id}`);
        }
      }
    }

    // Pilih paket default terbaik: utamakan paket yang BELUM selesai dikerjakan!
    if (!activePaket && candidateActivePakets.length > 0) {
      const unfinishedPakets = candidateActivePakets.filter(p => !finishedActivePaketIds.has(String(p.id)));
      const pool = unfinishedPakets.length > 0 ? unfinishedPakets : candidateActivePakets;

      const savedAgama = localStorage.getItem(`CBT_STUDENT_AGAMA_${studentProfile.id}`) || 'islam';
      const firstCandidate = pool[0];

      if (firstCandidate && isAgamaPaket(firstCandidate.nama_paket)) {
        const variants = getAgamaVariantsForPaket(firstCandidate).filter(p => pool.some(u => String(u.id) === String(p.id)));
        const searchPool = variants.length > 0 ? variants : getAgamaVariantsForPaket(firstCandidate);
        activePaket = searchPool.find(p => {
          const cat = detectAgamaCategory(p.nama_paket);
          return cat && cat.key === savedAgama;
        }) || firstCandidate;
      } else {
        activePaket = firstCandidate;
      }
    }

    currentActivePaket = activePaket;

    // Tampilkan pemilih Agama dan/atau pemilih Mata Pelajaran sesuai paket yang sedang aktif
    if (activePaket && isAgamaPaket(activePaket.nama_paket)) {
      renderAgamaSelector(getAgamaVariantsForPaket(activePaket));
    } else {
      renderAgamaSelector([]);
    }

    if (shouldShowMultiMapelSelector()) {
      renderPaketSelector(candidateActivePakets);
    } else {
      renderPaketSelector([]);
    }

    // 4. Ambil Pengaturan Umum Ujian (Durasi, Passing Grade, Nilai)
    const settings = await DB.getSettings();
    if (settings) {
      if (typeof syncNativeExamBrowserExitPin === 'function') {
        syncNativeExamBrowserExitPin(settings);
      }
      document.getElementById('dash-duration').innerText = settings.durasi_menit;
      const submitInfoEl = document.getElementById('dash-submit-time-info');
      const parsedDashSubmit = parseSubmitUnlockTimeToday(settings.jam_tombol_selesai);
      if (submitInfoEl) {
        if (parsedDashSubmit) {
          submitInfoEl.innerHTML = `<i class="bi bi-lock-fill me-1"></i>Tombol Selesai aktif pukul ${escapeHtml(parsedDashSubmit.label)}`;
          submitInfoEl.classList.remove('d-none');
        } else {
          submitInfoEl.classList.add('d-none');
        }
      }
      const dashPassing = document.getElementById('dash-passing');
      if (dashPassing) dashPassing.innerText = "-";
      if (settings.tampilkan_nilai !== undefined) {
        tampilkanNilaiVal = settings.tampilkan_nilai;
      }
    }

    if (activePaket) {
      await updateDashboardForSelectedPaket(activePaket);
    } else {
      const mapelEl = document.getElementById('dash-mapel');
      if (mapelEl) mapelEl.innerText = "Tidak Ada Ujian Aktif";
      const dashJadwal = document.getElementById('dash-jadwal');
      if (dashJadwal) dashJadwal.innerText = "Tidak Ada Ujian Aktif Saat Ini";
      const btnMulai = document.getElementById('btn-mulai-ujian');
      if (btnMulai) {
        btnMulai.disabled = true;
        btnMulai.innerHTML = `Ujian Belum Tersedia`;
        btnMulai.className = 'btn btn-secondary w-100 py-3 rounded-3 shadow-sm';
      }
    }

    // 5. Cek apakah siswa terkunci karena mencapai kelipatan 3x pelanggaran
    if (studentProfile.is_locked) {
      const dashJadwal = document.getElementById('dash-jadwal');
      if (dashJadwal) {
        dashJadwal.innerText = `Akses Ujian Terkunci (${violationCount}x Pelanggaran) — Wajib Token Pembebas`;
        dashJadwal.classList.add('text-danger', 'fw-bold');
      }
      const btnMulai = document.getElementById('btn-mulai-ujian');
      if (btnMulai) {
        btnMulai.disabled = false;
        btnMulai.innerHTML = `<i class="bi bi-key-fill me-2"></i>Masukkan Token Pembebas`;
        btnMulai.className = 'btn btn-danger w-100 py-3 rounded-3 shadow-sm';
        btnMulai.onclick = () => {
          showTokenPembebasModal(() => {
            window.location.reload();
          });
        };
      }
      document.getElementById('view-dashboard').classList.remove('d-none');
      setTimeout(() => {
        showTokenPembebasModal(() => {
          window.location.reload();
        });
      }, 300);
      return;
    }

    document.getElementById('view-dashboard').classList.remove('d-none');
  } catch (err) {
    console.error("Gagal verifikasi pendaftaran:", err);
    document.getElementById('view-dashboard').classList.remove('d-none');
  }
}

// -------------------------------------------------------------
// PDF CARD GENERATION
// -------------------------------------------------------------

async function cetakKartuPesertaPDF() {
  Swal.fire({
    title: 'Mempersiapkan PDF...',
    text: 'Sedang memproses kartu peserta ujian...',
    allowOutsideClick: false,
    didOpen: () => { Swal.showLoading(); }
  });

  // Terapkan logo & identitas sekolah asal jika sudah diatur di Admin
  try {
    if (typeof DB.getCardBranding === 'function') {
      const brand = await DB.getCardBranding();
      if (brand && typeof brand === 'object') {
        const logoSvg = document.getElementById('pdf-logo-svg');
        const logoImg = document.getElementById('pdf-logo-img');
        if (brand.logoKiri && logoImg && logoSvg) {
          logoImg.src = brand.logoKiri;
          logoImg.classList.remove('d-none');
          logoSvg.classList.add('d-none');
        } else if (logoImg && logoSvg) {
          logoImg.src = '';
          logoImg.classList.add('d-none');
          logoSvg.classList.remove('d-none');
        }
        const hAtas = document.getElementById('pdf-header-atas');
        if (hAtas && brand.headerAtas !== undefined) hAtas.innerText = brand.headerAtas || '';
        const nSek = document.getElementById('pdf-nama-sekolah');
        if (nSek && brand.namaSekolah) nSek.innerText = brand.namaSekolah;
        const subEl = document.getElementById('pdf-subjudul');
        if (subEl && brand.subjudulUjian) subEl.innerText = brand.subjudulUjian;
        const judEl = document.getElementById('pdf-judul-ujian');
        if (judEl && brand.judulUjian) judEl.innerText = brand.judulUjian;
      }
    }
  } catch (e) {}

  // Populate hidden print fields
  document.getElementById('pdf-username').innerText = studentProfile.username || '-';
  document.getElementById('pdf-nama').innerText = (studentProfile.nama_lengkap || '').toUpperCase();
  document.getElementById('pdf-jurusan').innerText = studentProfile.jurusan || '-';
  document.getElementById('pdf-kelas').innerText = studentProfile.kelas || '-';
  document.getElementById('pdf-ruang').innerText = studentProfile.ruang || '-';
  document.getElementById('pdf-sesi').innerText = studentProfile.sesi || '-';
  
  // Set QR code source link
  const qrImg = document.getElementById('pdf-qr-img');
  if (qrImg) {
    qrImg.onerror = function() { this.style.display = 'none'; };
    qrImg.src = `https://api.qrserver.com/v1/create-qr-code/?size=150x150&data=${encodeURIComponent(studentProfile.username || '')}`;
  }

  // Let image load before PDF save
  setTimeout(() => {
    const element = document.getElementById('kartu-peserta-print-template');
    if (!element) {
      Swal.fire('Gagal', 'Template kartu tidak ditemukan.', 'error');
      return;
    }
    element.classList.remove('d-none'); // show briefly for capture

    const opt = {
      margin:       10,
      filename:     `Kartu_Peserta_${studentProfile.username || 'CBT'}.pdf`,
      image:        { type: 'jpeg', quality: 0.98 },
      html2canvas:  { scale: 2, useCORS: true, logging: false },
      jsPDF:        { unit: 'mm', format: 'a5', orientation: 'landscape' }
    };

    if (typeof html2pdf !== 'undefined') {
      html2pdf().set(opt).from(element).save().then(() => {
        element.classList.add('d-none'); // hide back
        Swal.close();
      }).catch(err => {
        element.classList.add('d-none');
        console.warn('html2pdf failed, fallback to print:', err);
        window.print();
        Swal.close();
      });
    } else {
      element.classList.add('d-none');
      window.print();
      Swal.close();
    }
  }, 600);
}

// -------------------------------------------------------------
// ACTIVE EXAM PENGGERAK
// -------------------------------------------------------------

async function mulaiUjianCBT() {
  if (typeof Auth !== 'undefined' && typeof Auth.checkPortalAccessAsync === 'function') {
    const access = await Auth.checkPortalAccessAsync();
    if (!access.allowed) {
      Swal.fire('Akses Ditolak', access.errorMessage, 'error');
      return;
    }
  }
  if (isInsideNativeExamBrowser() && window.AndroidExamBrowser && typeof window.AndroidExamBrowser.isScreenPinned === 'function' && !window.AndroidExamBrowser.isScreenPinned()) {
    Swal.fire({
      icon: 'warning',
      title: 'Layar Terkunci Belum Aktif',
      text: 'Aktifkan mode Layar Terkunci (Screen Pinning) terlebih dahulu sebelum memulai ujian.',
      confirmButtonText: 'Aktifkan Layar Terkunci'
    }).then(() => {
      if (typeof window.AndroidExamBrowser.requestPinScreen === 'function') {
        window.AndroidExamBrowser.requestPinScreen();
      }
    });
    return;
  }
  const settings = await DB.getSettings();
  if (settings && typeof syncNativeExamBrowserExitPin === 'function') {
    syncNativeExamBrowserExitPin(settings);
  }

  // Konfirmasi Mata Pelajaran Agama jika paket ini adalah ujian Agama
  if (currentActivePaket && isAgamaPaket(currentActivePaket.nama_paket)) {
    const cat = detectAgamaCategory(currentActivePaket.nama_paket);
    const agamaLabel = cat ? cat.name : currentActivePaket.nama_paket;
    const confirmAgama = await Swal.fire({
      icon: 'question',
      title: 'Konfirmasi Mata Pelajaran Agama',
      html: `
        <div class="text-start small">
          <p class="mb-2">Anda akan memulai ujian mata pelajaran:</p>
          <div class="p-3 bg-light border rounded mb-3">
            <h6 class="fw-bold text-primary mb-1">${escapeHtml(currentActivePaket.nama_paket)}</h6>
            <div class="text-success fw-semibold"><i class="bi bi-shield-check me-1"></i>Kategori: ${escapeHtml(agamaLabel)}</div>
            <div class="text-muted mt-1">Jumlah Soal: <strong>${totalSoalCount} Butir</strong> | Durasi: <strong>${document.getElementById('dash-duration').innerText} Menit</strong></div>
          </div>
          <p class="text-danger fw-semibold mb-0">
            <i class="bi bi-exclamation-triangle-fill me-1"></i>
            Pastikan agama yang Anda pilih sudah sesuai. Soal ujian akan disesuaikan dengan agama yang Anda pilih.
          </p>
        </div>
      `,
      showCancelButton: true,
      confirmButtonText: '<i class="bi bi-play-circle-fill me-1"></i> Ya, Mulai Kerjakan',
      cancelButtonText: 'Ganti Pilihan Agama',
      confirmButtonColor: '#1e3c72'
    });

    if (!confirmAgama.isConfirmed) {
      document.getElementById('card-pilih-agama')?.scrollIntoView({ behavior: 'smooth' });
      return;
    }
  }

  if (settings && settings.token_aktif) {
    const { value: inputToken } = await Swal.fire({
      title: 'Masukkan Token Ujian',
      input: 'text',
      inputLabel: 'Silakan minta token aktif kepada pengawas ujian.',
      inputPlaceholder: 'Ketik Token...',
      showCancelButton: true,
      confirmButtonText: 'Verifikasi & Mulai',
      cancelButtonText: 'Batal'
    });

    if (!inputToken) return;
    if (!DB.isValidExamToken(inputToken, settings)) {
      Swal.fire('Akses Ditolak', 'Token yang Anda masukkan salah atau sudah kadaluarsa (berganti setiap 3 menit).', 'error');
      return;
    }
  } else {
    const result = await Swal.fire({
      title: 'Mulai Ujian?',
      text: 'Apakah Anda yakin ingin memulai ujian seleksi ini sekarang? Waktu pengerjaan akan dihitung mundur secara otomatis.',
      icon: 'question',
      showCancelButton: true,
      confirmButtonColor: '#0d6efd',
      cancelButtonColor: '#6c757d',
      confirmButtonText: 'Ya, Mulai!',
      cancelButtonText: 'Batal'
    });

    if (!result.isConfirmed) return;
  }

  document.getElementById('loading-overlay').classList.remove('d-none');
  document.querySelector('#loading-overlay h5').innerText = "Menyiapkan Lembar Soal Ujian...";
  
  // Anti-Spike Jitter: jeda acak 200ms - 1500ms untuk mengurai lonjakan serentak 700 peserta
  const jitterMs = Math.floor(Math.random() * 1300) + 200;
  await new Promise(r => setTimeout(r, jitterMs));
  
  try {
    // 1. Ambil paket yang sedang dipilih atau aktif
    let activePaket = currentActivePaket;
    if (!activePaket) {
      const allPaket = await DB.getPaketList();
      const candidates = findAllActivePaketsForStudent(allPaket, studentProfile);
      activePaket = candidates[0] || null;
    }

    if (!activePaket) {
      throw new Error("Tidak ada paket ujian yang sedang aktif untuk jurusan & kelas Anda saat ini.");
    }

    currentActivePaket = activePaket;
    // 2. Cek apakah siswa melanjutkan ujian yang memang sedang berjalan, atau mulai baru dari 'Belum Ujian' (misal habis direset)
    const isResumingRunningExam = (studentProfile.status_ujian === 'Sedang Ujian');
    if (!isResumingRunningExam) {
      clearStudentExamLocalCache(studentProfile.id);
    }

    localStorage.setItem(`CBT_IN_PROGRESS_PAKET_${studentProfile.id}`, activePaket.id);

    // Ambil daftar soal untuk paket aktif & acak jika pengaturan acak_soal diaktifkan
    let questions = await DB.getSoalByPaket(activePaket.id);

    if (!questions || questions.length === 0) {
      throw new Error("Bank soal ujian untuk paket ini masih kosong. Hubungi panitia.");
    }

    isAcakSoalEnabled = Boolean(settings && settings.acak_soal);

    if (isAcakSoalEnabled) {
      for (let i = questions.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [questions[i], questions[j]] = [questions[j], questions[i]];
      }
    }

    allQuestions = questions;
    totalSoalCount = questions.length;

    if (!isResumingRunningExam) {
      await DB.updateStatusUjian(studentProfile.id, 'Sedang Ujian');
      studentProfile.status_ujian = 'Sedang Ujian';
    }

    // 3. Restore answers HANYA jika siswa benar-benar sedang melanjutkan sesi 'Sedang Ujian' (bukan habis di-reset!)
    savedAnswers = {};
    if (isResumingRunningExam) {
      const localKey = getLocalAnswerStorageKey();
      const cachedLocalStr = localKey ? localStorage.getItem(localKey) : null;
      let cachedAnswers = null;
      if (cachedLocalStr) {
        try { cachedAnswers = JSON.parse(cachedLocalStr); } catch (e) {}
      }

      if (cachedAnswers && typeof cachedAnswers === 'object' && Object.keys(cachedAnswers).length > 0) {
        savedAnswers = cachedAnswers;
      } else {
        // Fallback ke database jika lokal belum ada (misal ganti perangkat / pindah HP)
        try {
          const userAnswers = await DB.getJawabanList(studentProfile.id);
          if (userAnswers && userAnswers.length > 0) {
            userAnswers.forEach(ans => {
              savedAnswers[ans.soal_id] = {
                jawaban: ans.jawaban,
                ragu_ragu: Boolean(ans.ragu_ragu),
                answered_at: ans.created_at ? new Date(ans.created_at).getTime() : Date.now()
              };
            });
            saveAnswersToLocalStorage();
          }
        } catch (e) {
          console.warn("Gagal fetch jawaban dari DB saat start:", e);
        }
      }
    }

    // 4. Setup timer (mulai penuh dari awal jika sesi baru / habis direset)
    const durationMinutes = parseInt(document.getElementById('dash-duration').innerText) || 60;
    const savedEnd = isResumingRunningExam ? localStorage.getItem(`CBT_TIMER_END_${studentProfile.id}`) : null;
    
    if (savedEnd) {
      examTimerEndTimestamp = parseInt(savedEnd);
    } else {
      examTimerEndTimestamp = Date.now() + durationMinutes * 60 * 1000;
      localStorage.setItem(`CBT_TIMER_END_${studentProfile.id}`, examTimerEndTimestamp);
    }

    const parsedSubmitTime = parseSubmitUnlockTimeToday(settings && settings.jam_tombol_selesai);
    if (parsedSubmitTime) {
      submitUnlockTimestamp = parsedSubmitTime.timestamp;
      submitUnlockTimeLabel = parsedSubmitTime.label;
    } else {
      submitUnlockTimestamp = null;
      submitUnlockTimeLabel = '';
    }

    runTimer();

    // 5. Switch layouts
    document.getElementById('view-dashboard').classList.add('d-none');
    document.getElementById('view-exam').classList.remove('d-none');
    
    // Tampilkan nama mata pelajaran di header ujian
    const mapelBadge = document.getElementById('exam-mapel-badge');
    if (mapelBadge && currentActivePaket) {
      mapelBadge.innerText = currentActivePaket.nama_paket;
    }

    // Aktifkan mode ujian & layar penuh
    isExamActive = true;
    if (typeof syncNativeExamBrowserState === 'function') syncNativeExamBrowserState(true);
    requestFullscreen();
    document.body.classList.add('exam-active');

    // Aktifkan timer sinkronisasi latar belakang (Background Batch Sync)
    startBatchSyncTimer();

    // Load first question
    currentIndex = 0;
    renderQuestion();
    renderQuestionNavGrid();

    document.getElementById('loading-overlay').classList.add('d-none');
  } catch (err) {
    document.getElementById('loading-overlay').classList.add('d-none');
    Swal.fire('Gagal Memulai Ujian', err.message || 'Terjadi kesalahan.', 'error');
  }
}

function parseSubmitUnlockTimeToday(jamStr) {
  const match = String(jamStr || '').trim().match(/^(\d{1,2})[:.](\d{2})$/);
  if (!match) return null;
  const hh = parseInt(match[1], 10);
  const mm = parseInt(match[2], 10);
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
  const target = new Date();
  target.setHours(hh, mm, 0, 0);
  return {
    timestamp: target.getTime(),
    label: `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`
  };
}

function getRemainingMinSubmitMs() {
  if (!submitUnlockTimestamp) return 0;
  return Math.max(0, submitUnlockTimestamp - Date.now());
}

function formatSubmitLockCountdown(ms) {
  const totalSecs = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(totalSecs / 3600);
  const mins = Math.floor((totalSecs % 3600) / 60);
  const secs = totalSecs % 60;
  const mStr = String(mins).padStart(2, '0');
  const sStr = String(secs).padStart(2, '0');
  return hours > 0 ? `${String(hours).padStart(2, '0')}:${mStr}:${sStr}` : `${mStr}:${sStr}`;
}

function updateSubmitButtonLockState() {
  const btn = document.getElementById('btn-submit-ujian');
  if (!btn) return;
  const remainingMs = getRemainingMinSubmitMs();
  if (remainingMs > 0) {
    btn.disabled = true;
    btn.classList.remove('btn-success');
    btn.classList.add('btn-secondary');
    btn.title = `Tombol selesai aktif pada pukul ${submitUnlockTimeLabel}`;
    btn.innerHTML = `<i class="bi bi-lock-fill me-1"></i> Selesai Jam ${submitUnlockTimeLabel} (${formatSubmitLockCountdown(remainingMs)})`;
  } else {
    btn.disabled = false;
    btn.classList.remove('btn-secondary');
    btn.classList.add('btn-success');
    btn.title = '';
    btn.innerHTML = `Selesai Ujian <i class="bi bi-check-circle-fill ms-1"></i>`;
  }
}

// Countdown timer loop
function runTimer() {
  if (timerInterval) clearInterval(timerInterval);

  const countdownText = document.getElementById('countdown-timer');
  const timerBox = document.getElementById('timer-box');

  const tick = () => {
    const msRemaining = examTimerEndTimestamp - Date.now();
    
    if (msRemaining <= 0) {
      clearInterval(timerInterval);
      countdownText.innerText = "00:00:00";
      updateSubmitButtonLockState();
      Swal.fire({
        title: 'Waktu Ujian Habis!',
        text: 'Waktu pengerjaan Anda telah selesai. Jawaban Anda dikirim otomatis oleh sistem...',
        icon: 'warning',
        timer: 2000,
        timerProgressBar: true,
        allowOutsideClick: false,
        allowEscapeKey: false,
        showConfirmButton: true,
        confirmButtonText: 'Kirim Jawaban Sekarang'
      }).then(() => {
        submitUjianFinal();
      });
      return;
    }

    const totalSecs = Math.floor(msRemaining / 1000);
    const hours = Math.floor(totalSecs / 3600);
    const mins = Math.floor((totalSecs % 3600) / 60);
    const secs = totalSecs % 60;

    const hStr = hours.toString().padStart(2, '0');
    const mStr = mins.toString().padStart(2, '0');
    const sStr = secs.toString().padStart(2, '0');

    countdownText.innerText = `${hStr}:${mStr}:${sStr}`;

    if (totalSecs < 300) {
      timerBox.classList.replace('timer-normal', 'timer-hud');
    } else {
      timerBox.classList.replace('timer-hud', 'timer-normal');
    }

    updateSubmitButtonLockState();
  };

  tick();
  timerInterval = setInterval(tick, 1000);
}

// -------------------------------------------------------------
// EXAM LAYOUT & NAVIGATION RENDERERS
// -------------------------------------------------------------

const EXAM_SUPERSCRIPT_MAP = {
  '0': '⁰', '1': '¹', '2': '²', '3': '³', '4': '⁴',
  '5': '⁵', '6': '⁶', '7': '⁷', '8': '⁸', '9': '⁹',
  '+': '⁺', '-': '⁻', '=': '⁼', '(': '⁽', ')': '⁾', '/': 'ᐟ',
  'a': 'ᵃ', 'b': 'ᵇ', 'c': 'ᶜ', 'd': 'ᵈ', 'e': 'ᵉ', 'f': 'ᶠ',
  'g': 'ᵍ', 'h': 'ʰ', 'i': 'ⁱ', 'j': 'ʲ', 'k': 'ᵏ', 'l': 'ˡ',
  'm': 'ᵐ', 'n': 'ⁿ', 'o': 'ᵒ', 'p': 'ᵖ', 'r': 'ʳ', 's': 'ˢ',
  't': 'ᵗ', 'u': 'ᵘ', 'v': 'ᵛ', 'w': 'ʷ', 'x': 'ˣ', 'y': 'ʸ', 'z': 'ᶻ',
  'A': 'ᴬ', 'B': 'ᴮ', 'D': 'ᴰ', 'E': 'ᴱ', 'G': 'ᴳ', 'H': 'ᴴ',
  'I': 'ᴵ', 'J': 'ᴶ', 'K': 'ᴷ', 'L': 'ᴸ', 'M': 'ᴹ', 'N': 'ᴺ',
  'O': 'ᴼ', 'P': 'ᴾ', 'R': 'ᴿ', 'T': 'ᵀ', 'U': 'ᵁ', 'V': 'ⱽ', 'W': 'ᵂ'
};

const EXAM_SUBSCRIPT_MAP = {
  '0': '₀', '1': '₁', '2': '₂', '3': '₃', '4': '₄',
  '5': '₅', '6': '₆', '7': '₇', '8': '₈', '9': '₉',
  '+': '₊', '-': '₋', '=': '₌', '(': '₍', ')': '₎'
};

const EXAM_SUPERSCRIPT_REVERSE_MAP = Object.fromEntries(
  Object.entries(EXAM_SUPERSCRIPT_MAP).map(([k, v]) => [v, k])
);

const EXAM_SUBSCRIPT_REVERSE_MAP = Object.fromEntries(
  Object.entries(EXAM_SUBSCRIPT_MAP).map(([k, v]) => [v, k])
);

function toUnicodeSuperUjian(expStr) {
  const chars = Array.from(String(expStr || ''));
  if (chars.length === 0) return '';
  const mapped = [];
  for (const ch of chars) {
    if (ch === ' ') continue;
    if (EXAM_SUPERSCRIPT_MAP[ch]) mapped.push(EXAM_SUPERSCRIPT_MAP[ch]);
    else if (EXAM_SUPERSCRIPT_REVERSE_MAP[ch]) mapped.push(ch);
    else return null;
  }
  return mapped.join('');
}

function toUnicodeSubUjian(subStr) {
  const chars = Array.from(String(subStr || ''));
  if (chars.length === 0) return '';
  const mapped = [];
  for (const ch of chars) {
    if (ch === ' ') continue;
    if (EXAM_SUBSCRIPT_MAP[ch]) mapped.push(EXAM_SUBSCRIPT_MAP[ch]);
    else if (EXAM_SUBSCRIPT_REVERSE_MAP[ch]) mapped.push(ch);
    else return null;
  }
  return mapped.join('');
}

function escapeHtmlUjian(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function formatMathExponentsUjian(text) {
  if (text === null || text === undefined) return '';
  let s = String(text);
  if (!s) return '';

  s = s.replace(/<\s*sup\b[^>]*>([\s\S]*?)<\s*\/\s*sup\s*>/gi, (m, inner) => {
    const sup = toUnicodeSuperUjian(inner.replace(/<[^>]+>/g, '').trim());
    return sup !== null ? sup : inner;
  });
  s = s.replace(/<\s*sub\b[^>]*>([\s\S]*?)<\s*\/\s*sub\s*>/gi, (m, inner) => {
    const sub = toUnicodeSubUjian(inner.replace(/<[^>]+>/g, '').trim());
    return sub !== null ? sub : inner;
  });

  s = s
    .replace(/\\\(([\s\S]*?)\\\)/g, '$1')
    .replace(/\\\[([\s\S]*?)\\\]/g, '$1')
    .replace(/\$([^$\n]{1,120})\$/g, (m, inner) => (/[\^_\\0-9+\-=*/()]/.test(inner) ? inner : m))
    .replace(/\\frac\s*\{([^{}]+)\}\s*\{([^{}]+)\}/g, '($1/$2)')
    .replace(/\\sqrt\s*\{([^{}]+)\}/g, '√($1)')
    .replace(/\\times\b/g, '×')
    .replace(/\\div\b/g, '÷')
    .replace(/\\pm\b/g, '±')
    .replace(/\\leq?\b/g, '≤')
    .replace(/\\geq?\b/g, '≥')
    .replace(/\\neq?\b/g, '≠')
    .replace(/\\cdot\b/g, '·')
    .replace(/\\pi\b/g, 'π')
    .replace(/\^\\circ\b|\\degree\b/g, '°');

  const baseCharClass = '[A-Za-z0-9\\)\\]\\u00B2\\u00B3\\u00B9\\u2070-\\u209F\\u03C0]';
  const reBraced = new RegExp(`(${baseCharClass})[ \\t]*\\^[ \\t]*\\{([0-9+\\-=()a-zA-Z\\/\\s]+)\\}`, 'g');
  const reParen = new RegExp(`(${baseCharClass})[ \\t]*\\^[ \\t]*\\(([0-9+\\-=a-zA-Z\\/\\s]+)\\)`, 'g');
  const reDirect = new RegExp(`(${baseCharClass})[ \\t]*\\^[ \\t]*([+\\-]?\\d+(?:\\/\\d+)?(?:[a-zA-Z](?![a-zA-Z]))?|[a-zA-Z](?![a-zA-Z]))`, 'g');
  const reSubBraced = new RegExp(`(${baseCharClass})_\\{([0-9+\\-=()]+)\\}`, 'g');

  for (let pass = 0; pass < 3; pass++) {
    const before = s;
    s = s.replace(reBraced, (m, base, exp) => {
      const sup = toUnicodeSuperUjian(exp);
      return sup !== null ? `${base}${sup}` : m;
    });
    s = s.replace(reParen, (m, base, exp) => {
      const sup = toUnicodeSuperUjian(exp);
      return sup !== null ? `${base}${sup}` : m;
    });
    s = s.replace(reDirect, (m, base, exp) => {
      const sup = toUnicodeSuperUjian(exp);
      return sup !== null ? `${base}${sup}` : m;
    });
    s = s.replace(reSubBraced, (m, base, sub) => {
      const conv = toUnicodeSubUjian(sub);
      return conv !== null ? `${base}${conv}` : m;
    });
    if (s === before) break;
  }

  if (/^[0-9a-zA-Z\s+\-×÷()⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁼⁽⁾ᐟ]+,$/.test(s.trim()) && /[⁰¹²³⁴⁵⁶⁷⁸⁹]/.test(s)) {
    s = s.replace(/,\s*$/, '');
  }

  return s;
}

function splitWacanaAndQuestionUjian(rawText) {
  const s = String(rawText || '');
  const match = s.match(/^\s*\[WACANA\]\s*([\s\S]*?)\s*\[\/WACANA\]\s*([\s\S]*)$/i);
  if (match) {
    return {
      wacana: match[1].trim(),
      question: match[2].trim()
    };
  }
  return { wacana: '', question: s };
}

function renderMathHtmlUjian(rawText) {
  const norm = formatMathExponentsUjian(rawText);
  if (!norm) return '';
  const supChars = Object.values(EXAM_SUPERSCRIPT_MAP).join('');
  const subChars = Object.values(EXAM_SUBSCRIPT_MAP).join('');
  const supRegex = new RegExp(`[${supChars.replace(/[\\\]^-]/g, '\\$&')}]+`, 'g');
  const subRegex = new RegExp(`[${subChars.replace(/[\\\]^-]/g, '\\$&')}]+`, 'g');

  let esc = escapeHtmlUjian(norm);
  esc = esc.replace(supRegex, (match) => {
    const ascii = Array.from(match).map(ch => EXAM_SUPERSCRIPT_REVERSE_MAP[ch] || ch).join('');
    return `<sup>${escapeHtmlUjian(ascii)}</sup>`;
  });
  esc = esc.replace(subRegex, (match) => {
    const ascii = Array.from(match).map(ch => EXAM_SUBSCRIPT_REVERSE_MAP[ch] || ch).join('');
    return `<sub>${escapeHtmlUjian(ascii)}</sub>`;
  });
  return esc;
}

function hashSeedString(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function shuffleWithSeed(items, seedStr) {
  const arr = items.slice();
  let state = hashSeedString(String(seedStr || '')) || 1;
  const nextRand = () => {
    state = (state + 0x6D2B79F5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  nextRand();
  nextRand();
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(nextRand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

function buildOrderedOptionList(s) {
  const isBs = !s.opsi_c && !s.opsi_d;
  const optionList = [
    { key: 'A', label: renderMathHtmlUjian(s.opsi_a) },
    { key: 'B', label: renderMathHtmlUjian(s.opsi_b) }
  ];

  if (!isBs) {
    if (s.opsi_c) optionList.push({ key: 'C', label: renderMathHtmlUjian(s.opsi_c) });
    if (s.opsi_d) optionList.push({ key: 'D', label: renderMathHtmlUjian(s.opsi_d) });
    if (s.opsi_e) optionList.push({ key: 'E', label: renderMathHtmlUjian(s.opsi_e) });
  }

  // Acak urutan opsi hanya untuk soal pilihan ganda (> 2 opsi) saat acak_soal aktif;
  // soal Benar/Salah (2 opsi) tetap berurutan agar posisi Benar/Salah tidak tertukar.
  if (isAcakSoalEnabled && !isBs && optionList.length > 2) {
    const seed = `${studentProfile ? studentProfile.id : ''}_${currentActivePaket ? currentActivePaket.id : ''}_${s.id}`;
    return shuffleWithSeed(optionList, seed);
  }
  return optionList;
}

function renderQuestion() {
  if (allQuestions.length === 0) return;

  const s = allQuestions[currentIndex];
  document.getElementById('exam-soal-index').innerText = `Soal ${currentIndex + 1} dari ${totalSoalCount}`;

  const { wacana, question } = splitWacanaAndQuestionUjian(s.pertanyaan);
  if (wacana) {
    document.getElementById('exam-pertanyaan').innerHTML = `
      <div class="p-3 mb-3 rounded-3 border border-primary border-opacity-25"
           style="background: rgba(37, 99, 235, 0.05); border-left: 4px solid #2563eb !important; max-height: 290px; overflow-y: auto; font-size: 0.95rem; font-weight: 400; line-height: 1.7; text-align: justify; white-space: pre-wrap;">
        <div class="small fw-bold text-primary mb-2" style="text-align: left;">
          <i class="bi bi-book-half me-1"></i>Teks Bacaan / Wacana:
        </div>${renderMathHtmlUjian(wacana)}</div>
      <div class="fw-semibold text-dark" style="white-space: pre-wrap;">${renderMathHtmlUjian(question)}</div>
    `;
  } else {
    document.getElementById('exam-pertanyaan').innerHTML = `${renderMathHtmlUjian(question)}`;
  }

  const imgEl = document.getElementById('exam-gambar');
  if (s.gambar) {
    imgEl.src = s.gambar;
    imgEl.classList.remove('d-none');
  } else {
    imgEl.src = "";
    imgEl.classList.add('d-none');
  }

  const isFlagged = savedAnswers[s.id] ? savedAnswers[s.id].ragu_ragu : false;
  document.getElementById('check-ragu').checked = isFlagged;

  const container = document.getElementById('exam-options-container');
  container.innerHTML = '';

  const activeAns = savedAnswers[s.id] ? savedAnswers[s.id].jawaban : null;
  const optionList = buildOrderedOptionList(s);
  const displayLetters = ['A', 'B', 'C', 'D', 'E'];

  optionList.forEach((opt, idx) => {
    const isSelected = activeAns === opt.key;
    const selectedClass = isSelected ? 'selected' : '';
    const displayLetter = displayLetters[idx] || opt.key;

    container.innerHTML += `
      <div class="option-item ${selectedClass}" onclick="selectOption('${opt.key}')">
        <span class="option-badge">${displayLetter}</span>
        <span>${opt.label}</span>
      </div>
    `;
  });

  document.getElementById('btn-prev-soal').disabled = currentIndex === 0;
  
  if (currentIndex === totalSoalCount - 1) {
    document.getElementById('btn-next-soal').classList.add('d-none');
    document.getElementById('btn-submit-ujian').classList.remove('d-none');
    updateSubmitButtonLockState();
  } else {
    document.getElementById('btn-next-soal').classList.remove('d-none');
    document.getElementById('btn-submit-ujian').classList.add('d-none');
  }
}

function renderQuestionNavGrid() {
  const grid = document.getElementById('exam-nav-grid');
  grid.innerHTML = '';

  allQuestions.forEach((s, idx) => {
    const ans = savedAnswers[s.id];
    let stateClass = "";

    if (idx === currentIndex) {
      stateClass = "active";
    } else if (ans && ans.ragu_ragu) {
      stateClass = "flagged";
    } else if (ans && ans.jawaban) {
      stateClass = "answered";
    }

    grid.innerHTML += `
      <button class="question-nav-btn ${stateClass}" onclick="selectQuestion(${idx})">
        ${idx + 1}
      </button>
    `;
  });
}

function selectQuestion(idx) {
  currentIndex = idx;
  renderQuestion();
  renderQuestionNavGrid();
}

function prevSoal() {
  if (currentIndex > 0) selectQuestion(currentIndex - 1);
}

function nextSoal() {
  if (currentIndex < totalSoalCount - 1) selectQuestion(currentIndex + 1);
}

// -------------------------------------------------------------
// LOCAL-FIRST ANSWERING & BACKGROUND BATCH SYNC
// -------------------------------------------------------------

function selectOption(optKey) {
  if (allQuestions.length === 0) return;

  const s = allQuestions[currentIndex];
  const ragu = document.getElementById('check-ragu').checked;

  if (!savedAnswers[s.id]) {
    savedAnswers[s.id] = {};
  }
  
  savedAnswers[s.id].jawaban = optKey;
  savedAnswers[s.id].ragu_ragu = ragu;
  savedAnswers[s.id].answered_at = Date.now();

  // 1. Simpan seketika di localStorage (0ms, nol beban server, anti-hilang)
  saveAnswersToLocalStorage();

  // 2. Render perubahan visual langsung
  renderQuestion();
  renderQuestionNavGrid();

  // 3. Tandai ada jawaban baru & jadwalkan background sync
  markAnswerUpdated();
}

function toggleRaguRagu(checkbox) {
  if (allQuestions.length === 0) return;

  const s = allQuestions[currentIndex];
  
  if (!savedAnswers[s.id]) {
    savedAnswers[s.id] = { jawaban: null };
  }

  savedAnswers[s.id].ragu_ragu = checkbox.checked;
  if (!savedAnswers[s.id].answered_at) {
    savedAnswers[s.id].answered_at = Date.now();
  }

  saveAnswersToLocalStorage();
  renderQuestionNavGrid();
  markAnswerUpdated();
}

function markAnswerUpdated() {
  hasPendingSync = true;
  const syncIcon = document.getElementById('sync-icon');
  const syncText = document.getElementById('sync-text');
  if (syncIcon && syncText) {
    syncIcon.className = "bi bi-check2-circle text-success";
    syncText.innerText = "Tersimpan di perangkat";
  }

  // Debounce sync: jika siswa jeda klik selama 6 detik, kirim batch ke server
  if (debouncedSyncTimer) clearTimeout(debouncedSyncTimer);
  debouncedSyncTimer = setTimeout(() => {
    if (isExamActive && hasPendingSync && !isSyncingInProgress) {
      syncAnswersBatchToServer();
    }
  }, 6000);
}

function startBatchSyncTimer() {
  if (batchSyncInterval) clearInterval(batchSyncInterval);
  batchSyncInterval = setInterval(() => {
    if (isExamActive && hasPendingSync && !isSyncingInProgress) {
      syncAnswersBatchToServer();
    }
  }, 45000); // Sinkronisasi otomatis setiap 45 detik (hemat Log Ingestion & Egress)
}

async function syncAnswersBatchToServer(isFinal = false) {
  if (!studentProfile || (!isExamActive && !isFinal)) return;
  if (isSyncingInProgress) return;

  const answerKeys = Object.keys(savedAnswers);
  if (answerKeys.length === 0) {
    hasPendingSync = false;
    return;
  }

  const syncIcon = document.getElementById('sync-icon');
  const syncText = document.getElementById('sync-text');

  // Jika koneksi internet siswa offline, data tetap aman di lokal
  if (!navigator.onLine) {
    if (syncIcon && syncText) {
      syncIcon.className = "bi bi-wifi-off text-warning";
      syncText.innerText = "Offline (Tersimpan aman di perangkat)";
    }
    return;
  }

  isSyncingInProgress = true;
  if (syncIcon && syncText) {
    syncIcon.className = "spinner-border spinner-border-sm text-primary";
    syncText.innerText = "Menyinkron ke server...";
  }

  try {
    // Pengaman Anti-Timpa Hemat Kuota: hanya cek status live jika pengecekan terakhir sudah > 20 detik lalu (atau saat submit akhir)
    if (typeof DB.getPesertaLiveState === 'function' && (isFinal || (Date.now() - lastLiveStateCheckMs > 20000))) {
      lastLiveStateCheckMs = Date.now();
      const live = await DB.getPesertaLiveState(studentProfile.id);
      if (live && live.status_ujian === 'Belum Ujian') {
        isSyncingInProgress = false;
        await handleRemoteExamResetByAdmin();
        return;
      }
    }

    const payload = answerKeys.map(sId => {
      const item = savedAnswers[sId];
      const s = allQuestions.find(q => q.id === sId);
      const isCorrect = s ? s.jawaban_benar === item.jawaban : false;
      return {
        soal_id: sId,
        jawaban: item.jawaban,
        ragu_ragu: Boolean(item.ragu_ragu),
        benar: isCorrect
      };
    });

    await DB.syncJawabanBatch(studentProfile.id, payload);
    hasPendingSync = false;

    if (syncIcon && syncText) {
      syncIcon.className = "bi bi-cloud-check-fill text-primary";
      syncText.innerText = "Tersinkron ke server";
    }
  } catch (err) {
    console.warn("Gagal batch sync jawaban (akan dicoba lagi nanti):", err);
    if (syncIcon && syncText) {
      syncIcon.className = "bi bi-exclamation-circle text-warning";
      syncText.innerText = "Tersimpan lokal (Akan disinkronkan)";
    }
  } finally {
    isSyncingInProgress = false;
  }
}

// -------------------------------------------------------------
// EXAM FINAL SUBMISSIONS
// -------------------------------------------------------------

function confirmSelesaiUjian() {
  const remainingSubmitMs = getRemainingMinSubmitMs();
  if (remainingSubmitMs > 0) {
    Swal.fire({
      icon: 'info',
      title: 'Belum Bisa Mengakhiri Ujian',
      html: `Tombol <strong>Selesai Ujian</strong> diatur aktif pada pukul <strong>${escapeHtml(submitUnlockTimeLabel)}</strong>.<br>Silakan periksa kembali jawaban Anda (tersisa <strong>${formatSubmitLockCountdown(remainingSubmitMs)}</strong>).`,
      confirmButtonText: 'Mengerti'
    });
    return;
  }

  let unanswered = 0;
  allQuestions.forEach(s => {
    if (!savedAnswers[s.id] || !savedAnswers[s.id].jawaban) {
      unanswered++;
    }
  });

  let modalText = "Apakah Anda yakin ingin menyelesaikan ujian seleksi masuk ini?";
  if (unanswered > 0) {
    modalText = `PERHATIAN: Masih terdapat ${unanswered} soal yang belum Anda isi jawabannya! Apakah Anda yakin ingin menyelesaikan ujian sekarang?`;
  }

  Swal.fire({
    title: 'Selesaikan Ujian?',
    text: modalText,
    icon: unanswered > 0 ? 'warning' : 'question',
    showCancelButton: true,
    confirmButtonColor: '#198754',
    cancelButtonColor: '#6c757d',
    confirmButtonText: 'Ya, Selesai!',
    cancelButtonText: 'Periksa Lagi'
  }).then((res1) => {
    if (!res1.isConfirmed) return;

    Swal.fire({
      title: 'Konfirmasi Terakhir',
      text: 'Jawaban yang sudah dikirim tidak dapat diubah kembali. Kirim sekarang?',
      icon: 'warning',
      showCancelButton: true,
      confirmButtonColor: '#198754',
      cancelButtonColor: '#6c757d',
      confirmButtonText: 'Kirim Jawaban Akhir',
      cancelButtonText: 'Batal'
    }).then((res2) => {
      if (res2.isConfirmed) {
        submitUjianFinal();
      }
    });
  });
}

let isSubmittingFinal = false;

async function flushPendingHasilIfAny() {
  if (!studentProfile || !studentProfile.id || typeof DB === 'undefined') return;
  const pendingKey = `CBT_PENDING_HASIL_${studentProfile.id}`;
  let pending = null;
  try {
    const raw = localStorage.getItem(pendingKey);
    if (raw) pending = JSON.parse(raw);
  } catch (e) {}
  if (!pending || !pending.pesertaId) return;

  try {
    const existing = await DB.checkExistingHasil(pending.pesertaId, pending.paketId || null).catch(() => null);
    if (!existing) {
      await DB.insertHasil(
        pending.pesertaId,
        pending.correctCount,
        pending.wrongCount,
        pending.finalScore,
        pending.passStatus || 'Selesai',
        pending.startStr,
        pending.endStr,
        pending.paketId || null
      );
    }
    if (studentProfile.status_ujian !== 'Sudah Ujian') {
      await DB.updateStatusUjian(pending.pesertaId, 'Sudah Ujian').catch(() => {});
      studentProfile.status_ujian = 'Sudah Ujian';
    }
    localStorage.removeItem(pendingKey);
    localStorage.removeItem(`CBT_TIMER_END_${studentProfile.id}`);
    localStorage.removeItem(`CBT_IN_PROGRESS_PAKET_${studentProfile.id}`);
  } catch (e) {
    console.warn('Gagal mengirim ulang hasil tertunda:', e);
  }
}

async function submitUjianFinal() {
  if (isSubmittingFinal) return;
  isSubmittingFinal = true;

  if (timerInterval) clearInterval(timerInterval);
  if (batchSyncInterval) clearInterval(batchSyncInterval);
  if (debouncedSyncTimer) clearTimeout(debouncedSyncTimer);
  
  // Nonaktifkan mode ujian & layar penuh
  isExamActive = false;
  if (typeof syncNativeExamBrowserState === 'function') syncNativeExamBrowserState(false);
  if (fullscreenWarningInterval) {
    clearInterval(fullscreenWarningInterval);
    fullscreenWarningInterval = null;
  }
  clearBlurGraceTimer();
  isFullscreenWarningActive = false;
  isViolationModalOpen = false;
  exitFullscreen();
  document.body.classList.remove('exam-active');

  document.getElementById('loading-overlay').classList.remove('d-none');
  document.querySelector('#loading-overlay h5').innerText = "Menyimpan & Mengkalkulasi Hasil Ujian...";

  try {
    // Pastikan sesi tidak baru saja direset oleh Pengawas sebelum submit nilai akhir
    if (typeof DB.getPesertaLiveState === 'function') {
      const live = await DB.getPesertaLiveState(studentProfile.id);
      if (live && live.status_ujian === 'Belum Ujian') {
        document.getElementById('loading-overlay').classList.add('d-none');
        isSubmittingFinal = false;
        await handleRemoteExamResetByAdmin();
        return;
      }
    }

    // 1. Force final batch sync jawaban ke server sebelum submit
    await syncAnswersBatchToServer(true);

    let correctCount = 0;
    let wrongCount = 0;

    allQuestions.forEach(s => {
      const userAns = savedAnswers[s.id];
      if (userAns && userAns.jawaban === s.jawaban_benar) {
        correctCount++;
      } else {
        wrongCount++;
      }
    });

    const divisor = allQuestions.length || totalSoalCount || 1;
    const finalScore = parseFloat(((correctCount / divisor) * 100).toFixed(2));
    const passStatus = 'Selesai';

    const duration = parseInt(document.getElementById('dash-duration')?.innerText, 10) || 60;
    const endMs = Date.now();
    const startMs = examTimerEndTimestamp ? (examTimerEndTimestamp - (duration * 60 * 1000)) : (endMs - (duration * 60 * 1000));
    const startStr = new Date(startMs).toISOString();
    const endStr = new Date(endMs).toISOString();

    const currentPaketId = currentActivePaket ? currentActivePaket.id : null;
    const pendingKey = `CBT_PENDING_HASIL_${studentProfile.id}`;
    try {
      localStorage.setItem(pendingKey, JSON.stringify({
        pesertaId: studentProfile.id,
        correctCount,
        wrongCount,
        finalScore,
        passStatus,
        startStr,
        endStr,
        paketId: currentPaketId
      }));
    } catch (e) {}

    // Coba kirim hasil hingga 3 kali jika jaringan sempat goyang atau kena rate-limit sesaat
    let lastInsertErr = null;
    let inserted = false;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        await DB.insertHasil(studentProfile.id, correctCount, wrongCount, finalScore, passStatus, startStr, endStr, currentPaketId);
        inserted = true;
        break;
      } catch (insErr) {
        lastInsertErr = insErr;
        if (attempt < 2) {
          await new Promise(r => setTimeout(r, 1200 * (attempt + 1)));
        }
      }
    }
    if (!inserted && lastInsertErr) {
      throw lastInsertErr;
    }

    await DB.updateStatusUjian(studentProfile.id, 'Sudah Ujian');

    localStorage.removeItem(pendingKey);
    localStorage.removeItem(`CBT_TIMER_END_${studentProfile.id}`);
    localStorage.removeItem(`CBT_IN_PROGRESS_PAKET_${studentProfile.id}`);
    const localKey = getLocalAnswerStorageKey();
    if (localKey) localStorage.removeItem(localKey);

    document.getElementById('loading-overlay').classList.add('d-none');

    const mapelName = currentActivePaket && currentActivePaket.nama_paket ? currentActivePaket.nama_paket : 'Ujian';

    Swal.fire({
      icon: 'success',
      title: 'Ujian Selesai!',
      html: `
        <div class="py-2 text-center">
          <p class="fs-5 mb-2">Selamat, Anda telah menyelesaikan ujian <strong>${escapeHtml(mapelName)}</strong>.</p>
          <p class="text-muted small mb-0">Seluruh jawaban Anda telah berhasil tersimpan di sistem. Terima kasih telah mengikuti ujian dengan tertib dan jujur.</p>
        </div>
      `,
      confirmButtonText: '<i class="bi bi-box-arrow-left me-2"></i>Kembali ke Login',
      confirmButtonColor: '#0d6efd',
      allowOutsideClick: false,
      allowEscapeKey: false
    }).then(() => {
      Auth.logout();
    });

  } catch (err) {
    document.getElementById('loading-overlay').classList.add('d-none');
    isSubmittingFinal = false;
    Swal.fire({
      icon: 'error',
      title: 'Pengiriman Nilai Tertunda',
      html: `${escapeHtml(err.message || 'Koneksi terputus saat mengirim nilai.')}<br><small class="text-muted">Jawaban Anda tetap tersimpan aman di perangkat. Pastikan internet aktif lalu tekan tombol di bawah.</small>`,
      confirmButtonText: '<i class="bi bi-arrow-repeat me-1"></i> Coba Kirim Ulang',
      confirmButtonColor: '#0d6efd',
      allowOutsideClick: false
    }).then((r) => {
      if (r.isConfirmed) {
        submitUjianFinal();
      }
    });
  }
}

// Bind methods
window.mulaiUjianCBT = mulaiUjianCBT;
window.cetakKartuPesertaPDF = cetakKartuPesertaPDF;
window.selectQuestion = selectQuestion;
window.prevSoal = prevSoal;
window.nextSoal = nextSoal;
window.selectOption = selectOption;
window.toggleRaguRagu = toggleRaguRagu;
window.confirmSelesaiUjian = confirmSelesaiUjian;
window.selectStudentAgama = selectStudentAgama;
window.switchActivePaketManually = switchActivePaketManually;

// -------------------------------------------------------------
// ANTI-CHEAT MECHANICS & FULLSCREEN DETECTION (3X PELANGGARAN -> TOKEN PEMBEBAS)
// -------------------------------------------------------------
const MAX_PELANGGARAN = 3;
let isExamActive = false;
let violationCount = 0;
let fullscreenWarningInterval = null;
let isFullscreenWarningActive = false;
let isViolationModalOpen = false;
let isTokenPembebasModalOpen = false;

// Pelindung Anti-Intip & Deteksi Kehilangan Fokus (Sidebar / Floating App / Split-Screen)
let lastViolationTimestamp = 0;
let blurGraceTimer = null;
let securityWatchdogInterval = null;

function clearBlurGraceTimer() {
  if (blurGraceTimer) {
    clearTimeout(blurGraceTimer);
    blurGraceTimer = null;
  }
}

// Helper: Deteksi apakah browser sedang berada dalam mode Layar Belah (Split Screen) atau Jendela Mengambang (Floating Window)
function isSplitScreenOrMultiWindow() {
  if (!window.screen) return false;

  const ua = navigator.userAgent || '';
  const isIPhone = /iPhone|iPod/i.test(ua);
  // iPhone TIDAK MEMILIKI fitur Split-Screen bawaan Apple iOS (fitur Split View hanya ada di iPadOS).
  // Bilah URL Safari di bagian bawah iPhone membuat hRatio sekitar 0.76 - 0.79 secara alami,
  // sehingga deteksi rasio split-screen tidak berlaku untuk iPhone (keamanan iPhone ditangani penuh via blur, visibility, & Guided Access).
  if (isIPhone) {
    return false;
  }

  const sW = window.screen.width || 0;
  const sH = window.screen.height || 0;
  if (!sW || !sH) return false;

  const wW = window.innerWidth || document.documentElement.clientWidth || 0;
  const wH = window.innerHeight || document.documentElement.clientHeight || 0;

  // 1. Orientasi Layar Portrait (Berdiri)
  if (sH >= sW) {
    const hRatio = wH / sH;
    const wRatio = wW / sW;
    // Pada Android / iPad / PC: jika tinggi < 75% atau lebar < 80%, pasti layar belah atau floating window!
    if (hRatio < 0.75 || wRatio < 0.80) {
      return true;
    }
  } else {
    // 2. Orientasi Layar Landscape (Mendatar)
    const wRatio = wW / sW;
    const hRatio = wH / sH;
    if (wRatio < 0.75 || hRatio < 0.75) {
      return true;
    }
  }

  return false;
}

function showSecurityBlackout(customReason = '', isSplitMode = false) {
  const shield = document.getElementById('security-blackout-shield');
  const isSplit = isSplitMode || isSplitScreenOrMultiWindow();

  if (shield) {
    shield.classList.remove('d-none');
    const badge = document.getElementById('security-blackout-badge');
    const title = document.getElementById('security-blackout-title');
    const desc = document.getElementById('security-blackout-desc');
    const splitAlert = document.getElementById('security-splitscreen-instruction');

    if (isSplit) {
      if (title) title.innerText = 'Layar Belah (Split Screen) Terdeteksi!';
      if (badge) badge.innerHTML = `<i class="bi bi-layout-split me-1"></i> Mode Layar Belah Dilarang!`;
      if (desc) desc.innerText = 'Portal ujian mendeteksi layar ponsel Anda sedang dibagi dengan aplikasi lain (seperti Gemini, Google, atau Catatan).';
      if (splitAlert) splitAlert.classList.remove('d-none');
    } else {
      if (title) title.innerText = 'Layar Ujian Disamarkan!';
      if (badge && customReason) {
        badge.innerHTML = `<i class="bi bi-exclamation-triangle-fill me-1"></i> ${escapeHtml(customReason)}`;
      }
      if (splitAlert) splitAlert.classList.add('d-none');
    }
  }
  const viewExam = document.getElementById('view-exam');
  if (viewExam) {
    viewExam.style.filter = 'blur(30px) grayscale(100%)';
    viewExam.style.pointerEvents = 'none';
  }
}

function hideSecurityBlackout() {
  const shield = document.getElementById('security-blackout-shield');
  if (shield) shield.classList.add('d-none');
  const viewExam = document.getElementById('view-exam');
  if (viewExam) {
    viewExam.style.filter = '';
    viewExam.style.pointerEvents = '';
  }
}

function verifyAndDismissSecurityBlackout() {
  if (!isExamActive) {
    hideSecurityBlackout();
    return;
  }

  // Cek apakah masih dalam mode split screen / multi-window
  if (isSplitScreenOrMultiWindow()) {
    showSecurityBlackout('Layar Belah Masih Aktif! Tutup aplikasi lain terlebih dahulu.', true);
    handleViolationRecorded('Mencoba melanjutkan ujian dalam mode Layar Belah (Split Screen). Tutup aplikasi lain terlebih dahulu!');
    return;
  }

  // Jika sudah satu layar penuh, buka penyamar dan masuk fullscreen
  hideSecurityBlackout();
  requestFullscreen();
  window.focus();

  // Verifikasi ulang setelah 400ms
  setTimeout(() => {
    if (!isExamActive || isTokenPembebasModalOpen) return;
    if (isSplitScreenOrMultiWindow()) {
      showSecurityBlackout('Layar Belah Masih Terdeteksi!', true);
    }
  }, 400);
}

function dismissSecurityBlackout() {
  verifyAndDismissSecurityBlackout();
}

function handleWindowBlurDetected() {
  if (!isExamActive || isTokenPembebasModalOpen || isViolationModalOpen) return;

  // 1. Langsung samarkan tampilan soal seketika (Anti-Intip 0 detik)
  //    Menutup celah: Gemini Assistant overlay yang dipanggil lewat tahan tombol Power / tombol Home tengah
  showSecurityBlackout('Terdeteksi Asisten AI / Jendela Mengambang / Aplikasi Lain');

  // 2. Beri jeda verifikasi singkat (600ms) agar glitch fokus / toast sistem sesaat tidak langsung menjadi false positive,
  //    sambil tetap menjaga layar blackout tertutup penuh sejak detik ke-0.
  if (blurGraceTimer) return;
  blurGraceTimer = setTimeout(() => {
    blurGraceTimer = null;
    if (!isExamActive || isTokenPembebasModalOpen || isViolationModalOpen) return;

    const stillBlurred = (typeof document.hasFocus === 'function' && !document.hasFocus()) ||
      document.visibilityState === 'hidden' ||
      isSplitScreenOrMultiWindow();

    if (stillBlurred) {
      handleViolationRecorded('Terdeteksi layar kehilangan fokus (Asisten AI, Jendela Mengambang, Notifikasi, atau Aplikasi Lain).');
    } else if (!isFullscreenWarningActive) {
      hideSecurityBlackout();
    }
  }, 600);
}

function handleWindowFocusGained() {
  clearBlurGraceTimer();
  if (!isExamActive) return;
  // PENTING: Jangan buka penyamar jika layar ponsel masih dalam kondisi split-screen!
  if (isSplitScreenOrMultiWindow()) {
    showSecurityBlackout('Mode Layar Belah Masih Aktif!', true);
    return;
  }
  // Jika tidak ada modal pelanggaran/token yang sedang terbuka, normalkan kembali tampilan
  if (!isViolationModalOpen && !isTokenPembebasModalOpen && !isFullscreenWarningActive) {
    hideSecurityBlackout();
  }
}

function handleViewportResizeSecurity() {
  if (!isExamActive || isTokenPembebasModalOpen) return;
  // Deteksi mode Layar Belah (Split Screen) di ponsel Android
  if (isSplitScreenOrMultiWindow()) {
    showSecurityBlackout('Terdeteksi Mode Layar Belah (Split Screen)', true);
    handleViolationRecorded('Terdeteksi mode Layar Belah (Split Screen). Ujian wajib dikerjakan dalam satu layar penuh.');
  }
}

/**
 * Hukuman Pelanggaran: Reset 3 butir jawaban terakhir yang telah dikerjakan peserta.
 * Dieksekusi otomatis ketika Token Pembebas dari Pengawas berhasil dimasukkan setelah ujian terkunci.
 * @param {number} count Jumlah butir jawaban yang direset (default: 3)
 * @returns {Promise<Array<{nomor: number, soalId: string}>>} Daftar soal yang direset
 */
async function resetPunishmentAnswers(count = 3) {
  if (!allQuestions || allQuestions.length === 0 || !savedAnswers) {
    return [];
  }

  // 1. Kumpulkan seluruh butir soal yang SUDAH dijawab (jawaban tidak null/kosong)
  const answeredList = [];
  allQuestions.forEach((q, idx) => {
    const ans = savedAnswers[q.id];
    if (ans && ans.jawaban !== null && ans.jawaban !== undefined && ans.jawaban !== '') {
      answeredList.push({
        soalId: q.id,
        nomor: idx + 1,
        answeredAt: ans.answered_at || ((idx + 1) * 1000)
      });
    }
  });

  if (answeredList.length === 0) {
    return [];
  }

  // 2. Urutkan dari yang paling baru dikerjakan (timestamp tertinggi)
  answeredList.sort((a, b) => b.answeredAt - a.answeredAt);

  // 3. Ambil maksimal 'count' soal (default 3 butir)
  const toReset = answeredList.slice(0, count);
  const resetIds = toReset.map(item => item.soalId);

  // 4. Hapus dari savedAnswers di memori
  resetIds.forEach(id => {
    delete savedAnswers[id];
  });

  // 5. Simpan ulang ke localStorage seketika
  saveAnswersToLocalStorage();

  // 6. Hapus dari database server (MySQL / Supabase / Mock)
  if (studentProfile && studentProfile.id) {
    try {
      if (typeof DB.deleteJawabanSoalIds === 'function') {
        await DB.deleteJawabanSoalIds(studentProfile.id, resetIds);
      }
    } catch (err) {
      console.warn("Gagal menghapus jawaban hukuman di server:", err);
    }
  }

  // 7. Render ulang navigasi grid soal
  renderQuestionNavGrid();

  // 8. Jika soal yang saat ini sedang aktif di layar termasuk yang direset, render ulang tampilan soal
  const currentSoal = allQuestions[currentIndex];
  if (currentSoal && resetIds.includes(currentSoal.id)) {
    renderQuestion();
  }

  return toReset;
}

function showTokenPembebasModal(onUnlockedCallback) {
  if (isTokenPembebasModalOpen) return;
  isTokenPembebasModalOpen = true;
  if (fullscreenWarningInterval) {
    clearInterval(fullscreenWarningInterval);
    fullscreenWarningInterval = null;
  }
  isFullscreenWarningActive = false;

  Swal.fire({
    icon: 'error',
    title: `Ujian Terkunci! (${violationCount || MAX_PELANGGARAN}x Pelanggaran)`,
    html: `
      <div class="text-center">
        <p class="mb-2">Anda telah melakukan <strong>${violationCount || MAX_PELANGGARAN} kali pelanggaran</strong> keamanan ujian (kelipatan ${MAX_PELANGGARAN}x pelanggaran).</p>
        <div class="alert alert-danger py-2 px-3 small fw-semibold mb-3">
          <i class="bi bi-shield-lock-fill me-1"></i> Untuk dapat melanjutkan pengerjaan ujian, silakan panggil <strong>Pengawas Ujian</strong> dan masukkan <strong>Token Pembebas</strong> di bawah ini.
        </div>
      </div>
    `,
    input: 'text',
    inputPlaceholder: 'Masukkan Token Pembebas...',
    inputAttributes: {
      autocapitalize: 'characters',
      autocomplete: 'off',
      style: 'text-align: center; font-weight: bold; font-size: 1.2rem; letter-spacing: 3px; text-transform: uppercase;'
    },
    showCancelButton: true,
    confirmButtonText: '<i class="bi bi-unlock-fill me-1"></i> Buka Kunci & Lanjutkan',
    confirmButtonColor: '#198754',
    cancelButtonText: '<i class="bi bi-box-arrow-left me-1"></i> Keluar (Logout)',
    cancelButtonColor: '#6c757d',
    allowOutsideClick: false,
    allowEscapeKey: false,
    showLoaderOnConfirm: true,
    preConfirm: async (tokenVal) => {
      if (!tokenVal || !tokenVal.trim()) {
        Swal.showValidationMessage('Token Pembebas wajib diisi!');
        return false;
      }
      try {
        await DB.unlockPesertaByToken(studentProfile.id, tokenVal);
        return true;
      } catch (err) {
        Swal.showValidationMessage(err.message || 'Token Pembebas salah atau tidak valid!');
        return false;
      }
    }
  }).then(async (result) => {
    isTokenPembebasModalOpen = false;
    if (result.isConfirmed) {
      if (studentProfile) {
        studentProfile.is_locked = false;
      }

      // Eksekusi hukuman: Reset 3 butir jawaban terakhir yang telah dijawab siswa
      const resetItems = await resetPunishmentAnswers(3);
      const resetNomors = resetItems.map(item => item.nomor).sort((a, b) => a - b);

      let punishmentHtml = '';
      if (resetNomors.length > 0) {
        punishmentHtml = `
          <div class="alert alert-danger text-start mt-3 mb-0 p-3 border-danger shadow-sm rounded-3">
            <div class="d-flex align-items-center mb-1">
              <i class="bi bi-exclamation-octagon-fill text-danger me-2 fs-5"></i>
              <strong class="text-danger">Sanksi Pengurangan Jawaban:</strong>
            </div>
            <p class="small mb-2">Sebagai hukuman atas akumulasi <strong>${violationCount}x pelanggaran keamanan</strong>, sistem telah <strong>mereset ${resetNomors.length} butir jawaban terakhir Anda</strong>:</p>
            <div class="badge bg-danger text-wrap text-start fs-6 py-2 px-3 w-100 mb-2">
              <i class="bi bi-arrow-counterclockwise me-1"></i> Jawaban Direset: <strong>Soal Nomor ${resetNomors.join(', ')}</strong>
            </div>
            <p class="small text-muted mb-0"><i class="bi bi-info-circle me-1"></i>Jawaban pada butir nomor tersebut telah dikosongkan. Silakan periksa kembali dan kerjakan dengan tertib!</p>
          </div>
        `;
      } else {
        punishmentHtml = `
          <div class="alert alert-warning text-start mt-3 mb-0 p-2">
            <small><i class="bi bi-info-circle me-1"></i>Catatan: Anda belum mengisi jawaban soal, sehingga tidak ada butir jawaban yang direset sebagai hukuman.</small>
          </div>
        `;
      }

      Swal.fire({
        icon: 'warning',
        title: 'Kunci Ujian Berhasil Dibuka!',
        html: `
          <div class="text-center">
            <p class="mb-1 text-success fw-bold"><i class="bi bi-check-circle-fill me-1"></i> Token Pembebas Valid!</p>
            <p class="text-muted small mb-0">Ujian telah dibuka kembali oleh Pengawas. (Total pelanggaran tercatat: <strong>${violationCount}x</strong>)</p>
            ${punishmentHtml}
          </div>
        `,
        confirmButtonText: '<i class="bi bi-pencil-square me-2"></i> Mengerti & Lanjutkan Ujian',
        confirmButtonColor: '#0d6efd',
        allowOutsideClick: false,
        allowEscapeKey: false
      }).then(() => {
        if (typeof onUnlockedCallback === 'function') {
          onUnlockedCallback();
        } else if (isExamActive) {
          requestFullscreen();
        }
      });
    } else if (result.dismiss === Swal.DismissReason.cancel) {
      Auth.logout();
    }
  });
}

function handleViolationRecorded(reasonText) {
  if (isTokenPembebasModalOpen || isViolationModalOpen) return;
  clearBlurGraceTimer();

  // Cegah duplikasi pencatatan pelanggaran beruntun dalam jeda 2.5 detik
  const now = Date.now();
  if (now - lastViolationTimestamp < 2500) {
    return;
  }
  lastViolationTimestamp = now;

  // Pastikan penyamar layar aktif selama dialog peringatan berlangsung
  showSecurityBlackout(reasonText, isSplitScreenOrMultiWindow());

  violationCount++;
  if (studentProfile) {
    studentProfile.pelanggaran = violationCount;
    if (studentProfile.id) {
      DB.incrementPelanggaran(studentProfile.id).catch(e => console.error("Gagal catat pelanggaran:", e));
    }
  }

  if (violationCount > 0 && violationCount % MAX_PELANGGARAN === 0) {
    if (studentProfile) studentProfile.is_locked = true;
    showTokenPembebasModal(() => {
      if (isSplitScreenOrMultiWindow()) {
        showSecurityBlackout('Tutup layar belah untuk melanjutkan ujian.', true);
      } else {
        hideSecurityBlackout();
        requestFullscreen();
        window.focus();
      }
    });
    return;
  }

  const sisa = MAX_PELANGGARAN - (violationCount % MAX_PELANGGARAN);
  const nextLockAt = violationCount + sisa;
  isViolationModalOpen = true;
  Swal.fire({
    icon: 'warning',
    title: `Pelanggaran Ke-${violationCount} Tercatat!`,
    html: `
      <p class="fw-semibold text-danger mb-2">${escapeHtml(reasonText)}</p>
      <div class="alert alert-warning mb-2 py-2 fw-semibold">
        <i class="bi bi-exclamation-triangle-fill me-1"></i> Total Pelanggaran: <strong>${violationCount} kali</strong> (Sisa toleransi sebelum terkunci: ${sisa}x lagi)
      </div>
      <p class="small text-danger fw-semibold mb-1">Peringatan: Pada pelanggaran ke-${nextLockAt} (kelipatan 3), ujian akan otomatis terkunci dan wajib meminta Token Pembebas dari Pengawas!</p>
      <p class="small text-muted mb-0">Klik tombol di bawah untuk melanjutkan ujian dalam mode layar penuh.</p>
    `,
    confirmButtonText: '<i class="bi bi-arrows-fullscreen me-2"></i>Kembali & Lanjutkan Ujian',
    confirmButtonColor: '#0d6efd',
    allowOutsideClick: false,
    allowEscapeKey: false
  }).then(() => {
    isViolationModalOpen = false;
    isFullscreenWarningActive = false;
    // PENTING: Jika siswa masih dalam mode split-screen, jangan buka penyamar! Tetapkan penyamar terkunci!
    if (isSplitScreenOrMultiWindow()) {
      showSecurityBlackout('Tutup Layar Belah Terlebih Dahulu!', true);
    } else {
      hideSecurityBlackout();
      requestFullscreen();
      window.focus();
    }
  });
}

function isInsideNativeExamBrowser() {
  try {
    if (window.AndroidExamBrowser && typeof window.AndroidExamBrowser.isExamBrowser === 'function') {
      return Boolean(window.AndroidExamBrowser.isExamBrowser());
    }
  } catch (e) {}
  return false;
}

function syncNativeExamBrowserState(active) {
  try {
    if (window.AndroidExamBrowser && typeof window.AndroidExamBrowser.setExamActive === 'function') {
      window.AndroidExamBrowser.setExamActive(Boolean(active));
    }
  } catch (e) {}
}

function syncNativeExamBrowserExitPin(settings) {
  try {
    const pin = settings && settings.exambrowser_pin ? String(settings.exambrowser_pin).trim() : '';
    if (pin && window.AndroidExamBrowser && typeof window.AndroidExamBrowser.setExitPin === 'function') {
      window.AndroidExamBrowser.setExitPin(pin);
    }
  } catch (e) {}
}

function isFullscreenSupported() {
  // Di dalam ExamBrowser Android, layar penuh & penguncian dikelola langsung secara native oleh OS
  if (isInsideNativeExamBrowser()) {
    return false;
  }
  const elem = document.documentElement;
  return Boolean(
    elem.requestFullscreen ||
    elem.webkitRequestFullscreen ||
    elem.mozRequestFullScreen ||
    elem.msRequestFullscreen
  );
}

function checkIsFullscreen() {
  return Boolean(
    document.fullscreenElement ||
    document.webkitFullscreenElement ||
    document.mozFullScreenElement ||
    document.msFullscreenElement
  );
}

function requestFullscreen() {
  if (isInsideNativeExamBrowser()) return;
  const elem = document.documentElement;
  try {
    if (elem.requestFullscreen) {
      return elem.requestFullscreen().catch(() => {});
    } else if (elem.webkitRequestFullscreen) {
      return elem.webkitRequestFullscreen();
    } else if (elem.mozRequestFullScreen) {
      return elem.mozRequestFullScreen();
    } else if (elem.msRequestFullscreen) {
      return elem.msRequestFullscreen();
    }
  } catch (err) {
    console.warn("Fullscreen request error:", err);
  }
}

function exitFullscreen() {
  if (!checkIsFullscreen()) return;
  try {
    if (document.exitFullscreen) {
      return document.exitFullscreen().catch(() => {});
    } else if (document.webkitExitFullscreen) {
      return document.webkitExitFullscreen();
    } else if (document.mozCancelFullScreen) {
      return document.mozCancelFullScreen();
    } else if (document.msExitFullscreen) {
      return document.msExitFullscreen();
    }
  } catch (err) {
    console.warn("Fullscreen exit error:", err);
  }
}

function handleFullscreenChange() {
  if (!isExamActive || !isFullscreenSupported() || isTokenPembebasModalOpen) return;

  const isFs = checkIsFullscreen();

  // Jika siswa kembali ke layar penuh
  if (isFs) {
    if (isFullscreenWarningActive) {
      isFullscreenWarningActive = false;
      isViolationModalOpen = false;
      Swal.close();
      hideSecurityBlackout();
    }
    return;
  }

  // Jika keluar dari layar penuh saat ujian aktif:
  // LANGSUNG PELANGGARAN TANPA AMPUN (0 DETIK, TANPA TOLERANSI HITUNGAN 10 DETIK)
  if (!isFs && !isFullscreenWarningActive && !isViolationModalOpen) {
    showSecurityBlackout('Keluar dari Mode Layar Penuh');
    handleViolationRecorded('Terdeteksi keluar dari mode Layar Penuh (Fullscreen). Ujian wajib dikerjakan dalam mode satu layar penuh!');
  }
}

function initAntiCheat() {
  // Cegah klik kanan
  document.addEventListener('contextmenu', e => {
    if (isExamActive) e.preventDefault();
  });
  
  // Cegah copy paste & drag teks
  ['copy', 'cut', 'paste', 'selectstart', 'dragstart'].forEach(evt => {
    document.addEventListener(evt, e => {
      if (isExamActive) e.preventDefault();
    });
  });

  // Cegah shortcut F12, Ctrl+Shift+I/J/C, Ctrl+U/P/S, PrintScreen (case-insensitive)
  document.addEventListener('keydown', e => {
    if (isExamActive) {
      const keyLower = (e.key || '').toLowerCase();
      if (
        e.key === 'F12' || 
        e.key === 'PrintScreen' ||
        (e.ctrlKey && e.shiftKey && (keyLower === 'i' || keyLower === 'j' || keyLower === 'c')) || 
        (e.ctrlKey && (keyLower === 'u' || keyLower === 'p' || keyLower === 's'))
      ) {
        e.preventDefault();
      }
    }
  });

  // Deteksi keluar layar penuh (Fullscreen Exit Detection)
  ['fullscreenchange', 'webkitfullscreenchange', 'mozfullscreenchange', 'MSFullscreenChange'].forEach(evt => {
    document.addEventListener(evt, handleFullscreenChange);
  });

  // Deteksi pindah tab atau aplikasi diminimize
  document.addEventListener('visibilitychange', () => {
    if (isExamActive && document.visibilityState === 'hidden' && !isTokenPembebasModalOpen) {
      clearBlurGraceTimer();
      // Jika countdown keluar fullscreen sedang berjalan, bersihkan agar tidak dobel penalti
      if (fullscreenWarningInterval) {
        clearInterval(fullscreenWarningInterval);
        fullscreenWarningInterval = null;
      }
      isFullscreenWarningActive = false;
      showSecurityBlackout('Berpindah Tab atau Aplikasi');
      handleViolationRecorded('Anda terdeteksi berpindah tab atau aplikasi. Aktivitas ini dicatat oleh sistem keamanan.');
    }
  });

  // 1. Deteksi kehilangan fokus jendela (Jendela Mengambang / Floating App, Sidebar Pintar, Notifikasi)
  window.addEventListener('blur', handleWindowBlurDetected);
  window.addEventListener('focus', handleWindowFocusGained);

  // 2. Deteksi perubahan viewport (Mode Split Screen / Layar Belah)
  window.addEventListener('resize', handleViewportResizeSecurity);

  // 3. Watchdog pengawas independen (cek berkala setiap 1000ms saat ujian aktif)
  if (securityWatchdogInterval) clearInterval(securityWatchdogInterval);
  securityWatchdogInterval = setInterval(() => {
    if (!isExamActive || isTokenPembebasModalOpen) return;

    // Prioritas Utama: Cek apakah berada dalam mode Layar Belah (Split Screen) atau Floating Window
    if (isSplitScreenOrMultiWindow()) {
      showSecurityBlackout('Terdeteksi Mode Layar Belah (Split Screen)', true);
      if (!isViolationModalOpen && !isFullscreenWarningActive) {
        handleViolationRecorded('Terdeteksi mode Layar Belah (Split Screen). Ujian wajib dikerjakan dalam satu layar penuh.');
      }
      return;
    }

    if (isViolationModalOpen || isFullscreenWarningActive) return;

    // Cek fokus dokumen (menutup celah: Gemini Assistant overlay yang dipanggil lewat tombol Power / Home)
    if (typeof document.hasFocus === 'function' && !document.hasFocus()) {
      handleWindowBlurDetected();
      return;
    }

    // Cek status fullscreen
    if (isFullscreenSupported() && !checkIsFullscreen()) {
      handleFullscreenChange();
    }
  }, 1000);
}

// Inisialisasi listener keamanan
document.addEventListener("DOMContentLoaded", () => {
  initAntiCheat();
});

window.verifyAndDismissSecurityBlackout = verifyAndDismissSecurityBlackout;
window.dismissSecurityBlackout = verifyAndDismissSecurityBlackout;

function escapeHtml(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}
