const PACK_IMPORT_BLOCKS = Object.freeze({
  "clean-install-required": ["Se necesita una instalación limpia", "Esta copia no admite actualización automática. Instala la revisión publicada en una biblioteca nueva o vacía. Se conservará la instalación anterior."],
  "unsupported-pack-version": ["Actualiza este juego", "Para poder jugar, descarga el pack más reciente desde la web de High Score League."],
  "revision-unknown": ["Revisión sin confirmar", "No se ha podido confirmar la revisión publicada. Vuelve a intentarlo más tarde."],
});

import { escapeHtml } from "./html.js";
import { renderIcon } from "./icon.js";

function renderDialogButton(button) {
  const action = button.action ? `data-action="${escapeHtml(button.action)}"` : "";
  const icon = button.icon
    ? renderIcon(button.icon, { className: "app-dialog__button-icon", size: "sm" })
    : "";
  const variant = button.variant || "secondary";
  const autofocus = button.autofocus ? "data-dialog-initial-focus" : "";

  return `
    <button class="app-dialog__button app-dialog__button--${escapeHtml(variant)}" type="button" ${action} ${autofocus}>
      ${icon}
      <span>${escapeHtml(button.label)}</span>
    </button>
  `;
}

function renderImportPackDialog() {
  const titleId = "app-dialog-import-pack-title";
  const descriptionId = "app-dialog-import-pack-description";
  const buttons = [
    { action: "import-pack-zip", autofocus: true, icon: "zip", label: "Archivo ZIP", variant: "primary" },
    { action: "import-pack-folder", icon: "folder", label: "Carpeta", variant: "primary" },
    { action: "close-dialog", label: "Cancelar", variant: "secondary" },
  ];

  return `
    <div class="app-dialog-layer" data-dialog-backdrop>
      <section class="app-dialog app-dialog--import-pack" role="dialog" aria-modal="true" aria-labelledby="${titleId}" aria-describedby="${descriptionId}" data-dialog>
        <div class="app-dialog__header">
          <p class="eyebrow">Importar pack</p>
          <h2 id="${titleId}">¿Qué quieres importar?</h2>
          <p id="${descriptionId}">Elige el tipo de pack. Después, podrás escoger su ruta desde el explorador de archivos.</p>
        </div>
        <div class="app-dialog__actions app-dialog__actions--import-pack">
          ${buttons.map(renderDialogButton).join("")}
        </div>
      </section>
    </div>
  `;
}

function renderForgetAccountDialog(dialog) {
  const titleId = "app-dialog-forget-account-title";
  const descriptionId = "app-dialog-forget-account-description";
  const logout = dialog.type === "logout";
  const accountLabel = dialog.email ? ` (${dialog.email})` : "";
  const buttons = [
    { action: "close-dialog", autofocus: true, label: "Cancelar", variant: "secondary" },
    { action: logout ? "confirm-logout" : "confirm-forget-account", label: logout ? "Cerrar sesión" : "Olvidar cuenta", variant: "primary" },
  ];

  return `
    <div class="app-dialog-layer" data-dialog-backdrop>
      <section class="app-dialog app-dialog--forget-account" role="dialog" aria-modal="true" aria-labelledby="${titleId}" aria-describedby="${descriptionId}" data-dialog>
        <div class="app-dialog__header">
          <p class="eyebrow">Cuenta recordada</p>
          <h2 id="${titleId}">${logout ? "¿Cerrar sesión?" : "¿Olvidar esta cuenta?"}</h2>
          <p id="${descriptionId}">Se quitará la cuenta${escapeHtml(accountLabel)} y su sesión guardada de este dispositivo. ${logout ? "Volverás al launcher sin sesión." : dialog.wasActive ? "Si hay otra sesión disponible, se activará automáticamente." : ""} Se conservarán tus puntuaciones y partidas pendientes.</p>
        </div>
        <div class="app-dialog__actions app-dialog__actions--forget-account">
          ${buttons.map(renderDialogButton).join("")}
        </div>
      </section>
    </div>
  `;
}

