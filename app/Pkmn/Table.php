<?php

namespace App\Pkmn;

/**
 * La "mesa" del directo. Pasa por
 *   idle → lobby (QR) → countdown (cada jugador elige equipo) → battle → ended → idle
 * y gestiona asientos (los primeros en escanear), temporizadores, bot,
 * piloto automático y el tope de tiempo.
 *
 * No hay procesos en segundo plano: el estado avanza en tick(), que se llama
 * en cada petición (la pantalla del proyector consulta cada ~0,5 s).
 * Se guarda como array en la caché (ver TableStore).
 */
class Table
{
    public const BOT_NAMES = ['Rival Bot', 'Bot Rojo', 'Bot Azul', 'Dr. Bot', 'Capitán Bot'];

    // Duración (ms) que la pantalla tarda en animar cada evento: igual que en screen.js
    public const DUR = ['switch' => 1500, 'move' => 1300, 'damage' => 900, 'heal' => 800, 'item' => 1100, 'revive' => 1300, 'faint' => 1500, 'status' => 900, 'text' => 1000, 'turn' => 200, 'win' => 0];

    private const MAX_EVENTS = 500;

    public string $phase = 'idle';

    public string $mode = 'bot';

    public ?string $token = null;

    public ?string $joinUrl = null;

    /** @var array<int, array{pid:?string,name:string,bot:bool,autopilot:bool,timeouts:int}> */
    public array $seats = [];

    public array $banned = [];

    public int $countdownEnd = 0;

    /** Equipo elegido por cada asiento durante la cuenta atrás: [asiento => [especies]] */
    public array $picks = [];

    /** [asiento => true] cuando el jugador ha pulsado «¡Listo!» */
    public array $ready = [];

    public bool $allReady = false;

    public ?Battle $battle = null;

    /** Datos del combate en curso: tiempos, peticiones pendientes, final */
    public array $b = [];

    public ?array $result = null;

    public int $resultUntil = 0;

    public array $history = [];

    public array $log = [];

    /** [[id, evento], …] */
    public array $events = [];

    public int $nextId = 1;

    /** pid → último momento en que consultó (para saber si está conectado) */
    public array $seen = [];

    // ───────────────────────── persistencia ─────────────────────────

    public function toArray(): array
    {
        $a = get_object_vars($this);
        $a['battle'] = $this->battle?->toArray();

        return $a;
    }

    public static function fromArray(?array $a): self
    {
        $t = new self;
        foreach ($a ?? [] as $k => $v) {
            if (property_exists($t, $k)) {
                $t->{$k} = $k === 'battle' ? ($v ? Battle::fromArray($v) : null) : $v;
            }
        }

        return $t;
    }

    public static function now(): int
    {
        return (int) now()->getPreciseTimestamp(3);
    }

    // ───────────────────────── utilidades ─────────────────────────

    public function log(string $msg): void
    {
        $this->log[] = now()->format('H:i:s').'  '.$msg;
        $this->log = array_slice($this->log, -40);
    }

    public function need(): int
    {
        return match ($this->mode) { 'pvp' => 2, 'demo' => 0, default => 1 };
    }

    public function seatOf(?string $pid): int
    {
        if (! $pid) {
            return -1;
        }
        foreach ($this->seats as $i => $s) {
            if ($s['pid'] === $pid) {
                return $i;
            }
        }

        return -1;
    }

    private function sideOfSeat(int $i): string
    {
        return $i === 0 ? 'p1' : 'p2';
    }

    private function seatOfSide(string $side): array
    {
        return $this->seats[$side === 'p1' ? 0 : 1];
    }

    public function connected(?string $pid): bool
    {
        return $pid && isset($this->seen[$pid]) && self::now() - $this->seen[$pid] < 6000;
    }

    private function botSeat(): array
    {
        return ['pid' => null, 'name' => self::BOT_NAMES[array_rand(self::BOT_NAMES)], 'bot' => true, 'autopilot' => false, 'timeouts' => 0];
    }

    // ───────────────────────── lobby ─────────────────────────

