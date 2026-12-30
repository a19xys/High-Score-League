import { escapeHtml } from "./html.js";
import { renderIcon } from "./icon.js";
import { renderLibraryEmptyState } from "./library-empty-state.js";
import { renderPackCard, subtitleForPack, visualAsset } from "./pack-card.js";
import { getLibraryCapabilities } from "../library-capabilities.js";
import {
  deriveLibraryPresentation,
  deriveSupportingActions,
} from "../product-presentation.js";
import {
  comparePacks,
  normalizedYear,
  normalizeSortBy,
  normalizeSortDirection,
  primaryDeveloper,
  sortPacks,
  yearNumber,
} from "../../shared/library-order.mjs";

function normalizeSearch(value) {
  return String(value || "")
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();
}

function searchText(pack) {
  return normalizeSearch([
    pack.title,
    pack.subtitle,
    pack.developer,
    pack.publisher,
    pack.year,
    ...(pack.genre || []),
    pack.rom,
    pack.gameId,
    pack.packId,
    pack.seasonName,
    pack.weekId,
  ].filter(Boolean).join(" "));
}

function matchesStatus(pack, filter) {
  if (filter === "all") return true;
  if (filter === "attention") return pack.status === "error";
  if (filter === "installed") return pack.status !== "missing";
  return pack.status === filter;
}

function favoriteFilterActive(state) {
  return state.libraryFavoriteFilter === "favorites" && Boolean(state.data?.session?.hasSession);
}

export function filterPacks(packs, state) {
  const query = normalizeSearch(state.libraryQuery);
  const favoritesOnly = favoriteFilterActive(state);

  return packs.filter((pack) => {
    const matchesQuery = !query || searchText(pack).includes(query);
    const matchesSeason = state.librarySeason === "all" ||
      (state.librarySeason === "unseasoned" && !pack.seasonId) ||
      pack.seasonId === state.librarySeason;
    const matchesFavorite = !favoritesOnly || Boolean(pack.favorite);

    return matchesQuery && matchesSeason && matchesFavorite && matchesStatus(pack, state.libraryStatus);
  });
}

// Derive labels from the complete library so filtering never renumbers a season.
function seasonOption(name) {
  return name.trim().replace(/^Temporada\s+(?=\S)/i, "") || name;
}

function librarySeasons(packs) {
  const seasons = new Map();
  for (const { seasonId, seasonName } of packs) {
    if (seasonId && !seasons.get(seasonId)) seasons.set(seasonId, seasonName);
  }
  const unnamed = [...seasons.keys()].filter(id => !seasons.get(id));
  unnamed.forEach((id, index) => {
    seasons.set(id, unnamed.length === 1 ? "Temporada sin nombre" : `Temporada sin nombre ${index + 1}`);
  });
  return seasons;
}

function groupMetaForPack(pack, sortBy, seasons) {
  if (sortBy === "year") {
    const year = normalizedYear(pack);

    return {
      id: year ? `year:${year}` : "year:missing",
      title: year || "Sin año",
    };
  }

  if (sortBy === "developer") {
    const developer = primaryDeveloper(pack);

    return {
      id: developer ? `developer:${normalizeSearch(developer)}` : "developer:missing",
      title: developer || "Sin desarrollador",
    };
  }

  return {
    id: pack.seasonId ? `season:${pack.seasonId}` : "unseasoned",
    title: seasons?.get(pack.seasonId) || pack.seasonName || (pack.seasonId ? "Temporada sin nombre" : "Sin temporada"),
  };
}

function shouldGroupPacks(sortBy) {
  return sortBy === "weeks" || sortBy === "year" || sortBy === "developer";
}

function groupPacks(packs, sortBy = "weeks", allPacks = packs) {
  const seasons = sortBy === "weeks" ? librarySeasons(allPacks) : null;
  const groups = new Map();

  for (const pack of packs) {
    const { id, title } = groupMetaForPack(pack, sortBy, seasons);

    if (!groups.has(id)) {
      groups.set(id, {
        id,
        packs: [],
        title,
      });
    }

    groups.get(id).packs.push(pack);
  }

  return [...groups.values()];
}

