package com.hiromusic.app

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import org.schabi.newpipe.extractor.Image
import org.schabi.newpipe.extractor.ServiceList
import org.schabi.newpipe.extractor.playlist.PlaylistInfo
import org.schabi.newpipe.extractor.search.SearchInfo
import org.schabi.newpipe.extractor.services.youtube.linkHandler.YoutubeSearchQueryHandlerFactory
import org.schabi.newpipe.extractor.stream.StreamInfo
import org.schabi.newpipe.extractor.stream.StreamInfoItem
import org.schabi.newpipe.extractor.stream.StreamType
import java.net.URI
import java.text.Normalizer
import java.util.concurrent.ConcurrentHashMap

data class CatalogSearchItem(
    val id: String,
    val title: String,
    val channel: String,
    val duration: Long,
    val category: String,
    val artwork: String?,
    val description: String?,
    val verified: Boolean
)

object YouTubeCatalogSearch {
    private const val CACHE_TTL_MS = 5L * 60L * 1000L
    private const val MAX_CACHE_ENTRIES = 60
    private val TOPIC_SUFFIX_REGEX = Regex("-\\s*topic\\s*$", RegexOption.IGNORE_CASE)
    private val ARTIST_SPLIT_REGEX = Regex("\\s*(?:,|&|\\bfeat\\.?\\b|\\bft\\.?\\b|\\bx\\b|/|;)\\s*", RegexOption.IGNORE_CASE)
    private val RADIO_NOISE_REGEX = Regex(
        "\\b(?:lyric|lyrics|letra|live|en vivo|cover|remix|rmx|slowed|sped up|karaoke|reaction|reactions|reaccion|reacciones|compilation|compilacion|recopilacion|full album|album completo|tutorial|intro|outro|concert|concierto|session|sesion)\\b"
    )

    private fun normalizeText(value: String): String {
        val decomposed = Normalizer.normalize(value.lowercase(), Normalizer.Form.NFD)
        return decomposed
            .replace(Regex("\\p{InCombiningDiacriticalMarks}+"), "")
            .replace(Regex("[^a-z0-9]+"), " ")
            .trim()
    }

    fun isCleanRadioCandidate(item: CatalogSearchItem, currentVideoId: String? = null): Boolean {
        if (currentVideoId != null && item.id == currentVideoId) return false
        if (item.duration !in 25L..599L) return false
        val normTitle = normalizeText(item.title)
        if (normTitle.isEmpty()) return false
        return !RADIO_NOISE_REGEX.containsMatchIn(normTitle)
    }

