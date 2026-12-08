<?php

namespace App\Pkmn;

/**
 * Motor de combate individual (1 contra 1, equipos de N Pokémon).
 *
 * Simula: fórmula de daño de 5.ª gen en adelante, tipos, STAB, críticos,
 * precisión/evasión, prioridad y velocidad, estados (quemado, paralizado,
 * dormido, congelado, envenenado, gravemente envenenado), subidas y bajadas
 * de características, curas, Descanso, drenaje, retroceso, autodestrucción,
 * golpes múltiples, retroceso (flinch) y Protección.
 * No simula habilidades, objetos, climas, campos ni trampas.
 *
 * Todo el estado es serializable (arrays), para guardarlo entre peticiones.
 * Cada acción produce "eventos" que la pantalla del proyector anima.
 */
class Battle
{
    public const SIDES = ['p1', 'p2'];

    private const STATS = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'];

    private const STATUS_ES = [
        'brn' => 'quemado', 'par' => 'paralizado', 'slp' => 'dormido', 'frz' => 'congelado',
        'psn' => 'envenenado', 'tox' => 'gravemente envenenado',
    ];

    private const STAT_ES = [
        'atk' => 'el Ataque', 'def' => 'la Defensa', 'spa' => 'el At. Esp.', 'spd' => 'la Def. Esp.',
        'spe' => 'la Velocidad', 'accuracy' => 'la Precisión', 'evasion' => 'la Evasión',
    ];

    /** Mochila de cada entrenador: id => [nombre, cantidad inicial] */
    public const ITEMS = [
        'revive' => ['name' => 'Revivir', 'count' => 1, 'desc' => 'Reanima a un Pokémon debilitado con la mitad de sus PS'],
        'superpotion' => ['name' => 'Superpoción', 'count' => 2, 'desc' => 'Recupera 60 PS'],
        'hyperpotion' => ['name' => 'Hiperpoción', 'count' => 1, 'desc' => 'Recupera 120 PS'],
        'antidote' => ['name' => 'Antídoto', 'count' => 1, 'desc' => 'Cura el envenenamiento'],
    ];

    private const STRUGGLE = ['name' => 'Struggle', 'type' => 'Normal', 'cat' => 'Physical', 'bp' => 50, 'acc' => true, 'pp' => 1, 'pri' => 0];

    /** @var array<string, array{name:string, team:array, active:?int, vol:array}> */
    public array $sides = [];

    public int $turn = 0;

    /** Qué tiene que elegir cada lado: 'move', 'switch' o null */
    public array $needs = ['p1' => null, 'p2' => null];

    public array $choices = ['p1' => null, 'p2' => null];

    public bool $ended = false;

    public ?string $winner = null; // 'p1', 'p2' o null (empate)

    private array $events = [];

    private array $acted = [];

    // ───────────────────────── creación ─────────────────────────

    public static function create(array $names, array $teams): self
    {
        $b = new self;
        foreach (self::SIDES as $i => $side) {
            $b->sides[$side] = [
                'name' => $names[$i], 'team' => $teams[$i], 'active' => null, 'vol' => self::freshVolatiles(),
                'bag' => array_map(fn ($it) => $it['count'], self::ITEMS),
            ];
        }

        return $b;
    }

    public function toArray(): array
    {
        return [
            'sides' => $this->sides, 'turn' => $this->turn, 'needs' => $this->needs,
            'choices' => $this->choices, 'ended' => $this->ended, 'winner' => $this->winner,
        ];
    }

    public static function fromArray(array $a): self
    {
        $b = new self;
        foreach ($a as $k => $v) {
            $b->{$k} = $v;
        }

        return $b;
    }

