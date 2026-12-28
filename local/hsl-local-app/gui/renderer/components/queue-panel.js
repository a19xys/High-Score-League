import { escapeHtml } from "./html.js";
import { renderIcon } from "./icon.js";
import {
  deriveQueuePresentation,
} from "../product-presentation.js";
import { renderStatusBadge } from "./status-primitives.js";

function formatDetectedAt(value) {
  if (!value) return "sin fecha";
  return new Date(value).toLocaleString();
}

function renderQueueItem(item) {
  const status = item.historical ? "Histórica" : item.receipt ? "Confirmada" : item.delivery === "uncertain" ? "Sin confirmar" : "Pendiente";
  const score = item.score === null ? "sin puntuación" : item.score.toLocaleString();
  const errorText = item.errors.length > 0 ? `<p class="queue-error">${escapeHtml(item.errors.join("; "))}</p>` : "";

  return `
    <li class="queue-item">
      <div>
        <strong>${escapeHtml(item.game || item.rom || "Puntuación local")}</strong>
        <p>${escapeHtml(score)} · ${escapeHtml(formatDetectedAt(item.detectedAt))}</p>
        ${item.receipt ? `<small>Acuse ${escapeHtml(item.receipt)}</small>` : ""}
        ${errorText}
      </div>
      <span class="${item.ok ? "badge badge-ok" : "badge badge-error"}">${status}</span>
    </li>
  `;
}

function renderFailedItem(item) {
  const score = item.score === null ? "sin puntuación" : item.score.toLocaleString();
  const title = item.game || item.rom || "Puntuación local";
  const reason = item.failure?.friendlyReason || "No se pudo enviar esta puntuación.";
  const technicalReason = item.failure?.technicalReason || item.errors.join("; ") || "Sin detalle técnico disponible.";

  return `
    <li class="queue-item failed-item">
      <div>
        <strong>${escapeHtml(title)}</strong>
        <p>${escapeHtml(score)} · ${escapeHtml(formatDetectedAt(item.detectedAt))}</p>
        <p class="queue-error">${escapeHtml(reason)}</p>
        <details class="technical-details">
          <summary>Ver detalles</summary>
          <dl>
            <div>
              <dt>Archivo</dt>
              <dd>${escapeHtml(item.filename)}</dd>
            </div>
            <div>
              <dt>Motivo técnico</dt>
              <dd>${escapeHtml(technicalReason)}</dd>
            </div>
          </dl>
        </details>
      </div>
    </li>
  `;
}

function renderFailedSection(failed, state) {
  if (!failed || failed.count === 0) {
    return "";
  }

  const countText = failed.count === 1
    ? "1 puntuación requiere atención"
    : `${failed.count} puntuaciones requieren atención`;
  const items = failed.items.slice(0, 5);

  return `
    <section class="attention-section">
      <div class="panel-heading compact">
        <div>
          <h3>Puntuaciones con error</h3>
          <p>${countText}. Consulta el motivo de cada intento.</p>
        </div>
        ${renderStatusBadge({ severity: "warning", icon: "warning", title: "Requieren atención", description: "Estas puntuaciones siguen guardadas localmente." })}
      </div>
      <p class="attention-copy">Los intentos interrumpidos y los rechazos definitivos se conservan sin reenviarse.</p>
      <ul class="queue-list">${items.map((item) => renderFailedItem(item)).join("")}</ul>
    </section>
  `;
}

export function renderQueuePanel(state) {
  const pending = state.data?.queue?.pending;
  const hasSession = Boolean(state.data?.session?.hasSession);

  if (!hasSession) {
    return `
      <section class="panel queue-panel activity-panel activity-panel--locked">
        <div class="panel-heading compact">
          <div>
            <h2>Actividad local</h2>
            <p>Inicia sesión para ver tu actividad local.</p>
          </div>
        </div>
      </section>
    `;
  }

  if (!pending) {
    return `<section class="panel queue-panel"><h2>Puntuaciones pendientes</h2><p class="muted">Cargando cola local...</p></section>`;
  }

  const queue = deriveQueuePresentation(state.data?.queue, state.data?.autoSync, state.data?.session);

  return `
    <section class="panel queue-panel activity-panel">
      <div class="panel-heading compact">
        <div>
          <h2>Actividad local</h2>
          <p>${escapeHtml(queue.description)}</p>
        </div>
        ${renderStatusBadge(queue)}
      </div>
      <button class="tool-button activity-details-button" type="button" data-action="show-activity-details">
        Ver detalles
        <small>Cola activa</small>
      </button>
    </section>
  `;
}

export function getActivitySummary(queue, autoSync = {}) {
  const model = deriveQueuePresentation(queue, autoSync, { hasSession: true });
  const tones = { error: "warning", warning: "pending", progress: "pending", info: "pending", success: "ok", neutral: "locked" };
  return {
    icon: model.icon,
    status: model.title,
    tone: tones[model.severity] || "pending",
    message: model.description,
  };
}

