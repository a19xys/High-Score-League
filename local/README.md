# High Score League local integration

The Electron launcher and local command-line tools live here. See
[Pack Contract v2](docs/pack-contract-2.md) and the [installation and recovery rules](docs/pack-contract-v1-retirement-1.md).

## Contents

- `hsl-local-app/`: Node.js CLI that reads local JSON events, validates them,
  manages the pending/sent/failed queues, signs in with Supabase Auth, and sends
  submissions to the web ingest endpoint.
- `mame-plugin/hsl-score/`: generic MAME Lua capture/runtime core. Game-specific
  adapters such as Space Invaders own memory, score and attempt semantics; a
  protected run writes candidates privately and only the app finalizer may
  promote receipt-backed events into a scoped pending queue.
- `pack.v2.example.json`: current lightweight pack contract example based on
  the Space Invaders reference pack, without ROMs or proprietary assets.
- `examples/` contains sample metadata and a lightweight v2 descriptor.

## Modelo de distribución

The `local/` folder in this repository is development source, not the installed
player app and not a weekly pack. The intended product model is:

```text
High Score League Launcher installed once
+
shared MAME runtime installed once with the app
+
lightweight game/week packs
+
shared persistent userData
```

Final shared MAME runtime blueprint:
[`docs/shared-mame-runtime-blueprint-1.md`](docs/shared-mame-runtime-blueprint-1.md).
Implemented shared MAME runtime notes:
[`docs/shared-mame-runtime-1.md`](docs/shared-mame-runtime-1.md).
Windows packaging foundation:
[`docs/windows-packaging-foundation-1.md`](docs/windows-packaging-foundation-1.md).
Windows assisted installer, configurable directory and shortcut options:
[`docs/windows-installer-experience-1.md`](docs/windows-installer-experience-1.md).
Windows auto-update architecture and release contract:
[`docs/windows-autoupdate-1.md`](docs/windows-autoupdate-1.md).
Current local Competition Integrity closure and frozen WEB handoff contract:
[`docs/local-competition-integrity-closure-1.md`](docs/local-competition-integrity-closure-1.md).
Manual Windows Build → Stage → Publish pipeline and operator checklist:
[`docs/windows-release-pipeline-1.md`](docs/windows-release-pipeline-1.md).

### App instalada

The installed app is the program the player installs once. Conceptually, it is
the High Score League Launcher.

It owns login/account linking, local session, the global pending/sent/failed
queue, logs, preferences, diagnostics, opening/importing packs, launching MAME
from the active pack, and submitting scores to the web endpoint.

The installed app must survive deleting any downloaded pack. Its persistent
data lives in shared user data:

- Windows: `%APPDATA%/High Score League/`, or `%LOCALAPPDATA%/High Score League/`
  when `%APPDATA%` is unavailable.
- GNU/Linux: `$XDG_DATA_HOME/high-score-league/`, or
  `~/.local/share/high-score-league/` when `$XDG_DATA_HOME` is unavailable.
- macOS future/default support:
  `~/Library/Application Support/High Score League/`.

Target persistent layout:

```text
session.json
account.json
events/
  pending/
  sent/
  failed/
logs/
preferences.json
packs/
  recent.json
```

The current MVP prepares these paths but does not create or migrate them
automatically.

### Pack ligero por juego/semana

Final packs should be lightweight. They should not include MAME. The installed
app owns the shared MAME runtime and launches it with resources from the active
pack.

Preferred final pack layout:

```text
HSL_SpaceInvaders_Semana12/
  pack.json
  metadata.json
  competition-manifest.json
  assets/
  manual/
  roms/
  artwork/
  samples/
  cfg/
  scripts/
```

Final pack responsibility:

- `pack.json`: technical/play/competition contract.
- `metadata.json` and `assets/`: local presentation.
- `competition-manifest.json` covers the files required for Protected Competition.
- `roms/`, `artwork/`, `samples/`: resources consumed by shared MAME.
- `manual/`: local player documentation.
- `scripts/` contains the pack capture adapter when declared.

