const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const { createWriteStream } = require('node:fs');
const { net } = require('electron');
const compiler = require('./compiler');

const workloadArgs = ['--add', 'Microsoft.VisualStudio.Workload.VCTools', '--includeRecommended', '--passive', '--norestart'];
const buildToolsUrl = 'https://aka.ms/vs/17/release/vs_BuildTools.exe';
const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
let installation;

function verifyMicrosoftSignature(file) {
  const command = [
    '$signature = Get-AuthenticodeSignature -LiteralPath $env:PRISM_VS_BOOTSTRAPPER',
    'if ($signature.Status -ne "Valid" -or $signature.SignerCertificate.Subject -notmatch "(^|,\\s*)O=Microsoft Corporation(,|$)") { exit 1 }',
  ].join('; ');
  return new Promise((resolve, reject) => {
    execFile(powershell, ['-NoProfile', '-NonInteractive', '-Command', command], {
      env: { ...process.env, PRISM_VS_BOOTSTRAPPER: file },
      timeout: 30000,
      windowsHide: true,
    }, (error) => error ? reject(new Error('无法验证 Microsoft 安装程序的数字签名。')) : resolve());
  });
}

function launchInstaller(file, existingPath) {
  const flags = workloadArgs.join(' ');
  // ShellExecute is needed so a standard Windows user can approve the installer through UAC.
  const command = [
    '$ErrorActionPreference = "Stop"',
    existingPath
      ? `$flags = 'modify --installPath "' + $env:PRISM_VS_INSTALL_PATH + '" ${flags}'`
      : `$flags = '${flags} --wait'`,
    '$installer = Start-Process -FilePath $env:PRISM_VS_EXECUTABLE -ArgumentList $flags -Verb RunAs -Wait -PassThru',
    '[Console]::WriteLine($installer.ExitCode)',
  ].join('; ');
  return new Promise((resolve, reject) => {
    execFile(powershell, ['-NoProfile', '-NonInteractive', '-Command', command], {
      cwd: os.tmpdir(),
      env: { ...process.env, PRISM_VS_EXECUTABLE: file, PRISM_VS_INSTALL_PATH: existingPath || '' },
      windowsHide: true,
    }, (error, stdout) => {
      if (error || !stdout.trim()) {
        reject(new Error('无法启动 Visual Studio 安装程序，请检查 Windows 管理员授权。'));
        return;
      }
      resolve(Number(stdout.trim()));
    });
  });
}

async function install(report) {
  const current = await compiler.detectRuntimes(true);
  if (current.cpp.available) return { message: current.cpp.name, runtimes: current };

  const [existing] = compiler.findVisualStudioInstances([
    '-latest', '-products', 'Microsoft.VisualStudio.Product.BuildTools', '-version', '[17.0,18.0)',
  ]);
  let exitCode;
  if (existing) {
    report('正在添加 C++ 工作负载。请在 Windows 提示时允许安装。');
    exitCode = await launchInstaller(path.join(compiler.vsInstallerDir, 'setup.exe'), existing);
  } else {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'prism-msvc-'));
    try {
      const file = path.join(dir, 'vs_BuildTools.exe');
      report('正在下载 Microsoft C++ 安装程序…');
      const response = await net.fetch(buildToolsUrl, { signal: AbortSignal.timeout(120000) });
      if (!response.ok || !response.body) throw new Error(`Microsoft 下载失败（HTTP ${response.status}）。`);
      await pipeline(response.body, createWriteStream(file));
      await verifyMicrosoftSignature(file);
      report('正在安装 MSVC 和 Windows SDK。请在 Windows 提示时允许安装。');
      exitCode = await launchInstaller(file);
    } finally {
      // The installer directory contains only the bootstrapper we downloaded.
      await fs.unlink(path.join(dir, 'vs_BuildTools.exe')).catch(() => {});
      await fs.rmdir(dir).catch(() => {});
    }
  }

  const runtimes = await compiler.detectRuntimes(true);
  if (exitCode === 3010 || exitCode === 1641) return { message: '请重启 Windows 以完成 C++ 安装。', runtimes };
  if (runtimes.cpp.available) return { message: runtimes.cpp.name, runtimes };
  const message = exitCode === 0
    ? '安装程序已退出。等 Visual Studio Installer 完成后，点击重新检测。'
    : `安装未完成（退出码 ${exitCode}）。可以重试或打开 Microsoft 下载页。`;
  return { message, runtimes };
}

function installCpp(report) {
  if (!installation) installation = install(report).finally(() => { installation = null; });
  return installation;
}

module.exports = { installCpp };
