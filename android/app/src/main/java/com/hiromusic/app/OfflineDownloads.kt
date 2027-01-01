package com.hiromusic.app

import android.content.Context
import kotlinx.coroutines.CancellationException
import org.json.JSONArray
import org.json.JSONObject
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.schabi.newpipe.extractor.ServiceList
import org.schabi.newpipe.extractor.stream.StreamInfo
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.util.concurrent.ConcurrentHashMap
import kotlin.coroutines.coroutineContext

data class OfflineDownloadEntry(
    val id: String,
    val youtubeId: String,
    val title: String,
    val artist: String,
    val duration: Long,
    val thumbnail: String?,
    val coverPath: String?,
    val filePath: String,
    val sizeBytes: Long
)

data class DownloadProgressUpdate(
    val id: String,
    val progress: Int,
    val downloadedBytes: Long,
    val totalBytes: Long
)

object OfflineDownloads {
    private const val CHUNK_SIZE = 512L * 1024L
    private val YOUTUBE_POST_BODY = byteArrayOf(0x78, 0x00)
    private val indexLock = Any()
    private val activeDownloads = ConcurrentHashMap.newKeySet<String>()

    fun rootDir(context: Context): File = File(context.filesDir, "downloads")

    fun isOwnedDownloadFile(root: File, candidate: File): Boolean {
        return try {
            val rootPath = root.canonicalPath + File.separator
            val filePath = candidate.canonicalPath
            filePath.startsWith(rootPath) && candidate.isFile && candidate.length() > 0L
        } catch (_: Throwable) {
            false
        }
    }

    fun listDownloads(context: Context): List<OfflineDownloadEntry> =
        listDownloadsInDir(rootDir(context))

    fun listDownloadsInDir(root: File): List<OfflineDownloadEntry> {
        synchronized(indexLock) {
            val entries = readIndexLocked(root)
            val valid = entries.filter { entry ->
                val f = File(entry.filePath)
                isOwnedDownloadFile(root, f)
            }
            if (valid.size != entries.size) {
                writeIndexLocked(root, valid)
            }
            return valid
        }
    }

    fun getEntry(context: Context, rawId: String): OfflineDownloadEntry? =
        getEntryInDir(rootDir(context), rawId)

    fun getEntryInDir(root: File, rawId: String): OfflineDownloadEntry? {
        val videoId = YouTubeAudioExtractor.parseVideoId(rawId) ?: return null
        return listDownloadsInDir(root).firstOrNull { it.youtubeId == videoId }
    }

    fun deleteDownload(context: Context, rawId: String): Boolean =
        deleteDownloadInDir(rootDir(context), rawId)

    fun deleteDownloadInDir(root: File, rawId: String): Boolean {
        val videoId = YouTubeAudioExtractor.parseVideoId(rawId) ?: return false
        synchronized(indexLock) {
            val trackDir = File(root, videoId)
            if (trackDir.exists()) {
                trackDir.deleteRecursively()
            }
            val current = readIndexLocked(root)
            val updated = current.filterNot { it.youtubeId == videoId }
            writeIndexLocked(root, updated)
            return updated.size != current.size || !trackDir.exists()
        }
    }

