# 🎤 PokéConcert

Combates Pokémon en directo durante el concierto: alguien del público juega desde
el móvil (QR de un solo uso), el combate se proyecta con diseño propio y tú lo
lanzas desde un panel de administración.

Usa el **motor de combate real de Pokémon Showdown** (`@pkmn/sim`) — reglas,
tipos, habilidades y objetos auténticos — con un servidor, una pantalla y un mando
propios.

```
 Móvil jugador ──┐                     ┌── /screen  (proyector, diseño propio)
 Móvil jugador ──┼── WebSocket ── Node ┼── /admin   (tu panel, móvil o portátil)
 /j/<token> (QR)─┘   (@pkmn/sim)       └── bot rival (opcional)
```

## Cómo funciona una partida

1. En `/admin` pulsas **Jugador vs Bot** o **Jugador vs Jugador**.
2. El proyector (`/screen`) muestra un **QR nuevo** (token aleatorio, caduca al
   lanzar otra partida).
3. **Solo los primeros en escanear** se sientan: 1 asiento contra el bot, 2 en 1v1.
   Los demás ven «¡Ya hay jugadores!». Si alguien recarga la página conserva su sitio.
4. Cuenta atrás (8 s) → combate **3 contra 3** con equipos aleatorios.
5. Fin: pantalla de resultado con confeti y, a los 20 s, vuelve a la pantalla de inicio.

Desde el panel puedes **expulsar** a alguien antes de empezar, **empezar ya**
(en 1v1 con un solo jugador sentado, el bot ocupa el otro asiento), **cancelar**
o lanzar una **demo Bot vs Bot** para tener la pantalla animada mientras montáis.

## Control del tiempo (el combate nunca pasa de 8 min 30 s)

| Mecanismo | Valor por defecto |
|---|---|
| Pokémon por equipo | 3 (≈14 turnos de media) |
| Segundos por turno | 20 s (cambio forzado tras KO: 15 s) |
| Turnos en la recta final | 10 s cuando quedan < 2 min, 6 s cuando quedan < 45 s |
| Jugador dormido | tras 2 turnos sin elegir, el **piloto automático (bot)** toma su sitio |
| Tope duro | 8,5 min: si no ha acabado, **gana quien conserve más vida** |

Todo se cambia desde el panel (sección *Ajustes*) y se guarda en `data/config.json`.
Con el bot las partidas rondan los 3-5 min; el tope solo salta en combates raros
de «defensa eterna».

## Arrancar en local

```bash
npm install
ADMIN_PASSWORD=la-que-quieras npm start     # PowerShell: $env:ADMIN_PASSWORD="..."; npm start
```

- Panel: <http://localhost:3000/admin>
- Proyector: la URL **con clave** (`/screen?key=…`) que imprime la consola al arrancar y
  que también encuentras en el panel («Abrir pantalla del proyector»). Ábrela a pantalla
  completa con F11. La clave evita que alguien abra `/screen` desde casa, vea el enlace del
  QR y se cuele en el asiento; se deriva de `ADMIN_PASSWORD` (o fíjala con `SCREEN_KEY`).

Para probar con móvil real en la misma wifi, define `PUBLIC_URL` con la IP de tu
portátil (p. ej. `PUBLIC_URL=http://192.168.1.50:3000`) para que el QR apunte bien.

### Variables de entorno

| Variable | Para qué |
|---|---|
| `ADMIN_PASSWORD` | **Obligatoria en producción.** Si falta, se genera una temporal y se imprime en consola. |
| `PUBLIC_URL` | URL pública base del QR (`https://retos.tudominio.com`). Si no se define se deduce de la petición del admin. |
| `PORT` | Puerto (3000 por defecto). |
| `SESSION_SECRET` | Para que la sesión del admin sobreviva a reinicios. |
| `SCREEN_KEY` | Clave de la URL del proyector. Opcional (por defecto se deriva de `ADMIN_PASSWORD`). |
| `DATA_DIR` | Dónde guardar `config.json` e `history.jsonl` (historial de combates). |

## Desplegar en el VPS (dominio propio)

Los WebSockets necesitan HTTPS en producción (los móviles lo exigen para cookies
seguras). Lo más cómodo es **Caddy**, que saca el certificado solo:

```bash
# 1. Node 20+ y el proyecto
git clone <tu-repo> /opt/pokeconcert && cd /opt/pokeconcert && npm ci --omit=dev

# 2. Servicio (edita deploy/pokeconcert.service: contraseña y dominio)
sudo cp deploy/pokeconcert.service /etc/systemd/system/
sudo systemctl enable --now pokeconcert

# 3. HTTPS con Caddy (edita el dominio en deploy/Caddyfile)
sudo cp deploy/Caddyfile /etc/caddy/Caddyfile && sudo systemctl reload caddy
```

Apunta el registro DNS A de `retos.tudominio.com` a la IP del VPS **antes** de
recargar Caddy. Con nginx basta un `proxy_pass` con las cabeceras
`Upgrade`/`Connection` para el WebSocket.

## Checklist del día del concierto

- [ ] Entra en `/admin` desde tu móvil, copia el enlace «Abrir pantalla del proyector» y ábrelo
      en el portátil del proyector (**F11**). Comprueba que se ve el inicio.
- [ ] Lanza una **Demo Bot vs Bot** para probar el proyector.
- [ ] Haz una partida de prueba con tu propio móvil **con datos móviles** (como el público).
- [ ] Lleva un punto de acceso 4G/5G de respaldo para el portátil del proyector.
- [ ] El portátil del proyector necesita internet: los sprites vienen de `play.pokemonshowdown.com`
      (si quieres 100 % offline, descárgalos y cambia `CDN` en `public/common.js`).

## Personalizar el diseño

- **Pantalla del proyector:** `public/screen.css` (variables de color al principio) y
  `public/screen.html`. El escenario es de 1920×1080 y se escala a cualquier proyector.
- **Nombre de la banda y subtítulo:** desde el panel.
- **Mando del móvil:** `public/play.css`.
- Añade tu logo: pon `logo.png` en `public/` y úsalo en `screen.html` como `/static/logo.png`.

## Estructura

```
server/index.js     HTTP + WebSockets, login de admin, ruta /j/<token> del QR
server/game.js      Mesa de juego: asientos, QR, temporizadores, bot, motor de combate
server/protocol.js  Protocolo de Showdown → eventos para el proyector
server/bot.js       Rival automático (daño esperado, curas, cambios)
server/config.js    Ajustes persistentes
server/selftest.js  `npm run test:sim` — bot contra bot sin red
server/e2e.js       Prueba de extremo a extremo (1v1, rechazo del tercero, piloto automático)
public/             screen · play · admin
deploy/             systemd + Caddy
```

## Notas

- Pokémon es marca de Nintendo/Game Freak. Para uso puntual y sin ánimo de lucro el
  riesgo es bajo; no lo uses en cartelería, merchandising ni con patrocinio.
- Los nombres de Pokémon y movimientos salen en inglés (datos de Showdown); los
  mensajes del combate, en español.
- Los jugadores se llaman «Entrenador 1/2» y pueden poner un nombre (hasta 14 caracteres).
  No hay filtro de palabrotas: tienes el botón **Expulsar** antes de que empiece el combate
  y puedes desactivar los nombres en *Ajustes*.