    public function reset(): void
    {
        $this->phase = 'idle';
        $this->token = $this->joinUrl = null;
        $this->seats = [];
        $this->banned = [];
        $this->battle = null;
        $this->b = [];
        $this->result = null;
        $this->countdownEnd = 0;
        $this->picks = $this->ready = [];
        $this->allReady = false;
    }

    public function create(string $mode, string $baseUrl): void
    {
        $this->reset();
        $this->mode = in_array($mode, ['pvp', 'demo'], true) ? $mode : 'bot';
        $this->token = bin2hex(random_bytes(5));
        $this->joinUrl = rtrim($baseUrl, '/').'/j/'.$this->token;
        $this->log("Nueva partida ({$this->mode}). Token {$this->token}");
        $this->phase = 'lobby';
        if ($this->mode === 'demo') {
            $this->seats = [$this->botSeat(), $this->botSeat()];
            $this->startBattle();
        }
    }

    /** El primero (o los dos primeros) que escanea se queda el asiento. */
    public function claim(string $token, string $pid): array
    {
        $i = $this->seatOf($pid);
        if ($i >= 0) {
            return ['ok' => true, 'seat' => $i];
        }
        if (in_array($pid, $this->banned, true)) {
            return ['ok' => false, 'reason' => 'kicked'];
        }
        if (! $this->token || ! hash_equals($this->token, $token)) {
            return ['ok' => false, 'reason' => 'expired'];
        }
        if ($this->phase !== 'lobby' || count($this->seats) >= $this->need()) {
            return ['ok' => false, 'reason' => 'full'];
        }
        $n = count($this->seats) + 1;
        $this->seats[] = ['pid' => $pid, 'name' => "Entrenador {$n}", 'bot' => false, 'autopilot' => false, 'timeouts' => 0];
        $this->seen[$pid] = self::now();
        $this->log("Asiento {$n} reclamado (".substr($pid, 0, 6).')');
        if (count($this->seats) >= $this->need() && Settings::get('autoStart')) {
            $this->beginCountdown();
        }

        return ['ok' => true, 'seat' => $n - 1];
    }

    public function setName(string $pid, string $raw): void
    {
        $i = $this->seatOf($pid);
        if ($i < 0 || ! Settings::get('allowNames') || ! in_array($this->phase, ['lobby', 'countdown'], true) || ! empty($this->ready[$i])) {
            return;
        }
        $name = mb_substr(trim(preg_replace('/[^\p{L}\p{N} _.\-!]/u', '', $raw)), 0, 14);
        if ($name !== '') {
            $this->seats[$i]['name'] = $name;
        }
    }

    /** Empieza el tiempo para elegir equipo. */
    public function beginCountdown(): void
    {
        $this->phase = 'countdown';
        $this->countdownEnd = self::now() + Settings::get('pickSeconds') * 1000;
        $this->picks = $this->ready = [];
        $this->allReady = false;
    }

    /** El móvil manda su equipo (completo o a medias) y si ya está listo. */
    public function setTeam(string $pid, array $ids, bool $ready): bool
    {
        $i = $this->seatOf($pid);
        if ($i < 0 || $this->phase !== 'countdown' || $this->allReady) {
            return false;
        }
        $size = (int) Settings::get('teamSize');
        $ids = array_slice(array_values(array_unique(array_filter($ids, fn ($id) => is_string($id) && isset(Dex::sets()[$id])))), 0, $size);
        $this->picks[$i] = $ids;
        $this->ready[$i] = $ready && count($ids) === $size;
        $humans = array_keys(array_filter($this->seats, fn ($s) => ! $s['bot']));
        if ($humans && ! array_filter($humans, fn ($h) => empty($this->ready[$h]))) {
            // todos listos: arrancamos en 3 s
            $this->allReady = true;
            $this->countdownEnd = min($this->countdownEnd, self::now() + 3000);
        }

        return true;
    }

