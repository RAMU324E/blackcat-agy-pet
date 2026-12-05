'use strict';
// Electron Transparent Overlay Window for AGY Catgirl Pet
// Anchors cleanly into Antigravity's bottom-right corner (the red box next to the input bar),
// with pixel-accurate click-through, non-focus-stealing interaction, tray icon, and live config sync.

let electronApi;
try {
  electronApi = require('electron');
} catch (err) {
  process.stderr.write(
    `[agy-catgirl-pet] Electron failed to load (ELECTRON_RUN_AS_NODE=${JSON.stringify(process.env.ELECTRON_RUN_AS_NODE ?? null)}): ${err.message}\n`,
  );
  process.exit(3);
}

const path = require('node:path');
const http = require('node:http');
const { app, BrowserWindow, ipcMain, screen, Tray, Menu, nativeImage, shell, powerMonitor } = electronApi;
const { AgyWindowTracker } = require('./window-tracker.cjs');

const SERVER_URL = process.env.PET_SERVER_URL || 'http://127.0.0.1:17342';
const ASSET_DIR = path.resolve(__dirname, '..', 'assets', 'pet-custom');
const ASSET_DIR_CLASSIC = path.resolve(__dirname, '..', 'assets', 'pet');
const BASE_W = 292;
const BASE_H = 372;
const RIGHT_GAP = 16; // Keeps AGY's right scrollbar 100% uncovered!
const BOTTOM_GAP = 8;

app.setName('blackcat-agy-pet-desktop');
if (process.platform === 'win32') {
  app.setAppUserModelId('com.ramu324e.blackcat.agy.pet');
}

// Single-instance lock so we never spawn duplicate catgirls
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
  process.exit(0);
}

let win = null;
let tray = null;
let tracker = null;
let ignoreMouse = true;
let userHidden = false;
let overlayVisible = false;
let dragging = false;
let dragTimer = null;
let dragStartCursor = null;
let dragStartBounds = null;
let lastAgyInfo = { found: false, minimized: false, active: false, dpi: 96, rect: null };

let cfg = {
  scale: 1.0,
  anchorMode: 'attach-agy', // 'attach-agy' | 'desktop'
  offsetX: 0,
  offsetY: 0,
  desktopX: null,
  desktopY: null,
  tuckEdge: false,
  sidePose: 'auto',
  speechEnabled: true,
  ambientEnabled: true,
  motionEnabled: true,
  idleSleepSec: 90,
  quotaDisplay: 'pill',
  quotaFocus: 'auto',
  skin: 'custom',
};

function winDims() {
  const s = Math.max(0.65, Math.min(1.6, Number(cfg.scale) || 1.0));
  return {
    width: Math.round(BASE_W * s),
    height: Math.round(BASE_H * s),
  };
}

function setIgnore(ignore) {
  if (!win || win.isDestroyed()) return;
  if (ignoreMouse === ignore) return;
  ignoreMouse = ignore;
  if (ignore) {
    win.setIgnoreMouseEvents(true, { forward: true });
  } else {
    win.setIgnoreMouseEvents(false);
  }
}

function postJson(urlPath, body) {
  return new Promise((resolve) => {
    try {
      const u = new URL(urlPath, SERVER_URL);
      const data = JSON.stringify(body || {});
      const req = http.request(
        {
          hostname: u.hostname,
          port: u.port,
          path: u.pathname,
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(data),
          },
          timeout: 1500,
        },
        (res) => {
          res.resume();
          resolve(true);
        },
      );
      req.on('error', () => resolve(false));
      req.on('timeout', () => {
        req.destroy();
        resolve(false);
      });
      req.write(data);
      req.end();
    } catch {
      resolve(false);
    }
  });
}

