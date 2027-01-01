package com.hiromusic.app

import android.Manifest
import android.app.Activity
import android.content.ComponentName
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.util.Base64
import androidx.activity.result.ActivityResult
import androidx.core.content.ContextCompat
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackException
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.session.MediaController
import androidx.media3.session.SessionCommand
import androidx.media3.session.SessionResult
import androidx.media3.session.SessionToken
import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback
import com.google.common.util.concurrent.Futures
import com.google.common.util.concurrent.ListenableFuture
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.cancelChildren
import kotlinx.coroutines.launch
import java.io.File

@UnstableApi
@CapacitorPlugin(
    name = "HiroPlayback",
    permissions = [
        Permission(strings = [Manifest.permission.RECORD_AUDIO], alias = "microphone")
    ]
)
class PlaybackPlugin : Plugin(), Player.Listener, MediaController.Listener {
    private data class QueuedTrack(
        val id: String,
        val title: String,
        val artist: String,
        val artwork: String?,
        val duration: Double
    )

    private val main = Handler(Looper.getMainLooper())
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private var controller: MediaController? = null
    private var connection: ListenableFuture<MediaController>? = null
    private val files = mutableSetOf<Uri>()
    private var generation = 0
    private var pending: PluginCall? = null

    private val syncedQueue = ArrayList<QueuedTrack>()
    private var syncedIndex = 0
    private var syncedRepeat = "off"
    private var syncedAutoplay = true
    private var nativeRepeatedOnce = false
    private val recentPlayedIds = ArrayDeque<String>()

    private var activeTrack: QueuedTrack? = null
    private var activeSources: List<String> = emptyList()
    private var activeSourceIndex = 0
    private var activeIsLocalFile = false
    private var hasRetriedFreshExtract = false
    private var lastKnownPositionMs = 0L
    private var currentVolume = 1.0f
    private var prefetchedNextId: String? = null
    private var handlingTrackEndForGen = -1

    @Volatile
    private var isLocked = true

    private fun rememberRecentId(id: String) {
        if (id.isBlank()) return
        recentPlayedIds.remove(id)
        recentPlayedIds.addLast(id)
        while (recentPlayedIds.size > 50) {
            recentPlayedIds.removeFirst()
        }
    }

    private fun computeNextQueueIndex(length: Int, index: Int, repeatMode: String): Int {
        if (length <= 0) return -1
        if (repeatMode == "repeat_infinite" || repeatMode == "repeat_once") return index
        if (index + 1 < length) return index + 1
        return if (repeatMode == "repeat_playlist") 0 else -1
    }

    private fun ensureUnlocked(call: PluginCall): Boolean {
        if (isLocked) {
            call.reject("Acceso bloqueado.")
            return false
        }
        return true
    }

    private fun status(): JSObject {
        val player = controller ?: return JSObject()
        return JSObject().put("id", player.currentMediaItem?.mediaId)
            .put("playing", player.isPlaying)
            .put("position", player.currentPosition.coerceAtLeast(0L) / 1000.0)
            .put("duration", player.duration.coerceAtLeast(0L) / 1000.0)
            .put("ready", player.playbackState == Player.STATE_READY)
    }

    private val tick = object : Runnable {
        override fun run() {
            val player = controller ?: return
            if (!player.isPlaying) return
            val posMs = player.currentPosition.coerceAtLeast(0L)
            val durMs = player.duration.coerceAtLeast(0L)
            lastKnownPositionMs = posMs
            notifyListeners("onProgress", status())

            if (durMs > 0L && durMs - posMs in 1L..25_000L && syncedQueue.isNotEmpty()) {
                val effectiveRepeat = if (syncedRepeat == "repeat_once" && nativeRepeatedOnce) {
                    "off"
                } else {
                    syncedRepeat
                }
                val nextIdx = computeNextQueueIndex(syncedQueue.size, syncedIndex, effectiveRepeat)
                if (nextIdx >= 0 && nextIdx != syncedIndex && nextIdx < syncedQueue.size) {
                    val nextTrack = syncedQueue[nextIdx]
                    if (prefetchedNextId != nextTrack.id) {
                        prefetchedNextId = nextTrack.id
                        val warmId = nextTrack.id
                        scope.launch {
                            runCatching {
                                if (!isLocked && OfflineDownloads.getEntry(context, warmId) == null) {
                                    YouTubeAudioExtractor.extract(warmId, forceRefresh = false)
                                }
                            }
                        }
                    }
                }
            }
            main.postDelayed(this, 350)
        }
    }

    private fun isAllowedArtwork(uri: Uri): Boolean {
        if (uri.scheme == "file") {
            val path = uri.path ?: return false
            return OfflineDownloads.isOwnedDownloadFile(
                OfflineDownloads.rootDir(context),
                File(path)
            )
        }
        return YouTubeCatalogSearch.isAllowedArtworkUrl(uri.toString())
    }

    private fun isAllowedPlaybackUri(uri: Uri): Boolean {
        if (uri in files) return true
        if (uri.scheme == "file") {
            val path = uri.path ?: return false
            return OfflineDownloads.isOwnedDownloadFile(
                OfflineDownloads.rootDir(context),
                File(path)
            )
        }
        return YouTubeAudioExtractor.isAllowedAudioUri(uri)
    }