    /** Construye un Pokémon a nivel `level` con 84 EVs y 31 IVs en todo (como Random Battle). */
    public static function makeMon(string $speciesId, int $level, array $moveIds): array
    {
        $sp = Dex::species()[$speciesId];
        $stats = [];
        foreach (self::STATS as $i => $stat) {
            $core = intdiv((2 * $sp['bs'][$i] + 31 + 21) * $level, 100);
            $stats[$stat] = $stat === 'hp' ? $core + $level + 10 : $core + 5;
        }

        return [
            'species' => $sp['name'], 'types' => $sp['types'], 'level' => $level, 'stats' => $stats,
            'hp' => $stats['hp'], 'status' => '', 'slp' => 0, 'tox' => 0, 'fainted' => false,
            'boosts' => self::freshBoosts(), 'protectCount' => 0,
            'moves' => array_map(fn ($id) => ['id' => $id, 'pp' => Dex::move($id)['pp'], 'maxpp' => Dex::move($id)['pp']], $moveIds),
        ];
    }

    private static function freshBoosts(): array
    {
        return ['atk' => 0, 'def' => 0, 'spa' => 0, 'spd' => 0, 'spe' => 0, 'accuracy' => 0, 'evasion' => 0];
    }

    private static function freshVolatiles(): array
    {
        return ['protect' => false, 'flinch' => false];
    }

    /** Salen los primeros Pokémon de cada equipo y empieza el turno 1. */
    public function start(): array
    {
        $this->events = [];
        foreach (self::SIDES as $side) {
            $this->switchIn($side, 0);
        }
        $this->nextTurn();

        return $this->flush();
    }

    // ───────────────────────── peticiones y elecciones ─────────────────────────

    public function request(string $side): ?array
    {
        $kind = $this->needs[$side];
        if ($this->ended || $kind === null || $this->choices[$side] !== null) {
            return null;
        }
        $s = $this->sides[$side];
        $team = [];
        foreach ($s['team'] as $i => $m) {
            $team[] = [
                'i' => $i + 1, 'species' => $m['species'], 'active' => $i === $s['active'],
                'fainted' => $m['fainted'], 'hp' => self::pct($m), 'status' => $m['status'],
            ];
        }
        $moves = [];
        $struggle = false;
        if ($kind === 'move') {
            $mon = $s['team'][$s['active']];
            foreach ($mon['moves'] as $i => $mv) {
                $d = Dex::move($mv['id']);
                $moves[] = [
                    'i' => $i + 1, 'id' => $mv['id'], 'name' => $d['name'], 'type' => $d['type'], 'cat' => $d['cat'],
                    'bp' => $d['bp'], 'pp' => $mv['pp'], 'maxpp' => $mv['maxpp'], 'disabled' => $mv['pp'] <= 0,
                ];
            }
            $struggle = ! array_filter($moves, fn ($m) => ! $m['disabled']);
        }

        $bag = [];
        if ($kind === 'move') {
            foreach (array_keys(self::ITEMS) as $n => $id) {
                $targets = array_values(array_filter(range(1, count($s['team'])), fn ($t) => $this->itemFits($side, $id, $t)));
                $bag[] = [
                    'i' => $n + 1, 'id' => $id, 'name' => self::ITEMS[$id]['name'], 'desc' => self::ITEMS[$id]['desc'],
                    'count' => $this->bagCount($side, $id), 'targets' => $targets,
                ];
            }
        }

        return [
            'kind' => $kind, 'moves' => $moves, 'team' => $team, 'struggle' => $struggle,
            'canSwitch' => (bool) $this->bench($side), 'bag' => $bag,
        ];
    }

    /** Valida y guarda la elección. Devuelve false si no es válida. */
    public function choose(string $side, string $kind, int $index, ?int $target = null): bool
    {
        $req = $this->request($side);
        if (! $req) {
            return false;
        }
        if ($kind === 'item') {
            $id = array_keys(self::ITEMS)[$index - 1] ?? null;
            if ($req['kind'] !== 'move' || ! $id || ! $target || ! $this->itemFits($side, $id, $target)) {
                return false;
            }
            $this->choices[$side] = ['item', $index, $target];

            return true;
        }
        if ($kind === 'switch') {
            if (! in_array($index - 1, $this->bench($side), true)) {
                return false;
            }
        } elseif ($kind === 'move') {
            if ($req['kind'] !== 'move') {
                return false;
            }
            if (! $req['struggle']) {
                $m = $req['moves'][$index - 1] ?? null;
                if (! $m || $m['disabled']) {
                    return false;
                }
            }
        } else {
            return false;
        }
        $this->choices[$side] = [$kind, $index];

        return true;
    }