function fetchJson(urlPath) {
  return new Promise((resolve) => {
    try {
      const u = new URL(urlPath, SERVER_URL);
      const req = http.get({ hostname: u.hostname, port: u.port, path: u.pathname, timeout: 1500 }, (res) => {
        let raw = '';
        res.setEncoding('utf8');
        res.on('data', (c) => (raw += c));
        res.on('end', () => {
          try {
            resolve(JSON.parse(raw));
          } catch {
            resolve(null);
          }
        });
      });
      req.on('error', () => resolve(null));
      req.on('timeout', () => {
        req.destroy();
        resolve(null);
      });
    } catch {
      resolve(null);
    }
  });
}

function computeTargetBounds() {
  const { width, height } = winDims();
  const primary = screen.getPrimaryDisplay().workArea;

  if (cfg.anchorMode === 'attach-agy' && lastAgyInfo.found && lastAgyInfo.rect) {
    // Convert physical Win32 DWM bounds to Electron DIP bounds accurately across multi-DPI monitors
    const pr = lastAgyInfo.rect;
    let dip;
    try {
      dip = screen.screenToDipRect(win || null, {
        x: pr.left,
        y: pr.top,
        width: Math.max(100, pr.right - pr.left),
        height: Math.max(100, pr.bottom - pr.top),
      });
    } catch {
      const scale = (lastAgyInfo.dpi || 96) / 96;
      dip = {
        x: Math.round(pr.left / scale),
        y: Math.round(pr.top / scale),
        width: Math.round((pr.right - pr.left) / scale),
        height: Math.round((pr.bottom - pr.top) / scale),
      };
    }

    const rightGap = cfg.tuckEdge ? 0 : RIGHT_GAP;
    const rawX = Math.round(dip.x + dip.width - width - rightGap + (cfg.tuckEdge ? 0 : cfg.offsetX || 0));
    const rawY = Math.round(dip.y + dip.height - height - BOTTOM_GAP + (cfg.offsetY || 0));
    const minX = Math.round(dip.x);
    const maxX = Math.round(dip.x + Math.max(0, dip.width - width));
    const minY = Math.round(dip.y);
    const maxY = Math.round(dip.y + Math.max(0, dip.height - height));
    const x = Math.max(minX, Math.min(maxX, rawX));
    const y = Math.max(minY, Math.min(maxY, rawY));
    return { x, y, width, height };
  }

  // Desktop mode (or fallback when AGY window isn't open)
  const x =
    typeof cfg.desktopX === 'number'
      ? Math.round(cfg.desktopX)
      : Math.round(primary.x + primary.width - width - 22);
  const y =
    typeof cfg.desktopY === 'number'
      ? Math.round(cfg.desktopY)
      : Math.round(primary.y + primary.height - height - 10);
  return { x, y, width, height };
}

function setOverlayHidden() {
  if (!win || win.isDestroyed()) return;
  if (!overlayVisible) return;
  overlayVisible = false;
  stopDragLoop();
  setIgnore(true);
  win.webContents.send('pet:command', { type: 'set-visible', visible: false });
}

function setOverlayShown() {
  if (!win || win.isDestroyed()) return;
  if (!overlayVisible) {
    overlayVisible = true;
    win.webContents.send('pet:command', { type: 'set-visible', visible: true });
  }
}

function syncWindowPositionAndVisibility() {
  if (!win || win.isDestroyed() || dragging) return;

  if (userHidden) {
    setOverlayHidden();
    return;
  }

  if (cfg.anchorMode === 'attach-agy') {
    if (!lastAgyInfo.found || lastAgyInfo.minimized || !lastAgyInfo.active || !lastAgyInfo.rect) {
      setOverlayHidden();
      return;
    }
    const { width, height } = winDims();
    const pr = lastAgyInfo.rect;
    const scale = (lastAgyInfo.dpi || 96) / 96;
    const agyDipW = (pr.right - pr.left) / scale;
    const agyDipH = (pr.bottom - pr.top) / scale;
    if (agyDipW < width + 24 || agyDipH < height + 24) {
      setOverlayHidden();
      return;
    }
  }

  const next = computeTargetBounds();
  const cur = win.getBounds();
  if (cur.x !== next.x || cur.y !== next.y || cur.width !== next.width || cur.height !== next.height) {
    win.setBounds(next, false);
  }
  setOverlayShown();
}

