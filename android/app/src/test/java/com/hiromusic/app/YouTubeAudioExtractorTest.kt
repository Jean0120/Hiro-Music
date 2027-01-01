package com.hiromusic.app

import kotlinx.coroutines.runBlocking
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.file.Files
import java.util.concurrent.TimeUnit

class YouTubeAudioExtractorTest {
    @Test
    fun parsesValidYouTubeIdsAndRejectsInvalidInputs() {
        assertEquals("XVQOhIVcMj0", YouTubeAudioExtractor.parseVideoId("XVQOhIVcMj0"))
        assertEquals(
            "XVQOhIVcMj0",
            YouTubeAudioExtractor.parseVideoId("https://www.youtube.com/watch?v=XVQOhIVcMj0&list=RD")
        )
        assertEquals(
            "XVQOhIVcMj0",
            YouTubeAudioExtractor.parseVideoId("https://music.youtube.com/watch?v=XVQOhIVcMj0")
        )
        assertEquals(
            "XVQOhIVcMj0",
            YouTubeAudioExtractor.parseVideoId("https://youtu.be/XVQOhIVcMj0?si=abc")
        )
        assertNull(YouTubeAudioExtractor.parseVideoId("https://example.com/watch?v=XVQOhIVcMj0"))
        assertNull(YouTubeAudioExtractor.parseVideoId("not-valid"))
    }

    @Test
    fun validatesOnlyHttpsGoogleVideoAudioUrls() {
        assertTrue(
            YouTubeAudioExtractor.isAllowedAudioUrl(
                "https://rr1---sn-abc.googlevideo.com/videoplayback?expire=9999999999"
            )
        )
        assertFalse(YouTubeAudioExtractor.isAllowedAudioUrl("http://rr1.googlevideo.com/videoplayback"))
        assertFalse(YouTubeAudioExtractor.isAllowedAudioUrl("https://evil.com/videoplayback"))
        assertFalse(YouTubeAudioExtractor.isAllowedAudioUrl("https://user@rr1.googlevideo.com/a"))
    }

    @Test
    fun extractsPlayableDirectAudioStreamAndCachesResult() = runBlocking {
        YouTubeAudioExtractor.clearCache()

        // Mago de Oz - Fiesta Pagana
        val first = YouTubeAudioExtractor.extract("xvVLWSsKjkI")
        assertEquals("xvVLWSsKjkI", first.videoId)
        assertTrue("Expected non-empty sources", first.sources.isNotEmpty())
        assertTrue(
            "Expected allowed googlevideo URL",
            YouTubeAudioExtractor.isAllowedAudioUrl(first.url)
        )
        assertTrue(
            "Expected audio mimeType, got ${first.mimeType}",
            first.mimeType.startsWith("audio/")
        )
        assertTrue("Expected User-Agent header", first.headers.containsKey("User-Agent"))

        // Second call should hit in-memory cache immediately and return identical instance
        val started = System.nanoTime()
        val cached = YouTubeAudioExtractor.extract("xvVLWSsKjkI")
        val elapsedMs = (System.nanoTime() - started) / 1_000_000
        assertEquals(first.url, cached.url)
        assertTrue("Expected instant cache hit (< 100ms), got ${elapsedMs}ms", elapsedMs < 100)

        // Verify the extracted stream URL is actually reachable and serves audio bytes
        val client = OkHttpClient.Builder()
            .connectTimeout(15, TimeUnit.SECONDS)
            .readTimeout(15, TimeUnit.SECONDS)
            .build()
        val reqBuilder = Request.Builder()
            .url(first.url)
            .post(byteArrayOf(0x78, 0x00).toRequestBody(null))
            .header("Range", "bytes=0-1023")
        first.headers.forEach { (k, v) -> reqBuilder.header(k, v) }

        client.newCall(reqBuilder.build()).execute().use { response ->
            assertTrue(
                "Expected 200 or 206 from googlevideo, got ${response.code}",
                response.code == 200 || response.code == 206
            )
            val contentType = response.header("Content-Type")
            assertNotNull("Expected Content-Type header", contentType)
            assertTrue(
                "Expected audio Content-Type, got $contentType",
                contentType!!.startsWith("audio/") || contentType.startsWith("application/octet-stream")
            )
            val bytes = response.body?.bytes() ?: ByteArray(0)
            assertTrue("Expected non-empty audio chunk, got ${bytes.size}", bytes.isNotEmpty())
        }
    }

