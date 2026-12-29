# Changelog

Todos los cambios notables de **Kova** se documentan en este archivo.

El formato está basado en [Keep a Changelog](https://keepachangelog.com/es-ES/1.1.0/) y este proyecto sigue [Versionado Semántico](https://semver.org/lang/es/).

## [1.1.1] - 2026-12-28

### Corregido
- **Enlaces públicos HTTP en agentes remotos:** soporte completo para crear, listar, navegar, descargar (archivo o carpeta `.zip`), usar *File Drop* y proteger contra *path traversal* (`403`) en archivos y carpetas alojados en un `kova-agent`. Añade la columna `node_id` en `shares` y muestra la insignia del servidor en **Compartido**.
- **Transferencias entre servidores y conexión servidor ↔ agente:**
  - `listDirForNode(null, ...)` y `cancelTask(..., nodeId)` ahora respetan `nodeIdOverride`, evitando filtrar `X-Kova-Node` cuando se selecciona el servidor local desde un agente remoto.
  - Doble conexión WebSocket a `/ws/tasks` (siempre escucha el servidor principal y, si hay un agente activo, también el del agente) para mostrar progreso, errores, cancelación correcta y auto-refresco del doble panel.
  - Pre-validación de la carpeta destino (`404`/`400`) antes de iniciar la tarea en segundo plano, preservación de carpetas vacías (creación explícita en destino y sin pérdida en **Mover**), subida por chunks (5 MB) para archivos mayores de 10 MB, omisión de symlinks, cancelación a mitad de descarga con limpieza de temporales y propagación del mensaje `detail` real ante errores del agente.
  - Proxy de los endpoints de Samba (`/api/shares/smb/*`) hacia el agente remoto activo y recarga automática de **Papelera** y **Compartido** al cambiar de servidor.
- **Terminal SSH en la barra lateral:** se oculta el botón **Terminal SSH** cuando `TERMINAL_ENABLED` no está habilitado (`false`).

## [1.1.0] - 2026-12-28

### Añadido
- **Modo elevado (`root` / `sudo`) en la aplicación:** protección de rutas críticas del sistema (`/etc`, `/boot`, `/usr`, `/lib`, `/lib64`, `/bin`, `/sbin`, `/var`, `/root`, `/sys`, `/proc`, tanto en `/` como bajo `/host/`) y de `chown`. Solicita confirmar contraseña de administrador (con 2FA si está activo) o **Passkey / biometría (WebAuthn)** mediante cookie `HttpOnly` temporal (`ELEVATION_REQUIRED`, `ELEVATION_TTL_MINUTES`), reintentando automáticamente la acción original tras `428`, con indicador y botón de activar/desactivar en la cabecera.
- **Gestor de sesiones activas:** tabla `user_sessions` en SQLite con seguimiento por dispositivo/IP y última actividad, visible en **Ajustes → Seguridad** con opciones para cerrar una sesión individual o cerrar todas las demás sesiones remotas.
- **Monitor de recursos en vivo:** endpoint `GET /api/system/metrics` (con `psutil`, proxeable a nodos remotos) y vista **Monitor** en la barra lateral con CPU, carga media, RAM, Swap, velocidad de red en vivo, temperaturas y gráficas SVG en tiempo real.
- **Transferencia directa entre servidores:** endpoint `POST /api/nodes/transfer` ejecutado en segundo plano con progreso en `TransferWidget` (local ↔ agente y agente ↔ agente) y selector de servidor destino en la vista dividida (*Split View*).
- **Comparador de archivos (*Diff Viewer*):** nuevo modal con algoritmo LCS por líneas, vistas unificada y lado a lado, botón para invertir orden y estadísticas (`+N / -M`), accesible al seleccionar exactamente 2 archivos.
- **Vista previa Markdown y validación JSON/YAML:** selector `Código | Dividido | Vista previa` seguro (escape HTML anti-XSS) para archivos `.md`/`.markdown`, badge de validez de sintaxis para `.json`/`.yml`/`.yaml` y botón **Formatear** para `.json` en CodeMirror.
- **Botón "Deshacer" (Undo) en notificaciones:** permite revertir directamente desde el toast el movimiento a la papelera y el renombrado de elementos.
- **Historial de revisiones en el editor:** guarda automáticamente las últimas 10 versiones de cada archivo editado en `DATA_DIR/revisions` y permite consultarlas y restaurarlas desde el botón **Historial** en CodeMirror.
- **Etiquetas (tags) sobre archivos y carpetas:** asignación de etiquetas con color desde el menú contextual y filtro rápido desde la barra lateral.
- **Mini-reproductor de audio continuo:** barra flotante con cola de reproducción de la carpeta actual (play/pausa, anterior/siguiente, progreso y avance automático) mientras navegas por otras carpetas.
- **Salud S.M.A.R.T. de discos:** consulta opcional mediante `smartctl` (`GET /api/system/smart`) integrada en **Monitor** (compatible con nodos remotos).
- **Backups programados hacia nodos remotos:** selector opcional de servidor destino (`dest_node_id`) en **Ajustes → Backups** para enviar copias automáticas a un `kova-agent`.
- **Exportación de configuración de Kova:** descarga de snapshot consistente SQLite (`VACUUM INTO`) desde **Ajustes → Backups** (`GET /api/system/export-db`).
- **Tests automáticos de frontend:** suite con **Vitest** (`npm test`) cubriendo utilidades, cliente API, store, PWA, editor y diff, integrada en `.github/workflows/ci.yml`.

### Cambiado
- **Optimización del bundle frontend:** `SettingsModal` cargado con `lazy()` y separación de `vendor-react` / `vendor-icons` en `vite.config.ts` para acelerar la carga inicial.
- **Volúmenes nombrados de Docker:** `docker-compose.yml`, la plantilla generada para `kova-agent` y `README.md` ahora usan `kova_data:/app/data` y `kova_agent_data:/app/data` en lugar de `./data:/app/data`, manteniendo acceso completo a `/host` sin bloquear la eliminación de proyectos en gestores como Arcane.
- **Rendimiento:** caché en memoria de `.jwt_secret` en `config.py` (evita I/O de disco en cada petición HTTP) y reutilización de un cliente `httpx.AsyncClient` compartido con pool de conexiones en el proxy multi-servidor (cerrado en `lifespan`).
- **PWA mejorada:** `sw.js` actualizado a `kova-shell-v3` con estrategia *network-first* para navegación (evita HTML obsoleto tras actualizar Docker) y botón **Instalar app** en la barra lateral cuando el navegador ofrece instalación.
- **Soporte de IP real tras proxy inverso:** `uvicorn` en `Dockerfile` ahora arranca con `--proxy-headers` y `--forwarded-allow-ips` configurable mediante `FORWARDED_ALLOW_IPS`.

### Seguridad
- **`chown` restringido solo a administradores:** `POST /api/fs/chown` ahora exige `require_admin` (y modo elevado), y la sección de propietario/grupo en la interfaz solo se muestra a administradores.
- **Restricción de carpetas en nodos remotos:** propagación de `allowed_paths` mediante `X-Kova-Forwarded-Paths` en peticiones HTTP y WebSocket hacia `kova-agent` para confinar a usuarios no-admin.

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