    public function kick(int $i): void
    {
        if (! in_array($this->phase, ['lobby', 'countdown'], true) || ! isset($this->seats[$i])) {
            return;
        }
        $s = $this->seats[$i];
        array_splice($this->seats, $i, 1);
        if ($s['pid']) {
            $this->banned[] = $s['pid'];
        }
        foreach ($this->seats as $n => &$x) {
            if (preg_match('/^Entrenador \d$/', $x['name'])) {
                $x['name'] = 'Entrenador '.($n + 1);
            }
        }
        unset($x);
        $this->phase = 'lobby';
        $this->countdownEnd = 0;
        $this->picks = $this->ready = [];
        $this->allReady = false;
        $this->log("Asiento expulsado: {$s['name']}");
    }

    public function startNow(): void
    {
        if (! in_array($this->phase, ['lobby', 'countdown'], true)) {
            return;
        }
        if (! $this->seats) {
            $this->log('No hay nadie sentado todavía.');

            return;
        }
        $this->startBattle();
    }

    public function cancel(): void
    {
        $this->log('Partida cancelada por el admin');
        $this->reset();
    }

    // ───────────────────────── combate ─────────────────────────

    public function startBattle(): void
    {
        while (count($this->seats) < 2) {
            $this->seats[] = $this->botSeat();
        }
        $names = array_map(fn ($s) => $s['name'], $this->seats);
        if ($names[0] === $names[1]) {
            $names[1] .= ' II';
            $this->seats[1]['name'] = $names[1];
        }
        $size = (int) Settings::get('teamSize');
        $now = self::now();
        $this->phase = 'battle';
        $this->result = null;
        // Equipos: lo que haya elegido cada jugador, y el resto al azar
        $taken = array_merge(...array_values($this->picks ?: [[]]));
        $teams = [];
        foreach ([0, 1] as $i) {
            $ids = TeamFactory::fill($this->seats[$i]['bot'] ? [] : ($this->picks[$i] ?? []), $size, $taken);
            $taken = array_merge($taken, $ids);
            $teams[] = TeamFactory::build($ids);
        }
        $this->battle = Battle::create($names, $teams);
        $this->b = [
            'startedAt' => $now, 'endAt' => $now + (int) (Settings::get('maxMinutes') * 60000),
            'animUntil' => $now, 'overtime' => false, 'pending' => ['p1' => null, 'p2' => null],
            'finishAt' => 0, 'finishSeat' => null, 'finishReason' => null, 'names' => $names,
        ];
        $this->log("¡Combate! {$names[0]} vs {$names[1]} ({$size}v{$size})");
        $this->emit($this->battle->start());
        $this->openRequests();
    }

    /** Añade eventos al registro y reserva el tiempo que tardarán en animarse. */
    public function emit(array $events): void
    {
        if (! $events) {
            return;
        }
        $dur = array_sum(array_map(fn ($e) => self::DUR[$e['k']] ?? 600, $events));
        $this->b['animUntil'] = max(self::now(), $this->b['animUntil'] ?? 0) + $dur;
        foreach ($events as $e) {
            $this->events[] = [$this->nextId++, $e];
        }
        $this->events = array_slice($this->events, -self::MAX_EVENTS);
    }

    public function turnSeconds(string $kind): int
    {
        $left = $this->b['endAt'] - self::now();
        $s = (int) Settings::get('turnSeconds');
        if ($kind === 'switch') {
            $s = min($s, 15);
        }
        if ($left < 120000) {
            $s = min($s, 10);
        }
        if ($left < 45000) {
            $s = min($s, 6);
        }

        return $s;
    }

    private function openRequests(): void
    {
        foreach (Battle::SIDES as $side) {
            $req = $this->battle->request($side);
            if (! $req) {
                $this->b['pending'][$side] = null;

                continue;
            }
            $seat = $this->seatOfSide($side);
            $base = max(self::now(), $this->b['animUntil']);
            $this->b['pending'][$side] = [
                'kind' => $req['kind'],
                'human' => ! $seat['bot'] && ! $seat['autopilot'],
                'deadline' => $base + $this->turnSeconds($req['kind']) * 1000,
                'botAt' => $base + mt_rand(1800, 4200),
                'chosen' => false,
            ];
        }
    }

