<?php

namespace Tests\Feature;

use App\Pkmn\Access;
use App\Pkmn\Settings;
use App\Pkmn\TableStore;
use Illuminate\Support\Facades\File;
use Tests\TestCase;

class GameFlowTest extends TestCase
{
    private string $dir;

    protected function setUp(): void
    {
        parent::setUp();
        $this->dir = sys_get_temp_dir().'/pkmn-test-'.bin2hex(random_bytes(4));
        config(['pkmn.data_dir' => $this->dir, 'pkmn.admin_password' => 'secreto', 'pkmn.screen_key' => null, 'pkmn.public_url' => 'https://pkmn.test']);
        Settings::forget();
        TableStore::forget();
    }

    protected function tearDown(): void
    {
        File::deleteDirectory($this->dir);
        parent::tearDown();
    }

    private function asAdmin(): static
    {
        $this->flushSession();

        return $this->withSession(['pkmn_admin' => true]);
    }

    private function asPhone(string $pid): static
    {
        $this->flushSession();

        return $this->withSession(['pkmn_pid' => $pid]);
    }

    private function newGame(string $mode): string
    {
        $r = $this->asAdmin()->postJson('/api/admin/cmd', ['cmd' => 'new', 'mode' => $mode])->assertOk();
        $this->assertSame('lobby', $r->json('phase'));
        $this->assertStringStartsWith('https://pkmn.test/j/', $r->json('joinUrl'));

        return basename($r->json('joinUrl'));
    }

    private function screen(int $after = 0): array
    {
        $this->flushSession();

        return $this->getJson('/api/screen?key='.Access::screenKey().'&after='.$after)->assertOk()->json();
    }

    /** Juega por el móvil eligiendo siempre su movimiento más potente, hasta que acabe o se pase el tiempo. */
    private function playOut(array $pids, int $maxSeconds = 600): array
    {
        for ($t = 0; $t < $maxSeconds; $t++) {
            foreach ($pids as $pid) {
                $s = $this->asPhone($pid)->getJson('/api/play?after=0')->json();
                if ($req = $s['request']) {
                    [$kind, $index] = $this->pick($req);
                    $this->postJson('/api/play/choose', ['kind' => $kind, 'index' => $index])->assertOk();
                }
            }
            $snap = $this->screen();
            if (in_array($snap['phase'], ['ended', 'idle'], true)) {
                return $snap;
            }
            $this->travel(1)->seconds();
        }
        $this->fail('El combate no terminó');
    }

    private function pick(array $req): array
    {
        if ($req['kind'] === 'switch') {
            foreach ($req['team'] as $i => $m) {
                if (! $m['active'] && $m['hp'] > 0) {
                    return ['switch', $i + 1];
                }
            }
        }
        $best = null;
        foreach ($req['moves'] as $m) {
            if (! $m['disabled'] && ($best === null || ($m['bp'] ?? 0) > ($best['bp'] ?? 0))) {
                $best = $m;
            }
        }

        return ['move', $best['i'] ?? 1];
    }

    public function test_screen_needs_key(): void
    {
        $this->getJson('/api/screen')->assertStatus(401);
        $this->getJson('/api/screen?key=mala')->assertStatus(401);
        $this->screen();
    }

    public function test_admin_endpoints_need_login_and_rate_limit(): void
    {
        $this->getJson('/api/admin/state')->assertStatus(401);
        $this->postJson('/api/admin/cmd', ['cmd' => 'new'])->assertStatus(401);
        for ($i = 0; $i < 5; $i++) {
            $this->postJson('/api/admin/login', ['password' => 'nop'])->assertStatus(401);
        }
        $this->postJson('/api/admin/login', ['password' => 'secreto'])->assertStatus(429);
    }

    public function test_admin_login_works(): void
    {
        $this->postJson('/api/admin/login', ['password' => 'secreto'])->assertOk();
        $this->getJson('/api/admin/state')->assertOk()->assertJsonPath('phase', 'idle');
    }

    public function test_first_scanner_gets_the_seat_and_the_rest_are_rejected(): void
    {
        $token = $this->newGame('bot');

        $this->asPhone('aaa')->get('/j/'.$token)->assertRedirect('/play');
        $this->asPhone('aaa')->getJson('/api/play')->assertJsonPath('you.seat', 0)->assertJsonPath('you.phase', 'countdown');

        $this->asPhone('bbb')->get('/j/'.$token)->assertRedirect('/play');
        $this->asPhone('bbb')->getJson('/api/play')->assertJsonPath('you.seat', null)->assertJsonPath('you.reason', 'full');

        $this->asPhone('ccc')->get('/j/ffffffffff')->assertRedirect('/play');
        $this->asPhone('ccc')->getJson('/api/play')->assertJsonPath('you.seat', null);
    }