    public function ready(): bool
    {
        foreach (self::SIDES as $side) {
            if ($this->needs[$side] !== null && $this->choices[$side] === null) {
                return false;
            }
        }

        return ! $this->ended;
    }

    /** Índices (base 0) de los Pokémon que pueden entrar. */
    public function bench(string $side): array
    {
        $s = $this->sides[$side];
        $out = [];
        foreach ($s['team'] as $i => $m) {
            if ($i !== $s['active'] && ! $m['fainted']) {
                $out[] = $i;
            }
        }

        return $out;
    }

    // ───────────────────────── resolución ─────────────────────────

    /** Ejecuta las elecciones pendientes y devuelve los eventos. */
    public function resolve(): array
    {
        $this->events = [];
        $choices = $this->choices;
        $wasForced = in_array('switch', $this->needs, true) && ! in_array('move', $this->needs, true);
        $this->choices = ['p1' => null, 'p2' => null];
        $this->needs = ['p1' => null, 'p2' => null];

        if ($wasForced) { // cambios tras un KO
            foreach (self::SIDES as $side) {
                if ($choices[$side]) {
                    $this->switchIn($side, $choices[$side][1] - 1);
                }
            }
            $this->nextTurn();

            return $this->flush();
        }

        // orden de actuación: cambios primero, luego prioridad y velocidad
        $actions = [];
        foreach (self::SIDES as $side) {
            [$kind, $idx] = $choices[$side];
            $pri = match ($kind) { 'switch' => 7, 'item' => 6, default => $this->moveData($side, $idx)['pri'] };
            $actions[] = ['side' => $side, 'kind' => $kind, 'idx' => $idx, 'target' => $choices[$side][2] ?? null, 'pri' => $pri, 'spe' => $this->speed($side), 'r' => mt_rand()];
        }
        usort($actions, fn ($a, $b) => [$b['pri'], $b['spe'], $b['r']] <=> [$a['pri'], $a['spe'], $a['r']]);

        $this->acted = [];
        foreach ($actions as $a) {
            if ($this->ended) {
                break;
            }
            if ($a['kind'] === 'switch') {
                $this->switchIn($a['side'], $a['idx'] - 1);
            } elseif ($a['kind'] === 'item') {
                $this->useItem($a['side'], array_keys(self::ITEMS)[$a['idx'] - 1], $a['target']);
            } else {
                $this->useMove($a['side'], $a['idx']);
            }
            $this->acted[$a['side']] = true;
        }
        if (! $this->ended) {
            $this->residual();
        }
        foreach (self::SIDES as $side) {
            $this->sides[$side]['vol'] = self::freshVolatiles();
        }
        if (! $this->ended) {
            $this->afterTurn();
        }

        return $this->flush();
    }

    private function afterTurn(): void
    {
        $forced = false;
        foreach (self::SIDES as $side) {
            $mon = $this->active($side);
            if ($mon['fainted'] && $this->bench($side)) {
                $this->needs[$side] = 'switch';
                $forced = true;
            }
        }
        if (! $forced) {
            $this->nextTurn();
        }
    }

    private function nextTurn(): void
    {
        $this->turn++;
        $this->emit(['k' => 'turn', 'n' => $this->turn]);
        $this->needs = ['p1' => 'move', 'p2' => 'move'];
    }

    // ───────────────────────── acciones ─────────────────────────

    private function switchIn(string $side, int $i): void
    {
        $s = &$this->sides[$side];
        if ($s['active'] !== null) { // al salir se pierden las subidas y se reinicia el tóxico
            $s['team'][$s['active']]['boosts'] = self::freshBoosts();
            $s['team'][$s['active']]['tox'] = 0;
            $s['team'][$s['active']]['protectCount'] = 0;
        }
        $s['active'] = $i;
        $s['vol'] = self::freshVolatiles();
        $m = $s['team'][$i];
        $this->emit([
            'k' => 'switch', 'side' => $side, 'species' => $m['species'], 'level' => $m['level'],
            'hp' => self::pct($m), 'status' => $m['status'], 'trainer' => $s['name'], 'drag' => false,
        ]);
    }

