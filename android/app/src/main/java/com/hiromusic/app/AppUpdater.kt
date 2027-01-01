package com.hiromusic.app

import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.Settings
import androidx.core.content.FileProvider
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ensureActive
import kotlinx.coroutines.withContext
import okhttp3.Call
import okhttp3.Request
import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.net.URI
import kotlin.coroutines.coroutineContext

data class AppUpdateProgress(
    val percent: Int,
    val downloadedBytes: Long,
    val totalBytes: Long
)

object AppUpdater {
    private const val APK_FILE_NAME = "Hiro-Music-update.apk"
    private const val PART_FILE_NAME = "Hiro-Music-update.apk.part"

    @Volatile
    private var activeCall: Call? = null

    @Volatile
    private var pendingApkPath: String? = null

    fun updatesDir(context: Context): File = File(context.cacheDir, "updates")

    fun isAllowedHttpsUpdateUrl(rawUrl: String): Boolean {
        val uri = runCatching { URI(rawUrl.trim()) }.getOrNull() ?: return false
        val host = uri.host?.lowercase().orEmpty()
        return uri.scheme?.lowercase() == "https" &&
            host.isNotEmpty() &&
            uri.userInfo == null
    }

    fun hasValidZipMagic(file: File): Boolean {
        if (!file.isFile || file.length() < 32L * 1024L) return false
        val header = ByteArray(4)
        val read = try {
            FileInputStream(file).use { it.read(header) }
        } catch (_: Throwable) {
            return false
        }
        return read == 4 &&
            header[0] == 0x50.toByte() &&
            header[1] == 0x4B.toByte() &&
            header[2] == 0x03.toByte() &&
            header[3] == 0x04.toByte()
    }

    fun cancelActive(context: Context? = null) {
        activeCall?.cancel()
        activeCall = null
        if (context != null) {
            runCatching { File(updatesDir(context), PART_FILE_NAME).delete() }
        }
    }

    suspend fun downloadApk(
        context: Context,
        url: String,
        onProgress: (AppUpdateProgress) -> Unit
    ): File = withContext(Dispatchers.IO) {
        val trimmed = url.trim()
        if (!isAllowedHttpsUpdateUrl(trimmed)) {
            throw IllegalArgumentException("URL de actualización no válida.")
        }

        cancelActive()
        pendingApkPath = null

        val dir = updatesDir(context)
        if (!dir.exists() && !dir.mkdirs()) {
            throw IOException("No se pudo preparar la carpeta temporal de actualizaciones.")
        }

        val partFile = File(dir, PART_FILE_NAME)
        val finalFile = File(dir, APK_FILE_NAME)
        dir.listFiles()?.forEach { f ->
            runCatching { f.delete() }
        }

        val request = Request.Builder()
            .url(trimmed)
            .header("User-Agent", OkHttpDownloader.USER_AGENT)
            .get()
            .build()

        val call = OkHttpDownloader.httpClient.newCall(request)
        activeCall = call

        try {
            onProgress(AppUpdateProgress(0, 0L, 0L))
            call.execute().use { response ->
                if (!response.isSuccessful) {
                    throw IOException("No se pudo descargar el APK (HTTP ${response.code}).")
                }
                val body = response.body
                    ?: throw IOException("Respuesta vacía al descargar la actualización.")
                val totalBytes = body.contentLength().coerceAtLeast(0L)

                FileOutputStream(partFile).use { output ->
                    body.byteStream().use { input ->
                        val buffer = ByteArray(32 * 1024)
                        var downloaded = 0L
                        var lastPct = 0
                        var lastEmit = 0L

                        while (true) {
                            coroutineContext.ensureActive()
                            val read = input.read(buffer)
                            if (read <= 0) break
                            output.write(buffer, 0, read)
                            downloaded += read

                            val now = System.currentTimeMillis()
                            val pct = if (totalBytes > 0L) {
                                ((downloaded * 100L) / totalBytes).toInt().coerceIn(0, 99)
                            } else {
                                -1
                            }
                            if ((pct >= 0 && pct >= lastPct + 1) || now - lastEmit >= 120L) {
                                if (pct >= 0) lastPct = pct
                                lastEmit = now
                                onProgress(
                                    AppUpdateProgress(
                                        percent = if (pct >= 0) pct else 0,
                                        downloadedBytes = downloaded,
                                        totalBytes = totalBytes
                                    )
                                )
                            }
                        }
                    }
                    output.fd.sync()
                }
            }

            coroutineContext.ensureActive()
            if (!hasValidZipMagic(partFile)) {
                partFile.delete()
                throw IOException("El archivo APK descargado está incompleto o dañado.")
            }

            if (finalFile.exists()) finalFile.delete()
            if (!partFile.renameTo(finalFile) || !finalFile.isFile) {
                partFile.delete()
                throw IOException("No se pudo guardar el APK descargado.")
            }

            val finalSize = finalFile.length()
            onProgress(AppUpdateProgress(100, finalSize, finalSize))
            finalFile
        } catch (cancelled: CancellationException) {
            partFile.delete()
            throw cancelled
        } catch (error: Throwable) {
            partFile.delete()
            if (call.isCanceled()) {
                throw CancellationException("Descarga de actualización cancelada.")
            }
            throw error
        } finally {
            if (activeCall === call) {
                activeCall = null
            }
        }
    }

    fun canRequestInstalls(context: Context): Boolean {
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            context.packageManager.canRequestPackageInstalls()
        } else {
            true
        }
    }

    fun installOrRequestPermission(context: Context, apkFile: File): String {
        if (!hasValidZipMagic(apkFile)) {
            throw IllegalStateException("No se encontró un archivo APK válido para instalar.")
        }
        if (!canRequestInstalls(context)) {
            pendingApkPath = apkFile.absolutePath
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                val settingsIntent = Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:${context.packageName}")
                ).apply {
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                context.startActivity(settingsIntent)
            }
            return "permission_required"
        }

        pendingApkPath = null
        launchPackageInstaller(context, apkFile)
        return "installing"
    }

    fun tryInstallPending(context: Context): String {
        val candidatePath = pendingApkPath
        val file = if (!candidatePath.isNullOrBlank()) {
            File(candidatePath)
        } else {
            File(updatesDir(context), APK_FILE_NAME)
        }
        if (!hasValidZipMagic(file)) {
            pendingApkPath = null
            return "none"
        }
        if (!canRequestInstalls(context)) {
            return "permission_required"
        }
        pendingApkPath = null
        launchPackageInstaller(context, file)
        return "installing"
    }

    private fun launchPackageInstaller(context: Context, apkFile: File) {
        val apkUri = FileProvider.getUriForFile(
            context,
            "${context.packageName}.fileprovider",
            apkFile
        )
        val installIntent = Intent(Intent.ACTION_VIEW).apply {
            setDataAndType(apkUri, "application/vnd.android.package-archive")
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        }
        context.startActivity(installIntent)
    }
}
