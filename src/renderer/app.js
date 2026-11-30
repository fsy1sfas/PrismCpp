/* ============================================================
   Prism Studio — Multi-Language Liquid Glass AI IDE Controller
   Supports: C++ (MSVC), Python 3, Node.js + 1-Click Model & Theme Switcher
   ============================================================ */

(function () {
  const api = window.prismApi;

  const THEME_META = {
    glacier: { label: '冰川琉璃', icon: '☀', monacoTheme: 'prism-glacier-light' },
    obsidian: { label: '曜石雾面', icon: '☾', monacoTheme: 'prism-obsidian-dark' },
    porcelain: { label: '暖瓷晨雾', icon: '❀', monacoTheme: 'prism-porcelain-warm' },
  };
  const THEME_ORDER = ['glacier', 'obsidian', 'porcelain'];

  const state = {
    settings: null,
    runtimes: null,
    codexCatalog: { defaultModel: '', defaultEffort: '', models: [] },
    codexStatus: null,
    workspaceDir: '',
    tree: [],
    openTabs: [], // { path, name, ext, language, content, savedContent, model, viewState }
    activePath: null,
    editor: null,
    diffEditor: null,
    diffOriginalModel: null,
    diffModifiedModel: null,
    pendingDiffCode: null,
    diagnostics: [],
    decorationIds: [],
    inlineErrorWidgets: [],
    tabEnabled: true,
    forceAiTab: false,
    isCompiling: false,
    isRunning: false,
    chatStore: { activeSessionId: null, sessions: [] },
    pendingImages: [], // { filePath, fileUrl, name, mimeType }
    activeStreams: new Map(),
    activeChatReqId: null,
    activeCrystalReqId: null,
    activeInlineReqId: null,
    crystalDiagnostic: null,
    crystalFixCode: null,
    crystalFullText: '',
    crystalDragged: false,
  };

  const $ = (id) => document.getElementById(id);

  function detectLanguageFromPath(filePath) {
    const ext = (filePath.split('.').pop() || '').toLowerCase();
    if (['cpp', 'cc', 'cxx', 'c', 'h', 'hpp', 'hxx'].includes(ext)) return 'cpp';
    if (ext === 'py') return 'python';
    if (['js', 'mjs', 'cjs'].includes(ext)) return 'javascript';
    if (ext === 'ts') return 'typescript';
    if (ext === 'lua') return 'lua';
    if (ext === 'html' || ext === 'htm') return 'html';
    if (ext === 'css') return 'css';
    if (ext === 'json') return 'json';
    if (ext === 'md') return 'markdown';
    return 'plaintext';
  }

  function langDisplayName(lang) {
    const map = {
      cpp: 'C++',
      python: 'Python',
      javascript: 'Node.js',
      typescript: 'TypeScript',
      lua: 'Lua',
      html: 'HTML',
      css: 'CSS',
      json: 'JSON',
      markdown: 'Markdown',
    };
    return map[lang] || 'Text';
  }

  function showToast(msg) {
    const c = $('toastContainer');
    const el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    c.appendChild(el);
    setTimeout(() => {
      el.style.opacity = '0';
      el.style.transform = 'translateY(8px)';
      el.style.transition = 'all 0.25s ease';
      setTimeout(() => el.remove(), 260);
    }, 2300);
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function extractFirstCodeBlock(text) {
    if (!text) return null;
    const re = /```(?:[a-zA-Z0-9_+-]*)?\s*\r?\n([\s\S]*?)```/gi;
    let best = null;
    let m;
    while ((m = re.exec(text)) !== null) {
      const code = m[1].trim();
      if (code && (!best || code.length > best.length)) best = code;
    }
    return best;
  }

  function renderMarkdown(mdText, { showDiffApply = true } = {}) {
    if (!mdText) return '';
    const codeBlocks = [];
    let replaced = mdText.replace(/```([a-zA-Z0-9_+-]*)\r?\n([\s\S]*?)```/g, (_, lang, code) => {
      const idx = codeBlocks.length;
      codeBlocks.push({ lang: lang || 'code', code: code.replace(/\s+$/, '') });
      return `@@CODEBLOCK_${idx}@@`;
    });

    replaced = escapeHtml(replaced);
    replaced = replaced.replace(/`([^`\n]+)`/g, '<code class="inline-code">$1</code>');
    replaced = replaced.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');

    const lines = replaced.split(/\r?\n/);
    const htmlParts = [];
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      if (/^@@CODEBLOCK_(\d+)@@$/.test(trimmed)) {
        htmlParts.push(trimmed);
      } else if (/^#{1,4}\s+/.test(trimmed)) {
        htmlParts.push(`<h4>${trimmed.replace(/^#{1,4}\s+/, '')}</h4>`);
      } else {
        htmlParts.push(`<p>${line}</p>`);
      }
    }

    let finalHtml = htmlParts.join('');
    codeBlocks.forEach((blk, idx) => {
      const encoded = encodeURIComponent(blk.code);
      const actions = showDiffApply
        ? `<button class="code-action-btn primary" data-code-action="diff" data-code="${encoded}">✦ Diff 应用</button>
           <button class="code-action-btn" data-code-action="insert" data-code="${encoded}">插入</button>
           <button class="code-action-btn" data-code-action="copy" data-code="${encoded}">复制</button>`
        : `<button class="code-action-btn" data-code-action="copy" data-code="${encoded}">复制</button>`;

      const card = `<div class="code-card">
        <div class="code-card-head">
          <span>${escapeHtml(blk.lang)}</span>
          <div class="code-card-actions">${actions}</div>
        </div>
        <pre><code>${escapeHtml(blk.code)}</code></pre>
      </div>`;
      finalHtml = finalHtml.replace(`@@CODEBLOCK_${idx}@@`, card);
    });

    return finalHtml;
  }

  function wireCodeCardActions(container) {
    container.querySelectorAll('[data-code-action]').forEach((btn) => {
      if (btn.dataset.wired) return;
      btn.dataset.wired = '1';
      btn.addEventListener('click', () => {
        const action = btn.dataset.codeAction;
        const code = decodeURIComponent(btn.dataset.code || '');
        if (action === 'copy') {
          navigator.clipboard.writeText(code);
          showToast('代码已复制到剪贴板');
        } else if (action === 'insert') {
          if (state.editor) {
            state.editor.executeEdits('prism-ai-insert', [{ range: state.editor.getSelection(), text: code }]);
            state.editor.focus();
            showToast('已插入到光标位置');
          }
        } else if (action === 'diff') {
          openDiffReview(code, '来自 Prism AI 的代码建议');
        }
      });
    });
  }

  // ---- Theme System ----
  function applyTheme(themeKey) {
    const key = THEME_META[themeKey] ? themeKey : 'glacier';
    document.documentElement.setAttribute('data-theme', key);
    const meta = THEME_META[key];
    $('themeIcon').textContent = meta.icon;
    $('themeLabel').textContent = meta.label;
    if (window.monaco && window.monaco.editor) {
      monaco.editor.setTheme(meta.monacoTheme);
    }
    setThemeSegment(key);
  }

  // ---- AI IPC ----
  function initAiListeners() {
    api.ai.onStatus(({ requestId, status }) => {
      const h = state.activeStreams.get(requestId);
      h && h.onStatus && h.onStatus(status);
    });
    api.ai.onTool(({ requestId, toolEvent }) => {
      const h = state.activeStreams.get(requestId);
      h && h.onTool && h.onTool(toolEvent);
    });
    api.ai.onDelta(({ requestId, delta, fullText }) => {
      const h = state.activeStreams.get(requestId);
      h && h.onDelta && h.onDelta(delta, fullText);
    });
    api.ai.onDone(({ requestId, text, mutated }) => {
      const h = state.activeStreams.get(requestId);
      state.activeStreams.delete(requestId);
      h && h.onDone && h.onDone(text, mutated);
    });
    api.ai.onError(({ requestId, error }) => {
      const h = state.activeStreams.get(requestId);
      state.activeStreams.delete(requestId);
      h && h.onError && h.onError(error);
    });
  }

  function startAiRequest({ mode, agentMode, language, images = [], prompt, history = [], onStatus, onTool, onDelta, onDone, onError }) {
    const requestId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const activeTab = getActiveTab();
    state.activeStreams.set(requestId, { onStatus, onTool, onDelta, onDone, onError });
    api.ai.stream({
      requestId,
      mode,
      agentMode,
      language: language || (activeTab ? activeTab.language : 'cpp'),
      images,
      prompt,
      history,
      cwd: state.workspaceDir,
    });
    return requestId;
  }

  // ---- Live Workspace Sync (auto-reloads tree, closes deleted tabs, refreshes AI-edited files!) ----
  function flattenFilePaths(nodes, out = []) {
    for (const n of nodes || []) {
      if (n.type === 'file') out.push(n.path);
      else if (n.type === 'dir' && n.children) flattenFilePaths(n.children, out);
    }
    return out;
  }

  async function syncWorkspaceFromDisk(nextTree) {
    if (nextTree) state.tree = nextTree;
    else if (state.workspaceDir) state.tree = await api.workspace.refresh(state.workspaceDir);

    const alivePaths = new Set(flattenFilePaths(state.tree));
    const removedTabs = state.openTabs.filter((t) => !alivePaths.has(t.path));

    // Close any tab whose file was deleted by AI/external tool
    for (const t of removedTabs) {
      const idx = state.openTabs.indexOf(t);
      if (idx !== -1) state.openTabs.splice(idx, 1);
      t.model && t.model.dispose();
      if (state.activePath === t.path) state.activePath = null;
    }

    // Reload modified content for surviving open tabs (when unchanged locally or externally overwritten)
    for (const tab of state.openTabs) {
      try {
        const diskContent = await api.fs.readFile(tab.path);
        if (diskContent !== tab.content) {
          const prevPos = state.activePath === tab.path && state.editor ? state.editor.getPosition() : null;
          tab.content = diskContent;
          tab.savedContent = diskContent;
          tab.model.setValue(diskContent);
          if (prevPos && state.activePath === tab.path && state.editor) {
            state.editor.setPosition(prevPos);
          }
        }
      } catch (_) {}
    }

    // If active file was deleted, automatically open another remaining/newly created file!
    if (!state.activePath) {
      const fallbackTab = state.openTabs[0];
      if (fallbackTab) {
        await openFile(fallbackTab.path);
      } else {
        const firstNew = findFirstCodeFile(state.tree);
        if (firstNew) {
          await openFile(firstNew.path);
        } else if (state.editor) {
          const emptyModel = monaco.editor.createModel('', 'cpp');
          state.editor.setModel(emptyModel);
          clearDiagnosticsVisuals();
        }
      }
    }

    renderFileTree();
    renderTabs();
    updateRuntimeUiForActiveTab();
  }

  // ---- Runner IPC ----
  function initRunnerListeners() {
    api.runner.onStdout((chunk) => appendConsole(chunk));
    api.runner.onStderr((chunk) => appendConsole(chunk));
    api.runner.onExit(({ exitCode, durationMs, diagnostics, rawError }) => {
      state.isRunning = false;
      $('btnStop').classList.add('hidden');
      const sec = ((durationMs || 0) / 1000).toFixed(2);
      appendConsole(`\n[程序已退出 · 退出码 ${exitCode} · 耗时 ${sec}s]\n`);
      $('runMetaBadge').textContent = `运行完成 · 退出码 ${exitCode} (${sec}s)`;

      if (rawError) $('compilerRawLog').textContent = rawError;
      if (diagnostics && diagnostics.length > 0) {
        applyDiagnostics(diagnostics);
        showToast(`检测到运行报错（第 ${diagnostics[0].line} 行），点击行旁「✦ AI 诊断」可弹出水晶诊断卡`);
      }
    });
  }

  function appendConsole(text) {
    const el = $('outputLog');
    el.textContent += text;
    el.scrollTop = el.scrollHeight;
  }

  function setConsole(text) {
    const el = $('outputLog');
    el.textContent = text;
    el.scrollTop = el.scrollHeight;
  }

  function switchConsoleTab(tabName) {
    document.querySelectorAll('.console-tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tabName));
    $('tabOutput').classList.toggle('active', tabName === 'output');
    $('tabProblems').classList.toggle('active', tabName === 'problems');
    $('tabCompilerLog').classList.toggle('active', tabName === 'compilerLog');
  }

  // ---- Monaco Editor Setup (3 Refined Glass Themes) ----
  function initMonaco() {
    return new Promise((resolve) => {
      window.require.config({ paths: { vs: './vendor/monaco/vs' } });
      window.require(['vs/editor/editor.main'], () => {
        // 1) Glacier Light Liquid Glass
        monaco.editor.defineTheme('prism-glacier-light', {
          base: 'vs',
          inherit: true,
          rules: [
            { token: 'comment', foreground: '7f8ca3', fontStyle: 'italic' },
            { token: 'keyword', foreground: '0058c6', fontStyle: 'bold' },
            { token: 'keyword.directive', foreground: '7c3aed' },
            { token: 'string', foreground: '0f766e' },
            { token: 'number', foreground: 'b45309' },
            { token: 'type', foreground: '0369a1' },
            { token: 'identifier', foreground: '171c26' },
            { token: 'delimiter', foreground: '64748b' },
          ],
          colors: {
            'editor.background': '#00000000',
            'editor.foreground': '#171c26',
            'editorLineNumber.foreground': '#94a3b8',
            'editorLineNumber.activeForeground': '#0071e3',
            'editor.lineHighlightBackground': '#0f172a09',
            'editorCursor.foreground': '#0071e3',
            'editor.selectionBackground': '#0071e326',
            'editorSuggestWidget.background': '#fffffff0',
            'editorSuggestWidget.border': '#cbd5e1',
            'editorSuggestWidget.selectedBackground': '#0071e31c',
            'editorGutter.background': '#00000000',
            'diffEditor.insertedTextBackground': '#10b98126',
            'diffEditor.removedTextBackground': '#e11d4822',
          },
        });

        // 2) Obsidian Neutral Smoked Dark Glass (zero neon!)
        monaco.editor.defineTheme('prism-obsidian-dark', {
          base: 'vs-dark',
          inherit: true,
          rules: [
            { token: 'comment', foreground: '687285', fontStyle: 'italic' },
            { token: 'keyword', foreground: '7cb7ff', fontStyle: 'bold' },
            { token: 'keyword.directive', foreground: 'c4b5fd' },
            { token: 'string', foreground: '7ee0b4' },
            { token: 'number', foreground: 'f3c87b' },
            { token: 'type', foreground: '93c5fd' },
            { token: 'identifier', foreground: 'e8edf5' },
            { token: 'delimiter', foreground: '8b95a7' },
          ],
          colors: {
            'editor.background': '#00000000',
            'editor.foreground': '#e8edf5',
            'editorLineNumber.foreground': '#535c6e',
            'editorLineNumber.activeForeground': '#93c5fd',
            'editor.lineHighlightBackground': '#ffffff09',
            'editorCursor.foreground': '#60a5fa',
            'editor.selectionBackground': '#3b82f636',
            'editorSuggestWidget.background': '#1b1e26f2',
            'editorSuggestWidget.border': '#ffffff1c',
            'editorSuggestWidget.selectedBackground': '#3b82f62e',
            'editorGutter.background': '#00000000',
            'diffEditor.insertedTextBackground': '#10b9812c',
            'diffEditor.removedTextBackground': '#f43f5e2c',
          },
        });

        // 3) Porcelain Warm Editorial Glass
        monaco.editor.defineTheme('prism-porcelain-warm', {
          base: 'vs',
          inherit: true,
          rules: [
            { token: 'comment', foreground: '9a8b7e', fontStyle: 'italic' },
            { token: 'keyword', foreground: 'b44b1f', fontStyle: 'bold' },
            { token: 'keyword.directive', foreground: '7c3aed' },
            { token: 'string', foreground: '0f766e' },
            { token: 'number', foreground: 'b45309' },
            { token: 'type', foreground: '1d4ed8' },
            { token: 'identifier', foreground: '26201c' },
          ],
          colors: {
            'editor.background': '#00000000',
            'editor.foreground': '#26201c',
            'editorLineNumber.foreground': '#a6988b',
            'editorLineNumber.activeForeground': '#c25e2c',
            'editor.lineHighlightBackground': '#44312008',
            'editorCursor.foreground': '#c25e2c',
            'editor.selectionBackground': '#c25e2c24',
            'editorSuggestWidget.background': '#fffcf7f5',
            'editorSuggestWidget.border': '#e2d7ca',
            'editorGutter.background': '#00000000',
            'diffEditor.insertedTextBackground': '#10b98126',
            'diffEditor.removedTextBackground': '#be123c22',
          },
        });

        const initialTheme = THEME_META[state.settings.theme]?.monacoTheme || 'prism-glacier-light';
        state.editor = monaco.editor.create($('monacoContainer'), {
          value: '',
          language: 'cpp',
          theme: initialTheme,
          fontFamily: '"Cascadia Code", "JetBrains Mono", "Consolas", monospace',
          fontSize: state.settings.fontSize || 15,
          fontLigatures: true,
          lineHeight: 24,
          minimap: { enabled: false },
          smoothScrolling: true,
          cursorSmoothCaretAnimation: 'on',
          cursorBlinking: 'smooth',
          roundedSelection: true,
          padding: { top: 14, bottom: 24 },
          glyphMargin: true,
          contextmenu: false,
          automaticLayout: true,
          bracketPairColorization: { enabled: true },
          inlineSuggest: { enabled: true },
          quickSuggestions: { other: true, comments: false, strings: false },
          scrollBeyondLastLine: false,
        });

        window.PrismCppIntel.registerCppIntelligence(monaco, {
          isTabEnabled: () => state.tabEnabled,
          isAiAutoEnabled: () => !!(state.settings && state.settings.aiTabAuto),
          isForceAiTrigger: () => state.forceAiTab,
          consumeForceAiTrigger: () => {
            const v = state.forceAiTab;
            state.forceAiTab = false;
            return v;
          },
          cancelAi: (id) => api.ai.cancel(id),
          requestAiCompletion: (model, position, lang, token, onId) => {
            return new Promise((resolveComp) => {
              const offset = model.getOffsetAt(position);
              const full = model.getValue();
              const prefix = full.slice(Math.max(0, offset - 1200), offset);
              const suffix = full.slice(offset, Math.min(full.length, offset + 400));

              $('tabAiStatus').classList.remove('hidden');
              const reqId = startAiRequest({
                mode: 'complete',
                language: lang,
                prompt: `以下是当前 ${lang} 代码片段，请在 <CURSOR> 处补全最自然的后续代码（1~4行，不要解释、不要markdown围栏）：\n\n${prefix}<CURSOR>${suffix}`,
                onDone: (text) => {
                  $('tabAiStatus').classList.add('hidden');
                  let cleaned = (text || '').replace(/^```[a-zA-Z0-9_+-]*\r?\n?/, '').replace(/```$/, '').trimEnd();
                  if (cleaned.startsWith('\n')) cleaned = cleaned.slice(1);
                  resolveComp(cleaned || null);
                },
                onError: () => {
                  $('tabAiStatus').classList.add('hidden');
                  resolveComp(null);
                },
              });
              onId(reqId);
              token.onCancellationRequested(() => {
                $('tabAiStatus').classList.add('hidden');
                api.ai.cancel(reqId);
                resolveComp(null);
              });
            });
          },
        });

        state.editor.onDidChangeCursorPosition((e) => {
          $('cursorPos').textContent = `行 ${e.position.lineNumber}, 列 ${e.position.column}`;
        });

        // Cursor-style floating mini glass bar whenever user selects code!
        state.editor.onDidChangeCursorSelection(() => {
          updateSelectionFloatBar();
        });

        state.editor.onDidScrollChange(() => {
          hideEditorContextMenu();
          updateSelectionFloatBar();
          if (!$('crystalPopover').classList.contains('hidden') && state.crystalDiagnostic && !state.crystalDragged) {
            positionCrystalPopover(state.crystalDiagnostic.line);
          }
        });

        state.editor.onDidChangeModelContent(() => {
          const tab = getActiveTab();
          if (!tab) return;
          tab.content = tab.model.getValue();
          renderTabs();
        });

        state.editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => saveActiveFile());
        state.editor.addCommand(monaco.KeyCode.F5, () => runActiveFile());
        state.editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyK, () => openInlineEditBar());
        state.editor.addCommand(monaco.KeyMod.Alt | monaco.KeyCode.Backslash, () => {
          state.forceAiTab = true;
          state.editor.trigger('prism', 'editor.action.inlineSuggest.trigger', {});
        });

        resolve();
      });
    });
  }

  // ---- Workspace & Runtime Status Sync ----
  function getActiveTab() {
    return state.openTabs.find((t) => t.path === state.activePath) || null;
  }

  function updateRuntimeUiForActiveTab() {
    const tab = getActiveTab();
    const lang = tab ? tab.language : 'cpp';
    $('langPill').textContent = langDisplayName(lang);
    $('cppStdWrap').classList.toggle('hidden', lang !== 'cpp');
    $('btnRunLabel').textContent = lang === 'cpp' ? '编译运行' : lang === 'html' ? '浏览器预览' : '运行脚本';

    if (!state.runtimes) return;
    const dot = $('runtimeBadge').querySelector('.status-dot');
    dot.classList.remove('dot-pending', 'dot-ok', 'dot-err');

    if (lang === 'cpp') {
      dot.classList.add(state.runtimes.cpp.available ? 'dot-ok' : 'dot-err');
      $('runtimeText').textContent = state.runtimes.cpp.name;
    } else if (lang === 'python') {
      dot.classList.add(state.runtimes.python.available ? 'dot-ok' : 'dot-err');
      $('runtimeText').textContent = state.runtimes.python.name;
    } else if (lang === 'javascript') {
      dot.classList.add(state.runtimes.node.available ? 'dot-ok' : 'dot-err');
      $('runtimeText').textContent = state.runtimes.node.name;
    } else {
      dot.classList.add('dot-ok');
      $('runtimeText').textContent = `${langDisplayName(lang)} 编辑模式`;
    }
  }

  async function initWorkspace() {
    const res = await api.workspace.init();
    state.workspaceDir = res.dir;
    state.tree = res.tree;
    $('workspaceName').textContent = res.dir.split(/[\\/]/).filter(Boolean).pop() || 'workspace';
    renderFileTree();

    const firstCode = findFirstCodeFile(state.tree);
    if (firstCode) await openFile(firstCode.path);
  }

  function findFirstCodeFile(nodes) {
    for (const n of nodes) {
      if (n.type === 'file' && ['.cpp', '.py', '.js'].includes(n.ext)) return n;
      if (n.type === 'dir' && n.children) {
        const hit = findFirstCodeFile(n.children);
        if (hit) return hit;
      }
    }
    return nodes.find((n) => n.type === 'file') || null;
  }

  function renderFileTree() {
    const container = $('fileTree');
    container.innerHTML = '';

    function buildNodes(nodes, depth) {
      for (const node of nodes) {
        const row = document.createElement('div');
        row.className = 'tree-item' + (node.path === state.activePath ? ' active' : '');
        row.style.paddingLeft = `${10 + depth * 14}px`;

        const badgeClass =
          node.type === 'dir'
            ? 'badge-dir'
            : ['.cpp', '.cc', '.cxx', '.c'].includes(node.ext)
            ? 'badge-cpp'
            : node.ext === '.py'
            ? 'badge-py'
            : ['.js', '.mjs', '.cjs', '.ts'].includes(node.ext)
            ? 'badge-js'
            : ['.h', '.hpp'].includes(node.ext)
            ? 'badge-h'
            : 'badge-other';

        const badgeText =
          node.type === 'dir'
            ? 'DIR'
            : ['.cpp', '.cc', '.cxx'].includes(node.ext)
            ? 'C++'
            : node.ext === '.py'
            ? 'PY'
            : node.ext === '.js'
            ? 'JS'
            : node.ext === '.ts'
            ? 'TS'
            : ['.h', '.hpp'].includes(node.ext)
            ? 'H'
            : (node.ext || 'TXT').replace('.', '').toUpperCase().slice(0, 3);

        row.innerHTML = `
          <div class="tree-item-main">
            <span class="tree-badge ${badgeClass}">${badgeText}</span>
            <span class="tree-name" title="${escapeHtml(node.name)}">${escapeHtml(node.name)}</span>
          </div>
          ${
            node.type === 'file'
              ? `<div class="tree-item-ops">
                   <button class="tree-op-btn" data-op="rename" title="重命名">✎</button>
                   <button class="tree-op-btn" data-op="delete" title="删除">✕</button>
                 </div>`
              : ''
          }
        `;

        if (node.type === 'file') {
          row.addEventListener('click', (e) => {
            if (e.target.closest('.tree-op-btn')) return;
            openFile(node.path);
          });
          row.querySelector('[data-op="rename"]')?.addEventListener('click', async (e) => {
            e.stopPropagation();
            const nextName = await openPromptDialog('重命名文件', node.name, false);
            if (!nextName || nextName === node.name) return;
            try {
              const { path: newPath } = await api.fs.renameFile(node.path, nextName);
              const tab = state.openTabs.find((t) => t.path === node.path);
              if (tab) {
                tab.path = newPath;
                tab.name = nextName;
                tab.language = detectLanguageFromPath(newPath);
                monaco.editor.setModelLanguage(tab.model, tab.language);
                if (state.activePath === node.path) state.activePath = newPath;
              }
              await refreshWorkspace();
              renderTabs();
              updateRuntimeUiForActiveTab();
              showToast(`已重命名为 ${nextName}`);
            } catch (err) {
              showToast(`重命名失败：${err.message}`);
            }
          });
          row.querySelector('[data-op="delete"]')?.addEventListener('click', async (e) => {
            e.stopPropagation();
            if (!confirm(`确定删除 ${node.name} 吗？`)) return;
            await api.fs.deleteFile(node.path);
            closeTab(node.path);
            await refreshWorkspace();
            showToast(`已删除 ${node.name}`);
          });
        }

        container.appendChild(row);
        if (node.type === 'dir' && node.children) buildNodes(node.children, depth + 1);
      }
    }
    buildNodes(state.tree, 0);
  }

  async function refreshWorkspace() {
    if (!state.workspaceDir) return;
    state.tree = await api.workspace.refresh(state.workspaceDir);
    renderFileTree();
  }

  async function openFile(filePath) {
    let tab = state.openTabs.find((t) => t.path === filePath);
    if (!tab) {
      const content = await api.fs.readFile(filePath);
      const name = filePath.split(/[\\/]/).pop();
      const language = detectLanguageFromPath(filePath);
      const model = monaco.editor.createModel(content, language);
      tab = { path: filePath, name, language, content, savedContent: content, model, viewState: null };
      state.openTabs.push(tab);
    }

    const prev = getActiveTab();
    if (prev && state.editor) prev.viewState = state.editor.saveViewState();

    state.activePath = tab.path;
    state.editor.setModel(tab.model);
    if (tab.viewState) state.editor.restoreViewState(tab.viewState);
    state.editor.focus();

    closeCrystalPopover();
    clearDiagnosticsVisuals();
    renderFileTree();
    renderTabs();
    updateRuntimeUiForActiveTab();
  }

  function closeTab(filePath) {
    const idx = state.openTabs.findIndex((t) => t.path === filePath);
    if (idx === -1) return;
    const [removed] = state.openTabs.splice(idx, 1);
    removed.model && removed.model.dispose();
    if (state.activePath === filePath) {
      const next = state.openTabs[Math.max(0, idx - 1)];
      if (next) openFile(next.path);
      else {
        state.activePath = null;
        state.editor.setValue('');
      }
    }
    renderTabs();
    renderFileTree();
    updateRuntimeUiForActiveTab();
  }

  function renderTabs() {
    const bar = $('tabsBar');
    bar.innerHTML = '';
    for (const tab of state.openTabs) {
      const dirty = tab.content !== tab.savedContent;
      const el = document.createElement('div');
      el.className = 'editor-tab' + (tab.path === state.activePath ? ' active' : '');
      el.innerHTML = `
        ${dirty ? '<span class="tab-dirty"></span>' : ''}
        <span>${escapeHtml(tab.name)}</span>
        <button class="tab-close" title="关闭">✕</button>
      `;
      el.addEventListener('click', (e) => {
        if (e.target.closest('.tab-close')) return;
        openFile(tab.path);
      });
      el.querySelector('.tab-close').addEventListener('click', (e) => {
        e.stopPropagation();
        closeTab(tab.path);
      });
      bar.appendChild(el);
    }
  }

  async function saveActiveFile() {
    const tab = getActiveTab();
    if (!tab) return false;
    tab.content = tab.model.getValue();
    await api.fs.writeFile(tab.path, tab.content);
    tab.savedContent = tab.content;
    renderTabs();
    return true;
  }

  // ---- Diagnostics & Error Highlighting (Works for C++, Python & JS!) ----
  function clearDiagnosticsVisuals() {
    state.diagnostics = [];
    if (state.editor && state.editor.getModel()) {
      monaco.editor.setModelMarkers(state.editor.getModel(), 'prism-diag', []);
      state.decorationIds = state.editor.deltaDecorations(state.decorationIds, []);
    }
    for (const w of state.inlineErrorWidgets) {
      state.editor && state.editor.removeContentWidget(w);
    }
    state.inlineErrorWidgets = [];
    $('btnQuickDiagnose').classList.add('hidden');
    $('problemCount').classList.add('hidden');
    $('problemsList').innerHTML = '<div class="empty-state">当前没有报错，代码很干净 ✦</div>';
  }

  function applyDiagnostics(diagnostics) {
    clearDiagnosticsVisuals();
    state.diagnostics = diagnostics || [];
    const model = state.editor && state.editor.getModel();
    if (!model || !diagnostics.length) return;

    const currentItems = diagnostics.filter((d) => d.isCurrentFile !== false);
    const errors = currentItems.filter((d) => d.severity === 'error');
    const maxLine = model.getLineCount();

    const markers = currentItems.map((d) => {
      const ln = Math.min(Math.max(1, d.line || 1), maxLine);
      const col = Math.max(1, d.column || 1);
      const lineLen = model.getLineMaxColumn(ln);
      return {
        severity: d.severity === 'error' ? monaco.MarkerSeverity.Error : monaco.MarkerSeverity.Warning,
        message: `[${d.code}] ${d.message}`,
        startLineNumber: ln,
        startColumn: Math.min(col, lineLen),
        endLineNumber: ln,
        endColumn: lineLen,
      };
    });
    monaco.editor.setModelMarkers(model, 'prism-diag', markers);

    const seenLines = new Set();
    const decorations = [];
    const widgetsToAdd = [];

    for (const d of currentItems) {
      const ln = Math.min(Math.max(1, d.line || 1), maxLine);
      if (seenLines.has(ln)) continue;
      seenLines.add(ln);

      const isErr = d.severity === 'error';
      decorations.push({
        range: new monaco.Range(ln, 1, ln, 1),
        options: {
          isWholeLine: true,
          className: isErr ? 'prism-error-line' : 'prism-warning-line',
          glyphMarginClassName: isErr ? 'prism-error-glyph' : undefined,
        },
      });
      if (isErr) widgetsToAdd.push({ diag: d, line: ln });
    }
    state.decorationIds = state.editor.deltaDecorations([], decorations);

    widgetsToAdd.slice(0, 8).forEach(({ diag, line }, idx) => {
      const domNode = document.createElement('div');
      domNode.className = 'inline-error-widget';
      domNode.innerHTML = `
        <button class="inline-diagnose-btn" title="点击展开水晶玻璃 AI 诊断">✦ AI 诊断</button>
        <span class="inline-error-msg" title="${escapeHtml(diag.message)}">${escapeHtml(diag.code)}: ${escapeHtml(diag.message)}</span>
      `;
      domNode.querySelector('.inline-diagnose-btn').addEventListener('click', (e) => {
        e.stopPropagation();
        openCrystalDiagnosis(diag);
      });

      const widget = {
        getId: () => `prism.err.widget.${line}.${idx}`,
        getDomNode: () => domNode,
        getPosition: () => ({
          position: { lineNumber: line, column: model.getLineMaxColumn(line) },
          preference: [monaco.editor.ContentWidgetPositionPreference.EXACT],
        }),
      };
      state.editor.addContentWidget(widget);
      state.inlineErrorWidgets.push(widget);
    });

    $('problemCount').textContent = String(currentItems.length);
    $('problemCount').classList.remove('hidden');

    const listEl = $('problemsList');
    listEl.innerHTML = '';
    for (const d of currentItems) {
      const row = document.createElement('div');
      row.className = `problem-item ${d.severity === 'warning' ? 'warning' : ''}`;
      row.innerHTML = `
        <div class="problem-main">
          <span class="problem-line-tag">第 ${d.line} 行 · ${escapeHtml(d.code)}</span>
          <span class="problem-msg">${escapeHtml(d.message)}</span>
        </div>
        <button class="inline-diagnose-btn">✦ 水晶诊断</button>
      `;
      row.addEventListener('click', (e) => {
        const ln = Math.min(Math.max(1, d.line || 1), maxLine);
        state.editor.revealLineInCenter(ln);
        state.editor.setPosition({ lineNumber: ln, column: d.column || 1 });
        if (e.target.closest('.inline-diagnose-btn')) openCrystalDiagnosis(d);
      });
      listEl.appendChild(row);
    }

    if (errors.length > 0) {
      $('btnQuickDiagnose').classList.remove('hidden');
      $('quickDiagText').textContent = `AI 诊断 ${errors.length} 处报错`;
      const firstLine = Math.min(Math.max(1, errors[0].line || 1), maxLine);
      state.editor.revealLineInCenter(firstLine);
      switchConsoleTab('problems');
    }
  }

  // ---- Universal Multi-Language Run (F5) ----
  async function runActiveFile() {
    if (state.isCompiling) return;
    const tab = getActiveTab();
    if (!tab) {
      showToast('请先打开一个代码文件');
      return;
    }

    await saveActiveFile();
    closeCrystalPopover();
    clearDiagnosticsVisuals();

    if (tab.language === 'cpp') {
      if (state.runtimes && !state.runtimes.cpp.available) {
        openSetup();
        return;
      }
      state.isCompiling = true;
      $('runMetaBadge').textContent = '正在编译…';
      setConsole(`[Prism] 正在编译 ${tab.name} (${(state.settings.cppStd || 'c++20').toUpperCase()})...\n`);
      switchConsoleTab('output');

      const res = await api.compiler.compile({ filePath: tab.path, cppStd: state.settings.cppStd || 'c++20' });
      state.isCompiling = false;
      $('compilerRawLog').textContent = res.rawOutput || '(无额外编译日志)';
      applyDiagnostics(res.diagnostics || []);

      if (!res.success) {
        const errCount = (res.diagnostics || []).filter((d) => d.severity === 'error').length;
        $('runMetaBadge').textContent = `编译失败 · ${errCount} 个错误 (${res.durationMs}ms)`;
        appendConsole(`\n✕ 编译未通过（${res.durationMs}ms），发现 ${errCount} 处错误。\n👉 点击报错行旁的「✦ AI 诊断」展开水晶玻璃诊断卡！\n`);
        return;
      }

      $('runMetaBadge').textContent = `编译成功 (${res.durationMs}ms) · 运行中...`;
      setConsole(`[编译通过 · ${res.durationMs}ms · ${res.compilerName || 'MSVC'}]\n----------------------------------------\n`);
      state.isRunning = true;
      $('btnStop').classList.remove('hidden');
      await api.runner.start(res.exePath, state.workspaceDir);
      return;
    }

    if (tab.language === 'python' || tab.language === 'javascript') {
      switchConsoleTab('output');
      $('runMetaBadge').textContent = `正在运行 ${tab.name}...`;
      setConsole(`[Prism] 启动 ${langDisplayName(tab.language)} 运行 ${tab.name}...\n----------------------------------------\n`);
      state.isRunning = true;
      $('btnStop').classList.remove('hidden');
      const res = await api.runner.runScript(tab.path, tab.language, state.workspaceDir);
      if (!res.started) {
        state.isRunning = false;
        $('btnStop').classList.add('hidden');
        appendConsole(`✕ ${res.error}\n`);
        showToast(res.error);
      }
      return;
    }

    if (tab.language === 'html') {
      await api.workspace.openExternal(tab.path);
      showToast('已在默认浏览器打开 HTML 预览');
      return;
    }

    showToast(`当前 ${tab.name} 为纯编辑文件（支持 C++ / Python / JS / HTML 直接运行）`);
  }

  // ---- Crystal Liquid Glass Error Diagnosis ----
  function positionCrystalPopover(lineNumber) {
    const popover = $('crystalPopover');
    const inner = popover.querySelector('.crystal-inner');
    const viewport = document.querySelector('.editor-viewport');
    if (!state.editor || !viewport) return;

    const coords = state.editor.getScrolledVisiblePosition({ lineNumber, column: 1 });
    const vpRect = viewport.getBoundingClientRect();
    const popWidth = Math.min(530, vpRect.width - 32);

    let top = coords ? coords.top + coords.height + 12 : 76;
    let left = coords ? Math.max(28, coords.left + 12) : 44;
    if (left + popWidth > vpRect.width - 14) left = Math.max(14, vpRect.width - popWidth - 14);

    const spaceBelow = vpRect.height - top - 12;
    let placedAbove = false;
    if (spaceBelow >= 210) {
      const maxH = Math.min(390, spaceBelow);
      popover.style.maxHeight = `${Math.round(maxH)}px`;
      if (inner) inner.style.maxHeight = `${Math.round(maxH - 4)}px`;
    } else {
      placedAbove = true;
      const maxH = Math.min(340, Math.max(190, (coords ? coords.top : 260) - 20));
      top = Math.max(12, (coords ? coords.top : 260) - maxH - 12);
      popover.style.maxHeight = `${Math.round(maxH)}px`;
      if (inner) inner.style.maxHeight = `${Math.round(maxH - 4)}px`;
    }

    popover.classList.toggle('is-above', placedAbove);
    popover.style.width = `${Math.round(popWidth)}px`;
    popover.style.top = `${Math.round(top)}px`;
    popover.style.left = `${Math.round(left)}px`;

    const beam = $('crystalBeam');
    const beamLeft = coords ? Math.max(20, Math.min(popWidth - 150, coords.left - left + 26)) : 36;
    beam.style.left = `${Math.round(beamLeft)}px`;
  }

  function renderCrystalContent(fullText) {
    const fixCode = extractFirstCodeBlock(fullText);
    const proseOnly = fullText.replace(/```(?:[a-zA-Z0-9_+-]*)?\s*\r?\n[\s\S]*?```/gi, '').trim();
    let html = renderMarkdown(proseOnly || fullText, { showDiffApply: false });
    if (fixCode) {
      html += `<details class="crystal-code-collapse">
        <summary>✦ 查看完整修复代码（建议直接点右下角「预览 Diff 并修复」）</summary>
        <pre><code>${escapeHtml(fixCode)}</code></pre>
      </details>`;
    }
    return { html, fixCode };
  }

  function closeCrystalPopover() {
    if (state.activeCrystalReqId) {
      api.ai.cancel(state.activeCrystalReqId);
      state.activeCrystalReqId = null;
    }
    state.crystalDragged = false;
    const pop = $('crystalPopover');
    pop.classList.add('hidden');
    pop.classList.remove('bloom-in', 'is-dragged', 'is-dragging');
  }

  function initCrystalPopoverDrag() {
    const pop = $('crystalPopover');
    const head = pop.querySelector('.crystal-head');
    if (!head) return;

    head.addEventListener('mousedown', (e) => {
      if (e.button !== 0 || e.target.closest('button')) return;
      e.preventDefault();
      const viewport = document.querySelector('.editor-viewport');
      if (!viewport) return;

      const vpRect = viewport.getBoundingClientRect();
      const popRect = pop.getBoundingClientRect();
      const offsetX = e.clientX - popRect.left;
      const offsetY = e.clientY - popRect.top;

      pop.classList.add('is-dragging');

      const onMove = (ev) => {
        state.crystalDragged = true;
        pop.classList.add('is-dragged');
        let nextLeft = ev.clientX - vpRect.left - offsetX;
        let nextTop = ev.clientY - vpRect.top - offsetY;
        const maxLeft = Math.max(8, vpRect.width - pop.offsetWidth - 8);
        const maxTop = Math.max(8, vpRect.height - Math.min(pop.offsetHeight, 90) - 8);
        nextLeft = Math.max(8, Math.min(maxLeft, nextLeft));
        nextTop = Math.max(8, Math.min(maxTop, nextTop));
        pop.style.left = `${Math.round(nextLeft)}px`;
        pop.style.top = `${Math.round(nextTop)}px`;
      };

      const onUp = () => {
        pop.classList.remove('is-dragging');
        window.removeEventListener('mousemove', onMove);
        window.removeEventListener('mouseup', onUp);
      };

      window.addEventListener('mousemove', onMove);
      window.addEventListener('mouseup', onUp);
    });
  }

  function openCrystalDiagnosis(diag) {
    const tab = getActiveTab();
    if (!tab || !diag) return;
    if (state.activeCrystalReqId) api.ai.cancel(state.activeCrystalReqId);

    state.crystalDiagnostic = diag;
    state.crystalFixCode = null;
    state.crystalFullText = '';
    state.crystalDragged = false;

    const ln = Math.min(Math.max(1, diag.line || 1), tab.model.getLineCount());
    state.editor.revealLineNearTop(Math.max(1, ln - 3), monaco.editor.ScrollType.Immediate);

    $('crystalTitle').textContent = `第 ${ln} 行 · ${langDisplayName(tab.language)} 水晶报错诊断`;
    $('crystalErrCode').textContent = `${diag.code} · ${diag.message}`;
    $('crystalEngineTag').textContent = currentModelSummary();
    $('crystalBody').innerHTML = '';
    $('crystalStatusBar').classList.remove('hidden');
    $('crystalStatusText').textContent = '正在折射分析报错原因与修复方案...';
    $('btnCrystalApplyFix').classList.add('hidden');

    const pop = $('crystalPopover');
    pop.classList.remove('hidden', 'bloom-in', 'is-explain', 'is-dragged', 'is-dragging');
    positionCrystalPopover(ln);
    void pop.offsetWidth;
    pop.classList.add('bloom-in');

    const codeWithLines = tab.model
      .getValue()
      .split(/\r?\n/)
      .map((l, i) => `${i + 1}: ${l}`)
      .join('\n');

    const prompt = [
      `当前文件：${tab.name}（语言：${langDisplayName(tab.language)}）`,
      `报错位置：第 ${ln} 行`,
      `报错信息：${diag.code}: ${diag.message}`,
      `完整代码（带行号）：\n\`\`\`${tab.language}\n${codeWithLines}\n\`\`\``,
      `请简明分析第 ${ln} 行报错原因，并在最后提供修复后的完整代码块（不带行号），以便我直接预览红绿 Diff 修复。`,
    ].join('\n\n');

    state.activeCrystalReqId = startAiRequest({
      mode: 'diagnose',
      language: tab.language,
      prompt,
      onStatus: (s) => ($('crystalStatusText').textContent = s),
      onDelta: (_, fullText) => {
        state.crystalFullText = fullText;
        $('crystalStatusBar').classList.add('hidden');
        const { html, fixCode } = renderCrystalContent(fullText);
        $('crystalBody').innerHTML = html;
        if (fixCode) {
          state.crystalFixCode = fixCode;
          $('btnCrystalApplyFix').classList.remove('hidden');
        }
      },
      onDone: (finalText) => {
        state.activeCrystalReqId = null;
        state.crystalFullText = finalText || state.crystalFullText;
        $('crystalStatusBar').classList.add('hidden');
        const { html, fixCode } = renderCrystalContent(state.crystalFullText);
        $('crystalBody').innerHTML = html;
        $('crystalBody').scrollTop = 0;
        if (fixCode) {
          state.crystalFixCode = fixCode;
          $('btnCrystalApplyFix').classList.remove('hidden');
        }
      },
      onError: (err) => {
        state.activeCrystalReqId = null;
        $('crystalStatusBar').classList.add('hidden');
        $('crystalBody').innerHTML = `<p style="color:var(--rose);">诊断失败：${escapeHtml(err)}</p>`;
      },
    });
  }

  // ---- Crystal Glass Quick Code Explanation + Right-Click Context Menu + Selection Float Pill ----
  function getSelectedOrCurrentLineInfo() {
    const tab = getActiveTab();
    if (!tab || !state.editor) return null;
    const sel = state.editor.getSelection();
    const selectedText = tab.model.getValueInRange(sel);
    if (selectedText && selectedText.trim()) {
      return {
        tab,
        startLine: sel.startLineNumber,
        endLine: sel.endLineNumber,
        code: selectedText,
        isSelection: true,
      };
    }
    const ln = sel ? sel.startLineNumber : 1;
    return {
      tab,
      startLine: ln,
      endLine: ln,
      code: tab.model.getLineContent(ln),
      isSelection: false,
    };
  }

  function openCrystalExplainSelection() {
    const info = getSelectedOrCurrentLineInfo();
    if (!info || !info.code.trim()) {
      showToast('请先选中或将光标放到一行代码上');
      return;
    }
    hideEditorContextMenu();
    hideSelectionFloatBar();
    if (state.activeCrystalReqId) api.ai.cancel(state.activeCrystalReqId);

    const lineLabel =
      info.startLine === info.endLine
        ? `第 ${info.startLine} 行`
        : `第 ${info.startLine}–${info.endLine} 行`;

    state.crystalDiagnostic = {
      line: info.endLine,
      code: 'AI 讲解',
      message: `${lineLabel} 代码解析`,
      isExplain: true,
      codeSnippet: info.code,
    };
    state.crystalFixCode = null;
    state.crystalFullText = '';
    state.crystalDragged = false;

    $('crystalTitle').textContent = `${lineLabel} · 水晶玻璃 AI 讲解`;
    $('crystalErrCode').textContent = info.code.trim().split(/\r?\n/)[0].slice(0, 68);
    $('crystalEngineTag').textContent = currentModelSummary();
    $('crystalBody').innerHTML = '';
    $('crystalStatusBar').classList.remove('hidden');
    $('crystalStatusText').textContent = '正在为你清晰拆解这段代码...';
    $('btnCrystalApplyFix').classList.add('hidden');

    const pop = $('crystalPopover');
    pop.classList.remove('hidden', 'bloom-in', 'is-dragged', 'is-dragging');
    pop.classList.add('is-explain');
    positionCrystalPopover(info.endLine);
    void pop.offsetWidth;
    pop.classList.add('bloom-in');

    const prompt = [
      `当前文件：${info.tab.name}（语言：${langDisplayName(info.tab.language)}）`,
      `需要讲解的代码（${lineLabel}）：\n\`\`\`${info.tab.language}\n${info.code}\n\`\`\``,
      `所属文件完整上下文：\n\`\`\`${info.tab.language}\n${info.tab.model.getValue()}\n\`\`\``,
      `请用通俗、精准、不啰嗦的中文分点讲解这${info.startLine === info.endLine ? '一行' : '一段'}代码：1. 它做了什么；2. 关键语法或底层原理（比如内存/作用域/类型/执行流程）；3. 一个容易踩的小注意点。`,
    ].join('\n\n');

    state.activeCrystalReqId = startAiRequest({
      mode: 'chat',
      agentMode: false,
      language: info.tab.language,
      prompt,
      onStatus: (s) => ($('crystalStatusText').textContent = s),
      onDelta: (_, fullText) => {
        state.crystalFullText = fullText;
        $('crystalStatusBar').classList.add('hidden');
        $('crystalBody').innerHTML = renderMarkdown(fullText, { showDiffApply: false });
      },
      onDone: (finalText) => {
        state.activeCrystalReqId = null;
        state.crystalFullText = finalText || state.crystalFullText;
        $('crystalStatusBar').classList.add('hidden');
        $('crystalBody').innerHTML = renderMarkdown(state.crystalFullText, { showDiffApply: false });
        $('crystalBody').scrollTop = 0;
      },
      onError: (err) => {
        state.activeCrystalReqId = null;
        $('crystalStatusBar').classList.add('hidden');
        $('crystalBody').innerHTML = `<p style="color:var(--rose);">讲解失败：${escapeHtml(err)}</p>`;
      },
    });
  }

  function hideSelectionFloatBar() {
    $('selectionFloatBar').classList.add('hidden');
  }

  function updateSelectionFloatBar() {
    const bar = $('selectionFloatBar');
    if (!state.editor || !$('diffOverlay').classList.contains('hidden')) {
      bar.classList.add('hidden');
      return;
    }
    const sel = state.editor.getSelection();
    const model = state.editor.getModel();
    if (!sel || !model || sel.isEmpty()) {
      bar.classList.add('hidden');
      return;
    }
    const text = model.getValueInRange(sel);
    if (!text || text.trim().length < 2) {
      bar.classList.add('hidden');
      return;
    }
    const coords = state.editor.getScrolledVisiblePosition({
      lineNumber: sel.startLineNumber,
      column: sel.startColumn,
    });
    const viewport = document.querySelector('.editor-viewport');
    if (!coords || !viewport) {
      bar.classList.add('hidden');
      return;
    }
    const vpRect = viewport.getBoundingClientRect();
    let top = coords.top - 36;
    if (top < 8) top = coords.top + coords.height + 8;
    let left = Math.max(18, Math.min(vpRect.width - 235, coords.left));
    bar.style.top = `${Math.round(top)}px`;
    bar.style.left = `${Math.round(left)}px`;
    bar.classList.remove('hidden');
  }

  function showEditorContextMenu(clientX, clientY) {
    const menu = $('editorContextMenu');
    menu.classList.remove('hidden');
    const mw = 252;
    const mh = menu.offsetHeight || 360;
    const left = Math.min(clientX, window.innerWidth - mw - 10);
    const top = Math.min(clientY, window.innerHeight - mh - 10);
    menu.style.left = `${Math.max(8, Math.round(left))}px`;
    menu.style.top = `${Math.max(8, Math.round(top))}px`;
  }

  function hideEditorContextMenu() {
    $('editorContextMenu').classList.add('hidden');
  }

  async function handleEditorContextAction(action) {
    hideEditorContextMenu();
    const info = getSelectedOrCurrentLineInfo();

    if (action === 'explain_crystal') {
      openCrystalExplainSelection();
      return;
    }
    if (action === 'explain_chat') {
      if (!info) return;
      const lineLabel = info.startLine === info.endLine ? `第 ${info.startLine} 行` : `第 ${info.startLine}–${info.endLine} 行`;
      sendChatMessage(`请通俗详细地讲解一下 ${lineLabel} 这段代码：\n\`\`\`${info.tab.language}\n${info.code}\n\`\`\``);
      return;
    }
    if (action === 'inline_edit') {
      openInlineEditBar();
      return;
    }
    if (action === 'optimize') {
      if (!info) return;
      $('inlineEditInput').value = `优化第 ${info.startLine}–${info.endLine} 行代码的写法，使其更简洁现代`;
      openInlineEditBar();
      $('inlineEditInput').value = `优化第 ${info.startLine}–${info.endLine} 行代码的写法，使其更简洁现代`;
      submitInlineEdit();
      return;
    }
    if (action === 'comment') {
      if (!info) return;
      openInlineEditBar();
      $('inlineEditInput').value = `给第 ${info.startLine}–${info.endLine} 行代码补充清晰简短的中文注释`;
      submitInlineEdit();
      return;
    }
    if (action === 'check_bug') {
      if (!info) return;
      const lineLabel = info.startLine === info.endLine ? `第 ${info.startLine} 行` : `第 ${info.startLine}–${info.endLine} 行`;
      sendChatMessage(`请帮我仔细检查 ${lineLabel} 这段代码有没有潜在 Bug、未定义行为、边界漏洞或内存问题：\n\`\`\`${info.tab.language}\n${info.code}\n\`\`\``);
      return;
    }
    if (action === 'copy') {
      const sel = state.editor.getSelection();
      const txt = state.editor.getModel().getValueInRange(sel);
      if (txt) {
        await navigator.clipboard.writeText(txt);
        showToast('已复制');
      }
      return;
    }
    if (action === 'cut') {
      const sel = state.editor.getSelection();
      const txt = state.editor.getModel().getValueInRange(sel);
      if (txt) {
        await navigator.clipboard.writeText(txt);
        state.editor.executeEdits('prism-cut', [{ range: sel, text: '' }]);
        state.editor.focus();
      }
      return;
    }
    if (action === 'paste') {
      try {
        const clip = await navigator.clipboard.readText();
        if (clip) {
          state.editor.executeEdits('prism-paste', [{ range: state.editor.getSelection(), text: clip }]);
          state.editor.focus();
        }
      } catch (_) {}
      return;
    }
    if (action === 'select_all') {
      const model = state.editor.getModel();
      if (model) {
        state.editor.setSelection(model.getFullModelRange());
        state.editor.focus();
      }
    }
  }

  // ---- Ctrl+K Inline Glass Edit ----
  function openInlineEditBar() {
    $('inlineEditBar').classList.remove('hidden');
    $('inlineEditStatus').classList.add('hidden');
    const inp = $('inlineEditInput');
    inp.value = '';
    setTimeout(() => inp.focus(), 20);
  }

  function closeInlineEditBar() {
    if (state.activeInlineReqId) {
      api.ai.cancel(state.activeInlineReqId);
      state.activeInlineReqId = null;
    }
    $('inlineEditBar').classList.add('hidden');
    state.editor && state.editor.focus();
  }

  function submitInlineEdit() {
    const tab = getActiveTab();
    const instruction = $('inlineEditInput').value.trim();
    if (!tab || !instruction) return;

    const sel = state.editor.getSelection();
    const selectedText = tab.model.getValueInRange(sel);
    const fullCode = tab.model.getValue();

    $('inlineEditStatus').classList.remove('hidden');
    $('inlineEditStatus').textContent = `✦ ${currentModelSummary()} 正在改写代码...`;

    const prompt = [
      `文件：${tab.name}（语言：${langDisplayName(tab.language)}）`,
      `用户修改要求：${instruction}`,
      selectedText ? `用户选中的代码：\n\`\`\`${tab.language}\n${selectedText}\n\`\`\`` : `光标位于第 ${sel.startLineNumber} 行`,
      `完整原文件：\n\`\`\`${tab.language}\n${fullCode}\n\`\`\``,
      `请直接输出修改后的完整文件代码（单个代码块）。`,
    ].join('\n\n');

    state.activeInlineReqId = startAiRequest({
      mode: 'inline_edit',
      language: tab.language,
      prompt,
      onStatus: (s) => ($('inlineEditStatus').textContent = `✦ ${s}`),
      onDelta: () => ($('inlineEditStatus').textContent = '✦ 正在生成修改后的代码...'),
      onDone: (text) => {
        state.activeInlineReqId = null;
        const nextCode = extractFirstCodeBlock(text) || text.trim();
        closeInlineEditBar();
        if (nextCode) openDiffReview(nextCode, `Ctrl+K 改写：${instruction}`);
        else showToast('AI 未返回有效代码');
      },
      onError: (err) => {
        state.activeInlineReqId = null;
        $('inlineEditStatus').textContent = `✕ ${err}`;
      },
    });
  }

  // ---- Green / Red Diff Review ----
  function openDiffReview(newCode, summary = 'AI 建议修改预览') {
    const tab = getActiveTab();
    if (!tab) return;

    state.pendingDiffCode = newCode;
    $('diffSummaryText').textContent = summary;
    $('diffOverlay').classList.remove('hidden');

    if (state.diffEditor) { state.diffEditor.dispose(); state.diffEditor = null; }
    if (state.diffOriginalModel) state.diffOriginalModel.dispose();
    if (state.diffModifiedModel) state.diffModifiedModel.dispose();

    state.diffOriginalModel = monaco.editor.createModel(tab.model.getValue(), tab.language);
    state.diffModifiedModel = monaco.editor.createModel(newCode, tab.language);

    const activeTheme = THEME_META[state.settings.theme]?.monacoTheme || 'prism-glacier-light';
    state.diffEditor = monaco.editor.createDiffEditor($('monacoDiffContainer'), {
      theme: activeTheme,
      fontFamily: '"Cascadia Code", "JetBrains Mono", "Consolas", monospace',
      fontSize: state.settings.fontSize || 15,
      readOnly: true,
      automaticLayout: true,
      renderSideBySide: true,
      minimap: { enabled: false },
    });
    state.diffEditor.setModel({ original: state.diffOriginalModel, modified: state.diffModifiedModel });
  }

  function closeDiffReview() {
    $('diffOverlay').classList.add('hidden');
    state.pendingDiffCode = null;
    if (state.diffEditor) { state.diffEditor.dispose(); state.diffEditor = null; }
    if (state.diffOriginalModel) { state.diffOriginalModel.dispose(); state.diffOriginalModel = null; }
    if (state.diffModifiedModel) { state.diffModifiedModel.dispose(); state.diffModifiedModel = null; }
    state.editor && state.editor.focus();
  }

  function acceptDiffReview() {
    const tab = getActiveTab();
    if (!tab || state.pendingDiffCode == null) return;
    state.editor.executeEdits('prism-ai-diff-accept', [
      { range: tab.model.getFullModelRange(), text: state.pendingDiffCode },
    ]);
    closeDiffReview();
    closeCrystalPopover();
    showToast('✓ 已采纳修改（可 Ctrl+Z 撤回，按 F5 立即运行验证）');
  }

  // ---- Persistent Multi-Session Chat & Multimodal Image Attachments ----
  const WELCOME_BUBBLE_HTML = `
    <div class="chat-msg msg-ai">
      <div class="msg-bubble markdown-body">
        <p>嗨！我是你的 <strong>Prism Studio 全能 AI Agent</strong> ✦</p>
        <p>默认已开启 <strong>⚡ Agent 模式</strong>：可以直接替你<strong>创建/修改/删除/整理工作区文件</strong>；对话会自动持久保存，也支持直接 <strong>Ctrl+V 粘贴截图</strong>或点下方「🖼 发图」给 AI 看！</p>
      </div>
    </div>`;

  function getActiveSession() {
    let sess = state.chatStore.sessions.find((s) => s.id === state.chatStore.activeSessionId);
    if (!sess) {
      sess = createNewChatSession(false);
    }
    return sess;
  }

  function createNewChatSession(shouldRender = true) {
    const id = `sess_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const sess = {
      id,
      title: '新对话',
      updatedAt: Date.now(),
      messages: [], // { role: 'user'|'assistant', content, images?: [{filePath,fileUrl,name}], tools?: [{label,status}] }
    };
    state.chatStore.sessions.unshift(sess);
    state.chatStore.activeSessionId = id;
    persistChatStore();
    if (shouldRender) renderActiveSessionMessages();
    return sess;
  }

  async function persistChatStore() {
    try {
      await api.chat.saveStore(state.chatStore);
    } catch (_) {}
  }

  function openLightbox(src) {
    $('lightboxImg').src = src;
    $('imageLightbox').classList.remove('hidden');
  }

  function renderPendingImages() {
    const tray = $('pendingImagesTray');
    if (state.pendingImages.length === 0) {
      tray.classList.add('hidden');
      tray.innerHTML = '';
      return;
    }
    tray.classList.remove('hidden');
    tray.innerHTML = '';
    state.pendingImages.forEach((img, idx) => {
      const chip = document.createElement('div');
      chip.className = 'pending-img-chip';
      chip.innerHTML = `
        <img src="${escapeHtml(img.fileUrl)}" title="${escapeHtml(img.name)}" />
        <button class="pending-img-remove" title="移除图片">✕</button>
      `;
      chip.querySelector('img').addEventListener('click', () => openLightbox(img.fileUrl));
      chip.querySelector('.pending-img-remove').addEventListener('click', () => {
        state.pendingImages.splice(idx, 1);
        renderPendingImages();
      });
      tray.appendChild(chip);
    });
  }

  function fileToBase64DataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = reject;
      reader.readAsDataURL(file);
    });
  }

  async function attachImageFile(file) {
    if (!file || !file.type || !file.type.startsWith('image/')) return;
    try {
      const dataUrl = await fileToBase64DataUrl(file);
      const saved = await api.chat.saveImage({
        base64Data: dataUrl,
        mimeType: file.type,
        fileName: file.name || `paste_${Date.now()}.png`,
      });
      state.pendingImages.push(saved);
      renderPendingImages();
      showToast('🖼 图片已添加，可直接发送给 AI');
    } catch (err) {
      showToast(`添加图片失败：${err.message}`);
    }
  }

  function appendChatBubble(role, rawText = '', images = [], tools = []) {
    const wrap = document.createElement('div');
    wrap.className = `chat-msg ${role === 'user' ? 'msg-user' : 'msg-ai'}`;
    const bubble = document.createElement('div');
    bubble.className = 'msg-bubble markdown-body';

    if (tools && tools.length > 0) {
      const tray = document.createElement('div');
      tray.className = 'agent-actions-tray';
      for (const t of tools) {
        const chip = document.createElement('span');
        chip.className = `agent-tool-chip ${t.status || 'done'}`;
        chip.textContent = `${t.status === 'error' ? '✕' : '✓'} ${t.label}`;
        tray.appendChild(chip);
      }
      bubble.appendChild(tray);
    }

    if (images && images.length > 0) {
      const grid = document.createElement('div');
      grid.className = 'msg-images-grid';
      for (const img of images) {
        const im = document.createElement('img');
        im.className = 'msg-thumb';
        im.src = img.fileUrl;
        im.alt = img.name || 'image';
        im.addEventListener('click', () => openLightbox(img.fileUrl));
        grid.appendChild(im);
      }
      bubble.appendChild(grid);
    }

    const body = document.createElement('div');
    body.className = 'markdown-body';
    body.innerHTML =
      role === 'user'
        ? rawText
          ? `<p>${escapeHtml(rawText).replace(/\n/g, '<br>')}</p>`
          : ''
        : renderMarkdown(rawText);
    bubble.appendChild(body);

    wrap.appendChild(bubble);
    $('chatMessages').appendChild(wrap);
    $('chatMessages').scrollTop = $('chatMessages').scrollHeight;
    wireCodeCardActions(bubble);
    return bubble;
  }

  function renderActiveSessionMessages() {
    const sess = getActiveSession();
    const box = $('chatMessages');
    box.innerHTML = '';
    if (!sess.messages || sess.messages.length === 0) {
      box.innerHTML = WELCOME_BUBBLE_HTML;
      return;
    }
    for (const m of sess.messages) {
      appendChatBubble(m.role, m.content || '', m.images || [], m.tools || []);
    }
    box.scrollTop = box.scrollHeight;
  }

  function renderHistoryList() {
    const list = $('historyList');
    const sessions = state.chatStore.sessions || [];
    if (sessions.length === 0) {
      list.innerHTML = '<div class="empty-state" style="padding:20px;">暂无历史对话</div>';
      return;
    }
    list.innerHTML = '';
    for (const s of sessions) {
      const item = document.createElement('div');
      item.className = 'history-item' + (s.id === state.chatStore.activeSessionId ? ' active' : '');
      const timeStr = new Date(s.updatedAt || Date.now()).toLocaleString('zh-CN', {
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      });
      const count = (s.messages || []).length;
      item.innerHTML = `
        <div class="history-item-meta">
          <div class="history-item-title">${escapeHtml(s.title || '新对话')}</div>
          <div class="history-item-sub">${count} 条消息 · ${timeStr}</div>
        </div>
        <button class="tree-op-btn" title="删除这条对话">✕</button>
      `;
      item.addEventListener('click', (e) => {
        if (e.target.closest('.tree-op-btn')) return;
        state.chatStore.activeSessionId = s.id;
        persistChatStore();
        renderActiveSessionMessages();
        $('chatHistoryPopover').classList.add('hidden');
      });
      item.querySelector('.tree-op-btn').addEventListener('click', (e) => {
        e.stopPropagation();
        const idx = state.chatStore.sessions.findIndex((x) => x.id === s.id);
        if (idx !== -1) state.chatStore.sessions.splice(idx, 1);
        if (state.chatStore.activeSessionId === s.id) {
          state.chatStore.activeSessionId = state.chatStore.sessions[0]?.id || null;
        }
        persistChatStore();
        renderActiveSessionMessages();
        renderHistoryList();
      });
      list.appendChild(item);
    }
  }

  function sendChatMessage(customText) {
    const rawInput = (typeof customText === 'string' ? customText : $('chatInput').value).trim();
    const attachedImages = [...state.pendingImages];
    if (!rawInput && attachedImages.length === 0) return;

    const text = rawInput || '请看我发送的图片，帮我分析或按图片内容处理。';
    if (state.activeChatReqId) api.ai.cancel(state.activeChatReqId);

    if (typeof customText !== 'string') $('chatInput').value = '';
    state.pendingImages = [];
    renderPendingImages();

    const sess = getActiveSession();
    if (sess.messages.length === 0) {
      sess.title = rawInput ? rawInput.slice(0, 22) : `图片提问 (${attachedImages.length}张)`;
    }
    sess.updatedAt = Date.now();

    // Clear welcome bubble if first message
    if (sess.messages.length === 0) $('chatMessages').innerHTML = '';

    appendChatBubble('user', text, attachedImages);
    const historySnapshot = sess.messages.slice(-8).map((m) => ({ role: m.role, content: m.content }));
    sess.messages.push({ role: 'user', content: text, images: attachedImages });
    persistChatStore();

    const aiBubble = appendChatBubble('assistant', '');
    const toolsTray = document.createElement('div');
    toolsTray.className = 'agent-actions-tray hidden';
    const textContainer = document.createElement('div');
    textContainer.className = 'markdown-body';
    textContainer.innerHTML = `<p style="color:var(--text-muted);">✦ ${escapeHtml(currentModelSummary())} 思考中...</p>`;
    aiBubble.innerHTML = '';
    aiBubble.appendChild(toolsTray);
    aiBubble.appendChild(textContainer);

    const toolChips = new Map();
    const savedTools = [];
    const isAgentOn = state.settings.agentMode !== false;

    $('btnChatStop').classList.remove('hidden');
    $('chatStreamStatus').classList.remove('hidden');
    $('chatStreamStatus').textContent = isAgentOn ? 'Agent 连接工作区中...' : '连接 AI 中...';

    let finalPrompt = text;
    const tab = getActiveTab();
    if ($('chkAttachContext').checked) {
      const workspaceFiles = flattenFilePaths(state.tree)
        .map((p) => p.replace(state.workspaceDir, '').replace(/^[\\/]+/, ''))
        .slice(0, 60);

      const ctxParts = [
        `[当前工作区目录: ${state.workspaceDir}]`,
        `[工作区现有文件列表]: ${workspaceFiles.length ? workspaceFiles.join(', ') : '(当前为空)'}`,
      ];
      if (tab) {
        const sel = state.editor.getSelection();
        const selected = tab.model.getValueInRange(sel);
        const errSummary = state.diagnostics
          .filter((d) => d.severity === 'error')
          .slice(0, 5)
          .map((d) => `第 ${d.line} 行 [${d.code}]: ${d.message}`)
          .join('\n');

        ctxParts.push(`[当前打开文件: ${tab.name} | 语言: ${langDisplayName(tab.language)}]\n\`\`\`${tab.language}\n${tab.model.getValue()}\n\`\`\``);
        if (selected) ctxParts.push(`[用户当前选中代码]\n\`\`\`${tab.language}\n${selected}\n\`\`\``);
        if (errSummary) ctxParts.push(`[最近报错]\n${errSummary}`);
      }
      if (attachedImages.length > 0) {
        ctxParts.push(`[用户附带了 ${attachedImages.length} 张图片，请结合图片内容直接回答]`);
      }
      ctxParts.push(`[用户指令]\n${text}`);
      finalPrompt = ctxParts.join('\n\n');
    }

    state.activeChatReqId = startAiRequest({
      mode: 'chat',
      agentMode: isAgentOn,
      language: tab ? tab.language : 'cpp',
      images: attachedImages,
      prompt: finalPrompt,
      history: historySnapshot,
      onStatus: (s) => ($('chatStreamStatus').textContent = s),
      onTool: (toolEvent) => {
        toolsTray.classList.remove('hidden');
        let chip = toolChips.get(toolEvent.id);
        if (!chip) {
          chip = document.createElement('span');
          toolsTray.appendChild(chip);
          toolChips.set(toolEvent.id, chip);
        }
        chip.className = `agent-tool-chip ${toolEvent.status || 'running'}`;
        const icon = toolEvent.status === 'done' ? '✓' : toolEvent.status === 'error' ? '✕' : '⚙';
        chip.textContent = `${icon} ${toolEvent.label}`;

        const existing = savedTools.find((x) => x.id === toolEvent.id);
        if (existing) { existing.label = toolEvent.label; existing.status = toolEvent.status; }
        else savedTools.push({ id: toolEvent.id, label: toolEvent.label, status: toolEvent.status });

        $('chatMessages').scrollTop = $('chatMessages').scrollHeight;
      },
      onDelta: (_, fullText) => {
        textContainer.innerHTML = renderMarkdown(fullText, { showDiffApply: true });
        wireCodeCardActions(textContainer);
        $('chatMessages').scrollTop = $('chatMessages').scrollHeight;
      },
      onDone: async (finalText, mutated) => {
        state.activeChatReqId = null;
        $('btnChatStop').classList.add('hidden');
        $('chatStreamStatus').classList.add('hidden');
        const safeText = finalText || (mutated ? '已完成工作区文件操作 ✦' : '(AI 未返回内容)');
        textContainer.innerHTML = renderMarkdown(safeText, { showDiffApply: true });
        wireCodeCardActions(textContainer);

        sess.messages.push({ role: 'assistant', content: safeText, tools: savedTools });
        sess.updatedAt = Date.now();
        persistChatStore();

        if (mutated) {
          await syncWorkspaceFromDisk();
          showToast('✦ AI 已自动同步更新工作区文件');
        }
        $('chatMessages').scrollTop = $('chatMessages').scrollHeight;
      },
      onError: (err) => {
        state.activeChatReqId = null;
        $('btnChatStop').classList.add('hidden');
        $('chatStreamStatus').classList.add('hidden');
        textContainer.innerHTML = `<p style="color:var(--rose);">✕ ${escapeHtml(err)}</p>`;
      },
    });
  }

  // ---- 1-Click Model & Effort Picker + Settings ----
  function currentModelSummary() {
    const s = state.settings || {};
    if (s.provider === 'api') return `API · ${s.apiModel || 'Custom'}`;
    const model = s.codexModel || state.codexCatalog.defaultModel || 'Codex';
    return s.codexEffort ? `${model} · ${s.codexEffort}` : model;
  }

  function syncSettingsUi() {
    const s = state.settings;
    $('selectCppStd').value = s.cppStd || 'c++20';
    applyTheme(s.theme || 'glacier');

    const isApi = s.provider === 'api';
    const summary = currentModelSummary();
    $('modelPickerLabel').textContent = summary;
    $('btnModelPicker').classList.toggle('is-api', isApi);
    $('btnChatModelChip').textContent = `${isApi ? s.apiModel || 'API' : s.codexModel || state.codexCatalog.defaultModel || 'Codex'} ▾`;
    $('btnAiTabToggle').classList.toggle('active', state.tabEnabled);

    const agentOn = s.agentMode !== false;
    document.querySelectorAll('#agentModeSwitch .mode-pill').forEach((b) => {
      b.classList.toggle('active', (b.dataset.agent === 'true') === agentOn);
    });

    if (state.editor) {
      state.editor.updateOptions({ fontSize: Number(s.fontSize) || 15 });
    }
    renderModelPickerContents();
  }

  function renderModelPickerContents() {
    const s = state.settings;
    if (!s) return;
    const isApi = s.provider === 'api';

    document.querySelectorAll('#quickProviderSegment .seg-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.provider === (isApi ? 'api' : 'codex'));
    });
    $('quickCodexPane').classList.toggle('hidden', isApi);
    $('quickApiPane').classList.toggle('hidden', !isApi);

    // Populate Codex model list from local cache + current selection
    const listEl = $('codexModelList');
    const allModels = ['', ...state.codexCatalog.models];
    const currentModel = s.codexModel || '';
    if (!allModels.includes(currentModel)) allModels.splice(1, 0, currentModel);
    const modelLabel = (slug) => slug || '跟随 Codex 默认模型';

    listEl.innerHTML = '';
    for (const slug of allModels) {
      const btn = document.createElement('button');
      btn.className = 'model-option' + (slug === currentModel ? ' active' : '');
      btn.innerHTML = `<span>${escapeHtml(modelLabel(slug))}</span><span>${slug === currentModel ? '✓' : ''}</span>`;
      btn.addEventListener('click', async () => {
        state.settings = await api.settings.save({ provider: 'codex', codexModel: slug });
        syncSettingsUi();
        closeModelPicker();
        showToast(`已切换模型：${modelLabel(slug)}`);
      });
      listEl.appendChild(btn);
    }

    document.querySelectorAll('#quickEffortPills .effort-btn').forEach((b) => {
      b.classList.toggle('active', b.dataset.effort === (s.codexEffort || ''));
    });

    $('quickApiModelInput').value = s.apiModel || 'gpt-4o-mini';
    $('quickApiHint').textContent = s.apiKeyConfigured
      ? `接口：${s.apiBaseUrl || 'https://api.openai.com/v1'}（Key 已配置）`
      : '尚未配置 API Key，点击下方按钮填入后即可使用。';

    // Also keep Settings modal dropdown in sync
    const sel = $('selectCodexModel');
    if (sel) {
      sel.innerHTML = allModels.map((m) => `<option value="${escapeHtml(m)}">${escapeHtml(modelLabel(m))}</option>`).join('');
      sel.value = currentModel;
    }
  }

  function toggleModelPicker(anchorEl) {
    const pop = $('modelPickerPopover');
    const opening = pop.classList.contains('hidden');
    if (!opening) {
      pop.classList.add('hidden');
      return;
    }
    renderModelPickerContents();
    if (anchorEl) {
      const rect = anchorEl.getBoundingClientRect();
      pop.style.top = `${Math.round(rect.bottom + 8)}px`;
      pop.style.right = `${Math.max(12, Math.round(window.innerWidth - rect.right))}px`;
    }
    pop.classList.remove('hidden');
  }

  function closeModelPicker() {
    $('modelPickerPopover').classList.add('hidden');
  }

  function setThemeSegment(themeKey) {
    document.querySelectorAll('#themeSegment .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.theme === themeKey));
    $('themeSegment').dataset.selected = themeKey;
  }

  function setProviderSegment(provider) {
    document.querySelectorAll('#providerSegment .seg-btn').forEach((b) => b.classList.toggle('active', b.dataset.provider === provider));
    $('codexSettingsGroup').classList.toggle('hidden', provider !== 'codex');
    $('apiSettingsGroup').classList.toggle('hidden', provider !== 'api');
    $('providerSegment').dataset.selected = provider;
  }

  function openSettingsModal() {
    closeModelPicker();
    const s = state.settings;
    setThemeSegment(s.theme || 'glacier');
    setProviderSegment(s.provider || 'codex');
    renderModelPickerContents();
    $('selectCodexEffort').value = s.codexEffort || '';
    $('inputApiBaseUrl').value = s.apiBaseUrl || 'https://api.openai.com/v1';
    $('inputApiKey').value = '';
    $('inputApiKey').placeholder = s.apiKeyConfigured ? '已保存，留空继续使用' : '输入你的 API Key';
    $('clearApiKey').checked = false;
    $('clearApiKeyRow').classList.toggle('hidden', !s.apiKeyConfigured);
    $('inputApiModel').value = s.apiModel || 'gpt-4o-mini';
    $('inputFontSize').value = s.fontSize || 15;
    $('chkAiTabAuto').checked = !!s.aiTabAuto;
    $('settingsModal').classList.remove('hidden');
  }

  async function saveSettingsFromModal() {
    const next = {
      theme: $('themeSegment').dataset.selected || 'glacier',
      provider: $('providerSegment').dataset.selected || 'codex',
      codexModel: $('selectCodexModel').value,
      codexEffort: $('selectCodexEffort').value,
      apiBaseUrl: $('inputApiBaseUrl').value.trim() || 'https://api.openai.com/v1',
      apiModel: $('inputApiModel').value.trim() || 'gpt-4o-mini',
      fontSize: Math.max(12, Math.min(24, parseInt($('inputFontSize').value, 10) || 15)),
      aiTabAuto: $('chkAiTabAuto').checked,
    };
    const enteredKey = $('inputApiKey').value.trim();
    if (enteredKey || $('clearApiKey').checked) next.apiKey = enteredKey;
    try {
      if (next.provider === 'api' && !['https:', 'http:'].includes(new URL(next.apiBaseUrl).protocol)) {
        throw new Error('请选择 HTTP 或 HTTPS 地址。');
      }
      state.settings = await api.settings.save(next);
    } catch (error) {
      showToast(`无法保存设置：${error.message}`);
      return;
    }
    $('inputApiKey').value = '';
    syncSettingsUi();
    $('settingsModal').classList.add('hidden');
    showToast(`✓ 已保存 · 当前模型：${currentModelSummary()}`);
  }

  let loginPoll;
  let cppSetupBusy = false;

  function showCppStatus(message) {
    const cpp = state.runtimes?.cpp;
    $('cppSetupStatus').textContent = message || cpp?.name || '正在检测本机编译器…';
    const missing = cpp && !cpp.available;
    for (const id of ['btnInstallCpp', 'btnCppDownload', 'cppSetupHint']) {
      $(id).classList.toggle('hidden', !missing);
    }
    $('btnInstallCpp').disabled = cppSetupBusy;
    $('btnDetectCpp').disabled = cppSetupBusy;
  }

  async function refreshRuntimes(refresh = false) {
    state.runtimes = await api.runtimes.detect(refresh);
    updateRuntimeUiForActiveTab();
    showCppStatus();
  }

  const codexStatusText = {
    connected: 'PrismCpp 已登录 Codex。',
    pending: '请在浏览器中完成 ChatGPT 授权。授权后会自动刷新。',
    'signed-out': '尚未登录。编辑和编译 C++ 可以直接使用。',
    missing: '安装包中的 Codex CLI 不完整，请重新安装 PrismCpp。',
    unavailable: '暂时无法读取 Codex 登录状态，请重试。',
  };

  function showCodexStatus(status) {
    state.codexStatus = status;
    $('codexSetupStatus').textContent = status.message || codexStatusText[status.state];
    $('btnCodexLogin').classList.toggle('hidden', !['signed-out', 'unavailable'].includes(status.state));
    $('btnCodexCancel').classList.toggle('hidden', status.state !== 'pending');
    $('btnCodexLogout').classList.toggle('hidden', status.state !== 'connected');
  }

  async function refreshCodexStatus() {
    clearTimeout(loginPoll);
    try {
      const previous = state.codexStatus?.state;
      const status = await api.setup.codexStatus();
      showCodexStatus(status);
      if (status.state === 'pending') loginPoll = setTimeout(refreshCodexStatus, 1500);
      if (status.state === 'connected' && previous !== 'connected') {
        state.codexCatalog = await api.ai.listCodexModels();
        renderModelPickerContents();
      }
    } catch (_) {
      showCodexStatus({ state: 'unavailable' });
    }
  }

  function openSetup() {
    closeModelPicker();
    $('setupModal').classList.remove('hidden');
    $('btnFinishSetup').focus();
    refreshCodexStatus();
  }

  async function closeSetup() {
    $('setupModal').classList.add('hidden');
    $('btnSetup').focus();
    if (!state.settings.setupSeen) {
      state.settings = await api.settings.save({ setupSeen: true });
    }
  }

  function bindSetupEvents() {
    $('btnSetup').addEventListener('click', openSetup);
    $('btnCodexAccount').addEventListener('click', openSetup);
    $('btnCloseSetup').addEventListener('click', closeSetup);
    $('btnFinishSetup').addEventListener('click', closeSetup);
    $('btnDetectCpp').addEventListener('click', () => refreshRuntimes(true).catch(() => showCppStatus('重新检测失败，请再试一次。')));
    $('btnCppDownload').addEventListener('click', () => api.setup.openCppDownload());
    api.setup.onCppProgress(showCppStatus);
    $('btnInstallCpp').addEventListener('click', async () => {
      if (cppSetupBusy) return;
      cppSetupBusy = true;
      let message = '正在准备安装…';
      showCppStatus(message);
      try {
        const result = await api.setup.installCpp();
        state.runtimes = result.runtimes;
        updateRuntimeUiForActiveTab();
        message = result.message;
      } catch (error) {
        message = error.message.replace(/^.*?Error: /, '');
      } finally {
        cppSetupBusy = false;
        showCppStatus(message);
      }
    });
    $('btnCodexLogin').addEventListener('click', async () => {
      try {
        showCodexStatus(await api.setup.codexLogin());
        refreshCodexStatus();
      } catch (_) {
        showCodexStatus({ state: 'unavailable' });
      }
    });
    $('btnCodexCancel').addEventListener('click', async () => {
      await api.setup.codexCancel();
      refreshCodexStatus();
    });
    $('btnCodexLogout').addEventListener('click', async () => {
      if (!await api.setup.codexLogout()) showToast('退出登录失败，请重试。');
      refreshCodexStatus();
    });
    $('btnSetupApi').addEventListener('click', () => {
      closeSetup();
      openSettingsModal();
      setProviderSegment('api');
      $('inputApiKey').focus();
    });
  }

  // ---- Prompt Dialog (New File / Rename) ----
  let promptResolve = null;
  function openPromptDialog(title, defaultVal = '', showLangChips = true) {
    $('promptModalTitle').textContent = title;
    $('newFileLangChips').classList.toggle('hidden', !showLangChips);
    const inp = $('promptModalInput');
    inp.value = defaultVal;
    $('promptModal').classList.remove('hidden');
    setTimeout(() => { inp.focus(); inp.select(); }, 20);
    return new Promise((resolve) => { promptResolve = resolve; });
  }

  function finishPromptDialog(val) {
    $('promptModal').classList.add('hidden');
    if (promptResolve) {
      const r = promptResolve;
      promptResolve = null;
      r(val);
    }
  }

  // ---- Splitters ----
  function initSplitters() {
    document.querySelectorAll('.splitter').forEach((sp) => {
      sp.addEventListener('mousedown', (e) => {
        e.preventDefault();
        sp.classList.add('dragging');
        const target = sp.dataset.target;
        const startX = e.clientX, startY = e.clientY;
        const leftEl = $('leftSidebar'), rightEl = $('rightSidebar'), bottomEl = $('bottomConsole');
        const initLeftW = leftEl.offsetWidth, initRightW = rightEl.offsetWidth, initBottomH = bottomEl.offsetHeight;

        const onMove = (ev) => {
          if (target === 'left') leftEl.style.width = `${Math.max(175, Math.min(380, initLeftW + (ev.clientX - startX)))}px`;
          else if (target === 'right') rightEl.style.width = `${Math.max(280, Math.min(560, initRightW - (ev.clientX - startX)))}px`;
          else if (target === 'bottom') bottomEl.style.height = `${Math.max(120, Math.min(460, initBottomH - (ev.clientY - startY)))}px`;
        };
        const onUp = () => {
          sp.classList.remove('dragging');
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      });
    });
  }

  // ---- Bind Events ----
  function bindEvents() {
    bindSetupEvents();
    $('winMin').addEventListener('click', () => api.window.minimize());
    $('winMax').addEventListener('click', () => api.window.toggleMaximize());
    $('winClose').addEventListener('click', () => api.window.close());

    // 1-Click Theme Switcher right in Titlebar
    $('btnThemeCycle').addEventListener('click', async () => {
      const curIdx = THEME_ORDER.indexOf(state.settings.theme || 'glacier');
      const nextTheme = THEME_ORDER[(curIdx + 1) % THEME_ORDER.length];
      state.settings = await api.settings.save({ theme: nextTheme });
      applyTheme(nextTheme);
      showToast(`主题已切换：${THEME_META[nextTheme].icon} ${THEME_META[nextTheme].label}`);
    });

    // 1-Click Model Picker (from both Titlebar and AI Chat header)
    $('btnModelPicker').addEventListener('click', (e) => {
      e.stopPropagation();
      toggleModelPicker($('btnModelPicker'));
    });
    $('btnChatModelChip').addEventListener('click', (e) => {
      e.stopPropagation();
      toggleModelPicker($('btnChatModelChip'));
    });
    document.addEventListener('click', (e) => {
      if (!e.target.closest('#modelPickerPopover') && !e.target.closest('#btnModelPicker') && !e.target.closest('#btnChatModelChip')) {
        closeModelPicker();
      }
    });

    document.querySelectorAll('#quickProviderSegment .seg-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const prov = btn.dataset.provider;
        state.settings = await api.settings.save({ provider: prov });
        syncSettingsUi();
      });
    });

    document.querySelectorAll('#quickEffortPills .effort-btn').forEach((btn) => {
      btn.addEventListener('click', async () => {
        state.settings = await api.settings.save({ codexEffort: btn.dataset.effort });
        syncSettingsUi();
        showToast(`思考深度已切换为：${btn.dataset.effort}`);
      });
    });

    const applyCustomCodex = async () => {
      const m = $('quickCustomCodexModel').value.trim();
      if (!m) return;
      state.settings = await api.settings.save({ provider: 'codex', codexModel: m });
      $('quickCustomCodexModel').value = '';
      syncSettingsUi();
      closeModelPicker();
      showToast(`已切换 Codex 模型：${m}`);
    };
    $('btnApplyCustomCodex').addEventListener('click', applyCustomCodex);
    $('quickCustomCodexModel').addEventListener('keydown', (e) => { if (e.key === 'Enter') applyCustomCodex(); });

    $('btnQuickApiApply').addEventListener('click', async () => {
      const m = $('quickApiModelInput').value.trim();
      if (!m) return;
      state.settings = await api.settings.save({ provider: 'api', apiModel: m });
      syncSettingsUi();
      closeModelPicker();
      showToast(`API 模型已切换为：${m}`);
    });
    $('btnOpenApiSettings').addEventListener('click', () => {
      openSettingsModal();
      setProviderSegment('api');
    });

    // Workspace controls
    $('btnOpenFolder').addEventListener('click', async () => {
      const res = await api.workspace.openDialog();
      if (!res) return;
      state.workspaceDir = res.dir;
      state.tree = res.tree;
      $('workspaceName').textContent = res.dir.split(/[\\/]/).filter(Boolean).pop() || 'workspace';
      renderFileTree();
      const first = findFirstCodeFile(state.tree);
      if (first) await openFile(first.path);
      showToast(`已切换工作目录：${res.dir}`);
    });

    $('btnNewFile').addEventListener('click', async () => {
      const active = getActiveTab();
      const defaultName = active && active.language === 'python' ? 'script.py' : 'practice.cpp';
      const name = await openPromptDialog('新建代码文件', defaultName, true);
      if (!name) return;
      try {
        const res = await api.fs.createFile(state.workspaceDir, name);
        await refreshWorkspace();
        await openFile(res.path);
        showToast(`已创建 ${name}`);
      } catch (err) {
        showToast(`创建失败：${err.message}`);
      }
    });

    document.querySelectorAll('#newFileLangChips .mini-pill').forEach((chip) => {
      chip.addEventListener('click', () => {
        const ext = chip.dataset.ext;
        const inp = $('promptModalInput');
        const stem = (inp.value.trim() || 'demo').replace(/\.[^.]+$/, '');
        inp.value = stem + ext;
        inp.focus();
      });
    });

    $('btnRefreshTree').addEventListener('click', async () => { await refreshWorkspace(); showToast('目录已刷新'); });
    $('btnRevealFolder').addEventListener('click', () => api.workspace.reveal(state.activePath || state.workspaceDir));

    $('selectCppStd').addEventListener('change', async (e) => {
      state.settings = await api.settings.save({ cppStd: e.target.value });
      showToast(`C++ 标准已切换为 ${e.target.value.toUpperCase()}`);
    });

    $('btnRun').addEventListener('click', () => runActiveFile());
    $('btnStop').addEventListener('click', async () => {
      await api.runner.stop();
      $('btnStop').classList.add('hidden');
      showToast('已停止当前运行进程');
    });

    $('btnQuickDiagnose').addEventListener('click', () => {
      const firstErr = state.diagnostics.find((d) => d.severity === 'error');
      if (firstErr) openCrystalDiagnosis(firstErr);
    });
    $('btnInlineEdit').addEventListener('click', () => openInlineEditBar());

    $('btnAiTabToggle').addEventListener('click', () => {
      state.tabEnabled = !state.tabEnabled;
      syncSettingsUi();
      showToast(state.tabEnabled ? '✓ Tab 幽灵补齐已开启' : '已暂停 Tab 幽灵补齐');
    });

    // Settings Modal
    $('btnSettings').addEventListener('click', openSettingsModal);
    $('btnCloseSettings').addEventListener('click', () => $('settingsModal').classList.add('hidden'));
    $('btnCancelSettings').addEventListener('click', () => $('settingsModal').classList.add('hidden'));
    $('btnSaveSettings').addEventListener('click', saveSettingsFromModal);

    document.querySelectorAll('#themeSegment .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        setThemeSegment(btn.dataset.theme);
        applyTheme(btn.dataset.theme); // Live preview while choosing!
      });
    });
    document.querySelectorAll('#providerSegment .seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => setProviderSegment(btn.dataset.provider));
    });

    document.querySelectorAll('#apiSettingsGroup .api-presets .mini-pill').forEach((btn) => {
      btn.addEventListener('click', () => {
        const p = btn.dataset.preset;
        if (p === 'openai') { $('inputApiBaseUrl').value = 'https://api.openai.com/v1'; $('inputApiModel').value = 'gpt-4o-mini'; }
        else if (p === 'deepseek') { $('inputApiBaseUrl').value = 'https://api.deepseek.com/v1'; $('inputApiModel').value = 'deepseek-chat'; }
        else if (p === 'gemini') { $('inputApiBaseUrl').value = 'https://generativelanguage.googleapis.com/v1beta/openai'; $('inputApiModel').value = 'gemini-2.5-flash'; }
      });
    });

    // Prompt dialog
    $('btnClosePrompt').addEventListener('click', () => finishPromptDialog(null));
    $('btnPromptCancel').addEventListener('click', () => finishPromptDialog(null));
    $('btnPromptOk').addEventListener('click', () => finishPromptDialog($('promptModalInput').value.trim() || null));
    $('promptModalInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') finishPromptDialog($('promptModalInput').value.trim() || null);
      if (e.key === 'Escape') finishPromptDialog(null);
    });

    // Crystal Popover
    $('btnCrystalClose').addEventListener('click', closeCrystalPopover);
    $('btnCrystalRetry').addEventListener('click', () => {
      if (!state.crystalDiagnostic) return;
      if (state.crystalDiagnostic.isExplain) openCrystalExplainSelection();
      else openCrystalDiagnosis(state.crystalDiagnostic);
    });
    $('btnCrystalApplyFix').addEventListener('click', () => {
      if (state.crystalFixCode) openDiffReview(state.crystalFixCode, `修复第 ${state.crystalDiagnostic?.line || '?'} 行报错 (${state.crystalDiagnostic?.code || ''})`);
    });
    $('btnCrystalSendChat').addEventListener('click', () => {
      if (!state.crystalDiagnostic) return;
      const d = state.crystalDiagnostic;
      closeCrystalPopover();
      if (d.isExplain && d.codeSnippet) {
        sendChatMessage(`请针对这段代码继续深入讲讲背后的原理，并举一个实际应用场景：\n\`\`\`\n${d.codeSnippet}\n\`\`\``);
      } else {
        sendChatMessage(`关于第 ${d.line} 行报错「${d.code}: ${d.message}」，请帮我讲清底层原理并举个简短例子。`);
      }
    });

    // Bespoke Liquid Glass Right-Click Menu & Selection Float Bar
    $('monacoContainer').addEventListener('contextmenu', (e) => {
      e.preventDefault();
      e.stopPropagation();
      hideSelectionFloatBar();
      showEditorContextMenu(e.clientX, e.clientY);
    });
    document.querySelectorAll('#editorContextMenu [data-ctx]').forEach((btn) => {
      btn.addEventListener('click', () => handleEditorContextAction(btn.dataset.ctx));
    });
    document.addEventListener('click', (e) => {
      if (!e.target.closest('#editorContextMenu')) hideEditorContextMenu();
    });

    $('btnSelExplainCrystal').addEventListener('click', () => openCrystalExplainSelection());
    $('btnSelInlineEdit').addEventListener('click', () => {
      hideSelectionFloatBar();
      openInlineEditBar();
    });
    $('btnSelAskChat').addEventListener('click', () => {
      hideSelectionFloatBar();
      handleEditorContextAction('explain_chat');
    });

    // Inline Ctrl+K & Diff
    $('btnInlineClose').addEventListener('click', closeInlineEditBar);
    $('btnInlineSubmit').addEventListener('click', submitInlineEdit);
    $('inlineEditInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') submitInlineEdit();
      if (e.key === 'Escape') closeInlineEditBar();
    });
    $('btnDiffReject').addEventListener('click', closeDiffReview);
    $('btnDiffAccept').addEventListener('click', acceptDiffReview);

    // Console & stdin
    document.querySelectorAll('.console-tab').forEach((b) => b.addEventListener('click', () => switchConsoleTab(b.dataset.tab)));
    $('btnClearConsole').addEventListener('click', () => setConsole(''));
    const sendStdin = async () => {
      const inp = $('stdinInput');
      if (!state.isRunning) { showToast('当前没有正在运行的程序'); return; }
      if (await api.runner.stdin(inp.value)) {
        appendConsole(`${inp.value}\n`);
        inp.value = '';
      }
    };
    $('btnSendStdin').addEventListener('click', sendStdin);
    $('stdinInput').addEventListener('keydown', (e) => { if (e.key === 'Enter') sendStdin(); });

    // Agent / Ask Mode Switcher
    document.querySelectorAll('#agentModeSwitch .mode-pill').forEach((btn) => {
      btn.addEventListener('click', async () => {
        const nextAgent = btn.dataset.agent === 'true';
        state.settings = await api.settings.save({ agentMode: nextAgent });
        syncSettingsUi();
        showToast(nextAgent ? '⚡ 已开启 Agent 模式（AI 可直接创建/修改/删除文件）' : '💬 已切换为只读对话模式');
      });
    });

    // AI Chat, History Drawer, Ctrl+V Image Paste, Drag & Drop, Lightbox
    $('btnChatSend').addEventListener('click', () => sendChatMessage());
    $('btnChatStop').addEventListener('click', () => {
      if (state.activeChatReqId) { api.ai.cancel(state.activeChatReqId); state.activeChatReqId = null; }
      $('btnChatStop').classList.add('hidden');
      $('chatStreamStatus').classList.add('hidden');
    });
    $('chatInput').addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); sendChatMessage(); }
    });

    // Ctrl+V paste images straight into chat!
    const handlePasteImage = async (e) => {
      const items = e.clipboardData && e.clipboardData.items;
      if (!items) return;
      const imgFiles = [];
      for (const item of items) {
        if (item.kind === 'file' && item.type.startsWith('image/')) {
          const f = item.getAsFile();
          if (f) imgFiles.push(f);
        }
      }
      if (imgFiles.length > 0) {
        e.preventDefault();
        for (const f of imgFiles) await attachImageFile(f);
      }
    };
    $('chatInput').addEventListener('paste', handlePasteImage);
    $('rightSidebar').addEventListener('paste', (e) => {
      if (e.target !== $('chatInput')) handlePasteImage(e);
    });

    // Drag & drop images onto composer box
    const compBox = $('composerBox');
    compBox.addEventListener('dragover', (e) => {
      e.preventDefault();
      compBox.classList.add('drag-over');
    });
    compBox.addEventListener('dragleave', () => compBox.classList.remove('drag-over'));
    compBox.addEventListener('drop', async (e) => {
      e.preventDefault();
      compBox.classList.remove('drag-over');
      const files = e.dataTransfer && e.dataTransfer.files;
      if (!files) return;
      for (const f of files) {
        if (f.type && f.type.startsWith('image/')) await attachImageFile(f);
      }
    });

    // Pick images button
    $('btnAttachImage').addEventListener('click', async () => {
      const imgs = await api.chat.pickImages();
      if (imgs && imgs.length > 0) {
        state.pendingImages.push(...imgs);
        renderPendingImages();
        showToast(`🖼 已添加 ${imgs.length} 张图片`);
      }
    });

    // History popover & New chat session
    $('btnChatHistory').addEventListener('click', (e) => {
      e.stopPropagation();
      const pop = $('chatHistoryPopover');
      const opening = pop.classList.contains('hidden');
      if (opening) {
        renderHistoryList();
        pop.classList.remove('hidden');
      } else {
        pop.classList.add('hidden');
      }
    });
    $('btnCloseHistory').addEventListener('click', () => $('chatHistoryPopover').classList.add('hidden'));
    document.addEventListener('click', (e) => {
      if (!e.target.closest('#chatHistoryPopover') && !e.target.closest('#btnChatHistory')) {
        $('chatHistoryPopover').classList.add('hidden');
      }
    });

    $('btnClearChat').addEventListener('click', () => {
      const cur = getActiveSession();
      if (cur.messages && cur.messages.length > 0) {
        createNewChatSession(true);
        showToast('✦ 已开启新对话（旧对话已保存在 🕒 历史中）');
      } else {
        renderActiveSessionMessages();
      }
    });

    // Lightbox close
    $('btnCloseLightbox').addEventListener('click', () => $('imageLightbox').classList.add('hidden'));
    $('imageLightbox').addEventListener('click', (e) => {
      if (e.target === $('imageLightbox')) $('imageLightbox').classList.add('hidden');
    });

    document.querySelectorAll('.chip-btn').forEach((chip) => chip.addEventListener('click', () => sendChatMessage(chip.dataset.prompt)));

    window.addEventListener('keydown', (e) => {
      if (e.key === 'F5') { e.preventDefault(); runActiveFile(); }
      else if (e.key === 'Escape') {
        closeModelPicker();
        hideEditorContextMenu();
        hideSelectionFloatBar();
        $('chatHistoryPopover').classList.add('hidden');
        $('imageLightbox').classList.add('hidden');
        if (!$('diffOverlay').classList.contains('hidden')) closeDiffReview();
        else if (!$('crystalPopover').classList.contains('hidden')) closeCrystalPopover();
        else if (!$('inlineEditBar').classList.contains('hidden')) closeInlineEditBar();
        else if (!$('setupModal').classList.contains('hidden')) closeSetup();
        else if (!$('settingsModal').classList.contains('hidden')) $('settingsModal').classList.add('hidden');
      } else if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !$('diffOverlay').classList.contains('hidden')) {
        e.preventDefault();
        acceptDiffReview();
      }
    });
  }

  // Visual QA test helpers (only invoked via CLI capture flags)
  window.__prismTest = {
    setTheme: (t) => { state.settings.theme = t; applyTheme(t); },
    runPythonErrorDemo: async () => {
      const pyNode = state.tree.find((n) => n.name === '07_python_playground.py');
      if (!pyNode) return;
      await openFile(pyNode.path);
      const tab = getActiveTab();
      const broken = tab.model.getValue().replace('# avg_year = sum(s[2] for s in songs) / 0', 'avg_year = sum(s[2] for s in songs) / 0');
      tab.model.setValue(broken);
      await runActiveFile();
    },
    restoreDemo: async () => {
      const pyNode = state.tree.find((n) => n.name === '07_python_playground.py');
      if (pyNode) {
        const cur = await api.fs.readFile(pyNode.path);
        await api.fs.writeFile(pyNode.path, cur.replace(/\n(\s*)avg_year = sum\(s\[2\] for s in songs\) \/ 0/, '\n$1# avg_year = sum(s[2] for s in songs) / 0'));
      }
    },
  };

  async function boot() {
    state.codexCatalog = await api.ai.listCodexModels();
    state.settings = await api.settings.get();
    state.chatStore = await api.chat.loadStore();
    if (!state.chatStore || !Array.isArray(state.chatStore.sessions)) {
      state.chatStore = { activeSessionId: null, sessions: [] };
    }
    syncSettingsUi();
    initAiListeners();
    initRunnerListeners();
    initSplitters();
    initCrystalPopoverDrag();
    bindEvents();
    renderActiveSessionMessages();
    if (!state.settings.setupSeen) openSetup();
    refreshRuntimes().catch(() => showCppStatus('检测编译器失败，请点击重新检测。'));

    await initMonaco();
    await initWorkspace();

    // Live file-system sync whenever Agent or external tool mutates workspace files!
    api.workspace.onChanged(({ tree }) => {
      syncWorkspaceFromDisk(tree);
    });

  }

  boot();
})();