    /** Elección desde el móvil. */
    public function choose(string $pid, string $kind, int $index, ?int $target = null): bool
    {
        $i = $this->seatOf($pid);
        if ($this->phase !== 'battle' || ! $this->battle || $this->battle->ended || $i < 0) {
            return false;
        }
        $side = $this->sideOfSeat($i);
        $p = $this->b['pending'][$side] ?? null;
        if (! $p || $p['chosen'] || ! $p['human']) {
            return false;
        }

        return $this->submit($side, [$kind, $index, $target], false);
    }

    /** @param  array{0:string,1:int,2?:?int}  $c  [tipo, índice, objetivo] */
    private function submit(string $side, array $c, bool $timedOut): bool
    {
        if (! $this->battle->choose($side, $c[0], $c[1], $c[2] ?? null)) {
            return false;
        }
        $this->b['pending'][$side]['chosen'] = true;
        $seatIdx = $side === 'p1' ? 0 : 1;
        if (! $timedOut && ! $this->seats[$seatIdx]['bot']) {
            $this->seats[$seatIdx]['timeouts'] = 0;
        }
        if ($this->battle->ready()) {
            $this->emit($this->battle->resolve());
            if ($this->battle->ended) {
                $this->finish($this->battle->winner, 'ko');
            } else {
                $this->openRequests();
            }
        }

        return true;
    }

    private function timeout(string $side): void
    {
        $i = $side === 'p1' ? 0 : 1;
        $seat = &$this->seats[$i];
        $seat['timeouts']++;
        $this->log("{$seat['name']} no eligió a tiempo ({$seat['timeouts']})");
        if ($seat['timeouts'] >= 2 && ! $seat['autopilot']) {
            $seat['autopilot'] = true; // el bot toma el mando si el jugador se ha dormido
            $this->emit([['k' => 'text', 'tone' => 'warn', 'msg' => "{$seat['name']} no responde: ¡el piloto automático toma el mando!"]]);
        }
        $auto = $seat['autopilot'];
        unset($seat);
        $this->submit($side, $auto ? Bot::choose($this->battle, $side) : $this->defaultChoice($side), true);
    }

    /** Lo que se elige si el jugador no responde: primer movimiento usable o primer cambio posible. */
    private function defaultChoice(string $side): array
    {
        $req = $this->battle->request($side);
        if ($req['kind'] === 'switch') {
            return ['switch', $this->battle->bench($side)[0] + 1];
        }
        foreach ($req['moves'] as $m) {
            if (! $m['disabled']) {
                return ['move', $m['i']];
            }
        }

        return ['move', 1];
    }

    private function adjudicate(): void
    {
        $winner = $this->battle->adjudicate();
        $this->log('Tiempo agotado. Gana '.$this->b['names'][$winner === 'p1' ? 0 : 1].' por vida restante');
        $this->emit([
            ['k' => 'text', 'tone' => 'warn', 'msg' => '¡Se acabó el tiempo! Gana quien conserva más vida.'],
            ['k' => 'win', 'winnerName' => $this->b['names'][$winner === 'p1' ? 0 : 1]],
        ]);
        $this->finish($winner, 'time');
    }

    private function finish(?string $winnerSide, string $reason): void
    {
        $this->b['pending'] = ['p1' => null, 'p2' => null];
        $this->b['finishSeat'] = $winnerSide === null ? null : ($winnerSide === 'p1' ? 0 : 1);
        $this->b['finishReason'] = $winnerSide === null ? 'tie' : $reason;
        $this->b['finishAt'] = max(self::now(), $this->b['animUntil']) + 1200;
    }