    // ───────────────────────── objetos ─────────────────────────

    public function bagCount(string $side, string $id): int
    {
        return (int) ($this->sides[$side]['bag'][$id] ?? self::ITEMS[$id]['count']);
    }

    /** ¿Se puede usar este objeto en el Pokémon número $target (base 1)? */
    public function itemFits(string $side, string $id, int $target): bool
    {
        $m = $this->sides[$side]['team'][$target - 1] ?? null;
        if (! $m || $this->bagCount($side, $id) <= 0) {
            return false;
        }

        return match ($id) {
            'revive' => $m['fainted'],
            'superpotion', 'hyperpotion' => ! $m['fainted'] && $m['hp'] < $m['stats']['hp'],
            'antidote' => ! $m['fainted'] && in_array($m['status'], ['psn', 'tox'], true),
            default => false,
        };
    }

    private function useItem(string $side, string $id, int $target): void
    {
        $s = &$this->sides[$side];
        $item = self::ITEMS[$id]['name'];
        $m = &$s['team'][$target - 1];
        $isActive = $target - 1 === $s['active'];
        $this->emit(['k' => 'item', 'side' => $side, 'item' => $id, 'slot' => $target - 1, 'msg' => "¡{$s['name']} usó {$item} en {$m['species']}!"]);
        if (! $this->itemFits($side, $id, $target)) {
            $this->text('Pero no tuvo ningún efecto...', 'meh');

            return;
        }
        $s['bag'][$id] = $this->bagCount($side, $id) - 1;
        switch ($id) {
            case 'revive':
                $m['fainted'] = false;
                $m['hp'] = max(1, intdiv($m['stats']['hp'], 2));
                $m['status'] = '';
                $m['slp'] = $m['tox'] = 0;
                $m['boosts'] = self::freshBoosts();
                $this->emit(['k' => 'revive', 'side' => $side, 'slot' => $target - 1, 'hp' => self::pct($m), 'msg' => "¡{$m['species']} se ha recuperado!"]);
                break;
            case 'superpotion':
            case 'hyperpotion':
                $before = $m['hp'];
                $m['hp'] = min($m['stats']['hp'], $m['hp'] + ($id === 'superpotion' ? 60 : 120));
                $msg = "{$m['species']} recuperó ".($m['hp'] - $before).' PS.';
                $this->emit($isActive ? ['k' => 'heal', 'side' => $side, 'hp' => self::pct($m), 'msg' => $msg] : ['k' => 'text', 'msg' => $msg, 'tone' => 'good']);
                break;
            case 'antidote':
                $m['status'] = '';
                $m['tox'] = 0;
                $msg = "¡{$m['species']} ya no está envenenado!";
                $this->emit($isActive ? ['k' => 'status', 'side' => $side, 'status' => '', 'msg' => $msg] : ['k' => 'text', 'msg' => $msg, 'tone' => 'good']);
                break;
        }
    }

