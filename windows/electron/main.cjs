const { app, BrowserWindow, ipcMain, session, shell } = require('electron');
const path = require('path');
const fs = require('fs');

const SESSION_FILE = () => path.join(app.getPath('userData'), 'b24-session.json');

function loadSession() {
  try {
    const file = SESSION_FILE();
    if (fs.existsSync(file)) {
      return JSON.parse(fs.readFileSync(file, 'utf8'));
    }
  } catch {}
  return null;
}

function saveSession(data) {
  try {
    fs.writeFileSync(SESSION_FILE(), JSON.stringify(data, null, 2), 'utf8');
  } catch {}
}

function clearSession() {
  try {
    const file = SESSION_FILE();
    if (fs.existsSync(file)) fs.unlinkSync(file);
  } catch {}
}

const EXTRACT_JS = `
(function() {
  try {
    if (window.BX && typeof BX.message === 'function') {
      var sid = BX.message('bitrix_sessid') || '';
      var uid = String(BX.message('USER_ID') || '');
      if (sid && uid && uid !== '0') return sid + '|' + uid;
    }
  } catch (e) {}
  return '';
})();
`;

async function getCookieHeader(domain) {
  const cookies = await session.defaultSession.cookies.get({ domain });
  return cookies.map(c => `${c.name}=${c.value}`).join('; ');
}

let mainWindow = null;

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1320,
    height: 840,
    minWidth: 960,
    minHeight: 620,
    title: 'Битрикс24 — Рабочее пространство',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }
}

app.whenReady().then(() => {
  createMainWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createMainWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});

ipcMain.handle('b24:getSession', () => loadSession());

ipcMain.handle('b24:logout', async () => {
  clearSession();
  await session.defaultSession.clearStorageData({ storages: ['cookies'] });
  return true;
});

ipcMain.handle('b24:openExternal', (_e, url) => {
  if (url && (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('mailto:') || url.startsWith('tel:'))) {
    shell.openExternal(url);
  }
});

ipcMain.handle('b24:login', async (_e, rawDomain) => {
  const domain = String(rawDomain || '')
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '');
  if (!domain || !domain.includes('.')) {
    return { error: 'Введите корректный домен, например company.bitrix24.ru' };
  }

  return new Promise((resolve) => {
    let finished = false;
    const authWin = new BrowserWindow({
      width: 520,
      height: 700,
      parent: mainWindow,
      modal: true,
      title: `Вход в ${domain}`,
      autoHideMenuBar: true,
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false
      }
    });

    const done = (result) => {
      if (finished) return;
      finished = true;
      if (!authWin.isDestroyed()) authWin.close();
      resolve(result);
    };

    const tryCapture = async () => {
      if (finished || authWin.isDestroyed()) return;
      try {
        const currentUrl = authWin.webContents.getURL();
        const host = new URL(currentUrl).hostname;
        if (host.toLowerCase() !== domain.toLowerCase()) return;
        const raw = await authWin.webContents.executeJavaScript(EXTRACT_JS);
        if (!raw) return;
        const [sessid, userId] = String(raw).split('|');
        if (sessid && userId && userId !== '0') {
          const cookies = await getCookieHeader(domain);
          if (cookies) {
            const sess = { portalDomain: domain, sessid, userId, cookies };
            saveSession(sess);
            done({ session: sess });
          }
        }
      } catch {}
    };

    authWin.webContents.on('did-finish-load', () => {
      tryCapture();
      setTimeout(tryCapture, 800);
      setTimeout(tryCapture, 2200);
    });
    authWin.on('closed', () => {
      if (!finished) {
        finished = true;
        resolve({ error: 'Окно входа закрыто' });
      }
    });

    authWin.loadURL(`https://${domain}/`);
  });
});

ipcMain.handle('b24:rest', async (_e, { method, params = {}, httpMethod = 'POST' }) => {
  const sess = loadSession();
  if (!sess) return { error: 'SESSION_EXPIRED', message: 'Не выполнен вход в Битрикс24' };

  const normalized = method.endsWith('.json') ? method : `${method}.json`;
  const url = `https://${sess.portalDomain}/rest/${normalized}`;

  const doCall = async (activeSess) => {
    const headers = {
      'Cookie': activeSess.cookies,
      'X-Bitrix-Csrf-Token': activeSess.sessid,
      'Accept': 'application/json',
      'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36'
    };

    if (httpMethod.toUpperCase() === 'GET') {
      const qs = new URLSearchParams();
      qs.set('sessid', activeSess.sessid);
      Object.entries(params).forEach(([k, v]) => {
        if (Array.isArray(v)) v.forEach(item => qs.append(k, String(item)));
        else if (v !== undefined && v !== null) qs.append(k, String(v));
      });
      return fetch(`${url}?${qs.toString()}`, { method: 'GET', headers, redirect: 'manual' });
    } else {
      const body = new URLSearchParams();
      body.set('sessid', activeSess.sessid);
      Object.entries(params).forEach(([k, v]) => {
        if (Array.isArray(v)) v.forEach(item => body.append(k, String(item)));
        else if (v !== undefined && v !== null) body.append(k, String(v));
      });
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
      return fetch(url, { method: 'POST', headers, body: body.toString(), redirect: 'manual' });
    }
  };

  try {
    const res = await doCall(sess);
    if (res.status >= 300 && res.status < 400 || res.status === 401 || res.status === 403) {
      return { error: 'SESSION_EXPIRED', message: `Сессия истекла (HTTP ${res.status})` };
    }
    const text = await res.text();
    if (text.trimStart().startsWith('<')) {
      return { error: 'SESSION_EXPIRED', message: 'Портал вернул страницу входа' };
    }
    return JSON.parse(text);
  } catch (err) {
    return { error: 'NETWORK_ERROR', message: String(err?.message || err) };
  }
});
