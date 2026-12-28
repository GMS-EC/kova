# Changelog

Todos los cambios notables de **Kova** se documentan en este archivo.

El formato está basado en [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y este proyecto sigue [Versionado Semántico](https://semver.org/lang/es/).

## [1.0.0] - 2026-12-28

Primera versión estable de **Kova**, explorador de archivos web y panel de administración para servidores Linux.

### Añadido

#### Explorador de archivos y productividad
- Navegación completa de directorios, discos y puntos de montaje del host Linux con indicadores de tipo de sistema de archivos y solo lectura (`RO`).
- Vistas de cuadrícula y lista, vista dividida (*Split View*), paleta de comandos (`Ctrl+K`), atajos de teclado, favoritos fijados y menú contextual.
- Operaciones CRUD completas: crear, renombrar, renombrado masivo por lotes, mover/copiar con árbol de destino, enlaces simbólicos, permisos `chmod`/`chown` y propiedades.
- Actualización en vivo de carpetas mediante WebSocket (`watchfiles`).

#### Subidas, descargas y archivos comprimidos
- Subidas reanudables por bloques (*chunks*) con soporte de carpetas completas y ensamblaje atómico.
- Descarga de archivos con soporte HTTP Range (`206 Partial Content`) y descarga de carpetas o selecciones múltiples en `.zip` al vuelo sin archivos temporales.
- Descarga remota desde URL con validación anti-SSRF en cada redirección.
- Límites configurables de tamaño para subidas (`MAX_UPLOAD_MB`) y descargas remotas (`MAX_REMOTE_DOWNLOAD_MB`).
- Exploración interna, compresión y extracción segura (protección contra *Zip/Tar/7z Slip* y límites anti *zip bomb*) para `.zip`, `.tar`, `.tar.gz` y `.7z`.

#### Visores, editor y multimedia
- Reproductor de video y audio con controles en una sola línea, sondeo `ffprobe`, streaming sincronizado FFmpeg (`fMP4` con remux directo H.264 o transcodificación opcional), selector de pistas de audio y subtítulos embebidos, externos o locales (`.srt`/`.vtt`).
- Visor de imágenes con zoom, rotación y modo presentación (incluyendo `JPG`, `PNG`, `WebP`, `HEIC`/`HEIF`, `AVIF` y `TIFF`).
- Editor de código y texto con CodeMirror 6 y guardado atómico (`os.replace`).
- Visor de PDF y vista previa ligera de documentos de oficina y tablas (`.csv`, `.tsv`, `.docx`, `.xlsx`).

#### Búsqueda, papelera y análisis de almacenamiento
- Índice de búsqueda rápido SQLite FTS5 con filtros por extensión, tamaño y fecha, además de búsqueda dentro del contenido de archivos.
- Papelera con restauración, resolución de colisiones, purga automática por retención y detección de mismo volumen (`st_dev`) para borrados instantáneos.
- Analizador progresivo de uso de disco en segundo plano con progreso en vivo, cancelación, deduplicación de *hardlinks* y tamaño real asignado en disco.
- Detector de archivos duplicados en 3 etapas (tamaño → hash parcial → SHA-256) y cálculo de checksums.

#### Compartición, WebDAV y administración
- Enlaces públicos HTTP con contraseña opcional, expiración y enlaces de solo subida (*File Drop*), además de configuración asistida de recursos Samba (SMB).
- Servidor WebDAV integrado (opcional mediante `WEBDAV_ENABLED`).
- Terminal SSH integrada para administradores (`xterm.js` + `paramiko`) con perfiles guardados (sin persistir contraseñas ni claves privadas) y visor de logs en vivo por WebSocket.
- Copias de seguridad programadas, notificaciones por webhook (`ntfy` / Discord) y registro de auditoría con exportación CSV segura.
- **Modo multi-servidor (Agente):** permite conectar varios servidores Linux a una instancia principal usando la misma imagen con `KOVA_MODE=agent` y `AGENT_TOKEN`, proxy HTTP/WebSocket streaming autenticado, selector de servidor en la barra lateral y pestaña **Servidores** en Ajustes (añadir, probar conexión/latencia, eliminar y copiar `docker-compose.yml`).

#### Seguridad y usuarios
- Sistema multiusuario con roles RBAC (`admin`, `editor`, `viewer`), restricción de carpetas permitidas por usuario y protección contra eliminación del último administrador activo.
- Aislamiento por propietario (`owner_id`) en enlaces compartidos, recursos Samba y trabajos de backup.
- Autenticación mediante contraseña, 2FA (TOTP) con códigos de recuperación atómicos y **Passkeys (WebAuthn/FIDO2)** con verificación de usuario obligatoria (`require_user_verification=True`) y allowlist estricta de origen (`PUBLIC_URL`).
- Revocación de sesiones JWT en servidor (`token_version`) al cerrar sesión, cambiar/restablecer contraseña o desactivar un usuario.
- Recuperación de cuentas para administradores: restablecer contraseña, desactivar 2FA y revocar Passkeys de otros usuarios.
- Sesiones por cookie `HttpOnly`, validación `Origin == Host` (HTTP y WebSockets, bloqueando `Origin: null`), cabeceras de seguridad (`X-Frame-Options: SAMEORIGIN`, `X-Content-Type-Options: nosniff`), limitación de intentos (*rate limiting*) en login/2FA/Passkeys/WebDAV, confinamiento canónico de rutas, neutralización de fórmulas CSV en auditoría y endurecimiento de `ffmpeg`/`ffprobe` (`-protocol_whitelist file,pipe`).
- Protección adicional en subtítulos (`.srt`/`.vtt` con límite de 10 MB), omisión de symlinks en `chmod` recursivo, validación de enlaces en archivos `.7z` y bloqueo de extensiones HTML/SVG inseguras en vista inline.

#### Interfaz, idiomas y experiencia móvil
- Interfaz 100% bilingüe (**Español** / **English**) con tipado estricto (`TranslationKey`) y selector en vivo en **Ajustes → General**, pantalla de inicio de sesión y páginas públicas de enlaces compartidos.
- Ventana modal de **Ajustes** rediseñada con altura uniforme entre todas las pestañas, scroll interno y tarjeta de cambio de contraseña integrada en **Seguridad**.
- Pestaña **Sobre** en Ajustes con detalles de la app, versión tomada automáticamente desde `CHANGELOG.md` y comprobador de actualizaciones en GitHub Releases con comando de actualización copiable para Docker Compose.
- Diseño responsivo mejorado para teléfonos y tablets en cabecera, barra lateral, barra de herramientas, lista de archivos, cuadrícula y modales.
- Páginas de error sobrias y bilingües para enlaces compartidos caducados (`410`), límite de descargas alcanzado (`410`), archivos eliminados (`404`), enlaces no encontrados (`404`) y rutas desconocidas (`404`).
- Temas claro y oscuro con tipografías locales (`IBM Plex Sans` e `IBM Plex Mono`) sin dependencias externas.

#### Despliegue, licencia y CI/CD
- Empaquetado en imagen Docker multi-stage (`Dockerfile` + `docker-compose.yml`) en el puerto por defecto **`8909`**, con usuario no-root opcional (`kova`, `PUID`/`PGID`), `no-new-privileges:true`, `.env.example`, `.gitignore` y `.dockerignore`.
- Flujo automático en GitHub Actions (`.github/workflows/release.yml`): validación con `pytest` y compilación de frontend en Pull Requests hacia `main`, publicación multi-arquitectura (`linux/amd64`, `linux/arm64`) en Docker Hub y creación automática del tag y Release en GitHub al hacer merge a `main`.
- Licencia **GNU Affero General Public License v3.0 (AGPL-3.0)** y documentación bilingüe (Español / English) en `README.md`.
