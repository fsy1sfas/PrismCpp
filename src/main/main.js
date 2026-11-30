const { app, BrowserWindow, ipcMain, dialog, shell, safeStorage } = require('electron');
const path = require('path');
const fs = require('fs');
const compiler = require('./compiler');
const aiBridge = require('./aiBridge');
const codex = require('./codexRuntime');
const { installCpp } = require('./cppSetup');

const profile = app.commandLine.getSwitchValue('user-data-dir');
const profileDir = path.isAbsolute(profile) ? profile : path.join(app.getPath('appData'), 'prism-cpp');
fs.mkdirSync(profileDir, { recursive: true });
app.setPath('userData', profileDir);

let mainWindow = null;
let workspaceWatcher = null;
let watchDebounce = null;
let currentWatchedDir = '';

function startWorkspaceWatcher(dir) {
  if (workspaceWatcher) {
    try { workspaceWatcher.close(); } catch (_) {}
    workspaceWatcher = null;
  }
  currentWatchedDir = dir || '';
  if (!dir || !fs.existsSync(dir)) return;
  try {
    workspaceWatcher = fs.watch(dir, { recursive: true }, () => {
      clearTimeout(watchDebounce);
      watchDebounce = setTimeout(() => {
        if (mainWindow && !mainWindow.isDestroyed() && currentWatchedDir) {
          mainWindow.webContents.send('workspace:changed', {
            dir: currentWatchedDir,
            tree: readFileTree(currentWatchedDir),
          });
        }
      }, 180);
    });
  } catch (_) {}
}

function getSettingsPath() {
  return path.join(app.getPath('userData'), 'prism-studio-settings.json');
}

function getChatStorePath() {
  return path.join(app.getPath('userData'), 'prism-chat-sessions.json');
}

function getChatImagesDir() {
  const dir = path.join(app.getPath('userData'), 'chat-images');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function readChatStore() {
  try {
    const p = getChatStorePath();
    if (fs.existsSync(p)) {
      const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
      if (parsed && Array.isArray(parsed.sessions)) return parsed;
    }
  } catch (_) {}
  return { activeSessionId: null, sessions: [] };
}

function writeChatStore(store) {
  try {
    fs.mkdirSync(path.dirname(getChatStorePath()), { recursive: true });
    // Cap at 40 sessions to stay snappy
    const trimmed = {
      activeSessionId: store.activeSessionId || null,
      sessions: (store.sessions || []).slice(0, 40),
    };
    fs.writeFileSync(getChatStorePath(), JSON.stringify(trimmed, null, 2), 'utf8');
    return trimmed;
  } catch (_) {
    return store;
  }
}

function getDefaultSettings() {
  return {
    provider: 'codex', // 'codex' | 'api'
    codexModel: '',
    codexEffort: '',
    apiBaseUrl: 'https://api.openai.com/v1',
    apiKeyEncrypted: '',
    apiModel: 'gpt-4o-mini',
    cppStd: 'c++20',
    theme: 'glacier', // 'glacier' (Apple Liquid Glass Light) | 'obsidian' (Neutral Smoked Dark) | 'porcelain' (Warm Cream Glass)
    aiTabAuto: false,
    agentMode: true,
    workspaceSeeded: false,
    fontSize: 15,
    lastWorkspace: '',
    setupSeen: false,
  };
}

function readSettings() {
  try {
    const p = getSettingsPath();
    if (fs.existsSync(p)) {
      const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
      const settings = { ...getDefaultSettings(), ...parsed };
      if (Object.hasOwn(settings, 'apiKey')) {
        if (settings.apiKey && !settings.apiKeyEncrypted && safeStorage.isEncryptionAvailable()) {
          settings.apiKeyEncrypted = safeStorage.encryptString(settings.apiKey).toString('base64');
        } else if (settings.apiKey && !settings.apiKeyEncrypted) {
          return settings;
        }
        delete settings.apiKey;
        persistSettings(settings);
      }
      return settings;
    }
  } catch (_) {}
  return getDefaultSettings();
}

function persistSettings(settings) {
  const file = getSettingsPath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tempFile = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tempFile, JSON.stringify(settings, null, 2), 'utf8');
  fs.renameSync(tempFile, file);
}

