const { execFile, spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const { app } = require('electron');

const vendorPath = path.join('vendor', 'x86_64-pc-windows-msvc');
const isolatedAuth = ['-c', 'cli_auth_credentials_store="file"'];
let loginProcess;
let loginResult = '';

function getCodexHome() {
  return path.join(app.getPath('userData'), 'codex-profile');
}

function getRuntime() {
  const vendor = app.isPackaged
    ? path.join(process.resourcesPath, 'codex')
    : path.join(__dirname, '../../node_modules/@openai/codex-win32-x64', vendorPath);
  const command = path.join(vendor, 'bin', 'codex.exe');
  if (!fs.existsSync(command)) return null;

  const codexHome = getCodexHome();
  fs.mkdirSync(codexHome, { recursive: true });
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(CODEX_|OPENAI_)/i.test(key)) delete env[key];
  }
  const pathKey = Object.keys(env).find((key) => /^path$/i.test(key)) || 'Path';
  env[pathKey] = [path.join(vendor, 'codex-path'), env[pathKey]].filter(Boolean).join(path.delimiter);
  env.CODEX_HOME = codexHome;
  env.NO_COLOR = '1';
  delete env.FORCE_COLOR;
  return { command, env, cwd: codexHome, isolatedAuth };
}

function runCli(args, runtime) {
  return new Promise((resolve) => {
    execFile(runtime.command, [...isolatedAuth, ...args], {
      cwd: runtime.cwd, env: runtime.env, windowsHide: true, timeout: 10000,
    }, (error) => resolve(error ? error.code || -1 : 0));
  });
}

async function getLoginStatus() {
  const runtime = getRuntime();
  if (!runtime) return { state: 'missing' };
  if (loginProcess) return { state: 'pending' };
  const code = await runCli(['login', 'status'], runtime);
  return {
    state: code === 0 ? 'connected' : code === 1 ? 'signed-out' : 'unavailable',
    message: loginResult,
  };
}

function startLogin() {
  if (loginProcess) return { state: 'pending' };
  const runtime = getRuntime();
  if (!runtime) return { state: 'missing' };
  loginResult = '';
  const child = spawn(runtime.command, [...isolatedAuth, 'login'], {
    cwd: runtime.cwd, env: runtime.env, windowsHide: true, stdio: 'ignore',
  });
  loginProcess = child;
  const timeout = setTimeout(() => child.kill(), 5 * 60 * 1000);
  child.once('error', () => {
    loginResult = '无法启动 Codex 登录。';
  });
  child.once('close', (code) => {
    clearTimeout(timeout);
    loginProcess = null;
    if (code !== 0 && !loginResult) {
      loginResult = '登录未完成。请确认浏览器授权、网络连接，并关闭其他正在登录的 Codex 窗口后重试。';
    }
  });
  return { state: 'pending' };
}

function cancelLogin() {
  if (loginProcess) loginProcess.kill();
}

async function logout() {
  const runtime = getRuntime();
  if (!runtime || loginProcess) return false;
  loginResult = '';
  return (await runCli(['logout'], runtime)) === 0;
}

module.exports = { cancelLogin, getCodexHome, getLoginStatus, getRuntime, logout, startLogin };
