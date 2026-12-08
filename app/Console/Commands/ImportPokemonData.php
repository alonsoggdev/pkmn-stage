<?php

namespace App\Console\Commands;

use App\Pkmn\Dex;
use Illuminate\Console\Command;

/**
 * Descarga los datos públicos de Pokémon Showdown y guarda una versión
 * reducida en resources/data con SOLO lo que nuestro motor sabe simular.
 *
 *   php artisan pkmn:import-data
 */
class ImportPokemonData extends Command
{
    protected $signature = 'pkmn:import-data';

    protected $description = 'Importa Pokémon, movimientos y sets aleatorios desde Showdown';

    private const SOURCES = [
        'pokedex' => 'https://play.pokemonshowdown.com/data/pokedex.json',
        'moves' => 'https://play.pokemonshowdown.com/data/moves.json',
        'sets' => 'https://pkmn.github.io/randbats/data/gen9randombattle.json',
    ];

    /** Movimientos con mecánicas que no simulamos aunque hagan daño. */
    private const EXCLUDED = [
        'fakeout', 'firstimpression', 'focuspunch', 'lastresort', 'dreameater', 'belch', 'steelroller',
        'synchronoise', 'burnup', 'doubleshock', 'skydrop', 'futuresight', 'doomdesire', 'counter',
        'mirrorcoat', 'metalburst', 'comeuppance', 'bide', 'endeavor', 'finalgambit', 'superfang',
        'ruination', 'naturesmadness', 'psywave', 'sleeptalk', 'snore', 'struggle', 'present',
        'beatup', 'magnitude', 'spitup', 'naturalgift', 'fling', 'shelltrap', 'uproar', 'outrage',
        'thrash', 'petaldance', 'ragingfury', 'rollout', 'iceball', 'trumpcard', 'wringout',
    ];

    private const PROTECT = ['protect', 'detect', 'kingsshield', 'spikyshield', 'banefulbunker', 'silktrap', 'burningbulwark', 'obstruct'];

    public function handle(): int
    {
        $raw = [];
        foreach (self::SOURCES as $key => $url) {
            $this->info("Descargando {$url}");
            $ctx = stream_context_create(['http' => ['header' => "User-Agent: pkmn-stage\r\n", 'timeout' => 30]]);
            $body = @file_get_contents($url, false, $ctx);
            if ($body === false) {
                $this->error("No se pudo descargar {$url}");

                return self::FAILURE;
            }
            $raw[$key] = json_decode($body, true, 512, JSON_THROW_ON_ERROR);
        }

        $moves = [];
        foreach ($raw['moves'] as $id => $m) {
            if ($slim = $this->slimMove($id, $m)) {
                $moves[$id] = $slim;
            }
        }

        $species = [];
        $sets = [];
        $skipped = 0;
        foreach ($raw['sets'] as $name => $set) {
            $sid = Dex::toId($name);
            $dex = $raw['pokedex'][$sid] ?? null;
            if (! $dex) {
                $skipped++;

                continue;
            }
            $roles = [];
            $pool = [];
            foreach ($set['roles'] ?? ['default' => ['moves' => $set['moves'] ?? []]] as $role) {
                $ids = array_values(array_unique(array_filter(
                    array_map(fn ($n) => Dex::toId($n), $role['moves'] ?? []),
                    fn ($id) => isset($moves[$id]),
                )));
                $pool = array_merge($pool, $ids);
                if ($ids) {
                    $roles[] = $ids;
                }
            }
            $pool = array_values(array_unique($pool));
            // necesitamos al menos 2 movimientos simulables y uno que haga daño
            $hasAttack = (bool) array_filter($pool, fn ($id) => $moves[$id]['cat'] !== 'Status');
            if (count($pool) < 2 || ! $hasAttack) {
                $skipped++;

                continue;
            }
            $species[$sid] = [
                'name' => $dex['name'],
                'num' => $dex['num'],
                'types' => $dex['types'],
                'bs' => array_values(array_map(fn ($k) => $dex['baseStats'][$k], ['hp', 'atk', 'def', 'spa', 'spd', 'spe'])),
            ];
            $sets[$sid] = ['level' => $set['level'] ?? 85, 'roles' => $roles, 'pool' => $pool];
        }

        // solo guardamos los movimientos que realmente se usan
        $used = array_flip(array_merge(...array_map(fn ($s) => $s['pool'], array_values($sets))));
        $moves = array_intersect_key($moves, $used);

        $dir = resource_path('data');
        @mkdir($dir, 0775, true);
        foreach (['species' => $species, 'moves' => $moves, 'sets' => $sets] as $file => $data) {
            file_put_contents("{$dir}/{$file}.json", json_encode($data, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES));
        }
        $this->info(sprintf('Listo: %d Pokémon, %d movimientos (%d Pokémon descartados).', count($species), count($moves), $skipped));

        return self::SUCCESS;
    }

