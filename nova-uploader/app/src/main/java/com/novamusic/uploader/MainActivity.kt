package com.novamusic.uploader

import android.Manifest
import android.app.Activity
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.view.Gravity
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import androidx.appcompat.app.AppCompatActivity
import androidx.core.app.ActivityCompat
import androidx.core.content.ContextCompat
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import java.util.concurrent.Executors

class MainActivity : AppCompatActivity() {
    private val executor = Executors.newSingleThreadExecutor()
    private lateinit var email: EditText
    private lateinit var password: EditText
    private lateinit var status: TextView
    private val pickAudio = 4102

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(this, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            ActivityCompat.requestPermissions(this, arrayOf(Manifest.permission.POST_NOTIFICATIONS), 4103)
        }
        buildScreen()
        AuthStore.email(this)?.let { email.setText(it); status.text = "Cuenta conectada: $it" }
    }

    private fun buildScreen() {
        val root = LinearLayout(this).apply {
            orientation = LinearLayout.VERTICAL
            setPadding(28, 42, 28, 28)
            gravity = Gravity.CENTER_HORIZONTAL
            setBackgroundColor(android.graphics.Color.rgb(16, 24, 32))
        }
        fun label(value: String, size: Float) = TextView(this).apply {
            text = value; textSize = size; setTextColor(android.graphics.Color.WHITE)
        }
        root.addView(label("NOVA UPLOADER", 25f))
        root.addView(label("Subidas de música en segundo plano", 14f))
        email = EditText(this).apply { hint = "Correo de administrador"; setSingleLine(true); setTextColor(-1); setHintTextColor(0xffb0bec5.toInt()) }
        password = EditText(this).apply { hint = "Contraseña"; inputType = 129; setSingleLine(true); setTextColor(-1); setHintTextColor(0xffb0bec5.toInt()) }
        root.addView(email, params()); root.addView(password, params())
        root.addView(Button(this).apply { text = "Iniciar sesión"; setOnClickListener { signIn() } }, params())
        root.addView(Button(this).apply { text = "Seleccionar canciones"; setOnClickListener { openPicker() } }, params())
        status = label("Inicia sesión con tu cuenta administradora de NOVA MUSIC.", 14f)
        status.setPadding(0, 24, 0, 0); root.addView(status, params())
        root.addView(label("Las subidas continúan mediante Android incluso si cierras esta aplicación. Se requiere conexión a internet.", 12f), params())
        setContentView(root)
    }

    private fun params() = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT).apply { topMargin = 14 }

    private fun signIn() {
        val user = email.text.toString().trim(); val pass = password.text.toString()
        if (user.isBlank() || pass.isBlank()) { status.text = "Escribe tu correo y contraseña."; return }
        status.text = "Verificando cuenta…"
        executor.execute {
            try {
                val session = NovaApi.signIn(user, pass)
                AuthStore.save(this, session.accessToken, session.refreshToken, session.userId, user)
                runOnUiThread { password.text.clear(); status.text = "Sesión iniciada: $user" }
            } catch (e: Exception) { runOnUiThread { status.text = e.message ?: "No se pudo iniciar sesión." } }
        }
    }

    private fun openPicker() {
        if (AuthStore.access(this) == null) { status.text = "Primero inicia sesión como administrador."; return }
        val intent = Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
            addCategory(Intent.CATEGORY_OPENABLE); type = "audio/*"
            putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
        }
        startActivityForResult(intent, pickAudio)
    }

    @Deprecated("Activity result retained for broad Android compatibility")
    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        super.onActivityResult(requestCode, resultCode, data)
        if (requestCode != pickAudio || resultCode != Activity.RESULT_OK || data == null) return
        val uris = mutableListOf<Uri>()
        data.clipData?.let { clip -> for (i in 0 until clip.itemCount) uris.add(clip.getItemAt(i).uri) }
        data.data?.let { if (uris.isEmpty()) uris.add(it) }
        if (uris.isEmpty()) return
        val requests = uris.map { uri ->
            contentResolver.takePersistableUriPermission(uri, Intent.FLAG_GRANT_READ_URI_PERMISSION)
            OneTimeWorkRequestBuilder<UploadWorker>()
                .setInputData(UploadWorker.input(uri.toString()))
                .setConstraints(Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build())
                .addTag("nova-audio-upload").build()
        }
        var chain = WorkManager.getInstance(this).beginUniqueWork("nova-upload-queue", ExistingWorkPolicy.APPEND_OR_REPLACE, requests.first())
        requests.drop(1).forEach { chain = chain.then(it) }
        chain.enqueue()
        status.text = "${uris.size} canción(es) agregada(s) a la cola. Puedes salir de la aplicación."
    }

    override fun onDestroy() { executor.shutdown(); super.onDestroy() }
}
