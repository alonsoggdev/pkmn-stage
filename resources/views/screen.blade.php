<!doctype html>
<html lang="es">
<head>
<meta charset="utf-8">
<meta name="csrf-token" content="{{ csrf_token() }}">
<title>Proyector</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Bungee&family=Barlow+Condensed:wght@500;700;800&display=swap" rel="stylesheet">
<link rel="stylesheet" href="/static/screen.css">
</head>
<body>
<div id="stage">

  <!-- ── Fondo ── -->
  <div class="bg"><div class="grid"></div><div class="glow g1"></div><div class="glow g2"></div></div>

  <!-- ── IDLE ── -->
  <section id="idle" class="view">
    <div class="ball"><i></i></div>
    <h1 id="idleTitle" class="mega">TU BANDA</h1>
    <p class="tag">Preparando el siguiente reto…</p>
  </section>

  <!-- ── LOBBY / COUNTDOWN ── -->
  <section id="lobby" class="view">
    <div class="qrcol">
      <div class="qrcard"><div id="qr"></div><div class="qrscan"></div></div>
      <p class="qrhint">Apunta con la cámara del móvil</p>
    </div>
    <div class="infocol">
      <h2 id="lobbyTitle" class="mega small">TU BANDA</h2>
      <p id="lobbySub" class="sub">Escanea y combate</p>
      <p id="lobbyRule" class="rule">⚡ <b>Solo los primeros</b> en escanear entran al combate</p>
      <div class="seats" id="seats"></div>
      <div id="countdown" class="countdown"><span id="cdLabel">EL COMBATE EMPIEZA EN</span><b id="cdNum">8</b></div>
    </div>
  </section>

  <!-- ── COMBATE ── -->
  <section id="battle" class="view">
    <header class="top">
      <div class="trainer left" id="tLeft"><div class="tname"></div><div class="pips"></div></div>
      <div class="clock"><small>TIEMPO</small><b id="clock">8:30</b><span id="turnNo">TURNO 0</span></div>
      <div class="trainer right" id="tRight"><div class="tname"></div><div class="pips"></div></div>
    </header>

    <div class="field" id="field">
      <div class="platform pl-foe"></div><div class="platform pl-me"></div>

      <div class="mon foe" id="monRight"><img alt=""><div class="fx"></div></div>
      <div class="mon me" id="monLeft"><img alt=""><div class="fx"></div></div>

      <div class="hpbox foe" id="hpRight">
        <div class="row"><b class="nm">—</b><span class="lv"></span><span class="st"></span></div>
        <div class="bar"><i></i></div><div class="pct">100%</div>
      </div>
      <div class="hpbox me" id="hpLeft">
        <div class="row"><b class="nm">—</b><span class="lv"></span><span class="st"></span></div>
        <div class="bar"><i></i></div><div class="pct">100%</div>
      </div>

      <div id="banner" class="banner"><span></span></div>
      <canvas id="fxc" width="1920" height="1080"></canvas>
      <div id="floaters"></div>
    </div>

    <footer class="bottom">
      <div class="caption" id="caption"><span>…</span></div>
      <div class="timers">
        <div class="tm" id="tmLeft"><small></small><b></b></div>
        <div class="tm" id="tmRight"><small></small><b></b></div>
      </div>
    </footer>
  </section>

  <!-- ── RESULTADO ── -->
  <section id="result" class="view">
    <div class="confetti" id="confetti"></div>
    <p class="kicker" id="resKicker">FIN DEL COMBATE</p>
    <h2 class="mega winner" id="resWinner">—</h2>
    <p class="sub" id="resSub"></p>
    <div class="resTeams" id="resTeams"></div>
  </section>

  <div id="conn" class="conn">Reconectando…</div>
</div>

<script src="/static/common.js"></script>
<script src="/static/fx.js"></script>
<script src="/static/screen.js"></script>
</body>
</html>
