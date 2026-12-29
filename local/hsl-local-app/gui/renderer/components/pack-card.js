import { escapeHtml } from "./html.js";
import { renderIcon } from "./icon.js";
import { deriveLibraryPackStatus } from "./library-pack-status.js";
import { renderStatusBeacon } from "./status-primitives.js";

function getInitials(title) {
  const words = String(title || "HSL")
    .split(/[^a-z0-9]+/i)
    .filter(Boolean)
    .slice(0, 2);
  const initials = words.map((word) => word[0]?.toUpperCase()).join("");

  return initials || "HSL";
}

function isActivePack(pack, data = {}) {
  return Boolean(
    pack?.instanceKey &&
    data.selection?.activeInstanceKey &&
    pack.instanceKey === data.selection.activeInstanceKey
  );
}

export function subtitleForPack(pack) {
  const season = pack.seasonName || null;
  const week = pack.weekNumber ? `Semana ${pack.weekNumber}` : null;

  return [season, week].filter(Boolean).join(" · ") || pack.subtitle || "Pack local";
}

export function visualAsset(pack, view) {
  if (view === "covers") {
    return pack.cover
      ? { ...pack.cover, kind: "cover" }
      : pack.icon ? { ...pack.icon, kind: "icon" } : null;
  }

  return pack.icon
    ? { ...pack.icon, kind: "icon" }
    : pack.cover ? { ...pack.cover, kind: "cover-fallback" } : null;
}

function renderPackVisual(pack, view) {
  const asset = visualAsset(pack, view);

  if (asset?.url) {
    return `
      <div class="pack-card__media pack-card__media--${escapeHtml(asset.kind)} has-asset" data-asset-container>
        <div class="pack-card__asset-fallback" aria-hidden="true">
          <span>HSL</span>
          <strong>${escapeHtml(getInitials(pack.title))}</strong>
        </div>
        <img class="pack-card__art" src="${escapeHtml(asset.url)}" alt="" hidden
          data-visual-asset data-asset-scope="library" data-asset-kind="${escapeHtml(asset.kind)}"
          data-asset-url="${escapeHtml(asset.url)}" data-asset-selection="${escapeHtml(pack.instanceKey || "")}"
          data-asset-generation="library" data-asset-status="pending">
      </div>
    `;
  }

  return `
    <div class="pack-card__media pack-card__placeholder" aria-hidden="true">
      <span>HSL</span>
      <strong>${escapeHtml(getInitials(pack.title))}</strong>
    </div>
  `;
}

function renderFavorite(pack, disabled, hasSession) {
  const favorite = Boolean(pack.favorite);
  const blocked = !hasSession || pack.favoriteDisabled || pack.duplicatePackId;
  const label = !hasSession
    ? "Inicia sesión para marcar favoritos"
    : blocked ? "Favorito no disponible para este juego"
    : favorite ? "Quitar de favoritos" : "Marcar como favorito";

  return `
    <button class="favorite-slot ${favorite ? "favorite-slot--active" : ""} ${blocked ? "favorite-slot--locked" : ""}" type="button" data-action="toggle-library-favorite" data-pack-key="${escapeHtml(pack.favoriteKey || pack.id)}" title="${label}" aria-label="${label}" aria-pressed="${favorite ? "true" : "false"}" ${disabled || blocked ? "disabled" : ""}>
      ${renderIcon(favorite ? "star-filled" : "star-empty", { className: "favorite-icon", size: "sm" })}
    </button>
  `;
}

function renderBadges(pack, view) {
  const meta = deriveLibraryPackStatus(pack);

  if (view === "icons") {
    return `
      <div class="pack-card__status pack-card__status--dot" data-pack-status title="${escapeHtml(meta.title)}">
        ${renderStatusBeacon(meta.signalTone, { className: "pack-card__status-dot", label: meta.label, statusHook: true, variant: "pack" })}
      </div>
    `;
  }

  return `
    <div class="pack-card__status" data-pack-status title="${escapeHtml(meta.title)}">
      <span class="badge week-status-badge ${meta.className}" data-pack-status-label>${escapeHtml(meta.label)}</span>
    </div>
  `;
}

function renderMetadata(pack, view) {
  if (view !== "covers") {
    return "";
  }

  const details = [
    pack.developer || pack.publisher,
    pack.year ? String(pack.year) : null,
    ...(pack.genre || []).slice(0, 1),
  ].filter(Boolean);

  return details.length ? `<p class="pack-card__metadata">${escapeHtml(details.join(" · "))}</p>` : "";
}

export function renderPackCard(pack, state, view = "covers") {
  const active = isActivePack(pack, state.data);
  const pending = state.pendingLibraryPackId === pack.id;
  const busyBlocksLibrarySelection = state.busy && !state.libraryActivationInProgress;
  const unavailable = busyBlocksLibrarySelection || pack.status === "missing";
  const busyAttribute = pending ? `aria-busy="true" ` : "";
  const selectable = !active && !unavailable;
  const cardClass = `pack-card pack-card--${view}${active ? " pack-card--active" : ""}${pending ? " pack-card--pending" : ""}`;
  const subtitle = subtitleForPack(pack);
  const week = pack.weekNumber ? `Semana ${pack.weekNumber}` : null;
  const compact = week && state.librarySortBy === "weeks" && pack.seasonName;
  const editorial = pack.subtitle && ![subtitle, week, pack.seasonName].includes(pack.subtitle) ? pack.subtitle : "";
  const context = [pack.title || "Pack local", subtitle, editorial].filter(Boolean).join(" · ");
  const status = deriveLibraryPackStatus(pack);

  return `
    <article class="${cardClass}" data-instance-key="${escapeHtml(pack.instanceKey || "")}" data-library-pack-id="${escapeHtml(pack.id || "")}" data-selected="${active ? "true" : "false"}" aria-current="${active ? "true" : "false"}" data-context="${escapeHtml(context)}" title="${escapeHtml(context + " · " + status.title)}" ${busyAttribute}${active ? 'tabindex="-1"' : ""}>
      <button type="button" class="pack-card__select" aria-label="${escapeHtml(context + " · " + status.label)}"
        ${selectable ? `data-action="use-library-pack" data-pack-id="${escapeHtml(pack.id)}"` : "disabled"}></button>
      ${renderFavorite(pack, state.busy, Boolean(state.data?.session?.hasSession))}
      ${renderBadges(pack, view)}
      ${renderPackVisual(pack, view)}
      <div class="pack-card__body">
        <div class="pack-card__text">
          <h3>${escapeHtml(pack.title || "Pack local")}</h3>
          <p class="pack-card__subtitle">
            ${renderIcon("calendar", { className: "status-icon pack-card__subtitle-icon text-companion-icon" })}
            <span class="pack-card__subtitle-text">${escapeHtml(compact ? week : subtitle)}</span>
            ${!compact && week && pack.seasonName && view !== "icons"
              ? `<span class="pack-card__measure" aria-hidden="true" data-week="${escapeHtml(week)}">${escapeHtml(subtitle)}</span>` : ""}
          </p>
          ${renderMetadata(pack, view)}
        </div>
      </div>
    </article>
  `;
}

export const packCardTestApi = {
  getInitials,
  isActivePack,
  statusMeta: deriveLibraryPackStatus,
  subtitleForPack,
  visualAsset,
};
