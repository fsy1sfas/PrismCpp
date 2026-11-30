const { spawn, execFile, execFileSync } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');

const VS_SEARCH_PATHS = [
  'C:\\Program Files\\Microsoft Visual Studio\\2022\\Community\\VC\\Auxiliary\\Build\\vcvars64.bat',
  'C:\\Program Files\\Microsoft Visual Studio\\2022\\Professional\\VC\\Auxiliary\\Build\\vcvars64.bat',
  'C:\\Program Files\\Microsoft Visual Studio\\2022\\Enterprise\\VC\\Auxiliary\\Build\\vcvars64.bat',
  'C:\\Program Files (x86)\\Microsoft Visual Studio\\2022\\BuildTools\\VC\\Auxiliary\\Build\\vcvars64.bat',
  'C:\\Program Files\\Microsoft Visual Studio\\18\\Community\\VC\\Auxiliary\\Build\\vcvars64.bat',
];

let cachedMsvcEnv = null;
let cachedClPath = null;
let cachedRuntimes = null;
let activeRunProcess = null;
const vsInstallerDir = path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft Visual Studio', 'Installer');

const utf8Strict = new TextDecoder('utf-8', { fatal: true });
const gbkDecoder = new TextDecoder('gb18030');

function decodeSmart(buf) {
  try {
    return utf8Strict.decode(buf);
  } catch (_) {
    return gbkDecoder.decode(buf);
  }
}

function findVisualStudioInstances(args) {
  try {
    return execFileSync(path.join(vsInstallerDir, 'vswhere.exe'), [...args, '-utf8', '-property', 'installationPath'], {
      encoding: 'utf8', timeout: 4000, windowsHide: true,
    }).trim().split(/\r?\n/).filter(Boolean);
  } catch (_) {
    return [];
  }
}

function findClInEnv(env) {
  const pathVal = env.Path || env.PATH || '';
  for (const dir of pathVal.split(';')) {
    if (!dir) continue;
    const candidate = path.join(dir.trim(), 'cl.exe');
    if (fs.existsSync(candidate)) return candidate;
  }
  return null;
}

function loadVcvars(vcvars) {
  return new Promise((resolve) => {
    execFile(process.env.ComSpec || 'cmd.exe', ['/d', '/u', '/c', 'call "%PRISM_VCVARS%" >nul && set'], {
      env: { ...process.env, PRISM_VCVARS: vcvars },
      encoding: 'utf16le',
      maxBuffer: 6 * 1024 * 1024,
      timeout: 30000,
      windowsHide: true,
      windowsVerbatimArguments: true,
    }, (err, stdout) => {
      if (err || !stdout) {
        resolve(null);
        return;
      }
      const env = {};
      for (const line of stdout.split(/\r?\n/)) {
        const idx = line.indexOf('=');
        if (idx > 0) env[line.slice(0, idx)] = line.slice(idx + 1);
      }
      delete env.PRISM_VCVARS;
      resolve(env);
    });
  });
}

async function loadMsvcEnv() {
  if (cachedMsvcEnv) return cachedMsvcEnv;
  const instances = findVisualStudioInstances(['-products', '*', '-requires', 'Microsoft.VisualStudio.Component.VC.Tools.x86.x64']);
  const candidates = new Set([
    ...instances.map((dir) => path.join(dir, 'VC', 'Auxiliary', 'Build', 'vcvars64.bat')),
    ...VS_SEARCH_PATHS,
  ]);
  for (const vcvars of candidates) {
    if (!fs.existsSync(vcvars)) continue;
    const env = await loadVcvars(vcvars);
    const cl = env && findClInEnv(env);
    if (cl && env.INCLUDE && env.LIB) {
      cachedClPath = cl;
      cachedMsvcEnv = env;
      return env;
    }
  }
  const cl = findClInEnv(process.env);
  if (!cl || !process.env.INCLUDE || !process.env.LIB) return null;
  cachedClPath = cl;
  cachedMsvcEnv = { ...process.env };
  return cachedMsvcEnv;
}

