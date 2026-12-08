<?php

namespace App\Pkmn;

/**
 * Ajustes editables desde el panel, guardados en storage/app/pkmn/config.json.
 *
 * Por defecto pensados para que un combate NUNCA pase de ~8:30:
 *  · 6 Pokémon por equipo, todos a nivel 50
 *  · 20 s por turno (baja sola a 10 s / 6 s al acercarse el final)
 *  · tope duro de 8,5 min: si no ha terminado, gana quien tenga más vida
 */
class Settings
{
    public const DEFAULTS = [
        'title' => 'TU BANDA',
        'subtitle' => '¿Te atreves a retarnos? Escanea y combate',
        'turnSeconds' => 20,
        'teamSize' => 6,
        'maxMinutes' => 8.5,
        'countdownSeconds' => 8,
        'pickSeconds' => 60,
        'resultSeconds' => 20,
        'autoStart' => true,
        'allowNames' => true,
    ];

    private const LIMITS = [
        'turnSeconds' => [8, 60], 'teamSize' => [1, 6], 'maxMinutes' => [2, 20],
        'countdownSeconds' => [3, 30], 'pickSeconds' => [10, 120], 'resultSeconds' => [5, 120],
    ];

    private const SCHEMA = 2;

    private static ?array $cache = null;

    public static function path(): string
    {
        return config('pkmn.data_dir').'/config.json';
    }

    public static function all(): array
    {
        if (self::$cache === null) {
            $saved = (is_file(self::path()) ? json_decode(file_get_contents(self::path()), true) : []) ?: [];
            if (($saved['schema'] ?? 1) < self::SCHEMA) {
                // ajustes guardados con los valores por defecto antiguos (3 Pokémon, 30 s): pasan a los nuevos
                unset($saved['teamSize'], $saved['pickSeconds']);
            }
            self::$cache = array_merge(self::DEFAULTS, array_intersect_key($saved ?: [], self::DEFAULTS));
        }

        return self::$cache;
    }

    public static function get(string $key): mixed
    {
        return self::all()[$key];
    }

    public static function update(array $patch): array
    {
        $v = self::all();
        foreach ($patch as $k => $val) {
            if (! array_key_exists($k, self::DEFAULTS)) {
                continue;
            }
            $def = self::DEFAULTS[$k];
            if (is_bool($def)) {
                $v[$k] = filter_var($val, FILTER_VALIDATE_BOOLEAN);
            } elseif (is_int($def) || is_float($def)) {
                if (! is_numeric($val)) {
                    continue;
                }
                [$lo, $hi] = self::LIMITS[$k];
                $n = min($hi, max($lo, (float) $val));
                $v[$k] = $k === 'maxMinutes' ? $n : (int) round($n);
            } else {
                $v[$k] = mb_substr(trim((string) $val), 0, 80);
            }
        }
        @mkdir(dirname(self::path()), 0775, true);
        file_put_contents(self::path(), json_encode([...$v, 'schema' => self::SCHEMA], JSON_PRETTY_PRINT | JSON_UNESCAPED_UNICODE));

        return self::$cache = $v;
    }

    /** Para los tests. */
    public static function forget(): void
    {
        self::$cache = null;
    }
}