    public function test_pvp_takes_two_and_bans_kicked_phone(): void
    {
        $token = $this->newGame('pvp');
        $this->asPhone('aaa')->get('/j/'.$token);
        $this->asAdmin()->postJson('/api/admin/cmd', ['cmd' => 'kick', 'seat' => 0])->assertOk();
        $this->asPhone('aaa')->get('/j/'.$token);
        $this->asPhone('aaa')->getJson('/api/play')->assertJsonPath('you.reason', 'kicked');

        $this->asPhone('bbb')->get('/j/'.$token);
        $this->asPhone('ccc')->get('/j/'.$token);
        $this->asPhone('ddd')->get('/j/'.$token);
        $snap = $this->screen();
        $this->assertSame('countdown', $snap['phase']);
        $this->assertFalse($snap['seats'][0]['bot']);
        $this->assertFalse($snap['seats'][1]['bot']);
        $this->asPhone('ddd')->getJson('/api/play')->assertJsonPath('you.seat', null);
    }

    public function test_full_bot_battle_ends_and_resets(): void
    {
        $token = $this->newGame('bot');
        $this->asPhone('aaa')->get('/j/'.$token);
        $this->asPhone('aaa')->postJson('/api/play/name', ['name' => 'Lucía <script>'])->assertOk();
        $this->travel(61)->seconds();

        $snap = $this->screen();
        $this->assertSame('battle', $snap['phase']);
        $this->assertSame('Lucía script', $snap['battle']['names'][0]);
        $this->assertNotEmpty($snap['events']);

        $end = $this->playOut(['aaa']);
        $this->assertSame('ended', $end['phase']);
        $this->assertContains($end['result']['reason'], ['ko', 'time', 'tie']);
        $this->asPhone('aaa')->getJson('/api/play')->assertJsonPath('you.result.mode', 'bot');
        $this->assertFileExists($this->dir.'/history.jsonl');

        $this->travel(25)->seconds();
        $this->assertSame('idle', $this->screen()['phase']);
    }

    public function test_pvp_battle_between_two_phones(): void
    {
        $token = $this->newGame('pvp');
        $this->asPhone('aaa')->get('/j/'.$token);
        $this->asPhone('bbb')->get('/j/'.$token);
        $this->travel(61)->seconds();
        $end = $this->playOut(['aaa', 'bbb']);
        $this->assertSame('ended', $end['phase']);
        $this->assertTrue($end['result']['winnerSeat'] === null || $end['result']['humanWon']);
    }

    public function test_choice_out_of_turn_is_rejected(): void
    {
        $token = $this->newGame('bot');
        $this->asPhone('aaa')->get('/j/'.$token);
        $this->asPhone('zzz')->postJson('/api/play/choose', ['kind' => 'move', 'index' => 1])->assertStatus(422);
        $this->asPhone('aaa')->postJson('/api/play/choose', ['kind' => 'dance', 'index' => 1])->assertStatus(422);
    }

    public function test_silent_player_goes_to_autopilot_and_game_still_ends(): void
    {
        $token = $this->newGame('bot');
        $this->asPhone('aaa')->get('/j/'.$token);
        $this->travel(61)->seconds();
        $this->screen();

        // Nadie toca el móvil: dos turnos sin responder y entra el piloto automático
        for ($i = 0; $i < 600; $i++) {
            $this->travel(1)->seconds();
            $snap = $this->screen();
            if ($snap['phase'] !== 'battle') {
                break;
            }
        }
        $this->assertSame('ended', $snap['phase']);
        $this->assertFalse($snap['result']['humanWon']);
        $this->asAdmin()->getJson('/api/admin/state')->assertOk();
        $this->assertLessThanOrEqual(8.5 * 60 + 30, $snap['result']['durationMs'] / 1000);
    }

    public function test_time_cap_adjudicates_by_hp(): void
    {
        Settings::update(['maxMinutes' => 2]);
        $token = $this->newGame('pvp');
        $this->asPhone('aaa')->get('/j/'.$token);
        $this->asPhone('bbb')->get('/j/'.$token);
        $this->travel(61)->seconds();
        $this->screen();
        $this->travel(130)->seconds();
        $snap = $this->screen();
        $this->travel(10)->seconds();
        $snap = $this->screen();
        $this->assertSame('ended', $snap['phase']);
        $this->assertContains($snap['result']['reason'], ['time', 'tie']);
    }

    public function test_player_picks_team_and_gaps_are_filled_randomly(): void
    {
        $token = $this->newGame('bot');
        $this->asPhone('aaa')->get('/j/'.$token);
        $this->asPhone('aaa')->getJson('/api/play')->assertJsonPath('you.phase', 'countdown')->assertJsonPath('you.teamSize', 6);

        // especie inexistente y repetida: se ignoran
        $this->asPhone('aaa')->postJson('/api/play/team', ['team' => ['pikachu', 'fakemon', 'pikachu', 'garchomp'], 'ready' => false])->assertOk();
        $this->asPhone('aaa')->getJson('/api/play')->assertJsonPath('you.pick', ['pikachu', 'garchomp']);
        $this->assertSame(2, $this->screen()['seats'][0]['picked']);

        $this->travel(61)->seconds();
        $snap = $this->screen();
        $this->assertSame('battle', $snap['phase']);
        $mine = array_column($snap['battle']['board']['sides']['p1']['team'], 'species');
        $this->assertCount(6, $mine);
        $this->assertSame(['Pikachu', 'Garchomp'], array_slice($mine, 0, 2));
        $this->assertCount(6, array_unique($mine));
        // todos a nivel 50, también el bot
        foreach (['p1', 'p2'] as $side) {
            $this->assertSame([50], array_values(array_unique(array_column($snap['battle']['board']['sides'][$side]['team'], 'level'))));
        }
    }

