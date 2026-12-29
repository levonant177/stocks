const { app, BrowserWindow, ipcMain, session, shell, Notification } = require('electron');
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
  if (!url) return;
  const sess = loadSession();
  let fullUrl = String(url).trim();
  if (fullUrl.startsWith('/') && sess?.portalDomain) {
    fullUrl = `https://${sess.portalDomain}${fullUrl}`;
  }
  if (fullUrl.startsWith('http://') || fullUrl.startsWith('https://') || fullUrl.startsWith('mailto:') || fullUrl.startsWith('tel:')) {
    shell.openExternal(fullUrl);
  }
});

ipcMain.handle('b24:notify', (_e, { title, body }) => {
  try {
    if (Notification.isSupported()) {
      new Notification({ title: String(title || 'Bitrix24'), body: String(body || '') }).show();
    }
  } catch {}
  return true;
});

function parseVersionParts(v) {
  return String(v || '')
    .replace(/^win-v/i, '')
    .replace(/^v/i, '')
    .trim()
    .split('.')
    .map(n => parseInt(n, 10) || 0);
}

function compareVersions(a, b) {
  const pa = parseVersionParts(a);
  const pb = parseVersionParts(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const da = pa[i] || 0;
    const db = pb[i] || 0;
    if (da !== db) return da > db ? 1 : -1;
  }
  return 0;
}

ipcMain.handle('b24:getVersion', () => app.getVersion());

ipcMain.handle('b24:checkUpdate', async () => {
  const currentVersion = app.getVersion();
  try {
    const res = await fetch('https://api.github.com/repos/levonant177/stocks/releases?per_page=30', {
      headers: {
        'Accept': 'application/vnd.github+json',
        'User-Agent': `Bitrix24Tasks-Desktop/${currentVersion}`
      }
    });
    if (!res.ok) {
      return { currentVersion, hasUpdate: false, error: `GitHub API HTTP ${res.status}` };
    }
    const list = await res.json();
    if (!Array.isArray(list)) {
      return { currentVersion, hasUpdate: false, error: 'Некорректный ответ GitHub' };
    }
    const winReleases = list
      .filter(r => !r.draft && !r.prerelease && typeof r.tag_name === 'string' && r.tag_name.toLowerCase().startsWith('win-v'))
      .sort((a, b) => compareVersions(b.tag_name, a.tag_name));

    const latest = winReleases[0];
    if (!latest) {
      return { currentVersion, hasUpdate: false };
    }
    const latestVersion = latest.tag_name.replace(/^win-v/i, '').trim();
    const hasUpdate = compareVersions(latestVersion, currentVersion) > 0;
    const assets = Array.isArray(latest.assets) ? latest.assets : [];
    const exeAsset = assets.find(a => String(a.name || '').toLowerCase().endsWith('.exe')) || null;

    return {
      currentVersion,
      hasUpdate,
      latestVersion,
      tagName: latest.tag_name,
      name: latest.name || latest.tag_name,
      body: String(latest.body || '').trim(),
      htmlUrl: latest.html_url || 'https://github.com/levonant177/stocks/releases',
      downloadUrl: exeAsset?.browser_download_url || null,
      assetName: exeAsset?.name || `Bitrix24Tasks-${latestVersion}-x64.exe`,
      assetSize: Number(exeAsset?.size || 0)
    };
  } catch (err) {
    return { currentVersion, hasUpdate: false, error: String(err?.message || err) };
  }
});

ipcMain.handle('b24:downloadUpdate', async (_e, { url, fileName }) => {
  if (!url || !String(url).startsWith('https://')) {
    return { error: 'Некорректная ссылка для скачивания' };
  }
  try {
    const safeName = String(fileName || 'Bitrix24Tasks-Update.exe').replace(/[\\/:*?"<>|]+/g, '_');
    const dest = path.join(app.getPath('downloads'), safeName);
    const res = await fetch(url, {
      headers: { 'User-Agent': `Bitrix24Tasks-Desktop/${app.getVersion()}` }
    });
    if (!res.ok || !res.body) {
      return { error: `Ошибка скачивания (HTTP ${res.status})` };
    }
    const total = Number(res.headers.get('content-length') || 0);
    let received = 0;
    const fileStream = fs.createWriteStream(dest);
    const reader = res.body.getReader();

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      await new Promise((resolve, reject) => {
        fileStream.write(Buffer.from(value), (err) => (err ? reject(err) : resolve()));
      });
      if (mainWindow && !mainWindow.isDestroyed()) {
        const percent = total > 0 ? Math.min(100, Math.round((received / total) * 100)) : 0;
        mainWindow.webContents.send('b24:updateProgress', { received, total, percent });
      }
    }

    await new Promise((resolve, reject) => {
      fileStream.end((err) => (err ? reject(err) : resolve()));
    });

    const openErr = await shell.openPath(dest);
    if (openErr) {
      shell.showItemInFolder(dest);
      return { ok: true, path: dest, opened: false, message: `Файл сохранён в Загрузки: ${safeName}` };
    }
    return { ok: true, path: dest, opened: true };
  } catch (err) {
    return { error: String(err?.message || err) };
  }
});

ipcMain.handle('b24:uploadDiskFile', async (_e, { uploadUrl, fieldName = 'file', fileName, base64Data, mimeType = 'image/jpeg' }) => {
  const sess = loadSession();
  if (!sess) return { error: 'SESSION_EXPIRED', message: 'Не выполнен вход в Битрикс24' };
  try {
    const buffer = Buffer.from(base64Data, 'base64');
    const form = new FormData();
    const blob = new Blob([buffer], { type: mimeType });
    form.append(fieldName || 'file', blob, fileName || 'photo.jpg');
    const res = await fetch(uploadUrl, {
      method: 'POST',
      headers: {
        'Cookie': sess.cookies,
        'X-Bitrix-Csrf-Token': sess.sessid,
        'Accept': 'application/json',
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36'
      },
      body: form
    });
    const text = await res.text();
    if (!res.ok) return { error: 'UPLOAD_ERROR', message: `HTTP ${res.status}: ${text.slice(0, 200)}` };
    return JSON.parse(text);
  } catch (err) {
    return { error: 'UPLOAD_ERROR', message: String(err?.message || err) };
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
