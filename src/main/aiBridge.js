const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const codex = require('./codexRuntime');

const activeRequests = new Map();

function cancelRequest(requestId) {
  const entry = activeRequests.get(requestId);
  if (!entry) return false;
  try {
    if (entry.abortController) entry.abortController.abort();
    if (entry.child) entry.child.kill();
  } catch (_) {}
  activeRequests.delete(requestId);
  return true;
}

function listLocalCodexModels() {
  const codexDir = codex.getCodexHome();
  let defaultModel = '';
  let defaultEffort = 'medium';
  const models = [];

  try {
    const cfgPath = path.join(codexDir, 'config.toml');
    if (fs.existsSync(cfgPath)) {
      const cfg = fs.readFileSync(cfgPath, 'utf8');
      const m = cfg.match(/^\s*model\s*=\s*"([^"]+)"/m);
      if (m) defaultModel = m[1];
      const e = cfg.match(/^\s*model_reasoning_effort\s*=\s*"([^"]+)"/m);
      if (e) defaultEffort = e[1];
    }
  } catch (_) {}

  try {
    const cachePath = path.join(codexDir, 'models_cache.json');
    if (fs.existsSync(cachePath)) {
      const data = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
      const rawList = data.models || data.data || (Array.isArray(data) ? data : []);
      for (const item of rawList) {
        const slug = typeof item === 'string' ? item : item.slug || item.id || item.name;
        if (slug && !models.includes(slug)) models.push(slug);
      }
    }
  } catch (_) {}

  if (defaultModel && !models.includes(defaultModel)) models.unshift(defaultModel);
  return { defaultModel, defaultEffort, models };
}

function summarizeShellCommand(cmdStr) {
  let raw = String(cmdStr || '').replace(/\s+/g, ' ').trim();
  raw = raw.replace(/^"?[A-Za-z]:\\[^"]*powershell\.exe"?\s*(?:-NoProfile\s*)?(?:-Command\s*)?/i, '').trim();
  if (/Remove-Item|\brm\b|\bdel\b/i.test(raw) && /New-Item|Set-Content|Out-File/i.test(raw)) {
    return '整理工作区文件（删除/新建）';
  }
  if (/Remove-Item|\brm\b|\bdel\b/i.test(raw)) return '删除工作区文件';
  if (/New-Item|Set-Content|Out-File/i.test(raw)) return '创建/写入文件';
  if (/Rename-Item|Move-Item|\bmv\b/i.test(raw)) return '重命名/移动文件';
  if (/Get-ChildItem|\bls\b|\bdir\b/i.test(raw)) return '查看工作区目录';
  if (/cl\.exe|g\+\+|python|node/i.test(raw)) return '运行/验证代码';
  if (/Get-Content|\bcat\b/i.test(raw)) return '读取文件内容';
  return raw.length > 42 ? '执行终端操作：' + raw.slice(0, 38) + '…' : (raw || '执行工作区操作');
}

/**
 * Local Codex CLI bridge:
 * - Agent mode uses `-s workspace-write -C <cwd>` so Codex can create/edit/delete/rename real files!
 * - Read-only modes (ask / diagnose / complete / inline_edit) stay safely `-s read-only`.
 */
