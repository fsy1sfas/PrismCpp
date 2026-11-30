# PrismCpp

PrismCpp 是一个面向 Windows 的 C++ 练习编辑器。打开自带的练习文件，就能编辑、编译、运行，并在编辑器里查看对应的报错行。Monaco 编辑器和示例随安装包提供，Codex 编程助手可按需启用。

## 下载与使用

1. 到 [GitHub Releases](https://github.com/fsy1sfas/PrismCpp/releases/latest) 下载 `PrismCpp-Setup-*-win-x64.exe`，双击安装。
2. 首次启动会打开 **环境配置**。已有 MSVC、GCC 或 Clang 时，PrismCpp 会自动检测。没有编译器时，点 **一键安装 C++ 工具链**，按 Windows 提示完成 Microsoft Build Tools 和 Windows SDK 安装。
3. 点 **进入编辑器**，打开左侧的 `01_welcome_playground.cpp`，点 **编译运行**。也可以用 **打开文件夹** 加载自己的练习目录。
4. 要用 AI 时，在 **环境配置** 点 **用 ChatGPT 登录**，完成浏览器授权后返回软件。也可以在同一处选 **使用 API Key**，配置自己的 OpenAI 兼容接口。

初始发布包适用于 **Windows 10 22H2 和 Windows 11 的 x64 系统**。安装 C++ 工具链和使用云端 AI 需要联网。安装包当前未做代码签名，Windows 可能显示未知发布者。

## 功能

- **C++ 练习**：内置入门、RAII、模板、智能指针、移动语义和小型 RPG 示例，支持 C++17、20、23 单文件编译运行。
- **编译反馈**：在编辑器标出诊断位置，保留原始编译输出，支持从控制台输入。
- **其他语言**：可编辑 Python、JavaScript 和 HTML。运行 Python 和 JavaScript 脚本需要系统安装相应解释器。
- **可选 AI**：Codex 或自定义 OpenAI 兼容接口。可在设置中启用 AI 补全，也可以请求解释错误或修改当前工作区的文件。

代码编辑和本地编译无需注册。PrismCpp 的默认练习目录、设置和聊天记录位于当前 Windows 用户的 `%APPDATA%\prism-cpp` 下。Codex 使用独立的本机登录目录，可通过 **环境配置** 退出。自定义 API Key 由 Windows 加密后保存。使用 AI 时，相关请求和选中的代码上下文会发送给所选服务。

## 提交问题或建议

先在 [Issues](https://github.com/fsy1sfas/PrismCpp/issues) 搜一下，再选择 [报告问题或提出功能建议](https://github.com/fsy1sfas/PrismCpp/issues/new/choose)。如果是编译、安装或登录故障，提供 PrismCpp 版本、Windows 版本、复现步骤和相关错误文字，便于确认问题。请先删去日志和截图中的 API Key、登录信息和私有代码。

## 从源码构建

需要 Windows x64、Node.js 22 或更新版本，以及 npm。发布包包含 Electron、Monaco 和 Codex CLI，普通安装用户无需另装 Node.js 来启动 PrismCpp。

```powershell
npm ci
npm start
npm run verify
npm run build:installer
```

`npm run verify` 使用本机 C++ 编译器检查编译、运行和诊断解析。安装器输出到 `release/PrismCpp-Setup-1.1.0-win-x64.exe`。第三方许可见 [third-party](third-party/)。
