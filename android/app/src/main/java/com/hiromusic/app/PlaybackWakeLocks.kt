package com.hiromusic.app

import android.content.Context
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager

object PlaybackWakeLocks {
    private const val DEFAULT_HOLD_MS = 45_000L
    private val lock = Any()
    private val mainHandler = Handler(Looper.getMainLooper())
    private var cpuWakeLock: PowerManager.WakeLock? = null
    private var wifiWakeLock: WifiManager.WifiLock? = null

    private val autoRelease = Runnable {
        release()
    }

    fun acquire(context: Context, durationMs: Long = DEFAULT_HOLD_MS) {
        val appContext = context.applicationContext
        val safeDuration = durationMs.coerceIn(1_000L, 120_000L)
        synchronized(lock) {
            try {
                val cpu = cpuWakeLock ?: run {
                    val pm = appContext.getSystemService(Context.POWER_SERVICE) as? PowerManager
                    pm?.newWakeLock(
                        PowerManager.PARTIAL_WAKE_LOCK,
                        "HiroMusic:PlaybackTransition"
                    )?.apply {
                        setReferenceCounted(false)
                    }?.also { cpuWakeLock = it }
                }
                cpu?.acquire(safeDuration)
            } catch (_: Throwable) {
                // Ignorar en dispositivos con políticas OEM restrictivas
            }

            try {
                val wifi = wifiWakeLock ?: run {
                    val wm = appContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager
                    val mode = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                        WifiManager.WIFI_MODE_FULL_LOW_LATENCY
                    } else {
                        @Suppress("DEPRECATION")
                        WifiManager.WIFI_MODE_FULL_HIGH_PERF
                    }
                    wm?.createWifiLock(mode, "HiroMusic:WifiTransition")?.apply {
                        setReferenceCounted(false)
                    }?.also { wifiWakeLock = it }
                }
                if (wifi?.isHeld == false) {
                    wifi.acquire()
                }
            } catch (_: Throwable) {
                // Ignorar fallos de WifiLock
            }

            mainHandler.removeCallbacks(autoRelease)
            mainHandler.postDelayed(autoRelease, safeDuration)
        }
    }

    fun release() {
        synchronized(lock) {
            mainHandler.removeCallbacks(autoRelease)
            try {
                if (cpuWakeLock?.isHeld == true) {
                    cpuWakeLock?.release()
                }
            } catch (_: Throwable) {
            }
            try {
                if (wifiWakeLock?.isHeld == true) {
                    wifiWakeLock?.release()
                }
            } catch (_: Throwable) {
            }
        }
    }
}
