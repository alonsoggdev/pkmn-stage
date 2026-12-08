<?php

namespace App\Pkmn;

/**
 * Rival automático. Elige el ataque con más daño esperado (potencia × STAB ×
 * eficacia × precisión × su stat de ataque), se cura si va justo de vida y
 * cambia de Pokémon si el actual no puede hacer nada útil.
 */
class Bot
{
    /** @return array{0:string,1:int,2?:int} [tipo, índice, objetivo] p. ej. ['move', 2] o ['item', 2, 1] */
    public static function choose(Battle $b, string $side): array
    {
        $req = $b->request($side);
        if (! $req) {
            return ['move', 1];
        }
        $foe = $b->active($b->foe($side));
        $foeTypes = $foe['fainted'] ? ['Normal'] : $foe['types'];
        $team = $b->sides[$side]['team'];

        if ($req['kind'] === 'switch') {
            return ['switch', self::bestSwitch($b, $side, $foeTypes) + 1];
        }
        if ($req['struggle']) {
            return ['move', 1];
        }

        $me = $b->active($side);
        $hp = $me['hp'] / $me['stats']['hp'];
        if ($item = self::item($b, $side, $req, $hp)) {
            return $item;
        }
        $best = null;
        foreach ($req['moves'] as $m) {
            if ($m['disabled']) {
                continue;
            }
            $s = self::score(Dex::move($m['id']), $me, $foeTypes, $hp) * (0.9 + mt_rand() / mt_getrandmax() * 0.2);
            if (! $best || $s > $best[1]) {
                $best = [$m['i'], $s];
            }
        }

        // ¿merece la pena cambiar?
        if ($best[1] < 28 && $req['canSwitch'] && mt_rand(1, 10) <= 6) {
            $i = self::bestSwitch($b, $side, $foeTypes);
            if (self::matchup($team[$i], $foeTypes) > self::matchup($me, $foeTypes) * 1.8) {
                return ['switch', $i + 1];
            }
        }

        return ['move', $best[0]];
    }

    /** A veces usa la mochila: curar al que está en combate si va muy justo, antídoto o revivir. */
    private static function item(Battle $b, string $side, array $req, float $hp): ?array
    {
        $bag = array_column($req['bag'] ?? [], null, 'id');
        $active = $b->sides[$side]['active'] + 1;
        $usable = fn ($id, $t) => isset($bag[$id]) && in_array($t, $bag[$id]['targets'], true);
        if ($hp < 0.3 && mt_rand(1, 10) <= 6) {
            $missing = $b->active($side)['stats']['hp'] - $b->active($side)['hp'];
            foreach ($missing > 80 ? ['hyperpotion', 'superpotion'] : ['superpotion', 'hyperpotion'] as $id) {
                if ($usable($id, $active)) {
                    return ['item', $bag[$id]['i'], $active];
                }
            }
        }
        if ($hp > 0.4 && in_array($b->active($side)['status'], ['psn', 'tox'], true) && $usable('antidote', $active) && mt_rand(1, 10) <= 4) {
            return ['item', $bag['antidote']['i'], $active];
        }
        if (isset($bag['revive']) && $bag['revive']['targets'] && $hp > 0.5 && mt_rand(1, 10) <= 2) {
            return ['item', $bag['revive']['i'], $bag['revive']['targets'][0]];
        }

        return null;
    }

    private static function score(array $mv, array $me, array $foeTypes, float $hp): float
    {
        if ($mv['cat'] === 'Status') {
            if (isset($mv['heal']) || ! empty($mv['rest'])) {
                return $hp < 0.45 ? 80 : 3;
            }
            if (! empty($mv['protect'])) {
                return 6;
            }
            if (isset($mv['selfBoosts'])) {
                return $hp > 0.6 ? 35 : 8;
            }
            if (isset($mv['status'])) {
                return Dex::effectiveness($mv['type'], $foeTypes) == 0 ? 0 : 22;
            }

            return 12;
        }
        $bp = isset($mv['dmg']) ? 70 : $mv['bp'];
        if (isset($mv['mh'])) {
            $bp *= is_array($mv['mh']) ? 3 : $mv['mh'];
        }
        $stab = in_array($mv['type'], $me['types'], true) ? 1.5 : 1;
        $eff = isset($mv['dmg']) ? (Dex::effectiveness($mv['type'], $foeTypes) == 0 ? 0 : 1) : Dex::effectiveness($mv['type'], $foeTypes);
        $acc = $mv['acc'] === true ? 1 : $mv['acc'] / 100;
        $stat = ($mv['cat'] === 'Physical' ? $me['stats']['atk'] : $me['stats']['spa']) / 150;
        $s = $bp * $stab * $eff * $acc * max(0.4, $stat);
        if (! empty($mv['selfdestruct'])) {
            $s *= $hp < 0.3 ? 1 : 0.25;
        }

        return $s;
    }

    private static function matchup(array $mon, array $foeTypes): float
    {
        $offense = 0;
        foreach ($mon['moves'] as $m) {
            $mv = Dex::move($m['id']);
            if ($mv['cat'] !== 'Status') {
                $offense = max($offense, ($mv['bp'] ?: 70) * (in_array($mv['type'], $mon['types'], true) ? 1.5 : 1) * Dex::effectiveness($mv['type'], $foeTypes));
            }
        }
        $defense = 0.25;
        foreach ($foeTypes as $t) {
            $defense = max($defense, Dex::effectiveness($t, $mon['types']));
        }

        return $offense / $defense * (0.4 + $mon['hp'] / $mon['stats']['hp']);
    }

    private static function bestSwitch(Battle $b, string $side, array $foeTypes): int
    {
        $team = $b->sides[$side]['team'];
        $best = null;
        foreach ($b->bench($side) as $i) {
            $s = self::matchup($team[$i], $foeTypes);
            if ($best === null || $s > $best[1]) {
                $best = [$i, $s];
            }
        }

        return $best[0];
    }
}