function renderViewButton(state, view, label, icon, disabled = false) {
  const active = state.libraryView === view;
  const iconName = `view-${icon}`;

  return `
    <button class="view-button ${active ? "view-button--active" : ""}" type="button" data-action="set-library-view" data-view="${view}" aria-label="${label}" title="${disabled ? "Vista no disponible sin packs" : label}" aria-pressed="${active}" aria-disabled="${disabled ? "true" : "false"}" ${disabled ? "disabled" : ""}>
      <span class="library-view-button__icon">${renderIcon(iconName, { className: `library-view-icon icon-slot icon-slot--${icon}` })}</span>
      <span class="library-view-button__label">${label}</span>
    </button>
  `;
}

function sortOption(value, current, label) {
  return `<option value="${value}" ${current === value ? "selected" : ""}>${label}</option>`;
}

function renderSortDirectionButton(sortDirection) {
  const descending = sortDirection === "desc";
  const nextDirection = descending ? "asc" : "desc";
  const label = descending ? "Orden descendente" : "Orden ascendente";
  const icon = descending ? "arrow-down" : "arrow-up";

  return `
    <button class="library-sort-direction-button" type="button" data-action="toggle-library-sort-direction" data-direction="${nextDirection}" aria-label="${label}" title="${label}">
      ${renderIcon(icon, { className: "library-sort-direction-icon", fallback: descending ? "↓" : "↑" })}
    </button>
  `;
}

function renderFavoriteFilterButton(state) {
  const hasSession = Boolean(state.data?.session?.hasSession);
  const active = favoriteFilterActive(state);
  const nextFilter = active ? "all" : "favorites";
  const label = !hasSession
    ? "Inicia sesión para filtrar favoritos"
    : active ? "Mostrar todos" : "Mostrar favoritos";
  const icon = active ? "star-filled" : "star-empty";

  return `
    <button class="library-favorite-filter-button ${active ? "library-favorite-filter-button--active" : ""}" type="button" data-action="toggle-library-favorite-filter" data-filter="${nextFilter}" aria-label="${label}" title="${label}" aria-pressed="${active ? "true" : "false"}" ${hasSession ? "" : "disabled"}>
      ${renderIcon(icon, { className: "library-favorite-filter-icon" })}
    </button>
  `;
}

export function renderLibraryFilters(state, packs) {
  if (!state.libraryFiltersOpen || !getLibraryCapabilities(state).filtersEnabled) {
    return "";
  }

  const seasons = librarySeasons(packs);

  const sortBy = normalizeSortBy(state.librarySortBy);
  const sortDirection = normalizeSortDirection(state.librarySortDirection);

  return `
    <div class="library-filter-card" id="library-filter-card">
      <div class="library-search">
        <span class="sr-only" id="library-search-label">Buscar juegos</span>
        <input type="search" placeholder="Buscar juegos…" data-library-search data-focus-key="library-search" aria-labelledby="library-search-label">
      </div>
      <div class="library-filters">
        <div class="library-filter-field">
          <span id="library-season-label">Temporada</span>
          <select data-library-season aria-labelledby="library-season-label">
            <option value="all" ${state.librarySeason === "all" ? "selected" : ""}>Todas</option>
            ${[...seasons.entries()].map(([id, name]) => `<option value="${escapeHtml(id)}" ${state.librarySeason === id ? "selected" : ""}>${escapeHtml(seasonOption(name))}</option>`).join("")}
            ${packs.some(pack => !pack.seasonId)
              ? `<option value="unseasoned" ${state.librarySeason === "unseasoned" ? "selected" : ""}>Ninguna</option>`
              : ""}
          </select>
        </div>
      </div>
      <div class="library-sort">
        <span class="library-filter-heading">Orden</span>
        <div class="library-sort__controls">
          <select data-library-sort-by aria-label="Criterio de orden">
            ${sortOption("weeks", sortBy, "Semanas")}
            ${sortOption("title", sortBy, "Alfabético")}
            ${sortOption("developer", sortBy, "Desarrollador")}
            ${sortOption("year", sortBy, "Año")}
          </select>
          ${renderSortDirectionButton(sortDirection)}
          ${renderFavoriteFilterButton(state)}
        </div>
      </div>
      <div class="library-matches">
        <output data-match-count aria-live="polite"></output>
        <button type="button" data-action="clear-library-filters">Limpiar filtros</button>
      </div>
    </div>
  `;
}