function runCodexCli({
  requestId,
  prompt,
  images = [],
  model,
  reasoningEffort,
  sandboxMode = 'read-only',
  cwd,
  onDelta,
  onStatus,
  onToolEvent,
  onWorkspaceMutated,
  onDone,
  onError,
}) {
  const runtime = codex.getRuntime();
  if (!runtime) {
    onError?.('内置 Codex CLI 不完整，请重新安装 PrismCpp。');
    return;
  }
  const safeCwd = cwd && fs.existsSync(cwd) ? cwd : runtime.cwd;
  const args = [
    ...runtime.isolatedAuth,
    'exec',
    '--skip-git-repo-check',
    '--ephemeral',
    '-s',
    sandboxMode,
    '-C',
    safeCwd,
    '--json',
  ];

  for (const img of images || []) {
    if (img && img.filePath && fs.existsSync(img.filePath)) {
      args.push('-i', img.filePath);
    }
  }

  if (model && model.trim()) args.push('-m', model.trim());
  if (reasoningEffort && reasoningEffort.trim()) {
    args.push('-c', `model_reasoning_effort="${reasoningEffort.trim()}"`);
  }
  args.push('-');

  const child = spawn(runtime.command, args, {
    cwd: safeCwd,
    windowsHide: true,
    env: runtime.env,
  });

  activeRequests.set(requestId, { child });
  const label = model && model.trim() ? model.trim() : 'Codex';
  onStatus &&
    onStatus(
      sandboxMode === 'workspace-write'
        ? `${label} (Agent) 正在连接工作区...`
        : `正在连接 ${label}...`
    );

  let buffer = '';
  let stderrText = '';
  let finished = false;
  let mutated = false;

  // Track multi-step agent_message items by id so tool rounds never overwrite prior text
  const messageOrder = [];
  const messageMap = new Map();

  const composeFullText = () =>
    messageOrder
      .map((id) => messageMap.get(id) || '')
      .filter((t) => t.trim().length > 0)
      .join('\n\n');

  const finishOnce = (ok, payload) => {
    if (finished) return;
    finished = true;
    activeRequests.delete(requestId);
    if (mutated && onWorkspaceMutated) onWorkspaceMutated();
    if (ok) onDone && onDone(payload);
    else onError && onError(payload);
  };

  child.stdout.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    let newlineIdx;
    while ((newlineIdx = buffer.indexOf('\n')) !== -1) {
      const rawLine = buffer.slice(0, newlineIdx).trim();
      buffer = buffer.slice(newlineIdx + 1);
      if (!rawLine || !rawLine.startsWith('{')) continue;
      try {
        const evt = JSON.parse(rawLine);
        const item = evt.item || {};

        if (evt.type === 'turn.started') {
          onStatus && onStatus(`${label} 正在分析任务...`);
        } else if (evt.type === 'item.started') {
          if (item.type === 'command_execution') {
            const summary = summarizeShellCommand(item.command);
            onStatus && onStatus(`Agent 正在执行：${summary}`);
            onToolEvent &&
              onToolEvent({
                id: item.id || `cmd_${Date.now()}`,
                kind: 'command',
                label: summary,
                status: 'running',
              });
          } else if (item.type === 'file_change') {
            onStatus && onStatus('Agent 正在修改工作区文件...');
            onToolEvent &&
              onToolEvent({
                id: item.id || `fc_${Date.now()}`,
                kind: 'file',
                label: '修改工作区文件',
                status: 'running',
              });
          }
        } else if (evt.type === 'item.updated' || evt.type === 'item.completed') {
          if (item.type === 'reasoning') {
            onStatus && onStatus(`${label} 推理中...`);
          } else if (item.type === 'command_execution' && evt.type === 'item.completed') {
            mutated = true;
            const summary = summarizeShellCommand(item.command);
            onToolEvent &&
              onToolEvent({
                id: item.id,
                kind: 'command',
                label: summary,
                status: item.exit_code === 0 ? 'done' : 'error',
              });
            onWorkspaceMutated && onWorkspaceMutated();
          } else if (item.type === 'file_change' && evt.type === 'item.completed') {
            mutated = true;
            const files = (item.changes || []).map((c) => path.basename(c.path || '')).filter(Boolean);
            onToolEvent &&
              onToolEvent({
                id: item.id,
                kind: 'file',
                label: files.length ? `已更新 ${files.join(', ')}` : '文件已更新',
                status: 'done',
              });
            onWorkspaceMutated && onWorkspaceMutated();
          } else if (item.type === 'agent_message' && typeof item.text === 'string') {
            const id = item.id || 'msg_default';
            if (!messageMap.has(id)) messageOrder.push(id);
            messageMap.set(id, item.text);
            const full = composeFullText();
            onDelta && onDelta(item.text, full);
          }
        } else if (evt.type === 'error' || evt.type === 'turn.failed') {
          const msg = evt.message || (evt.error && evt.error.message) || 'Codex 执行失败';
          stderrText += '\n' + msg;
        }
      } catch (_) {}
    }
  });

  child.stderr.on('data', (chunk) => (stderrText += chunk.toString('utf8')));
  child.on('error', (err) => finishOnce(false, `无法启动本机 Codex CLI：${err.message}`));

  child.on('close', (code) => {
    const finalText = composeFullText();
    if (finalText) finishOnce(true, { text: finalText, mutated });
    else if (code === 0) finishOnce(true, { text: mutated ? '已按要求完成工作区文件操作。' : '', mutated });
    else finishOnce(false, stderrText.trim() || `Codex CLI 退出码 ${code}，请确认已登录且模型名可用。`);
  });

  try {
    child.stdin.write(prompt, 'utf8');
    child.stdin.end();
  } catch (err) {
    finishOnce(false, `写入 Codex stdin 失败：${err.message}`);
  }
}

