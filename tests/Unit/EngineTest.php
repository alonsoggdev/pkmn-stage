<?php

namespace Tests\Unit;

use App\Pkmn\Battle;
use App\Pkmn\Bot;
use App\Pkmn\Dex;
use App\Pkmn\TeamFactory;
use Tests\TestCase;

class EngineTest extends TestCase
{
    public function test_type_chart(): void
    {
        $this->assertSame(2.0, (float) Dex::effectiveness('Water', ['Fire']));
        $this->assertSame(4.0, (float) Dex::effectiveness('Ice', ['Dragon', 'Ground']));
        $this->assertSame(0.0, (float) Dex::effectiveness('Electric', ['Ground']));
        $this->assertSame(0.25, (float) Dex::effectiveness('Grass', ['Fire', 'Flying']));
    }

    public function test_stats_match_formula(): void
    {
        $m = Battle::makeMon('pikachu', 50, ['thunderbolt']);
        $this->assertSame(121, $m['stats']['hp']);
        $g = Battle::makeMon('garchomp', 100, ['earthquake']);
        $this->assertSame(261, $g['stats']['spe']);
    }

    public function test_bot_vs_bot_battles_always_finish(): void
    {
        for ($n = 0; $n < 30; $n++) {
            $b = Battle::create(['A', 'B'], TeamFactory::pair(3));
            $b->start();
            for ($i = 0; $i < 300 && ! $b->ended; $i++) {
                foreach (Battle::SIDES as $side) {
                    if ($b->request($side)) {
                        [$k, $idx] = Bot::choose($b, $side);
                        $this->assertTrue($b->choose($side, $k, $idx), "Elección inválida $k $idx");
                    }
                }
                if ($b->ready()) {
                    $b->resolve();
                }
                $b = Battle::fromArray($b->toArray()); // como entre peticiones
            }
            $this->assertTrue($b->ended);
        }
    }
}
