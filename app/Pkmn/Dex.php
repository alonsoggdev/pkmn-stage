<?php

namespace App\Pkmn;

/**
 * Datos de Pokémon (importados de Showdown con `php artisan pkmn:import-data`)
 * y tabla de tipos.
 */
class Dex
{
    private static ?array $species = null;

    private static ?array $moves = null;

    private static ?array $sets = null;

    /** atacante => [defensor => multiplicador]; lo que no aparece es ×1 */
    private const CHART = [
        'Normal' => ['Rock' => .5, 'Steel' => .5, 'Ghost' => 0],
        'Fire' => ['Grass' => 2, 'Ice' => 2, 'Bug' => 2, 'Steel' => 2, 'Fire' => .5, 'Water' => .5, 'Rock' => .5, 'Dragon' => .5],
        'Water' => ['Fire' => 2, 'Ground' => 2, 'Rock' => 2, 'Water' => .5, 'Grass' => .5, 'Dragon' => .5],
        'Electric' => ['Water' => 2, 'Flying' => 2, 'Electric' => .5, 'Grass' => .5, 'Dragon' => .5, 'Ground' => 0],
        'Grass' => ['Water' => 2, 'Ground' => 2, 'Rock' => 2, 'Fire' => .5, 'Grass' => .5, 'Poison' => .5, 'Flying' => .5, 'Bug' => .5, 'Dragon' => .5, 'Steel' => .5],
        'Ice' => ['Grass' => 2, 'Ground' => 2, 'Flying' => 2, 'Dragon' => 2, 'Fire' => .5, 'Water' => .5, 'Ice' => .5, 'Steel' => .5],
        'Fighting' => ['Normal' => 2, 'Ice' => 2, 'Rock' => 2, 'Dark' => 2, 'Steel' => 2, 'Poison' => .5, 'Flying' => .5, 'Psychic' => .5, 'Bug' => .5, 'Fairy' => .5, 'Ghost' => 0],
        'Poison' => ['Grass' => 2, 'Fairy' => 2, 'Poison' => .5, 'Ground' => .5, 'Rock' => .5, 'Ghost' => .5, 'Steel' => 0],
        'Ground' => ['Fire' => 2, 'Electric' => 2, 'Poison' => 2, 'Rock' => 2, 'Steel' => 2, 'Grass' => .5, 'Bug' => .5, 'Flying' => 0],
        'Flying' => ['Grass' => 2, 'Fighting' => 2, 'Bug' => 2, 'Electric' => .5, 'Rock' => .5, 'Steel' => .5],
        'Psychic' => ['Fighting' => 2, 'Poison' => 2, 'Psychic' => .5, 'Steel' => .5, 'Dark' => 0],
        'Bug' => ['Grass' => 2, 'Psychic' => 2, 'Dark' => 2, 'Fire' => .5, 'Fighting' => .5, 'Poison' => .5, 'Flying' => .5, 'Ghost' => .5, 'Steel' => .5, 'Fairy' => .5],
        'Rock' => ['Fire' => 2, 'Ice' => 2, 'Flying' => 2, 'Bug' => 2, 'Fighting' => .5, 'Ground' => .5, 'Steel' => .5],
        'Ghost' => ['Psychic' => 2, 'Ghost' => 2, 'Dark' => .5, 'Normal' => 0],
        'Dragon' => ['Dragon' => 2, 'Steel' => .5, 'Fairy' => 0],
        'Dark' => ['Psychic' => 2, 'Ghost' => 2, 'Fighting' => .5, 'Dark' => .5, 'Fairy' => .5],
        'Steel' => ['Ice' => 2, 'Rock' => 2, 'Fairy' => 2, 'Fire' => .5, 'Water' => .5, 'Electric' => .5, 'Steel' => .5],
        'Fairy' => ['Fighting' => 2, 'Dragon' => 2, 'Dark' => 2, 'Fire' => .5, 'Poison' => .5, 'Steel' => .5],
    ];

    public static function toId(string $s): string
    {
        return preg_replace('/[^a-z0-9]/', '', strtolower($s));
    }

    public static function effectiveness(string $moveType, array $defTypes): float
    {
        $m = 1.0;
        foreach ($defTypes as $t) {
            $m *= self::CHART[$moveType][$t] ?? 1;
        }

        return $m;
    }

    public static function species(): array
    {
        return self::$species ??= self::load('species');
    }

    public static function moves(): array
    {
        return self::$moves ??= self::load('moves');
    }

    public static function sets(): array
    {
        return self::$sets ??= self::load('sets');
    }

    public static function move(string $id): ?array
    {
        return self::moves()[$id] ?? null;
    }

    private static function load(string $file): array
    {
        $path = resource_path("data/{$file}.json");
        if (! is_file($path)) {
            throw new \RuntimeException("Faltan los datos ({$path}). Ejecuta: php artisan pkmn:import-data");
        }

        return json_decode(file_get_contents($path), true, 512, JSON_THROW_ON_ERROR);
    }
}
