---
name: reproductor-musica-personal
description: >-
  Guía obligatoria para cada sesión de trabajo en Spotify pa pobres, el
  reproductor personal de música para Windows. Úsala al planificar, implementar,
  probar, depurar, revisar o mantener este proyecto, incluida su interfaz
  Electron y React, la biblioteca SQLite y las integraciones de YouTube y Spotify.
---

# Reproductor de música personal

## 1. Alcance y tecnologías obligatorias

Desarrolla una aplicación de escritorio para Windows de uso estrictamente personal.

| Responsabilidad | Tecnología y uso |
| --- | --- |
| Ventana y reproducción | Electron. Reproduce en el renderer mediante un elemento de audio de Chromium, desde YouTube o desde archivos locales procedentes de YouTube. |
| Interfaz | React, TypeScript estricto y Tailwind CSS. |
| Lógica interna | Node.js en el proceso principal de Electron. |
| Persistencia | SQLite local para biblioteca, playlists, estado de descargas y elecciones de versiones. |
| Búsqueda y descarga | Ejecuta `yt-dlp` como proceso externo limitado a YouTube. |
| Conversión | Ejecuta `ffmpeg` para convertir el audio descargado. |
| Importación de Spotify | Lee solo los metadatos de las playlists públicas de Spotify (título, artista y duración) sin pedir credenciales. Usa la vista pública en una sesión temporal y el embed oficial como respaldo. |

En el buscador principal, consulta primero el catálogo de YouTube Music mediante una biblioteca ligera de Node.js. Reserva la búsqueda con `yt-dlp` para el respaldo descrito en el apartado 5. Para el streaming, usa primero `@distube/ytdl-core` con una sesión compartida y una URL HTTPS de audio directo. Si no hay un formato compatible, consulta `youtubei.js`. Mantén `yt-dlp` como respaldo de reproducción y para las descargas al PC. Conserva la conversión local con `ffmpeg` y la descarga directa desde cada resultado, sin pasos adicionales.

## 2. Límites inquebrantables

Para importar desde Spotify, valida el enlace de `open.spotify.com/playlist/`, ignora los parámetros de seguimiento y conserva el orden y las repeticiones. Lee la vista pública por bloques de 100 y comprueba que la lista esté completa. Si falla, usa `https://open.spotify.com/embed/playlist/<ID>` y avisa del límite únicamente si el respaldo llega a 100 pistas. Si ambos métodos fallan, pide que la playlist sea pública. No uses credenciales, cookies personales ni audio de Spotify.

- Todo el audio debe proceder exclusivamente de YouTube. Conserva el identificador de origen al guardar un archivo local.
- Nunca extraigas, descargues ni reproduzcas audio de Spotify, incluidas las previsualizaciones. No integres páginas o servicios que descarguen desde Spotify.
- Nunca evadas cifrado, DRM ni controles de acceso. Si una pista está bloqueada, indica que no está disponible.
- Excluye la distribución pública y las funciones de compartición externa.
- Si una propuesta viola estos límites, identifica el conflicto y ofrece una opción compatible. Para una playlist de Spotify, importa los metadatos y busca las versiones en YouTube.

## 3. Interfaz y sistema de diseño de Hiro Music

Mantén una estética oscura, limpia e intuitiva con identidad propia. Toma como referencia la ergonomía de Spotify sin copiar sus marcas ni sus recursos gráficos.

- **Izquierda** — barra lateral con biblioteca y playlists.
- **Arriba** — buscador con YouTube como fuente predeterminada.
- **Debajo del buscador** — dos pastillas de selección exclusiva, `Canciones` activa por defecto y `Todo / Videos`. Al cambiar de modo, conserva la consulta y actualiza los resultados en un clic. Muestra carátulas cuadradas cuando estén disponibles.
- **Abajo** — reproductor fijo con anterior, reproducir/pausar, siguiente, volumen y barra de progreso interactiva.

### Tema negro y morado