The final app should manage one configured pack directory, for example:

```text
D:/High Score League Packs/
  space-invaders/
  galaga/
  pac-man/
```

Choose a single pack directory and use the library controls to change, open or rescan it.

## Downloadable packs

Only numeric `packVersion: 2` is supported. A rejected folder remains visible for
diagnosis. The launcher leaves its files in place and cannot run it, use its
resources or update it. MAME belongs to the application. Use
[the lightweight example](pack.v2.example.json) to author a local pack.

An older Practice-only v2 like Space Invaders r1 cannot be replaced in place.
Choose another empty library outside the original one and install the published
revision there. A local copy alone does not establish official provenance.
See [revision checks](docs/remote-pack-revision-import-1.md).

The app now stores the shared MAME executable path in
`userData/runtime/mame-runtime.json`. Practice for v2 packs uses that shared
runtime with pack-local resources. Protected Competition uses an isolated
snapshot, controlled plugin and adapter. The finalizer checks the run before
it can create a scoped pending event.

Pack contract notes:
[`docs/pack-contract-2.md`](docs/pack-contract-2.md).

Packs may also include optional presentation files next to `pack.json`:

```text
metadata.json
assets/
```

`metadata.json` is not authority for competition. It can provide title,
subtitle, description, credits, manual/ranking links, and local asset paths for
the launcher UI. `assets/` can hold local `hero`, `logo`, `icon`, and `cover`
images. If metadata or assets are missing or invalid, the app falls back to the
technical pack/game data and keeps the pack playable.

Metadata and assets notes:
[`docs/pack-metadata-assets-1.md`](docs/pack-metadata-assets-1.md).
Pack library locations notes:
[`docs/pack-library-locations-1.md`](docs/pack-library-locations-1.md).
Season membership check notes:
[`docs/season-membership-check-1.md`](docs/season-membership-check-1.md).
Season membership diagnostics notes:
[`docs/season-membership-check-2.md`](docs/season-membership-check-2.md).
Auto-sync queue notes:
[`docs/auto-sync-queue-1.md`](docs/auto-sync-queue-1.md).
Pack readiness notes:
[`docs/pack-readiness-1.md`](docs/pack-readiness-1.md).
Pack directory model notes:
[`docs/pack-directory-model-1.md`](docs/pack-directory-model-1.md).
Pack contract v2 notes:
[`docs/pack-contract-2.md`](docs/pack-contract-2.md).
Shared MAME runtime implementation notes:
[`docs/shared-mame-runtime-1.md`](docs/shared-mame-runtime-1.md).
MAME plugin/adapter loading v2 notes:
[`docs/mame-pack-plugin-loading-2.md`](docs/mame-pack-plugin-loading-2.md).
See [scoped queues and protected capture](docs/scoped-event-staging-readiness-14.md).
Space Invaders pack v2 reference:
[`docs/space-invaders-pack-v2-real-1.md`](docs/space-invaders-pack-v2-real-1.md).
Pack distribution MVP notes:
[`docs/pack-distribution-mvp-1.md`](docs/pack-distribution-mvp-1.md).
Pack library grid notes:
[`docs/pack-library-grid-1.md`](docs/pack-library-grid-1.md).
Account switcher notes:
[`docs/account-switcher-gui-1.md`](docs/account-switcher-gui-1.md).
Remembered sessions notes:
[`docs/account-switcher-gui-2.md`](docs/account-switcher-gui-2.md).
Account menu polish notes:
[`docs/account-menu-polish-1.md`](docs/account-menu-polish-1.md).
Launcher icon system notes:
[`docs/icon-system-1.md`](docs/icon-system-1.md).
Launcher icon visual polish notes:
[`docs/icon-visual-polish-2.md`](docs/icon-visual-polish-2.md).
Hero/logo/list preload notes:
[`docs/hero-logo-list-preload-13.md`](docs/hero-logo-list-preload-13.md).
Launcher shell layout notes:
[`docs/launcher-shell-layout-2.md`](docs/launcher-shell-layout-2.md).
Launcher shell bugfix notes:
[`docs/launcher-shell-bugfix-3.md`](docs/launcher-shell-bugfix-3.md).
Launcher visual foundation notes:
[`docs/launcher-visual-foundation-1.md`](docs/launcher-visual-foundation-1.md).
Library controls sort notes:
[`docs/library-controls-fix-sort-6.md`](docs/library-controls-fix-sort-6.md).
Library micropolish notes:
[`docs/library-micropolish-sort-scroll-7.md`](docs/library-micropolish-sort-scroll-7.md).
Render/state stability audit notes:
[`docs/render-state-stability-audit-12.md`](docs/render-state-stability-audit-12.md).