    suspend fun radioTracks(
        videoId: String,
        title: String,
        artist: String
    ): List<CatalogSearchItem> = withContext(Dispatchers.IO) {
        val cleanId = YouTubeAudioExtractor.parseVideoId(videoId)
        val cleanArtist = artist.replace(TOPIC_SUFFIX_REGEX, "").trim()
        val artistParts = cleanArtist
            .split(ARTIST_SPLIT_REGEX)
            .map { it.trim() }
            .filter { it.length >= 2 && !it.equals("YouTube Music", ignoreCase = true) && !it.equals("YouTube", ignoreCase = true) }
            .distinct()

        val collected = LinkedHashMap<String, CatalogSearchItem>()
        val seenCanonical = HashSet<String>()

        fun consider(item: CatalogSearchItem, requireSongSignal: Boolean) {
            if (!isCleanRadioCandidate(item, cleanId)) return
            if (requireSongSignal && item.category != "song" && !item.verified) return
            if (collected.containsKey(item.id)) return
            val canonicalKey = "${normalizeText(item.title)}::${normalizeText(item.channel.replace(TOPIC_SUFFIX_REGEX, ""))}"
            if (!seenCanonical.add(canonicalKey)) return
            collected[item.id] = item
        }

        // 1. Recomendaciones relacionadas reales de YouTube para el videoId actual
        if (cleanId != null) {
            runCatching {
                YouTubeAudioExtractor.ensureInitialized()
                val info = StreamInfo.getInfo(
                    ServiceList.YouTube,
                    "https://www.youtube.com/watch?v=$cleanId"
                )
                for (raw in info.relatedItems) {
                    if (raw !is StreamInfoItem) continue
                    if (raw.streamType != StreamType.VIDEO_STREAM || raw.isShortFormContent) continue
                    if (raw.duration <= 0L) continue
                    val id = YouTubeAudioExtractor.parseVideoId(raw.url ?: "") ?: continue
                    val itemTitle = raw.name?.trim().orEmpty()
                    if (itemTitle.isEmpty()) continue
                    val uploader = raw.uploaderName?.trim().takeUnless { it.isNullOrEmpty() } ?: continue
                    val desc = raw.shortDescription?.trim()?.takeIf { it.isNotEmpty() }
                    val isSong = TOPIC_SUFFIX_REGEX.containsMatchIn(uploader) ||
                        (desc?.contains("Provided to YouTube by", ignoreCase = true) == true) ||
                        itemTitle.contains("Official Audio", ignoreCase = true) ||
                        itemTitle.contains("Audio Oficial", ignoreCase = true)
                    consider(
                        CatalogSearchItem(
                            id = id,
                            title = itemTitle,
                            channel = uploader,
                            duration = raw.duration,
                            category = if (isSong) "song" else "video",
                            artwork = pickBestArtwork(raw.thumbnails),
                            description = desc,
                            verified = raw.isUploaderVerified || isSong
                        ),
                        requireSongSignal = true
                    )
                    if (collected.size >= 16) break
                }
            }
        }

        // 2. Catálogo YouTube Music (MUSIC_SONGS) por artista principal, colaborador y canción
        val queries = ArrayList<String>()
        if (artistParts.isNotEmpty()) queries.add(artistParts[0])
        if (artistParts.size >= 2) queries.add(artistParts[1])
        if (cleanArtist.isNotEmpty() && cleanArtist !in queries && !cleanArtist.equals("YouTube Music", ignoreCase = true)) {
            queries.add(cleanArtist)
        }
        val cleanTitle = title.trim()
        if (cleanTitle.isNotEmpty() && artistParts.isNotEmpty()) {
            queries.add("$cleanTitle ${artistParts[0]}")
        } else if (cleanTitle.isNotEmpty()) {
            queries.add(cleanTitle)
        }

        for (q in queries.distinct()) {
            if (collected.size >= 25) break
            val songs = runCatching { search(q, "music_songs") }.getOrDefault(emptyList())
            for (song in songs) {
                consider(song, requireSongSignal = false)
                if (collected.size >= 25) break
            }
        }

        collected.values.toList()
    }

    private data class CachedResult(
        val items: List<CatalogSearchItem>,
        val expiresAtMs: Long
    )

    private val cache = ConcurrentHashMap<String, CachedResult>()

    fun clearCache() {
        cache.clear()
    }

    fun isAllowedArtworkUrl(rawUrl: String): Boolean {
        val uri = runCatching { URI(rawUrl) }.getOrNull() ?: return false
        if (uri.scheme?.lowercase() != "https") return false
        val host = uri.host?.lowercase() ?: return false
        return host == "i.ytimg.com" ||
            host.endsWith(".ytimg.com") ||
            host == "yt3.ggpht.com" ||
            host == "yt3.googleusercontent.com" ||
            host == "lh3.googleusercontent.com" ||
            host.endsWith(".googleusercontent.com")
    }

    suspend fun search(query: String, filter: String = "music_songs"): List<CatalogSearchItem> {
        val trimmed = query.trim()
        if (trimmed.isEmpty()) return emptyList()

        val contentFilter = when (filter) {
            "music_songs" -> YoutubeSearchQueryHandlerFactory.MUSIC_SONGS
            "music_videos" -> YoutubeSearchQueryHandlerFactory.MUSIC_VIDEOS
            "videos" -> YoutubeSearchQueryHandlerFactory.VIDEOS
            else -> YoutubeSearchQueryHandlerFactory.MUSIC_SONGS
        }

        val cacheKey = "$contentFilter:${trimmed.lowercase()}"
        val now = System.currentTimeMillis()
        cache[cacheKey]?.let { cached ->
            if (now < cached.expiresAtMs) return cached.items
            cache.remove(cacheKey, cached)
        }

        val items = withContext(Dispatchers.IO) {
            fetchItems(trimmed, contentFilter)
        }

        if (items.isNotEmpty()) {
            putCache(cacheKey, CachedResult(items, System.currentTimeMillis() + CACHE_TTL_MS))
        }
        return items
    }

