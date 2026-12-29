<table>
  <tr>
    <td width="130" align="center" valign="middle">
      <img src="./assets/brand/logo.svg" alt="Kova" width="104" />
    </td>
    <td valign="middle">
      <h1>Kova — Web File Explorer &amp; Linux Panel in Docker</h1>
      <p><strong>Explorador de archivos web ligero y rápido (Español / English) para administrar discos y servidores Linux en un único contenedor Docker.</strong></p>
      <p>
        <a href="https://github.com/GMS-EC/kova/releases/latest">
          <img src="https://img.shields.io/github/v/release/GMS-EC/kova?color=06b6d4&label=release" alt="Latest Release" />
        </a>
        <a href="https://hub.docker.com/r/marcusm99/kova">
          <img src="https://img.shields.io/docker/pulls/marcusm99/kova?logo=docker&logoColor=white&color=0db7ed" alt="Docker Pulls" />
        </a>
        <a href="https://hub.docker.com/r/marcusm99/kova">
          <img src="https://img.shields.io/badge/docker%20hub-marcusm99%2Fkova-0db7ed?logo=docker&logoColor=white" alt="Docker Hub" />
        </a>
        <a href="./LICENSE">
          <img src="https://img.shields.io/badge/license-AGPL%20v3-007ec6" alt="License AGPL v3" />
        </a>
        <img src="https://img.shields.io/badge/framework-fastapi-009688?logo=fastapi&logoColor=white" alt="FastAPI" />
        <img src="https://img.shields.io/badge/author-gmsec.cc-7c3aed" alt="Author gmsec.cc" />
        <img src="https://img.shields.io/badge/platform-linux%20amd64%20%7C%20arm64-111111?logo=linux&logoColor=white" alt="Platform linux amd64 | arm64" />
      </p>
    </td>
  </tr>
</table>