    private fun downloadEntryToJson(entry: OfflineDownloadEntry): JSObject {
        val audioFile = File(entry.filePath)
        val obj = JSObject()
            .put("id", entry.id)
            .put("youtubeId", entry.youtubeId)
            .put("title", entry.title)
            .put("artist", entry.artist)
            .put("duration", entry.duration)
            .put("filePath", entry.filePath)
            .put("uri", Uri.fromFile(audioFile).toString())
            .put("sizeBytes", entry.sizeBytes)
        if (entry.thumbnail != null) obj.put("thumbnail", entry.thumbnail)
        if (entry.coverPath != null && File(entry.coverPath).isFile) {
            obj.put("coverPath", entry.coverPath)
            obj.put("coverUri", Uri.fromFile(File(entry.coverPath)).toString())
        }
        return obj
    }

    override fun onEvents(player: Player, events: Player.Events) {
        if (player.currentMediaItem == null) return
        if (player.isPlaying) {
            lastKnownPositionMs = player.currentPosition.coerceAtLeast(0L)
        }
        notifyListeners("onStateChange", status())
        main.removeCallbacks(tick)
        if (player.isPlaying || player.playbackState == Player.STATE_READY) {
            pending?.resolve()
            pending = null
        }
        if (player.isPlaying) {
            main.post(tick)
        }
        if (
            events.contains(Player.EVENT_PLAYBACK_STATE_CHANGED) &&
            player.playbackState == Player.STATE_ENDED &&
            handlingTrackEndForGen != generation
        ) {
            handlingTrackEndForGen = generation
            handleNativeTrackEnded(player)
        }
    }

    private fun failCurrentPlayback(error: Exception) {
        PlaybackWakeLocks.release()
        val activeCall = pending
        pending = null
        if (activeCall != null) {
            activeCall.reject("No se pudo reproducir el audio", error)
        } else {
            notifyListeners("onStateChange", status().put("error", true))
        }
    }

    override fun onPlayerError(error: PlaybackException) {
        if (isLocked) {
            failCurrentPlayback(error)
            return
        }
        val resumeMs = lastKnownPositionMs.takeIf { it > 1_500L } ?: 0L
        val track = activeTrack

        // Intento 1: probar fuente alternativa ya extraída (ej. M4A <-> WebM Opus)
        if (!activeIsLocalFile && track != null && activeSourceIndex + 1 < activeSources.size) {
            val candidateUri = Uri.parse(activeSources[activeSourceIndex + 1])
            if (isAllowedPlaybackUri(candidateUri)) {
                activeSourceIndex++
                PlaybackWakeLocks.acquire(context, 45_000L)
                val request = ++generation
                handlingTrackEndForGen = -1
                applyTrackToController(track, candidateUri, null, request, resumeMs)
                return
            }
        }

        // Intento 2: re-extracción fresca con NewPipeExtractor por si expiró o dio 403 la URL
        if (
            !activeIsLocalFile &&
            !hasRetriedFreshExtract &&
            track != null &&
            YouTubeAudioExtractor.parseVideoId(track.id) != null
        ) {
            hasRetriedFreshExtract = true
            val request = ++generation
            handlingTrackEndForGen = -1
            PlaybackWakeLocks.acquire(context, 45_000L)
            scope.launch {
                try {
                    val fresh = YouTubeAudioExtractor.extract(track.id, forceRefresh = true)
                    main.post {
                        if (isLocked || generation != request) return@post
                        val validUrls = fresh.sources
                            .ifEmpty { listOf(fresh.url) }
                            .filter { isAllowedPlaybackUri(Uri.parse(it)) }
                        if (validUrls.isNotEmpty()) {
                            activeSources = validUrls
                            activeSourceIndex = 0
                            applyTrackToController(
                                track = track,
                                uri = Uri.parse(validUrls[0]),
                                offlineArtwork = null,
                                request = request,
                                startPositionMs = resumeMs
                            )
                        } else {
                            failCurrentPlayback(error)
                        }
                    }
                } catch (_: Throwable) {
                    main.post {
                        if (generation == request) {
                            failCurrentPlayback(error)
                        }
                    }
                }
            }
            return
        }

        failCurrentPlayback(error)
    }

    override fun onCustomCommand(
        controller: MediaController,
        command: SessionCommand,
        args: Bundle
    ): ListenableFuture<SessionResult> {
        val action = command.customAction
        if (action == "onNext" || action == "onPrevious") {
            main.post {
                if (isLocked) return@post
                if (syncedQueue.isNotEmpty()) {
                    PlaybackWakeLocks.acquire(context, 45_000L)
                    val offset = if (action == "onNext") 1 else -1
                    val previousId = syncedQueue.getOrNull(syncedIndex)?.id
                    val nextIdx = (syncedIndex + offset + syncedQueue.size) % syncedQueue.size
                    val target = syncedQueue[nextIdx]
                    if (syncedRepeat == "repeat_once" && previousId != null && previousId != target.id) {
                        syncedRepeat = "off"
                    }
                    nativeRepeatedOnce = false
                    syncedIndex = nextIdx
                    prefetchedNextId = null
                    rememberRecentId(target.id)
                    emitNativeTransition(nextIdx, target, loading = true, appended = null)
                    playQueuedTrackNatively(target)
                } else {
                    notifyListeners(action, status())
                }
            }
        }
        return Futures.immediateFuture(SessionResult(SessionResult.RESULT_SUCCESS))
    }