    suspend fun importPlaylist(url: String): Pair<String, List<CatalogSearchItem>> =
        withContext(Dispatchers.IO) {
            YouTubeAudioExtractor.ensureInitialized()
            val info = PlaylistInfo.getInfo(ServiceList.YouTube, url.trim())
            val title = info.name?.trim().orEmpty().ifEmpty { "YouTube Playlist" }
            val items = ArrayList<CatalogSearchItem>()
            for (raw in info.relatedItems) {
                if (raw !is StreamInfoItem) continue
                if (raw.streamType != StreamType.VIDEO_STREAM) continue
                if (raw.duration <= 0) continue
                val id = YouTubeAudioExtractor.parseVideoId(raw.url ?: "") ?: continue
                val itemTitle = raw.name?.trim().orEmpty()
                if (itemTitle.isEmpty()) continue
                val uploader = raw.uploaderName?.trim().takeUnless { it.isNullOrEmpty() } ?: "YouTube"
                val isSong = TOPIC_SUFFIX_REGEX.containsMatchIn(uploader)
                items.add(
                    CatalogSearchItem(
                        id = id,
                        title = itemTitle,
                        channel = uploader,
                        duration = raw.duration,
                        category = if (isSong) "song" else "video",
                        artwork = pickBestArtwork(raw.thumbnails),
                        description = raw.shortDescription,
                        verified = raw.isUploaderVerified
                    )
                )
            }
            title to items
        }

    private fun fetchItems(query: String, contentFilter: String): List<CatalogSearchItem> {
        YouTubeAudioExtractor.ensureInitialized()
        val handler = ServiceList.YouTube
            .searchQHFactory
            .fromQuery(query, listOf(contentFilter), "")
        val info = SearchInfo.getInfo(ServiceList.YouTube, handler)

        val results = ArrayList<CatalogSearchItem>()
        for (raw in info.relatedItems) {
            if (raw !is StreamInfoItem) continue
            if (raw.streamType != StreamType.VIDEO_STREAM) continue
            if (raw.isShortFormContent) continue
            if (raw.duration <= 0) continue

            val id = YouTubeAudioExtractor.parseVideoId(raw.url ?: "") ?: continue
            val title = raw.name?.trim().orEmpty()
            if (title.isEmpty()) continue

            val uploader = raw.uploaderName?.trim().takeUnless { it.isNullOrEmpty() }
                ?: if (contentFilter == YoutubeSearchQueryHandlerFactory.MUSIC_SONGS) {
                    "YouTube Music"
                } else {
                    "YouTube"
                }
            val desc = raw.shortDescription?.trim()?.takeIf { it.isNotEmpty() }
            val isSong = contentFilter == YoutubeSearchQueryHandlerFactory.MUSIC_SONGS ||
                TOPIC_SUFFIX_REGEX.containsMatchIn(uploader) ||
                (desc?.contains("Provided to YouTube by", ignoreCase = true) == true)

            results.add(
                CatalogSearchItem(
                    id = id,
                    title = title,
                    channel = uploader,
                    duration = raw.duration,
                    category = if (isSong) "song" else "video",
                    artwork = pickBestArtwork(raw.thumbnails),
                    description = desc,
                    verified = raw.isUploaderVerified
                )
            )
            if (results.size >= 30) break
        }
        return results
    }

    private fun pickBestArtwork(thumbnails: List<Image>): String? {
        val valid = thumbnails.filter { isAllowedArtworkUrl(it.url) }
        if (valid.isEmpty()) return null

        val squares = valid.filter { it.width > 0 && it.width == it.height && it.width >= 100 }
        val chosen = if (squares.isNotEmpty()) {
            squares.maxByOrNull { it.width }
        } else {
            valid.maxByOrNull { it.width.coerceAtLeast(0) } ?: valid.last()
        } ?: return null

        return upgradeSquareGoogleArtwork(chosen.url, chosen.width, chosen.height)
    }

    private fun upgradeSquareGoogleArtwork(url: String, width: Int, height: Int): String {
        if (width == height && width in 60..299 && url.contains("googleusercontent.com/")) {
            return url.replace(Regex("=w\\d+-h\\d+"), "=w544-h544")
        }
        return url
    }

    private fun putCache(key: String, entry: CachedResult) {
        val now = System.currentTimeMillis()
        cache.entries.removeIf { it.value.expiresAtMs <= now }
        if (cache.size >= MAX_CACHE_ENTRIES) {
            val oldest = cache.entries.minByOrNull { it.value.expiresAtMs }?.key
            if (oldest != null) cache.remove(oldest)
        }
        cache[key] = entry
    }
}
