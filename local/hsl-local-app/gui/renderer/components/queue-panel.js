import { escapeHtml } from "./html.js";
import { renderIcon } from "./icon.js";
import { scoreSummary } from "../player-scores.js";

const points = new Intl.NumberFormat("es-ES", { useGrouping: "always" });
const dates = new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const scoreText = score => Number.isFinite(score) ? points.format(score) : "Sin puntuación";
const dateText = value => value && Number.isFinite(+new Date(value)) ? dates.format(new Date(value)) : "Fecha desconocida";
const labels = {
  official: "Confirmada",
  pending: "Pendiente",
  attention: "Requiere atención",
  invalid: "Invalidada",
  sent: "Enviada",
};

function renderRecord(model, { all = false, drawer = false } = {}) {
  const { status, best, latest } = model;
  if (!latest) {
    const message = {
      unlinked: "No se pudo identificar la competición. Consulta el historial de todos los juegos.",
      waiting: "Esperando conexión para consultar tus puntuaciones.",
      loading: "Consultando tus puntuaciones oficiales…",
      offline: "Sin conexión. Tus puntuaciones oficiales se consultarán al volver a conectar.",
      unavailable: "No se pudo consultar el historial oficial. Vuelve a intentarlo en unos instantes.",
      locked: "Inicia sesión para ver tus puntuaciones oficiales.",
      ready: all ? "Aún no tienes puntuaciones oficiales." : "Aún no tienes puntuaciones oficiales en esta competición.",
    }[status];
    return `<p class="score-message" role="status">${message}</p>`;
  }

  if (all) {
    return `<div class="score-metrics score-activity">
      <div><span>Partidas confirmadas</span><strong>${points.format(model.confirmed)}</strong></div>
      <div><span>Juegos</span><strong>${model.games}</strong></div>
      <div><span>Última confirmación</span><strong>${dateText(latest.date)}</strong></div>
    </div>`;
  }

  if (drawer) {
    return `<ol class="score-top" aria-label="Mejores puntuaciones oficiales">
      ${model.top.map((row, i) => `<li>
        <span class="score-position">${i === 0 ? renderIcon("ranking", { size: "sm" }) + "Récord personal" : i === 1 ? "2.ª mejor" : "3.ª mejor"}</span>
        <strong>${scoreText(row.score)}</strong>
        <small>${dateText(row.date)}</small>
      </li>`).join("")}
    </ol>`;
  }

  return `<div class="score-metrics">
    <div><span>Récord personal oficial</span><strong>${scoreText(best.score)}</strong>
      <small>${dateText(best.date)}</small>
    </div>
    <div><span>Última puntuación oficial</span><strong>${scoreText(latest.score)}</strong>
      <small>${dateText(latest.date)}</small>
    </div>
  </div>`;
}

function renderCounts({ pending, attention }, queue) {
  const items = [];
  if (pending) items.push(`${pending} ${pending === 1 ? "pendiente" : "pendientes"} de sincronización`);
  if (attention) items.push(`${attention} ${attention === 1 ? "requiere" : "requieren"} atención`);
  if (["pending", "failed", "sent"].some(box => queue?.[box]?.unavailable)) {
    items.push("No se pudo leer parte de la actividad de este equipo");
  } else if (queue?.message && !attention) items.push("Revisa la actividad guardada en este equipo");
  return items.length ? `<p class="score-counts" role="status">${items.join(" · ")}</p>` : "";
}

export function renderActivitySummaryCard(state) {
  const hasSession = state.data?.session?.hasSession;
  const model = scoreSummary(state);
  return `
    <section class="activity-summary-card score-card" aria-label="Mis puntuaciones">
      <div class="score-heading">
        <h3>${renderIcon("ranking", { size: "sm" })}Mis puntuaciones</h3>
        ${hasSession ? `<button class="activity-details-button" type="button" data-action="show-activity-details">
          Ver historial ${renderIcon("chevron-right", { size: "sm" })}
        </button>` : ""}
      </div>
      ${renderRecord(model)}
      ${hasSession ? renderCounts(model, state.data.queue) : ""}
    </section>
  `;
}

function explanation({ kind, local }) {
  if (kind === "invalid") return "La liga ha invalidado esta puntuación. No cuenta para tu récord.";
  if (kind === "sent") return "Recibida por la liga. Falta consultar su validez oficial.";
  if (local?.historical) return "Partida antigua guardada para revisión. No se reenviará automáticamente.";
  if (kind === "pending") return local?.delivery === "uncertain"
    ? "Falta la confirmación del servidor. Se comprobará automáticamente."
    : "Guardada en este equipo. Se enviará automáticamente.";
  if (kind === "attention") return local?.failure?.friendlyReason || "No se pudo confirmar esta partida.";
  return "";
}