export function renderLibraryControls(state, packs) {
  const capabilities = getLibraryCapabilities(state);
  const filtersDisabled = !capabilities.filtersEnabled;
  const viewsDisabled = !capabilities.viewsEnabled;
  const filtersOpen = capabilities.filtersEnabled && Boolean(state.libraryFiltersOpen);
  const disabled = state.busy ? "disabled" : "";
  const filterDisabled = filtersDisabled ? "disabled" : "";
  const hasDirectory = Boolean(state.data?.library?.directory?.path);
  const locationLabel = hasDirectory ? "Cambiar ubicación" : "Añadir ubicación";
  const chooseLibrary = deriveSupportingActions(state).chooseLibrary;

  return `
    <div class="library-toolbar">
      <div class="library-control-row library-control-row--primary">
        <button class="library-control-button" type="button" data-action="choose-pack-directory" ${chooseLibrary.available ? disabled : "disabled"} aria-label="${locationLabel}" title="${escapeHtml(chooseLibrary.reason || locationLabel)}" ${!chooseLibrary.available && chooseLibrary.reason ? `aria-describedby="${chooseLibrary.reasonId}" aria-disabled="true"` : ""}>
          ${renderIcon("folder", { className: "library-control-icon" })}
          <span>${locationLabel}</span>
        </button>
        ${!chooseLibrary.available && chooseLibrary.reason ? `<span class="sr-only" id="${chooseLibrary.reasonId}">${escapeHtml(chooseLibrary.reason)}</span>` : ""}
        <button class="library-control-button library-filter-toggle ${filtersOpen ? "library-filter-toggle--open" : ""}" type="button" data-action="toggle-library-filters" aria-label="Filtros" title="${filtersDisabled ? "Filtros no disponibles" : "Filtros"}" aria-expanded="${filtersOpen ? "true" : "false"}" aria-disabled="${filtersDisabled ? "true" : "false"}" aria-controls="library-filter-card" ${filterDisabled}>
          ${renderIcon("filter", { className: "library-control-icon" })}
          <span>Filtros</span>
        </button>
      </div>
      ${renderLibraryFilters(state, packs)}
      <div class="library-views" aria-label="Vista de biblioteca">
        ${renderViewButton(state, "covers", "Portadas", "covers", viewsDisabled)}
        ${renderViewButton(state, "list", "Lista", "list", viewsDisabled)}
        ${renderViewButton(state, "icons", "Iconos", "icons", viewsDisabled)}
      </div>
    </div>
  `;
}

function emptyLibraryPacksModel(key, { action = null, body, title }) {
  return {
    action,
    body,
    key,
    kind: "empty",
    title,
  };
}

function structuralPackDescriptor(pack, view) {
  const asset = visualAsset(pack, view);
  return {
    asset: asset?.url ? { kind: asset.kind, url: asset.url } : null,
    favoriteKey: String(pack.favoriteKey || pack.id || ""),
    id: String(pack.id || ""),
    instanceKey: String(pack.instanceKey || ""),
    subtitle: subtitleForPack(pack),
    editorial: pack.subtitle,
    weekNumber: pack.weekNumber,
    seasonName: pack.seasonName,
    title: pack.title || "Pack local",
  };
}

