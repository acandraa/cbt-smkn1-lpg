package sch.id.smkn1lempuing.exambrowser

import android.annotation.SuppressLint
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.text.InputType
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.webkit.CookieManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.TextView
import android.widget.Toast
import androidx.activity.OnBackPressedCallback
import androidx.appcompat.app.AlertDialog
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var progressBar: ProgressBar
    private lateinit var securityBadge: TextView
    private lateinit var btnReload: Button
    private lateinit var btnExit: Button

    private lateinit var blockerOverlay: LinearLayout
    private lateinit var tvBlockerTitle: TextView
    private lateinit var tvBlockerReason: TextView
    private lateinit var tvBlockerDetails: TextView
    private lateinit var btnActivateLock: Button
    private lateinit var btnOpenSettings: Button
    private lateinit var btnBlockerRetry: Button

    private val watchdogHandler = Handler(Looper.getMainLooper())
    private var isExamActiveInWeb = false
    private var isSystemDialogShowing = false
    private var leftAppDuringExam = false
    private var wasLockedByViolation = false
    private var hasLoadedStartUrl = false
    private var settingsTargetAction = Settings.ACTION_ACCESSIBILITY_SETTINGS
    private var lastObscuredTouchReportedAt = 0L
    private var lastUnpinnedViolationReportedAt = 0L

    private val watchdogRunnable = object : Runnable {
        override fun run() {
            runSecurityChecks(fromTouch = false)
            watchdogHandler.postDelayed(this, ExamConfig.WATCHDOG_INTERVAL_MS)
        }
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        // 1. Blokir Screenshot & Screen Recording di level OS sejak sebelum render UI
        window.setFlags(
            WindowManager.LayoutParams.FLAG_SECURE,
            WindowManager.LayoutParams.FLAG_SECURE
        )
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        // 2. Android 12+ (API 31): Sembunyikan jendela overlay / floating app non-sistem
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            try {
                window.setHideOverlayWindows(true)
            } catch (_: Exception) {
            }
        }

        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        enableImmersiveMode()
        bindViews()
        setupWebView()
        setupTopBarActions()
        setupBackNavigation()

        if (runSecurityChecks(fromTouch = false)) {
            loadPortal()
        } else {
            attemptAutoLockTask(force = true)
        }
    }

    private fun bindViews() {
        webView = findViewById(R.id.exam_webview)
        progressBar = findViewById(R.id.web_progress)
        securityBadge = findViewById(R.id.tv_security_badge)
        btnReload = findViewById(R.id.btn_reload)
        btnExit = findViewById(R.id.btn_exit)

        blockerOverlay = findViewById(R.id.security_blocker_overlay)
        tvBlockerTitle = findViewById(R.id.tv_blocker_title)
        tvBlockerReason = findViewById(R.id.tv_blocker_reason)
        tvBlockerDetails = findViewById(R.id.tv_blocker_details)
        btnActivateLock = findViewById(R.id.btn_activate_lock)
        btnOpenSettings = findViewById(R.id.btn_open_settings)
        btnBlockerRetry = findViewById(R.id.btn_blocker_retry)

        btnActivateLock.setOnClickListener {
            attemptAutoLockTask(force = true)
        }

        btnOpenSettings.setOnClickListener {
            isSystemDialogShowing = true
            try {
                startActivity(Intent(settingsTargetAction))
            } catch (_: Exception) {
                try {
                    startActivity(Intent(Settings.ACTION_SETTINGS))
                } catch (_: Exception) {
                    Toast.makeText(this, "Buka Pengaturan perangkat secara manual.", Toast.LENGTH_LONG).show()
                }
            }
        }

        btnBlockerRetry.setOnClickListener {
            wasLockedByViolation = false
            if (runSecurityChecks(fromTouch = false)) {
                hideBlocker()
                if (!hasLoadedStartUrl) {
                    loadPortal()
                }
            }
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun setupWebView() {
        WebView.setWebContentsDebuggingEnabled(false)

        webView.filterTouchesWhenObscured = true
        webView.isLongClickable = false
        webView.setOnLongClickListener { true }
        webView.isHapticFeedbackEnabled = false

        val settings = webView.settings
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.databaseEnabled = true
        settings.cacheMode = WebSettings.LOAD_NO_CACHE
        webView.clearCache(true)
        settings.useWideViewPort = true
        settings.loadWithOverviewMode = true
        settings.setSupportZoom(false)
        settings.builtInZoomControls = false
        settings.displayZoomControls = false
        settings.allowFileAccess = false
        settings.allowContentAccess = false
        settings.setSupportMultipleWindows(false)
        settings.javaScriptCanOpenWindowsAutomatically = false
        settings.mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
        settings.userAgentString = "${settings.userAgentString} ${ExamConfig.USER_AGENT_TAG}"

        CookieManager.getInstance().setAcceptCookie(true)
        CookieManager.getInstance().setAcceptThirdPartyCookies(webView, true)

        webView.addJavascriptInterface(ExamJsBridge(), "AndroidExamBrowser")

        webView.webChromeClient = object : WebChromeClient() {
            override fun onProgressChanged(view: WebView?, newProgress: Int) {
                if (newProgress in 1..99) {
                    progressBar.visibility = View.VISIBLE
                    progressBar.progress = newProgress
                } else {
                    progressBar.visibility = View.GONE
                }
            }
        }

        webView.webViewClient = object : WebViewClient() {
            override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
                val uri = request?.url ?: return true
                return !isAllowedMainNavigation(uri)
            }

            override fun onPageStarted(view: WebView?, url: String?, favicon: Bitmap?) {
                super.onPageStarted(view, url, favicon)
                updateSecurityBadge()
            }

            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                syncExamStateFromPage()
            }
        }

        webView.setDownloadListener { url, _, _, mimeType, _ ->
            if (url != null && url.startsWith("blob:")) {
                Toast.makeText(
                    this,
                    "Unduhan file ($mimeType) tidak tersedia di mode terkunci ExamBrowser.",
                    Toast.LENGTH_SHORT
                ).show()
            }
        }
    }

    private fun isAllowedMainNavigation(uri: Uri): Boolean {
        val scheme = uri.scheme?.lowercase() ?: return false
        if (scheme != "https") {
            Toast.makeText(this, "Tautan eksternal diblokir oleh ExamBrowser.", Toast.LENGTH_SHORT).show()
            return false
        }
        val host = uri.host?.lowercase() ?: return false
        val path = uri.path ?: "/"
        val allowed = host == ExamConfig.ALLOWED_HOST && path.startsWith(ExamConfig.ALLOWED_PATH_PREFIX)
        if (!allowed) {
            Toast.makeText(this, "Akses ke $host diblokir selama ujian.", Toast.LENGTH_SHORT).show()
        }
        return allowed
    }

    private fun loadPortal() {
        if (!SecurityHelper.isNetworkAvailable(this)) {
            showBlocker(
                title = "Tidak Ada Koneksi Internet",
                reason = "Aktifkan Wi-Fi atau Data Seluler terlebih dahulu sebelum membuka portal CBT.",
                details = null,
                showAccessibilityButton = false
            )
            return
        }
        hasLoadedStartUrl = true
        webView.loadUrl(ExamConfig.START_URL)
    }

    private var hasAttemptedAutoPin = false

    private fun setupTopBarActions() {
        btnReload.setOnClickListener {
            syncExamStateFromPage()
            if (isExamActiveInWeb) {
                isSystemDialogShowing = true
                AlertDialog.Builder(this)
                    .setTitle("Muat Ulang Halaman?")
                    .setMessage("Ujian sedang aktif. Gunakan muat ulang hanya jika halaman macet.")
                    .setPositiveButton("Muat Ulang") { _, _ ->
                        webView.reload()
                    }
                    .setNegativeButton("Batal", null)
                    .setOnDismissListener { isSystemDialogShowing = false }
                    .show()
            } else {
                if (webView.url.isNullOrBlank()) loadPortal() else webView.reload()
            }
        }

        btnExit.setOnClickListener {
            promptExitApp()
        }
    }

    private fun setupBackNavigation() {
        onBackPressedDispatcher.addCallback(this, object : OnBackPressedCallback(true) {
            override fun handleOnBackPressed() {
                if (blockerOverlay.visibility == View.VISIBLE) {
                    promptExitApp()
                    return
                }
                if (!isExamActiveInWeb && webView.canGoBack()) {
                    val backItem = webView.copyBackForwardList().getItemAtIndex(
                        webView.copyBackForwardList().currentIndex - 1
                    )
                    val backUri = backItem?.url?.let { Uri.parse(it) }
                    if (backUri != null && isAllowedMainNavigation(backUri)) {
                        webView.goBack()
                        return
                    }
                }
                promptExitApp()
            }
        })
    }

    private fun attemptAutoLockTask(force: Boolean = false) {
        if (SecurityHelper.isScreenPinned(this)) {
            updateSecurityBadge()
            return
        }
        if (hasAttemptedAutoPin && !force) return
        hasAttemptedAutoPin = true

        watchdogHandler.postDelayed({
            if (isFinishing || isDestroyed || SecurityHelper.isScreenPinned(this)) return@postDelayed
            try {
                isSystemDialogShowing = true
                startLockTask()
            } catch (_: Exception) {
            } finally {
                watchdogHandler.postDelayed({
                    isSystemDialogShowing = false
                    updateSecurityBadge()
                }, 1500L)
            }
        }, 450L)
    }

    private fun getActiveExitPin(): String {
        val prefs = getSharedPreferences("exambrowser_prefs", MODE_PRIVATE)
        val saved = prefs.getString("exit_pin", null)?.trim()
        return if (!saved.isNullOrBlank()) saved else ExamConfig.PROCTOR_EXIT_PIN
    }

    private fun saveActiveExitPin(pin: String) {
        val clean = pin.trim()
        if (clean.length in 4..12) {
            getSharedPreferences("exambrowser_prefs", MODE_PRIVATE)
                .edit()
                .putString("exit_pin", clean)
                .apply()
        }
    }

    private fun promptExitApp() {
        syncExamStateFromPage()
        isSystemDialogShowing = true

        val pinInput = EditText(this).apply {
            hint = "Masukkan PIN Pengawas"
            inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
            setPadding(48, 32, 48, 32)
        }

        AlertDialog.Builder(this)
            .setTitle("Keluar ExamBrowser")
            .setMessage("Aplikasi dalam mode terkunci. Masukkan PIN untuk keluar:")
            .setView(pinInput)
            .setCancelable(false)
            .setPositiveButton("Verifikasi & Keluar") { _, _ ->
                val entered = pinInput.text?.toString()?.trim().orEmpty()
                if (entered == getActiveExitPin()) {
                    finishAndRemoveTaskSafely()
                } else {
                    Toast.makeText(this, "PIN salah! Tetap berada di ExamBrowser.", Toast.LENGTH_SHORT).show()
                }
            }
            .setNegativeButton("Batal", null)
            .setOnDismissListener { isSystemDialogShowing = false }
            .show()
    }

    private fun finishAndRemoveTaskSafely() {
        try {
            if (SecurityHelper.isScreenPinned(this)) {
                stopLockTask()
            }
        } catch (_: Exception) {
        }
        finishAndRemoveTask()
    }

    override fun dispatchTouchEvent(ev: MotionEvent): Boolean {
        // Deteksi sentuhan saat ada jendela floating/overlay di atas layar ExamBrowser
        if (SecurityHelper.isTouchObscured(ev)) {
            val now = System.currentTimeMillis()
            if (now - lastObscuredTouchReportedAt > 2000L) {
                lastObscuredTouchReportedAt = now
                wasLockedByViolation = true
                showBlocker(
                    title = "Aplikasi Floating / Overlay Terdeteksi!",
                    reason = "Tutup seluruh aplikasi mengambang (floating window, asisten layar, chat bubble, atau filter layar) untuk melanjutkan ujian.",
                    details = null,
                    showAccessibilityButton = false
                )
                notifyWebSecurityViolation("Terdeteksi jendela floating/overlay menutupi layar ExamBrowser.")
            }
            return true
        }
        return super.dispatchTouchEvent(ev)
    }

    override fun onWindowFocusChanged(hasFocus: Boolean) {
        super.onWindowFocusChanged(hasFocus)
        if (hasFocus) {
            isSystemDialogShowing = false
            enableImmersiveMode()
            if (runSecurityChecks(fromTouch = false) && !wasLockedByViolation) {
                hideBlocker()
                if (!hasLoadedStartUrl) {
                    loadPortal()
                }
            }
        } else if (!isSystemDialogShowing) {
            wasLockedByViolation = true
            showBlocker(
                title = "Fokus Layar Terputus!",
                reason = "Terdeteksi aplikasi lain, asisten AI, panel samping, atau notifikasi interaktif mengambil fokus layar.",
                details = null,
                showAccessibilityButton = false
            )
            notifyWebSecurityViolation("ExamBrowser kehilangan fokus (kemungkinan Asisten AI / Floating App / Panel Samping).")
        }
    }

    override fun onUserLeaveHint() {
        super.onUserLeaveHint()
        if (!isSystemDialogShowing) {
            leftAppDuringExam = true
            wasLockedByViolation = true
            showBlocker(
                title = "Terdeteksi Meninggalkan ExamBrowser!",
                reason = "Siswa dilarang berpindah ke aplikasi lain atau menekan tombol Home/Recent Apps selama ujian berlangsung.",
                details = null,
                showAccessibilityButton = false
            )
            notifyWebSecurityViolation("Terdeteksi perpindahan aplikasi (keluar dari ExamBrowser).")
        }
    }

    override fun onResume() {
        super.onResume()
        isSystemDialogShowing = false
        enableImmersiveMode()
        watchdogHandler.post(watchdogRunnable)

        val safe = runSecurityChecks(fromTouch = false)
        if (safe && leftAppDuringExam) {
            leftAppDuringExam = false
            showBlocker(
                title = "Anda Sempat Keluar dari ExamBrowser!",
                reason = "Aktivitas perpindahan aplikasi telah dicatat. Ketuk tombol di bawah untuk kembali ke lembar ujian.",
                details = null,
                showAccessibilityButton = false
            )
        }
        updateSecurityBadge()
    }

    override fun onPause() {
        watchdogHandler.removeCallbacks(watchdogRunnable)
        super.onPause()
    }

    private fun runSecurityChecks(fromTouch: Boolean): Boolean {
        if (SecurityHelper.isMultiWindowOrPip(this)) {
            showBlocker(
                title = "Mode Layar Belah Dilarang!",
                reason = "ExamBrowser wajib dijalankan dalam satu layar penuh (tutup mode Split Screen / Floating Window).",
                details = null,
                showAccessibilityButton = false
            )
            notifyWebSecurityViolation("Terdeteksi mode Split Screen / Multi-Window pada ExamBrowser.")
            return false
        }

        val accCheck = SecurityHelper.checkEnabledAccessibilityServices(this)
        if (accCheck.hasActiveServices) {
            val detailList = accCheck.serviceNames.joinToString("\n• ", prefix = "Layanan Aksesibilitas aktif:\n• ")
            showBlocker(
                title = "Accessibility Service Terdeteksi!",
                reason = "Matikan seluruh layanan Aksesibilitas (seperti Auto-Clicker, Pembaca Layar, atau layanan aplikasi pihak ketiga) sebelum memulai atau melanjutkan ujian.",
                details = detailList,
                showAccessibilityButton = true,
                settingsAction = Settings.ACTION_ACCESSIBILITY_SETTINGS,
                settingsLabel = "Buka Pengaturan Aksesibilitas"
            )
            if (!fromTouch) {
                notifyWebSecurityViolation("Terdeteksi Accessibility Service aktif: ${accCheck.serviceNames.joinToString(", ")}")
            }
            return false
        }

        if (!SecurityHelper.isScreenPinned(this)) {
            updateSecurityBadge()
            showBlocker(
                title = "Layar Terkunci Wajib Diaktifkan!",
                reason = "Peserta wajib menggunakan mode Layar Terkunci (Screen Pinning). Jika masih status 'Belum Terkunci', ujian tidak dapat dibuka.",
                details = "1. Ketuk tombol 'Aktifkan Layar Terkunci' lalu pilih Ya / Mengerti / Sematkan.\n2. Jika pop-up tidak muncul, ketuk 'Pengaturan Keamanan HP' dan aktifkan fitur Sematkan Aplikasi (App Pinning).",
                showAccessibilityButton = true,
                showActivateLockButton = true,
                settingsAction = Settings.ACTION_SECURITY_SETTINGS,
                settingsLabel = "Pengaturan Keamanan HP"
            )
            val now = System.currentTimeMillis()
            if (isExamActiveInWeb && now - lastUnpinnedViolationReportedAt > 3000L) {
                lastUnpinnedViolationReportedAt = now
                notifyWebSecurityViolation("Mode Layar Terkunci (Screen Pinning) dilepas saat ujian aktif.")
            }
            return false
        }

        updateSecurityBadge()
        if (!wasLockedByViolation) {
            hideBlocker()
            if (!hasLoadedStartUrl) {
                loadPortal()
            }
        }
        return true
    }

    private fun showBlocker(
        title: String,
        reason: String,
        details: String?,
        showAccessibilityButton: Boolean,
        showActivateLockButton: Boolean = false,
        settingsAction: String = Settings.ACTION_ACCESSIBILITY_SETTINGS,
        settingsLabel: String = "Buka Pengaturan Aksesibilitas"
    ) {
        tvBlockerTitle.text = title
        tvBlockerReason.text = reason
        if (!details.isNullOrBlank()) {
            tvBlockerDetails.text = details
            tvBlockerDetails.visibility = View.VISIBLE
        } else {
            tvBlockerDetails.visibility = View.GONE
        }
        btnActivateLock.visibility = if (showActivateLockButton) View.VISIBLE else View.GONE
        settingsTargetAction = settingsAction
        btnOpenSettings.text = settingsLabel
        btnOpenSettings.visibility = if (showAccessibilityButton) View.VISIBLE else View.GONE
        blockerOverlay.visibility = View.VISIBLE
    }

    private fun hideBlocker() {
        blockerOverlay.visibility = View.GONE
    }

    private fun updateSecurityBadge() {
        val pinned = SecurityHelper.isScreenPinned(this)
        securityBadge.text = if (pinned) getString(R.string.status_locked) else getString(R.string.status_secure)
        securityBadge.setBackgroundColor(
            ContextCompat.getColor(this, if (pinned) R.color.cbt_success else R.color.cbt_danger)
        )
    }

    private fun enableImmersiveMode() {
        WindowCompat.setDecorFitsSystemWindows(window, true)
        val controller = WindowInsetsControllerCompat(window, window.decorView)
        controller.systemBarsBehavior =
            WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        controller.hide(WindowInsetsCompat.Type.navigationBars())
    }

    private fun syncExamStateFromPage() {
        webView.evaluateJavascript("(function(){ return typeof isExamActive !== 'undefined' && Boolean(isExamActive); })()") { res ->
            isExamActiveInWeb = res?.trim() == "true"
        }
    }

    private fun notifyWebSecurityViolation(reason: String) {
        val escaped = reason
            .replace("\\", "\\\\")
            .replace("'", "\\'")
            .replace("\n", " ")
        webView.post {
            webView.evaluateJavascript(
                "(function(){ if (typeof isExamActive !== 'undefined' && isExamActive && typeof handleViolationRecorded === 'function') { handleViolationRecorded('$escaped'); } })()",
                null
            )
        }
    }

    inner class ExamJsBridge {
        @JavascriptInterface
        fun isExamBrowser(): Boolean = true

        @JavascriptInterface
        fun getVersion(): String = "1.2.0"

        @JavascriptInterface
        fun isScreenPinned(): Boolean = SecurityHelper.isScreenPinned(this@MainActivity)

        @JavascriptInterface
        fun requestPinScreen() {
            runOnUiThread { attemptAutoLockTask(force = true) }
        }

        @JavascriptInterface
        fun hasActiveAccessibilityService(): Boolean =
            SecurityHelper.checkEnabledAccessibilityServices(this@MainActivity).hasActiveServices

        @JavascriptInterface
        fun setExamActive(active: Boolean) {
            isExamActiveInWeb = active
        }

        @JavascriptInterface
        fun setExitPin(pin: String?) {
            val clean = pin?.trim().orEmpty()
            if (clean.length in 4..12) {
                saveActiveExitPin(clean)
            }
        }
    }
}