function writeSettings(nextSettings) {
  const current = readSettings();
  const { apiKey, ...changes } = nextSettings;
  const updated = { ...current };
  for (const key of Object.keys(getDefaultSettings())) {
    if (key !== 'apiKeyEncrypted' && Object.hasOwn(changes, key)) updated[key] = changes[key];
  }
  const nextKey = apiKey === undefined ? current.apiKey : apiKey;
  if (nextKey !== undefined) {
    updated.apiKeyEncrypted = nextKey ? safeStorage.encryptString(nextKey).toString('base64') : '';
  } else if (updated.apiBaseUrl !== current.apiBaseUrl) {
    updated.apiKeyEncrypted = '';
  }
  delete updated.apiKey;
  persistSettings(updated);
  return updated;
}

function getApiKey(settings) {
  if (!settings.apiKeyEncrypted) return settings.apiKey || '';
  try {
    return safeStorage.decryptString(Buffer.from(settings.apiKeyEncrypted, 'base64'));
  } catch (_) {
    return '';
  }
}

function rendererSettings(settings) {
  const { apiKey, apiKeyEncrypted, ...visible } = settings;
  return { ...visible, apiKeyConfigured: Boolean(getApiKey(settings)) };
}

function copyMissingTemplates(srcDir, dstDir) {
  if (!fs.existsSync(srcDir)) return;
  fs.mkdirSync(dstDir, { recursive: true });
  for (const entry of fs.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = path.join(srcDir, entry.name);
    const dstPath = path.join(dstDir, entry.name);
    if (entry.isDirectory()) {
      copyMissingTemplates(srcPath, dstPath);
    } else if (!fs.existsSync(dstPath)) {
      fs.copyFileSync(srcPath, dstPath);
    }
  }
}

function getDefaultWorkspaceDir() {
  const templateDir = path.join(__dirname, '../../workspace');
  if (!app.isPackaged) {
    fs.mkdirSync(templateDir, { recursive: true });
    return templateDir;
  }
  const workspace = path.join(app.getPath('userData'), 'workspace');
  copyMissingTemplates(templateDir, workspace);
  return workspace;
}

function readFileTree(rootDir, depth = 0) {
  if (depth > 4 || !fs.existsSync(rootDir)) return [];
  const entries = fs.readdirSync(rootDir, { withFileTypes: true });
  const ignored = new Set(['.git', 'node_modules', 'build', '.vs', '__pycache__', '.venv', 'venv', 'x64', 'Debug', 'Release', 'obj']);

  const dirs = [];
  const files = [];

  for (const entry of entries) {
    if (entry.name.startsWith('.') && entry.name !== '.clang-format') continue;
    if (ignored.has(entry.name)) continue;

    const fullPath = path.join(rootDir, entry.name);
    if (entry.isDirectory()) {
      const children = readFileTree(fullPath, depth + 1);
      // Hide empty auto-created logs/scripts folders left behind by CLI hooks
      if ((entry.name === 'logs' || entry.name === 'scripts') && children.length === 0) {
        continue;
      }
      dirs.push({ name: entry.name, path: fullPath, type: 'dir', children });
    } else {
      files.push({ name: entry.name, path: fullPath, type: 'file', ext: path.extname(entry.name).toLowerCase() });
    }
  }

  dirs.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  files.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
  return [...dirs, ...files];
}

function defaultTemplateForFile(fileName) {
  const ext = path.extname(fileName).toLowerCase();
  if (ext === '.py') {
    return `# ${fileName} — Python 3\n\ndef main():\n    print("Hello from ${fileName}!")\n\nif __name__ == "__main__":\n    main()\n`;
  }
  if (ext === '.js' || ext === '.mjs' || ext === '.cjs') {
    return `// ${fileName} — Node.js\nconsole.log("Hello from ${fileName}!");\n`;
  }
  if (ext === '.h' || ext === '.hpp') {
    return `#pragma once\n\n// ${fileName}\n`;
  }
  if (ext === '.html' || ext === '.htm') {
    return `<!DOCTYPE html>\n<html lang="zh-CN">\n<head>\n  <meta charset="UTF-8" />\n  <title>${fileName}</title>\n</head>\n<body>\n  <h1>Hello Prism Studio</h1>\n</body>\n</html>\n`;
  }
  return `#include <iostream>\n\nint main() {\n    std::cout << "Hello from ${fileName}!" << '\\n';\n    return 0;\n}\n`;
}