    private function useMove(string $side, int $idx): void
    {
        $foe = $this->foe($side);
        $u = &$this->sides[$side]['team'][$this->sides[$side]['active']];
        if ($u['fainted']) {
            return;
        }
        $name = $u['species'];
        $vol = &$this->sides[$side]['vol'];

        if ($vol['flinch']) {
            $this->text("¡{$name} se amedrentó y no pudo moverse!", 'meh');

            return;
        }
        if ($u['status'] === 'slp') {
            $u['slp']--;
            if ($u['slp'] > 0) {
                $this->text("{$name} está dormido.", 'meh');

                return;
            }
            $u['status'] = '';
            $this->emit(['k' => 'status', 'side' => $side, 'status' => '', 'msg' => "¡{$name} se despertó!"]);
        } elseif ($u['status'] === 'frz') {
            if (mt_rand(1, 5) > 1) {
                $this->text("¡{$name} está congelado!", 'meh');

                return;
            }
            $u['status'] = '';
            $this->emit(['k' => 'status', 'side' => $side, 'status' => '', 'msg' => "¡{$name} se descongeló!"]);
        } elseif ($u['status'] === 'par' && mt_rand(1, 4) === 1) {
            $this->text("¡{$name} está paralizado y no puede moverse!", 'meh');

            return;
        }

        $struggle = ! array_filter($u['moves'], fn ($m) => $m['pp'] > 0);
        if ($struggle) {
            $mv = self::STRUGGLE;
        } else {
            $mv = Dex::move($u['moves'][$idx - 1]['id']);
            $u['moves'][$idx - 1]['pp']--;
        }
        $this->emit(['k' => 'move', 'side' => $side, 'user' => $name, 'move' => $mv['name'], 'type' => $mv['type'], 'cat' => $mv['cat'], 'msg' => "¡{$name} usó {$mv['name']}!"]);

        // Protección
        if (! empty($mv['protect'])) {
            if (mt_rand() / mt_getrandmax() < 1 / (3 ** $u['protectCount'])) {
                $vol['protect'] = true;
                $u['protectCount']++;
                $this->text("¡{$name} se está protegiendo!", 'good');
            } else {
                $u['protectCount'] = 0;
                $this->text('Pero falló...', 'meh');
            }

            return;
        }
        $u['protectCount'] = 0;

        $selfTarget = $mv['cat'] === 'Status' && (isset($mv['heal']) || ! empty($mv['rest']) || (isset($mv['selfBoosts']) && ! isset($mv['boosts'])));
        if ($selfTarget) {
            $this->selfStatusMove($side, $mv);

            return;
        }

        $t = &$this->sides[$foe]['team'][$this->sides[$foe]['active']];
        if ($t['fainted']) {
            $this->text('Pero no había objetivo...', 'meh');

            return;
        }
        if ($this->sides[$foe]['vol']['protect']) {
            $this->text("¡{$t['species']} se ha protegido!", 'meh');

            return;
        }
        if ($mv['acc'] !== true) {
            $stage = max(-6, min(6, $u['boosts']['accuracy'] - $t['boosts']['evasion']));
            $mult = $stage >= 0 ? (3 + $stage) / 3 : 3 / (3 - $stage);
            if (mt_rand(1, 100) > $mv['acc'] * $mult) {
                $this->text("¡El ataque de {$name} falló!", 'meh');

                return;
            }
        }

        if ($mv['cat'] === 'Status') {
            if (isset($mv['status'])) {
                if (Dex::effectiveness($mv['type'], $t['types']) == 0) {
                    $this->text("No afecta a {$t['species']}...", 'meh');
                } elseif (! $this->applyStatus($foe, $mv['status'])) {
                    $this->text('Pero falló...', 'meh');
                }
            }
            if (isset($mv['boosts'])) {
                $this->applyBoosts($foe, $mv['boosts']);
            }

            return;
        }

        // ── movimiento de daño ──
        $eff = $struggle ? 1.0 : Dex::effectiveness($mv['type'], $t['types']);
        if ($eff == 0) {
            $this->text("No afecta a {$t['species']}...", 'meh');

            return;
        }
        $hits = 1;
        if (isset($mv['mh'])) {
            $hits = is_array($mv['mh'])
                ? [2, 2, 2, 2, 2, 2, 2, 3, 3, 3, 3, 3, 3, 3, 4, 4, 4, 5, 5, 5][mt_rand(0, 19)] // 35/35/15/15 %
                : (int) $mv['mh'];
        }
        $total = 0;
        $done = 0;
        for ($h = 0; $h < $hits && ! $t['fainted'] && $t['hp'] > 0; $h++) {
            [$dmg, $crit] = $this->damage($u, $t, $mv, $eff, $struggle);
            $total += $this->hurt($foe, $dmg);
            $done++;
            if ($crit) {
                $this->text('¡Golpe crítico!', 'good');
            }
        }
        if ($eff > 1) {
            $this->text('¡Es muy eficaz!', 'good');
        } elseif ($eff < 1) {
            $this->text('No es muy eficaz...', 'meh');
        }
        if ($done > 1) {
            $this->text("¡Golpeó {$done} veces!");
        }

        if (isset($mv['drain']) && $u['hp'] < $u['stats']['hp'] && $total > 0) {
            $this->heal($side, max(1, (int) round($total * $mv['drain'])), "¡{$t['species']} pierde energía!");
        }
        if ($struggle) {
            $this->text("{$name} sufre daño de retroceso.", 'meh');
            $this->hurt($side, max(1, intdiv($u['stats']['hp'], 4)));
        } elseif (isset($mv['recoil']) && $total > 0) {
            $this->text("{$name} sufre daño de retroceso.", 'meh');
            $this->hurt($side, max(1, (int) round($total * $mv['recoil'])));
        }
        if (! empty($mv['selfdestruct']) && $u['hp'] > 0) {
            $this->hurt($side, $u['hp']);
        }
        if (isset($mv['selfBoosts']) && $u['hp'] > 0) {
            $this->applyBoosts($side, $mv['selfBoosts']);
        }
        foreach ($mv['sec'] ?? [] as $sec) {
            if (mt_rand(1, 100) > $sec['chance']) {
                continue;
            }
            if ($t['hp'] > 0) {
                if (isset($sec['status'])) {
                    $this->applyStatus($foe, $sec['status']);
                }
                if (isset($sec['boosts'])) {
                    $this->applyBoosts($foe, $sec['boosts']);
                }
                if (! empty($sec['flinch']) && empty($this->acted[$foe])) {
                    $this->sides[$foe]['vol']['flinch'] = true;
                }
            }
            if (isset($sec['selfBoosts']) && $u['hp'] > 0) {
                $this->applyBoosts($side, $sec['selfBoosts']);
            }
        }
        $this->checkFaint($foe);
        $this->checkFaint($side);
        $this->checkWin();
    }