function probeCommand(cmd, versionArgs = ['--version']) {
  return new Promise((resolve) => {
    execFile(cmd, versionArgs, { windowsHide: true, timeout: 4000 }, (err, stdout, stderr) => {
      if (err) {
        resolve(null);
        return;
      }
      const ver = (stdout || stderr || '').trim().split(/\r?\n/)[0] || cmd;
      resolve({ cmd, version: ver });
    });
  });
}

async function detectRuntimes(refresh = false) {
  if (refresh) {
    cachedMsvcEnv = null;
    cachedClPath = null;
    cachedRuntimes = null;
  }
  if (cachedRuntimes) return cachedRuntimes;

  // 1. C++ compiler
  let cpp = { available: false, type: 'none', name: '未检测到 C++ 编译器' };
  const env = await loadMsvcEnv();
  if (env) cpp = { available: true, type: 'msvc', name: 'MSVC x64 就绪', fullName: 'Visual Studio MSVC (x64)' };
  if (!cpp.available) {
    for (const tool of ['g++', 'clang++']) {
      const hit = await probeCommand(tool, ['--version']);
      if (hit) {
        cpp = { available: true, type: tool, name: `${tool} 就绪`, fullName: hit.version };
        break;
      }
    }
  }

  // 2. Python
  let python = { available: false, cmd: null, name: '未检测到 Python' };
  for (const pyCmd of ['python', 'py', 'python3']) {
    const hit = await probeCommand(pyCmd, ['--version']);
    if (hit && /python/i.test(hit.version)) {
      python = { available: true, cmd: pyCmd, name: hit.version.replace(/^Python\s+/i, 'Python '), fullName: hit.version };
      break;
    }
  }

  // 3. Node.js
  let node = { available: false, cmd: null, name: '未检测到 Node.js' };
  const nodeHit = await probeCommand('node', ['--version']);
  if (nodeHit) {
    node = { available: true, cmd: 'node', name: `Node ${nodeHit.version}`, fullName: `Node.js ${nodeHit.version}` };
  }

  cachedRuntimes = { cpp, python, node };
  return cachedRuntimes;
}

function parseCppDiagnostics(rawOutput, targetFilePath) {
  const diagnostics = [];
  const lines = rawOutput.split(/\r?\n/);
  const baseName = path.basename(targetFilePath).toLowerCase();

  const msvcRe = /^(.+?)\((\d+)(?:,(\d+))?\)\s*:\s*(fatal error|error|warning|note)\s+([A-Z]+\d+)\s*:\s*(.+)$/i;
  const lnkRe = /^(.+?)\s*:\s*(fatal error|error|warning)\s+(LNK\d+)\s*:\s*(.+)$/i;
  const gccRe = /^(.+?):(\d+):(\d+):\s*(fatal error|error|warning|note):\s*(.+)$/i;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;

    let m = trimmed.match(msvcRe);
    if (m) {
      const severityRaw = m[4].toLowerCase();
      diagnostics.push({
        file: m[1].trim(),
        isCurrentFile: path.basename(m[1].trim()).toLowerCase() === baseName,
        line: parseInt(m[2], 10),
        column: m[3] ? parseInt(m[3], 10) : 1,
        severity: severityRaw.includes('error') ? 'error' : severityRaw === 'warning' ? 'warning' : 'info',
        code: m[5],
        message: m[6].trim(),
        raw: trimmed,
      });
      continue;
    }

    m = trimmed.match(gccRe);
    if (m) {
      const severityRaw = m[4].toLowerCase();
      diagnostics.push({
        file: m[1].trim(),
        isCurrentFile: path.basename(m[1].trim()).toLowerCase() === baseName,
        line: parseInt(m[2], 10),
        column: parseInt(m[3], 10),
        severity: severityRaw.includes('error') ? 'error' : severityRaw === 'warning' ? 'warning' : 'info',
        code: 'CPP',
        message: m[5].trim(),
        raw: trimmed,
      });
      continue;
    }

    m = trimmed.match(lnkRe);
    if (m) {
      const severityRaw = m[2].toLowerCase();
      diagnostics.push({
        file: targetFilePath,
        isCurrentFile: true,
        line: 1,
        column: 1,
        severity: severityRaw.includes('error') ? 'error' : 'warning',
        code: m[3],
        message: m[4].trim(),
        raw: trimmed,
      });
    }
  }
  return diagnostics;
}

