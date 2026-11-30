/* ============================================================
   Prism Multi-Language Intelligence — C++20 / Python 3 / JavaScript
   Instant Local Tab Ghost Text + IntelliSense + AI Ghost Completion
   ============================================================ */

(function () {
  const CPP_HEADERS = [
    'iostream', 'vector', 'string', 'string_view', 'memory', 'algorithm',
    'unordered_map', 'map', 'set', 'unordered_set', 'array', 'optional',
    'variant', 'utility', 'functional', 'numeric', 'cmath', 'concepts',
    'ranges', 'span', 'format', 'thread', 'mutex', 'chrono', 'fstream', 'sstream',
  ];

  const CPP_STD_ITEMS = [
    { label: 'std::cout', insertText: 'std::cout << ${1:msg} << \'\\n\';', detail: '标准输出流' },
    { label: 'std::cin', insertText: 'std::cin >> ${1:var};', detail: '标准输入流' },
    { label: 'std::string', insertText: 'std::string', detail: '动态字符串' },
    { label: 'std::vector', insertText: 'std::vector<${1:int}> ${2:vec};', detail: '动态数组容器' },
    { label: 'std::unordered_map', insertText: 'std::unordered_map<${1:std::string}, ${2:int}> ${3:map};', detail: '哈希表 O(1)' },
    { label: 'std::unique_ptr', insertText: 'std::unique_ptr<${1:T}>', detail: '独占智能指针' },
    { label: 'std::make_unique', insertText: 'std::make_unique<${1:T}>(${2:args})', detail: '安全构造 unique_ptr' },
    { label: 'std::shared_ptr', insertText: 'std::shared_ptr<${1:T}>', detail: '共享智能指针' },
    { label: 'std::make_shared', insertText: 'std::make_shared<${1:T}>(${2:args})', detail: '安全构造 shared_ptr' },
    { label: 'std::move', insertText: 'std::move(${1:obj})', detail: '移动语义' },
    { label: 'std::sort', insertText: 'std::sort(${1:vec}.begin(), ${1:vec}.end());', detail: '排序算法' },
  ];

  const PY_ITEMS = [
    { label: 'def', insertText: 'def ${1:func_name}(${2:args}):\n    ${3:pass}', detail: 'Python 函数定义' },
    { label: 'class', insertText: 'class ${1:MyClass}:\n    def __init__(self${2:, name}):\n        ${3:self.name = name}', detail: 'Python 类定义' },
    { label: 'ifmain', insertText: 'if __name__ == "__main__":\n    ${1:main()}', detail: 'Python 主入口' },
    { label: 'for', insertText: 'for ${1:item} in ${2:items}:\n    ${3:print(item)}', detail: 'for 循环' },
    { label: 'withopen', insertText: 'with open(${1:"file.txt"}, "${2:r}", encoding="utf-8") as f:\n    ${3:content = f.read()}', detail: '安全文件读写' },
    { label: 'print', insertText: 'print(f"${1:result}")', detail: 'f-string 打印' },
    { label: 'listcomp', insertText: '[${1:x} for ${1:x} in ${2:items} if ${3:True}]', detail: '列表推导式' },
  ];

  const JS_ITEMS = [
    { label: 'console.log', insertText: 'console.log(${1:value});', detail: '控制台输出' },
    { label: 'asyncfn', insertText: 'async function ${1:run}(${2:}) {\n  ${3}\n}', detail: '异步函数' },
    { label: 'forof', insertText: 'for (const ${1:item} of ${2:items}) {\n  ${3}\n}', detail: 'for..of 遍历' },
  ];

  function extractLocalIdentifiers(code) {
    const set = new Set();
    const re = /\b([a-zA-Z_][a-zA-Z0-9_]{2,})\b/g;
    let m;
    while ((m = re.exec(code)) !== null) set.add(m[1]);
    return Array.from(set).slice(0, 120);
  }

  function predictCppGhost(trimmed, indent, fullText) {
    if (/^#inc(?:l(?:u(?:d(?:e)?)?)?)?$/.test(trimmed)) {
      const missing = CPP_HEADERS.find((h) => !fullText.includes(`<${h}>`)) || 'iostream';
      return `${'#include'.slice(trimmed.length)} <${missing}>`;
    }
    const incH = trimmed.match(/^#include\s*<([a-z_]*)$/);
    if (incH) {
      const hit = CPP_HEADERS.find((h) => h.startsWith(incH[1]) && h !== incH[1]);
      if (hit) return `${hit.slice(incH[1].length)}>`;
    }
    if (/^int\s+ma(?:i(?:n)?)?$/.test(trimmed)) {
      const tail = 'main'.slice(trimmed.split(/\s+/)[1].length);
      return `${tail}() {\n${indent}    std::cout << "Hello Prism!\\n";\n${indent}    return 0;\n${indent}}`;
    }
    if (/^std::co(?:u(?:t)?)?$/.test(trimmed)) return `${'std::cout'.slice(trimmed.length)} << "" << '\\n';`;
    if (/std::ve[a-z]*$/.test(trimmed)) return `${'vector'.slice(trimmed.match(/std::(ve[a-z]*)$/)[1].length)}<int> items;`;
    if (/std::un[a-z_]*$/.test(trimmed)) return `${'unique_ptr'.slice(trimmed.match(/std::(un[a-z_]*)$/)[1].length)}<int> ptr = std::make_unique<int>(42);`;
    if (/std::make_u[a-z_]*$/.test(trimmed)) return `${'make_unique'.slice(trimmed.match(/std::(make_u[a-z_]*)$/)[1].length)}<int>(0);`;
    if (/^for\s*\($/.test(trimmed)) return `const auto& item : items) {\n${indent}    std::cout << item << '\\n';\n${indent}}`;
    const cls = trimmed.match(/^(class|struct)\s+([A-Z][a-zA-Z0-9_]*)$/);
    if (cls) {
      return cls[1] === 'class'
        ? ` {\n${indent}public:\n${indent}    ${cls[2]}() = default;\n${indent}    ~${cls[2]}() = default;\n\n${indent}private:\n${indent}    \n${indent}};`
        : ` {\n${indent}    int id = 0;\n${indent}};`;
    }
    if (/^template\s*<$/.test(trimmed)) return `typename T>\n${indent}`;
    if (/^ret(?:u(?:r(?:n)?)?)?$/.test(trimmed)) return `${'return'.slice(trimmed.length)} 0;`;
    return null;
  }

  function predictPythonGhost(trimmed, indent) {
    if (/^if\s+__na[a-z_]*$/.test(trimmed)) {
      return `${'__name__'.slice(trimmed.split(/\s+/)[1].length)} == "__main__":\n${indent}    main()`;
    }
    const defMatch = trimmed.match(/^def\s+([a-zA-Z_]\w*)$/);
    if (defMatch) return `():\n${indent}    pass`;
    const clsMatch = trimmed.match(/^class\s+([A-Z]\w*)$/);
    if (clsMatch) return `:\n${indent}    def __init__(self):\n${indent}        pass`;
    if (/^for\s+([a-zA-Z_]\w*)\s+in$/.test(trimmed)) return ` range(10):\n${indent}    print(${trimmed.split(/\s+/)[1]})`;
    if (/^pr(?:i(?:n(?:t)?)?)?$/.test(trimmed)) return `${'print'.slice(trimmed.length)}(f"")`;
    if (/^with\s+op(?:e(?:n)?)?$/.test(trimmed)) return `${'open'.slice(trimmed.split(/\s+/)[1].length)}("data.txt", "r", encoding="utf-8") as f:\n${indent}    text = f.read()`;
    return null;
  }

  function predictJsGhost(trimmed, indent) {
    if (/^con(?:s(?:o(?:l(?:e)?)?)?)?$/.test(trimmed)) return `${'console'.slice(trimmed.length)}.log();`;
    if (/^for\s*\($/.test(trimmed)) return `const item of items) {\n${indent}  console.log(item);\n${indent}}`;
    const fn = trimmed.match(/^(?:async\s+)?function\s+([a-zA-Z_]\w*)$/);
    if (fn) return `() {\n${indent}  \n${indent}}`;
    return null;
  }

  function predictLocalGhost(model, position, lang) {
    const lineContent = model.getLineContent(position.lineNumber);
    const before = lineContent.slice(0, position.column - 1);
    if (lineContent.slice(position.column - 1).trim().length > 0) return null;
    const trimmed = before.trimStart();
    if (!trimmed) return null;
    const indent = before.slice(0, before.length - trimmed.length);

    if (lang === 'cpp') return predictCppGhost(trimmed, indent, model.getValue());
    if (lang === 'python') return predictPythonGhost(trimmed, indent);
    if (lang === 'javascript' || lang === 'typescript') return predictJsGhost(trimmed, indent);
    return null;
  }

  function registerMultiLangIntelligence(monaco, options) {
    // 1. IntelliSense dropdowns for C++, Python, JavaScript
    const langConfigs = [
      { lang: 'cpp', triggers: [':', '<', '.', '#'], items: CPP_STD_ITEMS },
      { lang: 'python', triggers: ['.', ' '], items: PY_ITEMS },
      { lang: 'javascript', triggers: ['.'], items: JS_ITEMS },
    ];

    for (const cfg of langConfigs) {
      monaco.languages.registerCompletionItemProvider(cfg.lang, {
        triggerCharacters: cfg.triggers,
        provideCompletionItems(model, position) {
          const word = model.getWordUntilPosition(position);
          const range = {
            startLineNumber: position.lineNumber,
            endLineNumber: position.lineNumber,
            startColumn: word.startColumn,
            endColumn: word.endColumn,
          };
          const linePrefix = model.getLineContent(position.lineNumber).slice(0, position.column - 1);

          if (cfg.lang === 'cpp' && /#include\s*<[a-z_]*$/.test(linePrefix)) {
            return {
              suggestions: CPP_HEADERS.map((h) => ({
                label: h,
                kind: monaco.languages.CompletionItemKind.File,
                insertText: h + '>',
                detail: 'C++ 标准库头文件',
                range,
              })),
            };
          }

          const suggestions = cfg.items.map((s) => ({
            label: s.label,
            kind: monaco.languages.CompletionItemKind.Snippet,
            insertText: s.insertText,
            insertTextRules: monaco.languages.CompletionItemInsertTextRule.InsertAsSnippet,
            detail: s.detail,
            range,
          }));

          for (const id of extractLocalIdentifiers(model.getValue())) {
            suggestions.push({
              label: id,
              kind: monaco.languages.CompletionItemKind.Variable,
              insertText: id,
              detail: '当前文件符号',
              range,
            });
          }
          return { suggestions };
        },
      });
    }

    // 2. Cursor-style Tab Ghost Text Inline Completions across ALL major languages!
    let aiGhostTimer = null;
    let activeGhostReqId = null;

    for (const lang of ['cpp', 'python', 'javascript', 'typescript', 'lua']) {
      monaco.languages.registerInlineCompletionsProvider(lang, {
        async provideInlineCompletions(model, position, context, token) {
          if (!options.isTabEnabled()) return { items: [] };

          const localGhost = predictLocalGhost(model, position, lang);
          if (localGhost && !options.isForceAiTrigger()) {
            return {
              items: [{
                insertText: localGhost,
                range: new monaco.Range(position.lineNumber, position.column, position.lineNumber, position.column),
              }],
            };
          }

          const forceAi = options.consumeForceAiTrigger();
          if (!forceAi && !options.isAiAutoEnabled()) return { items: [] };

          const lineText = model.getLineContent(position.lineNumber).slice(0, position.column - 1);
          if (!forceAi && lineText.trim().length < 4) return { items: [] };

          if (!forceAi) {
            await new Promise((resolve) => {
              clearTimeout(aiGhostTimer);
              aiGhostTimer = setTimeout(resolve, 950);
            });
            if (token.isCancellationRequested) return { items: [] };
          }

          if (activeGhostReqId) options.cancelAi(activeGhostReqId);

          try {
            const completion = await options.requestAiCompletion(model, position, lang, token, (id) => {
              activeGhostReqId = id;
            });
            if (!completion || token.isCancellationRequested) return { items: [] };
            return {
              items: [{
                insertText: completion,
                range: new monaco.Range(position.lineNumber, position.column, position.lineNumber, position.column),
              }],
            };
          } catch (_) {
            return { items: [] };
          }
        },
        freeInlineCompletions() {},
      });
    }
  }

  window.PrismCppIntel = { registerCppIntelligence: registerMultiLangIntelligence };
})();