export function renderActivitySummaryCard(state) {
  if (!state.data?.session?.hasSession) {
    return `
      <section class="activity-summary-card activity-summary-card--locked">
        <div class="activity-summary-card__icon" aria-hidden="true">${renderIcon("user", { className: "status-icon icon-slot icon-slot--user" })}</div>
        <div class="activity-summary-card__copy min-w-0">
          <strong>Inicia sesión</strong>
          <p>Inicia sesión para ver tu actividad local.</p>
        </div>
      </section>
    `;
  }

  const summary = getActivitySummary(state.data?.queue, state.data?.autoSync);

  return `
    <section class="activity-summary-card activity-summary-card--${summary.tone}">
      <div class="activity-summary-card__icon" aria-hidden="true">${renderIcon(summary.icon, { className: `status-icon icon-slot icon-slot--${summary.icon}` })}</div>
      <div class="activity-summary-card__copy min-w-0">
        <strong>${escapeHtml(summary.status)}</strong>
        <p>${escapeHtml(summary.message)}</p>
      </div>
      <button class="activity-details-button activity-summary-card__details" type="button" data-action="show-activity-details">
        <span>Ver detalles</span>
        ${renderIcon("chevron-right", { className: "details-chevron", size: "sm" })}
      </button>
    </section>
  `;
}

export function renderActivityDrawer(state) {
  if (!state.data?.session?.hasSession) {
    return `
      <section class="activity-drawer activity-drawer--locked">
        <div class="empty-state">Inicia sesión para ver tu actividad local.</div>
      </section>
    `;
  }

  const pending = state.data?.queue?.pending;
  const failed = state.data?.queue?.failed;
  const sent = state.data?.queue?.sent;
  const totals = state.data?.queue?.totals || { failed: 0, pending: 0, sent: 0 };
  const autoSync = state.data?.autoSync || {};
  const unscored = state.data?.queue?.unscored || [];
  const items = pending?.items?.slice(0, 8) || [];
  const body = items.length > 0
    ? `<ul class="queue-list">${items.map(renderQueueItem).join("")}</ul>`
    : `<div class="empty-state">No hay puntuaciones pendientes.</div>`;

  return `
    <section class="activity-drawer">
      <div class="activity-stats">
        <div><strong>${totals.pending}</strong><span>Pendientes</span></div>
        <div><strong>${totals.sent}</strong><span>Enviadas</span></div>
        <div class="${totals.failed ? "activity-stat--warning" : ""}"><strong>${totals.failed}</strong><span>Puntuaciones con error</span></div>
      </div>
      <div class="activity-details__body">
        <div class="panel-heading compact">
          <div>
            <h3>Puntuaciones pendientes</h3>
            <p>Cola de seguridad · ${pending?.count || 0} guardadas · ${pending?.validCount || 0} válidas</p>
          </div>
        </div>
        ${state.data?.queue?.message ? `<p class="queue-error">${escapeHtml(state.data.queue.message)}</p>` : ""}
        ${state.data?.queue?.historicalPending ? "<p>Hay entregas antiguas pendientes de conciliación. Se conservan sin reenviar.</p>" : ""}
        ${body}
        ${sent?.items?.length ? `<h3>Últimas enviadas</h3><ul class="queue-list">${sent.items.slice(0,5).map(renderQueueItem).join("")}</ul>` : ""}
        ${renderFailedSection(failed, state)}
        ${unscored.length ? `<details>
          <summary>Intentos sin puntuación (${unscored.length})</summary>
          <p>Estos intentos terminaron antes de registrar una puntuación. No hay nada que reenviar.</p>
          <ul class="queue-list">${unscored.map(item => `<li class="queue-item">
            <div><strong>${escapeHtml(item.game)}</strong>
            <p>Sesión del ${escapeHtml(formatDetectedAt(item.session))} · ${escapeHtml(item.description)}</p>
            <small>${escapeHtml(item.reason || "Sin finalizar")}</small></div>
          </li>`).join("")}</ul>
        </details>` : ""}
        <details class="technical-details">
          <summary>Detalles técnicos</summary>
          <dl>
            <div>
              <dt>Auto-sync</dt>
              <dd>${escapeHtml(autoSync.status || "sin estado")}</dd>
            </div>
            <div>
              <dt>Último intento</dt>
              <dd>${escapeHtml(autoSync.lastAttemptAt || "-")}</dd>
            </div>
            <div>
              <dt>Último éxito</dt>
              <dd>${escapeHtml(autoSync.lastSuccessAt || "-")}</dd>
            </div>
            <div>
              <dt>Scope</dt>
              <dd>${escapeHtml(state.data?.scope?.scopedQueueRoot || "sin scope activo")}</dd>
            </div>
            <div>
              <dt>Enviadas leídas</dt>
              <dd>${escapeHtml(String(sent?.count || 0))}</dd>
            </div>
          </dl>
        </details>
      </div>
    </section>
  `;
}
