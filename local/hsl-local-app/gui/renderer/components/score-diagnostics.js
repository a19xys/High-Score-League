import { escapeHtml } from "./html.js";
import { scoreSummary } from "../player-scores.js";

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

export function renderScoreDiagnostics(state) {
  const { queue, autoSync, session } = state.data || {};
  if (!session?.hasSession || session.requiresLogin) return "";
  const { rows, details, unscored, archiveStatus } = scoreSummary(state, true);
  return `
    <details class="technical-details score-archive" data-preserve-open="score-diagnostics">
      <summary>Detalles técnicos de sincronización</summary>
      <dl>
        <div><dt>Estado</dt><dd>${escapeHtml(autoSync?.status || "Sin datos")}</dd></div>
        <div><dt>Último intento</dt><dd>${escapeHtml(autoSync?.lastAttemptAt || "—")}</dd></div>
        <div><dt>Último éxito</dt><dd>${escapeHtml(autoSync?.lastSuccessAt || "—")}</dd></div>
        ${queue?.message ? `<div><dt>Diagnóstico</dt><dd>${escapeHtml(queue.message)}</dd></div>` : ""}
        ${archiveStatus === "error" ? "<div><dt>Archivo</dt><dd>No se pudo leer</dd></div>" : ""}
        ${[...rows, ...unscored, ...details].map(row => `
          <div><dt>Partida</dt><dd>${escapeHtml(row.title)} · ${escapeHtml(row.score ?? "—")} · ${escapeHtml(row.date || "—")}</dd></div>
          ${technicalRow(row)}`).join("")}
      </dl>
    </details>
  `;
}