    private function selfStatusMove(string $side, array $mv): void
    {
        $u = &$this->sides[$side]['team'][$this->sides[$side]['active']];
        $max = $u['stats']['hp'];
        if (! empty($mv['rest'])) {
            if ($u['hp'] >= $max || $u['status'] === 'slp') {
                $this->text('Pero falló...', 'meh');

                return;
            }
            $this->heal($side, $max - $u['hp'], "¡{$u['species']} se ha dormido y recupera toda su salud!");
            $u['status'] = 'slp';
            $u['slp'] = 3; // duerme 2 turnos y actúa al tercero
            $this->emit(['k' => 'status', 'side' => $side, 'status' => 'slp', 'msg' => "¡{$u['species']} está dormido!"]);

            return;
        }
        if (isset($mv['heal'])) {
            if ($u['hp'] >= $max) {
                $this->text("¡La salud de {$u['species']} ya está al máximo!", 'meh');

                return;
            }
            $this->heal($side, (int) ceil($max * $mv['heal']), "{$u['species']} recupera salud.");

            return;
        }
        if (isset($mv['selfBoosts'])) {
            $this->applyBoosts($side, $mv['selfBoosts']);
        }
    }

    private function residual(): void
    {
        foreach (self::SIDES as $side) {
            $m = &$this->sides[$side]['team'][$this->sides[$side]['active']];
            if ($m['fainted'] || $m['hp'] <= 0) {
                continue;
            }
            $max = $m['stats']['hp'];
            $dmg = match ($m['status']) {
                'brn' => [max(1, intdiv($max, 16)), "{$m['species']} se resiente de la quemadura."],
                'psn' => [max(1, intdiv($max, 8)), "El veneno resta salud a {$m['species']}."],
                'tox' => [max(1, intdiv($max * min(15, ++$m['tox']), 16)), "El veneno resta salud a {$m['species']}."],
                default => null,
            };
            if ($dmg) {
                $this->text($dmg[1], 'meh');
                $this->hurt($side, $dmg[0]);
                $this->checkFaint($side);
            }
            unset($m);
        }
        $this->checkWin();
    }

    // ───────────────────────── cálculo ─────────────────────────

