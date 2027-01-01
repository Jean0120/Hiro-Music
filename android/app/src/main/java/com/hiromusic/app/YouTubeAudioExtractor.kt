package com.hiromusic.app

import android.net.Uri
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.schabi.newpipe.extractor.MediaFormat
import org.schabi.newpipe.extractor.NewPipe
import org.schabi.newpipe.extractor.ServiceList
import org.schabi.newpipe.extractor.localization.ContentCountry
import org.schabi.newpipe.extractor.localization.Localization
import org.schabi.newpipe.extractor.services.youtube.YoutubeParsingHelper
import org.schabi.newpipe.extractor.stream.AudioStream
import org.schabi.newpipe.extractor.stream.AudioTrackType
import org.schabi.newpipe.extractor.stream.DeliveryMethod
import org.schabi.newpipe.extractor.stream.StreamInfo
import java.net.URI
import java.net.URLDecoder
import java.nio.charset.StandardCharsets
import java.util.concurrent.ConcurrentHashMap

data class ExtractedAudio(
    val videoId: String,
    val url: String,
    val sources: List<String>,
    val mimeType: String,
    val bitrate: Int,
    val userAgent: String,
    val headers: Map<String, String>,
    val expiresAtMs: Long
)

object YouTubeAudioExtractor {
    private const val YOUTUBE_BASE_URL = "https://www.youtube.com"
    private const val DEFAULT_TTL_MS = 20L * 60L * 1000L
    private const val EXPIRY_MARGIN_MS = 5L * 60L * 1000L
    private const val MIN_TTL_MS = 60L * 1000L
    private const val MAX_CACHE_ENTRIES = 60

    private val VIDEO_ID_REGEX = Regex("^[A-Za-z0-9_-]{11}$")
    private val initLock = Any()

    @Volatile
    private var initialized = false

    private val cache = ConcurrentHashMap<String, ExtractedAudio>()
    private val inFlight = ConcurrentHashMap<String, CompletableDeferred<ExtractedAudio>>()

    fun ensureInitialized() {
        if (initialized) return
        synchronized(initLock) {
            if (!initialized) {
                NewPipe.init(
                    OkHttpDownloader.instance,
                    Localization.DEFAULT,
                    ContentCountry.DEFAULT
                )
                initialized = true
            }
        }
    }

    fun parseVideoId(input: String): String? {
        val trimmed = input.trim()
        if (VIDEO_ID_REGEX.matches(trimmed)) return trimmed

        val uri = runCatching { URI(trimmed) }.getOrNull() ?: return null
        val scheme = uri.scheme?.lowercase()
        if (scheme != "https" && scheme != "http") return null
        val host = uri.host?.lowercase() ?: return null
        val segments = (uri.path ?: "").split('/').filter { it.isNotEmpty() }

        val candidate = when {
            host == "youtu.be" -> segments.firstOrNull()
            host == "youtube.com" || host.endsWith(".youtube.com") -> {
                queryParameter(uri, "v")
                    ?: if (segments.size >= 2 && segments[0] in setOf("shorts", "embed", "live")) {
                        segments[1]
                    } else {
                        null
                    }
            }
            else -> null
        }

        return candidate?.takeIf { VIDEO_ID_REGEX.matches(it) }
    }

    fun isAllowedAudioUrl(rawUrl: String): Boolean {
        val uri = runCatching { URI(rawUrl) }.getOrNull() ?: return false
        val host = uri.host?.lowercase() ?: return false
        return uri.scheme?.lowercase() == "https" &&
            host.endsWith(".googlevideo.com") &&
            uri.userInfo == null &&
            uri.port == -1
    }

    fun isAllowedAudioUri(uri: Uri): Boolean = isAllowedAudioUrl(uri.toString())

    private fun queryParameter(uri: URI, name: String): String? {
        val query = uri.rawQuery ?: return null
        for (pair in query.split('&')) {
            val idx = pair.indexOf('=')
            val key = if (idx >= 0) pair.substring(0, idx) else pair
            if (key == name && idx >= 0) {
                return URLDecoder.decode(pair.substring(idx + 1), StandardCharsets.UTF_8.name())
            }
        }
        return null
    }

    fun headersForStream(url: String): Map<String, String> {
        val headers = LinkedHashMap<String, String>()
        val userAgent = if (YoutubeParsingHelper.isVisionOsStreamingUrl(url)) {
            YoutubeParsingHelper.getVisionOsUserAgent(null)
        } else {
            OkHttpDownloader.USER_AGENT
        }
        headers["User-Agent"] = userAgent

        if (YoutubeParsingHelper.isWebStreamingUrl(url)) {
            headers["Origin"] = YOUTUBE_BASE_URL
            headers["Referer"] = "$YOUTUBE_BASE_URL/"
            headers["Sec-Fetch-Dest"] = "empty"
            headers["Sec-Fetch-Mode"] = "cors"
            headers["Sec-Fetch-Site"] = "cross-site"
        }

        return headers
    }