    private fun emitNativeTransition(
        index: Int,
        track: QueuedTrack,
        loading: Boolean,
        appended: QueuedTrack?
    ) {
        val payload = JSObject()
            .put("id", track.id)
            .put("index", index)
            .put("repeat", syncedRepeat)
            .put("loading", loading)
        if (appended != null) {
            val item = JSObject()
                .put("id", appended.id)
                .put("title", appended.title)
                .put("channel", appended.artist)
                .put("duration", if (appended.duration > 0) appended.duration.toLong() else null)
            if (!appended.artwork.isNullOrBlank()) {
                item.put("artwork", appended.artwork)
            }
            payload.put("appendedTrack", item)
        }
        notifyListeners("onNativeTransition", payload)
    }

    private fun handleNativeTrackEnded(player: Player) {
        if (isLocked) return
        if (syncedQueue.isEmpty()) {
            notifyListeners("onTrackEnded", status())
            return
        }

        PlaybackWakeLocks.acquire(context, 45_000L)
        var mode = syncedRepeat
        if (mode == "repeat_once" && nativeRepeatedOnce) {
            mode = "off"
            syncedRepeat = "off"
            nativeRepeatedOnce = false
        }

        val nextIdx = computeNextQueueIndex(syncedQueue.size, syncedIndex, mode)
        if (nextIdx == syncedIndex && syncedIndex in syncedQueue.indices) {
            nativeRepeatedOnce = (mode == "repeat_once")
            lastKnownPositionMs = 0L
            handlingTrackEndForGen = -1
            val currentItem = syncedQueue[syncedIndex]
            emitNativeTransition(syncedIndex, currentItem, loading = false, appended = null)
            player.seekTo(0L)
            player.play()
            return
        }

        if (nextIdx in syncedQueue.indices) {
            nativeRepeatedOnce = false
            syncedIndex = nextIdx
            prefetchedNextId = null
            val target = syncedQueue[nextIdx]
            rememberRecentId(target.id)
            emitNativeTransition(nextIdx, target, loading = true, appended = null)
            playQueuedTrackNatively(target)
            return
        }

        if (!syncedAutoplay) {
            PlaybackWakeLocks.release()
            notifyListeners("onTrackEnded", status())
            return
        }

        val seed = activeTrack ?: syncedQueue.getOrNull(syncedIndex)
        if (seed == null) {
            PlaybackWakeLocks.release()
            notifyListeners("onTrackEnded", status())
            return
        }

        val request = ++generation
        scope.launch {
            val candidates = runCatching {
                YouTubeCatalogSearch.radioTracks(seed.id, seed.title, seed.artist)
            }.getOrDefault(emptyList())

            main.post {
                if (isLocked || generation != request) return@post
                val blocked = HashSet<String>(recentPlayedIds).apply {
                    syncedQueue.forEach { add(it.id) }
                }
                val chosen = candidates.firstOrNull { it.id !in blocked }
                    ?: candidates.firstOrNull { it.id != seed.id }

                if (chosen == null) {
                    PlaybackWakeLocks.release()
                    notifyListeners("onTrackEnded", status())
                    return@post
                }

                val radioTrack = QueuedTrack(
                    id = chosen.id,
                    title = chosen.title,
                    artist = chosen.channel,
                    artwork = chosen.artwork,
                    duration = chosen.duration.toDouble()
                )
                nativeRepeatedOnce = false
                syncedQueue.add(radioTrack)
                syncedIndex = syncedQueue.lastIndex
                prefetchedNextId = null
                rememberRecentId(radioTrack.id)
                emitNativeTransition(syncedIndex, radioTrack, loading = true, appended = radioTrack)
                playQueuedTrackNatively(radioTrack, existingRequest = request)
            }
        }
    }

    @PluginMethod
    fun syncQueue(call: PluginCall) {
        if (!ensureUnlocked(call)) return
        val array = call.getArray("queue")
        val requestedIndex = call.getInt("index", 0) ?: 0
        val repeatMode = call.getString("repeat", "off") ?: "off"
        val autoplayEnabled = call.getBoolean("autoplay", true) != false

        val parsed = ArrayList<QueuedTrack>()
        if (array != null) {
            for (i in 0 until array.length()) {
                val obj = runCatching { array.getJSONObject(i) }.getOrNull() ?: continue
                val id = obj.optString("id", "").trim()
                if (id.isEmpty()) continue
                val title = obj.optString("title", id).ifEmpty { id }
                val artist = obj.optString("artist", obj.optString("channel", "YouTube Music"))
                    .ifEmpty { "YouTube Music" }
                val artwork = obj.optString("artwork", "").trim().ifEmpty { null }
                val duration = obj.optDouble("duration", 0.0).let { if (it.isNaN() || it < 0.0) 0.0 else it }
                parsed.add(QueuedTrack(id, title, artist, artwork, duration))
            }
        }

        main.post {
            val prevId = syncedQueue.getOrNull(syncedIndex)?.id
            syncedQueue.clear()
            syncedQueue.addAll(parsed)
            syncedIndex = if (parsed.isEmpty()) 0 else requestedIndex.coerceIn(0, parsed.lastIndex)
            val newId = syncedQueue.getOrNull(syncedIndex)?.id
            if (prevId != newId || repeatMode != "repeat_once") {
                nativeRepeatedOnce = false
            }
            syncedRepeat = repeatMode
            syncedAutoplay = autoplayEnabled
            prefetchedNextId = null
            if (newId != null) rememberRecentId(newId)
            call.resolve()
        }
    }

