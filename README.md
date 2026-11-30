# PrismCpp

PrismCpp is a Windows editor for practicing C++. Open a bundled exercise or a folder of your own, compile and run a source file, and jump to the lines reported by the compiler. The editor and exercises work offline. Codex and OpenAI-compatible AI providers are optional.

## Install

1. Download `PrismCpp-Setup-*-win-x64.exe` from [GitHub Releases](https://github.com/fsy1sfas/PrismCpp/releases/latest).
2. Run the installer. Choose an installation folder and whether to create a desktop shortcut, then select **Install**.
3. Select the launch option on the final page to open PrismCpp.

The installer targets Windows 10 22H2 and Windows 11 on x64. It is currently unsigned, so Windows may show an unknown-publisher notice. The editor interface is in Simplified Chinese.

## First run

- The setup screen detects MSVC, GCC, or Clang. If it finds none, use the C++ toolchain button to start Microsoft Build Tools and Windows SDK installation. This requires internet access and may require administrator approval.
- Open `01_welcome_playground.cpp` and select **Compile and run** to try the compiler. You can also open your own practice folder.
- To enable AI, select **Sign in with ChatGPT** and complete authorization in your browser. Alternatively, enter your API key and base URL for an OpenAI-compatible provider. Editing and local compilation work without an account.

## Features

- Single-file compilation and execution in C++17, C++20, and C++23 modes.
- In-editor compiler diagnostics, raw build output, and interactive console input.
- Exercises covering RAII, templates, smart pointers, move semantics, and a small RPG.
- Editing for Python, JavaScript, and HTML. Running Python or JavaScript scripts requires the corresponding system runtime.
- Optional AI completions, explanations for compiler errors, and edits to files in the current workspace.

The default workspace, settings, and chat history are stored under `%APPDATA%\prism-cpp`. PrismCpp uses a separate local Codex profile, and Windows encrypts saved custom API keys. AI requests and any selected code context go to the provider you configure.

## Feedback

Search [existing issues](https://github.com/fsy1sfas/PrismCpp/issues) before [reporting a bug or requesting a feature](https://github.com/fsy1sfas/PrismCpp/issues/new/choose). For installation, sign-in, or compiler problems, include the PrismCpp version, Windows version, steps to reproduce, and error text. Remove credentials and private code from any logs or screenshots you share.

## Build from source

Use Windows x64 and Node.js 22 or later. End users can run the packaged editor without installing Node.js.

```powershell
npm ci
npm start
npm run verify
npm run build:installer
```

`npm run verify` checks compilation, execution, and diagnostics with your local C++ compiler. The installer is written to `release/PrismCpp-Setup-<version>-win-x64.exe`. See [third-party notices](third-party/) for bundled components.
