package com.hiromusic.app

import android.annotation.SuppressLint
import android.media.AudioFormat
import android.media.AudioRecord
import android.media.MediaRecorder
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.coroutines.coroutineContext
import kotlin.math.roundToInt

object MicrophoneRecorder {
    private const val TARGET_SAMPLE_RATE = 16_000

    @Volatile
    private var cancelToken = 0

    fun cancelActive() {
        cancelToken++
    }

    @SuppressLint("MissingPermission")
    suspend fun recordPcm16Mono(durationMs: Int = 7_000): ByteArray = withContext(Dispatchers.IO) {
        val clampedDurationMs = durationMs.coerceIn(3_000, 10_000)
        val token = ++cancelToken

        val ratesToTry = intArrayOf(TARGET_SAMPLE_RATE, 44_100, 48_000)
        var chosenRate = TARGET_SAMPLE_RATE
        var recorder: AudioRecord? = null
        var bufferBytes = 0

        for (rate in ratesToTry) {
            val minBuf = AudioRecord.getMinBufferSize(
                rate,
                AudioFormat.CHANNEL_IN_MONO,
                AudioFormat.ENCODING_PCM_16BIT
            )
            if (minBuf <= 0) continue
            val size = maxOf(minBuf * 2, rate)
            val candidate = try {
                AudioRecord(
                    MediaRecorder.AudioSource.MIC,
                    rate,
                    AudioFormat.CHANNEL_IN_MONO,
                    AudioFormat.ENCODING_PCM_16BIT,
                    size
                )
            } catch (_: Throwable) {
                null
            }
            if (candidate != null && candidate.state == AudioRecord.STATE_INITIALIZED) {
                chosenRate = rate
                bufferBytes = size
                recorder = candidate
                break
            } else {
                try {
                    candidate?.release()
                } catch (_: Throwable) {
                }
            }
        }

        val activeRecorder = recorder
            ?: throw IllegalStateException("No se pudo inicializar el micrófono del dispositivo.")

        val targetSamples = (chosenRate.toLong() * clampedDurationMs / 1000L).toInt()
        val shortBuffer = ShortArray(maxOf(1024, bufferBytes / 4))
        val captured = ShortArray(targetSamples)
        var collected = 0

        try {
            activeRecorder.startRecording()
            if (activeRecorder.recordingState != AudioRecord.RECORDSTATE_RECORDING) {
                throw IllegalStateException("El micrófono está siendo utilizado por otra aplicación.")
            }

            while (collected < targetSamples) {
                coroutineContext.ensureActive()
                if (cancelToken != token) {
                    throw CancellationException("Grabación cancelada")
                }
                val toRead = minOf(shortBuffer.size, targetSamples - collected)
                val read = activeRecorder.read(shortBuffer, 0, toRead)
                if (read > 0) {
                    System.arraycopy(shortBuffer, 0, captured, collected, read)
                    collected += read
                } else if (read < 0) {
                    throw IllegalStateException("Error al leer muestras del micrófono ($read).")
                }
            }
        } finally {
            try {
                if (activeRecorder.recordingState == AudioRecord.RECORDSTATE_RECORDING) {
                    activeRecorder.stop()
                }
            } catch (_: Throwable) {
            }
            try {
                activeRecorder.release()
            } catch (_: Throwable) {
            }
        }

        val mono16k = if (chosenRate == TARGET_SAMPLE_RATE) {
            captured.copyOf(collected)
        } else {
            resampleTo16k(captured, collected, chosenRate)
        }

        val out = ByteArrayOutputStream(mono16k.size * 2)
        val byteBuf = ByteBuffer.allocate(2).order(ByteOrder.LITTLE_ENDIAN)
        for (sample in mono16k) {
            byteBuf.clear()
            byteBuf.putShort(sample)
            out.write(byteBuf.array(), 0, 2)
        }
        out.toByteArray()
    }

    private fun resampleTo16k(input: ShortArray, length: Int, sourceRate: Int): ShortArray {
        if (length <= 0) return ShortArray(0)
        val outLen = ((length.toLong() * TARGET_SAMPLE_RATE) / sourceRate).toInt().coerceAtLeast(1)
        val ratio = sourceRate.toDouble() / TARGET_SAMPLE_RATE.toDouble()
        val output = ShortArray(outLen)
        for (i in 0 until outLen) {
            val pos = i * ratio
            val idx = pos.toInt().coerceIn(0, length - 1)
            val next = (idx + 1).coerceAtMost(length - 1)
            val frac = pos - idx
            val interpolated = input[idx] * (1.0 - frac) + input[next] * frac
            output[i] = interpolated.roundToInt().coerceIn(Short.MIN_VALUE.toInt(), Short.MAX_VALUE.toInt()).toShort()
        }
        return output
    }
}