function rejectedLocationCopy(classification) {
  const copies = {
    "pack-root": {
      description: "Has elegido la carpeta de un juego. La Biblioteca necesita la carpeta que contiene los packs. La Biblioteca anterior se mantiene.",
      title: "Has elegido la carpeta de un pack",
    },
    "inside-pack": {
      description: "Estás dentro de un pack. Elige la carpeta que contiene los packs. La Biblioteca anterior se mantiene.",
      title: "Esta carpeta forma parte de un pack",
    },
    "unsupported-layout": {
      description: "Cada pack debe ser hijo directo de la Biblioteca. No se cargarán packs profundos ni se cambiará la Biblioteca anterior.",
      title: "Los packs están demasiado profundos",
    },
    missing: {
      description: "No se encuentra la carpeta elegida. La Biblioteca anterior se mantiene.",
      title: "No se encuentra esta carpeta",
    },
    inaccessible: {
      description: "No se puede acceder a la carpeta elegida. Comprueba sus permisos o el acceso a la unidad. La Biblioteca anterior se mantiene.",
      title: "No se puede acceder a esta carpeta",
    },
    "invalid-file": {
      description: "La ubicación elegida no es una carpeta. La Biblioteca anterior se mantiene.",
      title: "Elige una carpeta",
    },
  };
  return copies[classification] || copies.inaccessible;
}

function renderLibraryLocationDialog(dialog) {
  const titleId = "app-dialog-library-location-title";
  const descriptionId = "app-dialog-library-location-description";
  const currentRootUnavailable = dialog.issue === "current-root-unavailable";
  const currentRootMissing = dialog.classification === "missing";
  const copy = currentRootUnavailable
    ? {
      description: currentRootMissing
        ? "La Biblioteca recordada no se encuentra. Puedes reintentar la misma ubicación o elegir otra sin olvidar la actual al cancelar."
        : "No se puede acceder a la Biblioteca recordada. Puedes reintentar o elegir otra carpeta sin olvidar la actual al cancelar.",
      title: currentRootMissing ? "No se encuentra la Biblioteca" : "No se puede acceder a la Biblioteca",
    }
    : rejectedLocationCopy(dialog.classification);
  const buttons = [
    { action: "detect-library-location", autofocus: true, icon: "refresh", label: "Detectar packs", variant: "primary" },
    { action: "choose-library-location", icon: "folder", label: "Cambiar carpeta", variant: "secondary" },
  ];

  return `
    <div class="app-dialog-layer" data-dialog-backdrop>
      <section class="app-dialog app-dialog--pack-directory app-dialog--library-location" role="dialog" aria-modal="true" aria-labelledby="${titleId}" aria-describedby="${descriptionId}" data-dialog data-library-location-issue="${escapeHtml(dialog.issue || "rejected-candidate")}">
        <div class="app-dialog__header">
          <p class="eyebrow">Ubicación de Biblioteca</p>
          <h2 id="${titleId}">${copy.title}</h2>
          <p id="${descriptionId}">${copy.description}</p>
          ${dialog.feedback ? `<p class="app-dialog__feedback" role="status">${escapeHtml(dialog.feedback)}</p>` : ""}
        </div>
        <div class="app-dialog__actions app-dialog__actions--pack-directory app-dialog__actions--library-root">
          ${buttons.map(renderDialogButton).join("")}
        </div>
      </section>
    </div>
  `;
}

function renderWindowsUpdateDialog(state) {
  const titleId = "app-dialog-windows-update-title";
  const descriptionId = "app-dialog-windows-update-description";
  const buttons = [
    { action: "decline-windows-update", autofocus: true, label: "Más tarde", variant: "secondary" },
    { action: "accept-windows-update", label: "Actualizar ahora", variant: "primary" },
  ];

  return `
    <div class="app-dialog-layer" data-dialog-backdrop>
      <section class="app-dialog app-dialog--windows-update app-dialog--update-offer" role="dialog" aria-modal="true" aria-labelledby="${titleId}" aria-describedby="${descriptionId} update-versions" data-dialog>
        <div class="app-dialog__header">
          <div class="update-symbol">${renderIcon("download", { size: "lg", loading: "eager" })}</div>
          <h2 id="${titleId}">Actualización disponible</h2>
          <p id="${descriptionId}">Hay una nueva versión de High Score League Launcher.</p>
          <div class="update-versions" id="update-versions">
            <div>Versión actual<strong>v${escapeHtml(state.windowsUpdate.currentVersion)}</strong></div>
            ${renderIcon("arrow-right", { size: "sm" })}
            <div>Nueva versión<strong>v${escapeHtml(state.activeDialog.version)}</strong></div>
          </div>
        </div>
        <div class="app-dialog__actions app-dialog__actions--windows-update">
          ${buttons.map(renderDialogButton).join("")}
        </div>
      </section>
    </div>
  `;
}

