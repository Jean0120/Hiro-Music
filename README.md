<div align="center">
  <img src="src/assets/hiro-logo-full.jpeg" alt="Logo oficial de Hiro Music" width="220">

  <h1>Hiro Music</h1>

  <p>Reproductor de escritorio para Windows. Busca canciones en YouTube, organiza tu biblioteca y escucha tus descargas sin conexión.</p>

  <p><a href="https://github.com/Jean0120/Hiro-Music/releases/latest"><strong>⬇ Descargar para Windows</strong></a></p>
</div>

## Características

- **Biblioteca personal.** Interfaz negra y morada con buscador, biblioteca, panel de reproducción y controles fijos. Las descargas se guardan en el equipo.
- **Cuentas y acceso.** Crea una cuenta, confirma tu correo y espera la aprobación de un administrador. Si se revoca el acceso, Hiro Music detiene la reproducción.
- **Biblioteca en la nube.** Sincroniza tus playlists y Tus Me Gusta entre dispositivos. La primera cuenta aprobada que abra la biblioteca migra las listas locales y conserva los originales. Comparte listas públicas con un enlace `hiromusic://playlist/<código>`.
- **Controles de Windows.** Controla la reproducción desde la bandeja del sistema y ajusta el sonido con el ecualizador.
- **Importación de playlists.** Pega un enlace de YouTube o de una playlist pública de Spotify. Para Spotify basta el enlace, sin Client ID ni Client Secret. Hiro Music lee título, artista y duración y busca el audio en YouTube.
- **Versiones de estudio.** El modo **Canciones** prioriza el catálogo de YouTube Music y filtra videoclips, versiones en vivo y covers. Usa **Todo / Videos** para ampliar la búsqueda o **Cambiar versión** para elegir otra coincidencia.
- **Reproducción rápida.** El reproductor prepara los primeros resultados y la siguiente pista de la cola. Reutiliza los enlaces recientes y reproduce el audio directamente. El tiempo de inicio depende de la conexión y de la disponibilidad del enlace.
- **Letras sincronizadas.** La línea activa se resalta y sigue el avance de la canción. Pulsa una línea para saltar a ese momento. También puedes cargar un archivo LRC local.
- **Identificar canción.** Escucha siete segundos desde el micrófono o el audio del PC y envía la huella acústica a Shazam. Desde el resultado puedes reproducir, buscar o añadir a una playlist.
- **Cola y Radio.** Activa **Autoplay / Radio** para continuar con canciones relacionadas. **Aleatorio** mezcla la cola y permite recuperar el orden original. **Repetir** alterna entre desactivado, playlist, una vez e infinito.
- **Gestión de playlists.** Crea, renombra y elimina listas, cambia sus portadas y añade canciones desde la búsqueda o **Tus Me Gusta** sin duplicados.
- **Descargas locales.** Guarda las canciones en MP3 para escucharlas sin conexión. Usa únicamente contenido que tengas permiso para descargar.

<!--
## Capturas

![Inicio y biblioteca](docs/screenshots/home.png)
![Letra sincronizada](docs/screenshots/lyrics.png)
![Identificar canción](docs/screenshots/shazam.png)
-->

## Instalación en Windows

1. Abre [la última versión](https://github.com/Jean0120/Hiro-Music/releases/latest) y descarga `Hiro-Music-Setup-1.2.0-x64.exe` desde **Assets**.
2. Ejecuta el instalador y abre **Hiro Music** desde el menú Inicio o el escritorio.
3. Inicia sesión con una cuenta aprobada. Si eres nuevo, crea una cuenta y confirma tu correo.
4. Busca una canción o selecciona **Importar playlist** en la biblioteca.

El instalador incluye las herramientas de reproducción y descarga. Windows puede mostrar una advertencia porque el ejecutable carece de firma digital. Para verificar el archivo, compara su SHA-256 con el de las notas de la versión.

## Atajos

| Tecla             | Acción                                           |
| ----------------- | ------------------------------------------------ |
| `Ctrl + K`        | Enfocar el buscador                              |
| `Espacio`         | Reproducir o pausar fuera de los campos de texto |
| Teclas multimedia | Reproducir, pausar y cambiar de pista            |

## Desarrollo local

Usa Windows x64, Node.js 24.16 o superior en la rama 24, npm y Python 3.14 con `pip`. Configura `VITE_SUPABASE_URL` y `VITE_SUPABASE_ANON_KEY` en un archivo local `.env` con la URL y la clave pública del proyecto Supabase. El proyecto requiere las tablas `profiles`, `playlists` y `playlist_tracks` con RLS y Realtime. Ejecuta estos comandos en la raíz del proyecto.

```powershell
npm install
npm run setup:youtube
npm run dev
```

El segundo comando prepara `yt-dlp` y sus dependencias en `.tools/`. Para compilar, comprobar el código y crear el instalador, usa los comandos siguientes.

```powershell
npm run build
npm run check
npm test
npm run installer
```

La compilación se guarda en `out/` y el instalador de Windows en `release/`.

## Tecnologías

| Área                    | Herramientas                                                  |
| ----------------------- | ------------------------------------------------------------- |
| Escritorio e interfaz   | Electron, Vite, React, TypeScript, Tailwind CSS               |
| Biblioteca              | Node.js, SQLite y Supabase                                    |
| Búsqueda y reproducción | `ytmusic-api`, `@distube/ytdl-core`, `youtubei.js` y `yt-dlp` |
| Descarga y conversión   | `yt-dlp` y FFmpeg                                             |
| Letras y reconocimiento | LRCLIB, YouTube Music y `shazam-api`                          |
| Pruebas y empaquetado   | Node.js Test Runner, Playwright, electron-builder y NSIS      |
