# Hiro Music

Al iniciar cada sesión en este proyecto, lee y aplica [la guía técnica obligatoria](.codex/skills/reproductor-musica-personal/SKILL.md) antes de planificar, desarrollar, revisar o mantener la aplicación. Si `$reproductor-musica-personal` no aparece en el catálogo, lee el archivo directamente.

## Git & GitHub Workflow
- NO hagas `git commit` ni `git push` automáticamente después de cada cambio.
- Solo ejecuta `git commit` y `git push` cuando el usuario diga explícitamente «actualiza el repositorio» para la actualización actual. Cada actualización requiere una nueva solicitud.
- Cuando el usuario pida actualizar el repositorio:
  1. Verifica `git status` y asegúrate de que `.gitignore` excluya `node_modules/`, `out/`, `release/`, `.tools/`, `.env`, archivos de caché y canciones descargadas.
  2. Haz `git add -A`, genera un mensaje de commit claro en español resumiendo los cambios realizados y ejecuta `git push`.
  3. Muestra al final un resumen breve del commit subido.