function renderWindowsUpdateErrorDialog() {
  const titleId = "app-dialog-windows-update-error-title";
  const descriptionId = "app-dialog-windows-update-error-description";
  return `
    <div class="app-dialog-layer" data-dialog-backdrop>
      <section class="app-dialog app-dialog--windows-update" role="dialog" aria-modal="true" aria-labelledby="${titleId}" aria-describedby="${descriptionId}" data-dialog>
        <div class="app-dialog__header">
          <p class="eyebrow">Actualización</p>
          <h2 id="${titleId}">No se pudo completar la actualización</h2>
          <p id="${descriptionId}">Puedes seguir jugando y volver a intentarlo desde la barra inferior.</p>
        </div>
        <div class="app-dialog__actions app-dialog__actions--windows-update">
          ${renderDialogButton({ action: "close-dialog", autofocus: true, label: "Cerrar", variant: "secondary" })}
          ${renderDialogButton({ action: "accept-windows-update", label: "Reintentar", variant: "primary" })}
        </div>
      </section>
    </div>
  `;
}

function renderPackDeepLinkDialog(dialog) {
  const titleId = "app-dialog-pack-deeplink-title";
  const descriptionId = "app-dialog-pack-deeplink-description";
  let eyebrow = "Importar pack";
  let title = "Importar pack";
  let description = "¿Quieres añadir este pack a tu biblioteca?";
  let buttons = [
    { action: "cancel-pack-deeplink", autofocus: true, label: "Cancelar", variant: "secondary" },
    { action: "accept-pack-deeplink", label: "Añadir pack", variant: "primary" },
  ];

  if (Object.hasOwn(PACK_IMPORT_BLOCKS, dialog.status)) {
    eyebrow = "Biblioteca";
    [title, description] = PACK_IMPORT_BLOCKS[dialog.status];
    buttons = [{ action: "cancel-pack-deeplink", autofocus: true, label: "Aceptar", variant: "primary" }];
  } else if (dialog.status === "already-current") {
    eyebrow = "Biblioteca";
    title = "Pack actualizado";
    description = "Este pack ya está actualizado.";
    buttons = [{ action: "cancel-pack-deeplink", autofocus: true, label: "Aceptar", variant: "primary" }];
  } else if (dialog.status === "update-available") {
    const gameTitle = dialog.title || "este juego";
    eyebrow = "Actualización disponible";
    title = `Hay una nueva versión de ${gameTitle}.`;
    description = "Para competir debes actualizarla.";
    buttons = [
      { action: "cancel-pack-deeplink", autofocus: true, label: "Cancelar", variant: "secondary" },
      { action: "accept-pack-deeplink", label: "Actualizar", variant: "primary" },
    ];
  } else if (dialog.status === "current-unverified") {
    eyebrow = "Verificar pack";
    title = "Verifica este pack";
    description = "Verifica los archivos del juego para poder competir.";
    buttons = [
      { action: "cancel-pack-deeplink", autofocus: true, label: "Cancelar", variant: "secondary" },
      { action: "accept-pack-deeplink", label: "Verificar / Actualizar", variant: "primary" },
    ];
  } else if (dialog.status === "revision-conflict") {
    eyebrow = "Biblioteca";
    title = "Conflicto de revisiones";
    description = "Hay varias copias, una instalación sin verificar o una actualización pendiente. Conserva los archivos y revisa la biblioteca.";
    buttons = [{ action: "cancel-pack-deeplink", autofocus: true, label: "Aceptar", variant: "primary" }];
  } else if (dialog.status === "target-not-current") {
    eyebrow = "Actualización disponible";
    title = "Hay una versión más reciente disponible";
    description = "Vuelve a abrir el enlace actual desde High Score League.";
    buttons = [{ action: "cancel-pack-deeplink", autofocus: true, label: "Aceptar", variant: "primary" }];
  } else if (!dialog.libraryReady) {
    eyebrow = "Biblioteca";
    title = "Configura tu biblioteca";
    description = "Elige dónde quieres guardar los packs antes de continuar.";
    buttons = [
      { action: "cancel-pack-deeplink", autofocus: true, label: "Cancelar", variant: "secondary" },
      { action: "choose-pack-deeplink-library", icon: "folder", label: "Elegir carpeta", variant: "primary" },
    ];
  }

  return `
    <div class="app-dialog-layer" data-dialog-backdrop>
      <section class="app-dialog app-dialog--pack-deeplink" role="dialog" aria-modal="true" aria-labelledby="${titleId}" aria-describedby="${descriptionId}" data-dialog>
        <div class="app-dialog__header">
          <p class="eyebrow">${escapeHtml(eyebrow)}</p>
          <h2 id="${titleId}">${escapeHtml(title)}</h2>
          <p id="${descriptionId}">${escapeHtml(description)}</p>
        </div>
        <div class="app-dialog__actions app-dialog__actions--pack-deeplink">
          ${buttons.map(renderDialogButton).join("")}
        </div>
      </section>
    </div>
  `;
}

