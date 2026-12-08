<?php

return [
    // Contraseña del panel /admin. Obligatoria.
    'admin_password' => env('ADMIN_PASSWORD'),

    // Clave de la URL del proyector (/screen?key=…). Si se deja vacía se deriva
    // de ADMIN_PASSWORD, así que cambia si cambias la contraseña.
    'screen_key' => env('SCREEN_KEY'),

    // URL pública a la que apunta el QR (https://retos.tudominio.com).
    // Vacía: se usa el dominio desde el que se abrió el panel.
    'public_url' => env('PUBLIC_URL'),

    // Dónde se guardan los ajustes del panel (config.json) y el historial (history.jsonl).
    'data_dir' => env('PKMN_DATA_DIR', storage_path('app/pkmn')),
];
