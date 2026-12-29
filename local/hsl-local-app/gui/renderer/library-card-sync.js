import { renderIcon } from "./components/icon.js";
import {
  deriveLibraryPackStatus,
  LIBRARY_PACK_STATUS_CLASSES,
  LIBRARY_PACK_STATUS_TONES,
} from "./components/library-pack-status.js";

function isActivePack(pack, state) {
  return Boolean(
    pack?.instanceKey &&
    state.data?.selection?.activeInstanceKey &&
    pack.instanceKey === state.data.selection.activeInstanceKey
  );
}

export function deriveLibraryPackInteraction(pack, state) {
  const active = isActivePack(pack, state);
  const pending = state.pendingLibraryPackId === pack.id;
  const unavailable = (state.busy && !state.libraryActivationInProgress) || pack.status === "missing";
  const favoriteDisabled = Boolean(
    state.busy ||
    !state.data?.session?.hasSession ||
    pack.favoriteDisabled ||
    pack.duplicatePackId
  );

  return { active, favoriteDisabled, pending, unavailable };
}

function setOptionalAttribute(element, name, value) {
  if (value === null) element.removeAttribute(name);
  else element.setAttribute(name, value);
}

function syncLibraryPackFavorite(card, pack, state, interaction) {
  const favorite = card.querySelector('[data-action="toggle-library-favorite"]');
  if (!favorite) return;
  const active = Boolean(pack.favorite);
  const blocked = !state.data?.session?.hasSession || pack.favoriteDisabled || pack.duplicatePackId;
  const label = !state.data?.session?.hasSession
    ? "Inicia sesión para marcar favoritos"
    : blocked ? "Favorito no disponible para este juego"
    : active ? "Quitar de favoritos" : "Marcar como favorito";
  favorite.disabled = interaction.favoriteDisabled;
  favorite.classList.toggle("favorite-slot--active", active);
  favorite.classList.toggle("favorite-slot--locked", Boolean(blocked));
  favorite.classList.toggle("favorite-slot--pending", Boolean(pack.favoritePending));
  favorite.setAttribute("aria-label", label);
  favorite.setAttribute("aria-pressed", active ? "true" : "false");
  favorite.setAttribute("title", label);
  const iconName = active ? "star-filled" : "star-empty";
  if (favorite.querySelector(".ui-icon")?.dataset.icon !== iconName) {
    favorite.innerHTML = renderIcon(iconName, { className: "favorite-icon", size: "sm" });
  }
}

function syncLibraryPackStatus(card, pack) {
  const container = card.querySelector("[data-pack-status]");
  if (!container) return;
  const presentation = deriveLibraryPackStatus(pack);
  container.setAttribute("title", presentation.title);

  const label = container.querySelector("[data-pack-status-label]");
  if (label) {
    for (const className of LIBRARY_PACK_STATUS_CLASSES) label.classList.remove(className);
    label.classList.add(presentation.className);
    label.textContent = presentation.label;
  }

  const beacon = container.querySelector("[data-pack-status-beacon]");
  if (beacon) {
    for (const tone of LIBRARY_PACK_STATUS_TONES) {
      beacon.classList.remove(`status-beacon--${tone}`);
    }
    beacon.classList.add(`status-beacon--${presentation.signalTone}`);
    beacon.setAttribute("aria-label", presentation.label);
  }
}

export function syncLibraryPackCardState(card, pack, state) {
  const interaction = deriveLibraryPackInteraction(pack, state);

  card.classList.toggle("pack-card--active", interaction.active);
  card.classList.toggle("pack-card--pending", interaction.pending);
  card.dataset.selected = interaction.active ? "true" : "false";
  card.setAttribute("aria-current", interaction.active ? "true" : "false");
  setOptionalAttribute(card, "aria-busy", interaction.pending ? "true" : null);

  const select = card.querySelector(".pack-card__select");
  if (select) {
    const status = deriveLibraryPackStatus(pack);
    const enabled = !interaction.active && !interaction.unavailable;
    const wasFocused = card.ownerDocument?.activeElement === select;
    select.disabled = !enabled;
    if (interaction.active) {
      card.setAttribute("tabindex", "-1");
      if (wasFocused) card.focus({ preventScroll: true });
    } else card.removeAttribute("tabindex");
    setOptionalAttribute(select, "data-action", enabled ? "use-library-pack" : null);
    setOptionalAttribute(select, "data-pack-id", enabled ? String(pack.id || "") : null);
    select.setAttribute("aria-label", card.dataset.context + " · " + status.label);
    card.title = card.dataset.context + " · " + status.title;
  }

  syncLibraryPackFavorite(card, pack, state, interaction);
  syncLibraryPackStatus(card, pack);
  return interaction;
}

export function syncLibraryPackRegionState(region, state, model) {
  if (!region || model?.kind !== "cards") {
    return { ok: false, reason: "not-card-list", synchronized: 0 };
  }

  const expectedPacks = model.groups.flatMap((group) => group.packs);
  const cards = [...region.querySelectorAll(".pack-card[data-instance-key]")];
  const exactTopology = cards.length === expectedPacks.length && cards.every(
    (card, index) => String(card.dataset.instanceKey || "") === String(expectedPacks[index].instanceKey || ""),
  );
  if (!exactTopology) {
    return { ok: false, reason: "dom-topology-mismatch", synchronized: 0 };
  }

  cards.forEach((card, index) => syncLibraryPackCardState(card, expectedPacks[index], state));
  return { ok: true, reason: null, synchronized: cards.length };
}