Define estas variables CSS en `:root` y reutilízalas en Tailwind CSS para mantener la coherencia entre vistas y estados.

```css
:root {
  --bg-base: #0B0A10;
  --bg-surface: #1A1625;
  --bg-surface-hover: #241E33;
  --accent-primary: #9D4EDD;
  --accent-soft: #C77DFF;
  --text-primary: #FFFFFF;
  --text-secondary: #A79FB8;
  --border-subtle: rgba(199, 125, 255, 0.14);
  --ambient-glow: linear-gradient(180deg, rgba(157, 78, 221, 0.22) 0%, rgba(26, 22, 37, 0) 280px);
}
```

- Usa `--bg-base` como fondo general, `--bg-surface` para paneles y tarjetas, y `--bg-surface-hover` al pasar el puntero por filas y tarjetas. Separa los paneles con bordes finos de color `--border-subtle`.
- Aplica `--accent-primary` a reproducir/pausar, filtros activos, progreso y volumen. Reserva `--accent-soft` para el hover de acentos, el foco visible y los detalles secundarios.
- Usa `--text-primary` para títulos y texto principal y `--text-secondary` para artistas, subtítulos y metadatos. Mantén alto contraste. Evita fondos claros, acentos verdes y sombras 3D pesadas.
- Usa **Plus Jakarta Sans** con peso 700 para títulos y encabezados. Usa **Inter** con peso 400 o 500 para cuerpo, listas y metadatos.

### Distribución de escritorio

1. **Barra superior fija** — coloca atrás y adelante a la izquierda, el buscador central en forma de píldora con el texto «¿Qué quieres escuchar?» y los controles de usuario y notificaciones a la derecha con acento circular morado. Conserva los modos de búsqueda indicados arriba.
2. **Tres columnas** — usa paneles con `border-radius: 12px` y separación uniforme de `8px` sobre `--bg-base`.
   - **Tu biblioteca** — cabecera con `+ Crear`, filtros en forma de píldora para `Playlists`, `Artistas` y `Álbumes`, buscador interno y lista vertical desplazable con miniaturas. Mantén accesible la importación de playlists.
   - **Vista principal** — aplica `--ambient-glow` en la parte superior del panel central. Muestra filtros de contenido con `Todo` activo por defecto en `--accent-primary`, `Música`, `Podcasts` y otras categorías disponibles. En pantallas anchas, presenta una cuadrícula rápida de tarjetas horizontales de dos filas por cuatro columnas y filas desplazables de mixes y recomendaciones. Los filtros de contenido son independientes de los modos `Canciones` y `Todo / Videos` del buscador.
   - **Reproduciendo ahora** — muestra una portada grande, título, artista, bloque de letra y contenido o vídeos relacionados. Permite plegar el panel en ventanas pequeñas.
3. **Reproductor inferior fijo** — sitúa a la izquierda la miniatura, el título, el artista y el botón de favorito morado. Centra los controles con un botón circular de reproducir/pausar en `--accent-primary` y una barra de progreso con relleno morado y brillo sutil. A la derecha coloca letra, cola, descarga, volumen con deslizador morado y pantalla completa.

### Datos y verificación del rediseño

- Usa los datos reales de la biblioteca y la reproducción. Evita textos y portadas de ejemplo cuando existan datos reales. Si falta contenido, usa un estado vacío o un indicador de disponibilidad. Respeta los límites de fuentes del apartado 2.
- Preserva la importación de playlists, el emparejamiento limpio de YouTube, el flujo de confirmación adaptativa y la descarga de canciones. Mantén la elección de versiones en la interfaz y respeta las preferencias guardadas.
- Comprueba el contraste, el foco por teclado, los controles y los estados de hover. Al redimensionar la ventana o desplazar listas largas, verifica que el reproductor siga visible y que se pueda acceder al último elemento.

## 4. Hoja de ruta y pruebas de aceptación

Respeta el orden. Trabaja en un solo paso a la vez. Antes de comenzar el siguiente, ejecuta y verifica las pruebas del actual. Una maqueta o una prueba simulada por sí sola no acredita una integración real.