function parsePythonDiagnostics(stderrText, targetFilePath) {
  if (!stderrText || !stderrText.trim()) return [];
  const lines = stderrText.split(/\r?\n/);
  const baseName = path.basename(targetFilePath).toLowerCase();

  let lastMatchingLine = null;
  let lastAnyLine = null;
  let errorCode = 'PythonError';
  let errorMessage = '';

  const fileLineRe = /^\s*File\s+"(.+?)",\s+line\s+(\d+)/i;
  const errLineRe = /^([A-Za-z_]\w*(?:Error|Exception|Warning|Interrupt)):\s*(.*)$/;

  for (const line of lines) {
    const fm = line.match(fileLineRe);
    if (fm) {
      const fPath = fm[1];
      const ln = parseInt(fm[2], 10);
      lastAnyLine = ln;
      if (path.basename(fPath).toLowerCase() === baseName) {
        lastMatchingLine = ln;
      }
      continue;
    }
    const em = line.trim().match(errLineRe);
    if (em) {
      errorCode = em[1];
      errorMessage = em[2] || em[1];
    }
  }

  const targetLine = lastMatchingLine || lastAnyLine;
  if (!targetLine && !errorMessage) return [];

  return [
    {
      file: targetFilePath,
      isCurrentFile: true,
      line: targetLine || 1,
      column: 1,
      severity: 'error',
      code: errorCode,
      message: errorMessage || stderrText.trim().split(/\r?\n/).pop(),
      raw: stderrText.trim(),
    },
  ];
}

function parseNodeDiagnostics(stderrText, targetFilePath) {
  if (!stderrText || !stderrText.trim()) return [];
  const lines = stderrText.split(/\r?\n/);
  const baseName = path.basename(targetFilePath).toLowerCase();

  let targetLine = null;
  let targetCol = 1;
  let errorCode = 'JSError';
  let errorMessage = '';

  for (const line of lines) {
    // Pattern 1: C:\path\file.js:12
    const m1 = line.match(/^(.+\.(?:js|mjs|cjs)):(\d+)(?::(\d+))?/i);
    if (m1 && path.basename(m1[1]).toLowerCase() === baseName && !targetLine) {
      targetLine = parseInt(m1[2], 10);
      targetCol = m1[3] ? parseInt(m1[3], 10) : 1;
    }
    // Pattern 2: at foo (C:\path\file.js:12:5)
    const m2 = line.match(/\((.+?\.(?:js|mjs|cjs)):(\d+):(\d+)\)/i);
    if (m2 && path.basename(m2[1]).toLowerCase() === baseName && !targetLine) {
      targetLine = parseInt(m2[2], 10);
      targetCol = parseInt(m2[3], 10);
    }
    const em = line.trim().match(/^([A-Za-z_]\w*Error):\s*(.+)$/);
    if (em) {
      errorCode = em[1];
      errorMessage = em[2];
    }
  }

  if (!targetLine && !errorMessage) return [];
  return [
    {
      file: targetFilePath,
      isCurrentFile: true,
      line: targetLine || 1,
      column: targetCol,
      severity: 'error',
      code: errorCode,
      message: errorMessage || 'JavaScript 运行报错',
      raw: stderrText.trim(),
    },
  ];
}