function saveConfigPatch(patch) {
  Object.assign(cfg, patch);
  void postJson('/api/config', patch);
  rebuildTrayMenu();
  syncWindowPositionAndVisibility();
}

function buildContextMenu() {
  return Menu.buildFromTemplate([
    {
      label: '戳一下吐槽',
      click: () => win?.webContents.send('pet:command', { type: 'poke' }),
    },
    {
      label: '打盹 / 叫醒',
      click: () => win?.webContents.send('pet:command', { type: 'toggle-sleep' }),
    },
    {
      label: '站姿 / 侧边探头',
      submenu: [
        {
          label: '全身站立（右下角）',
          type: 'radio',
          checked: !cfg.tuckEdge,
          click: () => {
            saveConfigPatch({ tuckEdge: false, offsetX: 0 });
            win?.webContents.send('pet:command', { type: 'side-pose', tuckEdge: false, sidePose: cfg.sidePose || 'auto' });
          },
        },
        {
          label: '侧边智能探头（闲置只露耳朵 / 干活露脑袋）',
          type: 'radio',
          checked: !!cfg.tuckEdge && (cfg.sidePose || 'auto') === 'auto',
          click: () => {
            saveConfigPatch({ tuckEdge: true, sidePose: 'auto', offsetX: 0 });
            win?.webContents.send('pet:command', { type: 'side-pose', tuckEdge: true, sidePose: 'auto' });
          },
        },
        {
          label: '侧边只露猫耳 + 扒边小爪',
          type: 'radio',
          checked: !!cfg.tuckEdge && cfg.sidePose === 'ears',
          click: () => {
            saveConfigPatch({ tuckEdge: true, sidePose: 'ears', offsetX: 0 });
            win?.webContents.send('pet:command', { type: 'side-pose', tuckEdge: true, sidePose: 'ears' });
          },
        },
        {
          label: '侧边常驻探出脑袋 + 扒边小爪',
          type: 'radio',
          checked: !!cfg.tuckEdge && cfg.sidePose === 'head',
          click: () => {
            saveConfigPatch({ tuckEdge: true, sidePose: 'head', offsetX: 0 });
            win?.webContents.send('pet:command', { type: 'side-pose', tuckEdge: true, sidePose: 'head' });
          },
        },
      ],
    },
    {
      label: '切换形象',
      submenu: [
        {
          label: '自定义异色瞳猫娘',
          type: 'radio',
          checked: (cfg.skin || 'custom') === 'custom',
          click: () => saveConfigPatch({ skin: 'custom' }),
        },
        {
          label: '原版吐槽猫娘',
          type: 'radio',
          checked: cfg.skin === 'classic',
          click: () => saveConfigPatch({ skin: 'classic' }),
        },
      ],
    },
    {
      label: '额度显示',
      submenu: [
        {
          label: '底部极简胶囊（点击展开）',
          type: 'radio',
          checked: (cfg.quotaDisplay || 'pill') === 'pill',
          click: () => saveConfigPatch({ quotaDisplay: 'pill' }),
        },
        {
          label: '点头展开统计',
          type: 'radio',
          checked: cfg.quotaDisplay === 'click',
          click: () => saveConfigPatch({ quotaDisplay: 'click' }),
        },
        {
          label: '常驻统计卡片',
          type: 'radio',
          checked: cfg.quotaDisplay === 'always',
          click: () => saveConfigPatch({ quotaDisplay: 'always' }),
        },
        {
          label: '隐藏额度',
          type: 'radio',
          checked: cfg.quotaDisplay === 'off',
          click: () => saveConfigPatch({ quotaDisplay: 'off' }),
        },
        { type: 'separator' },
        {
          label: '立即刷新额度',
          click: () => {
            void postJson('/api/quota/refresh', {});
            win?.webContents.send('pet:command', { type: 'open-quota' });
          },
        },
      ],
    },
    { type: 'separator' },
    {
      label: '定位模式：贴附 AGY 右下角',
      type: 'radio',
      checked: cfg.anchorMode === 'attach-agy',
      click: () => saveConfigPatch({ anchorMode: 'attach-agy', offsetX: 0, offsetY: 0 }),
    },
    {
      label: '定位模式：全桌面常驻置顶',
      type: 'radio',
      checked: cfg.anchorMode === 'desktop',
      click: () => saveConfigPatch({ anchorMode: 'desktop' }),
    },
    {
      label: '复位到右下角红框',
      click: () => saveConfigPatch({ offsetX: 0, offsetY: 0, desktopX: null, desktopY: null, tuckEdge: false }),
    },
    { type: 'separator' },
    {
      label: '打开设置面板',
      click: () => shell.openExternal(`${SERVER_URL}/panel`),
    },
    {
      label: userHidden ? '显示猫娘' : '暂时隐藏',
      click: () => {
        userHidden = !userHidden;
        rebuildTrayMenu();
        syncWindowPositionAndVisibility();
      },
    },
    {
      label: '退出桌宠',
      click: () => app.quit(),
    },
  ]);
}

