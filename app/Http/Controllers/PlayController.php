<?php

namespace App\Http\Controllers;

use App\Pkmn\Access;
use App\Pkmn\Table;
use App\Pkmn\TableStore;
use App\Pkmn\TeamFactory;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\RedirectResponse;
use Illuminate\Http\Request;

class PlayController extends Controller
{
    /** El QR apunta aquí: el primero que llega se queda el asiento. */
    public function join(Request $request, string $token): RedirectResponse
    {
        $pid = Access::pid($request);
        TableStore::run(function (Table $t) use ($token, $pid) {
            $r = $t->claim($token, $pid);
            if (! $r['ok']) {
                $t->log("Intento rechazado ({$r['reason']}) ".substr($pid, 0, 6));
            }
        });

        return redirect('/play');
    }

    public function page(Request $request)
    {
        Access::pid($request);

        return view('play');
    }

    /** Lo consulta el móvil cada ~0,7 s. */
    public function state(Request $request): JsonResponse
    {
        $pid = Access::pid($request);
        $after = (int) $request->query('after', -1);

        return response()->json(TableStore::run(function (Table $t) use ($pid, $after) {
            $t->seen[$pid] = Table::now();
            $texts = array_values(array_filter(array_map(fn ($e) => $e['msg'] ?? null, $t->eventsAfter($after))));

            return [...$t->playerSnap($pid), 'texts' => $texts, 'lastId' => $t->lastEventId()];
        }));
    }

    public function choose(Request $request): JsonResponse
    {
        $data = $request->validate([
            'kind' => 'required|in:move,switch,item', 'index' => 'required|integer|min:1|max:6',
            'target' => 'nullable|integer|min:1|max:6',
        ]);
        $pid = Access::pid($request);
        $ok = TableStore::run(fn (Table $t) => $t->choose($pid, $data['kind'], (int) $data['index'], isset($data['target']) ? (int) $data['target'] : null));

        return response()->json(['ok' => $ok], $ok ? 200 : 422);
    }

    /** Equipo elegido (completo o a medias) durante la cuenta atrás. */
    public function team(Request $request): JsonResponse
    {
        $data = $request->validate(['team' => 'present|array|max:6', 'team.*' => 'string|max:40', 'ready' => 'boolean']);
        $pid = Access::pid($request);
        $ok = TableStore::run(fn (Table $t) => $t->setTeam($pid, $data['team'], (bool) ($data['ready'] ?? false)));

        return response()->json(['ok' => $ok], $ok ? 200 : 422);
    }

    /** Pokémon que se pueden elegir, para el buscador. */
    public function dex(): JsonResponse
    {
        return response()->json(TeamFactory::catalog())->header('Cache-Control', 'public, max-age=3600');
    }

    public function name(Request $request): JsonResponse
    {
        $data = $request->validate(['name' => 'required|string|max:40']);
        $pid = Access::pid($request);
        TableStore::run(fn (Table $t) => $t->setName($pid, $data['name']));

        return response()->json(['ok' => true]);
    }
}
