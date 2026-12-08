<?php

use App\Http\Controllers\AdminController;
use App\Http\Controllers\PlayController;
use App\Http\Controllers\ScreenController;
use App\Http\Middleware\AdminOnly;
use Illuminate\Support\Facades\Route;

Route::view('/', 'home');

// Proyector (protegido con ?key=…)
Route::get('/screen', [ScreenController::class, 'page']);
Route::get('/api/screen', [ScreenController::class, 'state']);
Route::get('/screen/qr.svg', [ScreenController::class, 'qr']);

// Móvil del jugador
Route::get('/j/{token}', [PlayController::class, 'join'])->where('token', '[a-f0-9]{6,32}');
Route::get('/play', [PlayController::class, 'page']);
Route::get('/api/play', [PlayController::class, 'state']);
Route::post('/api/play/choose', [PlayController::class, 'choose']);
Route::post('/api/play/name', [PlayController::class, 'name']);
Route::post('/api/play/team', [PlayController::class, 'team']);
Route::get('/api/play/dex', [PlayController::class, 'dex']);

// Panel de administración
Route::get('/admin', [AdminController::class, 'page']);
Route::post('/api/admin/login', [AdminController::class, 'login']);
Route::post('/api/admin/logout', [AdminController::class, 'logout']);
Route::middleware(AdminOnly::class)->group(function () {
    Route::get('/api/admin/state', [AdminController::class, 'state']);
    Route::post('/api/admin/cmd', [AdminController::class, 'command']);
});
