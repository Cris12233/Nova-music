# NOVA Uploader (Android)

Aplicación Android independiente para enviar audio a la API existente de NOVA MUSIC y registrar las canciones publicadas en Supabase.

## Qué hace
- Inicio de sesión con la misma cuenta administradora de NOVA MUSIC (Supabase Auth).
- Selección múltiple de archivos mediante el selector del sistema.
- Cola persistente con Android WorkManager y notificación de progreso.
- Envío al endpoint existente `/upload`; el servidor conserva la clave privada de Evogb.
- El backend aplica la permanencia, sin expiración y la descripción `novamusic_catalogo_oficial`.
- Registra título, artista, álbum, enlace, ruta, usuario y publicación en `songs`.
- Guarda los tokens de sesión cifrados con Android Keystore.

## Requisitos
- Android Studio, JDK 17 y Android SDK 35.
- Android 8.0 o posterior.
- Cuenta administradora configurada en NOVA MUSIC.

## Compilar
Abre esta carpeta en Android Studio y espera la sincronización de Gradle. Después usa **Build > Build Bundle(s) / APK(s) > Build APK(s)**.

## Límites y notas
- El backend actual limita cada archivo a 200 MB.
- WorkManager conserva trabajos al cerrar la aplicación y puede reanudarlos cuando vuelve la conexión. Android puede aplazarlos por batería y restricciones del fabricante; conviene excluir NOVA Uploader de la optimización de batería.
- Esta primera versión es un prototipo y requiere pruebas con una cuenta administradora y canciones de prueba antes de usar el catálogo oficial.
- No contiene la clave privada de Evogb y no modifica la página web.
