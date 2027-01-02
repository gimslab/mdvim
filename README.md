<p align="center">
  <strong>English</strong> | <a href="./README.ko.md">한국어</a>
</p>

# mdvim

> **Cross-platform Markdown & Text Editor with True Embedded Neovim and WYSIWYG Projection**
>
> A cross-platform desktop editor that seamlessly switches between the full power of an embedded Neovim backend and an intuitive real-time WYSIWYG Markdown view inside a single pane.

---

## Table of Contents
- [Key Features](#key-features)
- [System Prerequisites](#system-prerequisites)
  - [Common Requirements](#common-requirements)
  - [OS-Specific Dependencies](#os-specific-dependencies)
    - [Linux (Ubuntu / Debian / Fedora / Arch)](#1-linux)
    - [macOS](#2-macos)
    - [Windows](#3-windows)
- [Installation & Running](#installation--running)
  - [Clone Repository & Install Dependencies](#1-clone-repository--install-dependencies)
  - [Run in Development Mode](#2-run-in-development-mode)
  - [Production Build (Packaging)](#3-production-build-packaging)
- [Basic Usage & Shortcuts](#basic-usage--shortcuts)
- [External AI & CLI Integration (`mdvim` & `mdvim ctl`)](#external-ai--cli-integration-mdvim--mdvim-ctl)
- [Troubleshooting](#troubleshooting)

---

## Key Features

- **True Neovim Embedding (`nvim --embed`)**: Embeds the real Neovim binary in the backend rather than emulating keybindings, supporting all Vim motions, text objects, macros, registers, Ex commands, and the existing plugin ecosystem.
- **Instant Single-Pane Code View ↔ WYSIWYG Rendered View (`Ctrl+Shift+M`)**: Perform Vim motions directly as displayed even in a clean WYSIWYG state with raw Markdown syntax hidden. (Non-Markdown plain text files such as `.txt` open in code view by default and can still be switched with `--rendered` or `Ctrl+Shift+M`.)
- **GFM Markdown Table Rendering**: Renders header styling, column alignments, proportional column widths, and inline formatting inside cells directly in rendered view, with automatic separator-row skipping, Normal-mode pipe cursor snapping, mouse/selection, and full Vim motion support (`hjkl`, `yy`, `dd`, etc.).
- **Instant Markdown Projection & List Auto-Continuation**: In rendered view, typing `# Heading`, `**bold**`, `*italic*`, `~~strikethrough~~`, `` `code` ``, `- [ ] task`, or consecutive blockquotes (`>` including blank `>` separator lines) and moving lines or pressing `Esc` immediately renders WYSIWYG formatting; pressing `Enter` on lists (`-`, `1.`, `- [ ]`) or blockquotes (`>`) automatically continues the prefix on the next line.
- **Fenced Code Blocks & Syntax Highlighting**: Renders ```` ```lang ... ``` ```` / `~~~` code blocks inside a styled box with the exact raw language string shown at the top right. Markdown parsing is disabled inside code blocks, and `highlight.js`-powered syntax highlighting works seamlessly alongside full Neovim cursor, selection, and WYSIWYG editing (moving the cursor onto a fence line reveals the raw fence for direct editing).
- **Link Support**: `[text](url)` renders as a blue underlined link and opens in your browser with `Ctrl+Click`. Edit or insert links via "Format: Edit / Insert Link" in the Command Palette.
- **Reveal Raw Source on Current Line / HTML Block (`Ctrl+M`)**: Switch the cursor line (or an entire HTML block) to raw Markdown/HTML source in rendered view. Pressing it in Normal mode reveals raw syntax and enters Insert mode automatically; moving to another line or outside the block restores rendered display.
- **Safe CommonMark HTML Block Rendering**: Renders CommonMark 4.6 raw HTML blocks (such as `<p align="center">`, `<details>`, `<table>`, `<a>`) through a zero-dependency allowlist sanitizer. Rendered blocks are strictly read-only, display a visual cursor on visible text during navigation, and automatically skip non-visible tag-only lines (`<p>`, `</p>`, etc.). Pressing `Ctrl+M` reveals the entire HTML block for editing, and pressing `Ctrl+M` again collapses it back to rendered view in Normal mode (`Ctrl+Click` opens links).
- **Rich Yank & Paste**: Copying (`yy`, `yw`), cutting (`dd`, `dw`), and pasting (`p`) in rendered view preserves both inline formatting (`**bold**`, `*italic*`, `~~strikethrough~~`, inline code, etc.) and block formatting.
- **Seamless CJK / Korean IME Support**: Provides inline preedit rendering during Korean IME composition on WebKitGTK / macOS / Windows, and cleanly commits composition and returns to Normal mode on `Esc`.
- **Multi-Tab, Auto-Save & External File Watching**:
  - Tab-based editing (`Ctrl+T`, `Ctrl+W`, `Ctrl+Tab`/`Ctrl+PageDown`, `Ctrl+Shift+Tab`/`Ctrl+PageUp`), independent Neovim buffer and undo history per tab (cleared on initial load/reload), single-row tab bar with hidden scrollbar and auto-scrolling active tab, per-tab cursor and scroll position persistence, automatic viewport scrolling on cursor movement (with `scrolloff` margin), Vim-native viewport scrolling (`Ctrl+E`/`Ctrl+Y`, `zz`/`zt`/`zb`), and non-blocking auto-save via debounce (1.5s), window blur, and periodic timer (30s).
  - Unsaved new documents (`untitled.md`) save by default to the current working directory (CWD) where the app was launched, automatically incrementing to `untitled-1.md`, `untitled-2.md`, etc. if a file already exists.
  - Detects external modifications from other editors or AI tools in real time, either auto-reloading or presenting a conflict resolution banner.
  - Supports OS drag-and-drop onto the mdvim window to open single or multiple Markdown/text files (reuses an empty untouched `untitled` tab, focuses already-open tabs without duplicating, and rejects directories/binary/image files with a status notice).
  - Tracks recently opened or saved files (`~/.config/mdvim/recent.json`) for quick reopening from the Command Palette (`Ctrl+Shift+P`).
- **Local IPC-Based AI Control (`mdvim-ctl`)**: Allows AI agents or CLI scripts to inspect the running editor state and inject commands or text in real time.

---

## System Prerequisites

### Common Requirements

`mdvim` is built with [Tauri v2](https://tauri.app/), [Svelte 5](https://svelte.dev/), and a system-installed **[Neovim](https://neovim.io/)**.

1. **Neovim** (v0.9.0 or higher recommended): `nvim --version` must be runnable from your terminal.
2. **Node.js** (v18+ or v20/v22 LTS) & **npm**
3. **Rust & Cargo** (latest stable): Install via [rustup.rs](https://rustup.rs/)

---

### OS-Specific Dependencies

#### 1. Linux

WebKitGTK and system libraries are required for Tauri GUI rendering.

##### Ubuntu / Debian (22.04, 24.04, etc.)
```bash
sudo apt update
sudo apt install -y \
  pkg-config \
  libwebkit2gtk-4.1-dev \
  libgtk-3-dev \
  libsoup-3.0-dev \
  libjavascriptcoregtk-4.1-dev \
  librsvg2-dev \
  libayatana-appindicator3-dev \
  neovim \
  curl \
  build-essential
```

##### Fedora / RHEL
```bash
sudo dnf install -y \
  pkgconf-pkg-config \
  webkit2gtk4.1-devel \
  gtk3-devel \
  libsoup3-devel \
  javascriptcoregtk4.1-devel \
  librsvg2-devel \
  libayatana-appindicator3-devel \
  neovim
```

##### Arch Linux
```bash
sudo pacman -S --needed \
  base-devel \
  webkit2gtk-4.1 \
  gtk3 \
  libsoup3 \
  neovim \
  rust \
  nodejs \
  npm
```

---

#### 2. macOS

On macOS, Xcode Command Line Tools and [Homebrew](https://brew.sh/) are recommended.

```bash
# 1. Install Xcode Command Line Tools
xcode-select --install

# 2. Install dependencies via Homebrew
brew install neovim node rust
```

---

#### 3. Windows

Windows requires a C++ build environment and Neovim.

1. **C++ Build Tools (Visual Studio C++ Build Tools)**:
   - Install the **"Desktop development with C++"** workload via [Visual Studio Installer](https://visualstudio.microsoft.com/visual-cpp-build-tools/).
2. **WebView2**:
   - Pre-installed on Windows 10 (recent builds) and Windows 11. If missing, install the [Evergreen Bootstrapper](https://developer.microsoft.com/microsoft-edge/webview2/).
3. **Install via package manager (`winget` or `choco`)**:
   Run the following in PowerShell (Administrator):

```powershell
# Install Neovim, Node.js, and Rustup
winget install Neovim.Neovim
winget install OpenJS.NodeJS
winget install Rustlang.Rustup

# Reopen your terminal after installation to refresh PATH
nvim --version
cargo --version
node --version
```

---

## Installation & Running

### 1. Clone Repository & Install Dependencies

```bash
git clone https://github.com/gimslab/mdvim.git
cd mdvim

# Install Node.js dependencies
npm install
```

### 2. Run in Development Mode

Development mode supports live hot-reloading as you edit source files.

```bash
npm run tauri dev
# Or use the helper script (supports file arguments)
./scripts/dev.sh
./scripts/dev.sh README.md
```

> **Note**: The first run may take several minutes while Rust crates compile.

### 3. Production Build (Packaging)

Builds a standalone executable and installer package for your current OS.

```bash
npm run tauri build
```

#### macOS Build & Installation Notes

On macOS, you can build a `.app` bundle or a `.dmg` image.

1. **Build `.app` bundle only**:
   ```bash
   npm run tauri build -- --bundles app
   ```
   The output bundle is created at `src-tauri/target/release/bundle/macos/mdvim.app`.

2. **Install to Applications (`ditto` recommended)**:
   Use `ditto` instead of `cp -r` to preserve internal symlinks and metadata inside macOS app bundles.

   - **Install to user Applications folder (`~/Applications`)**:
     ```bash
     mkdir -p ~/Applications
     ditto src-tauri/target/release/bundle/macos/mdvim.app ~/Applications/mdvim.app
     ```
   - **Install to system Applications folder (`/Applications`)**:
     ```bash
     sudo ditto src-tauri/target/release/bundle/macos/mdvim.app /Applications/mdvim.app
     ```

3. **Remove Quarantine attribute (if Gatekeeper blocks self-built app)**:
   If Finder/Gatekeeper blocks a locally built or unsigned app, clear its extended attributes:
   ```bash
   xattr -cr ~/Applications/mdvim.app
   # Or if installed in /Applications
   sudo xattr -cr /Applications/mdvim.app
   ```

4. **Neovim (`nvim`) dependency**:
   `mdvim` embeds the system `nvim` binary at runtime. Installing Neovim via Homebrew ensures it is detected automatically even when launched from GUI launchers (Finder, Alfred, Spotlight):
   ```bash
   brew install neovim
   ```

---

Once built, packages are generated in the following directories per OS:

| OS | Package Formats | Build Output Directory |
|---|---|---|
| **Linux** | `.deb`, `.AppImage` | `src-tauri/target/release/bundle/deb/`<br>`src-tauri/target/release/bundle/appimage/` |
| **macOS** | `.dmg`, `.app` | `src-tauri/target/release/bundle/dmg/`<br>`src-tauri/target/release/bundle/macos/` |
| **Windows**| `.exe` (NSIS), `.msi` | `src-tauri/target/release/bundle/nsis/`<br>`src-tauri/target/release/bundle/msi/` |

---

## Basic Usage & Shortcuts

### Editor Modes & Vim Operations

- **Normal Mode (`Esc`)**: Standard Vim motions (`h`, `j`, `k`, `l`, `w`, `b`, `gg`, `G`), text-object edits (`ciw`, `yap`, etc.), `ZZ` (save & close), `ZQ` (force close without saving)
- **Insert Mode (`i`, `a`, `o`, `A`, `I`)**: Regular text and Markdown typing
- **Visual Mode (`v`, `V`, `Ctrl+v`)**: Range selection and operations
- **Command-line Mode (`:`)**:
  - `:w`, `:w <path>` (save)
  - `:q` (close tab), `:q!` (force close tab without saving), `:wq` / `:x` (save & close tab)
  - `:e <path>` (open file), `:tabnew` (new tab), `:bn` / `:bp` (next / previous tab)

### Main Keyboard Shortcuts

| Shortcut | Mode | Description |
|---|---|---|
| `Ctrl + Shift + M` | Always (`always`) | **Toggle Single-Pane View**: Switch between WYSIWYG rendered view and raw Markdown code view |
| `Ctrl + =` / `Ctrl + +` / `Cmd + =` | Always (`always`) | **Increase Font Size (`+1px`)**: Proportionally scale body, headings, and lists (`8px`–`36px`; includes Numpad `+` and `Ctrl/Cmd + Mouse Wheel Up`) |
| `Ctrl + -` / `Cmd + -` | Always (`always`) | **Decrease Font Size (`-1px`)**: Proportionally shrink body, headings, and lists (includes Numpad `-` and `Ctrl/Cmd + Mouse Wheel Down`) |
| `Ctrl + 0` / `Cmd + 0` | Always (`always`) | **Reset Font Size**: Restore `config.toml` default (`13px` if unset; includes Numpad `0`) |
| `Ctrl + Shift + P` / `F1` | Always (`always`) | **Command Palette**: Search and run all commands and recent files (supports Korean & English, list navigation via `↑`/`↓`, `Ctrl+N`/`Ctrl+P`, `PageUp`/`PageDown`, `Ctrl+Home`/`Ctrl+End`) |
| `Ctrl + T` | Always (`always`) | **New Tab**: Open a new document (`untitled.md`, or `untitled-N.md` if taken) |
| `Ctrl + W` | Always (`always`) | **Close Tab**: Close the active tab |
| `Ctrl + Q` / `Cmd + Q` / `Alt + F4` | Always (`always`) | **Quit App**: Auto-save open changes and exit `mdvim` |
| `Ctrl + Tab` / `Ctrl + PageDown` | Always (`always`) | Switch to next tab |
| `Ctrl + Shift + Tab` / `Ctrl + PageUp` | Always (`always`) | Switch to previous tab |
| `Ctrl + O` | Always (`always`) | Open file (native system dialog) |
| `Ctrl + S` | Always (`always`) | Save current file |
| `Ctrl + Shift + S` | Always (`always`) | Save As |
| `Ctrl + L` | Always (`always`) | Toggle **Checkbox (`- [ ]` ⟷ `- [x]`)** on current line (converts plain/list lines into checkboxes) |
| `Ctrl + M` | Always (`always`) | **Reveal / Edit Raw Source** on current line or entire HTML block (rendered view only). In Normal mode, reveals raw syntax and enters Insert mode; in Insert mode, toggles raw ⟷ rendered. Automatically reverts when leaving the line/block |
| `Ctrl + B` | Insert (`insert`) | Toggle **bold (`**bold**`)** on word under cursor |
| `Ctrl + I` | Insert (`insert`) | Toggle *italic (`*italic*`)* on word under cursor |
| `Ctrl + D` | Insert (`insert`) | Toggle ~~strikethrough (`~~strikethrough~~`)~~ on word under cursor |

### Standard Navigation & Text Selection Keys (Common to Navi / Edit Modes)

Standard editor navigation and selection keys work consistently in both Normal/Visual (Navi) and Insert/Select (Edit) modes.

| Key | Action | Notes |
|---|---|---|
| `Home` / `End` (macOS `Cmd+←/→`) | Start of line (`0`) / End of line | Also works in command-line (`:`) input |
| `PageUp` / `PageDown` (macOS `Fn+↑/↓`) | Scroll 1 page up/down based on window & font size | Also supported in Command Palette list |
| `Ctrl+Home` / `Ctrl+End` (macOS `Cmd+↑/↓`) | Start / End of document | Also jumps to top/bottom of Command Palette list |
| `Ctrl+←/→` (macOS `Option+←/→`) | Move left/right by word | — |
| `Shift+Tab` | Outdent / decrease indentation level | Normal (`<<`), Insert (`<C-d>`), Visual (`<gv`) |
| `Shift+Navigation` (`←/→/↑/↓/Home/End/PgUp/PgDn`, etc.) | Extend text selection | Enters/extends Visual (`v`) from Normal; enters Select from Insert (typing overwrites selection, plain navigation clears selection while staying in Insert) |
| `Ctrl+E` / `Ctrl+Y`, `zz` / `zt` / `zb` | Vim viewport scrolling (Normal/Visual) | Cursor-anchored line scrolling (supports counts) and viewport redraw synced with Neovim `topline` (automatically skips collapsed HTML block continuation rows) |

### User Configuration (`config.toml`)

Customize keybindings and editor settings (e.g., default `fontSize`, range `8`–`36`, default `13`) via a TOML file. User-defined shortcuts merge with and override defaults. On first launch, a commented default template (`config.example.toml`) is created automatically if missing; opening it via Command Palette `config.open` or the `mdvim config` CLI and saving hot-reloads settings without restarting the app.
- **Linux / macOS**: `~/.config/mdvim/config.toml`
- **Windows**: `%APPDATA%\mdvim\config.toml` (or `%USERPROFILE%\.config\mdvim\config.toml`)

```toml
[general]
fontSize = 13
showInlineTitle = true
showToolbar = false
```
- `showToolbar`: Whether to display the top toolbar buttons (open, save, rendered/code view, raw MD reveal, language, commands). Defaults to `false`; toggleable via Command Palette (`view.toggleToolbar`).

---

## External AI & CLI Integration (`mdvim` & `mdvim ctl`)

`mdvim` ships as a single native binary supporting CLI file opening, Vim options, `stdin`/`stdout` pipelines, and AI control (`mdvim ctl`).
- **Registering `mdvim` in `PATH`**:
  - Automatically installed to `/usr/bin/mdvim` when installing the Ubuntu `.deb` package.
  - Register a symlink automatically via the local deployment scripts ([scripts/deploy-mac.sh](./scripts/deploy-mac.sh), [scripts/deploy-linux.sh](./scripts/deploy-linux.sh)), the `mdvim --install-path` command, or the Command Palette (`CLI: Install 'mdvim' command in PATH`).

### 1. CLI File Opening & Vim Options
```bash
# Open specific files (adds as new tabs if an mdvim window is already running)
mdvim ~/docs/test.md
mdvim ./a.md ./b.md

# Jump directly to a line number, last line, or search pattern
mdvim +42 ~/docs/test.md
mdvim ~/docs/test.md:42:5
mdvim + ~/docs/test.md
mdvim +/TODO ~/docs/test.md

# Read-only (-R), initial view mode (--code / --rendered), startup Ex command (-c)
mdvim -R --code ~/docs/spec.md
mdvim -c "normal! zz" ~/docs/test.md

# Wait until the tab/window closes (useful as $EDITOR for git commit, etc.)
export EDITOR="mdvim --wait"
mdvim -w COMMIT_EDITMSG

# Standard input (stdin) and standard output (stdout) pipeline integration
cat draft.md | mdvim -
cat draft.md | mdvim - > edited.md
mdvim --stdout ~/docs/test.md | pbcopy
```

### 2. External AI & Automation Control (`mdvim ctl`)
While running, `mdvim` exposes a local IPC socket for external AI agents and terminal scripts.
- **Linux / macOS socket**: `/tmp/mdvim-<UID>.sock`
- **Windows socket**: `%TEMP%\mdvim.sock`

```bash
# Inspect editor state (active tab, cursor position, document content, etc.)
mdvim ctl get-state

# List available commands
mdvim ctl list-commands

# Execute a command (e.g., toggle view mode)
mdvim ctl exec view.toggleMode

# Send Neovim key sequences
mdvim ctl send-keys "yy p"

# Insert Markdown text directly at the cursor position
mdvim ctl insert-text "## Auto-generated Heading\n"
```

> For detailed AI agent integration specs (Claude Code, Antigravity, Gemini CLI, etc.), see [SKILL.md](./SKILL.md).

---

## Troubleshooting

### 1. `Failed to spawn nvim: No such file or directory`
- **Cause**: The `nvim` executable is missing or not found in your system `PATH`.
- **Fix**:
  - Run `nvim --version` in your terminal or Command Prompt to verify Neovim is installed.
  - On Windows, confirm that Neovim's bin directory (e.g., `C:\Program Files\Neovim\bin`) is in your system `Path` environment variable, then restart your terminal.

### 2. `webkit2gtk-4.1` package not found when building on Linux
- **Cause**: Modern distributions (Ubuntu 22.04+, Fedora 37+) use `webkit2gtk-4.1`, which differs from the older `webkit2gtk-4.0` package.
- **Fix**: Follow [OS-Specific Dependencies](#1-linux) to install `libwebkit2gtk-4.1-dev` and related libraries.

### 3. C++ linker (`link.exe`) errors when building on Windows
- **Fix**: Open Visual Studio Installer, verify that **Desktop development with C++** is completely installed, reboot, and try again.