function rebuildTrayMenu() {
  if (!tray) return;
  tray.setContextMenu(buildContextMenu());
}

async function createPetWindow() {
  const remote = await fetchJson('/api/config');
  if (remote && typeof remote === 'object') {
    Object.assign(cfg, remote);
  }

  const initBounds = computeTargetBounds();
  win = new BrowserWindow({
    x: initBounds.x,
    y: initBounds.y,
    width: initBounds.width,
    height: initBounds.height,
    title: '',
    type: 'toolbar',
    transparent: true,
    backgroundColor: '#00000000',
    frame: false,
    thickFrame: false,
    hasShadow: false,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    focusable: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: true,
    },
  });

  // Prevent HTML <title> from repopulating the native Win32 caption text
  win.on('page-title-updated', (e) => e.preventDefault());
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setSkipTaskbar(true);
  win.setIgnoreMouseEvents(true, { forward: true });

  win.on('blur', () => {
    if (dragging) stopDragLoop();
  });

  win.on('unresponsive', () => {
    if (!win || win.isDestroyed()) return;
    stopDragLoop();
    try {
      win.webContents.reloadIgnoringCache();
    } catch {}
  });

  win.webContents.on('render-process-gone', () => {
    if (!win || win.isDestroyed()) return;
    stopDragLoop();
    setTimeout(() => {
      if (win && !win.isDestroyed()) {
        win.loadURL(`${SERVER_URL}/overlay`).catch(() => {});
      }
    }, 600);
  });

  win.webContents.on('console-message', (event) => {
    if (event && event.level === 'error') {
      process.stderr.write(`[renderer] ${event.message} (${event.sourceId}:${event.lineNumber})\n`);
    }
  });

  await win.loadURL(`${SERVER_URL}/overlay`);
  // Show once cleanly at startup — never call win.hide() or win.setOpacity(0) later,
  // because both corrupt focusable:false transparent input routing on Windows Electron 35.
  win.showInactive();
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setSkipTaskbar(true);
  overlayVisible = true;
  syncWindowPositionAndVisibility();

  // Recorder-proof cursor poller & click-through watchdog:
  // Uses Win32 GetCursorPos (screen.getCursorScreenPoint), which never breaks even if a screen-recorder
  // or screenshot overlay steals WH_MOUSE_LL and disables Electron's { forward: true } mouse forwarding.
  let lastSentLx = -9999;
  let lastSentLy = -9999;
  const cursorWatchdog = setInterval(() => {
    if (!win || win.isDestroyed() || !overlayVisible || dragging) return;
    const pt = screen.getCursorScreenPoint();
    const b = win.getBounds();
    const inside = pt.x >= b.x && pt.x <= b.x + b.width && pt.y >= b.y && pt.y <= b.y + b.height;
    if (!inside) {
      lastSentLx = -9999;
      lastSentLy = -9999;
      if (!ignoreMouse) {
        setIgnore(true);
        win.webContents.send('pet:command', { type: 'reset-hit' });
      }
      return;
    }
    const lx = Math.round(pt.x - b.x);
    const ly = Math.round(pt.y - b.y);
    if (lx !== lastSentLx || ly !== lastSentLy) {
      lastSentLx = lx;
      lastSentLy = ly;
      win.webContents.send('pet:cursor', { x: lx, y: ly });
    }
  }, 75);

  // Periodic config sync from server (handles edits made inside AGY Aux Pane!)
  const cfgSync = setInterval(async () => {
    if (!win || win.isDestroyed() || dragging) return;
    const latest = await fetchJson('/api/config');
    if (!latest) return;
    const changed =
      latest.scale !== cfg.scale ||
      latest.anchorMode !== cfg.anchorMode ||
      latest.tuckEdge !== cfg.tuckEdge ||
      latest.sidePose !== cfg.sidePose ||
      latest.offsetX !== cfg.offsetX ||
      latest.offsetY !== cfg.offsetY ||
      latest.quotaDisplay !== cfg.quotaDisplay ||
      latest.quotaFocus !== cfg.quotaFocus ||
      latest.skin !== cfg.skin;
    Object.assign(cfg, latest);
    if (changed) {
      rebuildTrayMenu();
      syncWindowPositionAndVisibility();
    }
  }, 1500);

  win.on('closed', () => {
    clearInterval(cursorWatchdog);
    clearInterval(cfgSync);
    if (dragTimer) {
      clearInterval(dragTimer);
      dragTimer = null;
    }
    dragging = false;
    win = null;
  });
}