// ---- Sandboxed Workspace Tools for Custom API Key Agent Mode ----
function resolveSafePath(workspaceDir, relPath) {
  const root = path.resolve(workspaceDir);
  const resolved = path.resolve(root, relPath || '.');
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    throw new Error('安全限制：禁止访问当前工作区以外的路径');
  }
  return resolved;
}

function listWorkspaceFilesFlat(workspaceDir) {
  const results = [];
  const ignored = new Set(['.git', 'node_modules', '__pycache__', 'logs']);
  function walk(dir, prefix = '') {
    if (!fs.existsSync(dir)) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (ignored.has(e.name)) continue;
      const rel = prefix ? `${prefix}/${e.name}` : e.name;
      if (e.isDirectory()) {
        results.push(rel + '/');
        walk(path.join(dir, e.name), rel);
      } else {
        results.push(rel);
      }
    }
  }
  walk(workspaceDir);
  return results;
}

const API_AGENT_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'list_files',
      description: '列出当前工作区的所有文件和文件夹',
      parameters: { type: 'object', properties: {} },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_file',
      description: '读取工作区内的文件内容',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string', description: '相对工作区的文件路径' } },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'write_file',
      description: '创建新文件或覆写已有文件内容（支持空字符串创建空文件）',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: '相对工作区的文件路径，如 main.cpp 或 app.py' },
          content: { type: 'string', description: '要写入的完整文本内容，可为空字符串' },
        },
        required: ['path', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'delete_path',
      description: '删除工作区内的指定文件或文件夹',
      parameters: {
        type: 'object',
        properties: { path: { type: 'string', description: '相对工作区的路径' } },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'rename_path',
      description: '重命名或移动工作区内的文件/文件夹',
      parameters: {
        type: 'object',
        properties: {
          old_path: { type: 'string' },
          new_path: { type: 'string' },
        },
        required: ['old_path', 'new_path'],
      },
    },
  },
];

function executeApiTool(name, args, workspaceDir) {
  if (name === 'list_files') {
    return { result: JSON.stringify(listWorkspaceFilesFlat(workspaceDir)), mutated: false, label: '查看工作区目录' };
  }
  if (name === 'read_file') {
    const p = resolveSafePath(workspaceDir, args.path);
    const content = fs.readFileSync(p, 'utf8');
    return { result: content, mutated: false, label: `读取 ${args.path}` };
  }
  if (name === 'write_file') {
    const p = resolveSafePath(workspaceDir, args.path);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, args.content ?? '', 'utf8');
    return { result: `OK: 已写入 ${args.path}`, mutated: true, label: `写入 ${args.path}` };
  }
  if (name === 'delete_path') {
    const p = resolveSafePath(workspaceDir, args.path);
    if (p === path.resolve(workspaceDir)) throw new Error('不能删除工作区根目录');
    if (fs.existsSync(p)) fs.rmSync(p, { recursive: true, force: true });
    return { result: `OK: 已删除 ${args.path}`, mutated: true, label: `删除 ${args.path}` };
  }
  if (name === 'rename_path') {
    const oldP = resolveSafePath(workspaceDir, args.old_path);
    const newP = resolveSafePath(workspaceDir, args.new_path);
    fs.mkdirSync(path.dirname(newP), { recursive: true });
    fs.renameSync(oldP, newP);
    return { result: `OK: 已重命名 ${args.old_path} -> ${args.new_path}`, mutated: true, label: `重命名 ${args.old_path}` };
  }
  throw new Error(`未知工具: ${name}`);
}