CLI pack discovery uses the configured path or the development parent folder.
Both use the same validation as the library. A configuration file cannot
supply an executable pack by itself.

## Versioned and local files

Versioned files include source code, examples, tests, documentation, and
`.gitkeep` files for queue folders.

Local files are intentionally ignored by Git:

- `local/hsl-local-app/config.json`
- `local/pack.json`
- `local/hsl-local-app/pack.json`
- `local/hsl-local-app/.hsl-session.json`
- `local/hsl-local-app/logs/`
- `local/hsl-local-app/node_modules/`
- `local/mame-plugin/hsl-score/config.lua`
- generated JSON events under `events/pending`, `events/sent`, and
  `events/failed`
- ROMs, MAME binaries, `cfg/`, `nvram/`, `sta/`, `snap/`, and `inp/`

Do not commit tokens, sessions, real event files, ROMs, MAME binaries, save
states, screenshots, INP files, or local config files.

## Local app setup

From this repository:

```powershell
cd "C:/Users/u/Documents/High Score League/local/hsl-local-app"
npm install
copy config.example.json config.json
```

Edit `config.json` locally. Keep the event paths aligned with this repo layout
or let them resolve to shared user data. In the installed-app model,
`config.json` is global app configuration or development override, not pack
metadata:

```json
{
  "userDataDir": "auto",
  "eventsBaseDir": "userData/events",
  "sessionFile": "userData/session.json",
  "supabaseUrl": "https://TU_PROYECTO.supabase.co",
  "supabaseAnonKey": "TU_SUPABASE_ANON_KEY",
  "defaultComment": "Subida desde app local"
}
```

Set `supabaseUrl` and `supabaseAnonKey` for your environment. Use the Supabase
anon key, never a `service_role` key.

Do not configure `clientVersion` manually. `package.json.version` is the single
product-version authority and the runtime derives submissions and diagnostics
from it.

`hslOrigin` belongs to the launcher. The source is prepared so new packaged
builds resolve the compiled/product-metadata authority
`https://highscoreleague.com`; the currently published `0.3.0` still uses
`https://high-score-league.vercel.app` until a new release is shipped. In a
packaged build, product metadata wins over persisted `config.json` and ignores
`HSL_ORIGIN`. In development, `HSL_ORIGIN` remains the explicit override. A
global `webBaseUrl` is accepted temporarily as a deprecated development alias,
while `pack.webBaseUrl` is audited metadata and never changes the launcher's
remote endpoint. There is no automatic fallback between apex and legacy.
Week identity and relative resources belong to the pack. See
[`docs/global-hsl-origin-1.md`](docs/global-hsl-origin-1.md).

## Local development and QA

Use a separate user data directory and an empty library for QA. Run the tests
from `hsl-local-app` with `npm.cmd test`. The Windows build command
`npm.cmd run dist:win` does not publish. Run `npm.cmd run smoke:packaged`
against an isolated build. Its revision check uses a synthetic previous
managed pack and a local target artifact. A smoke success alone cannot
establish availability on the distribution service.

Local queue safeguards remain in place.

- `submit-all` skips files modified less than 2000ms ago to avoid reading JSON
  while MAME/plugin code may still be writing it;
- `submit <archivo.json>` warns for a very recent file, and if that recent file
  is invalid JSON it stays in `pending` instead of moving to `failed`;