    suspend fun downloadTrack(
        context: Context,
        rawId: String,
        titleHint: String?,
        artistHint: String?,
        durationHint: Long?,
        thumbnailHint: String?,
        onProgress: (DownloadProgressUpdate) -> Unit
    ): OfflineDownloadEntry = withContext(Dispatchers.IO) {
        val videoId = YouTubeAudioExtractor.parseVideoId(rawId)
            ?: throw IllegalArgumentException("Identificador de canción no válido.")
        val root = rootDir(context)

        getEntryInDir(root, videoId)?.let { existing ->
            onProgress(DownloadProgressUpdate(videoId, 100, existing.sizeBytes, existing.sizeBytes))
            return@withContext existing
        }

        if (!activeDownloads.add(videoId)) {
            throw IllegalStateException("Ya hay una descarga en curso para esta canción.")
        }

        val trackDir = File(root, videoId)
        val partFile = File(trackDir, "audio.part")
        try {
            if (!trackDir.exists() && !trackDir.mkdirs()) {
                throw IOException("No se pudo preparar la carpeta privada de descargas.")
            }
            if (partFile.exists()) partFile.delete()

            // Resolver metadatos si faltan y obtener streams de audio con NewPipeExtractor
            var resolvedTitle = titleHint?.trim().orEmpty()
            var resolvedArtist = artistHint?.trim().orEmpty()
            var resolvedDuration = durationHint ?: 0L
            var resolvedThumb = thumbnailHint?.trim()?.takeIf {
                YouTubeCatalogSearch.isAllowedArtworkUrl(it)
            }

            if (resolvedTitle.isEmpty() || resolvedArtist.isEmpty() || resolvedDuration <= 0L) {
                YouTubeAudioExtractor.ensureInitialized()
                val info = StreamInfo.getInfo(
                    ServiceList.YouTube,
                    "https://www.youtube.com/watch?v=$videoId"
                )
                if (resolvedTitle.isEmpty()) resolvedTitle = info.name?.trim().orEmpty().ifEmpty { videoId }
                if (resolvedArtist.isEmpty()) resolvedArtist = info.uploaderName?.trim().orEmpty().ifEmpty { "YouTube Music" }
                if (resolvedDuration <= 0L && info.duration > 0L) resolvedDuration = info.duration
                if (resolvedThumb == null) {
                    resolvedThumb = info.thumbnails
                        .map { it.url }
                        .lastOrNull { YouTubeCatalogSearch.isAllowedArtworkUrl(it) }
                }
            }

            onProgress(DownloadProgressUpdate(videoId, 0, 0L, 0L))

            var extracted = YouTubeAudioExtractor.extract(videoId, forceRefresh = false)
            var downloadedOk = false
            var ext = if (extracted.mimeType.contains("webm") || extracted.mimeType.contains("opus")) "webm" else "m4a"

            for (attempt in 0..1) {
                for (streamUrl in extracted.sources) {
                    coroutineContext.ensureActive()
                    if (partFile.exists()) partFile.delete()
                    val ok = tryDownloadStream(videoId, streamUrl, partFile, onProgress)
                    if (ok && partFile.isFile && partFile.length() > 0L) {
                        downloadedOk = true
                        ext = if (streamUrl.contains("mime=audio%2Fwebm") || streamUrl.contains("mime=audio/webm")) {
                            "webm"
                        } else {
                            "m4a"
                        }
                        break
                    }
                }
                if (downloadedOk || attempt == 1) break
                extracted = YouTubeAudioExtractor.extract(videoId, forceRefresh = true)
            }

            if (!downloadedOk || !partFile.isFile || partFile.length() <= 0L) {
                throw IOException("No se pudo descargar el stream de audio.")
            }

            coroutineContext.ensureActive()

            // Guardar portada en caché privada si está disponible
            val coverFile = File(trackDir, "cover.jpg")
            var cachedCoverPath: String? = null
            if (resolvedThumb != null) {
                if (downloadCoverQuietly(resolvedThumb, coverFile)) {
                    cachedCoverPath = coverFile.absolutePath
                }
            }

            val finalFile = File(trackDir, "audio.$ext")
            // Limpiar posibles archivos previos de otra extensión
            trackDir.listFiles()?.forEach { f ->
                if (f.name.startsWith("audio.") && f != partFile && f != finalFile) f.delete()
            }
            if (finalFile.exists()) finalFile.delete()
            if (!partFile.renameTo(finalFile) || !finalFile.isFile || finalFile.length() <= 0L) {
                throw IOException("No se pudo finalizar el archivo de audio descargado.")
            }

            val sizeBytes = finalFile.length()
            val entry = OfflineDownloadEntry(
                id = videoId,
                youtubeId = videoId,
                title = resolvedTitle.ifEmpty { videoId },
                artist = resolvedArtist.ifEmpty { "YouTube Music" },
                duration = resolvedDuration.coerceAtLeast(0L),
                thumbnail = resolvedThumb,
                coverPath = cachedCoverPath,
                filePath = finalFile.absolutePath,
                sizeBytes = sizeBytes
            )

            synchronized(indexLock) {
                val existing = readIndexLocked(root).filterNot { it.youtubeId == videoId }
                writeIndexLocked(root, listOf(entry) + existing)
            }

            onProgress(DownloadProgressUpdate(videoId, 100, sizeBytes, sizeBytes))
            entry
        } catch (cancelled: CancellationException) {
            partFile.delete()
            if (trackDir.listFiles().isNullOrEmpty()) trackDir.delete()
            throw cancelled
        } catch (error: Throwable) {
            partFile.delete()
            if (trackDir.listFiles().isNullOrEmpty()) trackDir.delete()
            throw error
        } finally {
            activeDownloads.remove(videoId)
        }
    }

