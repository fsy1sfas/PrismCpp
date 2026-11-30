const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('prismApi', {
  window: {
    minimize: () => ipcRenderer.invoke('window:minimize'),
    toggleMaximize: () => ipcRenderer.invoke('window:toggleMaximize'),
    close: () => ipcRenderer.invoke('window:close'),
    onState: (cb) => {
      const listener = (_, state) => cb(state);
      ipcRenderer.on('window:state', listener);
      return () => ipcRenderer.removeListener('window:state', listener);
    },
  },
  settings: {
    get: () => ipcRenderer.invoke('settings:get'),
    save: (partial) => ipcRenderer.invoke('settings:save', partial),
  },
  workspace: {
    init: () => ipcRenderer.invoke('workspace:init'),
    openDialog: () => ipcRenderer.invoke('workspace:openDialog'),
    refresh: (dir) => ipcRenderer.invoke('workspace:refresh', dir),
    reveal: (targetPath) => ipcRenderer.invoke('workspace:reveal', targetPath),
    openExternal: (target) => ipcRenderer.invoke('shell:openExternal', target),
    onChanged: (cb) => {
      const fn = (_, data) => cb(data);
      ipcRenderer.on('workspace:changed', fn);
      return () => ipcRenderer.removeListener('workspace:changed', fn);
    },
  },
  fs: {
    exists: (filePath) => ipcRenderer.invoke('fs:exists', filePath),
    readFile: (filePath) => ipcRenderer.invoke('fs:readFile', filePath),
    writeFile: (filePath, content) => ipcRenderer.invoke('fs:writeFile', { filePath, content }),
    createFile: (parentDir, fileName, template) =>
      ipcRenderer.invoke('fs:createFile', { parentDir, fileName, template }),
    deleteFile: (targetPath) => ipcRenderer.invoke('fs:deleteFile', targetPath),
    renameFile: (oldPath, newName) => ipcRenderer.invoke('fs:renameFile', { oldPath, newName }),
  },
  runtimes: {
    detect: (refresh) => ipcRenderer.invoke('runtimes:detect', refresh),
  },
  setup: {
    installCpp: () => ipcRenderer.invoke('setup:installCpp'),
    openCppDownload: () => ipcRenderer.invoke('setup:openCppDownload'),
    codexStatus: () => ipcRenderer.invoke('setup:codexStatus'),
    codexLogin: () => ipcRenderer.invoke('setup:codexLogin'),
    codexCancel: () => ipcRenderer.invoke('setup:codexCancel'),
    codexLogout: () => ipcRenderer.invoke('setup:codexLogout'),
    onCppProgress: (cb) => ipcRenderer.on('setup:cppProgress', (_, message) => cb(message)),
  },
  compiler: {
    compile: (payload) => ipcRenderer.invoke('compiler:compile', payload),
  },
  runner: {
    start: (exePath, cwd) => ipcRenderer.invoke('runner:start', { exePath, cwd }),
    runScript: (filePath, language, cwd) => ipcRenderer.invoke('runner:runScript', { filePath, language, cwd }),
    stdin: (text) => ipcRenderer.invoke('runner:stdin', text),
    stop: () => ipcRenderer.invoke('runner:stop'),
    onStdout: (cb) => {
      const fn = (_, data) => cb(data);
      ipcRenderer.on('runner:stdout', fn);
      return () => ipcRenderer.removeListener('runner:stdout', fn);
    },
    onStderr: (cb) => {
      const fn = (_, data) => cb(data);
      ipcRenderer.on('runner:stderr', fn);
      return () => ipcRenderer.removeListener('runner:stderr', fn);
    },
    onExit: (cb) => {
      const fn = (_, info) => cb(info);
      ipcRenderer.on('runner:exit', fn);
      return () => ipcRenderer.removeListener('runner:exit', fn);
    },
  },
  chat: {
    loadStore: () => ipcRenderer.invoke('chat:loadStore'),
    saveStore: (store) => ipcRenderer.invoke('chat:saveStore', store),
    saveImage: (payload) => ipcRenderer.invoke('chat:saveImage', payload),
    pickImages: () => ipcRenderer.invoke('chat:pickImages'),
  },
  ai: {
    listCodexModels: () => ipcRenderer.invoke('ai:listCodexModels'),
    stream: (payload) => ipcRenderer.invoke('ai:stream', payload),
    cancel: (requestId) => ipcRenderer.invoke('ai:cancel', requestId),
    onStatus: (cb) => {
      const fn = (_, data) => cb(data);
      ipcRenderer.on('ai:status', fn);
      return () => ipcRenderer.removeListener('ai:status', fn);
    },
    onTool: (cb) => {
      const fn = (_, data) => cb(data);
      ipcRenderer.on('ai:tool', fn);
      return () => ipcRenderer.removeListener('ai:tool', fn);
    },
    onDelta: (cb) => {
      const fn = (_, data) => cb(data);
      ipcRenderer.on('ai:delta', fn);
      return () => ipcRenderer.removeListener('ai:delta', fn);
    },
    onDone: (cb) => {
      const fn = (_, data) => cb(data);
      ipcRenderer.on('ai:done', fn);
      return () => ipcRenderer.removeListener('ai:done', fn);
    },
    onError: (cb) => {
      const fn = (_, data) => cb(data);
      ipcRenderer.on('ai:error', fn);
      return () => ipcRenderer.removeListener('ai:error', fn);
    },
  },
});