    @Test
    fun searchesYouTubeMusicSongsForQlooCleanly() = runBlocking {
        YouTubeCatalogSearch.clearCache()
        val songs = YouTubeCatalogSearch.search("QLOO", "music_songs")
        assertTrue("Expected YouTube Music songs for QLOO", songs.isNotEmpty())
        val top = songs.first()
        assertEquals("song", top.category)
        assertTrue("Expected QLOO in top title, got ${top.title}", top.title.contains("QLOO", ignoreCase = true))
        assertTrue("Expected valid duration, got ${top.duration}", top.duration > 60)
        assertNotNull("Expected square artwork URL", top.artwork)
        assertTrue(YouTubeCatalogSearch.isAllowedArtworkUrl(top.artwork!!))
    }

    @Test
    fun radioTracksFindsRichCleanCandidatesForCollaborativeSongs() = runBlocking {
        YouTubeCatalogSearch.clearCache()
        val radio = YouTubeCatalogSearch.radioTracks(
            videoId = "F9viEDm36uk",
            title = "QLOO*",
            artist = "Young Cister & Kreamly"
        )
        assertTrue("Expected at least 6 radio tracks for collaborative song, got ${radio.size}", radio.size >= 6)
        assertFalse("Current videoId must be excluded", radio.any { it.id == "F9viEDm36uk" })
        assertTrue(
            "All radio tracks must be clean and < 600s",
            radio.all { YouTubeCatalogSearch.isCleanRadioCandidate(it, "F9viEDm36uk") }
        )
    }

    @Test
    fun offlineDownloadsIndexValidatesOwnershipAndDeletesCleanly() {
        val tempRoot = Files.createTempDirectory("hiro-downloads-test").toFile()
        try {
            val outsideFile = Files.createTempFile("outside-audio", ".m4a").toFile()
            outsideFile.writeBytes(byteArrayOf(1, 2, 3, 4))
            assertFalse(OfflineDownloads.isOwnedDownloadFile(tempRoot, outsideFile))

            val trackDir = File(tempRoot, "F9viEDm36uk").apply { mkdirs() }
            val audioFile = File(trackDir, "audio.m4a").apply { writeBytes(ByteArray(128) { 7 }) }
            assertTrue(OfflineDownloads.isOwnedDownloadFile(tempRoot, audioFile))

            val indexFile = File(tempRoot, "index.json")
            indexFile.writeText(
                """
                {
                  "entries": [
                    {
                      "id": "F9viEDm36uk",
                      "youtubeId": "F9viEDm36uk",
                      "title": "QLOO*",
                      "artist": "Young Cister",
                      "duration": 147,
                      "filePath": "${audioFile.absolutePath.replace("\\", "\\\\")}",
                      "sizeBytes": 128
                    }
                  ]
                }
                """.trimIndent()
            )

            val listed = OfflineDownloads.listDownloadsInDir(tempRoot)
            assertEquals(1, listed.size)
            assertEquals("QLOO*", listed.first().title)
            assertNotNull(OfflineDownloads.getEntryInDir(tempRoot, "F9viEDm36uk"))

            assertTrue(OfflineDownloads.deleteDownloadInDir(tempRoot, "F9viEDm36uk"))
            assertNull(OfflineDownloads.getEntryInDir(tempRoot, "F9viEDm36uk"))
            assertFalse(audioFile.exists())
            outsideFile.delete()
        } finally {
            tempRoot.deleteRecursively()
        }
    }

    @Test
    fun appUpdaterValidatesHttpsUrlAndApkZipHeader() {
        assertTrue(
            AppUpdater.isAllowedHttpsUpdateUrl(
                "https://boxvpzoccvvimjpqqypb.supabase.co/storage/v1/object/sign/releases/Hiro.apk?token=xyz"
            )
        )
        assertFalse(AppUpdater.isAllowedHttpsUpdateUrl("http://example.com/Hiro.apk"))
        assertFalse(AppUpdater.isAllowedHttpsUpdateUrl("https://user:pass@example.com/Hiro.apk"))

        val validApk = Files.createTempFile("hiro-valid", ".apk").toFile()
        val invalidApk = Files.createTempFile("hiro-invalid", ".apk").toFile()
        try {
            val zipBytes = ByteArray(40 * 1024)
            zipBytes[0] = 0x50
            zipBytes[1] = 0x4B
            zipBytes[2] = 0x03
            zipBytes[3] = 0x04
            validApk.writeBytes(zipBytes)
            assertTrue(AppUpdater.hasValidZipMagic(validApk))

            val htmlBytes = "<html>Error</html>".toByteArray().copyOf(40 * 1024)
            invalidApk.writeBytes(htmlBytes)
            assertFalse(AppUpdater.hasValidZipMagic(invalidApk))
        } finally {
            validApk.delete()
            invalidApk.delete()
        }
    }
}
