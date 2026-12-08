<?php

namespace App\Pkmn;

/** Genera equipos aleatorios a partir de los sets de Random Battle. */
class TeamFactory
{
    /** Todos los Pokémon (jugadores y bot) combaten a este nivel. */
    public const LEVEL = 50;

    /** @return array<int, array> dos equipos de $size Pokémon sin repetir especie */
    public static function pair(int $size): array
    {
        $a = self::fill([], $size);

        return [self::build($a), self::build(self::fill([], $size, $a))];
    }

    /**
     * Completa una lista de especies hasta $size con especies al azar
     * (sin repetir dentro del equipo y evitando, si se puede, las de $avoid).
     *
     * @return string[]
     */
    public static function fill(array $ids, int $size, array $avoid = []): array
    {
        $ids = array_slice(array_values(array_unique(array_filter($ids, fn ($id) => isset(Dex::sets()[$id])))), 0, $size);
        $pool = array_diff(array_keys(Dex::sets()), $ids, $avoid);
        if (count($pool) < $size - count($ids)) {
            $pool = array_diff(array_keys(Dex::sets()), $ids);
        }
        $pool = array_values($pool);
        shuffle($pool);

        return [...$ids, ...array_slice($pool, 0, $size - count($ids))];
    }

    /** @return array<int, array> */
    public static function build(array $ids): array
    {
        return array_map(fn ($id) => self::mon($id), $ids);
    }

    /** Generación a partir del número de la Pokédex nacional. */
    public static function gen(int $num): int
    {
        foreach ([151, 251, 386, 493, 649, 721, 809, 905] as $i => $max) {
            if ($num <= $max) {
                return $i + 1;
            }
        }

        return 9;
    }

    /** Lista para el buscador del móvil: [{id, name, types, gen}] */
    public static function catalog(): array
    {
        $out = [];
        foreach (array_keys(Dex::sets()) as $id) {
            $sp = Dex::species()[$id];
            $out[] = ['id' => $id, 'name' => $sp['name'], 'types' => $sp['types'], 'gen' => self::gen((int) ($sp['num'] ?? 0)), 'num' => (int) ($sp['num'] ?? 0)];
        }
        usort($out, fn ($a, $b) => [$a['num'], $a['name']] <=> [$b['num'], $b['name']]);

        return $out;
    }

    public static function mon(string $speciesId): array
    {
        $set = Dex::sets()[$speciesId];
        $role = $set['roles'] ? $set['roles'][array_rand($set['roles'])] : $set['pool'];
        $moves = $role;
        shuffle($moves);
        $moves = array_slice($moves, 0, 4);
        // completar con el resto del repertorio si el rol tiene menos de 4
        foreach ($set['pool'] as $id) {
            if (count($moves) >= 4) {
                break;
            }
            if (! in_array($id, $moves, true)) {
                $moves[] = $id;
            }
        }
        // garantizar al menos un ataque
        $isAttack = fn ($id) => Dex::move($id)['cat'] !== 'Status';
        if (! array_filter($moves, $isAttack)) {
            $attack = current(array_filter($set['pool'], $isAttack));
            $moves[count($moves) - 1] = $attack;
        }

        return Battle::makeMon($speciesId, self::LEVEL, array_values($moves));
    }
}
