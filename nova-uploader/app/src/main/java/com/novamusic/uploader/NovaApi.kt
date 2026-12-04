package com.novamusic.uploader

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import android.media.MediaMetadataRetriever
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.MultipartBody
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody
import okio.BufferedSink
import org.json.JSONObject
import java.io.IOException
import java.util.concurrent.TimeUnit

data class NovaSession(val accessToken: String, val refreshToken: String, val userId: String)
class NovaHttpException(val statusCode: Int, message: String) : IOException(message)

object NovaApi {
    const val SUPABASE_URL = "https://bmjcqyhradntfxftydqx.supabase.co"
    const val SUPABASE_KEY = "sb_publishable_XaSo-8PXkhGvrqK_jxrezg_DZAWkCM_"
    const val API_URL = "https://nova-mega-server.de.deplexo.com"
    val http = OkHttpClient.Builder().connectTimeout(45, TimeUnit.SECONDS)
        .readTimeout(10, TimeUnit.MINUTES).writeTimeout(10, TimeUnit.MINUTES)
        .callTimeout(12, TimeUnit.MINUTES).retryOnConnectionFailure(true).build()

    fun signIn(email: String, password: String): NovaSession {
        val body = JSONObject().put("email", email).put("password", password)
        val request = Request.Builder().url("$SUPABASE_URL/auth/v1/token?grant_type=password")
            .addHeader("apikey", SUPABASE_KEY)
            .post(body.toString().toRequestBody("application/json".toMediaTypeOrNull())).build()
        http.newCall(request).execute().use { response ->
            val json = JSONObject(response.body?.string().orEmpty())
            if (!response.isSuccessful) throw IOException(json.optString("msg", json.optString("message", "Credenciales incorrectas o acceso no válido.")))
            return NovaSession(json.getString("access_token"), json.getString("refresh_token"), json.getJSONObject("user").getString("id"))
        }
    }

    fun refresh(context: Context): String {
        val refresh = AuthStore.refresh(context) ?: throw IOException("Inicia sesión nuevamente.")
        val body = JSONObject().put("refresh_token", refresh)
        val request = Request.Builder().url("$SUPABASE_URL/auth/v1/token?grant_type=refresh_token")
            .addHeader("apikey", SUPABASE_KEY)
            .post(body.toString().toRequestBody("application/json".toMediaTypeOrNull())).build()
        http.newCall(request).execute().use { response ->
            val json = JSONObject(response.body?.string().orEmpty())
            if (!response.isSuccessful) throw IOException("La sesión venció. Abre NOVA Uploader e inicia sesión otra vez.")
            val access = json.getString("access_token")
            AuthStore.updateTokens(context, access, json.optString("refresh_token", refresh))
            return access
        }
    }

    fun currentToken(context: Context) = AuthStore.access(context) ?: refresh(context)

    fun upload(context: Context, uri: Uri, token: String): JSONObject {
        val resolver = context.contentResolver
        val name = resolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) it.getString(0) else null } ?: "audio"
        val mime = resolver.getType(uri) ?: "application/octet-stream"
        val fileBody = object : RequestBody() {
            override fun contentType() = mime.toMediaTypeOrNull()
            override fun contentLength(): Long = resolver.openAssetFileDescriptor(uri, "r")?.use { it.length } ?: -1L
            override fun writeTo(sink: BufferedSink) {
                resolver.openInputStream(uri)?.use { input ->
                    val buffer = ByteArray(64 * 1024)
                    while (true) { val read = input.read(buffer); if (read < 0) break; sink.write(buffer, 0, read) }
                } ?: throw IOException("No se pudo leer el archivo seleccionado.")
            }
        }
        val form = MultipartBody.Builder().setType(MultipartBody.FORM).addFormDataPart("file", name, fileBody).build()
        val request = Request.Builder().url("$API_URL/upload").header("Authorization", "Bearer $token").post(form).build()
        http.newCall(request).execute().use { response ->
            val json = JSONObject(response.body?.string().orEmpty())
            if (!response.isSuccessful) throw NovaHttpException(response.code, json.optString("error", "Error subiendo audio (${response.code})."))
            if (!json.optBoolean("success") || json.optString("storage_provider") != "evogb") throw IOException("Evogb no confirmó la subida.")
            return json
        }
    }

    fun metadata(context: Context, uri: Uri): Triple<String, String, String?> {
        val name = context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { if (it.moveToFirst()) it.getString(0) else null } ?: "Canción"
        val fallback = name.substringBeforeLast('.', name).ifBlank { "Canción" }
        val retriever = MediaMetadataRetriever()
        return try {
            retriever.setDataSource(context, uri)
            val title = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_TITLE)?.takeIf { it.isNotBlank() } ?: fallback
            val artist = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ARTIST)?.takeIf { it.isNotBlank() } ?: "Artista desconocido"
            val album = retriever.extractMetadata(MediaMetadataRetriever.METADATA_KEY_ALBUM)?.takeIf { it.isNotBlank() }
            Triple(title, artist, album)
        } catch (_: Exception) { Triple(fallback, "Artista desconocido", null) }
        finally { try { retriever.release() } catch (_: Exception) {} }
    }

    fun insertSong(context: Context, token: String, audio: JSONObject, uri: Uri) {
        val audioPath = audio.getString("audio_path")
        val checkUrl = "$SUPABASE_URL/rest/v1/songs?audio_path=eq.${java.net.URLEncoder.encode(audioPath, "UTF-8")}&select=id&limit=1"
        val check = Request.Builder().url(checkUrl).header("apikey", SUPABASE_KEY)
            .header("Authorization", "Bearer $token").get().build()
        http.newCall(check).execute().use { response ->
            if (!response.isSuccessful) throw NovaHttpException(response.code, "No se pudo comprobar si la canción ya está registrada.")
            val rows = org.json.JSONArray(response.body?.string().orEmpty())
            if (rows.length() > 0) return
        }
        val (title, artist, album) = metadata(context, uri)
        val row = JSONObject().put("title", title).put("artist", artist)
            .put("album", album ?: JSONObject.NULL).put("audio_url", audio.getString("audio_url"))
            .put("audio_path", audio.getString("audio_path")).put("uploaded_by", AuthStore.userId(context))
            .put("is_published", true)
        val request = Request.Builder().url("$SUPABASE_URL/rest/v1/songs")
            .header("apikey", SUPABASE_KEY).header("Authorization", "Bearer $token")
            .header("Content-Type", "application/json").header("Prefer", "return=minimal")
            .post(row.toString().toRequestBody("application/json".toMediaTypeOrNull())).build()
        http.newCall(request).execute().use { response ->
            if (!response.isSuccessful) throw NovaHttpException(response.code, "El audio llegó a Evogb, pero no se pudo registrar en NOVA MUSIC (${response.code}).")
        }
    }

    private fun String.toRequestBody(type: okhttp3.MediaType?) = RequestBody.create(type, this)
}