async function compileCpp({ filePath, cppStd = 'c++20' }) {
  const startTime = Date.now();
  const runtimes = await detectRuntimes();
  const compiler = runtimes.cpp;

  if (!compiler.available) {
    return {
      success: false,
      durationMs: 0,
      rawOutput: '未找到可用的 C++ 编译器（未检测到 VS 2022 MSVC 或 g++）。',
      diagnostics: [{ file: filePath, isCurrentFile: true, line: 1, column: 1, severity: 'error', code: 'NO_COMPILER', message: '未检测到本地 C++ 编译器', raw: '' }],
      exePath: null,
    };
  }

  const buildDir = path.join(os.tmpdir(), 'prism-studio-build');
  fs.mkdirSync(buildDir, { recursive: true });
  const stem = path.basename(filePath, path.extname(filePath)).replace(/[^\w\u4e00-\u9fa5-]/g, '_');
  const exePath = path.join(buildDir, `${stem}_${Date.now().toString(36)}.exe`);
  const objDir = path.join(buildDir, 'obj') + path.sep;
  fs.mkdirSync(objDir, { recursive: true });

  try {
    const oldFiles = fs.readdirSync(buildDir).filter((f) => f.endsWith('.exe'));
    if (oldFiles.length > 15) {
      oldFiles.slice(0, oldFiles.length - 10).forEach((f) => {
        try { fs.unlinkSync(path.join(buildDir, f)); } catch (_) {}
      });
    }
  } catch (_) {}

  if (compiler.type === 'msvc') {
    const env = await loadMsvcEnv();
    const stdFlag = cppStd === 'c++23' ? '/std:c++latest' : cppStd === 'c++17' ? '/std:c++17' : '/std:c++20';
    const args = ['/nologo', '/EHsc', '/utf-8', '/W3', '/Zi', '/diagnostics:column', stdFlag, `/Fo:${objDir}`, `/Fe:${exePath}`, `/Fd:${path.join(buildDir, 'vc.pdb')}`, filePath];

    return new Promise((resolve) => {
      const child = spawn(cachedClPath || 'cl.exe', args, { cwd: path.dirname(filePath), env, windowsHide: true });
      const chunks = [];
      child.stdout.on('data', (c) => chunks.push(c));
      child.stderr.on('data', (c) => chunks.push(c));
      child.on('error', (err) => resolve({ success: false, durationMs: Date.now() - startTime, rawOutput: `启动 cl.exe 失败: ${err.message}`, diagnostics: [], exePath: null }));
      child.on('close', (code) => {
        const out = decodeSmart(Buffer.concat(chunks));
        const diagnostics = parseCppDiagnostics(out, filePath);
        const success = code === 0 && fs.existsSync(exePath);
        resolve({ success, exitCode: code, durationMs: Date.now() - startTime, rawOutput: out.trim(), diagnostics, exePath: success ? exePath : null, compilerName: compiler.fullName || compiler.name });
      });
    });
  } else {
    const stdFlag = cppStd === 'c++23' ? '-std=c++23' : cppStd === 'c++17' ? '-std=c++17' : '-std=c++20';
    const args = [stdFlag, '-Wall', '-Wextra', '-finput-charset=UTF-8', '-o', exePath, filePath];
    return new Promise((resolve) => {
      const child = spawn(compiler.type, args, { cwd: path.dirname(filePath), windowsHide: true });
      const chunks = [];
      child.stdout.on('data', (c) => chunks.push(c));
      child.stderr.on('data', (c) => chunks.push(c));
      child.on('close', (code) => {
        const out = decodeSmart(Buffer.concat(chunks));
        const diagnostics = parseCppDiagnostics(out, filePath);
        const success = code === 0 && fs.existsSync(exePath);
        resolve({ success, exitCode: code, durationMs: Date.now() - startTime, rawOutput: out.trim(), diagnostics, exePath: success ? exePath : null, compilerName: compiler.name });
      });
    });
  }
}

function stopRunningProgram() {
  if (activeRunProcess) {
    try { activeRunProcess.kill(); } catch (_) {}
    activeRunProcess = null;
    return true;
  }
  return false;
}

