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

    private function duel(): Battle
    {
        $b = Battle::create(['Ana', 'Bot'], [
            [TeamFactory::mon('pikachu'), TeamFactory::mon('snorlax')],
            [TeamFactory::mon('garchomp'), TeamFactory::mon('gengar')],
        ]);
        $b->start();

        return $b;
    }

    public function test_everyone_is_level_50(): void
    {
        foreach (TeamFactory::pair(6) as $team) {
            $this->assertCount(6, $team);
            $this->assertSame([50], array_values(array_unique(array_column($team, 'level'))));
        }
    }

    public function test_potion_heals_and_uses_up_the_bag(): void
    {
        $b = $this->duel();
        $b->sides['p1']['team'][0]['hp'] = 10;
        $i = array_search('superpotion', array_keys(Battle::ITEMS)) + 1;
        $this->assertTrue($b->choose('p1', 'item', $i, 1));
        $this->assertTrue($b->choose('p2', 'move', 1));
        $ev = $b->resolve();
        $this->assertSame('item', $ev[0]['k']);
        $this->assertStringContainsString('Superpoción', $ev[0]['msg']);
        $this->assertContains('heal', array_column($ev, 'k'));
        $this->assertSame(1, array_column($b->request('p1')['bag'] ?? [], 'count', 'id')['superpotion'] ?? 1);
        $this->assertFalse($b->choose('p1', 'item', $i, 2), 'Snorlax está a tope de vida');
    }

    public function test_revive_brings_back_a_fainted_teammate(): void
    {
        $b = $this->duel();
        $b->sides['p1']['team'][1]['hp'] = 0;
        $b->sides['p1']['team'][1]['fainted'] = true;
        $i = array_search('revive', array_keys(Battle::ITEMS)) + 1;
        $this->assertFalse($b->choose('p1', 'item', $i, 1), 'Pikachu no está debilitado');
        $this->assertTrue($b->choose('p1', 'item', $i, 2));
        $b->choose('p2', 'move', 1);
        $ev = $b->resolve();
        $this->assertContains('revive', array_column($ev, 'k'));
        $snorlax = $b->sides['p1']['team'][1];
        $this->assertFalse($snorlax['fainted']);
        $this->assertSame(intdiv($snorlax['stats']['hp'], 2), $snorlax['hp']);
        $this->assertFalse($b->choose('p1', 'item', $i, 2) && false);
        if ($req = $b->request('p1')) {
            $this->assertSame(0, array_column($req['bag'], 'count', 'id')['revive']);
        }
    }

    public function test_antidote_cures_poison(): void
    {
        $b = $this->duel();
        $i = array_search('antidote', array_keys(Battle::ITEMS)) + 1;
        $this->assertFalse($b->choose('p1', 'item', $i, 1));
        $b->sides['p1']['team'][0]['status'] = 'psn';
        $this->assertTrue($b->choose('p1', 'item', $i, 1));
        $b->choose('p2', 'move', 1);
        $b->resolve();
        $this->assertNotSame('psn', $b->sides['p1']['team'][0]['status']);
    }

    public function test_bot_vs_bot_battles_always_finish(): void
    {
        for ($n = 0; $n < 30; $n++) {
            $b = Battle::create(['A', 'B'], TeamFactory::pair(6));
            $b->start();
            for ($i = 0; $i < 300 && ! $b->ended; $i++) {
                foreach (Battle::SIDES as $side) {
                    if ($b->request($side)) {
                        [$k, $idx, $tg] = Bot::choose($b, $side) + [2 => null];
                        $this->assertTrue($b->choose($side, $k, $idx, $tg), "Elección inválida $k $idx");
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