    private function endGame(): void
    {
        $seat = $this->b['finishSeat'];
        $board = $this->battle->board();
        $winnerName = $seat === null ? null : $this->b['names'][$seat];
        $duration = self::now() - $this->b['startedAt'];
        $this->phase = 'ended';
        $this->result = [
            'winnerSeat' => $seat, 'winnerName' => $winnerName, 'reason' => $this->b['finishReason'],
            'mode' => $this->mode, 'names' => $this->b['names'], 'turns' => $board['turn'], 'durationMs' => $duration,
            'humanWon' => $seat !== null && ! $this->seats[$seat]['bot'] && ! $this->seats[$seat]['autopilot'],
            'teams' => [$board['sides']['p1']['team'], $board['sides']['p2']['team']],
        ];
        $this->log(sprintf('Fin: %s (%s) en %d turnos, %ds', $winnerName ?? 'empate', $this->result['reason'], $board['turn'], round($duration / 1000)));
        $rec = [
            'at' => now()->toIso8601String(), 'mode' => $this->mode, 'players' => $this->b['names'],
            'winner' => $winnerName, 'reason' => $this->result['reason'], 'turns' => $board['turn'], 'seconds' => (int) round($duration / 1000),
        ];
        $this->history = array_slice([...$this->history, $rec], -8);
        $dir = config('pkmn.data_dir');
        @mkdir($dir, 0775, true);
        @file_put_contents($dir.'/history.jsonl', json_encode($rec, JSON_UNESCAPED_UNICODE)."\n", FILE_APPEND);
        $this->battle = null;
        $this->resultUntil = self::now() + Settings::get('resultSeconds') * 1000;
    }

    // ───────────────────────── el reloj ─────────────────────────

    /** Hace avanzar todo lo que dependa del tiempo. Se llama en cada petición. */
    public function tick(): void
    {
        for ($guard = 0; $guard < 100; $guard++) {
            if (! $this->step()) {
                return;
            }
        }
    }

    /** Un paso del reloj. Devuelve true si ha cambiado algo (y hay que volver a mirar). */
    private function step(): bool
    {
        $now = self::now();
        if ($this->phase === 'countdown' && $now >= $this->countdownEnd) {
            $this->startBattle();

            return true;
        }
        if ($this->phase === 'ended' && $now >= $this->resultUntil) {
            $this->reset();

            return true;
        }
        if ($this->phase !== 'battle' || ! $this->battle) {
            return false;
        }
        if ($this->b['finishAt']) {
            if ($now >= $this->b['finishAt']) {
                $this->endGame();

                return true;
            }

            return false;
        }
        if ($now >= $this->b['endAt']) {
            $this->adjudicate();

            return true;
        }
        if (! $this->b['overtime'] && $now >= $this->b['endAt'] - 90000) {
            $this->b['overtime'] = true;
            $this->emit([['k' => 'text', 'tone' => 'warn', 'msg' => '¡Últimos 90 segundos! Los turnos se acortan.']]);

            return true;
        }
        foreach (Battle::SIDES as $side) {
            $p = $this->b['pending'][$side];
            if (! $p || $p['chosen']) {
                continue;
            }
            if (! $p['human'] && $now >= $p['botAt']) {
                $this->submit($side, Bot::choose($this->battle, $side), true);

                return true;
            }
            if ($p['human'] && $now >= $p['deadline'] + 400) {
                $this->timeout($side);

                return true;
            }
        }

        return false;
    }

    // ───────────────────────── lo que ve cada uno ─────────────────────────

    public function seatsPublic(): array
    {
        $out = [];
        for ($i = 0; $i < 2; $i++) {
            $s = $this->seats[$i] ?? null;
            $out[] = $s ? [
                'taken' => true, 'name' => $s['name'], 'bot' => $s['bot'],
                'picked' => count($this->picks[$i] ?? []), 'ready' => ! empty($this->ready[$i]),
            ] : ['taken' => false];
        }
        if ($this->mode === 'bot' && ! isset($this->seats[1])) {
            $out[1] = ['taken' => true, 'name' => 'Bot', 'bot' => true];
        }

        return $out;
    }

    public function timerInfo(): array
    {
        $out = ['p1' => null, 'p2' => null];
        foreach (Battle::SIDES as $side) {
            $p = $this->b['pending'][$side] ?? null;
            if ($p) {
                $out[$side] = ['deadline' => $p['deadline'], 'chosen' => $p['chosen'], 'human' => $p['human'], 'kind' => $p['kind']];
            }
        }

        return $out;
    }