- old invalid JSON is moved to `failed` with a clear reason;
- events move to `sent` only after an accepted upload or accepted duplicate;
- Practice starts with `-noplugins` and cannot create competitive events.

## GUI minima del launcher

The Electron launcher shows the active game, session, library and scoped
activity. Practice and Protected Competition have separate launch paths.
Technical tools provide diagnostics. The launcher can open a valid external
folder without changing `config.json`.

Design document: [`docs/launcher-gui-0.md`](docs/launcher-gui-0.md).
Prototype notes: [`docs/launcher-gui-1.md`](docs/launcher-gui-1.md).
Final UX blueprint:
[`docs/launcher-final-ux-blueprint-1.md`](docs/launcher-final-ux-blueprint-1.md).
Pack opening notes:
[`docs/launcher-pack-open-1.md`](docs/launcher-pack-open-1.md).
Remembered-pack notes:
[`docs/launcher-pack-remember-1.md`](docs/launcher-pack-remember-1.md).
Auth GUI notes:
[`docs/launcher-auth-gui-1.md`](docs/launcher-auth-gui-1.md).
Submission recovery notes:
[`docs/launcher-submission-recovery-1.md`](docs/launcher-submission-recovery-1.md).
Scoped queue notes:
[`docs/account-pack-scoped-queue-1.md`](docs/account-pack-scoped-queue-1.md).
Scoped staging/readiness notes:
[`docs/scoped-event-staging-readiness-14.md`](docs/scoped-event-staging-readiness-14.md).
Pack metadata/assets notes:
[`docs/pack-metadata-assets-1.md`](docs/pack-metadata-assets-1.md).
Pack library locations notes:
[`docs/pack-library-locations-1.md`](docs/pack-library-locations-1.md).
Season membership check notes:
[`docs/season-membership-check-1.md`](docs/season-membership-check-1.md).
Pack readiness notes:
[`docs/pack-readiness-1.md`](docs/pack-readiness-1.md).
Pack directory model notes:
[`docs/pack-directory-model-1.md`](docs/pack-directory-model-1.md).
Pack library grid notes:
[`docs/pack-library-grid-1.md`](docs/pack-library-grid-1.md).
Account switcher notes:
[`docs/account-switcher-gui-1.md`](docs/account-switcher-gui-1.md).
Remembered sessions notes:
[`docs/account-switcher-gui-2.md`](docs/account-switcher-gui-2.md).

Run it from the repository root:

```powershell
npm.cmd --prefix local/hsl-local-app run gui
```

Or from `local/hsl-local-app`:

```powershell
npm run gui
```

The Electron renderer uses a restrictive CSP delivered by `index.html`, an
explicit sandboxed `BrowserWindow`, denied web permissions, and blocked
navigation/new windows. Remote HSL operations remain in main through narrow
preload IPC methods; the renderer has `connect-src 'none'`. See
`local/docs/electron-csp-policy-1.md` and
`local/docs/electron-renderer-security-boundary-1.md` before changing renderer
resources or security preferences.

The GUI supports diagnostics, account management, Practice and Protected
Competition. Credentials stay in the main process. Choose a library root and
import a folder or ZIP, or follow the official link for an authenticated
installation. Only a valid pack may become a remembered playable selection.
Accounts, scoped queues and history live outside the library.


If a submission is moved to `failed`, the GUI treats it as a score that
requires attention, not as deleted data. The queue panel shows `Puntuaciones
con error`, explains that the score is still saved, and lets the player restore
the JSON to `pending` without overwriting existing files.

The GUI now separates the active queue by account and pack under shared
userData:

```text
userData/players/<playerKey>/packs/<packKey>/events/{pending,failed,sent}
```

Competition candidates are private to the run. Only the finalizer can promote
an eligible candidate. The launcher leaves unrelated historical JSON alone.

