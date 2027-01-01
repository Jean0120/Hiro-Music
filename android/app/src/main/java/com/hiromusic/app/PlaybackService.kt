package com.hiromusic.app

import android.app.PendingIntent
import android.content.Intent
import android.os.Bundle
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.ForwardingPlayer
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.datasource.DataSpec
import androidx.media3.datasource.DefaultDataSource
import androidx.media3.datasource.HttpDataSource
import androidx.media3.datasource.ResolvingDataSource
import androidx.media3.datasource.okhttp.OkHttpDataSource
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.source.DefaultMediaSourceFactory
import androidx.media3.exoplayer.upstream.DefaultLoadErrorHandlingPolicy
import androidx.media3.exoplayer.upstream.LoadErrorHandlingPolicy
import androidx.media3.session.MediaSession
import androidx.media3.session.MediaSessionService
import androidx.media3.session.SessionCommand

@UnstableApi
class PlaybackService : MediaSessionService() {
    private lateinit var engine: ExoPlayer
    private lateinit var session: MediaSession

    private val audioSessionListener = object : Player.Listener {
        override fun onAudioSessionIdChanged(audioSessionId: Int) {
            NativeEqualizer.bindAudioSession(audioSessionId)
        }

        override fun onPlaybackStateChanged(playbackState: Int) {
            when (playbackState) {
                Player.STATE_BUFFERING, Player.STATE_ENDED -> {
                    PlaybackWakeLocks.acquire(this@PlaybackService, 45_000L)
                }
                Player.STATE_IDLE -> {
                    if (!engine.playWhenReady) {
                        PlaybackWakeLocks.release()
                    }
                }
                else -> Unit
            }
        }

        override fun onIsPlayingChanged(isPlaying: Boolean) {
            if (isPlaying) {
                // ExoPlayer ya sostiene su propio WAKE_MODE_NETWORK; dejamos un pequeño solape seguro
                PlaybackWakeLocks.acquire(this@PlaybackService, 4_000L)
            }
        }
    }

    override fun onCreate() {
        super.onCreate()
        val youtubePostBody = byteArrayOf(0x78, 0x00)
        val httpFactory = OkHttpDataSource.Factory(OkHttpDownloader.httpClient)
        val baseDataSourceFactory = DefaultDataSource.Factory(this, httpFactory)
        val resolvingDataSourceFactory = ResolvingDataSource.Factory(baseDataSourceFactory) { dataSpec ->
            if (YouTubeAudioExtractor.isAllowedAudioUri(dataSpec.uri)) {
                val headers = YouTubeAudioExtractor.headersForStream(dataSpec.uri.toString())
                val mergedHeaders = LinkedHashMap<String, String>(dataSpec.httpRequestHeaders).apply {
                    putAll(headers)
                }
                dataSpec.buildUpon()
                    .setHttpMethod(DataSpec.HTTP_METHOD_POST)
                    .setHttpBody(youtubePostBody)
                    .setHttpRequestHeaders(mergedHeaders)
                    .build()
            } else {
                dataSpec
            }
        }
        val loadErrorPolicy = object : DefaultLoadErrorHandlingPolicy() {
            override fun getMinimumLoadableRetryCount(dataType: Int): Int = 6

            override fun getRetryDelayMsFor(loadErrorInfo: LoadErrorHandlingPolicy.LoadErrorInfo): Long {
                val cause = loadErrorInfo.exception
                if (cause is HttpDataSource.InvalidResponseCodeException &&
                    (cause.responseCode == 403 || cause.responseCode == 404 || cause.responseCode == 410)
                ) {
                    return C.TIME_UNSET
                }
                return super.getRetryDelayMsFor(loadErrorInfo)
            }
        }
        val mediaSourceFactory = DefaultMediaSourceFactory(resolvingDataSourceFactory)
            .setLoadErrorHandlingPolicy(loadErrorPolicy)

        val audioAttributes = AudioAttributes.Builder()
            .setUsage(C.USAGE_MEDIA)
            .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
            .build()

        engine = ExoPlayer.Builder(this)
            .setMediaSourceFactory(mediaSourceFactory)
            .build()
            .apply {
                setAudioAttributes(audioAttributes, true)
                setHandleAudioBecomingNoisy(true)
                setWakeMode(C.WAKE_MODE_NETWORK)
                addListener(audioSessionListener)
                if (audioSessionId != C.AUDIO_SESSION_ID_UNSET) {
                    NativeEqualizer.bindAudioSession(audioSessionId)
                }
            }

        val transport = object : ForwardingPlayer(engine) {
            override fun getAvailableCommands(): Player.Commands = super.getAvailableCommands().buildUpon()
                .add(Player.COMMAND_SEEK_TO_NEXT)
                .add(Player.COMMAND_SEEK_TO_PREVIOUS)
                .add(Player.COMMAND_SEEK_TO_NEXT_MEDIA_ITEM)
                .add(Player.COMMAND_SEEK_TO_PREVIOUS_MEDIA_ITEM)
                .build()

            override fun isCommandAvailable(command: Int) = availableCommands.contains(command)
            override fun hasNextMediaItem() = true
            override fun hasPreviousMediaItem() = true
            override fun seekToNext() = skip("onNext")
            override fun seekToNextMediaItem() = skip("onNext")
            override fun seekToPrevious() = skip("onPrevious")
            override fun seekToPreviousMediaItem() = skip("onPrevious")
        }

        val open = PendingIntent.getActivity(
            this,
            0,
            Intent(this, MainActivity::class.java),
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT
        )
        session = MediaSession.Builder(this@PlaybackService, transport)
            .setSessionActivity(open)
            .build()
    }

    private fun skip(action: String) {
        session.broadcastCustomCommand(SessionCommand(action, Bundle.EMPTY), Bundle.EMPTY)
    }

    override fun onGetSession(controllerInfo: MediaSession.ControllerInfo): MediaSession? =
        if (controllerInfo.packageName == packageName || controllerInfo.isTrusted) session else null

    override fun onTaskRemoved(rootIntent: Intent?) {
        PlaybackWakeLocks.release()
        engine.stop()
        stopSelf()
    }

    override fun onDestroy() {
        PlaybackWakeLocks.release()
        engine.removeListener(audioSessionListener)
        NativeEqualizer.release()
        session.release()
        engine.release()
        super.onDestroy()
    }
}