function createWindow() {
  const iconPath = path.join(__dirname, '../../assets/icon.png');
  const settings = readSettings();
  const initialBg = settings.theme === 'obsidian' ? '#0d0f14' : settings.theme === 'porcelain' ? '#f5f1ea' : '#edf2f8';

  mainWindow = new BrowserWindow({
    width: 1480,
    height: 910,
    minWidth: 940,
    minHeight: 620,
    frame: false,
    transparent: false,
    backgroundColor: initialBg,
    title: 'Prism Studio — 液态玻璃 AI 编程工作台',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event) => event.preventDefault());
  mainWindow.loadFile(path.join(__dirname, '../renderer/index.html'));

  mainWindow.on('maximize', () => mainWindow && mainWindow.webContents.send('window:state', { maximized: true }));
  mainWindow.on('unmaximize', () => mainWindow && mainWindow.webContents.send('window:state', { maximized: false }));
  mainWindow.on('closed', () => {
    compiler.stopRunningProgram();
    mainWindow = null;
  });

  // Automated visual QA capture hooks
  const captureLight = process.argv.find((a) => a.startsWith('--capture-light='));
  const captureDark = process.argv.find((a) => a.startsWith('--capture-dark='));
  const capturePy = process.argv.find((a) => a.startsWith('--capture-py='));
  if (captureLight || captureDark || capturePy) {
    mainWindow.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        try {
          if (captureLight) {
            const out = captureLight.split('=').slice(1).join('=');
            await mainWindow.webContents.executeJavaScript(`window.__prismTest && window.__prismTest.setTheme('glacier');`);
            await new Promise((r) => setTimeout(r, 500));
            // Open model popover briefly to showcase the 1-click model picker too!
            await mainWindow.webContents.executeJavaScript(`document.getElementById('btnModelPicker').click();`);
            await new Promise((r) => setTimeout(r, 350));
            fs.mkdirSync(path.dirname(out), { recursive: true });
            fs.writeFileSync(out, (await mainWindow.webContents.capturePage()).toPNG());
            await mainWindow.webContents.executeJavaScript(`document.getElementById('btnModelPicker').click();`);
          }
          if (captureDark) {
            const out = captureDark.split('=').slice(1).join('=');
            await mainWindow.webContents.executeJavaScript(`window.__prismTest && window.__prismTest.setTheme('obsidian');`);
            await new Promise((r) => setTimeout(r, 500));
            fs.mkdirSync(path.dirname(out), { recursive: true });
            fs.writeFileSync(out, (await mainWindow.webContents.capturePage()).toPNG());
          }
          if (capturePy) {
            const out = capturePy.split('=').slice(1).join('=');
            await mainWindow.webContents.executeJavaScript(`window.__prismTest && window.__prismTest.setTheme('glacier');`);
            await mainWindow.webContents.executeJavaScript(`window.__prismTest && window.__prismTest.runPythonErrorDemo();`);
            await new Promise((r) => setTimeout(r, 2200));
            fs.mkdirSync(path.dirname(out), { recursive: true });
            fs.writeFileSync(out, (await mainWindow.webContents.capturePage()).toPNG());
            // Restore clean theme default
            await mainWindow.webContents.executeJavaScript(`window.__prismTest && window.__prismTest.restoreDemo();`);
          }
        } catch (err) {
          console.error('QA capture error:', err);
        } finally {
          app.quit();
        }
      }, 3000);
    });
  }
}

app.whenReady().then(() => {
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  compiler.stopRunningProgram();
  codex.cancelLogin();
  if (process.platform !== 'darwin') app.quit();
});

// ---- Window Controls ----
ipcMain.handle('window:minimize', () => mainWindow && mainWindow.minimize());
ipcMain.handle('window:toggleMaximize', () => {
  if (!mainWindow) return false;
  if (mainWindow.isMaximized()) mainWindow.unmaximize();
  else mainWindow.maximize();
  return mainWindow.isMaximized();
});
ipcMain.handle('window:close', () => mainWindow && mainWindow.close());

// ---- Settings ----
ipcMain.handle('settings:get', () => rendererSettings(readSettings()));
ipcMain.handle('settings:save', (_, partial) => rendererSettings(writeSettings(partial)));