async function runCustomApi({
  requestId,
  messages,
  baseUrl,
  apiKey,
  model,
  agentMode = false,
  cwd,
  temperature = 0.2,
  maxTokens = 2048,
  onDelta,
  onStatus,
  onToolEvent,
  onWorkspaceMutated,
  onDone,
  onError,
}) {
  if (!apiKey || !apiKey.trim()) {
    onError && onError('尚未填写自定义 API Key，请点右上角设置填入 Key，或切换回本机 Codex CLI。');
    return;
  }

  const controller = new AbortController();
  activeRequests.set(requestId, { abortController: controller });
  const normalizedBase = (baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const endpoint = normalizedBase.endsWith('/chat/completions')
    ? normalizedBase
    : `${normalizedBase}/chat/completions`;

  try {
    // Agent multi-turn tool loop for Custom API Key
    if (agentMode && cwd) {
      const loopMessages = [...messages];
      let anyMutated = false;

      for (let step = 0; step < 8; step++) {
        onStatus && onStatus(step === 0 ? `${model || 'API'} (Agent) 思考中...` : `Agent 正在执行第 ${step + 1} 步...`);
        const res = await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey.trim()}` },
          body: JSON.stringify({
            model: model || 'gpt-4o-mini',
            messages: loopMessages,
            tools: API_AGENT_TOOLS,
            tool_choice: 'auto',
            temperature,
            max_tokens: maxTokens,
            stream: false,
          }),
          signal: controller.signal,
        });

        if (!res.ok) {
          const errBody = await res.text().catch(() => '');
          activeRequests.delete(requestId);
          onError && onError(`API 请求失败 (HTTP ${res.status}): ${errBody.slice(0, 300)}`);
          return;
        }

        const data = await res.json();
        const choiceMsg = data.choices?.[0]?.message;
        if (!choiceMsg) break;

        loopMessages.push(choiceMsg);
        const toolCalls = choiceMsg.tool_calls || [];

        if (toolCalls.length === 0) {
          const finalText = choiceMsg.content || '';
          onDelta && onDelta(finalText, finalText);
          activeRequests.delete(requestId);
          if (anyMutated && onWorkspaceMutated) onWorkspaceMutated();
          onDone && onDone({ text: finalText, mutated: anyMutated });
          return;
        }

        for (const tc of toolCalls) {
          const fnName = tc.function?.name;
          let fnArgs = {};
          try { fnArgs = JSON.parse(tc.function?.arguments || '{}'); } catch (_) {}
          const evtId = tc.id || `api_tool_${Date.now()}_${Math.random()}`;
          try {
            const execRes = executeApiTool(fnName, fnArgs, cwd);
            if (execRes.mutated) {
              anyMutated = true;
              onWorkspaceMutated && onWorkspaceMutated();
            }
            onToolEvent && onToolEvent({ id: evtId, kind: 'file', label: execRes.label, status: 'done' });
            loopMessages.push({ role: 'tool', tool_call_id: tc.id, content: execRes.result });
          } catch (toolErr) {
            onToolEvent && onToolEvent({ id: evtId, kind: 'file', label: `${fnName} 失败`, status: 'error' });
            loopMessages.push({ role: 'tool', tool_call_id: tc.id, content: `ERROR: ${toolErr.message}` });
          }
        }
      }

      activeRequests.delete(requestId);
      onDone && onDone({ text: '已完成工作区文件操作。', mutated: anyMutated });
      return;
    }

    // Standard streaming path (Ask / Diagnose / Inline / Complete)
    onStatus && onStatus(`正在请求 ${model || 'API'}...`);
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey.trim()}` },
      body: JSON.stringify({
        model: model || 'gpt-4o-mini',
        messages,
        temperature,
        max_tokens: maxTokens,
        stream: true,
      }),
      signal: controller.signal,
    });

    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      activeRequests.delete(requestId);
      onError && onError(`API 请求失败 (HTTP ${res.status}): ${errBody.slice(0, 300)}`);
      return;
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder('utf-8');
    let sseBuffer = '';
    let fullText = '';

    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      sseBuffer += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = sseBuffer.indexOf('\n')) !== -1) {
        const line = sseBuffer.slice(0, idx).trim();
        sseBuffer = sseBuffer.slice(idx + 1);
        if (!line.startsWith('data:')) continue;
        const dataStr = line.slice(5).trim();
        if (dataStr === '[DONE]') continue;
        try {
          const parsed = JSON.parse(dataStr);
          const delta = parsed.choices?.[0]?.delta?.content;
          if (typeof delta === 'string' && delta.length > 0) {
            fullText += delta;
            onDelta && onDelta(delta, fullText);
          }
        } catch (_) {}
      }
    }

    activeRequests.delete(requestId);
    onDone && onDone({ text: fullText });
  } catch (err) {
    activeRequests.delete(requestId);
    if (err.name === 'AbortError') onError && onError('已取消本次 AI 请求');
    else onError && onError(`API 网络错误：${err.message}`);
  }
}