export function deriveLibraryPacksRenderModel(state) {
  const packs = state.data?.library?.packs || [];
  const directory = state.data?.library?.directory || {};
  const library = deriveLibraryPresentation(state.data?.library, state.data?.selection);

  if (!directory.path) {
    return emptyLibraryPacksModel("directory-missing", {
      action: {
        label: "Elegir directorio",
        type: "choose-pack-directory",
      },
      body: library.description,
      title: library.title,
    });
  }

  if (directory.status === "pack-root") {
    return emptyLibraryPacksModel("pack-root", {
      body: "Has seleccionado la carpeta de un juego. Cambia al directorio que contiene todos tus packs.",
      title: "Ese directorio parece un pack.",
    });
  }

  if (directory.classification === "inside-pack") {
    return emptyLibraryPacksModel("inside-pack", {
      body: "Selecciona la carpeta que contiene todos tus packs.",
      title: "La ubicación forma parte de un pack.",
    });
  }

  if (directory.classification === "unsupported-layout") {
    return emptyLibraryPacksModel("unsupported-layout", {
      body: "Mueve cada pack a una subcarpeta directa de la biblioteca.",
      title: "Los packs están demasiado profundos.",
    });
  }

  if (directory.configured && !directory.available) {
    return emptyLibraryPacksModel("directory-unavailable", {
      body: library.description,
      title: library.title,
    });
  }

  if (packs.length === 0) {
    return emptyLibraryPacksModel("library-empty", {
      body: library.description,
      title: library.title,
    });
  }

  const filtered = filterPacks(packs, state);
  const sorted = sortPacks(filtered, state);
  const sortBy = normalizeSortBy(state.librarySortBy);

  if (filtered.length === 0) {
    if (favoriteFilterActive(state)) {
      return emptyLibraryPacksModel("favorites-empty", {
        body: "Marca algún pack como favorito.",
        title: "No hay favoritos todavía.",
      });
    }

    return emptyLibraryPacksModel("filters-empty", {
      body: "Prueba otra búsqueda o temporada.",
      title: "No hay packs que coincidan con los filtros.",
    });
  }

  const grouped = shouldGroupPacks(sortBy);
  const sourceGroups = grouped
    ? groupPacks(sorted, sortBy, packs)
    : [{ id: "all", packs: sorted, title: null }];

  return {
    grouped,
    seasonHeadings: sortBy === "weeks",
    groups: sourceGroups.map((group) => ({
      id: group.id,
      packs: group.packs,
      structuralPacks: group.packs.map((pack) => structuralPackDescriptor(pack, state.libraryView)),
      title: group.title,
    })),
    kind: "cards",
    view: state.libraryView,
  };
}

export function libraryPacksTopologyKey(model) {
  if (model.kind === "empty") {
    return JSON.stringify({
      action: model.action,
      body: model.body,
      key: model.key,
      kind: model.kind,
      title: model.title,
    });
  }

  return JSON.stringify({
    grouped: model.grouped,
    seasonHeadings: model.seasonHeadings,
    groups: model.groups.map((group) => ({
      id: group.id,
      packs: group.structuralPacks,
      title: group.title,
    })),
    kind: model.kind,
    view: model.view,
  });
}

function renderLibraryPacksContent(state, model = deriveLibraryPacksRenderModel(state)) {
  if (model.kind === "empty") {
    return renderLibraryEmptyState({
      action: model.action,
      body: model.body,
      state,
      title: model.title,
    });
  }

  if (!model.grouped) {
    return `
      <div class="library-pack-grid library-pack-grid--${escapeHtml(model.view)}">
        ${model.groups[0].packs.map((pack) => renderPackCard(pack, state, model.view)).join("")}
      </div>
    `;
  }

  return model.groups.map((group) => `
    <section class="season-group">
      <div class="season-group__heading">
        <h3>${escapeHtml(group.title)}</h3>
        <span>${group.packs.length} ${group.packs.length === 1 ? "pack" : "packs"}</span>
      </div>
      <div class="library-pack-grid library-pack-grid--${escapeHtml(model.view)}">
        ${group.packs.map((pack) => renderPackCard(pack, state, model.view)).join("")}
      </div>
    </section>
  `).join("");
}

