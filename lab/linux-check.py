"""Validación privada de la aplicación actual en un escritorio x86-64, sin red ni instalación."""
import datetime, json, os, platform, shutil, signal, socket, subprocess, sys
from pathlib import Path
from extraer import BASE, verify, extract, require


def run(manual):
    verify()
    if sys.argv[1:] == ['--verify']:
        return
    require(sys.platform == 'linux' and platform.machine() == 'x86_64', 'Se requiere GNU/Linux x86-64')
    require(os.geteuid() != 0 and (os.getenv('DISPLAY') or os.getenv('WAYLAND_DISPLAY')), 'Usa una sesión gráfica sin sudo')
    require(shutil.disk_usage(BASE).free > 3*1024**3, 'Reserva 3 GiB de espacio libre')
    for port in (36643, 56644):
        for addr in ('127.0.0.1', '::1'):
            try:
                conn = socket.create_connection((addr, port), timeout=1)
            except OSError:
                continue
            conn.close()
            raise RuntimeError(f'Puerto ocupado {addr} {port}')
    require(';' not in str(BASE) and not (BASE/'App').exists(), 'Usa una ruta sin punto y coma que distinga mayúsculas')
    os.umask(0o077)
    root = BASE / ('ensayo ñ ' + datetime.datetime.now().strftime('%Y%m%d-%H%M%S-%f'))
    root.mkdir()
    print(root, flush=True)
    env = {k:v for k,v in os.environ.items() if not k.startswith(('HSL_', 'SUPABASE_', 'NEXT_PUBLIC_', 'LAB_', 'NODE_', 'ELECTRON_', 'PG'))}
    if not env.get('XAUTHORITY') and (Path.home()/'.Xauthority').is_file():
        env['XAUTHORITY'] = str(Path.home()/'.Xauthority')
    home = root/'home'
    home.mkdir()
    env.update(HOME=str(home), XDG_CONFIG_HOME=str(home/'config'), XDG_CACHE_HOME=str(home/'cache'),
               XDG_DATA_HOME=str(home/'data'), HSL_USER_DATA_DIR=str(root/'perfil'))

    def check(title, args, limit=90, extra=None):
        print(title, flush=True)
        log = root/(title+'.log')
        with log.open('xb') as out:
            p = subprocess.Popen(args, cwd=root, env={**env, **(extra or {})}, stdout=out,
                                 stderr=subprocess.STDOUT, start_new_session=True)
            try:
                code = p.wait(timeout=limit)
            except BaseException:
                if p.poll() is None:
                    os.killpg(p.pid, signal.SIGKILL)
                p.wait()
                raise
        require(code == 0, 'Revisar ' + str(log))
        return log.read_text('utf-8', errors='replace')

    extract(root)
    node = root/'node'
    electron = root/'electron/high-score-league-qa'
    (root/'electron/electron').rename(electron)
    res = root/'electron/resources'
    game = res/'mame/0.287'
    game.parent.mkdir()
    (root/'runtime').rename(game)
    shutil.copyfile(BASE/'COPYING', game/'COPYING')
    for d in ('artwork', 'bgfx'):
        shutil.copytree(BASE/d, game/d)
    shutil.copytree(BASE/'hsl', res/'hsl')
    for exe in (node, electron, game/'mame'):
        require(os.access(exe, os.X_OK), 'Falta permiso de ejecución en '+str(exe))
        require('not found' not in check('ldd-'+exe.name, ['ldd',exe]), 'Dependencias pendientes de '+exe.name)
    require('v24.22.3' in check('node', [node,'-v']), 'Node')
    require('0.287' in check('mame', [game/'mame','-version']), 'MAME')
    test = [node,BASE/'linux-native.cjs',root]
    check('preparacion',test+['stage'])
    report = root/'arranque.json'
    receipt = json.loads((BASE/'pac-receipt.json').read_text('utf-8'))
    check('electron',[electron,'--user-data-dir='+str(root/'electron-qa')],extra={
        'HSL_PACKAGED_SMOKE_FILE':str(report),
        'HSL_PACK_REVISION_QA_ARTIFACT':str(BASE/'pacman-lab.hslpack.zip'),
        'HSL_PACK_REVISION_QA_SIZE':str(receipt['artifactSizeBytes']),
        'HSL_PACK_REVISION_QA_SHA256':receipt['artifactSha256'],
        'HSL_PACK_REVISION_QA_MANIFEST_SHA256':receipt['competitionManifestSha256'],
        'HSL_PACK_REVISION_QA_PACK_ID':receipt['packId']})
    r = json.loads(report.read_text('utf-8'))
    require(r['isPackaged'] and r['phase']=='renderer-ready' and r['version']=='0.3.2' and
            r['effectiveHslOrigin']=='http://localhost:36643' and r['userDataIsolation']['overrideActive'] and
            r['packagedIntegrityQa']['appPathContainsAsar'] and r['packagedIntegrityQa']['sqlite'] and
            r['packagedIntegrityQa']['revisionQa']['ok'], 'Arranque incompleto. Revisar arranque.json')
    if manual:
        print('Una partida por juego. 5, 1, flechas y Ctrl izquierdo para disparar. Espera la demostración y sal con Esc.',flush=True)
    result = check('partidas', test+['manual' if manual else 'auto'], 2500 if manual else 450)
    print(result, flush=True)
    print('Validación local terminada. Sin autenticación, envío ni clasificación remota.')


if __name__ == '__main__':
    require(sys.argv[1:] in ([], ['--verify'], ['--manual']), 'Usa --verify, --manual o ningún argumento')
    run('--manual' in sys.argv)
