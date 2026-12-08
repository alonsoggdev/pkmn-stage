<?php

namespace App\Console\Commands;

use App\Pkmn\Battle;
use App\Pkmn\Bot;
use App\Pkmn\TeamFactory;
use Illuminate\Console\Command;

/** Bot contra bot sin red, para comprobar el motor:  php artisan pkmn:selftest 50 */
class SelfTest extends Command
{
    protected $signature = 'pkmn:selftest {battles=20} {--size=3}';

    protected $description = 'Simula combates bot contra bot y muestra estadísticas';

    private const DUR = ['switch' => 1500, 'move' => 1300, 'damage' => 900, 'heal' => 800, 'faint' => 1500, 'status' => 900, 'text' => 1000, 'turn' => 200, 'win' => 0];

    public function handle(): int
    {
        $n = (int) $this->argument('battles');
        $turns = [];
        $anim = [];
        $wins = ['p1' => 0, 'p2' => 0, 'tie' => 0];
        $stuck = 0;
        for ($i = 0; $i < $n; $i++) {
            $b = Battle::create(['A', 'B'], TeamFactory::pair((int) $this->option('size')));
            $events = $b->start();
            $guard = 0;
            while (! $b->ended && $guard++ < 500) {
                foreach (Battle::SIDES as $side) {
                    if ($b->request($side)) {
                        [$k, $idx, $tg] = Bot::choose($b, $side) + [2 => null];
                        if (! $b->choose($side, $k, $idx, $tg)) {
                            $this->error("Elección inválida del bot: {$side} {$k} {$idx}");

                            return self::FAILURE;
                        }
                    }
                }
                if (! $b->ready()) {
                    $this->error('El combate se ha quedado bloqueado');

                    return self::FAILURE;
                }
                array_push($events, ...$b->resolve());
            }
            if (! $b->ended) {
                $stuck++;
            }
            $turns[] = $b->turn;
            $anim[] = array_sum(array_map(fn ($e) => self::DUR[$e['k']] ?? 600, $events)) / 1000;
            $wins[$b->winner ?? 'tie']++;
        }
        sort($turns);
        $this->table(['combates', 'turnos (media)', 'turnos (mediana)', 'turnos (máx)', 'animación media', 'p1/p2/empate', 'sin terminar'], [[
            $n, round(array_sum($turns) / $n, 1), $turns[intdiv($n, 2)], max($turns),
            round(array_sum($anim) / $n).' s', "{$wins['p1']}/{$wins['p2']}/{$wins['tie']}", $stuck,
        ]]);

        return self::SUCCESS;
    }
}