export function renderLibraryPacks(state, model = deriveLibraryPacksRenderModel(state)) {
  return renderLibraryPacksContent(state, model);
}

function renderLibraryCount(data) {
  const count = data?.library?.totals?.packs || 0;

  return `${count} ${count === 1 ? "pack" : "packs"}`;
}

export function renderLibraryHeading(state) {
  const data = state.data;
  const rescanning = state.busy && state.busyLabel === "Reescaneando";
  const actions = deriveSupportingActions(state);
  const openFolder = actions.openLibraryFolder;
  const rescan = actions.rescanLibrary;

  return `
      <div class="panel-heading compact">
        <div class="library-title-row">
          <h2 class="library-heading-title">
            <button type="button" class="library-title-button" data-action="open-pack-directory"
              aria-label="Biblioteca · Abrir carpeta de packs" title="${escapeHtml(openFolder.reason || "Abrir carpeta de packs")}"
              ${!openFolder.available && openFolder.reason ? `aria-describedby="${openFolder.reasonId}"` : ""} ${!openFolder.available ? "disabled" : ""}>
              ${renderIcon("library", { className: "library-heading-icon library-title-icon" })}
              <span>Biblioteca</span>
            </button>
          </h2>
          <div class="library-heading-actions">
            <button type="button" class="library-heading-button" data-action="import-pack" aria-label="Importar pack" title="Importar pack" ${actions.importPack.available ? "" : "disabled"}>
              ${renderIcon("add", { className: "library-heading-icon" })}
            </button>
            <button class="library-heading-button library-refresh-button ${rescanning ? "library-heading-button--spinning" : ""}" type="button" data-action="rescan-pack-directory" ${rescan.available ? "" : "disabled"} aria-label="Reescanear biblioteca" title="${escapeHtml(rescan.reason || "Reescanear biblioteca")}" aria-busy="${rescanning ? "true" : "false"}" ${!rescan.available && rescan.reason ? `aria-describedby="${rescan.reasonId}" aria-disabled="true"` : ""}>
              ${renderIcon("refresh", { className: "library-heading-icon library-refresh-icon" })}
            </button>
          </div>
          ${!openFolder.available && openFolder.reason ? `<span class="sr-only" id="${openFolder.reasonId}">${escapeHtml(openFolder.reason)}</span>` : ""}
          ${!rescan.available && rescan.reason ? `<span class="sr-only" id="${rescan.reasonId}">${escapeHtml(rescan.reason)}</span>` : ""}
          <span class="library-count-pill">${escapeHtml(renderLibraryCount(data))}</span>
        </div>
      </div>
  `;
}

export function renderLibraryPanel(state) {
  const data = state.data;

  if (!data) {
    return state.initialLoadError
      ? `<section class="panel library-panel library-panel--recoverable"><div class="library-empty"><h2>Biblioteca local</h2><p>${escapeHtml(state.initialLoadError)}</p><button class="tool-button" type="button" data-action="refresh">Reintentar</button></div></section>`
      : `<section class="panel library-panel skeleton-panel"></section>`;
  }

  const packs = data.library?.packs || [];

  return `
    <section class="panel library-panel">
      <div class="render-region-contents" data-render-region="library-heading">${renderLibraryHeading(state)}</div>
      <div class="render-region-contents" data-render-region="library-controls">${renderLibraryControls(state, packs)}</div>
      <div class="library-section library-section--packs" data-render-region="library-packs" data-preserve-scroll="library-packs">
        ${renderLibraryPacks(state)}
      </div>
    </section>
  `;
}

export const libraryPanelTestApi = {
  comparePacks,
  favoriteFilterActive,
  filterPacks,
  groupMetaForPack,
  groupPacks,
  normalizedYear,
  normalizeSearch,
  normalizeSortBy,
  normalizeSortDirection,
  primaryDeveloper,
  searchText,
  shouldGroupPacks,
  sortPacks,
  yearNumber,
};