    @PluginMethod
    fun radioCatalog(call: PluginCall) {
        if (!ensureUnlocked(call)) return
        val videoId = call.getString("videoId") ?: call.getString("id") ?: ""
        val title = call.getString("title", "") ?: ""
        val artist = call.getString("artist", "") ?: ""
        scope.launch {
            try {
                val items = YouTubeCatalogSearch.radioTracks(videoId, title, artist)
                if (isLocked) {
                    call.reject("Acceso bloqueado.")
                    return@launch
                }
                val entries = JSArray()
                for (item in items) {
                    val obj = JSObject()
                        .put("id", item.id)
                        .put("title", item.title)
                        .put("channel", item.channel)
                        .put("duration", item.duration)
                        .put("category", item.category)
                        .put("verified", item.verified)
                    if (item.artwork != null) obj.put("artwork", item.artwork)
                    if (item.description != null) obj.put("description", item.description)
                    entries.put(obj)
                }
                call.resolve(JSObject().put("entries", entries))
            } catch (cancelled: CancellationException) {
                call.reject("Radio cancelada")
                throw cancelled
            } catch (error: Exception) {
                call.reject(error.message ?: "No se pudo cargar Radio.", error)
            }
        }
    }

    @PluginMethod
    fun setEqualizer(call: PluginCall) {
        val enabled = call.getBoolean("enabled", false) == true
        val array = call.getArray("gains")
        val gains = DoubleArray(5) { idx ->
            if (array != null && idx < array.length()) {
                runCatching { array.getDouble(idx) }.getOrDefault(0.0)
            } else {
                0.0
            }
        }
        NativeEqualizer.updateSettings(enabled, gains)
        val (isEnabled, currentGains) = NativeEqualizer.getSnapshot()
        val gainsOut = JSArray()
        currentGains.forEach { gainsOut.put(it) }
        call.resolve(
            JSObject()
                .put("enabled", isEnabled)
                .put("active", NativeEqualizer.isActive())
                .put("gains", gainsOut)
        )
    }

    @PluginMethod
    fun recordMicrophone(call: PluginCall) {
        if (!ensureUnlocked(call)) return
        if (getPermissionState("microphone") != PermissionState.GRANTED) {
            requestPermissionForAlias("microphone", call, "microphonePermissionCallback")
            return
        }
        startMicrophoneCapture(call)
    }

    @PermissionCallback
    private fun microphonePermissionCallback(call: PluginCall) {
        if (getPermissionState("microphone") == PermissionState.GRANTED) {
            startMicrophoneCapture(call)
        } else {
            call.reject("Permiso de micrófono denegado. Actívalo en Ajustes para identificar canciones.")
        }
    }

    private fun startMicrophoneCapture(call: PluginCall) {
        val durationMs = call.getInt("durationMs", 7_000) ?: 7_000
        main.post { controller?.pause() }
        scope.launch {
            try {
                if (isLocked) {
                    call.reject("Acceso bloqueado.")
                    return@launch
                }
                val pcmBytes = MicrophoneRecorder.recordPcm16Mono(durationMs)
                if (isLocked) {
                    call.reject("Acceso bloqueado.")
                    return@launch
                }
                val encoded = Base64.encodeToString(pcmBytes, Base64.NO_WRAP)
                call.resolve(
                    JSObject()
                        .put("pcmBase64", encoded)
                        .put("sampleRate", 16_000)
                        .put("byteLength", pcmBytes.size)
                )
            } catch (cancelled: CancellationException) {
                call.reject("Grabación cancelada")
                throw cancelled
            } catch (error: Exception) {
                call.reject(
                    error.message ?: "No se pudo acceder al micrófono.",
                    error
                )
            }
        }
    }

    @PluginMethod
    fun getAppVersion(call: PluginCall) {
        val pkgInfo = runCatching {
            context.packageManager.getPackageInfo(context.packageName, 0)
        }.getOrNull()
        val versionName = pkgInfo?.versionName ?: "1.3.0"
        call.resolve(JSObject().put("version", versionName))
    }

    @PluginMethod
    fun downloadAndInstallUpdate(call: PluginCall) {
        if (!ensureUnlocked(call)) return
        val url = call.getString("url", "")?.trim().orEmpty()
        if (url.isEmpty()) {
            call.reject("Falta la URL de descarga de la actualización.")
            return
        }
        scope.launch {
            try {
                val apkFile = AppUpdater.downloadApk(context, url) { progress ->
                    if (!isLocked) {
                        notifyListeners(
                            "onUpdateProgress",
                            JSObject()
                                .put("percent", progress.percent)
                                .put("downloadedBytes", progress.downloadedBytes)
                                .put("totalBytes", progress.totalBytes)
                        )
                    }
                }
                if (isLocked) {
                    apkFile.delete()
                    call.reject("Acceso bloqueado.")
                    return@launch
                }
                main.post {
                    if (isLocked) {
                        apkFile.delete()
                        call.reject("Acceso bloqueado.")
                        return@post
                    }
                    try {
                        val status = AppUpdater.installOrRequestPermission(
                            activity ?: context,
                            apkFile
                        )
                        call.resolve(JSObject().put("status", status))
                    } catch (err: Exception) {
                        call.reject(
                            err.message ?: "No se pudo abrir el instalador del paquete.",
                            err
                        )
                    }
                }
            } catch (cancelled: CancellationException) {
                call.reject("Actualización cancelada")
                throw cancelled
            } catch (error: Exception) {
                call.reject(
                    error.message ?: "No se pudo descargar la actualización.",
                    error
                )
            }
        }
    }