    private function damage(array $u, array $t, array $mv, float $eff, bool $struggle): array
    {
        if (isset($mv['dmg'])) {
            return [$mv['dmg'] === 'level' ? $u['level'] : (int) $mv['dmg'], false];
        }
        $phys = $mv['cat'] === 'Physical';
        [$as, $ds] = $phys ? ['atk', 'def'] : ['spa', 'spd'];
        $critStage = min(3, ($mv['crit'] ?? 1) - 1);
        $crit = mt_rand(1, [24, 8, 2, 1][$critStage]) === 1;
        $ab = $u['boosts'][$as];
        $db = $t['boosts'][$ds];
        if ($crit) {
            $ab = max(0, $ab);
            $db = min(0, $db);
        }
        $a = max(1, (int) floor($u['stats'][$as] * self::stageMult($ab)));
        $d = max(1, (int) floor($t['stats'][$ds] * self::stageMult($db)));

        $base = intdiv(intdiv(intdiv(2 * $u['level'], 5) + 2, 1) * $mv['bp'] * $a, $d);
        $base = intdiv($base, 50) + 2;
        if ($crit) {
            $base = (int) floor($base * 1.5);
        }
        $base = (int) floor($base * mt_rand(85, 100) / 100);
        if (! $struggle && in_array($mv['type'], $u['types'], true)) {
            $base = (int) floor($base * 1.5);
        }
        $base = (int) floor($base * $eff);
        if ($phys && $u['status'] === 'brn') {
            $base = (int) floor($base / 2);
        }

        return [max(1, $base), $crit];
    }

    private static function stageMult(int $s): float
    {
        return $s >= 0 ? (2 + $s) / 2 : 2 / (2 - $s);
    }

    public function speed(string $side): float
    {
        $m = $this->active($side);
        $spe = $m['stats']['spe'] * self::stageMult($m['boosts']['spe']);

        return $m['status'] === 'par' ? $spe / 2 : $spe;
    }

    // ───────────────────────── efectos ─────────────────────────

    /** Resta vida y emite el evento. Devuelve el daño real hecho. */
    private function hurt(string $side, int $amount): int
    {
        $m = &$this->sides[$side]['team'][$this->sides[$side]['active']];
        $prev = self::pct($m);
        $real = min($amount, $m['hp']);
        $m['hp'] -= $real;
        $this->emit(['k' => 'damage', 'side' => $side, 'hp' => self::pct($m), 'prev' => $prev, 'from' => '']);

        return $real;
    }

    private function heal(string $side, int $amount, string $msg): void
    {
        $m = &$this->sides[$side]['team'][$this->sides[$side]['active']];
        $m['hp'] = min($m['stats']['hp'], $m['hp'] + $amount);
        $this->emit(['k' => 'heal', 'side' => $side, 'hp' => self::pct($m), 'msg' => $msg]);
    }

    private function applyStatus(string $side, string $status): bool
    {
        $m = &$this->sides[$side]['team'][$this->sides[$side]['active']];
        if ($m['status'] || $m['hp'] <= 0) {
            return false;
        }
        $immune = match ($status) {
            'brn' => ['Fire'], 'par' => ['Electric'], 'frz' => ['Ice'], 'psn', 'tox' => ['Poison', 'Steel'], default => [],
        };
        if (array_intersect($immune, $m['types'])) {
            return false;
        }
        $m['status'] = $status;
        if ($status === 'slp') {
            $m['slp'] = mt_rand(2, 4); // 1-3 turnos dormido
        }
        $m['tox'] = 0;
        $this->emit(['k' => 'status', 'side' => $side, 'status' => $status, 'msg' => "¡{$m['species']} está ".self::STATUS_ES[$status].'!']);

        return true;
    }

