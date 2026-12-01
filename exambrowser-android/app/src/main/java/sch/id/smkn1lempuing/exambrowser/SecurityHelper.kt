package sch.id.smkn1lempuing.exambrowser

import android.accessibilityservice.AccessibilityServiceInfo
import android.app.Activity
import android.app.ActivityManager
import android.content.Context
import android.net.ConnectivityManager
import android.net.NetworkCapabilities
import android.os.Build
import android.view.MotionEvent
import android.view.accessibility.AccessibilityManager

object SecurityHelper {

    data class AccessibilityCheckResult(
        val hasActiveServices: Boolean,
        val serviceNames: List<String>
    )

    /**
     * Memeriksa apakah ada Accessibility Service pihak ketiga atau sistem yang sedang aktif.
     */
    fun checkEnabledAccessibilityServices(context: Context): AccessibilityCheckResult {
        val am = context.getSystemService(Context.ACCESSIBILITY_SERVICE) as? AccessibilityManager
            ?: return AccessibilityCheckResult(false, emptyList())

        val enabledList = try {
            am.getEnabledAccessibilityServiceList(AccessibilityServiceInfo.FEEDBACK_ALL_MASK)
        } catch (_: Exception) {
            emptyList()
        }

        if (enabledList.isNullOrEmpty()) {
            return AccessibilityCheckResult(false, emptyList())
        }

        val pm = context.packageManager
        val names = enabledList.mapNotNull { info ->
            val resolveInfo = info.resolveInfo ?: return@mapNotNull info.id
            val label = try {
                resolveInfo.loadLabel(pm)?.toString()?.trim()
            } catch (_: Exception) {
                null
            }
            val pkg = resolveInfo.serviceInfo?.packageName ?: info.id
            if (!label.isNullOrBlank()) "$label ($pkg)" else pkg
        }.distinct()

        return AccessibilityCheckResult(names.isNotEmpty(), names)
    }

    /**
     * Memeriksa apakah aplikasi sedang dalam mode Split Screen / Multi-Window / Picture-in-Picture.
     */
    fun isMultiWindowOrPip(activity: Activity): Boolean {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            if (activity.isInMultiWindowMode) return true
            if (activity.isInPictureInPictureMode) return true
        }
        return false
    }

    /**
     * Memeriksa apakah sentuhan terhalang oleh jendela mengambang (Floating App / Overlay).
     */
    fun isTouchObscured(event: MotionEvent): Boolean {
        if ((event.flags and MotionEvent.FLAG_WINDOW_IS_OBSCURED) != 0) {
            return true
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            if ((event.flags and MotionEvent.FLAG_WINDOW_IS_PARTIALLY_OBSCURED) != 0) {
                return true
            }
        }
        return false
    }

    /**
     * Memeriksa apakah Lock Task / Screen Pinning sedang aktif.
     */
    fun isScreenPinned(context: Context): Boolean {
        val am = context.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
            ?: return false
        return am.lockTaskModeState != ActivityManager.LOCK_TASK_MODE_NONE
    }

    /**
     * Memeriksa koneksi internet aktif.
     */
    fun isNetworkAvailable(context: Context): Boolean {
        val cm = context.getSystemService(Context.CONNECTIVITY_SERVICE) as? ConnectivityManager
            ?: return false
        val network = cm.activeNetwork ?: return false
        val caps = cm.getNetworkCapabilities(network) ?: return false
        return caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
    }
}