    @PluginMethod
    fun installPendingUpdate(call: PluginCall) {
        if (!ensureUnlocked(call)) return
        main.post {
            try {
                val status = AppUpdater.tryInstallPending(activity ?: context)
                call.resolve(JSObject().put("status", status))
            } catch (err: Exception) {
                call.reject(
                    err.message ?: "No se pudo iniciar la instalación pendiente.",
                    err
                )
            }
        }
    }

    @PluginMethod
    fun cancelUpdateDownload(call: PluginCall) {
        AppUpdater.cancelActive(context)
        call.resolve()
    }

    @PluginMethod
    fun cancelMicrophone(call: PluginCall) {
        MicrophoneRecorder.cancelActive()
        call.resolve()
    }

    @PluginMethod
    fun downloadTrack(call: PluginCall) {
        if (!ensureUnlocked(call)) return
        val id = call.getString("youtubeId") ?: call.getString("id") ?: ""
        if (id.isBlank()) {
            call.reject("Falta el identificador de la canción.")
            return
        }
        val title = call.getString("title")
        val artist = call.getString("artist")
        val duration = call.getDouble("duration")?.toLong()
        val thumbnail = call.getString("thumbnail")

        scope.launch {
            try {
                val entry = OfflineDownloads.downloadTrack(
                    context = context,
                    rawId = id,
                    titleHint = title,
                    artistHint = artist,
                    durationHint = duration,
                    thumbnailHint = thumbnail
                ) { progress ->
                    if (!isLocked) {
                        notifyListeners(
                            "onDownloadProgress",
                            JSObject()
                                .put("id", progress.id)
                                .put("progress", progress.progress)
                                .put("downloadedBytes", progress.downloadedBytes)
                                .put("totalBytes", progress.totalBytes)
                        )
                    }
                }
                if (isLocked) {
                    call.reject("Acceso bloqueado.")
                    return@launch
                }
                call.resolve(downloadEntryToJson(entry))
            } catch (cancelled: CancellationException) {
                call.reject("Descarga cancelada")
                throw cancelled
            } catch (error: Exception) {
                call.reject(
                    error.message ?: "No se pudo descargar la canción.",
                    error
                )
            }
        }
    }

    @PluginMethod
    fun deleteDownload(call: PluginCall) {
        if (!ensureUnlocked(call)) return
        val id = call.getString("youtubeId") ?: call.getString("id") ?: ""
        if (id.isBlank()) {
            call.reject("Falta el identificador de la canción.")
            return
        }
        scope.launch {
            val deleted = OfflineDownloads.deleteDownload(context, id)
            call.resolve(JSObject().put("id", id).put("deleted", deleted))
        }
    }

    @PluginMethod
    fun listDownloads(call: PluginCall) {
        if (!ensureUnlocked(call)) return
        scope.launch {
            val entries = JSArray()
            OfflineDownloads.listDownloads(context).forEach { entry ->
                entries.put(downloadEntryToJson(entry))
            }
            call.resolve(JSObject().put("entries", entries))
        }
    }

    @PluginMethod
    fun getDownloadedPath(call: PluginCall) {
        if (!ensureUnlocked(call)) return
        val id = call.getString("youtubeId") ?: call.getString("id") ?: ""
        val entry = OfflineDownloads.getEntry(context, id)
        if (entry != null) {
            call.resolve(downloadEntryToJson(entry).put("exists", true))
        } else {
            call.resolve(JSObject().put("exists", false))
        }
    }

    @PluginMethod
    fun importYouTubePlaylist(call: PluginCall) {
        if (!ensureUnlocked(call)) return
        val url = call.getString("url", "")?.trim().orEmpty()
        if (url.isEmpty()) {
            call.reject("Falta el enlace de la playlist.")
            return
        }
        scope.launch {
            try {
                val (name, items) = YouTubeCatalogSearch.importPlaylist(url)
                val entries = JSArray()
                for (item in items) {
                    val obj = JSObject()
                        .put("id", item.id)
                        .put("title", item.title)
                        .put("channel", item.channel)
                        .put("duration", item.duration)
                        .put("category", item.category)
                    if (item.artwork != null) obj.put("artwork", item.artwork)
                    entries.put(obj)
                }
                call.resolve(JSObject().put("name", name).put("entries", entries))
            } catch (cancelled: CancellationException) {
                call.reject("Importación cancelada")
                throw cancelled
            } catch (error: Exception) {
                call.reject(
                    error.message ?: "No se pudo importar la playlist de YouTube.",
                    error
                )
            }
        }
    }

