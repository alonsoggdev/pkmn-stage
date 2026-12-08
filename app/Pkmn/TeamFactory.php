<?php

namespace App\Pkmn;

/** Genera equipos aleatorios a partir de los sets de Random Battle. */
class TeamFactory
{
    /** @return array<int, array> dos equipos de $size Pokémon sin repetir especie */
    public static function pair(int $size): array
    {
        $ids = array_keys(Dex::sets());
        shuffle($ids);
        $picked = array_slice($ids, 0, $size * 2);

        return [
            array_map(fn ($id) => self::mon($id), array_slice($picked, 0, $size)),
            array_map(fn ($id) => self::mon($id), array_slice($picked, $size, $size)),
        ];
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

        return Battle::makeMon($speciesId, (int) $set['level'], array_values($moves));
    }
}