function createTray() {
  const iconPath = path.join(ASSET_DIR, 'tray_icon.png');
  let img = nativeImage.createFromPath(iconPath);
  if (img.isEmpty()) {
    img = nativeImage.createFromPath(path.join(ASSET_DIR_CLASSIC, 'tray_icon.png'));
  }
  tray = new Tray(img.isEmpty() ? nativeImage.createEmpty() : img);
  tray.setToolTip('AGY 猫娘桌宠（右键菜单）');
  tray.on('click', () => {
    userHidden = !userHidden;
    rebuildTrayMenu();
    syncWindowPositionAndVisibility();
  });
  rebuildTrayMenu();
}

// --- IPC ---
ipcMain.on('pet:set-ignore', (_e, ignore) => {
  if (!dragging) setIgnore(!!ignore);
});

function stopDragLoop() {
  if (dragTimer) {
    clearInterval(dragTimer);
    dragTimer = null;
  }
  dragging = false;
  dragStartCursor = null;
  dragStartBounds = null;
}

ipcMain.on('pet:drag-start', () => {
  if (!win || win.isDestroyed()) return;
  dragging = true;
  setIgnore(false);
  dragStartCursor = screen.getCursorScreenPoint();
  dragStartBounds = win.getBounds();
  if (dragTimer) clearInterval(dragTimer);
  dragTimer = setInterval(() => {
    if (!dragging || !win || win.isDestroyed() || !dragStartCursor || !dragStartBounds) {
      stopDragLoop();
      return;
    }
    const pt = screen.getCursorScreenPoint();
    const nx = Math.round(dragStartBounds.x + (pt.x - dragStartCursor.x));
    const ny = Math.round(dragStartBounds.y + (pt.y - dragStartCursor.y));
    const cur = win.getBounds();
    if (cur.x !== nx || cur.y !== ny) {
      win.setBounds({ x: nx, y: ny, width: dragStartBounds.width, height: dragStartBounds.height }, false);
    }
  }, 16);
});