    @PluginMethod
    fun searchCatalog(call: PluginCall) {
        if (!ensureUnlocked(call)) return
        val query = call.getString("query", "")?.trim().orEmpty()
        val filter = call.getString("filter", "music_songs") ?: "music_songs"
        if (query.isEmpty()) {
            call.resolve(JSObject().put("entries", JSArray()))
            return
        }

        scope.launch {
            try {
                val items = YouTubeCatalogSearch.search(query, filter)
                if (isLocked) {
                    call.reject("Acceso bloqueado.")
                    return@launch
                }
                val entries = JSArray()
                for (item in items) {
                    val obj = JSObject()
                        .put("id", item.id)
                        .put("title", item.title)
                        .put("channel", item.channel)
                        .put("duration", item.duration)
                        .put("category", item.category)
                        .put("verified", item.verified)
                    if (item.artwork != null) obj.put("artwork", item.artwork)
                    if (item.description != null) obj.put("description", item.description)
                    entries.put(obj)
                }
                call.resolve(JSObject().put("entries", entries))
            } catch (cancelled: CancellationException) {
                call.reject("Búsqueda cancelada")
                throw cancelled
            } catch (error: Exception) {
                call.reject(
                    error.message ?: "No se pudo consultar el catálogo de YouTube Music.",
                    error
                )
            }
        }
    }

    @PluginMethod
    fun extractAudio(call: PluginCall) {
        if (!ensureUnlocked(call)) return
        val input = call.getString("videoId") ?: call.getString("url") ?: ""
        val refresh = call.getBoolean("refresh", false) == true
        if (input.isBlank()) {
            call.reject("Falta el identificador o URL de YouTube.")
            return
        }

        scope.launch {
            try {
                // Reproducción offline automática si ya existe descarga privada
                val localEntry = OfflineDownloads.getEntry(context, input)
                if (localEntry != null) {
                    val localUri = Uri.fromFile(File(localEntry.filePath)).toString()
                    val sources = JSArray().put(localUri)
                    call.resolve(
                        JSObject()
                            .put("videoId", localEntry.youtubeId)
                            .put("url", localUri)
                            .put("sources", sources)
                            .put("offline", true)
                            .put("mimeType", if (localEntry.filePath.endsWith(".webm")) "audio/webm" else "audio/mp4")
                            .put("bitrate", 128)
                            .put("userAgent", OkHttpDownloader.USER_AGENT)
                            .put("headers", JSObject())
                    )
                    return@launch
                }

                val extracted = YouTubeAudioExtractor.extract(input, refresh)
                if (isLocked) {
                    call.reject("Acceso bloqueado.")
                    return@launch
                }
                val sources = JSArray()
                extracted.sources.forEach { sources.put(it) }
                val headers = JSObject()
                extracted.headers.forEach { (key, value) -> headers.put(key, value) }

                call.resolve(
                    JSObject()
                        .put("videoId", extracted.videoId)
                        .put("url", extracted.url)
                        .put("sources", sources)
                        .put("offline", false)
                        .put("mimeType", extracted.mimeType)
                        .put("bitrate", extracted.bitrate)
                        .put("userAgent", extracted.userAgent)
                        .put("headers", headers)
                )
            } catch (cancelled: CancellationException) {
                call.reject("Extracción cancelada")
                throw cancelled
            } catch (error: Exception) {
                call.reject(
                    error.message ?: "No se pudo extraer el audio de YouTube.",
                    error
                )
            }
        }
    }

