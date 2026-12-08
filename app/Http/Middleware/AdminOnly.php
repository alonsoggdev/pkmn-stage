<?php

namespace App\Http\Middleware;

use App\Pkmn\Access;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class AdminOnly
{
    public function handle(Request $request, Closure $next): Response
    {
        if (! Access::isAdmin($request)) {
            return response()->json(['ok' => false, 'error' => 'No autorizado'], 401);
        }

        return $next($request);
    }
}