ipcMain.on('pet:drag-delta', (_e, { dx, dy }) => {
  if (!win || win.isDestroyed()) return;
  // Fallback if drag-delta arrives without drag-start
  if (!dragging) {
    dragging = true;
    setIgnore(false);
    const b = win.getBounds();
    win.setBounds({ x: Math.round(b.x + dx), y: Math.round(b.y + dy), width: b.width, height: b.height }, false);
  }
});

ipcMain.on('pet:drag-end', () => {
  if (!win || win.isDestroyed()) return;
  const wasDragging = dragging;
  stopDragLoop();
  if (!wasDragging) return;
  const b = win.getBounds();

  if (cfg.anchorMode === 'attach-agy' && lastAgyInfo.found && lastAgyInfo.rect) {
    const { width, height } = winDims();
    const pr = lastAgyInfo.rect;
    let dip;
    try {
      dip = screen.screenToDipRect(win, {
        x: pr.left,
        y: pr.top,
        width: Math.max(100, pr.right - pr.left),
        height: Math.max(100, pr.bottom - pr.top),
      });
    } catch {
      const scale = (lastAgyInfo.dpi || 96) / 96;
      dip = {
        x: Math.round(pr.left / scale),
        y: Math.round(pr.top / scale),
        width: Math.round((pr.right - pr.left) / scale),
        height: Math.round((pr.bottom - pr.top) / scale),
      };
    }
    const baseNoOffX = Math.round(dip.x + dip.width - width - RIGHT_GAP);
    const baseNoOffY = Math.round(dip.y + dip.height - height - BOTTOM_GAP);
    const newOffX = b.x - baseNoOffX;
    const newOffY = b.y - baseNoOffY;
    // If dragged right up against the AGY right border, snap into edge-tuck peek!
    const nearRightEdge = newOffX > 36;
    saveConfigPatch({
      offsetX: nearRightEdge ? 0 : newOffX,
      offsetY: newOffY,
      tuckEdge: nearRightEdge,
    });
    if (nearRightEdge) {
      win.webContents.send('pet:command', { type: 'side-pose', tuckEdge: true, sidePose: cfg.sidePose || 'auto' });
    }
  } else {
    saveConfigPatch({ desktopX: b.x, desktopY: b.y });
  }
});

ipcMain.on('pet:open-context-menu', () => {
  if (!win || win.isDestroyed()) return;
  const menu = buildContextMenu();
  menu.popup({ window: win });
});

let recreateTimer = null;
function scheduleRecoverWindow() {
  if (recreateTimer) return;
  recreateTimer = setTimeout(async () => {
    recreateTimer = null;
    try {
      stopDragLoop();
      if (win && !win.isDestroyed()) {
        const old = win;
        win = null;
        old.destroy();
      }
      await createPetWindow();
    } catch {}
  }, 700);
}

app.on('child-process-gone', (_e, details) => {
  if (details && details.type === 'GPU') {
    scheduleRecoverWindow();
  }
});

app.whenReady().then(async () => {
  createTray();
  tracker = new AgyWindowTracker();
  tracker.on('update', (info) => {
    lastAgyInfo = info;
    syncWindowPositionAndVisibility();
  });
  tracker.start();
  await createPetWindow();

  const onWake = () => {
    setTimeout(() => {
      if (!win || win.isDestroyed()) {
        scheduleRecoverWindow();
        return;
      }
      win.setAlwaysOnTop(true, 'screen-saver');
      win.setSkipTaskbar(true);
      syncWindowPositionAndVisibility();
    }, 800);
  };
  powerMonitor.on('resume', onWake);
  powerMonitor.on('unlock-screen', onWake);
});

app.on('before-quit', () => {
  tracker?.stop();
});

app.on('window-all-closed', () => {
  app.quit();
});
