const { app, BrowserWindow, Menu, shell, protocol, net } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const LOCAL_WWW = path.join(__dirname, 'www');
const DIST_DESKTOP_WWW = path.resolve(__dirname, '..', 'dist', 'desktop');
const WWW_DIR = fs.existsSync(LOCAL_WWW)
  ? LOCAL_WWW
  : fs.existsSync(DIST_DESKTOP_WWW)
    ? DIST_DESKTOP_WWW
    : path.resolve(__dirname, '..', 'www');
const LOCAL_ICON_PNG = path.join(__dirname, 'assets', 'jsi-logo.png');
const ROOT_ICON_PNG = path.resolve(__dirname, '..', 'assets', 'jsi-logo.png');
const LOCAL_ICON_JPG = path.join(__dirname, 'assets', 'jsi-logo.jpg');
const ROOT_ICON_JPG = path.resolve(__dirname, '..', 'assets', 'jsi-logo.jpg');
const ICON_PATH = [LOCAL_ICON_PNG, ROOT_ICON_PNG, LOCAL_ICON_JPG, ROOT_ICON_JPG].find((p) => fs.existsSync(p)) || ROOT_ICON_JPG;
const APP_SCHEME = 'app';
const APP_HOST = 'jsi';

// Register privileged scheme before app ready so ES modules & localStorage work seamlessly
protocol.registerSchemesAsPrivileged([
  {
    scheme: APP_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true
    }
  }
]);

function createMenu(win) {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac
      ? [{
          label: app.name,
          submenu: [
            { role: 'about' },
            { type: 'separator' },
            { role: 'services' },
            { type: 'separator' },
            { role: 'hide' },
            { role: 'hideOthers' },
            { role: 'unhide' },
            { type: 'separator' },
            { role: 'quit' }
          ]
        }]
      : []),
    {
      label: 'File',
      submenu: [
        {
          label: 'Sync Now (OneDrive / Auto Sync)',
          accelerator: 'CmdOrCtrl+Shift+S',
          click: () => win.webContents.executeJavaScript("window.dispatchEvent(new Event('jsi:sync-now'))").catch(() => {})
        },
        {
          label: 'Print Field Sheet / Sketch',
          accelerator: 'CmdOrCtrl+P',
          click: () => win.webContents.print()
        },
        { type: 'separator' },
        isMac ? { role: 'close' } : { role: 'quit' }
      ]
    },
    {
      label: 'Edit',
      submenu: [
        { role: 'undo' },
        { role: 'redo' },
        { type: 'separator' },
        { role: 'cut' },
        { role: 'copy' },
        { role: 'paste' },
        { role: 'selectAll' }
      ]
    },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' }
      ]
    },
    {
      label: 'Window',
      submenu: [
        { role: 'minimize' },
        { role: 'zoom' },
        ...(isMac ? [{ type: 'separator' }, { role: 'front' }] : [{ role: 'close' }])
      ]
    }
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function isAllowedDitfaUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return host === 'ditfa.com' || host.endsWith('.ditfa.com');
  } catch {
    return false;
  }
}

function createWindow() {
  const win = new BrowserWindow({
    width: 1320,
    height: 860,
    minWidth: 760,
    minHeight: 560,
    title: 'JSI FieldOps — Johnstons Surveying Inc',
    icon: ICON_PATH,
    backgroundColor: '#FFFFFF',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webviewTag: true
    }
  });

  // Restrict embedded <webview> tags strictly to Ditfa AI with hardened webPreferences
  win.webContents.on('will-attach-webview', (event, webPreferences, params) => {
    delete webPreferences.preload;
    webPreferences.nodeIntegration = false;
    webPreferences.contextIsolation = true;
    webPreferences.sandbox = true;
    if (!isAllowedDitfaUrl(params.src)) {
      event.preventDefault();
    }
  });

  // Open external links from the main app shell in default system browser
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('http://') || url.startsWith('https://')) {
      shell.openExternal(url);
      return { action: 'deny' };
    }
    return { action: 'allow' };
  });

  win.loadURL(`${APP_SCHEME}://${APP_HOST}/index.html`);
  createMenu(win);
}

// Keep Ditfa OAuth / sign-in popups inside the desktop app using the same persistent session
app.on('web-contents-created', (_event, contents) => {
  if (contents.getType() === 'webview') {
    contents.setWindowOpenHandler(({ url }) => {
      if (url.startsWith('https://')) {
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            width: 560,
            height: 700,
            title: 'Ditfa AI Sign In — JSI FieldOps',
            autoHideMenuBar: true,
            webPreferences: {
              partition: 'persist:ditfa',
              contextIsolation: true,
              nodeIntegration: false,
              sandbox: true
            }
          }
        };
      }
      return { action: 'deny' };
    });
  }
});

app.setName('JSI FieldOps');

app.whenReady().then(() => {
  protocol.handle(APP_SCHEME, (request) => {
    const reqUrl = new URL(request.url);
    const relPath = decodeURIComponent(reqUrl.pathname === '/' ? '/index.html' : reqUrl.pathname);
    const safePath = path.normalize(path.join(WWW_DIR, relPath));
    // Guard against path traversal outside www/
    if (!safePath.startsWith(WWW_DIR)) {
      return new Response('Forbidden', { status: 403 });
    }
    const resolved = fs.existsSync(safePath) && fs.statSync(safePath).isFile()
      ? safePath
      : path.join(WWW_DIR, 'index.html');
    return net.fetch(pathToFileURL(resolved).toString());
  });

  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