    public function test_everyone_ready_starts_early(): void
    {
        $token = $this->newGame('pvp');
        $this->asPhone('aaa')->get('/j/'.$token);
        $this->asPhone('bbb')->get('/j/'.$token);
        // «Listo» con el equipo a medias no cuenta
        $this->asPhone('aaa')->postJson('/api/play/team', ['team' => ['pikachu'], 'ready' => true])->assertOk();
        $this->asPhone('aaa')->getJson('/api/play')->assertJsonPath('you.ready', false);

        $this->asPhone('aaa')->postJson('/api/play/team', ['team' => ['pikachu', 'garchomp', 'gengar', 'snorlax', 'lucario', 'gyarados'], 'ready' => true])->assertOk();
        $this->asPhone('bbb')->postJson('/api/play/team', ['team' => ['charizard'], 'ready' => false])->assertOk();
        $this->assertFalse($this->screen()['allReady']);
        $this->asPhone('bbb')->postJson('/api/play/team', ['team' => ['charizard', 'garchomp', 'pikachu', 'blastoise', 'venusaur', 'dragonite'], 'ready' => true])->assertOk();
        $this->assertTrue($this->screen()['allReady']);

        // ya no se puede cambiar
        $this->asPhone('bbb')->postJson('/api/play/team', ['team' => [], 'ready' => false])->assertStatus(422);

        $this->travel(4)->seconds();
        $snap = $this->screen();
        $this->assertSame('battle', $snap['phase']);
        $this->assertSame(['Charizard', 'Garchomp', 'Pikachu', 'Blastoise', 'Venusaur', 'Dragonite'], array_column($snap['battle']['board']['sides']['p2']['team'], 'species'));
    }

    public function test_items_from_the_phone(): void
    {
        $token = $this->newGame('bot');
        $this->asPhone('aaa')->get('/j/'.$token);
        $this->travel(61)->seconds();
        $this->assertSame('battle', $this->screen()['phase']);
        $req = null;
        for ($i = 0; $i < 10 && ! $req; $i++) {
            $req = $this->asPhone('aaa')->getJson('/api/play?after=0')->json('request');
            $req || $this->travel(1)->seconds();
        }
        $this->assertSame('move', $req['kind']);
        $bag = array_column($req['bag'], null, 'id');
        $this->assertSame(['revive' => 1, 'superpotion' => 2, 'hyperpotion' => 1, 'antidote' => 1], array_column($req['bag'], 'count', 'id'));
        // a plena vida no hay a quién dar una poción ni a quién revivir
        $this->assertSame([], $bag['superpotion']['targets']);
        $this->assertSame([], $bag['revive']['targets']);
        $this->asPhone('aaa')->postJson('/api/play/choose', ['kind' => 'item', 'index' => $bag['superpotion']['i'], 'target' => 1])->assertStatus(422);
        $this->asPhone('aaa')->postJson('/api/play/choose', ['kind' => 'item', 'index' => $bag['superpotion']['i']])->assertStatus(422);
    }

    public function test_team_outside_pick_phase_is_rejected(): void
    {
        $this->newGame('bot');
        $this->asPhone('zzz')->postJson('/api/play/team', ['team' => ['pikachu'], 'ready' => false])->assertStatus(422);
    }

    public function test_dex_catalog_has_generations(): void
    {
        $dex = $this->getJson('/api/play/dex')->assertOk()->json();
        $this->assertGreaterThan(400, count($dex));
        $pika = collect($dex)->firstWhere('id', 'pikachu');
        $this->assertSame(1, $pika['gen']);
        $this->assertSame(['Electric'], $pika['types']);
        $this->assertEqualsCanonicalizing(range(1, 9), collect($dex)->pluck('gen')->unique()->values()->all());
    }

    public function test_qr_svg_only_in_lobby(): void
    {
        $key = Access::screenKey();
        $this->get('/screen/qr.svg?key='.$key)->assertNotFound();
        $this->newGame('bot');
        $this->flushSession();
        $this->get('/screen/qr.svg?key='.$key)->assertOk()->assertHeader('Content-Type', 'image/svg+xml');
    }

    public function test_demo_starts_straight_away(): void
    {
        $this->asAdmin()->postJson('/api/admin/cmd', ['cmd' => 'new', 'mode' => 'demo'])->assertOk()->assertJsonPath('phase', 'battle');
    }

    public function test_pages_render(): void
    {
        $this->get('/')->assertOk();
        $this->get('/screen')->assertOk();
        $this->get('/play')->assertOk();
        $this->get('/admin')->assertOk();
    }
}