function runCompiledExe({ exePath, cwd, onStdout, onStderr, onExit }) {
  stopRunningProgram();
  const startTime = Date.now();
  const child = spawn(exePath, [], { cwd: cwd || path.dirname(exePath), windowsHide: true, env: { ...process.env } });
  activeRunProcess = child;

  child.stdout.on('data', (chunk) => onStdout && onStdout(decodeSmart(chunk)));
  child.stderr.on('data', (chunk) => onStderr && onStderr(decodeSmart(chunk)));
  child.on('error', (err) => {
    activeRunProcess = null;
    onStderr && onStderr(`\n[进程启动错误] ${err.message}\n`);
    onExit && onExit({ exitCode: -1, durationMs: Date.now() - startTime, diagnostics: [] });
  });
  child.on('close', (code, signal) => {
    if (activeRunProcess === child) activeRunProcess = null;
    onExit && onExit({ exitCode: code, signal, durationMs: Date.now() - startTime, diagnostics: [] });
  });
  return true;
}

/**
 * Run Python (.py) or Node.js (.js/.mjs/.cjs) script directly with live streaming + traceback diagnostics!
 */
async function runScript({ filePath, language, cwd, onStdout, onStderr, onExit }) {
  stopRunningProgram();
  const runtimes = await detectRuntimes();
  const startTime = Date.now();

  let cmd = null;
  let args = [];
  const env = { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' };

  if (language === 'python') {
    if (!runtimes.python.available) {
      return { started: false, error: '未检测到本机 Python，请先安装 Python 3。' };
    }
    cmd = runtimes.python.cmd;
    args = ['-u', filePath];
  } else if (language === 'javascript') {
    if (!runtimes.node.available) {
      return { started: false, error: '未检测到本机 Node.js。' };
    }
    cmd = runtimes.node.cmd;
    args = [filePath];
  } else {
    return { started: false, error: `暂不支持直接运行 ${language} 文件。` };
  }

  const child = spawn(cmd, args, {
    cwd: cwd || path.dirname(filePath),
    windowsHide: true,
    env,
  });
  activeRunProcess = child;

  let stderrAccum = '';
  child.stdout.on('data', (chunk) => onStdout && onStdout(decodeSmart(chunk)));
  child.stderr.on('data', (chunk) => {
    const text = decodeSmart(chunk);
    stderrAccum += text;
    onStderr && onStderr(text);
  });

  child.on('error', (err) => {
    activeRunProcess = null;
    onStderr && onStderr(`\n[启动失败] ${err.message}\n`);
    onExit && onExit({ exitCode: -1, durationMs: Date.now() - startTime, diagnostics: [] });
  });

  child.on('close', (code, signal) => {
    if (activeRunProcess === child) activeRunProcess = null;
    const diagnostics =
      code !== 0
        ? language === 'python'
          ? parsePythonDiagnostics(stderrAccum, filePath)
          : parseNodeDiagnostics(stderrAccum, filePath)
        : [];
    onExit &&
      onExit({
        exitCode: code,
        signal,
        durationMs: Date.now() - startTime,
        diagnostics,
        rawError: stderrAccum.trim(),
      });
  });

  return { started: true, runtimeName: language === 'python' ? runtimes.python.name : runtimes.node.name };
}

function sendRunStdin(inputText) {
  if (!activeRunProcess || !activeRunProcess.stdin || activeRunProcess.stdin.destroyed) return false;
  try {
    activeRunProcess.stdin.write(inputText + '\n');
    return true;
  } catch (_) {
    return false;
  }
}

module.exports = {
  detectRuntimes,
  findVisualStudioInstances,
  vsInstallerDir,
  detectCompiler: async () => (await detectRuntimes()).cpp,
  loadMsvcEnv,
  compileCpp,
  runCompiledExe,
  runScript,
  sendRunStdin,
  stopRunningProgram,
  parseCppDiagnostics,
  parsePythonDiagnostics,
  parseNodeDiagnostics,
};