The GUI also has a basic account switcher. It remembers known accounts in
`userData/accounts/known-accounts.json` using only safe presentation data:
email, user id, initials, optional display name/avatar and timestamps. It does
not store passwords in any account file, and `known-accounts.json` never stores
tokens. The GUI can also keep per-account remembered sessions in
`userData/accounts/sessions/<playerKey>.json`, using the same local trust model
as the active `session.json`, so players can switch accounts without typing a
password while the saved session remains valid. Closing session clears only the
active `session.json`; removing a remembered account removes its quick access
session but does not delete local scores.

Player library and theme preferences use the locally active account from
`known-accounts.json`, independently of temporary remote-session or connectivity state:

```text
userData/players/<playerKey>/preferences/library.json
userData/players/<playerKey>/preferences/theme.json
```

Without a locally active account, library preferences use
`userData/library/preferences.json` and theme uses the collision-safe
`userData/hsl/preferences/theme.json`. View, sort, sort direction and sidebar width are
persistent; filters, focus and scroll are not. See
[`docs/player-preferences-2.md`](docs/player-preferences-2.md).

Library favorites remain scoped to the active authenticated session:

```text
userData/players/<playerKey>/preferences/favorites.json
```

Without a session, the UI does not write favorites. The legacy anonymous compatibility
file remains at `userData/library/favorites.json` and is never copied into accounts
automatically.

Architecture constraints for that GUI:

- do not store session/account data inside a disposable pack;
- do not assume packs live in `Downloads`;
- do not delete pending submissions when a pack is deleted;
- keep persistent data in shared userData;
- use the controlled plugin prepared for each protected run.

If the active pack contains optional `metadata.json` and local files under
`assets/`, the GUI uses them to improve the active pack presentation: title,
subtitle, description, credits, hero/logo/cover/icon. Missing metadata or
images are non-fatal and appear only as technical warnings.

The GUI also has a minimal pack library. `Elegir directorio` stores one pack
directory in shared user data:

```text
userData/libraries/pack-directory.json
```

The launcher scans only direct subfolders with `pack.json`, lists detected
packs, and lets the player activate one with `Usar este pack`. `Cambiar
directorio`, `Abrir directorio` and `Reescanear` operate on that single
directory. This reuses the same activation and remembered-pack flow as `Abrir
pack`. Scanning preserves the files. Import and replacement require a separate user action.

The library now presents detected packs as visual cards instead of a technical
list. Cards use local `metadata.json` assets when available, fall back to an HSL
placeholder when no cover/icon/logo exists, show simple local states
(`Listo`, `Con avisos`, `Requiere atencion`, `No disponible`) and mark the
active pack visually without adding a separate select button. The configured
directory stays compact in the UI; full paths, legacy `locations.json` fallback
and warnings remain in development details.

The library controls are compact in the launcher shell: `Biblioteca` shows the
pack count in a pill, the first row has `Añadir ubicación` or `Cambiar ubicación`
and `Filtros`, and the second row keeps the official views `Portadas`, `Lista`, `Iconos`.
Search, season filters, `ORDENAR` and the local `Todos/Favoritos` toggle live in
the collapsible `Filtros`
card. `ORDENAR` uses a criterion select plus a compact up/down toggle for
direction. `Semanas` keeps season groups; `Alfabético`, `Desarrollador` and
`Año` show a flat list after filtering. The pack list scrolls inside the left
panel with a reserved native scrollbar, and the `Iconos`
view uses fixed-size tiles. Library cards show one placeholder week badge,
and show the selected game details and any installation issues separately.

The current visual rule is proportional by view: `Portadas` keeps a 2/3 cover,
`Lista` is a compact horizontal row, and `Iconos` uses a 1/1 122px tile. The
search placeholder is `Escribe aquí...`, active favorite stars use the circuit
accent instead of the warning color, and the star button is square with rounded
corners.

The library is top-aligned and responsive to the sidebar width. The sidebar can
shrink to `320px`. A shared `340px` library breakpoint moves `Portadas` from two
proportional columns to one column and switches the view buttons to icon-only
mode. `Lista` stays compact, and `Iconos` keeps a fixed 122px 1/1 tile. In dark
mode, visible scrollbars use the circuit accent.
Favorites are editable only with an active session; the legacy
`userData/library/favorites.json` is not used as a normal anonymous profile, and
local activity shows a login prompt instead of an empty synced state when there
is no session.

