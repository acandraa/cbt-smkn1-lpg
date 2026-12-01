package sch.id.smkn1lempuing.exambrowser

object ExamConfig {
    // URL utama portal CBT yang akan dimuat di dalam ExamBrowser
    const val START_URL = "https://acandraa.github.io/cbt-smkn1-lpg/index.html"

    // Host dan prefix path yang diizinkan untuk navigasi utama WebView
    const val ALLOWED_HOST = "acandraa.github.io"
    const val ALLOWED_PATH_PREFIX = "/cbt-smkn1-lpg"

    // PIN Pengawas untuk keluar paksa saat ujian sedang aktif (ubah sebelum distribusi resmi)
    const val PROCTOR_EXIT_PIN = "123456"

    // Penanda User-Agent khusus agar portal web dapat mengenali ExamBrowser resmi
    const val USER_AGENT_TAG = "SMKN1LpgExamBrowser/1.0"

    // Interval watchdog keamanan native (milidetik)
    const val WATCHDOG_INTERVAL_MS = 1500L
}