    public function screenSnap(): array
    {
        $lobby = in_array($this->phase, ['lobby', 'countdown'], true);

        return [
            'phase' => $this->phase,
            'mode' => $this->mode,
            'cfg' => ['title' => Settings::get('title'), 'subtitle' => Settings::get('subtitle')],
            'token' => $lobby ? $this->token : null,
            'seats' => $this->seatsPublic(),
            'countdownEnd' => $this->phase === 'countdown' ? $this->countdownEnd : 0,
            'allReady' => $this->allReady,
            'teamSize' => (int) Settings::get('teamSize'),
            'battle' => $this->battle ? [
                'startedAt' => $this->b['startedAt'], 'endAt' => $this->b['endAt'], 'names' => $this->b['names'],
                'board' => $this->battle->board(), 'timer' => $this->timerInfo(),
            ] : null,
            'result' => $this->result,
            'now' => self::now(),
        ];
    }

    public function adminSnap(): array
    {
        return [
            ...$this->screenSnap(),
            'joinUrl' => $this->joinUrl,
            'cfgFull' => Settings::all(),
            'seatsDetail' => array_map(fn ($s, $i) => [
                'i' => $i, 'name' => $s['name'], 'bot' => $s['bot'], 'autopilot' => $s['autopilot'],
                'connected' => $s['bot'] || $this->connected($s['pid']),
            ], $this->seats, array_keys($this->seats)),
            'history' => array_reverse($this->history),
            'log' => $this->log,
        ];
    }

    public function playerSnap(string $pid): array
    {
        $i = $this->seatOf($pid);
        $you = [
            'phase' => $this->phase, 'mode' => $this->mode,
            'seat' => $i >= 0 ? $i : null,
            'name' => $i >= 0 ? $this->seats[$i]['name'] : null,
            'allowNames' => Settings::get('allowNames'),
            'countdownEnd' => $this->phase === 'countdown' ? $this->countdownEnd : 0,
            'teamSize' => (int) Settings::get('teamSize'),
            'pick' => $i >= 0 ? ($this->picks[$i] ?? []) : [],
            'ready' => $i >= 0 && ! empty($this->ready[$i]),
            'allReady' => $this->allReady,
            'opponent' => $i >= 0 && $this->battle ? $this->b['names'][$i === 0 ? 1 : 0] : null,
            'board' => $this->battle?->board(),
            'endAt' => $this->battle ? $this->b['endAt'] : 0,
            'result' => null,
        ];
        if ($this->result && $i >= 0) {
            $you['result'] = [...$this->result, 'youWon' => $this->result['winnerSeat'] === null ? null : $this->result['winnerSeat'] === $i];
        }
        if ($i < 0) {
            $you['reason'] = in_array($pid, $this->banned, true) ? 'kicked'
                : ($this->phase === 'lobby' ? 'noqr' : (in_array($this->phase, ['battle', 'countdown'], true) ? 'full' : 'none'));
        }

        $request = null;
        if ($i >= 0 && $this->battle && ! $this->battle->ended) {
            $side = $this->sideOfSeat($i);
            $p = $this->b['pending'][$side] ?? null;
            if ($p && ! $p['chosen'] && $p['human'] && ($req = $this->battle->request($side))) {
                $request = [...$req, 'deadline' => $p['deadline'], 'turn' => $this->battle->turn];
            }
        }

        return ['you' => $you, 'request' => $request, 'now' => self::now()];
    }

    /** Eventos con id > $after. Con $after < 0 no devuelve ninguno (cliente recién llegado). */
    public function eventsAfter(int $after): array
    {
        if ($after < 0) {
            return [];
        }

        return array_values(array_map(fn ($x) => $x[1], array_filter($this->events, fn ($x) => $x[0] > $after)));
    }

    public function lastEventId(): int
    {
        return $this->nextId - 1;
    }
}