The pack library detects conventional local assets in `pack/assets/` even when
`metadata.json` does not declare them. `cover.*` is used for `Portadas`,
`icon.*` for `Lista` and `Iconos`, and missing assets keep the HSL initials
fallback. Remote, absolute and traversal paths remain rejected.

Before competition play and pending uploads, the GUI now checks whether the
connected account belongs to the season for the active pack `weekId`. Known
non-members, invalid weeks, missing sessions, and packs without `weekId` block
competition and submission. Practice remains available. Temporary network or
server errors allow competition with a warning, but keep submission disabled
until membership can be verified. `Herramientas de desarrollo > Detalles
tecnicos` shows the safe membership diagnostics: final URL, HTTP status, body
status, body message, checked time, `weekId`, `seasonId`, and technical reason.
It never exposes tokens or the `Authorization` header. The action `Comprobar de
nuevo` recalculates only the active pack membership.

The GUI also summarizes whether the active pack is ready before play. It checks
pack metadata, MAME, ROM, capture/plugin state, local session, scoped queue,
membership and auto-sync state, then shows a player-friendly status for
practice, competition and upload readiness. The global CLI queue is independent
of a pack's run directory. Technical checks never expose secrets.

The final direction is documented as a local pack library and player launcher
in [`docs/launcher-final-ux-blueprint-1.md`](docs/launcher-final-ux-blueprint-1.md).

`LOCAL-LAUNCHER-SHELL-LAYOUT-2` convierte la GUI en un shell de escritorio:
header fijo, biblioteca izquierda con scroll propio, detalle derecho estable,
actividad en drawer, opciones avanzadas en drawer y cuenta compacta en el
header. El minimo de ventana Electron es `1200x780`. No cambia MAME, runtime,
colas, membership, payloads, endpoints ni contratos de pack.

`LOCAL-LAUNCHER-SHELL-BUGFIX-3` corrige el ancho completo del shell/header,
separa backdrop y body de drawers, evita que clicks internos cierren drawers o
menu de cuenta, arregla el scroll de drawers y compacta cards sin assets. No
toca funcionalidad local ni `config.json`.

`LOCAL-LAUNCHER-VISUAL-FOUNDATION-1` limpia la primera capa visual del
launcher: header con slot de icono, sin refresco protagonista, biblioteca con
contador `1 pack`, detalle con chips humanos, botonera `Jugar`/`Practicar`/
`Manual`/`Ranking`, actividad local como subtarjeta y opciones avanzadas fuera
del flujo normal con acceso por `Ctrl+Shift+D`. No toca MAME, runtime, plugin,
colas, membership, endpoints, payloads, RLS ni `config.json`.

## Mega product pass 1

`LOCAL-LAUNCHER-MEGA-PRODUCT-PASS-1` reorganiza la GUI alrededor de biblioteca,
detalle del juego y actividad local. Añade agrupación por temporadas, vistas de
portadas/lista/iconos, búsqueda y filtros locales, manual seguro y fallback de
ranking a `/weeks/<weekId>`.

La competición usa una copia aislada de los recursos, el plugin controlado y
el adaptador. El cierre valida los candidatos antes de crear eventos de la
cuenta y el pack. Se conservan las autoridades de cada pendiente.


- [`docs/mame-pack-plugin-loading-1.md`](docs/mame-pack-plugin-loading-1.md)
- [`docs/mame-pack-plugin-loading-2.md`](docs/mame-pack-plugin-loading-2.md)
- [`docs/launcher-ux-revamp-1.md`](docs/launcher-ux-revamp-1.md)
- [`docs/pack-library-seasons-1.md`](docs/pack-library-seasons-1.md)
- [`docs/pack-library-views-1.md`](docs/pack-library-views-1.md)
- [`docs/manual-viewer-1.md`](docs/manual-viewer-1.md)
- [`docs/activity-details-1.md`](docs/activity-details-1.md)
- [`docs/ranking-viewer-1.md`](docs/ranking-viewer-1.md)
- [`docs/legacy-deprecation-plan.md`](docs/legacy-deprecation-plan.md)

