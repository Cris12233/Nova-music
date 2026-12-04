package com.novamusic.uploader

import android.app.NotificationChannel
import android.app.NotificationManager
import android.content.Context
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.work.CoroutineWorker
import androidx.work.ForegroundInfo
import androidx.work.WorkerParameters
import org.json.JSONObject
import java.io.IOException

class UploadWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    companion object {
        private const val CHANNEL = "nova_uploads"
        fun input(uri: String) = androidx.work.workDataOf("uri" to uri)
    }

    override suspend fun doWork(): Result {
        val uri = inputData.getString("uri")?.let(Uri::parse) ?: return Result.failure()
        return try {
            setForeground(createForegroundInfo("Preparando canción…"))
            val state = applicationContext.getSharedPreferences("nova_upload_job_state", Context.MODE_PRIVATE)
            val key = id.toString()
            var audio = state.getString("$key.audio", null)?.let { JSONObject(it) }
            if (audio == null) {
                val token = NovaApi.currentToken(applicationContext)
                audio = try { NovaApi.upload(applicationContext, uri, token) }
                catch (e: IOException) {
                    if (e is NovaHttpException && e.statusCode == 401) NovaApi.upload(applicationContext, uri, NovaApi.refresh(applicationContext)) else throw e
                }
                state.edit().putString("$key.audio", audio.toString()).apply()
            }
            setForeground(createForegroundInfo("Registrando en tu biblioteca…"))
            try { NovaApi.insertSong(applicationContext, NovaApi.currentToken(applicationContext), audio, uri) }
            catch (e: IOException) {
                if (e is NovaHttpException && e.statusCode == 401) NovaApi.insertSong(applicationContext, NovaApi.refresh(applicationContext), audio, uri) else throw e
            }
            state.edit().remove("$key.audio").apply()
            Result.success()
        } catch (e: Exception) {
            if (runAttemptCount < 5 && (e !is NovaHttpException || e.statusCode == 429 || e.statusCode >= 500)) Result.retry() else Result.failure()
        }
    }

    private fun createForegroundInfo(message: String): ForegroundInfo {
        val manager = applicationContext.getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (Build.VERSION.SDK_INT >= 26) manager.createNotificationChannel(NotificationChannel(CHANNEL, "Subidas NOVA MUSIC", NotificationManager.IMPORTANCE_LOW))
        val notification = NotificationCompat.Builder(applicationContext, CHANNEL)
            .setSmallIcon(android.R.drawable.stat_sys_upload).setContentTitle("NOVA Uploader")
            .setContentText(message).setOngoing(true).setOnlyAlertOnce(true).build()
        return if (Build.VERSION.SDK_INT >= 29) ForegroundInfo(id.hashCode(), notification, android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        else ForegroundInfo(id.hashCode(), notification)
    }
}
