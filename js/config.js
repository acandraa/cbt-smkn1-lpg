// Default Configuration File for CBT SMK Negeri 1 Lempuing
// Mendukung Mode Dual-Engine (PHP + MySQL atau Supabase Cloud)
// Mendukung Multi-Shard Supabase hingga 5 Akun / Proyek

// =====================================================================
// 1. PILIH MODE BACKEND / DATABASE
// ---------------------------------------------------------------------
//  "auto"     : Otomatis mendeteksi:
//               - Jika di GitHub Pages (github.io) -> otomatis "supabase"
//               - Jika di Laragon / cPanel (ada PHP) -> otomatis "php"
//  "supabase" : Paksa gunakan Cloud Supabase (Multi-Account / Shard)
//  "php"      : Paksa gunakan PHP + MySQL lokal / hosting
//  "local"    : Mode Demo Offline (localStorage browser)
// =====================================================================
window.CBT_BACKEND = "auto";

// Lokasi endpoint API PHP (relatif terhadap file HTML)
window.CBT_PHP_API_URL = "api/index.php";

// =====================================================================
// 2. KONFIGURASI MULTI-SHARD SUPABASE (HINGGA 5 AKUN / PROJECT)
// ---------------------------------------------------------------------
// Untuk menampung 700 peserta secara serentak tanpa terkena limit Free Tier,
// bagi data peserta ke 5 akun / project Supabase (misal ~140 siswa per akun).
// 
// Sistem CBT ini memiliki fitur "Auto-Routing":
// Saat siswa login, sistem akan mencari akun siswa di ke-5 server secara
// simultan dalam hitungan milidetik. Siswa langsung terhubung ke server miliknya!
// 
// Isi URL dan Anon Public Key dari masing-masing project Supabase Anda:
// (Project Settings -> API -> Project URL & Project API Keys 'anon' 'public')
// =====================================================================
window.CBT_SUPABASE_SHARDS = [
  {
    id: 1,
    name: "Server 1 (TKJ / Sesi 1)",
    url: "https://hgfymasbiderbtwjwjyd.supabase.co/",
    key: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhnZnltYXNiaWRlcmJ0d2p3anlkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYzMzg0OTEsImV4cCI6MjExMTkxNDQ5MX0.Fa_3jkRee_fFMwYJtIoqocRuhi3uOSqy2gJHiBuXMaM"
  },
  {
    id: 2,
    name: "Server 2 (ATP / Sesi 2)",
    url: "https://pyownqfyazjrklrtdmxe.supabase.co/",
    key: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InB5b3ducWZ5YXpqcmtscnRkbXhlIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYzNDI5MDYsImV4cCI6MjExMTkxODkwNn0.1RXyt6TPKE7myPk37cK-l79sncJlucHllDAji4TL_ic"
  },
  {
    id: 3,
    name: "Server 3 (TKRO / Sesi 3)",
    url: "https://lxdszndpsueplxpnbpho.supabase.co/",
    key: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imx4ZHN6bmRwc3VlcGx4cG5icGhvIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYzNDc4OTcsImV4cCI6MjExMTkyMzg5N30.7U1LGzPKnPGadk0AZxJQTeC0n3EPZMj3tRDOWkG9n94"
  },
  {
    id: 4,
    name: "Server 4 (TBSM / Sesi 4)",
    url: "https://ggzjosnoswjzkqrhqexk.supabase.co/",
    key: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imdnempvc25vc3dqemtxcmhxZXhrIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYzNTg2MDEsImV4cCI6MjExMTkzNDYwMX0.n6ROV7l7R006sY7l5L5-HHMe89eoRYg98c8Wc2VHkAc"
  },
  {
    id: 5,
    name: "Server 5 (Akuntansi / Sesi 5)",
    url: "https://jejrrofvaqultwehtbql.supabase.co/",
    key: "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImplanJyb2Z2YXF1bHR3ZWh0YnFsIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYzNjA0MzEsImV4cCI6MjExMTkzNjQzMX0.v6KnwUn31h_MvkssAy3zgkW2tP6UluRiar2SpxKR0pA"
  }
];

// Fallback jika CBT_SUPABASE_SHARDS di atas tidak diisi
window.CBT_DEFAULT_SUPABASE_URL = "https://jejrrofvaqultwehtbql.supabase.co/";
window.CBT_DEFAULT_SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImplanJyb2Z2YXF1bHR3ZWh0YnFsIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTYzNjA0MzEsImV4cCI6MjExMTkzNjQzMX0.v6KnwUn31h_MvkssAy3zgkW2tP6UluRiar2SpxKR0pA";

// =====================================================================
// 3. KEAMANAN EXAMBROWSER ANDROID (DEFAULT SAAT BELUM DIATUR DARI ADMIN)
// ---------------------------------------------------------------------
// Nilai default awal sebelum Admin menyimpan pengaturan di Panel Admin.
// Admin dapat langsung Buka/Tutup link siswa & atur Wajib ExamBrowser
// dari menu Pengaturan di admin.html kapan saja tanpa ubah kode ini.
// =====================================================================
window.CBT_REQUIRE_EXAMBROWSER = false;