The application owns the runtime and HSL origin. A valid v2 pack supplies
week, game and resource paths. Local settings cannot replace its contract.

Event paths resolve as follows:

1. If `eventsPendingDir`, `eventsSentDir`, and `eventsFailedDir` are explicitly
   configured, those paths are used.
2. Otherwise `eventsBaseDir` is used and `pending`, `sent`, and `failed` are
   derived below it.
3. Otherwise the app uses `userData/events`.

The GUI uses a separate queue for the active account and pack.

```text
userData/players/<playerKey>/packs/<packKey>/events
```

`sessionFile` can also point at user data:

```json
{
  "sessionFile": "userData/session.json"
}
```

Legacy relative session paths such as `.hsl-session.json` still resolve relative
to `hsl-local-app` for compatibility.

## Basic commands

Run these from `local/hsl-local-app`:

```powershell
node app.js scan pending
node app.js scan sent
node app.js scan failed
node app.js login <email>
node app.js auth-status
node app.js submit <archivo.json>
node app.js submit-all
node app.js logout
```

You can also run from the repository root:

```powershell
npm.cmd --prefix local/hsl-local-app run scan
npm.cmd --prefix local/hsl-local-app test
```

`scan` should report `No hay eventos.` when the queue exists but is empty.

## Diagnóstico local

Before launching MAME, run:

```powershell
node app.js diagnose
```

From the repository root:

```powershell
npm.cmd --prefix local/hsl-local-app run diagnose
```

`diagnose` checks the local event folders, MAME executable and working
directory, the configured plugin folder, launcher arguments, and the local
session file without printing access or refresh tokens. It does not run MAME,
connect to Supabase, upload submissions, create folders, or modify local files.
It also prints the effective config source, `pack.json` status, resolved
`userDataDir`, final event paths, and final session file. A missing active pack
is not fatal by itself in the installed-app model.

## Launcher CLI

Use `node app.js practice invaders` with a configured, valid v2 pack, its ROM
and a shared MAME runtime. The launcher passes `-noplugins`. Start Protected
Competition through the GUI so that preflight, isolation and finalization
run together.

## MAME plugin setup

The repo copy lives at:

```text
local/mame-plugin/hsl-score/
```

The launcher prepares a controlled copy and the pack adapter in an isolated
run directory. Never install them into a user's pack or adopt files from
an arbitrary plugin queue. See [the protected capture contract](docs/pack-contract-2.md).

The local app moves successfully submitted events to `events/sent`. Controlled
validation failures move to `events/failed` with a small failure note.

## Game modules

The local app has a small game registry under `hsl-local-app/src/games/`.
For now it declares Space Invaders (`invaders`) and is used by the launcher to
resolve supported ROMs. It does not change JSON validation or the ingest
payload.

These modules are preparation for later phases. In the future they can hold
launcher metadata, competition rules, Game Over detection details, official DIP
settings, and other game-specific checks.

## Declarative game rules

Game modules can now declare future-facing rules for competition and practice
modes. These declarations are metadata only: apart from launcher ROM resolution,
they are not enforced and they do not change the current JSON contract or ingest
payload.

For `invaders`, the metadata marks F12 capture, Game Over detection, DIP rules,
launcher settings, and audit fields as planned or pending. Future phases can
use those declarations for a launcher, hotkeys, Game Over detection, official
DIPs, and save/load/rewind checks.

## Local launcher visual status

The local GUI now has a player-facing first layer for the selected game: a
contained horizontal hero, title/logo/week, human status chips, local metadata,
four primary actions, and a compact activity summary. Technical diagnostics,
runtime paths, scoped queue details, membership internals, readiness checks,
and raw local paths stay in advanced drawers.

See:

```text
local/docs/game-detail-polish-1.md
local/docs/library-cards-1.md
```