| Paso | Trabajo | Prueba mínima antes de avanzar |
| --- | --- | --- |
| 1 | Configura Electron, React, TypeScript y las herramientas de calidad del apartado 6. | Inicia en Windows, comprueba que la ventana renderiza React y se cierra sin errores. Verifica tipos, lint y formato. |
| 2 | Maqueta la barra lateral, el buscador y el reproductor con Tailwind. | Comprueba las tres zonas, todos los controles y el desplazamiento con datos de prueba. |
| 3 | Conecta la búsqueda de YouTube con `yt-dlp` mediante IPC y aplica el filtro obligatorio del apartado 5. | Verifica una consulta con resultados, una sin coincidencias y el manejo de un fallo del proceso externo. |
| 4 | Reproduce resultados en Electron y añade descarga y conversión local con `ffmpeg`. | Usa audio propio o autorizado de YouTube. Prueba los controles, reproduce el archivo convertido sin conexión y verifica que una conversión fallida no figure como completada. |
| 5 | Configura SQLite, crea playlists locales e importa playlists de YouTube y Spotify. | Reinicia y verifica biblioteca, orden de pistas y estado de descargas. Comprueba ambas importaciones. Deja las pistas de Spotify pendientes de asociación hasta el paso 6. |
| 6 | Implementa el emparejamiento del apartado 5. | Prueba coincidencia única, exclusiones, versiones solicitadas, límites de duración, empate persistente y ausencia de candidatos. |

Integra la búsqueda rápida y el selector como mejora del paso 3. Antes de avanzar, verifica la búsqueda real, el respaldo y la reproducción y descarga del paso 4. En el paso 5 guarda las preferencias locales y en el 6 aplícalas al emparejamiento. Ejecuta las mejoras de comodidad del apartado 8 únicamente después de comprobar el flujo completo.

## 5. Filtro obligatorio de versión de estudio y emparejamiento

### Búsqueda rápida y elección del modo

1. En el proceso principal, usa una sola biblioteca ligera como `ytmusic-api` o `youtubei.js` para consultar YouTube Music. Aprovecha sus categorías nativas de canciones y vídeos. Normaliza los resultados al formato común con ID de YouTube, título, artista o canal, duración, categoría y carátula cuadrada. Carga las imágenes sin bloquear la lista.
2. Busca una respuesta en milisegundos. Mide el tiempo desde el envío de la consulta hasta que se muestran los primeros resultados. Cancela las consultas obsoletas y evita que una respuesta anterior sustituya la búsqueda actual.
3. Si falla la consulta principal, agota el tiempo de espera o devuelve datos inválidos, usa `yt-dlp` como respaldo de metadatos. Una respuesta válida sin coincidencias conserva el estado vacío. Aplica el mismo filtro al respaldo y comprueba ambos caminos con consultas reales.
4. En `Canciones`, admite únicamente versiones limpias de estudio identificadas por la categoría nativa de canciones, un canal `- Topic`, la indicación `Provided to YouTube by` o `Official Audio`. Excluye videoclips con intros y las variantes del filtro común incluso si aparecen en la categoría de canciones. Si faltan señales de catálogo, mantén el filtro estricto.
5. Si el usuario escribe `cover`, `español`, `versión`, `remix`, `live`, `acústico` u otra variante reconocida, habilita únicamente el tipo solicitado. Por ejemplo, «acústico» permite una versión acústica y mantiene ocultos los remixes y las actuaciones en vivo. Evalúa cada término por separado.
6. En `Todo / Videos`, incluye canciones, videoclips y variantes sin exigir palabras clave. Conserva la prioridad de estudio y la eliminación de duplicados. Este selector solo afecta al buscador principal. Comprueba que cambiar de modo conserva el texto y que volver a `Canciones` restaura las exclusiones.

### Buscador principal e importación de Spotify