// ---- First-run Setup ----
ipcMain.handle('setup:installCpp', () => installCpp((message) => {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('setup:cppProgress', message);
}));
ipcMain.handle('setup:openCppDownload', () => shell.openExternal('https://visualstudio.microsoft.com/visual-cpp-build-tools/'));
ipcMain.handle('setup:codexStatus', () => codex.getLoginStatus());
ipcMain.handle('setup:codexLogin', () => codex.startLogin());
ipcMain.handle('setup:codexCancel', () => codex.cancelLogin());
ipcMain.handle('setup:codexLogout', () => codex.logout());

// ---- Workspace & Files ----
ipcMain.handle('workspace:init', () => {
  const settings = readSettings();
  let dir = settings.lastWorkspace;
  if (!dir || !fs.existsSync(dir)) {
    dir = getDefaultWorkspaceDir();
    writeSettings({ lastWorkspace: dir, workspaceSeeded: true });
  } else if (!settings.workspaceSeeded) {
    // Only seed starter demos ONCE; never resurrect files deleted by user or AI!
    const defaultDir = getDefaultWorkspaceDir();
    if (path.resolve(dir) === path.resolve(defaultDir)) {
      copyMissingTemplates(path.join(__dirname, '../../workspace'), dir);
    }
    writeSettings({ workspaceSeeded: true });
  }
  startWorkspaceWatcher(dir);
  return { dir, tree: readFileTree(dir) };
});

ipcMain.handle('workspace:openDialog', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: '选择代码工作目录',
    properties: ['openDirectory', 'createDirectory'],
  });
  if (res.canceled || !res.filePaths.length) return null;
  const dir = res.filePaths[0];
  writeSettings({ lastWorkspace: dir });
  startWorkspaceWatcher(dir);
  return { dir, tree: readFileTree(dir) };
});

ipcMain.handle('workspace:refresh', (_, dir) => (dir && fs.existsSync(dir) ? readFileTree(dir) : []));
ipcMain.handle('workspace:reveal', (_, targetPath) => {
  if (targetPath && fs.existsSync(targetPath)) {
    shell.showItemInFolder(targetPath);
    return true;
  }
  return false;
});
ipcMain.handle('shell:openExternal', (_, target) => shell.openPath(target));

ipcMain.handle('fs:exists', (_, filePath) => !!(filePath && fs.existsSync(filePath)));
ipcMain.handle('fs:readFile', (_, filePath) => fs.readFileSync(filePath, 'utf8'));
ipcMain.handle('fs:writeFile', (_, { filePath, content }) => {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content, 'utf8');
  return true;
});

