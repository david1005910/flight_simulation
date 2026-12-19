// Map3D Studio 데스크톱 앱(Electron): 앱 안에서 server.mjs를 켜고, 그 주소를 창으로 연다.
// - API 키는 설치 파일에 넣지 않는다. 사용자 설정 폴더의 .env를 읽는다(메뉴 → "API 키 설정(.env) 열기").
// - 포트는 5173을 먼저 쓴다(네이버·구글 키에 등록한 http://localhost:5173 그대로 쓰도록). 쓰는 중이면 빈 포트.
const { app, BrowserWindow, Menu, shell, dialog, session } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const net = require('node:net');
const http = require('node:http');
const { pathToFileURL } = require('node:url');

const APP_ROOT = path.join(__dirname, '..');
let port = 5173;
let win = null;

/** 이 컴퓨터에서 쓸 수 있는 포트인지 */
function portFree(p) {
  return new Promise((res) => {
    const s = net.createServer();
    s.once('error', () => res(false));
    s.once('listening', () => s.close(() => res(true)));
    s.listen(p); // 모든 주소(IPv4·IPv6)로 확인 — 다른 서버가 ::(IPv6)에서 쓰고 있어도 잡아낸다
  });
}
function freePort() {
  return new Promise((res) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => res(p)); });
  });
}
/** 서버가 응답할 때까지 기다린다 */
function waitServer(p, tries = 60) {
  return new Promise((res, rej) => {
    const once = (n) => {
      http.get({ host: '127.0.0.1', port: p, path: '/api/status', timeout: 1000 }, (r) => { r.resume(); res(); })
        .on('error', () => (n > 0 ? setTimeout(() => once(n - 1), 250) : rej(new Error('서버가 켜지지 않았습니다'))));
    };
    once(tries);
  });
}

function userEnvFile() { return path.join(app.getPath('userData'), '.env'); }
/** 처음 켤 때 사용자 설정 폴더에 .env 틀(.env.example)을 만들어 둔다 */
function ensureEnvFile() {
  const f = userEnvFile();
  if (!fs.existsSync(f)) {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    const example = path.join(APP_ROOT, '.env.example');
    fs.writeFileSync(f, fs.existsSync(example) ? fs.readFileSync(example, 'utf8') : '');
  }
  return f;
}

async function startServer() {
  port = (await portFree(5173)) ? 5173 : await freePort();
  process.env.PORT = String(port);
  process.env.MAP3D_HOST = '127.0.0.1';
  process.env.MAP3D_ENV_FILE = ensureEnvFile();
  process.env.MAP3D_DATA_DIR = path.join(app.getPath('userData'), 'data');
  await import(pathToFileURL(path.join(APP_ROOT, 'server.mjs')).href);
  await waitServer(port);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1440, height: 900, minWidth: 900, minHeight: 600,
    title: 'Map3D Studio', backgroundColor: '#1c2726',
    icon: path.join(APP_ROOT, 'icons', 'icon.png'),
    webPreferences: { contextIsolation: true, sandbox: true },
  });
  // 앱 밖 주소(외부 지도 링크 등)는 기본 브라우저로
  const local = (u) => u.startsWith(`http://localhost:${port}/`) || u.startsWith(`http://127.0.0.1:${port}/`);
  win.webContents.setWindowOpenHandler(({ url }) => { if (!local(url)) shell.openExternal(url); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, url) => { if (!local(url)) { e.preventDefault(); shell.openExternal(url); } });
  win.loadURL(`http://localhost:${port}/`);
  // 점검용: MAP3D_SNAPSHOT=파일경로 로 켜면 몇 초 뒤 앱 창 화면만 저장하고 끝낸다
  if (process.env.MAP3D_SNAPSHOT) {
    win.webContents.once('did-finish-load', () => setTimeout(async () => {
      const img = await win.webContents.capturePage();
      fs.writeFileSync(process.env.MAP3D_SNAPSHOT, img.toPNG());
      app.exit(0);
    }, Number(process.env.MAP3D_SNAPSHOT_WAIT || 9000)));
  }
  if (port !== 5173) {
    win.webContents.once('did-finish-load', () => dialog.showMessageBox(win, {
      type: 'info', title: 'Map3D Studio',
      message: `5173 포트를 다른 프로그램이 쓰고 있어 ${port} 포트로 열었습니다.`,
      detail: '네이버·구글 지도 키에 http://localhost:5173 만 등록돼 있으면 지도가 열리지 않을 수 있습니다. 다른 프로그램을 끄고 다시 실행해 주세요.',
    }));
  }
}

function buildMenu() {
  const openEnv = async () => {
    const f = ensureEnvFile();
    const err = await shell.openPath(f);
    if (err) shell.showItemInFolder(f);
    dialog.showMessageBox(win, {
      type: 'info', title: 'API 키 설정',
      message: 'API 키 파일(.env)을 열었습니다.',
      detail: `키를 넣고 저장한 뒤 앱을 다시 실행하면 적용됩니다.\n\n${f}`,
    });
  };
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac ? [{ role: 'appMenu' }] : []),
    {
      label: '파일',
      submenu: [
        { label: 'API 키 설정(.env) 열기…', click: openEnv },
        { label: '설정 폴더 열기', click: () => shell.openPath(app.getPath('userData')) },
        { type: 'separator' },
        { label: '다시 실행(키 적용)', click: () => { app.relaunch(); app.exit(0); } },
        ...(isMac ? [] : [{ type: 'separator' }, { role: 'quit', label: '끝내기' }]),
      ],
    },
    { role: 'editMenu', label: '편집' },
    {
      label: '보기',
      submenu: [
        { role: 'reload', label: '새로고침' },
        { role: 'togglefullscreen', label: '전체화면' },
        { type: 'separator' },
        { role: 'resetZoom', label: '실제 크기' }, { role: 'zoomIn', label: '확대' }, { role: 'zoomOut', label: '축소' },
        { type: 'separator' },
        { role: 'toggleDevTools', label: '개발자 도구' },
      ],
    },
    { role: 'windowMenu', label: '창' },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// 한 번만 실행(두 번째 실행은 이미 열린 창을 앞으로)
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(async () => {
    // 내 위치(위치 서비스)·전체화면 권한은 앱 화면에만 허용
    session.defaultSession.setPermissionRequestHandler((wc, perm, cb, d) => {
      const ok = ['geolocation', 'fullscreen', 'clipboard-sanitized-write'].includes(perm) && (d.requestingUrl || '').startsWith(`http://localhost:${port}/`);
      cb(ok);
    });
    buildMenu();
    try {
      await startServer();
    } catch (e) {
      dialog.showErrorBox('Map3D Studio', `서버를 켜지 못했습니다: ${e.message}`);
      app.quit();
      return;
    }
    createWindow();
    app.on('activate', () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); });
  });
  app.on('window-all-closed', () => { if (process.platform !== 'darwin') app.quit(); });
}