🌐 **Select Language / Selecciona Idioma:** [🇪🇸 Español](#versión-en-español) | [🇬🇧 English](#english-version)

<p align="center">
  <img src="./assets/screenshots/explorer.png" alt="Kova File Explorer" width="100%" />
</p>

---

## 🇪🇸 Versión en Español

Kova *(del finés **kova**, «sólido/duro» — raíz de **kovalevy**, «disco duro»)* te permite gestionar archivos, discos montados y contenido multimedia desde el navegador tanto en tu red local (HTTP) como detrás de un proxy inverso o túnel HTTPS (por ejemplo, Cloudflare Tunnel), sin dependencias externas ni servicios pesados.

### Capturas

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./assets/screenshots/split-view.png" alt="Vista dividida entre servidores" /><br />
      <sub><strong>Vista dividida entre servidores</strong></sub>
    </td>
    <td width="50%" align="center">
      <img src="./assets/screenshots/monitor.png" alt="Monitor de recursos en vivo" /><br />
      <sub><strong>Monitor de recursos en vivo</strong></sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="./assets/screenshots/uploads.png" alt="Subidas y miniaturas" /><br />
      <sub><strong>Subidas, transferencias y miniaturas</strong></sub>
    </td>
    <td width="50%" align="center">
      <img src="./assets/screenshots/public-share.png" alt="Enlace público compartido" /><br />
      <sub><strong>Página pública de archivos compartidos</strong></sub>
    </td>
  </tr>
</table>

### Características principales

- **Explorador y productividad:** navegación de directorios, discos y puntos de montaje del host Linux con indicadores de tipo de sistema de archivos y solo lectura (`RO`). Vistas de cuadrícula y lista, vista dividida (*Split View*), paleta de comandos (`Ctrl+K`), renombrado masivo por lotes, favoritos fijados y actualización en vivo (`watchfiles`).
- **Transferencias y archivos comprimidos:** subidas reanudables por bloques (*chunks*) con soporte de carpetas completas, descargas con HTTP `Range` (`206`), descarga de carpetas/selecciones en `.zip` al vuelo sin archivos temporales, descarga remota desde URL (con validación anti-SSRF) y soporte de `.zip`, `.tar`, `.tar.gz` y `.7z` con protección contra *Zip/Tar/7z Slip*.
- **Visores y multimedia:** reproductor de video y audio con barra de controles en una sola línea, streaming sincronizado FFmpeg (`fMP4`), selector de pistas de audio y subtítulos (embebidos, externos y locales `.srt`/`.vtt`), visor de imágenes (`JPG`, `PNG`, `WebP`, `HEIC`, `AVIF`, `TIFF`), editor **CodeMirror 6** con guardado atómico, visor PDF y vista previa de `.csv`, `.tsv`, `.docx` y `.xlsx`.
- **Búsqueda y almacenamiento:** índice **SQLite FTS5** con filtros y búsqueda en contenido, papelera consciente de volúmenes (`st_dev`) con restauración y purga automática, analizador progresivo de uso de disco en segundo plano y detector de duplicados en 3 etapas (tamaño → hash parcial → SHA-256).
- **Compartición y administración:** enlaces públicos HTTP (con contraseña, expiración y modo solo subida *File Drop*), asistente guiado para **Samba (SMB)**, servidor **WebDAV** integrado opcional, **terminal SSH** solo para administradores (`xterm.js` + `paramiko`), visor de logs en vivo, copias de seguridad programadas y registro de auditoría.
- **Seguridad y multiusuario:** roles RBAC (`admin`, `editor`, `viewer`), restricción de carpetas permitidas por usuario, **2FA (TOTP)**, **Passkeys (WebAuthn/FIDO2)** con botón directo en el login, recuperación de cuentas para admins, sesiones en cookie `HttpOnly` con validación `Origin == Host` y confinamiento canónico de rutas.
- **Interfaz bilingüe y responsive:** idioma intercambiable en vivo entre **Español** e **English** desde **Ajustes → General** (y en la pantalla de login/enlaces compartidos), además de diseño adaptable para escritorio, tablet y móvil.

### Despliegue rápido con Docker

#### Opción A: Usar la imagen de Docker Hub (recomendado)

Crea un archivo `docker-compose.yml` en una carpeta vacía:

```yaml
services:
  kova:
    image: marcusm99/kova:latest
    container_name: kova
    restart: unless-stopped
    security_opt:
      - no-new-privileges:true
    ports:
      - "8909:8909"
    environment:
      - APP_NAME=Kova
      - PORT=8909
      - ROOT_DIR=/host
      - DATA_DIR=/app/data
      - AUTH_ENABLED=true
      - COOKIE_SECURE=false # Cambia a true si usas HTTPS / proxy inverso
      - SESSION_HOURS=168
      - PUBLIC_URL= # Ej. https://archivos.tudominio.com
      - TRASH_RETENTION_DAYS=30
      - MAX_EDIT_FILE_MB=2
      - MAX_UPLOAD_MB=10240
      - MAX_REMOTE_DOWNLOAD_MB=2048
      - TERMINAL_ENABLED=false
      - WEBDAV_ENABLED=false
      - UPLOAD_TMP_TTL_HOURS=24
    volumes:
      - kova_data:/app/data
      # Acceso completo al host Linux y sus discos montados:
      - /:/host
      # Alternativa restringida (ajusta ROOT_DIR=/data):
      # - ./srv_data:/data

volumes:
  kova_data:
```

Arranca el contenedor con:

```bash
docker compose up -d
```

#### Opción B: Construir desde el código fuente

1. Copia la plantilla de variables de entorno y ajústala según tus necesidades:
   ```bash
   cp .env.example .env
   ```
2. Construye y levanta el contenedor:
   ```bash
   docker compose up -d --build
   ```

En ambos casos, abre `http://IP_DEL_SERVIDOR:8909` en tu navegador. En el primer arranque con `AUTH_ENABLED=true`, la pantalla inicial te pedirá crear la cuenta de administrador.

### Montaje de discos y acceso al host

En [docker-compose.yml](./docker-compose.yml) puedes elegir entre exponer el sistema completo o una carpeta concreta:

```yaml
volumes:
  - kova_data:/app/data
  # Acceso completo al host y sus discos montados:
  - /:/host
  # Opcional en Linux nativo con `/` compartido para detectar montajes en caliente:
  # - /:/host:rslave
  #
  # Alternativa restringida (ajusta ROOT_DIR=/data en .env):
  # - ./srv_data:/data
```

Los discos montados aparecen en la barra lateral (**Ubicación**) y también puedes añadir rutas adicionales con el botón **`+`**.

### Red local (HTTP) vs. Cloudflare Tunnel / Reverse Proxy (HTTPS)

- **Red local o VPN (HTTP):** deja `COOKIE_SECURE=false`.
- **Detrás de Cloudflare Tunnel / Caddy / Nginx / Traefik (HTTPS):**
  - Configura `COOKIE_SECURE=true`.
  - Define tu dominio público único en `PUBLIC_URL`, por ejemplo:
    ```env
    PUBLIC_URL=https://archivos.tudominio.com
    ```
  - Asegúrate de habilitar soporte para **WebSockets** (`/ws/*`) en tu proxy inverso.
  - **Passkeys (WebAuthn)** requieren un contexto seguro (`https://` o `http://localhost`).

### Multi-servidor (Agente)

Puedes conectar varios servidores Linux a una única instancia principal de Kova usando la misma imagen Docker en modo agente (`KOVA_MODE=agent`, sin interfaz web):

1. En el Kova principal, ve a **Ajustes → Servidores** y añade el nombre y URL del servidor remoto (por ejemplo `http://192.168.1.50:8909` o tu IP de Tailscale/VPN).
2. Copia el `docker-compose.yml` generado (incluye el `AGENT_TOKEN` único) y despliégalo en el servidor remoto:
   ```yaml
   services:
     kova-agent:
       image: marcusm99/kova:latest
       container_name: kova-agent
       restart: unless-stopped
       security_opt:
         - no-new-privileges:true
       ports:
         - "8909:8909"
       environment:
         - KOVA_MODE=agent
         - AGENT_TOKEN=TU_TOKEN_GENERADO
         - PORT=8909
         - ROOT_DIR=/host
         - DATA_DIR=/app/data
       volumes:
         - kova_agent_data:/app/data
         - /:/host

   volumes:
     kova_agent_data:
   ```
3. Usa el selector de servidor en la barra lateral para cambiar entre tu servidor local y los nodos remotos en un clic.

### Variables de entorno principales

| Variable | Por defecto | Descripción |
| :--- | :--- | :--- |
| `PORT` | `8909` | Puerto expuesto en el host |
| `ROOT_DIR` | `/host` | Directorio raíz principal dentro del contenedor |
| `AUTH_ENABLED` | `true` | Activa autenticación multiusuario y login |
| `COOKIE_SECURE` | `false` | Marca la cookie de sesión como `Secure` (usar `true` con HTTPS) |
| `PUBLIC_URL` | *(vacío)* | URL pública única usada para enlaces compartidos y WebAuthn |
| `TRASH_RETENTION_DAYS` | `30` | Días antes de purgar automáticamente elementos en la papelera |
| `MAX_EDIT_FILE_MB` | `2` | Tamaño máximo de archivo editable en CodeMirror |
| `MAX_UPLOAD_MB` | `10240` | Tamaño máximo por archivo subido (en MB) |
| `MAX_REMOTE_DOWNLOAD_MB` | `2048` | Tamaño máximo para descargas remotas desde URL (en MB) |
| `TERMINAL_ENABLED` | `false` | Habilita la terminal SSH para administradores |
| `WEBDAV_ENABLED` | `false` | Habilita el servidor WebDAV integrado |

Puedes ver la lista completa de opciones en [.env.example](./.env.example).

### Atajos de teclado

| Atajo | Acción |
| :--- | :--- |
| `Ctrl+K` | Abrir la paleta de comandos |
| `Ctrl+A` | Seleccionar todos los elementos de la carpeta |
| `F2` | Renombrar elemento seleccionado |
| `Supr` | Mover a la papelera |
| `Espacio` | Reproducir / pausar (en el reproductor de video) |
| `←` / `→` | Retroceder / adelantar 15 segundos (en video) |
| `F` / `M` | Pantalla completa / silenciar (en video) |
| `Esc` | Cerrar menú flotante, modal o visor activo |

### Desarrollo local

#### Backend (FastAPI)
```bash
python -m venv backend/.venv
# Windows: backend\.venv\Scripts\activate
# Linux: source backend/.venv/bin/activate
pip install -r backend/requirements.txt
pytest backend/tests/
uvicorn app.main:app --app-dir backend --reload --port 8909
```

#### Frontend (React + Vite + TypeScript)
```bash
cd frontend
npm install
npm run dev
npm run build
```

### Historial de cambios

Consulta [CHANGELOG.md](./CHANGELOG.md) para ver el detalle completo de cada versión.

### Licencia

Este proyecto se distribuye bajo la licencia **GNU Affero General Public License v3.0 (AGPL-3.0)**. Consulta el archivo [LICENSE](./LICENSE) para más detalles.

---

## 🇬🇧 English Version

Kova *(from Finnish **kova**, "solid/hard" — the root of **kovalevy**, "hard drive")* lets you manage files, mounted drives, and media right from your browser on both local networks (HTTP) and behind a reverse proxy or HTTPS tunnel (such as Cloudflare Tunnel), with no external databases or heavy background services.

### Screenshots

<table>
  <tr>
    <td width="50%" align="center">
      <img src="./assets/screenshots/split-view.png" alt="Cross-server split view" /><br />
      <sub><strong>Cross-server split view</strong></sub>
    </td>
    <td width="50%" align="center">
      <img src="./assets/screenshots/monitor.png" alt="Live resource monitor" /><br />
      <sub><strong>Live resource monitor</strong></sub>
    </td>
  </tr>
  <tr>
    <td width="50%" align="center">
      <img src="./assets/screenshots/uploads.png" alt="Uploads and thumbnails" /><br />
      <sub><strong>Uploads, transfers &amp; thumbnails</strong></sub>
    </td>
    <td width="50%" align="center">
      <img src="./assets/screenshots/public-share.png" alt="Public share page" /><br />
      <sub><strong>Public share page</strong></sub>
    </td>
  </tr>
</table>

### Key Features

- **Explorer & productivity:** directory, drive, and Linux host mount navigation with filesystem type and read-only (`RO`) badges. Grid and list views, split view, command palette (`Ctrl+K`), batch rename, pinned bookmarks, and live folder updates (`watchfiles`).
- **Transfers & archives:** resumable chunked uploads with full folder support, HTTP `Range` (`206`) downloads, on-the-fly `.zip` streaming for folders and multi-selections without temporary files, remote URL downloads (with anti-SSRF validation), and `.zip`, `.tar`, `.tar.gz`, and `.7z` support protected against *Zip/Tar/7z Slip*.
- **Viewers & media:** unified video/audio player with a single-line control bar, synchronized FFmpeg streaming (`fMP4`), audio track and subtitle selector (embedded, external, and local `.srt`/`.vtt`), image viewer (`JPG`, `PNG`, `WebP`, `HEIC`, `AVIF`, `TIFF`), **CodeMirror 6** editor with atomic saves, PDF viewer, and `.csv`, `.tsv`, `.docx`, and `.xlsx` previews.
- **Search & storage:** **SQLite FTS5** search index with filters and content search, volume-aware trash (`st_dev`) with restore and automatic purging, progressive background disk usage analyzer, and a 3-stage duplicate finder (size → partial hash → SHA-256).
- **Sharing & administration:** public HTTP share links (with password, expiration, and upload-only *File Drop* mode), guided **Samba (SMB)** setup assistant, optional built-in **WebDAV** server, admin-only **SSH terminal** (`xterm.js` + `paramiko`), live log viewer, scheduled backups, and audit log.
- **Security & multi-user:** RBAC roles (`admin`, `editor`, `viewer`), per-user allowed folder restrictions, **2FA (TOTP)**, **Passkeys (WebAuthn/FIDO2)** with direct login button, admin account recovery, `HttpOnly` cookie sessions with `Origin == Host` CSRF protection, and canonical path confinement.
- **Bilingual & responsive UI:** switch live between **Español** and **English** from **Settings → General** (as well as on the login screen and public share pages), with a layout adapted for desktop, tablet, and mobile.

### Quick Deployment with Docker

#### Option A: Use the Docker Hub image (recommended)

Create a `docker-compose.yml` file in an empty folder:

```yaml
services:
  kova:
    image: marcusm99/kova:latest
    container_name: kova
    restart: unless-stopped
    security_opt:
      - no-new-privileges:true
    ports:
      - "8909:8909"
    environment:
      - APP_NAME=Kova
      - PORT=8909
      - ROOT_DIR=/host
      - DATA_DIR=/app/data
      - AUTH_ENABLED=true
      - COOKIE_SECURE=false # Set to true when using HTTPS / reverse proxy
      - SESSION_HOURS=168
      - PUBLIC_URL= # e.g. https://files.yourdomain.com
      - TRASH_RETENTION_DAYS=30
      - MAX_EDIT_FILE_MB=2
      - MAX_UPLOAD_MB=10240
      - MAX_REMOTE_DOWNLOAD_MB=2048
      - TERMINAL_ENABLED=false
      - WEBDAV_ENABLED=false
      - UPLOAD_TMP_TTL_HOURS=24
    volumes:
      - kova_data:/app/data
      # Full access to the Linux host and its mounted drives:
      - /:/host
      # Restricted alternative (set ROOT_DIR=/data):
      # - ./srv_data:/data

volumes:
  kova_data:
```

Start the container with:

```bash
docker compose up -d
```

#### Option B: Build from source

1. Copy the environment variable template and adjust it to your needs:
   ```bash
   cp .env.example .env
   ```
2. Build and start the container:
   ```bash
   docker compose up -d --build
   ```

In both cases, open `http://SERVER_IP:8909` in your browser. On the first launch with `AUTH_ENABLED=true`, you will be prompted to create the administrator account.

### Mounting Drives & Host Access

In [docker-compose.yml](./docker-compose.yml) you can choose between exposing the full host filesystem or a single folder:

```yaml
volumes:
  - kova_data:/app/data
  # Full access to the host and its mounted drives:
  - /:/host
  # Optional on native Linux with shared `/` to detect hot-plugged mounts:
  # - /:/host:rslave
  #
  # Restricted alternative (set ROOT_DIR=/data in .env):
  # - ./srv_data:/data
```

Mounted drives appear in the sidebar (**Locations**), and you can also add extra paths with the **`+`** button.

### Local Network (HTTP) vs. Cloudflare Tunnel / Reverse Proxy (HTTPS)

- **Local network or VPN (HTTP):** leave `COOKIE_SECURE=false`.
- **Behind Cloudflare Tunnel / Caddy / Nginx / Traefik (HTTPS):**
  - Set `COOKIE_SECURE=true`.
  - Define your single public domain in `PUBLIC_URL`, for example:
    ```env
    PUBLIC_URL=https://files.yourdomain.com
    ```
  - Make sure **WebSockets** (`/ws/*`) are enabled on your reverse proxy.
  - **Passkeys (WebAuthn)** require a secure context (`https://` or `http://localhost`).

### Multi-Server (Agent)

You can connect multiple Linux servers to a single main Kova instance using the same Docker image in agent mode (`KOVA_MODE=agent`, headless with no web UI):

1. In the main Kova instance, open **Settings → Servers** and add the remote server name and URL (for example `http://192.168.1.50:8909` or your Tailscale/VPN IP).
2. Copy the generated `docker-compose.yml` (includes the unique `AGENT_TOKEN`) and deploy it on the remote server:
   ```yaml
   services:
     kova-agent:
       image: marcusm99/kova:latest
       container_name: kova-agent
       restart: unless-stopped
       security_opt:
         - no-new-privileges:true
       ports:
         - "8909:8909"
       environment:
         - KOVA_MODE=agent
         - AGENT_TOKEN=YOUR_GENERATED_TOKEN
         - PORT=8909
         - ROOT_DIR=/host
         - DATA_DIR=/app/data
       volumes:
         - kova_agent_data:/app/data
         - /:/host

   volumes:
     kova_agent_data:
   ```
3. Use the server switcher in the sidebar to jump between your local server and remote nodes in one click.

### Main Environment Variables

| Variable | Default | Description |
| :--- | :--- | :--- |
| `PORT` | `8909` | Port exposed on the host |
| `ROOT_DIR` | `/host` | Primary root directory inside the container |
| `AUTH_ENABLED` | `true` | Enables multi-user authentication and login |
| `COOKIE_SECURE` | `false` | Marks the session cookie as `Secure` (set `true` on HTTPS) |
| `PUBLIC_URL` | *(empty)* | Single public URL used for share links and WebAuthn |
| `TRASH_RETENTION_DAYS` | `30` | Days before trash items are automatically purged |
| `MAX_EDIT_FILE_MB` | `2` | Maximum file size editable in CodeMirror |
| `MAX_UPLOAD_MB` | `10240` | Maximum uploaded file size (in MB) |
| `MAX_REMOTE_DOWNLOAD_MB` | `2048` | Maximum remote URL download size (in MB) |
| `TERMINAL_ENABLED` | `false` | Enables the admin-only SSH terminal |
| `WEBDAV_ENABLED` | `false` | Enables the built-in WebDAV server |

See [.env.example](./.env.example) for the complete list of options.

### Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Ctrl+K` | Open the command palette |
| `Ctrl+A` | Select all items in the folder |
| `F2` | Rename the selected item |
| `Delete` | Move to trash |
| `Space` | Play / pause (in video player) |
| `←` / `→` | Rewind / forward 15 seconds (in video player) |
| `F` / `M` | Fullscreen / mute (in video player) |
| `Esc` | Close active popover, modal, or viewer |

### Local Development

#### Backend (FastAPI)
```bash
python -m venv backend/.venv
# Windows: backend\.venv\Scripts\activate
# Linux: source backend/.venv/bin/activate
pip install -r backend/requirements.txt
pytest backend/tests/
uvicorn app.main:app --app-dir backend --reload --port 8909
```

#### Frontend (React + Vite + TypeScript)
```bash
cd frontend
npm install
npm run dev
npm run build
```

### Changelog

See [CHANGELOG.md](./CHANGELOG.md) for the full version history.

### License

This project is licensed under the **GNU Affero General Public License v3.0 (AGPL-3.0)**. See [LICENSE](./LICENSE) for details.