function technicalRow(row) {
  const item = row.local;
  const lines = [
    ["Juego", row.packId], ["Semana", row.weekId], ["Acuse", row.id || item?.receipt],
    ["Sesión", row.runId || item?.runId], ["Candidato", row.candidateId || item?.candidateId],
    ["Intento", item?.filename], ["Entrega", item?.delivery], ["Motivo", item?.failure?.technicalReason || item?.reason],
    ["Errores", item?.errors?.join(" · ")],
  ].filter(([, value]) => value);
  return lines.map(([label, value]) => `<div><dt>${label}</dt><dd>${escapeHtml(value)}</dd></div>`).join("");
}

function renderRow(row) {
  const note = explanation(row);
  return `<li class="score-row">
    <div class="score-heading">
      <strong>${escapeHtml(row.title)}</strong>
      <span class="score-status score-status--${row.kind}">${labels[row.kind]}</span>
    </div>
    ${row.competition ? `<small>${escapeHtml(row.competition)}</small>` : ""}
    <div class="score-line"><strong>${scoreText(row.score)}</strong><small>${dateText(row.date)}</small></div>
    ${note ? `<p>${escapeHtml(note)}</p>` : ""}
    <details class="technical-details"><summary>Detalles técnicos</summary><dl>${technicalRow(row)}</dl></details>
  </li>`;
}

export function renderActivityDrawer(state) {
  const { game, session, queue, autoSync, scope } = state.data || {};
  if (!session?.hasSession) return `<p class="empty-state">Inicia sesión para ver tus puntuaciones.</p>`;
  const all = !game || Boolean(state.allScores);
  const model = scoreSummary(state, all);
  const { rows, unscored, details, status } = model;
  const limit = state.scoreLimit || 30;
  const context = [game?.displayName, game?.seasonName, game?.weekNumber && `Semana ${game.weekNumber}`].filter(Boolean).join(" · ");
  return `
    <section class="activity-drawer">
      <div class="score-heading">
        <div class="score-filters" role="group" aria-label="Filtrar historial">
          ${game ? `<button type="button" data-action="score-current" aria-pressed="${!all}">Este juego</button>` : ""}
          <button type="button" data-action="score-all" aria-pressed="${Boolean(all)}">Todos los juegos</button>
        </div>
        <button class="activity-details-button" type="button" data-action="refresh-scores" ${["ready", "unavailable"].includes(status) ? "" : "disabled"}>
          ${renderIcon("refresh", { size: "sm" })} ${status === "unavailable" ? "Reintentar" : "Actualizar"}
        </button>
      </div>
      <div class="score-card">
        <h3>${all ? "Actividad oficial" : escapeHtml(context)}</h3>
        ${renderRecord(model, { all, drawer: true })}
        ${renderCounts(model, queue)}
        ${model.archiveStatus === "loading" ? '<p role="status">Consultando partidas antiguas…</p>' : ""}
        ${model.archiveStatus === "error" ? '<p role="status">No se pudieron leer todas las partidas antiguas de este equipo.</p>' : ""}
      </div>
      ${rows.length ? `<h3>Historial</h3>
        <ol class="score-list">${rows.slice(0, limit).map(renderRow).join("")}</ol>
        ${rows.length > limit ? `<button type="button" class="tool-button" data-action="more-scores">Ver más puntuaciones (${rows.length - limit})</button>` : ""}` : ""}
      ${unscored.length ? `<details class="score-archive"><summary>Intentos sin puntuación (${unscored.length})</summary>
        <p>Estas partidas terminaron sin registrar puntos. No hay nada que reenviar.</p>
        ${unscored.map(row => `<p>${escapeHtml(row.title)} · ${dateText(row.date)} · ${escapeHtml(row.local.description)}</p>`).join("")}
      </details>` : ""}
      <details class="technical-details score-archive">
        <summary>Detalles técnicos de sincronización</summary>
        <dl>
          <div><dt>Estado</dt><dd>${escapeHtml(autoSync?.status || "Sin datos")}</dd></div>
          <div><dt>Último intento</dt><dd>${escapeHtml(autoSync?.lastAttemptAt || "—")}</dd></div>
          <div><dt>Último éxito</dt><dd>${escapeHtml(autoSync?.lastSuccessAt || "—")}</dd></div>
          <div><dt>Carpeta activa</dt><dd>${escapeHtml(scope?.scopedQueueRoot || "—")}</dd></div>
          ${queue?.message ? `<div><dt>Diagnóstico</dt><dd>${escapeHtml(queue.message)}</dd></div>` : ""}
          ${unscored.map(technicalRow).join("")}
          ${details.map(row => `<div><dt>Envío histórico</dt><dd>${escapeHtml(row.title)} · ${scoreText(row.score)} · ${dateText(row.date)}</dd></div>${technicalRow(row)}`).join("")}
        </dl>
      </details>
    </section>
  `;
}
