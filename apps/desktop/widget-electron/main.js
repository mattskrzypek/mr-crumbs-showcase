'use strict';

const path = require('node:path');
const { app, BrowserWindow, session, shell } = require('electron');

const DEFAULT_WIDGET_URL =
  'https://your-host.your-tailnet.ts.net/widget?transparent=1';
const WIDGET_URL = process.env.MR_CRUMBS_WIDGET_URL || DEFAULT_WIDGET_URL;
const DEFAULT_TAILNET_ORIGIN = 'https://your-host.your-tailnet.ts.net';
const ICON_PATH = '/path/to/mr-crumbs/apps/web/public/icons/crumbs-icon.svg';

app.commandLine.appendSwitch('enable-transparent-visuals');

function parseOrigin(urlString) {
  try {
    return new URL(urlString).origin;
  } catch {
    return null;
  }
}

const allowedOrigins = new Set([DEFAULT_TAILNET_ORIGIN]);
const configuredOrigin = parseOrigin(WIDGET_URL);
if (configuredOrigin) {
  allowedOrigins.add(configuredOrigin);
}

function isAllowedOrigin(urlString) {
  const origin = parseOrigin(urlString);
  return Boolean(origin && allowedOrigins.has(origin));
}

function isWidgetUrl(urlString) {
  try {
    const parsed = new URL(urlString);
    return (
      allowedOrigins.has(parsed.origin) &&
      (parsed.pathname === '/widget' || parsed.pathname.startsWith('/widget/'))
    );
  } catch {
    return false;
  }
}

function openExternalSafe(urlString) {
  try {
    const parsed = new URL(urlString);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      void shell.openExternal(parsed.toString());
    }
  } catch {
    // Ignore malformed external URLs
  }
}

let mainWindow = null;

function createWindow() {
  const win = new BrowserWindow({
    width: 440,
    height: 820,
    minWidth: 360,
    minHeight: 560,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    hasShadow: false,
    title: 'Mr. Crumbs',
    icon: path.resolve(ICON_PATH),
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  // Open target="_blank" links in the default browser
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternalSafe(url);
    return { action: 'deny' };
  });

  // Keep the widget locked to /widget; open any other navigation externally
  win.webContents.on('will-navigate', (event, url) => {
    if (!isWidgetUrl(url)) {
      event.preventDefault();
      openExternalSafe(url);
    }
  });

  let retryTimer = null;
  win.webContents.on('did-fail-load', (_event, errorCode, _desc, _url, isMainFrame) => {
    if (!isMainFrame || errorCode === -3 || win.isDestroyed()) return;
    if (retryTimer) clearTimeout(retryTimer);
    retryTimer = setTimeout(() => {
      if (!win.isDestroyed()) {
        void win.loadURL(WIDGET_URL);
      }
    }, 2500);
  });

  win.on('closed', () => {
    if (retryTimer) {
      clearTimeout(retryTimer);
      retryTimer = null;
    }
    if (mainWindow === win) {
      mainWindow = null;
    }
  });

  void win.loadURL(WIDGET_URL);
  return win;
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();

if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) {
        mainWindow.restore();
      }
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    const defaultSession = session.defaultSession;

    // Auto-grant microphone/media permissions ONLY for Matt's Tailnet/configured widget origin
    defaultSession.setPermissionRequestHandler(
      (webContents, permission, callback, details) => {
        const requestingUrl =
          (details && details.requestingUrl) ||
          (webContents && webContents.getURL()) ||
          '';
        if (permission === 'media' && isAllowedOrigin(requestingUrl)) {
          callback(true);
          return;
        }
        callback(false);
      },
    );

    defaultSession.setPermissionCheckHandler(
      (webContents, permission, requestingOrigin) => {
        const originUrl =
          requestingOrigin || (webContents && webContents.getURL()) || '';
        return permission === 'media' && isAllowedOrigin(originUrl);
      },
    );

    mainWindow = createWindow();
  });

  app.on('window-all-closed', () => {
    app.quit();
  });
}