    private suspend fun tryDownloadStream(
        videoId: String,
        streamUrl: String,
        destFile: File,
        onProgress: (DownloadProgressUpdate) -> Unit
    ): Boolean {
        val headers = YouTubeAudioExtractor.headersForStream(streamUrl)
        var downloaded = 0L
        var totalBytes = -1L
        var lastReportedPct = -1
        var lastReportTime = 0L

        FileOutputStream(destFile).use { output ->
            while (totalBytes < 0L || downloaded < totalBytes) {
                coroutineContext.ensureActive()
                val rangeEnd = if (totalBytes > 0L) {
                    minOf(downloaded + CHUNK_SIZE - 1L, totalBytes - 1L)
                } else {
                    downloaded + CHUNK_SIZE - 1L
                }

                val builder = Request.Builder()
                    .url(streamUrl)
                    .post(YOUTUBE_POST_BODY.toRequestBody(null))
                    .header("Range", "bytes=$downloaded-$rangeEnd")
                headers.forEach { (k, v) -> builder.header(k, v) }

                OkHttpDownloader.httpClient.newCall(builder.build()).execute().use { response ->
                    if (response.code == 403 || response.code == 404 || response.code == 410) {
                        return false
                    }
                    if (response.code != 200 && response.code != 206) {
                        throw IOException("Respuesta inesperada (${response.code}) al descargar audio.")
                    }

                    if (totalBytes < 0L) {
                        totalBytes = parseTotalBytes(
                            response.header("Content-Range"),
                            response.header("Content-Length"),
                            response.code
                        )
                    }

                    val body = response.body ?: return false
                    val buf = ByteArray(32 * 1024)
                    var chunkRead = 0L
                    body.byteStream().use { input ->
                        while (true) {
                            coroutineContext.ensureActive()
                            val n = input.read(buf)
                            if (n <= 0) break
                            output.write(buf, 0, n)
                            downloaded += n
                            chunkRead += n

                            if (totalBytes > 0L) {
                                val pct = ((downloaded * 100L) / totalBytes).toInt().coerceIn(0, 99)
                                val now = System.currentTimeMillis()
                                if (pct >= lastReportedPct + 2 || now - lastReportTime >= 150L) {
                                    lastReportedPct = pct
                                    lastReportTime = now
                                    onProgress(DownloadProgressUpdate(videoId, pct, downloaded, totalBytes))
                                }
                            }
                        }
                    }

                    // Si el servidor devolvió 200 OK completo en una sola respuesta, terminamos
                    if (response.code == 200 || chunkRead == 0L) {
                        if (totalBytes < 0L) totalBytes = downloaded
                        break
                    }
                }
            }
            output.fd.sync()
        }

        return downloaded > 0L && (totalBytes <= 0L || downloaded == totalBytes)
    }