    fun clearCache() {
        cache.clear()
        inFlight.values.forEach { it.cancel() }
        inFlight.clear()
    }

    suspend fun extract(videoIdOrUrl: String, forceRefresh: Boolean = false): ExtractedAudio {
        val videoId = parseVideoId(videoIdOrUrl)
            ?: throw IllegalArgumentException("Identificador o enlace de YouTube no válido.")

        val now = System.currentTimeMillis()
        if (!forceRefresh) {
            cache[videoId]?.let { cached ->
                if (now < cached.expiresAtMs) return cached
                cache.remove(videoId, cached)
            }
        } else {
            cache.remove(videoId)
        }

        if (!forceRefresh) {
            inFlight[videoId]?.let { existing ->
                return existing.await()
            }
        }

        val deferred = CompletableDeferred<ExtractedAudio>()
        val previous = if (forceRefresh) {
            inFlight.put(videoId, deferred)
        } else {
            inFlight.putIfAbsent(videoId, deferred)
        }

        if (!forceRefresh && previous != null) {
            return previous.await()
        }

        try {
            val extracted = withContext(Dispatchers.IO) {
                fetchAudioStreams(videoId)
            }
            putCache(videoId, extracted)
            deferred.complete(extracted)
            return extracted
        } catch (error: Throwable) {
            deferred.completeExceptionally(error)
            throw error
        } finally {
            inFlight.remove(videoId, deferred)
        }
    }

    private fun fetchAudioStreams(videoId: String): ExtractedAudio {
        ensureInitialized()
        val watchUrl = "$YOUTUBE_BASE_URL/watch?v=$videoId"
        val streamInfo = StreamInfo.getInfo(ServiceList.YouTube, watchUrl)

        val candidates = streamInfo.audioStreams
            .filter { stream ->
                stream.isUrl &&
                    stream.deliveryMethod == DeliveryMethod.PROGRESSIVE_HTTP &&
                    stream.content.isNotBlank() &&
                    isAllowedAudioUrl(stream.content)
            }

        if (candidates.isEmpty()) {
            throw IllegalStateException("No se encontraron streams de audio directo compatibles.")
        }

        val nonDescriptive = candidates.filter { it.audioTrackType != AudioTrackType.DESCRIPTIVE }
        val pool = if (nonDescriptive.isNotEmpty()) nonDescriptive else candidates

        val ranked = pool.sortedWith(
            compareBy<AudioStream>(
                { trackTypePriority(it.audioTrackType) },
                { formatPriority(it.format) },
                { -effectiveBitrate(it) }
            )
        )

        val sources = ranked
            .distinctBy { formatPriority(it.format) }
            .map { it.content }
            .distinct()
            .take(2)
        val best = ranked.first()
        val bestUrl = best.content
        val headers = headersForStream(bestUrl)
        val expiresAtMs = computeExpiryMs(bestUrl)

        return ExtractedAudio(
            videoId = videoId,
            url = bestUrl,
            sources = sources,
            mimeType = best.format?.mimeType ?: "audio/mp4",
            bitrate = effectiveBitrate(best),
            userAgent = headers["User-Agent"] ?: OkHttpDownloader.USER_AGENT,
            headers = headers,
            expiresAtMs = expiresAtMs
        )
    }

    private fun trackTypePriority(type: AudioTrackType?): Int = when (type) {
        null, AudioTrackType.ORIGINAL -> 0
        AudioTrackType.DUBBED -> 1
        AudioTrackType.DESCRIPTIVE -> 2
        else -> 1
    }

    private fun formatPriority(format: MediaFormat?): Int = when (format) {
        MediaFormat.M4A, MediaFormat.MPEG_4 -> 0
        MediaFormat.WEBMA_OPUS, MediaFormat.WEBMA, MediaFormat.OPUS -> 1
        MediaFormat.MP3, MediaFormat.OGG -> 2
        else -> 3
    }

    private fun effectiveBitrate(stream: AudioStream): Int =
        when {
            stream.averageBitrate > 0 -> stream.averageBitrate
            stream.bitrate > 0 -> stream.bitrate / 1000
            else -> 0
        }

    private fun computeExpiryMs(url: String): Long {
        val now = System.currentTimeMillis()
        val defaultExpiry = now + DEFAULT_TTL_MS
        val expireSec = runCatching {
            queryParameter(URI(url), "expire")?.toLongOrNull()
        }.getOrNull() ?: return defaultExpiry

        val streamExpiry = expireSec * 1000L - EXPIRY_MARGIN_MS
        return minOf(defaultExpiry, maxOf(now + MIN_TTL_MS, streamExpiry))
    }

    private fun putCache(videoId: String, entry: ExtractedAudio) {
        val now = System.currentTimeMillis()
        cache.entries.removeIf { it.value.expiresAtMs <= now }
        if (cache.size >= MAX_CACHE_ENTRIES) {
            val oldest = cache.entries.minByOrNull { it.value.expiresAtMs }?.key
            if (oldest != null) cache.remove(oldest)
        }
        cache[videoId] = entry
    }
}
