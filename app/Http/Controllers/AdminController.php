<?php

namespace App\Http\Controllers;

use App\Pkmn\Access;
use App\Pkmn\Settings;
use App\Pkmn\Table;
use App\Pkmn\TableStore;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\RateLimiter;

class AdminController extends Controller
{
    public function page()
    {
        return view('admin');
    }

    public function login(Request $request): JsonResponse
    {
        $password = (string) config('pkmn.admin_password');
        if ($password === '') {
            return response()->json(['ok' => false, 'error' => 'Falta ADMIN_PASSWORD en el .env del servidor'], 503);
        }
        $key = 'pkmn-login:'.$request->ip();
        if (RateLimiter::tooManyAttempts($key, 5)) {
            return response()->json(['ok' => false, 'error' => 'Demasiados intentos. Espera un minuto.'], 429);
        }
        if (! hash_equals($password, (string) $request->input('password'))) {
            RateLimiter::hit($key, 60);
            usleep(500_000);

            return response()->json(['ok' => false, 'error' => 'Contraseña incorrecta'], 401);
        }
        RateLimiter::clear($key);
        $request->session()->regenerate();
        $request->session()->put('pkmn_admin', true);

        return response()->json(['ok' => true]);
    }

    public function logout(Request $request): JsonResponse
    {
        $request->session()->forget('pkmn_admin');
        $request->session()->regenerate();

        return response()->json(['ok' => true]);
    }

    public function state(Request $request): JsonResponse
    {
        $screenUrl = Access::baseUrl($request).'/screen?key='.Access::screenKey();

        return response()->json(TableStore::run(fn (Table $t) => [...$t->adminSnap(), 'screenUrl' => $screenUrl]));
    }

    public function command(Request $request): JsonResponse
    {
        $data = $request->validate([
            'cmd' => 'required|in:new,start,cancel,kick,config',
            'mode' => 'nullable|in:bot,pvp,demo',
            'seat' => 'nullable|integer|min:0|max:1',
            'values' => 'nullable|array',
        ]);
        $base = Access::baseUrl($request);
        TableStore::run(function (Table $t) use ($data, $base) {
            match ($data['cmd']) {
                'new' => $t->create($data['mode'] ?? 'bot', $base),
                'start' => $t->startNow(),
                'cancel' => $t->cancel(),
                'kick' => $t->kick((int) ($data['seat'] ?? -1)),
                'config' => Settings::update($data['values'] ?? []),
            };
        });

        return $this->state($request);
    }
}