    private fun parseTotalBytes(contentRange: String?, contentLength: String?, statusCode: Int): Long {
        if (!contentRange.isNullOrBlank()) {
            val slash = contentRange.lastIndexOf('/')
            if (slash >= 0) {
                val total = contentRange.substring(slash + 1).trim().toLongOrNull()
                if (total != null && total > 0L) return total
            }
        }
        if (statusCode == 200 && !contentLength.isNullOrBlank()) {
            val len = contentLength.trim().toLongOrNull()
            if (len != null && len > 0L) return len
        }
        return -1L
    }

    private fun downloadCoverQuietly(url: String, target: File): Boolean {
        if (!YouTubeCatalogSearch.isAllowedArtworkUrl(url)) return false
        val tmp = File(target.parentFile, "cover.part")
        return try {
            val req = Request.Builder()
                .url(url)
                .header("User-Agent", OkHttpDownloader.USER_AGENT)
                .get()
                .build()
            OkHttpDownloader.httpClient.newCall(req).execute().use { res ->
                if (!res.isSuccessful) return false
                val bytes = res.body?.bytes() ?: return false
                if (bytes.isEmpty() || bytes.size > 5 * 1024 * 1024) return false
                tmp.writeBytes(bytes)
                if (target.exists()) target.delete()
                tmp.renameTo(target) && target.length() > 0L
            }
        } catch (_: Throwable) {
            tmp.delete()
            false
        }
    }

    private fun readIndexLocked(root: File): List<OfflineDownloadEntry> {
        val indexFile = File(root, "index.json")
        if (!indexFile.isFile) return emptyList()
        return try {
            val rootObj = JSONObject(indexFile.readText(Charsets.UTF_8))
            val array = rootObj.optJSONArray("entries") ?: JSONArray()
            val list = ArrayList<OfflineDownloadEntry>(array.length())
            for (i in 0 until array.length()) {
                val obj = array.optJSONObject(i) ?: continue
                val youtubeId = obj.optString("youtubeId", "").trim()
                val filePath = obj.optString("filePath", "").trim()
                if (YouTubeAudioExtractor.parseVideoId(youtubeId) == null || filePath.isEmpty()) continue
                val thumb = obj.optString("thumbnail", "").trim().ifEmpty { null }
                val cover = obj.optString("coverPath", "").trim().ifEmpty { null }
                list.add(
                    OfflineDownloadEntry(
                        id = obj.optString("id", youtubeId).ifEmpty { youtubeId },
                        youtubeId = youtubeId,
                        title = obj.optString("title", youtubeId).ifEmpty { youtubeId },
                        artist = obj.optString("artist", "YouTube Music").ifEmpty { "YouTube Music" },
                        duration = obj.optLong("duration", 0L),
                        thumbnail = thumb,
                        coverPath = cover,
                        filePath = filePath,
                        sizeBytes = obj.optLong("sizeBytes", 0L)
                    )
                )
            }
            list
        } catch (_: Throwable) {
            emptyList()
        }
    }

    private fun writeIndexLocked(root: File, entries: List<OfflineDownloadEntry>) {
        if (!root.exists()) root.mkdirs()
        val indexFile = File(root, "index.json")
        val tmpFile = File(root, "index.json.tmp")
        val arr = JSONArray()
        for (entry in entries) {
            val obj = JSONObject()
                .put("id", entry.id)
                .put("youtubeId", entry.youtubeId)
                .put("title", entry.title)
                .put("artist", entry.artist)
                .put("duration", entry.duration)
                .put("filePath", entry.filePath)
                .put("sizeBytes", entry.sizeBytes)
            if (entry.thumbnail != null) obj.put("thumbnail", entry.thumbnail)
            if (entry.coverPath != null) obj.put("coverPath", entry.coverPath)
            arr.put(obj)
        }
        val rootObj = JSONObject().put("entries", arr)
        tmpFile.writeText(rootObj.toString(), Charsets.UTF_8)
        if (indexFile.exists()) indexFile.delete()
        tmpFile.renameTo(indexFile)
    }
}
