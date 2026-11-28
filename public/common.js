/* Utilidades compartidas por proyector, móvil y admin */
(function () {
  const TYPE_ES = {
    Normal: 'Normal', Fire: 'Fuego', Water: 'Agua', Electric: 'Eléctrico', Grass: 'Planta',
    Ice: 'Hielo', Fighting: 'Lucha', Poison: 'Veneno', Ground: 'Tierra', Flying: 'Volador',
    Psychic: 'Psíquico', Bug: 'Bicho', Rock: 'Roca', Ghost: 'Fantasma', Dragon: 'Dragón',
    Dark: 'Siniestro', Steel: 'Acero', Fairy: 'Hada',
  };
  const TYPE_COLOR = {
    Normal: '#a8a77a', Fire: '#ee8130', Water: '#6390f0', Electric: '#f7d02c', Grass: '#7ac74c',
    Ice: '#96d9d6', Fighting: '#c22e28', Poison: '#a33ea1', Ground: '#e2bf65', Flying: '#a98ff3',
    Psychic: '#f95587', Bug: '#a6b91a', Rock: '#b6a136', Ghost: '#735797', Dragon: '#6f35fc',
    Dark: '#705746', Steel: '#b7b7ce', Fairy: '#d685ad',
  };
  const STATUS_LABEL = { brn: 'QUE', par: 'PAR', slp: 'DOR', frz: 'CON', psn: 'ENV', tox: 'ENV' };
  const STATUS_COLOR = { brn: '#ee8130', par: '#f7d02c', slp: '#8a8aa8', frz: '#96d9d6', psn: '#a33ea1', tox: '#7d2a7b' };

  const toID = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');
  const NO_HYPHEN = new Set(['ho-oh', 'jangmo-o', 'hakamo-o', 'kommo-o', 'wo-chien', 'chien-pao', 'ting-lu', 'chi-yu']);

  function spriteId(species) {
    const low = String(species).toLowerCase();
    if (NO_HYPHEN.has(low)) return toID(low);
    const [base, ...forme] = String(species).split('-');
    return toID(base) + (forme.length ? '-' + toID(forme.join('')) : '');
  }

  const CDN = 'https://play.pokemonshowdown.com/sprites';
  /** Devuelve una lista de URLs candidatas (la primera que cargue gana). */
  function spriteUrls(species, back) {
    const id = spriteId(species);
    return back
      ? [`${CDN}/ani-back/${id}.gif`, `${CDN}/gen5-back/${id}.png`, `${CDN}/ani/${id}.gif`, `${CDN}/dex/${id}.png`]
      : [`${CDN}/ani/${id}.gif`, `${CDN}/gen5/${id}.png`, `${CDN}/dex/${id}.png`];
  }
  function iconUrl(species) { return `${CDN}/dex/${spriteId(species)}.png`; }

  /** Asigna un <img> con cadena de reintentos. */
  function loadSprite(img, species, back) {
    const urls = spriteUrls(species, back);
    let i = 0;
    img.dataset.fallback = '';
    img.onerror = () => {
      i += 1;
      if (i < urls.length) {
        // si hemos caído a la delantera para el sprite trasero, lo giramos
        if (back && urls[i].includes('/ani/')) img.dataset.fallback = 'flip';
        img.src = urls[i];
      }
    };
    img.src = urls[0];
  }

  function wsUrl(path) {
    return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}${path}`;
  }

  /** WebSocket con reconexión automática. */
  function connect(path, { onMessage, onOpen, onClose }) {
    let ws; let retry = 500; let closed = false;
    const open = () => {
      ws = new WebSocket(wsUrl(path));
      ws.onopen = () => { retry = 500; onOpen && onOpen(ws); };
      ws.onmessage = (e) => { try { onMessage(JSON.parse(e.data)); } catch (err) { console.error(err); } };
      ws.onclose = (e) => {
        onClose && onClose(e);
        if (!closed) setTimeout(open, retry = Math.min(retry * 1.6, 5000));
      };
    };
    open();
    return {
      send: (m) => ws && ws.readyState === 1 && ws.send(JSON.stringify(m)),
      close: () => { closed = true; ws && ws.close(); },
    };
  }

  const fmtClock = (ms) => {
    const s = Math.max(0, Math.ceil(ms / 1000));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };
  const el = (tag, cls, text) => {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text != null) n.textContent = text;
    return n;
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  window.PC = { TYPE_ES, TYPE_COLOR, STATUS_LABEL, STATUS_COLOR, spriteUrls, iconUrl, loadSprite, connect, fmtClock, el, sleep };
})();
