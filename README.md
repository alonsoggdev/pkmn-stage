# PokéConcert · pkmn-stage

Combates Pokémon en directo para conciertos. Se muestra un QR en el proyector; el primero que lo escanea (o los dos primeros, en modo PvP) juega desde su móvil contra un bot o contra otra persona. Tú lo controlas todo desde el panel de administración.

Hecho con **Laravel 13 / PHP 8.3**. No hace falta base de datos, Node ni WebSockets. El proyector y los móviles consultan al servidor cada medio segundo, y el estado de la partida avanza en cada petición.

## Páginas

| URL | Para qué |
| --- | --- |
| `/admin` | Panel: lanzar partida (Jugador vs Bot, Jugador vs Jugador, Demo), expulsar, ajustes, historial |
| `/screen?key=…` | Proyector a pantalla completa. El enlace con la clave aparece en el panel |
| `/j/{token}` | Lo que abre el QR. Asigna el asiento y redirige a `/play` |
| `/play` | Mando del jugador en el móvil |

## Reglas de tiempo

- **Elegir equipo:** cuando se llenan los asientos, cada jugador tiene 1 minuto (configurable) para elegir nombre de entrenador y montar su equipo de 6 desde el móvil. Puede buscar por nombre, tipo o generación, o pulsar «Aleatorio» tantas veces como quiera. Si se acaba el tiempo, los huecos libres se rellenan al azar. Si todos pulsan «¡Listo!», el combate empieza a los 3 s.
- **Nivel 50:** todos los Pokémon, del jugador y del rival, van a nivel 50.
- **Mochila:** cada entrenador lleva un Revivir, dos Superpociones, una Hiperpoción y un Antídoto. Usar un objeto gasta el turno y va antes que los ataques. El bot también los usa.
- **Turnos:** 20 s por turno (configurable). Bajan a 10 s en los últimos 2 minutos y a 6 s en los últimos 45 s.
- **Piloto automático:** si un jugador deja pasar 2 turnos sin elegir, el bot juega por él.
- **Tope de partida:** 8,5 minutos. Al llegar al tope gana quien conserve más vida (en %).

## Motor de combate

Motor propio en PHP (`app/Pkmn/Battle.php`), más sencillo que Showdown:

- Incluye: fórmula de daño de 5.ª gen en adelante, tabla de tipos, STAB, críticos, precisión, prioridad, estados (quemado, paralizado, dormido, congelado, envenenado y envenenado grave), cambios de estadísticas, curación, drenaje, retroceso, golpes múltiples, retroceso por miedo y Protección.
- No incluye habilidades ni objetos.

En el proyector, cada ataque tiene efectos especiales según su tipo y categoría (`public/static/fx.js`).

Los datos (Pokémon, movimientos y sets de Random Battle) salen de los JSON públicos de Showdown y se guardan en `resources/data/`.

## En local

```bash
composer install
cp .env.example .env
php artisan key:generate
# pon ADMIN_PASSWORD en .env
php artisan serve
```

Comandos útiles:

```bash
php artisan pkmn:import-data      # vuelve a descargar los datos de Pokémon (ya vienen en el repo)
php artisan pkmn:selftest 200     # 200 combates bot contra bot para comprobar el motor
php artisan test                  # tests
```

## Variables de entorno

| Variable | |
| --- | --- |
| `ADMIN_PASSWORD` | Contraseña del panel. **Obligatoria** |
| `SCREEN_KEY` | Clave de la URL del proyector. Si no la pones, se deriva de la contraseña |
| `PUBLIC_URL` | URL pública (p. ej. `https://retos.tudominio.com`). Es la que lleva el QR |
| `PKMN_DATA_DIR` | Dónde se guardan los ajustes y el historial (por defecto `storage/app/pkmn`) |

## Despliegue en el VPS (Ubuntu + Caddy + PHP-FPM)

```bash
# 1. PHP y Composer
sudo apt update
sudo apt install -y php8.3-fpm php8.3-cli php8.3-mbstring php8.3-xml php8.3-curl php8.3-zip unzip git
curl -sS https://getcomposer.org/installer | php && sudo mv composer.phar /usr/local/bin/composer

# 2. Código
sudo mkdir -p /var/www && cd /var/www
sudo git clone https://github.com/alonsoggdev/pkmn-stage.git
sudo chown -R $USER:www-data pkmn-stage && cd pkmn-stage
composer install --no-dev --optimize-autoloader
cp .env.example .env
php artisan key:generate
nano .env   # APP_ENV=production, APP_DEBUG=false, APP_URL, PUBLIC_URL, ADMIN_PASSWORD

# 3. Permisos y cachés
sudo chown -R www-data:www-data storage bootstrap/cache
sudo chmod -R ug+rwX storage bootstrap/cache
php artisan config:cache && php artisan route:cache && php artisan view:cache

# 4. Caddy (HTTPS automático)
sudo apt install -y caddy
sudo cp deploy/Caddyfile /etc/caddy/Caddyfile   # cambia el dominio dentro
sudo systemctl reload caddy
```

Apunta el registro DNS (A) de tu subdominio a la IP del VPS antes de recargar Caddy.

Para **actualizar**:

```bash
cd /var/www/pkmn-stage
git pull
composer install --no-dev --optimize-autoloader
php artisan config:cache && php artisan route:cache && php artisan view:cache
sudo systemctl reload php8.3-fpm
```

## El día del concierto

1. Abre `/admin` en el móvil o el portátil y entra.
2. Pulsa «Abrir pantalla del proyector» y pon esa pestaña a pantalla completa (F11) en el ordenador del proyector.
3. Elige «Jugador vs Bot» o «Jugador vs Jugador». El QR aparece en el proyector.
4. Cuando entra la gente necesaria empieza una cuenta atrás. Si hay alguien que no debía, puedes expulsarlo desde el panel.
