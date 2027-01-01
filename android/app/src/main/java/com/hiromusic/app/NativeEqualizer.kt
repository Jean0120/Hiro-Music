package com.hiromusic.app

import android.media.audiofx.Equalizer
import androidx.media3.common.C
import kotlin.math.abs
import kotlin.math.roundToInt

object NativeEqualizer {
    private val TARGET_FREQUENCIES_HZ = intArrayOf(60, 230, 910, 3600, 14000)
    private val lock = Any()

    private var enabled = false
    private var gainsDb = DoubleArray(5) { 0.0 }
    private var currentSessionId = C.AUDIO_SESSION_ID_UNSET
    private var equalizer: Equalizer? = null

    fun updateSettings(isEnabled: Boolean, gains: DoubleArray) {
        synchronized(lock) {
            enabled = isEnabled
            for (i in 0 until 5) {
                gainsDb[i] = gains.getOrElse(i) { 0.0 }.coerceIn(-12.0, 12.0)
            }
            applyLocked()
        }
    }

    fun bindAudioSession(audioSessionId: Int) {
        synchronized(lock) {
            if (audioSessionId == C.AUDIO_SESSION_ID_UNSET || audioSessionId <= 0) {
                releaseEqualizerLocked()
                currentSessionId = C.AUDIO_SESSION_ID_UNSET
                return
            }
            if (currentSessionId == audioSessionId && equalizer != null) {
                applyLocked()
                return
            }
            releaseEqualizerLocked()
            currentSessionId = audioSessionId
            try {
                equalizer = Equalizer(0, audioSessionId)
                applyLocked()
            } catch (_: Throwable) {
                equalizer = null
            }
        }
    }

    fun getSnapshot(): Pair<Boolean, List<Double>> = synchronized(lock) {
        enabled to gainsDb.toList()
    }

    fun isActive(): Boolean = synchronized(lock) {
        equalizer != null && currentSessionId != C.AUDIO_SESSION_ID_UNSET
    }

    fun release() {
        synchronized(lock) {
            releaseEqualizerLocked()
            currentSessionId = C.AUDIO_SESSION_ID_UNSET
        }
    }

    private fun applyLocked() {
        val eq = equalizer ?: return
        try {
            val bandCount = eq.numberOfBands.toInt()
            if (bandCount <= 0) return
            val range = eq.bandLevelRange
            val minMb = range.getOrElse(0) { (-1500).toShort() }.toInt()
            val maxMb = range.getOrElse(1) { 1500.toShort() }.toInt()

            for (b in 0 until bandCount) {
                val band = b.toShort()
                val centerHz = (eq.getCenterFreq(band) / 1000L).toInt()
                val targetIndex = closestTargetIndex(centerHz)
                val db = if (enabled) gainsDb[targetIndex] else 0.0
                val levelMb = (db * 100.0).roundToInt().coerceIn(minMb, maxMb).toShort()
                eq.setBandLevel(band, levelMb)
            }
            eq.enabled = enabled
        } catch (_: Throwable) {
            // Ignorar dispositivos con implementación AudioFX limitada
        }
    }

    private fun closestTargetIndex(centerHz: Int): Int {
        var bestIdx = 0
        var bestDist = Int.MAX_VALUE
        for (i in TARGET_FREQUENCIES_HZ.indices) {
            val dist = abs(TARGET_FREQUENCIES_HZ[i] - centerHz)
            if (dist < bestDist) {
                bestDist = dist
                bestIdx = i
            }
        }
        return bestIdx
    }

    private fun releaseEqualizerLocked() {
        try {
            equalizer?.release()
        } catch (_: Throwable) {
        } finally {
            equalizer = null
        }
    }
}
