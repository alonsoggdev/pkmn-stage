<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="csrf-token" content="{{ csrf_token() }}">
<title>Panel · PokéConcert</title>
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1">
<meta name="theme-color" content="#0d0a26">
<link rel="stylesheet" href="/static/admin.css">
</head>
<body>
<main>
  <!-- login -->
  <section id="login" class="card hidden">
    <h1>🎤 Panel de control</h1>
    <form id="loginForm">
      <input id="pw" type="password" placeholder="Contraseña de admin" autocomplete="current-password" autofocus>
      <button class="btn primary">Entrar</button>
      <p id="loginErr" class="err"></p>
    </form>
  </section>

  <!-- panel -->
  <div id="panel" class="hidden">
    <header class="card top">
      <div><small>ESTADO</small><div id="phase" class="pill">—</div></div>
      <div class="r"><small>TIEMPO DE COMBATE</small><b id="clock">—</b></div>
    </header>

    <section class="card">
      <h2>Lanzar partida</h2>
      <div class="btns">
        <button class="btn primary" data-new="bot">🤖 Jugador vs Bot</button>
        <button class="btn pink" data-new="pvp">⚔️ Jugador vs Jugador</button>
        <button class="btn ghost" data-new="demo">📺 Demo: Bot vs Bot</button>
      </div>
      <p class="hint">Se muestra el QR en el proyector. Entran los primeros que escaneen.</p>
    </section>

    <section id="lobbyCard" class="card hidden">
      <h2>Asientos</h2>
      <div id="seats"></div>
      <div class="btns">
        <button id="btnStart" class="btn primary">▶ Empezar ya</button>
        <button id="btnCancel" class="btn danger">✖ Cancelar</button>
      </div>
      <p class="hint" id="startHint"></p>
    </section>

    <section id="battleCard" class="card hidden">
      <h2>Combate en curso</h2>
      <p id="battleNames" class="big"></p>
      <button id="btnCancel2" class="btn danger">✖ Cancelar combate</button>
    </section>

    <section id="endCard" class="card hidden">
      <h2>Resultado</h2>
      <p id="endText" class="big"></p>
      <button id="btnCancel3" class="btn ghost">Volver a la pantalla de inicio</button>
    </section>

    <section class="card">
      <h2>Ajustes</h2>
      <form id="cfgForm" class="cfg">
        <label>Nombre de la banda <input name="title" maxlength="40"></label>
        <label>Subtítulo <input name="subtitle" maxlength="80"></label>
        <div class="row">
          <label>Segundos por turno <input name="turnSeconds" type="number" min="8" max="60"></label>
          <label>Pokémon por equipo <input name="teamSize" type="number" min="1" max="6"></label>
        </div>
        <div class="row">
          <label>Duración máxima (min) <input name="maxMinutes" type="number" step="0.5" min="2" max="20"></label>
          <label>Tiempo para elegir equipo (s) <input name="pickSeconds" type="number" min="10" max="120"></label>
        </div>
        <label class="chk"><input name="autoStart" type="checkbox"> Empezar solo cuando se llenen los asientos</label>
        <label class="chk"><input name="allowNames" type="checkbox"> Permitir que los jugadores pongan su nombre</label>
        <button class="btn">Guardar ajustes</button>
        <p class="hint" id="cfgHint"></p>
      </form>
    </section>

    <section class="card">
      <h2>Registro</h2>
      <pre id="log"></pre>
      <h2>Últimos combates</h2>
      <div id="history"></div>
    </section>

    <p class="links"><a id="screenLink" href="/screen" target="_blank">Abrir pantalla del proyector ↗</a> · <button id="logout" class="lnk">Salir</button></p>
  </div>
</main>
<script src="/static/common.js"></script>
<script src="/static/admin.js"></script>
</body>
</html>