ipcMain.handle('fs:createFile', (_, { parentDir, fileName, template }) => {
  const safeName = fileName.trim();
  if (!safeName || /[<>:"/\\|?*]/.test(safeName)) throw new Error('文件名包含非法字符');
  const fullPath = path.join(parentDir, safeName);
  if (fs.existsSync(fullPath)) throw new Error('同名文件已存在');
  const initialContent = typeof template === 'string' ? template : defaultTemplateForFile(safeName);
  fs.writeFileSync(fullPath, initialContent, 'utf8');
  return { path: fullPath, content: initialContent };
});

ipcMain.handle('fs:deleteFile', (_, targetPath) => {
  if (fs.existsSync(targetPath)) {
    fs.rmSync(targetPath, { recursive: true, force: true });
    return true;
  }
  return false;
});

ipcMain.handle('fs:renameFile', (_, { oldPath, newName }) => {
  const clean = newName.trim();
  if (!clean || /[<>:"/\\|?*]/.test(clean)) throw new Error('新名称包含非法字符');
  const nextPath = path.join(path.dirname(oldPath), clean);
  if (fs.existsSync(nextPath)) throw new Error('目标名称已存在');
  fs.renameSync(oldPath, nextPath);
  return { path: nextPath };
});

// ---- Multi-Language Compiler & Runner ----
ipcMain.handle('runtimes:detect', (_, refresh) => compiler.detectRuntimes(refresh === true));
ipcMain.handle('compiler:compile', async (_, payload) => compiler.compileCpp(payload));

ipcMain.handle('runner:start', (_, { exePath, cwd }) =>
  compiler.runCompiledExe({
    exePath,
    cwd,
    onStdout: (data) => mainWindow && mainWindow.webContents.send('runner:stdout', data),
    onStderr: (data) => mainWindow && mainWindow.webContents.send('runner:stderr', data),
    onExit: (info) => mainWindow && mainWindow.webContents.send('runner:exit', info),
  })
);

ipcMain.handle('runner:runScript', async (_, { filePath, language, cwd }) =>
  compiler.runScript({
    filePath,
    language,
    cwd,
    onStdout: (data) => mainWindow && mainWindow.webContents.send('runner:stdout', data),
    onStderr: (data) => mainWindow && mainWindow.webContents.send('runner:stderr', data),
    onExit: (info) => mainWindow && mainWindow.webContents.send('runner:exit', info),
  })
);

ipcMain.handle('runner:stdin', (_, text) => compiler.sendRunStdin(text));
ipcMain.handle('runner:stop', () => compiler.stopRunningProgram());

// ---- Persistent Chat History & Multimodal Image Storage ----
ipcMain.handle('chat:loadStore', () => readChatStore());
ipcMain.handle('chat:saveStore', (_, store) => writeChatStore(store));

ipcMain.handle('chat:saveImage', (_, { base64Data, mimeType, fileName }) => {
  const dir = getChatImagesDir();
  const extFromMime = (mimeType || 'image/png').split('/')[1]?.replace('jpeg', 'jpg').replace(/[^a-z0-9]/gi, '') || 'png';
  const safeName = `img_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.${extFromMime}`;
  const fullPath = path.join(dir, safeName);
  const cleanB64 = String(base64Data || '').replace(/^data:image\/[^;]+;base64,/, '');
  fs.writeFileSync(fullPath, Buffer.from(cleanB64, 'base64'));
  return {
    filePath: fullPath,
    fileUrl: 'file:///' + fullPath.replace(/\\/g, '/'),
    name: fileName || safeName,
    mimeType: mimeType || 'image/png',
  };
});

ipcMain.handle('chat:pickImages', async () => {
  const res = await dialog.showOpenDialog(mainWindow, {
    title: '选择要发送给 AI 的图片',
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: '图片文件', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'] }],
  });
  if (res.canceled || !res.filePaths.length) return [];
  const dir = getChatImagesDir();
  const results = [];
  for (const srcPath of res.filePaths) {
    const ext = path.extname(srcPath).toLowerCase() || '.png';
    const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : `image/${ext.slice(1)}`;
    const safeName = `img_${Date.now()}_${Math.random().toString(36).slice(2, 7)}${ext}`;
    const dstPath = path.join(dir, safeName);
    fs.copyFileSync(srcPath, dstPath);
    results.push({
      filePath: dstPath,
      fileUrl: 'file:///' + dstPath.replace(/\\/g, '/'),
      name: path.basename(srcPath),
      mimeType: mime,
    });
  }
  return results;
});

// ---- AI Bridge & Local Codex Models ----
ipcMain.handle('ai:listCodexModels', () => aiBridge.listLocalCodexModels());

ipcMain.handle('ai:stream', (_, payload) => {
  const settings = readSettings();
  const targetCwd = payload.cwd || settings.lastWorkspace || getDefaultWorkspaceDir();

  aiBridge.streamAi({
    requestId: payload.requestId,
    mode: payload.mode || 'chat',
    agentMode: payload.agentMode !== undefined ? payload.agentMode : settings.agentMode !== false,
    language: payload.language || 'cpp',
    images: payload.images || [],
    settings: { ...settings, apiKey: getApiKey(settings) },
    userPrompt: payload.prompt,
    history: payload.history || [],
    cwd: targetCwd,
    onStatus: (status) => mainWindow && mainWindow.webContents.send('ai:status', { requestId: payload.requestId, status }),
    onToolEvent: (toolEvent) => mainWindow && mainWindow.webContents.send('ai:tool', { requestId: payload.requestId, toolEvent }),
    onWorkspaceMutated: () => {
      if (mainWindow && !mainWindow.isDestroyed() && targetCwd && fs.existsSync(targetCwd)) {
        mainWindow.webContents.send('workspace:changed', { dir: targetCwd, tree: readFileTree(targetCwd) });
      }
    },
    onDelta: (delta, fullText) => mainWindow && mainWindow.webContents.send('ai:delta', { requestId: payload.requestId, delta, fullText }),
    onDone: (result) => mainWindow && mainWindow.webContents.send('ai:done', { requestId: payload.requestId, ...result }),
    onError: (error) => mainWindow && mainWindow.webContents.send('ai:error', { requestId: payload.requestId, error }),
  });
  return { started: true };
});

ipcMain.handle('ai:cancel', (_, requestId) => aiBridge.cancelRequest(requestId));
