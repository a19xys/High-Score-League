const STATUS_PRESENTATIONS = Object.freeze({
  clean: Object.freeze({
    className: "week-status--warning",
    signalTone: "warning",
    label: "REINSTALAR",
    title: "Para competir, vuelve a instalar el juego en una biblioteca nueva o vacía. Esta copia se conservará.",
  }),
  update: Object.freeze({
    className: "week-status--warning",
    signalTone: "warning",
    label: "ACTUALIZAR",
    title: "Puedes practicar. Actualiza el pack para competir.",
  }),
  active: Object.freeze({
    className: "week-status--ready",
    signalTone: "success",
    label: "ACTIVA",
    title: "La semana competitiva está activa.",
  }),
  closed: Object.freeze({
    className: "week-status--closed",
    signalTone: "warning",
    label: "CERRADA",
    title: "La semana competitiva está cerrada.",
  }),
  error: Object.freeze({
    className: "week-status--error",
    signalTone: "error",
    label: "ATENCIÓN",
    title: "Este pack está incompleto o no es válido.",
  }),
  inactive: Object.freeze({
    className: "week-status--warning",
    signalTone: "warning",
    label: "INACTIVA",
    title: "La semana competitiva todavía no está activa.",
  }),
  unlinked: Object.freeze({
    className: "week-status--warning",
    signalTone: "warning",
    label: "SIN VINCULAR",
    title: "El pack no está vinculado a una semana pública.",
  }),
  unknown: Object.freeze({
    className: "week-status--unknown",
    signalTone: "neutral",
    label: "SIN DATOS",
    title: "Todavía no se ha confirmado el estado de la semana.",
  }),
});

export const LIBRARY_PACK_STATUS_CLASSES = Object.freeze(
  [...new Set(Object.values(STATUS_PRESENTATIONS).map((presentation) => presentation.className))],
);

export const LIBRARY_PACK_STATUS_TONES = Object.freeze(
  [...new Set(Object.values(STATUS_PRESENTATIONS).map((presentation) => presentation.signalTone))],
);

export function deriveLibraryPackStatus(pack = {}) {
  if (pack.status === "error") return STATUS_PRESENTATIONS.error;
  if (pack.requiresCleanInstall) return STATUS_PRESENTATIONS.clean;
  if (pack.revisionStatus === "outdated") return STATUS_PRESENTATIONS.update;
  const state = pack.weekCapability?.publicState || (pack.weekId ? "unknown" : "unlinked");
  return STATUS_PRESENTATIONS[state] || STATUS_PRESENTATIONS.unknown;
}
