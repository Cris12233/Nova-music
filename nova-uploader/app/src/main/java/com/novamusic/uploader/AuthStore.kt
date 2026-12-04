package com.novamusic.uploader
import android.content.Context
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
object AuthStore {
    private const val PREFS = "nova_secure_session"
    private fun prefs(context: Context) = EncryptedSharedPreferences.create(
        context, PREFS,
        MasterKey.Builder(context).setKeyScheme(MasterKey.KeyScheme.AES256_GCM).build(),
        EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
        EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
    )
    fun save(context: Context, access: String, refresh: String, userId: String, email: String) {
        prefs(context).edit().putString("access", access).putString("refresh", refresh)
            .putString("user_id", userId).putString("email", email).apply()
    }
    fun access(context: Context) = prefs(context).getString("access", null)
    fun refresh(context: Context) = prefs(context).getString("refresh", null)
    fun userId(context: Context) = prefs(context).getString("user_id", null)
    fun email(context: Context) = prefs(context).getString("email", null)
    fun updateTokens(context: Context, access: String, refresh: String) {
        prefs(context).edit().putString("access", access).putString("refresh", refresh).apply()
    }
    fun clear(context: Context) { prefs(context).edit().clear().apply() }
}