    private function applyBoosts(string $side, array $boosts): void
    {
        $m = &$this->sides[$side]['team'][$this->sides[$side]['active']];
        foreach ($boosts as $stat => $n) {
            $old = $m['boosts'][$stat] ?? 0;
            $new = max(-6, min(6, $old + $n));
            $label = ucfirst(self::STAT_ES[$stat] ?? $stat);
            if ($new === $old) {
                $this->text("¡{$label} de {$m['species']} no puede ".($n > 0 ? 'subir' : 'bajar').' más!', 'meh');

                continue;
            }
            $m['boosts'][$stat] = $new;
            $d = abs($new - $old);
            $how = $n > 0 ? ($d >= 3 ? 'sube muchísimo' : ($d === 2 ? 'sube mucho' : 'sube'))
                : ($d >= 3 ? 'baja muchísimo' : ($d === 2 ? 'baja mucho' : 'baja'));
            $this->text("{$label} de {$m['species']} {$how}.", $n > 0 ? 'good' : 'meh');
        }
    }

    private function checkFaint(string $side): void
    {
        $m = &$this->sides[$side]['team'][$this->sides[$side]['active']];
        if ($m['hp'] <= 0 && ! $m['fainted']) {
            $m['fainted'] = true;
            $m['status'] = '';
            $this->emit(['k' => 'faint', 'side' => $side, 'msg' => "¡{$m['species']} se debilitó!"]);
        }
    }

    private function checkWin(): void
    {
        if ($this->ended) {
            return;
        }
        $alive = [];
        foreach (self::SIDES as $side) {
            $alive[$side] = (bool) array_filter($this->sides[$side]['team'], fn ($m) => $m['hp'] > 0);
        }
        if ($alive['p1'] && $alive['p2']) {
            return;
        }
        $this->ended = true;
        $this->needs = ['p1' => null, 'p2' => null];
        $this->winner = $alive['p1'] ? 'p1' : ($alive['p2'] ? 'p2' : null);
        $this->emit(['k' => 'win', 'winnerName' => $this->winner ? $this->sides[$this->winner]['name'] : null]);
    }

    /** Fin por tiempo: gana quien conserve más vida (en %). */
    public function adjudicate(): string
    {
        $score = fn ($side) => array_sum(array_map(fn ($m) => $m['fainted'] ? 0 : self::pct($m), $this->sides[$side]['team']));
        $a = $score('p1');
        $b = $score('p2');
        $this->ended = true;
        $this->needs = ['p1' => null, 'p2' => null];

        return $this->winner = $a === $b ? (mt_rand(0, 1) ? 'p1' : 'p2') : ($a > $b ? 'p1' : 'p2');
    }

    // ───────────────────────── utilidades ─────────────────────────

    public function active(string $side): array
    {
        return $this->sides[$side]['team'][$this->sides[$side]['active']];
    }

    public function foe(string $side): string
    {
        return $side === 'p1' ? 'p2' : 'p1';
    }

    private function moveData(string $side, int $idx): array
    {
        $m = $this->active($side);
        if (! array_filter($m['moves'], fn ($x) => $x['pp'] > 0)) {
            return self::STRUGGLE;
        }

        return Dex::move($m['moves'][$idx - 1]['id']) ?? self::STRUGGLE;
    }

    public static function pct(array $m): int
    {
        if ($m['hp'] <= 0) {
            return 0;
        }

        return max(1, (int) round($m['hp'] / $m['stats']['hp'] * 100));
    }

    /** Tablero público (sin movimientos ni stats) para la pantalla y los móviles. */
    public function board(): array
    {
        $sides = [];
        foreach (self::SIDES as $side) {
            $s = $this->sides[$side];
            $sides[$side] = [
                'name' => $s['name'], 'active' => $s['active'],
                'team' => array_map(fn ($m) => [
                    'species' => $m['species'], 'level' => $m['level'], 'hp' => self::pct($m),
                    'status' => $m['status'], 'fainted' => $m['fainted'],
                ], $s['team']),
            ];
        }

        return ['turn' => $this->turn, 'sides' => $sides];
    }

    private function text(string $msg, ?string $tone = null): void
    {
        $this->emit(array_filter(['k' => 'text', 'msg' => $msg, 'tone' => $tone]));
    }

    private function emit(array $e): void
    {
        $this->events[] = $e;
    }

    private function flush(): array
    {
        $e = $this->events;
        $this->events = [];

        return $e;
    }
}
