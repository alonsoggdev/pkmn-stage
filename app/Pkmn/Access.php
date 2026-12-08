<?php

namespace App\Pkmn;

use Illuminate\Http\Request;

class Access
{
    public static function screenKey(): string
    {
        return (string) (config('pkmn.screen_key')
            ?: substr(hash_hmac('sha256', (string) config('pkmn.admin_password'), 'screen-key'), 0, 12));
    }

    public static function isAdmin(Request $request): bool
    {
        return $request->session()->get('pkmn_admin') === true && filled(config('pkmn.admin_password'));
    }

    /** Pantalla del proyector: vale la clave de la URL o una sesión de admin. */
    public static function canSeeScreen(Request $request): bool
    {
        return hash_equals(self::screenKey(), (string) $request->query('key', ''))
            || self::isAdmin($request);
    }

    /** Identificador del móvil, guardado en su sesión. */
    public static function pid(Request $request): string
    {
        $pid = $request->session()->get('pkmn_pid');
        if (! $pid) {
            $pid = bin2hex(random_bytes(12));
            $request->session()->put('pkmn_pid', $pid);
        }

        return $pid;
    }

    public static function baseUrl(Request $request): string
    {
        return rtrim(config('pkmn.public_url') ?: $request->getSchemeAndHttpHost(), '/');
    }
}
