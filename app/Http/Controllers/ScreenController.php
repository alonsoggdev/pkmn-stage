<?php

namespace App\Http\Controllers;

use App\Pkmn\Access;
use App\Pkmn\Table;
use App\Pkmn\TableStore;
use BaconQrCode\Renderer\Image\SvgImageBackEnd;
use BaconQrCode\Renderer\ImageRenderer;
use BaconQrCode\Renderer\RendererStyle\RendererStyle;
use BaconQrCode\Writer;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Http\Response;

class ScreenController extends Controller
{
    public function page()
    {
        return view('screen');
    }

    /** Lo consulta el proyector cada ~0,5 s. */
    public function state(Request $request): JsonResponse
    {
        abort_unless(Access::canSeeScreen($request), 401);
        $after = (int) $request->query('after', -1);

        return response()->json(TableStore::run(fn (Table $t) => [
            ...$t->screenSnap(),
            'events' => $t->eventsAfter($after),
            'lastId' => $t->lastEventId(),
        ]));
    }

    /** QR de la partida abierta (para el proyector y el panel). */
    public function qr(Request $request): Response
    {
        abort_unless(Access::canSeeScreen($request), 401);
        $url = TableStore::run(fn (Table $t) => in_array($t->phase, ['lobby', 'countdown'], true) ? $t->joinUrl : null);
        abort_unless($url, 404);
        $svg = (new Writer(new ImageRenderer(new RendererStyle(600, 1), new SvgImageBackEnd)))->writeString($url);

        return response($svg, 200, ['Content-Type' => 'image/svg+xml', 'Cache-Control' => 'no-store']);
    }
}