Aplica el mismo motor de filtrado y puntuación a cada búsqueda de canciones, antes de mostrar resultados o elegir candidatos. Usa `searchYouTube` en `src/main/search.ts` y `studioResults` en `src/main/studio.ts`.

El punto 1 se aplica al respaldo del buscador y al emparejamiento de Spotify. En el buscador principal, aplica los puntos 2 a 6 según el modo elegido.

1. Solicita hasta 20 candidatos de YouTube con `yt-dlp` en modo de metadatos. Conserva el ID, título, canal, duración y descripción disponible para detectar Art Tracks.
2. Normaliza mayúsculas, tildes, puntuación y espacios. Compara palabras y frases completas. En el buscador usa la consulta del usuario. En Spotify usa el título original para las excepciones y añade el artista a la búsqueda.
3. Oculta por defecto títulos con `Official Video`, `Video Oficial`, `MV`, `Visualizer`, `Lyric`, `Lyrics`, `Letra`, `Live`, `En vivo`, `Cover`, `Remix`, `Slowed` o `Sped up`. Aplica el mismo criterio a versiones extendidas, reacciones, mezclas y compilaciones. Permite cada término solo si se solicitó explícitamente. «Remix» sigue excluyendo «Live Remix» si falta «Live».
4. En el buscador oculta vídeos de 10 minutos o más salvo que se solicite contenido largo. En Spotify usa la duración de la pista como referencia.
5. Da prioridad máxima a canales que terminen en `- Topic` y a resultados con `Provided to YouTube by` en la descripción. Después ordena `Official Audio` y luego los demás. Mantén el orden de YouTube entre resultados equivalentes. Elimina IDs repetidos y coloca la versión limpia delante del videoclip si ambos son admisibles.
6. Prueba las exclusiones, las excepciones explícitas, el orden, los duplicados y las búsquedas sin coincidencias. Nunca relajes los filtros en silencio.

### Emparejamiento de Spotify con YouTube

1. Reutiliza una elección previa válida para la misma combinación de título, artista y duración. Si falta, busca por artista y título con el motor común.
2. Exige coincidencia de título y artista y conserva las versiones solicitadas. Compara la duración en milisegundos. Favorece ±15 segundos y admite hasta ±30 segundos inclusive. Descarta candidatos sin duración o fuera de ese margen. Penaliza live, en vivo, cover, slowed, sped up y remix salvo petición explícita. Reserva las variantes penalizadas para la elección manual. Prueba ambos extremos y valores inmediatamente fuera del límite.
3. Dentro de cada prioridad, ordena por menor diferencia de duración. Selecciona automáticamente al ganador único. Si hay empate real en el primer puesto, muestra los empatados con título, canal y duración para que el usuario elija una vez. Guarda en SQLite el ID elegido mientras siga disponible.
4. Si no hay candidato válido, deja la pista pendiente e informa del motivo.

### Preferencias locales silenciosas

- Guarda en SQLite la asociación entre la canción y el ID de YouTube preferido cuando el usuario escuche más de 30 segundos efectivos de esa pista o la guarde en una playlist. Excluye pausas, saltos de posición y precargas del tiempo escuchado. Actualiza la asociación sin duplicarla.
- Ofrece un botón discreto `Cambiar versión` en la canción o el reproductor. Muestra alternativas de YouTube en la propia interfaz. Al elegir otra versión, actualiza inmediatamente la preferencia en SQLite. La elección explícita prevalece sobre el aprendizaje automático.
- Reutiliza la preferencia válida en búsquedas posteriores y en importaciones de Spotify. Respeta el modo activo, las variantes solicitadas y la tolerancia de duración. Si la versión dejó de estar disponible, vuelve a evaluar los candidatos.
- Evita ventanas emergentes de confirmación. Resuelve los empates reales una sola vez en la interfaz. Prueba el umbral de 30 segundos, el guardado en playlist, el cambio manual y la persistencia tras reiniciar.

## 6. Código, calidad y separación de procesos