function renderPackDeepLinkResultDialog(dialog) {
  const copies = {
    ...PACK_IMPORT_BLOCKS,
    "verification-pending": ["Pack instalado sin verificar", "Vuelve a abrir el enlace oficial para verificarlo antes de competir."],
    "already-current": ["Pack actualizado", "Este pack ya está actualizado."],
    "already-installed": ["Pack ya instalado", "Este pack ya está en tu biblioteca."],
    cancelled: ["Importación cancelada", "No se ha instalado nada."],
    "download-integrity-failed": ["No se pudo verificar el pack", "No se pudo verificar el pack descargado. No se ha instalado nada."],
    imported: ["Pack añadido", "El pack se ha añadido a tu biblioteca."],
    "installation-conflict": ["Conflicto de instalación", "El pack es válido, pero su carpeta entra en conflicto con otra instalación."],
    "invalid-pack": ["Pack no válido", "El archivo descargado no es un pack válido. No se ha instalado nada."],
    offline: ["Sin conexión", "Necesitas conexión a Internet para importar este pack."],
    "operation-busy": ["Actualización en espera", "Cierra MAME o espera a que termine la otra operación para actualizar."],
    "pack-unavailable": ["Pack no disponible", "Este pack no está disponible para importar ahora."],
    "remote-error": ["No se pudo importar", "No se pudo preparar este pack para importarlo ahora."],
    "requires-login": ["Inicia sesión", "Inicia sesión en el launcher para importar este pack."],
    "revision-conflict": ["Conflicto de revisiones", "Hay varias revisiones locales de esta familia. Revísalas antes de actualizar."],
    "target-not-current": ["Actualización disponible", "Hay una versión más reciente disponible."],
    "unexpected-pack-id": ["Pack incorrecto", "El archivo recibido no corresponde al pack solicitado. No se ha instalado nada."],
    "updated": ["Pack actualizado", "El juego se ha actualizado."],
    "verified": ["Pack verificado", "Este pack se ha verificado desde High Score League."],
  };
  const [title, description] = copies[dialog.status] || copies["remote-error"];
  const titleId = "app-dialog-pack-deeplink-result-title";
  const descriptionId = "app-dialog-pack-deeplink-result-description";
  return `
    <div class="app-dialog-layer" data-dialog-backdrop>
      <section class="app-dialog app-dialog--pack-deeplink-result" role="dialog" aria-modal="true" aria-labelledby="${titleId}" aria-describedby="${descriptionId}" data-dialog>
        <div class="app-dialog__header">
          <p class="eyebrow">Importar pack</p>
          <h2 id="${titleId}">${escapeHtml(title)}</h2>
          <p id="${descriptionId}">${escapeHtml(description)}</p>
        </div>
        <div class="app-dialog__actions app-dialog__actions--pack-deeplink-result">
          ${renderDialogButton({ action: "close-dialog", autofocus: true, label: "Aceptar", variant: "primary" })}
        </div>
      </section>
    </div>
  `;
}

