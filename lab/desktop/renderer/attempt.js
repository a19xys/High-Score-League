const el = (id) => document.getElementById(id);
const api = window.hslLauncher;
const stamp = (t) => new Date(t).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'long' });
let current;
function clock() {
  const t = current?.until;
  el('time').textContent = t
    ? (current.remaining - (performance.now() - current.received) < 900000
        ? 'Quedan menos de 15 minutos. '
        : '') +
      'Fin de la autorización · ' +
      stamp(t)
    : 'Máximo 4 horas por sesión. La pausa interrumpe el intento.';
}
function paint(s) {
  current = { ...s, received: performance.now() };
  el('user').textContent = s.name;
  el('game').textContent = s.title;
  el('details').textContent = s.details;
  if (!el('hero').hasAttribute('src')) el('hero').src = s.hero;
  el('play').disabled = el('practice').disabled = !!s.playing || !!s.accountChanged;
  el('play').textContent = s.playing ? 'En curso' : '▶   Jugar';
  el('status').textContent = s.error || s.status;
  el('status').className = s.error ? 'error' : '';
  clock();
  const rows = s.rows || [];
  const sent = rows.filter((r) => r.delivery === 'confirmed').length;
  const waiting = rows.filter((r) => ['pending', 'uncertain'].includes(r.delivery)).length;
  el('count').textContent = rows.length
    ? sent + ' aceptadas · ' + waiting + ' pendientes · ' + rows.length + ' intentos'
    : 'Todavía no hay intentos en este perfil.';
  el('items').replaceChildren();
  for (const r of rows) {
    const row = document.createElement('div');
    row.className = 'row';
    row.dataset.state = r.held ? 'held' : r.delivery || r.state;
    const denial = {
      EXPIRED: 'Entrega fuera de plazo',
      REVOKED: 'Autorización revocada',
      CONTENT_CONFLICT: 'Conflicto de contenido. Requiere revisión',
      SIGNATURE: 'Firma no válida',
      OVERLAP: 'Intervalo incompatible',
    };
    const label = {
      confirmed: 'Aceptada',
      pending: 'Guardada · Pendiente',
      uncertain: 'Confirmación pendiente',
      denied: denial[r.receipt] || 'No admitida · ' + r.receipt,
    };
    const reason = {
      stop: 'Salida antes del final',
      truncated: 'Comunicación interrumpida',
      save: 'Estado guardado',
      load: 'Estado cargado',
      reset: 'Reinicio de MAME',
      dip: 'Ajustes de juego modificados',
      speed: 'Cambio de velocidad',
      unavailable: 'Lectura no disponible',
      pause: 'Pausa durante la partida',
      deadline: 'No se pudo acreditar el final a tiempo',
      exit: 'Salida antes del final',
      restart: 'Ejecución interrumpida',
      no_points: 'Partida sin puntos',
    };
    const fields = {
      span:
        'Intento ' +
        r.n +
        (r.result || r.observed != null ? '  ·  ' + (r.result?.score ?? r.observed) + ' puntos' : ''),
      b: r.held
        ? 'En revisión · ' + r.held
        : label[r.delivery] ||
          reason[r.reason] ||
          (r.reason?.startsWith('initial') ? 'Inicio sin verificar' : null) ||
          (r.state === 'active' ? 'En curso' : 'Interrumpido · ' + r.reason),
      small:
        r.delivery === 'confirmed'
          ? r.receipt.slice(0, 8)
          : ['pending', 'uncertain'].includes(r.delivery)
            ? 'Entrega hasta ' + stamp(r.deadline)
            : '',
    };
    for (const [tag, text] of Object.entries(fields)) {
      const v = document.createElement(tag);
      v.textContent = text;
      row.append(v);
    }
    el('items').append(row);
  }
}
api.onState(paint);
api.getState().then(paint);
el('play').onclick = () => api.playCompetition();
el('practice').onclick = () => api.practice();
el('ranking').onclick = () => api.ranking();
setInterval(clock, 10000);
