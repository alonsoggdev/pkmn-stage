<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="csrf-token" content="{{ csrf_token() }}">
<title>¡A combatir!</title>
<meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no">
<meta name="theme-color" content="#0d0a26">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Bungee&family=Barlow+Condensed:wght@500;700;800&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/static/play.css">
</head>
<body>
<main id="app">

  <section id="vMsg" class="view center">
    <div class="ball"><i></i></div>
    <h1 id="msgTitle">Conectando…</h1>
    <p id="msgText"></p>
  </section>

  <section id="vLobby" class="view center">
    <p class="kicker">¡TIENES SITIO!</p>
    <h1 id="lobbyName">Entrenador 1</h1>
    <p id="lobbyText" class="muted">Esperando al rival…</p>
    <form id="nameForm" class="nameForm">
      <input id="nameInput" maxlength="14" placeholder="Pon tu nombre (opcional)" autocomplete="off">
      <button>OK</button>
    </form>
    <div id="lobbyCd" class="bigcd"></div>
  </section>

  <section id="vPick" class="view">
    <div class="pkHead">
      <div><p class="kicker">ELIGE TU EQUIPO</p><b id="pkName" class="pkName">Entrenador 1</b></div>
      <div id="pkCd" class="pkCd">30</div>
    </div>
    <div class="tbar"><i id="pkBar"></i></div>
    <div id="slots" class="slots"></div>
    <div class="pkBtns">
      <button id="pkRandom" class="pkBtn">🎲 Aleatorio</button>
      <button id="pkReady" class="pkBtn go" disabled>✅ ¡Listo!</button>
    </div>
    <div class="pkFilters">
      <input id="pkSearch" type="search" placeholder="🔍 Buscar por nombre" autocomplete="off">
      <select id="pkType"><option value="">Todos los tipos</option></select>
      <select id="pkGen"><option value="">Todas las gen.</option></select>
    </div>
    <div id="pkList" class="pkList"></div>
    <form id="pkNameForm" class="nameForm pkNameForm">
      <input id="pkNameInput" maxlength="14" placeholder="Tu nombre (opcional)" autocomplete="off">
      <button>OK</button>
    </form>
  </section>

  <section id="vBattle" class="view">
    <header>
      <div class="meta"><span id="opp">vs …</span><span id="clock">8:30</span></div>
      <div class="tbar"><i id="tbar"></i></div>
    </header>
    <div class="mini">
      <div class="mon" id="meBox"><b></b><div class="hp"><i></i></div></div>
      <div class="mon foe" id="foeBox"><b></b><div class="hp"><i></i></div></div>
    </div>
    <p id="log" class="log">¡Prepárate!</p>

    <div id="ctl" class="ctl">
      <div id="prompt" class="prompt">Esperando…</div>
      <div id="moves" class="moves"></div>
      <button id="swToggle" class="swToggle">🔄 Cambiar de Pokémon</button>
      <div id="team" class="team"></div>
      <button id="bagToggle" class="swToggle">🎒 Mochila</button>
      <div id="bag" class="team bag"></div>
    </div>
  </section>

  <section id="vEnd" class="view center">
    <h1 id="endTitle">—</h1>
    <p id="endText" class="muted"></p>
    <p class="muted small">Mira la pantalla 👆</p>
  </section>
</main>
<script src="/static/common.js"></script>
<script src="/static/pick.js"></script>
<script src="/static/play.js"></script>
</body>
</html>
