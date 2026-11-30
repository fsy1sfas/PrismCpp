!ifndef BUILD_UNINSTALLER
  !include "nsDialogs.nsh"
  Var PrismDesktopShortcut
  Var PrismDesktopShortcutState

  # Keep electron-builder's shortcut handling and command-line switch.
  !undef isNoDesktopShortcut
  !define isNoDesktopShortcut `"" PrismNoDesktopShortcut ""`
  !macro _PrismNoDesktopShortcut _a _b _t _f
    StrCmp $PrismDesktopShortcutState ${BST_UNCHECKED} `${_t}`
    !insertmacro _isNoDesktopShortcut "${_a}" "${_b}" "${_t}" "${_f}"
  !macroend

  !macro customHeader
    LangString PrismShortcutTitle ${LANG_ENGLISH} "Additional options"
    LangString PrismShortcutTitle ${LANG_SIMPCHINESE} "附加选项"
    LangString PrismShortcutDescription ${LANG_ENGLISH} "Choose whether to add PrismCpp to your desktop."
    LangString PrismShortcutDescription ${LANG_SIMPCHINESE} "选择是否在桌面创建 PrismCpp 的启动入口。"
    LangString PrismShortcutLabel ${LANG_ENGLISH} "Create a desktop shortcut"
    LangString PrismShortcutLabel ${LANG_SIMPCHINESE} "创建桌面快捷方式"

    Function PrismShowShortcutPage
      ${If} ${isUpdated}
        Abort
      ${EndIf}
      !insertmacro MUI_HEADER_TEXT "$(PrismShortcutTitle)" "$(PrismShortcutDescription)"
      nsDialogs::Create 1018
      Pop $0
      ${If} $0 == error
        Abort
      ${EndIf}
      ${NSD_CreateCheckbox} 0 12u 100% 14u "$(PrismShortcutLabel)"
      Pop $PrismDesktopShortcut
      ${NSD_SetState} $PrismDesktopShortcut $PrismDesktopShortcutState
      nsDialogs::Show
    FunctionEnd

    Function PrismReadShortcutPage
      ${NSD_GetState} $PrismDesktopShortcut $PrismDesktopShortcutState
    FunctionEnd
  !macroend

  !macro customInit
    StrCpy $PrismDesktopShortcutState ${BST_CHECKED}
  !macroend

  !macro customPageAfterChangeDir
    Page custom PrismShowShortcutPage PrismReadShortcutPage
  !macroend

!endif