    @PluginMethod
    fun chooseFile(call: PluginCall) {
        if (!ensureUnlocked(call)) return
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT)
            .addCategory(Intent.CATEGORY_OPENABLE)
            .setType("audio/*")
        startActivityForResult(call, intent, "selected")
    }

    @ActivityCallback
    private fun selected(call: PluginCall, result: ActivityResult) {
        val uri = result.data?.data
        if (result.resultCode != Activity.RESULT_OK || uri == null || uri.scheme != "content") {
            call.reject("Selección cancelada")
            return
        }
        files.add(uri)
        call.resolve(JSObject().put("source", uri.toString()))
    }

    @PluginMethod
    fun play(call: PluginCall) {
        if (!ensureUnlocked(call)) return
        val rawSource = call.getString("source", "")?.trim().orEmpty()
        val videoId = call.getString("id", "")?.trim().orEmpty()
        val title = call.getString("title", "") ?: ""
        val artist = call.getString("artist", "") ?: ""
        val artwork = call.getString("artwork", "")?.takeIf { it.isNotBlank() }
        val duration = call.getDouble("duration", 0.0) ?: 0.0
        val vol = (call.getDouble("volume", 1.0) ?: 1.0).toFloat().coerceIn(0f, 1f)

        val passedSources = ArrayList<String>()
        val rawSourcesArray = call.getArray("sources")
        if (rawSourcesArray != null) {
            for (i in 0 until rawSourcesArray.length()) {
                val candidate = runCatching { rawSourcesArray.getString(i) }.getOrNull()?.trim().orEmpty()
                if (candidate.isNotEmpty() && candidate !in passedSources) {
                    passedSources.add(candidate)
                }
            }
        }
        if (rawSource.isNotEmpty() && rawSource !in passedSources) {
            passedSources.add(0, rawSource)
        }

        val trackMeta = QueuedTrack(
            id = videoId,
            title = title,
            artist = artist,
            artwork = artwork,
            duration = duration
        )
        PlaybackWakeLocks.acquire(context, 45_000L)

        // Siempre priorizar copia offline privada si existe en disco
        val offlineEntry = if (videoId.isNotEmpty()) {
            OfflineDownloads.getEntry(context, videoId)
        } else {
            null
        }
        if (offlineEntry != null) {
            main.post {
                if (isLocked) {
                    call.reject("Acceso bloqueado.")
                    return@post
                }
                val request = ++generation
                currentVolume = vol
                activeTrack = trackMeta
                activeIsLocalFile = true
                val localUri = Uri.fromFile(File(offlineEntry.filePath))
                activeSources = listOf(localUri.toString())
                activeSourceIndex = 0
                hasRetriedFreshExtract = true
                lastKnownPositionMs = 0L
                handlingTrackEndForGen = -1
                prefetchedNextId = null
                rememberRecentId(videoId)
                val idx = syncedQueue.indexOfFirst { it.id == videoId }
                if (idx >= 0) syncedIndex = idx
                val localCover = offlineEntry.coverPath?.let { File(it) }
                    ?.takeIf { it.isFile && it.length() > 0L }
                    ?.let { Uri.fromFile(it) }
                pending?.reject("Reproducción sustituida")
                pending = call
                applyTrackToController(trackMeta, localUri, localCover, request, 0L)
            }
            return
        }

        if (rawSource.isEmpty() && videoId.isNotEmpty()) {
            val request = ++generation
            scope.launch {
                try {
                    val extracted = YouTubeAudioExtractor.extract(videoId)
                    main.post {
                        if (isLocked || generation != request) {
                            call.reject("Reproducción sustituida")
                            return@post
                        }
                        val validSources = extracted.sources
                            .ifEmpty { listOf(extracted.url) }
                            .filter { isAllowedPlaybackUri(Uri.parse(it)) }
                        if (validSources.isEmpty()) {
                            call.reject("Origen de audio no permitido")
                            return@post
                        }
                        currentVolume = vol
                        activeTrack = trackMeta
                        activeIsLocalFile = false
                        activeSources = validSources
                        activeSourceIndex = 0
                        hasRetriedFreshExtract = false
                        lastKnownPositionMs = 0L
                        handlingTrackEndForGen = -1
                        prefetchedNextId = null
                        rememberRecentId(videoId)
                        val idx = syncedQueue.indexOfFirst { it.id == videoId }
                        if (idx >= 0) syncedIndex = idx
                        pending?.reject("Reproducción sustituida")
                        pending = call
                        applyTrackToController(trackMeta, Uri.parse(validSources[0]), null, request, 0L)
                    }
                } catch (cancelled: CancellationException) {
                    call.reject("Reproducción cancelada")
                    throw cancelled
                } catch (error: Exception) {
                    call.reject(
                        error.message ?: "No se pudo extraer el audio de YouTube.",
                        error
                    )
                }
            }
            return
        }

        main.post {
            if (isLocked) {
                call.reject("Acceso bloqueado.")
                return@post
            }
            val uri = Uri.parse(rawSource)
            if (!isAllowedPlaybackUri(uri)) {
                call.reject("Origen de audio no permitido")
                return@post
            }
            val validSources = passedSources.filter { isAllowedPlaybackUri(Uri.parse(it)) }
                .ifEmpty { listOf(rawSource) }
            val request = ++generation
            currentVolume = vol
            activeTrack = trackMeta
            activeIsLocalFile = uri.scheme == "file" || uri.scheme == "content"
            activeSources = validSources
            activeSourceIndex = 0
            hasRetriedFreshExtract = false
            lastKnownPositionMs = 0L
            handlingTrackEndForGen = -1
            prefetchedNextId = null
            rememberRecentId(videoId)
            val idx = syncedQueue.indexOfFirst { it.id == videoId }
            if (idx >= 0) syncedIndex = idx
            pending?.reject("Reproducción sustituida")
            pending = call
            applyTrackToController(trackMeta, uri, null, request, 0L)
        }
    }

    private fun playQueuedTrackNatively(track: QueuedTrack, existingRequest: Int? = null) {
        val request = existingRequest ?: ++generation
        pending?.reject("Reproducción sustituida")
        pending = null
        handlingTrackEndForGen = -1
        lastKnownPositionMs = 0L
        activeTrack = track

        val offlineEntry = OfflineDownloads.getEntry(context, track.id)
        if (offlineEntry != null) {
            val localUri = Uri.fromFile(File(offlineEntry.filePath))
            val localCover = offlineEntry.coverPath?.let { File(it) }
                ?.takeIf { it.isFile && it.length() > 0L }
                ?.let { Uri.fromFile(it) }
            activeIsLocalFile = true
            activeSources = listOf(localUri.toString())
            activeSourceIndex = 0
            hasRetriedFreshExtract = true
            applyTrackToController(track, localUri, localCover, request, 0L)
            return
        }

        scope.launch {
            try {
                var extracted = YouTubeAudioExtractor.extract(track.id, forceRefresh = false)
                var validSources = extracted.sources
                    .ifEmpty { listOf(extracted.url) }
                    .filter { isAllowedPlaybackUri(Uri.parse(it)) }
                if (validSources.isEmpty()) {
                    extracted = YouTubeAudioExtractor.extract(track.id, forceRefresh = true)
                    validSources = extracted.sources
                        .ifEmpty { listOf(extracted.url) }
                        .filter { isAllowedPlaybackUri(Uri.parse(it)) }
                }
                main.post {
                    if (isLocked || generation != request) return@post
                    if (validSources.isEmpty()) {
                        PlaybackWakeLocks.release()
                        notifyListeners("onStateChange", status().put("id", track.id).put("error", true))
                        return@post
                    }
                    activeIsLocalFile = false
                    activeSources = validSources
                    activeSourceIndex = 0
                    hasRetriedFreshExtract = false
                    applyTrackToController(track, Uri.parse(validSources[0]), null, request, 0L)
                }
            } catch (_: CancellationException) {
            } catch (_: Throwable) {
                main.post {
                    if (isLocked || generation != request) return@post
                    PlaybackWakeLocks.release()
                    notifyListeners("onStateChange", status().put("id", track.id).put("error", true))
                }
            }
        }
    }

    private fun applyTrackToController(
        track: QueuedTrack,
        uri: Uri,
        offlineArtwork: Uri?,
        request: Int,
        startPositionMs: Long
    ) {
        val future = connection ?: MediaController.Builder(
            context,
            SessionToken(context, ComponentName(context, PlaybackService::class.java))
        ).setListener(this).buildAsync().also { connection = it }

        future.addListener({
            if (isLocked || generation != request) return@addListener
            try {
                val player = future.get()
                if (controller == null) player.addListener(this)
                controller = player
                val metadata = MediaMetadata.Builder()
                    .setTitle(track.title)
                    .setArtist(track.artist)
                    .setMediaType(MediaMetadata.MEDIA_TYPE_MUSIC)
                if (offlineArtwork != null && isAllowedArtwork(offlineArtwork)) {
                    metadata.setArtworkUri(offlineArtwork)
                } else if (!track.artwork.isNullOrBlank()) {
                    val artwork = Uri.parse(track.artwork)
                    if (isAllowedArtwork(artwork)) metadata.setArtworkUri(artwork)
                }
                val item = MediaItem.Builder()
                    .setMediaId(track.id)
                    .setUri(uri)
                    .setMediaMetadata(metadata.build())
                    .build()
                if (startPositionMs > 0L) {
                    player.setMediaItem(item, startPositionMs)
                } else {
                    player.setMediaItem(item)
                }
                player.volume = currentVolume
                player.prepare()
                player.play()
            } catch (error: Exception) {
                PlaybackWakeLocks.release()
                val activeCall = pending
                pending = null
                if (activeCall != null) {
                    activeCall.reject("No se pudo iniciar Media3", error)
                } else {
                    notifyListeners("onStateChange", status().put("id", track.id).put("error", true))
                }
            }
        }, ContextCompat.getMainExecutor(context))
    }

    @PluginMethod
    fun control(call: PluginCall) {
        val action = call.getString("action")
        if (action == "unlock") {
            isLocked = false
            call.resolve()
            return
        }
        if (action == "lock") {
            isLocked = true
            AppUpdater.cancelActive(context)
            MicrophoneRecorder.cancelActive()
            scope.coroutineContext.cancelChildren()
            YouTubeAudioExtractor.clearCache()
            YouTubeCatalogSearch.clearCache()
        }
        main.post {
            val player = controller
            when (action) {
                "pause" -> {
                    PlaybackWakeLocks.release()
                    player?.pause()
                }
                "resume" -> if (!isLocked) {
                    PlaybackWakeLocks.acquire(context, 15_000L)
                    player?.play()
                }
                "seek" -> if (!isLocked) {
                    val posMs = ((call.getDouble("value") ?: 0.0) * 1000).toLong().coerceAtLeast(0L)
                    lastKnownPositionMs = posMs
                    player?.seekTo(posMs)
                }
                "volume" -> {
                    currentVolume = (call.getDouble("value") ?: 1.0).toFloat().coerceIn(0f, 1f)
                    player?.volume = currentVolume
                }
                "stop", "lock" -> {
                    generation++
                    handlingTrackEndForGen = -1
                    prefetchedNextId = null
                    activeTrack = null
                    activeSources = emptyList()
                    activeSourceIndex = 0
                    lastKnownPositionMs = 0L
                    PlaybackWakeLocks.release()
                    pending?.reject("Reproducción cancelada")
                    pending = null
                    main.removeCallbacks(tick)
                    player?.stop()
                    player?.clearMediaItems()
                    if (action == "lock") {
                        syncedQueue.clear()
                        syncedIndex = 0
                        recentPlayedIds.clear()
                        release()
                    }
                }
            }
            call.resolve()
        }
    }

    private fun release() {
        PlaybackWakeLocks.release()
        files.clear()
        controller?.removeListener(this)
        connection?.let { MediaController.releaseFuture(it) }
        controller = null
        connection = null
        context.stopService(Intent(context, PlaybackService::class.java))
    }

    override fun handleOnDestroy() {
        isLocked = true
        generation++
        PlaybackWakeLocks.release()
        AppUpdater.cancelActive(context)
        MicrophoneRecorder.cancelActive()
        scope.cancel()
        YouTubeAudioExtractor.clearCache()
        YouTubeCatalogSearch.clearCache()
        main.removeCallbacks(tick)
        controller?.stop()
        release()
    }
}