export function gameFailureDialog(action, result) {
  if (!["play", "practice"].includes(action) || result?.ok !== false || result.reason === "pack-update-required") return null;
  const mode = action === "play" ? "la competición" : "la práctica";
  const messages = {
    CLIENT_VERSION: "La liga todavía no admite esta versión del launcher. Comprueba si hay una actualización o inténtalo más tarde.",
    PROFILE: "La liga no admite esta combinación de juego y versión del launcher. Comprueba si hay actualizaciones.",
    NOT_ELIGIBLE: "La liga no ha autorizado esta partida. Revisa tu participación y la semana seleccionada.",
    AUTH: "Vuelve a iniciar sesión para competir.",
    "session-requires-login": "Vuelve a iniciar sesión para competir.",
    "session-missing": "Inicia sesión para competir.",
    "not-member": "Necesitas participar en esta temporada para competir.",
    "membership-not-confirmed": "No se pudo confirmar tu participación. Espera unos segundos y vuelve a intentarlo.",
    "competition-context-changed": "El juego, la cuenta o la conexión han cambiado. Vuelve a intentarlo.",
    "pack-currentness-unknown": "No se pudo verificar la revisión del juego. Comprueba la conexión e inténtalo de nuevo.",
    "pack-operation-busy": "Espera a que termine la operación en curso y vuelve a intentarlo.",
  };
  const key = result.authorizationCode || result.reason;
  const message = Object.hasOwn(messages, key) ? messages[key] : result.mameSpawned
    ? "El juego se ha cerrado de forma inesperada. Consulta las herramientas de diagnóstico para revisar lo ocurrido."
    : action === "play"
      ? "No se ha podido preparar la partida. Comprueba la conexión y vuelve a intentarlo. Si se repite, consulta las herramientas de diagnóstico."
      : "Comprueba los archivos del juego y vuelve a intentarlo. Puedes consultar los detalles en las herramientas de diagnóstico.";
  return { type: "game-failure", title: result.mameSpawned ? "Se interrumpió " + mode : "No se pudo iniciar " + mode, message };
}

export function renderAppDialog(state) {
  if (state?.activeDialog?.type === "game-failure") {
    const { title, message } = state.activeDialog;
    return `<div class="app-dialog-layer" data-dialog-backdrop>
      <section class="app-dialog" role="alertdialog" aria-modal="true" aria-labelledby="game-error-title" aria-describedby="game-error-description" data-dialog>
        <div class="app-dialog__header">
          <h2 id="game-error-title">${escapeHtml(title)}</h2>
          <p id="game-error-description">${escapeHtml(message)}</p>
        </div>
        <div class="app-dialog__actions">
          ${renderDialogButton({ action: "close-dialog", autofocus: true, label: "Aceptar", variant: "primary" })}
        </div>
      </section>
    </div>`;
  }
  if (state?.activeDialog?.type === "pack-deeplink") {
    return renderPackDeepLinkDialog(state.activeDialog);
  }

  if (state?.activeDialog?.type === "pack-deeplink-result") {
    return renderPackDeepLinkResultDialog(state.activeDialog);
  }

  if (state?.activeDialog?.type === "windows-update") {
    return renderWindowsUpdateDialog(state);
  }

  if (state?.activeDialog?.type === "windows-update-error") {
    return renderWindowsUpdateErrorDialog();
  }

  if (["forget-account", "logout"].includes(state?.activeDialog?.type)) {
    return renderForgetAccountDialog(state.activeDialog);
  }

  if (state?.activeDialog?.type === "library-location") {
    return renderLibraryLocationDialog(state.activeDialog);
  }

  if (state?.activeDialog?.type === "import-pack") {
    return renderImportPackDialog();
  }

  return "";
}