    private function slimMove(string $id, array $m): ?array
    {
        if (in_array($id, self::EXCLUDED, true) || ! empty($m['isZ']) || ! empty($m['isMax']) || ! empty($m['ohko'])) {
            return null;
        }
        $flags = $m['flags'] ?? [];
        if (! empty($flags['charge']) || ! empty($flags['recharge']) || ($m['self']['volatileStatus'] ?? null) === 'mustrecharge') {
            return null;
        }
        $out = [
            'name' => $m['name'],
            'type' => $m['type'],
            'cat' => $m['category'],
            'bp' => $m['basePower'] ?? 0,
            'acc' => $m['accuracy'] ?? true,
            'pp' => $m['pp'] ?? 10,
            'pri' => $m['priority'] ?? 0,
        ];
        $selfTarget = in_array($m['target'] ?? 'normal', ['self', 'adjacentAllyOrSelf', 'allySide', 'allies'], true);

        if ($m['category'] === 'Status') {
            if (in_array($id, self::PROTECT, true)) {
                $out['protect'] = true;
            } elseif ($id === 'rest') {
                $out['rest'] = true;
            } elseif (! empty($m['heal'])) {
                $out['heal'] = $m['heal'][0] / $m['heal'][1];
            } elseif (! empty($m['status']) && ! $selfTarget) {
                $out['status'] = $m['status'];
            } elseif (! empty($m['boosts'])) {
                $out[$selfTarget ? 'selfBoosts' : 'boosts'] = $m['boosts'];
            } else {
                return null; // trampas, climas, pantallas, sustituto…
            }
            if (! empty($m['sideCondition']) || ! empty($m['weather']) || ! empty($m['terrain']) || ! empty($m['pseudoWeather'])) {
                return null;
            }

            return $out;
        }

        // movimientos de daño
        if (($m['basePower'] ?? 0) <= 0) {
            if (($m['damage'] ?? null) === 'level') {
                $out['dmg'] = 'level';
            } elseif (is_int($m['damage'] ?? null)) {
                $out['dmg'] = $m['damage'];
            } else {
                return null; // potencia variable (Gyro Ball, Low Kick…)
            }
        }
        if (! empty($m['multihit'])) {
            $out['mh'] = $m['multihit'];
        }
        if (! empty($m['critRatio']) && $m['critRatio'] > 1) {
            $out['crit'] = $m['critRatio'];
        }
        if (! empty($m['drain'])) {
            $out['drain'] = $m['drain'][0] / $m['drain'][1];
        }
        if (! empty($m['recoil'])) {
            $out['recoil'] = $m['recoil'][0] / $m['recoil'][1];
        }
        if (! empty($m['selfdestruct'])) {
            $out['selfdestruct'] = true;
        }
        if (! empty($m['self']['boosts'])) {
            $out['selfBoosts'] = $m['self']['boosts'];
        }
        $secs = $m['secondaries'] ?? (isset($m['secondary']) && $m['secondary'] ? [$m['secondary']] : []);
        $sec = [];
        foreach ($secs as $s) {
            $e = ['chance' => $s['chance'] ?? 100];
            if (! empty($s['status'])) {
                $e['status'] = $s['status'];
            }
            if (! empty($s['boosts'])) {
                $e['boosts'] = $s['boosts'];
            }
            if (! empty($s['self']['boosts'])) {
                $e['selfBoosts'] = $s['self']['boosts'];
            }
            if (($s['volatileStatus'] ?? null) === 'flinch') {
                $e['flinch'] = true;
            }
            if (count($e) > 1) {
                $sec[] = $e;
            }
        }
        if ($sec) {
            $out['sec'] = $sec;
        }

        return $out;
    }
}
