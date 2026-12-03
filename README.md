# 🚀 Rocket

Lanzador de programas minimalista para Windows, con temática del universo.

Arrastra tus programas, accesos directos, carpetas o sitios web a la ventana y ábrelos con un clic, escribiendo su nombre o con el teclado.

## Funciones

- **Tres modos**: ventana mediana, pantalla completa o barra en cualquier borde de la pantalla.
- **Arrastrar y soltar** para agregar programas, accesos directos (`.lnk`), carpetas y archivos.
- **Sitios web** como íconos (botón `+` o `Ctrl + N`).
- **Grupos** en pestañas. Arrastra un ícono a una pestaña para moverlo.
- **Reordenar** arrastrando, u ordenar por **más usados**.
- **Búsqueda instantánea**: empieza a escribir y presiona `Enter`.
- **Atajo global**: `Alt + Espacio` abre Rocket desde cualquier lugar (configurable).
- **Bandeja del sistema** e **inicio con Windows**.
- **Temas**: nebulosa, abismo, aurora austral y eclipse.
- **Exportar e importar** la configuración para llevarla a otro equipo.
- **Actualizaciones automáticas** desde los releases de este repositorio.

## Instalación

1. Ve a [Releases](https://github.com/LuisSubiabre/rocket/releases/latest).
2. Descarga `Rocket_x.y.z_x64-setup.exe` y ábrelo.

Se instala solo para tu usuario, sin pedir permisos de administrador. Funciona en Windows 10 y 11.

> Como el instalador no está firmado con un certificado de pago, Windows puede mostrar
> «Windows protegió su PC». Haz clic en **Más información → Ejecutar de todas formas**.

## Atajos

| Tecla | Acción |
| --- | --- |
| `Alt + Espacio` | Mostrar u ocultar Rocket (desde cualquier lugar) |
| escribir | Buscar |
| `Enter` | Abrir el elemento seleccionado (o el primero) |
| flechas | Moverse entre íconos |
| `Ctrl + Tab` | Siguiente grupo |
| `Ctrl + N` | Agregar |
| `Ctrl + ,` | Configuración |
| `Supr` | Quitar el elemento seleccionado |
| `Esc` | Borrar la búsqueda / cerrar |
| clic derecho | Editar, mover a un grupo, mostrar en carpeta o quitar |

## Desarrollo

Requisitos: [Rust](https://rustup.rs), [Node.js](https://nodejs.org) 20 o superior y
los [requisitos de Tauri para Windows](https://tauri.app/start/prerequisites/).

```bash
npm install
npm run dev      # abre Rocket en modo desarrollo
npm run build    # genera el instalador en src-tauri/target/release/bundle/nsis
```

La interfaz está en `src/` (HTML, CSS y JavaScript sin dependencias) y el código nativo en `src-tauri/src/`.
La configuración del usuario se guarda en `%APPDATA%\cl.luissubiabre.rocket\config.json`.

## Publicar una versión

1. Anota los cambios en `CHANGELOG.md`, bajo `## [Sin publicar]`.
2. Ejecuta uno de estos comandos:
   ```bash
   npm run release -- patch   # correcciones   0.1.0 → 0.1.1
   npm run release -- minor   # funciones      0.1.0 → 0.2.0
   npm run release -- major   # cambio grande  0.1.0 → 1.0.0
   ```
3. Sube la versión:
   ```bash
   git push --follow-tags
   ```

GitHub Actions compila el instalador, crea el release con las notas del CHANGELOG y publica `latest.json`.
Las copias de Rocket ya instaladas detectan la nueva versión y ofrecen actualizarse.

### Configuración inicial (solo una vez)

Las actualizaciones van firmadas. En **Settings → Secrets and variables → Actions** del repositorio, crea:

| Secreto | Valor |
| --- | --- |
| `TAURI_SIGNING_PRIVATE_KEY` | el contenido del archivo `rocket.key` |
| `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` | solo si tu clave tiene contraseña (la clave incluida no tiene, así que no hace falta) |

Guarda `rocket.key` en un lugar seguro. Si la pierdes, las copias instaladas no podrán actualizarse solas.
Para generar una clave nueva: `npx tauri signer generate -w rocket.key` y copia la clave pública en
`plugins.updater.pubkey` de `src-tauri/tauri.conf.json`.

## Licencia

[MIT](LICENSE) © 2026 Luis Subiabre
