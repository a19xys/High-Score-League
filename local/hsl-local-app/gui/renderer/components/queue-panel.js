import { escapeHtml } from "./html.js";
import { renderIcon } from "./icon.js";
import { competitionLabel, scoreSummary } from "../player-scores.js";

const points = new Intl.NumberFormat("es-ES", { useGrouping: "always" });
const dates = new Intl.DateTimeFormat("es-ES", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
const scoreText = score => Number.isFinite(score) ? points.format(score) : "Sin puntuación";
const dateText = value => value && Number.isFinite(+new Date(value)) ? dates.format(new Date(value)) : "Fecha desconocida";
const labels = {
  official: "Confirmada",
  pending: "Pendiente",
  attention: "Requiere atención",
  invalid: "Invalidada",
  interrupted: "Interrumpida",
  archived: "Archivada",
  ineligible: "No válida",
  sent: "Enviada",
};

function renderRecord(model, { all = false, drawer = false } = {}) {
  const { status, best, latest } = model;
  if (status === "loading" && !model.showProgress) return "";
  if (status === "loading") {
    return `<div class="score-skeleton" role="status"><span class="sr-only">Consultando tus puntuaciones oficiales…</span>
      ${"<i></i>".repeat(drawer ? 3 : 2)}</div>`;
  }
  if (!latest) {
    const message = {
      unlinked: "No se pudo identificar la competición. Consulta el historial de todos los juegos.",
      waiting: "Esperando conexión para consultar tus puntuaciones.",
      offline: "Sin conexión. Tus puntuaciones oficiales se consultarán al volver a conectar.",
      unavailable: "No se pudo consultar el historial oficial. Vuelve a intentarlo en unos instantes.",
      locked: "Inicia sesión para ver tus puntuaciones oficiales.",
      ready: all ? "Aún no tienes puntuaciones oficiales." : "Aún no tienes puntuaciones oficiales en esta competición.",
    }[status];
    const emptySummary = status === "ready" && !drawer && !model.refreshError;
    return `<p class="score-message${emptySummary ? " score-message--empty" : ""}" role="status">${model.refreshError ? "No se pudo verificar el historial de esta competición." : message}</p>`;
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

function renderCounts(model, queue, issues = false, drawer = false) {
  const { pending, attention, refreshing, archiveStatus, checkedAt, upToDate } = model;
  const items = [];
  if (pending) items.push(`${pending} ${pending === 1 ? "pendiente" : "pendientes"} de sincronización`);
  if (drawer && refreshing && model.showProgress) items.unshift("Actualizando…");
  else if (drawer && model.archiveProgress) items.push("Leyendo partidas locales…");
  if (model.refreshError) {
    items.push("No se pudo actualizar" + (checkedAt ? " · Última consulta · " + dateText(checkedAt) : ""));
  }
  if (archiveStatus === "error" || ["pending", "failed", "sent"].some(box => queue?.[box]?.unavailable)) {
    items.push("No se pudo leer parte de la actividad local");
  } else if (queue?.message && !attention) items.push("Revisa la actividad de este equipo");
  if (!items.length && !attention && model.status === "ready") {
    if (upToDate) items.push("Todas tus puntuaciones están al día.");
    else if (model.rows.some(row => row.kind === "sent")) items.push("Falta confirmar la validez de una o más partidas.");
    else if (checkedAt && model.rows.length) items.push("Última consulta · " + dateText(checkedAt));
  }
  const link = issues ? "Volver al historial" : attention && `Ver ${attention} ${attention === 1 ? "incidencia" : "incidencias"}`;
  if (!drawer && model.status === "ready" && !model.latest && !items.length && !link) return "";
  return `<div class="score-updates">
    <span role="status">${items.join(" · ")}</span>
    ${link ? `<button class="activity-details-button" type="button" data-action="${issues ? "score-history" : "score-issues"}">${link}</button>` : ""}
  </div>`;
}

export function renderActivitySummaryCard(state) {
  const hasSession = state.data?.session?.hasSession && !state.data.session.requiresLogin;
  const model = scoreSummary(state);
  return `
    <section class="activity-summary-card score-card" aria-label="Mis puntuaciones">
      <div class="score-heading">
        <h3>${renderIcon("ranking", { size: "sm" })}Mis puntuaciones</h3>
        ${hasSession ? `<button class="activity-details-button" type="button" data-action="show-activity-details">
          Ver historial ${renderIcon("chevron-right", { size: "sm" })}
        </button>` : ""}
      </div>
      <div class="score-record">${renderRecord(model)}</div>
      ${hasSession ? renderCounts(model, state.data.queue) : ""}
    </section>
  `;
}

function explanation({ kind, local }) {
  if (kind === "invalid") return "La liga ha invalidado esta puntuación. No cuenta para tu récord.";
  if (kind === "sent") return "Recibida por la liga. Falta consultar su validez oficial.";
  if (kind === "archived") return "Esta partida antigua quedó sin confirmar. No se volverá a enviar.";
  if (kind === "interrupted") return "La partida terminó antes de poder validarla. No tienes que hacer nada.";
  if (kind === "ineligible") return "La partida no cumple los requisitos de la competición. No se volverá a enviar.";
  if (local?.historical) return "Partida antigua sin enviar. No se enviará automáticamente. Si falta en la liga, contacta con soporte.";
  if (kind === "pending") return local?.delivery === "uncertain"
    ? "Falta la confirmación del servidor. Se comprobará automáticamente."
    : "Guardada en este equipo. Se enviará automáticamente.";
  if (kind === "attention") return local?.outcome === "review"
    ? "La partida está en revisión. Si el problema continúa, contacta con soporte."
    : "No se pudo confirmar esta partida. Revisa tu sesión y, si persiste, contacta con soporte.";
  return "";
}

function renderRow(row, all) {
  const note = explanation(row);
  return `<li class="score-row">
    ${all ? `<div class="score-heading"><strong>${escapeHtml(row.title)}</strong>
      ${row.competition ? `<small>${escapeHtml(row.competition)}</small>` : ""}</div>` : ""}
    <div class="score-heading">
      <div class="score-line"><strong>${scoreText(row.score)}</strong><small>${dateText(row.date)}</small></div>
      <span class="score-status score-status--${row.kind}">${labels[row.kind]}</span>
    </div>
    ${note ? `<p>${escapeHtml(note)}</p>` : ""}
  </li>`;
}

export function renderActivityDrawer(state) {
  const { game, session, queue } = state.data || {};
  if (!session?.hasSession || session.requiresLogin) return `<p class="empty-state">Inicia sesión para ver tus puntuaciones.</p>`;
  const all = !game || Boolean(state.allScores);
  const model = scoreSummary(state, all);
  const { unscored, status } = model;
  const issues = Boolean(state.scoreIssues);
  const rows = issues ? model.rows.filter(row => row.kind === "attention") : model.rows;
  const blocked = model.refreshing || status === "loading" || model.archiveStatus === "loading";
  const limit = state.scoreLimit || 30;
  const title = all ? "Actividad oficial" : game.displayName || "Este juego";
  const competition = !all && competitionLabel(game);
  return `
    <section class="activity-drawer">
      <div class="score-heading">
        <div class="score-filters" role="group" aria-label="Filtrar historial">
          ${game ? `<button type="button" data-action="score-current" aria-pressed="${!all}">Este juego</button>` : ""}
          <button type="button" data-action="score-all" aria-pressed="${Boolean(all)}">Todos los juegos</button>
        </div>
        <button class="activity-details-button" type="button" data-action="refresh-scores" aria-disabled="${blocked || !["ready", "unavailable", "offline"].includes(status)}">
          ${renderIcon("refresh", { size: "sm" })} ${status === "unavailable" || model.refreshError ? "Reintentar" : "Actualizar"}
        </button>
      </div>
      <div class="score-card">
        <div class="score-context">
          <h3 title="${escapeHtml(title)}">${escapeHtml(title)}</h3>
          ${competition ? `<span>${escapeHtml(competition)}</span>` : ""}
        </div>
        <div class="score-record">${renderRecord(model, { all, drawer: true })}</div>
        ${renderCounts(model, queue, issues, true)}
      </div>
      ${issues || rows.length ? `<h3>${issues ? "Incidencias" : "Historial"}${!issues && !all && model.confirmed
          ? ` <span class="score-total">· ${points.format(model.confirmed)} ${model.confirmed === 1 ? "puntuación oficial" : "puntuaciones oficiales"}</span>` : ""}</h3>
        ${issues && !rows.length ? '<p role="status">Ya no hay incidencias en esta vista.</p>' : ""}
        <ol class="score-list">${rows.slice(0, limit).map(row => renderRow(row, all)).join("")}</ol>
        ${rows.length > limit ? `<button type="button" class="tool-button" data-action="more-scores">Ver más (${rows.length - limit})</button>` : ""}` : ""}
      ${!issues && unscored.length ? `<details class="score-archive" data-preserve-open="unscored"><summary data-focus-key="unscored">Intentos sin puntuación (${unscored.length})</summary>
        <p>Estas partidas terminaron sin registrar puntos. No hay nada que reenviar.</p>
        ${unscored.map(row => `<p>${escapeHtml(row.title)} · ${dateText(row.date)} · ${row.local.description === "No se pudo verificar el inicio." ? row.local.description : "Intento interrumpido."}</p>`).join("")}
      </details>` : ""}
    </section>
  `;
}