function buildSystemPrompt(mode, language = 'cpp', agentMode = false) {
  const langLabel =
    language === 'python'
      ? 'Python 3'
      : language === 'javascript'
      ? 'JavaScript (Node.js)'
      : language === 'typescript'
      ? 'TypeScript'
      : '现代 C++20';
  const fence = language === 'python' ? 'python' : language === 'javascript' ? 'javascript' : 'cpp';

  if (mode === 'diagnose') {
    return [
      `你是 Prism Studio 的专家级 ${langLabel} 报错诊断导师，回答直白精准、不废话叠甲。`,
      '请用简洁中文回复：1. 报错原因；2. 底层原理；3. 修复后的完整文件代码块（方便编辑器红绿 Diff 一键修复）。',
    ].join('\n');
  }
  if (mode === 'inline_edit') {
    return [
      `你是 Prism Studio 的行内代码改写引擎（Cursor Ctrl+K）。`,
      `仅输出修改后的完整 ${langLabel} 文件代码，用单个 \`\`\`${fence} ... \`\`\` 代码块包裹，不要寒暄。`,
    ].join('\n');
  }
  if (mode === 'complete') {
    return `你是 ${langLabel} 幽灵行内补全引擎。只输出紧接在 <CURSOR> 之后应插入的 1~4 行代码，不要解释、不要 markdown 围栏。`;
  }
  if (agentMode) {
    return [
      `你是 Prism Studio 的全能 Agent 编程助手（类似 Cursor Agent，当前主语言：${langLabel}）。`,
      '你**拥有当前工作区的直接读写权限**！当用户要求创建文件、删除文件、清空文件、重命名、整理目录、或直接修改代码时，请**直接动手执行文件操作**，不要推托让用户手动操作！',
      '操作完成后，用简洁直白的中文告诉用户你具体改动了哪些文件（不要叠甲）。如果用户只是聊天或让你讲解知识点，就直接清晰回答。',
    ].join('\n');
  }
  return [
    `你是 Prism Studio 的 AI 编程搭档（当前处于只读 Ask 模式，语言：${langLabel}），说话直白专业不叠甲。`,
    `给出代码方案时请用 \`\`\`${fence} ... \`\`\` 代码块输出完整可运行代码，方便用户点击「Diff 应用」。`,
  ].join('\n');
}

function imageToDataUrl(img) {
  if (img.dataUrl && img.dataUrl.startsWith('data:image/')) return img.dataUrl;
  if (img.filePath && fs.existsSync(img.filePath)) {
    const ext = path.extname(img.filePath).toLowerCase().replace('.', '') || 'png';
    const mime = ext === 'jpg' ? 'image/jpeg' : `image/${ext}`;
    const b64 = fs.readFileSync(img.filePath).toString('base64');
    return `data:${mime};base64,${b64}`;
  }
  return null;
}

function streamAi({
  requestId,
  mode = 'chat',
  agentMode = true,
  language = 'cpp',
  images = [],
  settings,
  userPrompt,
  history = [],
  cwd,
  onDelta,
  onStatus,
  onToolEvent,
  onWorkspaceMutated,
  onDone,
  onError,
}) {
  const isChatAgent = mode === 'chat' && agentMode;
  const sysPrompt = buildSystemPrompt(mode, language, isChatAgent);
  const provider = settings?.provider || 'codex';

  if (provider === 'api') {
    const messages = [{ role: 'system', content: sysPrompt }];
    for (const h of history.slice(-10)) {
      messages.push({ role: h.role === 'assistant' ? 'assistant' : 'user', content: h.content || '' });
    }

    const validImages = (images || []).map(imageToDataUrl).filter(Boolean);
    if (validImages.length > 0) {
      const contentArr = [{ type: 'text', text: userPrompt }];
      for (const url of validImages) {
        contentArr.push({ type: 'image_url', image_url: { url } });
      }
      messages.push({ role: 'user', content: contentArr });
    } else {
      messages.push({ role: 'user', content: userPrompt });
    }

    runCustomApi({
      requestId,
      messages,
      baseUrl: settings.apiBaseUrl,
      apiKey: settings.apiKey,
      model: settings.apiModel,
      agentMode: isChatAgent,
      cwd,
      temperature: mode === 'complete' ? 0.1 : 0.25,
      maxTokens: mode === 'complete' ? 180 : 3072,
      onDelta,
      onStatus,
      onToolEvent,
      onWorkspaceMutated,
      onDone,
      onError,
    });
  } else {
    const parts = [`[SYSTEM]\n${sysPrompt}\n`];
    if (history.length > 0) {
      parts.push('[RECENT CONVERSATION]');
      for (const h of history.slice(-6)) {
        parts.push(`${h.role === 'assistant' ? 'Assistant' : 'User'}: ${h.content}`);
      }
      parts.push('');
    }
    parts.push(`[USER REQUEST]\n${userPrompt}`);

    runCodexCli({
      requestId,
      prompt: parts.join('\n'),
      images,
      model: settings.codexModel || '',
      reasoningEffort: settings.codexEffort,
      sandboxMode: isChatAgent ? 'workspace-write' : 'read-only',
      cwd,
      onDelta,
      onStatus,
      onToolEvent,
      onWorkspaceMutated,
      onDone,
      onError,
    });
  }
}

module.exports = {
  listLocalCodexModels,
  streamAi,
  cancelRequest,
};