Mantén una arquitectura simple y modular. Separa la consulta de catálogo, el filtro compartido, la reproducción y descarga, y la persistencia de preferencias. Reutiliza el mismo contrato de resultados y evita duplicar la lógica de selección entre proveedores.

- Configura `strict: true` en los proyectos TypeScript de main, preload y renderer. Evita `any` innecesarios. Recibe datos externos como `unknown` y valídalos antes de usarlos.
- Configura ESLint y Prettier desde el paso 1. Mantén comandos reproducibles para verificar tipos, lint, formato y pruebas. Usa el gestor de paquetes y los scripts declarados por el proyecto.
- **Proceso principal** — concentra Node.js, manejadores IPC, SQLite, credenciales, acceso a archivos y ejecución de `yt-dlp` y `ffmpeg`. Valida emisor, argumentos, rutas y origen de las URL. Ejecuta binarios con argumentos separados y `shell: false`. Gestiona cancelaciones, errores y códigos de salida.
- **Preload** — crea la ventana con `contextIsolation: true`, `nodeIntegration: false` y un script `preload` seguro. Usa `contextBridge` para exponer operaciones tipadas y específicas. No expongas `ipcRenderer`, canales arbitrarios, comandos del sistema ni secretos.
- **Renderer** — limita React a presentación, estado de interfaz y controles de audio. Accede a capacidades privilegiadas únicamente mediante el puente. No importes Node.js, SQLite ni procesos externos en React.
- Al modificar IPC, comprueba tanto una operación válida como el rechazo de entradas inválidas antes de ejecutar procesos o escribir en disco.

## 7. Protocolo obligatorio de cada sesión

1. Lee esta guía e inspecciona el estado real del proyecto, los cambios pendientes y las pruebas disponibles. Identifica el paso actual y su criterio de aceptación. Si solo existe documentación, el primer paso de desarrollo pendiente es el 1.
2. Para desarrollo nuevo, aborda el primer paso pendiente. Para mantenimiento, localiza el paso afectado, reproduce el fallo y limita el cambio a la solicitud. Conserva el trabajo existente.
3. Si una idea o decisión genera deuda técnica, dilo con claridad. Explica la consecuencia concreta y propón una alternativa mejor dentro del stack.
4. Ejecuta las comprobaciones de calidad y las pruebas pertinentes. Corrige los fallos y repite la verificación antes de avanzar. Si algo impide probar, detalla el bloqueo y deja el paso pendiente.
5. Explica brevemente cada cambio, su motivo, qué probaste y el resultado. Distingue lo verificado de lo pendiente. No empieces otro paso fuera del alcance solicitado.

## 8. Mejoras de comodidad al final

Empieza solo cuando estén probados la búsqueda, la reproducción, la descarga local, el uso sin conexión, las playlists y el emparejamiento. Implementa y verifica cada mejora por separado antes de avanzar.

1. **Precarga** — anticipa las URLs de los dos primeros resultados y de la pista bajo el cursor tras 150 ms. Limita la resolución especulativa a dos solicitudes simultáneas y comparte la solicitud en curso con el clic. Prepara la siguiente pista de la cola cuando queden unos 25 segundos de la actual. Cancela la precarga si cambia la cola o la pista. Comprueba la transición y que la precarga no interrumpa el audio actual.
2. **Controles multimedia** — usa `MediaSession API` para sincronizar metadatos, estado y acciones de reproducción, pausa, anterior y siguiente. Verifica las teclas multimedia de Windows y los controles de audífonos Bluetooth.
3. **Normalización** — prueba `loudnorm` de `ffmpeg` durante la conversión local. Compara tiempos y errores con la descarga base. Actívalo únicamente si no ralentiza ni genera errores. Ante un fallo del filtro, conserva la conversión habitual y verifica el archivo antes de marcarlo como descargado.
4. **Atajos** — usa `Ctrl + K` para enfocar el buscador y `Espacio` para reproducir o pausar fuera de campos de entrada y controles interactivos. Verifica que escribir espacios y operar los controles con teclado siga funcionando.
