<?php

namespace App\Pkmn;

use Illuminate\Support\Facades\Cache;

/**
 * Carga la mesa de la caché bajo un cerrojo, hace avanzar el reloj,
 * aplica el cambio y la vuelve a guardar. Todas las peticiones pasan por aquí,
 * así que nunca hay dos escribiendo a la vez.
 */
class TableStore
{
    private const KEY = 'pkmn.table';

    /**
     * @template T
     *
     * @param  callable(Table): T  $fn
     * @return T
     */
    public static function run(callable $fn): mixed
    {
        return Cache::lock('pkmn.table.lock', 10)->block(5, function () use ($fn) {
            $table = Table::fromArray(Cache::get(self::KEY));
            $table->tick();
            $out = $fn($table);
            Cache::forever(self::KEY, $table->toArray());

            return $out;
        });
    }

    public static function forget(): void
    {
        Cache::forget(self::KEY);
    }
}
