<p align="center">
  <a href="./README.md">English</a> | <strong>한국어</strong>
</p>

# mdvim

> **Cross-platform Markdown & Text Editor with True Embedded Neovim and WYSIWYG Projection**
>
> 실제 임베디드 Neovim의 강력한 편집 기능과 직관적인 마크다운 실시간 WYSIWYG 렌더링 뷰를 단일 패인에서 매끄럽게 오가는 크로스플랫폼 데스크톱 에디터입니다.

---

## 목차
- [주요 특징](#주요-특징)
- [시스템 사전 요구사항](#시스템-사전-요구사항)
  - [공통 필수 구성 요소](#공통-필수-구성-요소)
  - [OS별 의존성 패키지 설치](#os별-의존성-패키지-설치)
    - [Linux (Ubuntu / Debian / Fedora / Arch)](#1-linux)
    - [macOS](#2-macos)
    - [Windows](#3-windows)
- [설치 및 실행 가이드](#설치-및-실행-가이드)
  - [소스코드 다운로드 및 준비](#1-저장소-클론-및-패키지-설치)
  - [개발 모드 실행](#2-개발-모드로-실행)
  - [프로덕션 빌드 (설치 프로그램 생성)](#3-프로덕션-앱-패키징-빌드)
- [기본 사용법 및 단축키](#기본-사용법-및-단축키)
- [외부 AI 및 CLI 연동 (`mdvim` & `mdvim ctl`)](#외부-ai-및-cli-연동-mdvim--mdvim-ctl)
- [문제 해결 (Troubleshooting)](#문제-해결-troubleshooting)

---

## 주요 특징

- **True Neovim Embedding (`nvim --embed`)**: 키바인딩 단순 에뮬레이션이 아닌 실제 Neovim 바이너리를 백엔드에 내장하여 모든 Vim 모션, 텍스트 객체, 매크로, 레지스터, Ex 커맨드, 기존 플러그인 생태계를 지원합니다.
- **단일 패인 코드 뷰 ↔ WYSIWYG 렌더링 뷰 즉각 전환 (`Ctrl+Shift+M`)**: 원본 마크다운 문법 기호가 숨겨진 깔끔한 위지윅 상태에서도 Vim의 편집 모션을 보이는 그대로 수행할 수 있습니다. (비-마크다운 일반 텍스트 파일 `.txt` 등은 기본적으로 코드 뷰로 열리며, `--rendered`나 `Ctrl+Shift+M`으로 전환할 수 있습니다.)
- **GFM 마크다운 표(Table) 렌더링**: 헤더 강조·열 정렬·비례 열 너비·셀 내부 인라인 서식을 렌더링 뷰에서 바로 표시하며, 구분선 행 자동 건너뛰기·Normal 모드 파이프 커서 스냅·마우스/선택·Vim 모션(`hjkl`, `yy`, `dd` 등)을 그대로 지원합니다.
- **즉시 마크다운 투영 & 목록 자동 완성**: 렌더링 뷰에서 `# 제목`, `**굵게**`, `*기울임*`, `~~취소선~~`, `` `코드` ``, `- [ ] 할 일`, 연속 인용문(`>` 및 빈 `>` 구분 줄) 등을 입력한 뒤 줄을 이동하거나 `Esc`를 누르면 즉시 위지윅으로 변환되며, 목록(`-`, `1.`, `- [ ]`) 및 인용문(`>`)에서 `Enter` 입력 시 다음 항목 접두어가 자동 완성됩니다.
- **펜스드 코드 블록 & 구문 강조**: ```` ```lang ... ``` ```` / `~~~` 코드 블록을 구분된 박스로 렌더링하며 우측 상단에 마크다운 원문의 언어 문자열을 그대로 표시합니다. 코드 블록 내부에서는 마크다운 파싱을 비활성화하고 `highlight.js` 기반 구문 강조를 적용하면서도 Neovim 커서·선택·WYSIWYG 편집이 그대로 동작합니다(커서를 펜스 줄로 옮기면 원문 펜스를 직접 편집 가능).
- **링크 지원**: `[텍스트](url)`이 파란 밑줄 링크로 렌더링되며 `Ctrl+클릭`으로 브라우저에서 엽니다. 커맨드 팔레트의 "서식: 링크 편집 / 삽입"으로 텍스트/URL을 편집할 수 있습니다.
- **현재 줄 / HTML 블록 원본 보기 (`Ctrl+M`)**: 렌더링 뷰에서 커서 줄 하나(또는 HTML 블록 전체)를 마크다운/HTML 원본으로 바꿔 편집합니다. Normal 모드에서 누르면 원본 표시와 동시에 Insert 모드로 진입하고, 다른 줄이나 블록 밖으로 이동하면 자동으로 렌더링 상태로 돌아갑니다.
- **CommonMark HTML 블록 안전한 렌더링**: `<p align="center">`, `<details>`, `<table>`, `<a>` 등 Markdown 내 Raw HTML 블록을 allowlist 기반 sanitizer로 안전하게 렌더링합니다. 렌더링 상태에서는 읽기 전용으로 보호되며, 이동 시 가시 텍스트 위에 커서를 표시하고 태그 전용 줄(`<p>`, `</p>` 등)은 자동으로 건너뜁니다. `Ctrl+M`을 눌렀을 때만 블록 전체가 원문 HTML 편집 모드로 전환되며, 다시 `Ctrl+M`을 누르면 Normal 모드로 복귀합니다. (`Ctrl+클릭`으로 링크 열기 지원)
- **Rich Yank & Paste**: 렌더링 뷰에서 복사(`yy`, `yw`) 및 잘라내기(`dd`, `dw`), 붙여넣기(`p`) 시 인라인 서식(`**굵게**`, `*기울임*`, `~~취소선~~`, 코드 등)과 블록 서식이 유지됩니다.
- **완벽한 한글 IME 지원**: WebKitGTK / macOS / Windows 환경에서 한글 조합 도중 인라인 Preedit 표시 및 `Esc` 입력 시 깔끔한 조합 확정/Normal 모드 복귀를 보장합니다.
- **멀티 탭, 자동 저장 & 외부 파일 변경 감지**:
  - 탭 기반 문서 편집(`Ctrl+T`, `Ctrl+W`, `Ctrl+Tab`/`Ctrl+PageDown`, `Ctrl+Shift+Tab`/`Ctrl+PageUp`), 탭별 독립 Neovim 버퍼·undo 히스토리(초기 로드/리로드 시 undo 초기화), 스크롤바를 숨긴 단일 줄 탭 바·활성 탭 자동 스크롤, 탭별 커서·스크롤 위치 보존, 커서 이동 시 뷰포트 자동 스크롤(`scrolloff` 여백 지원), Vim 네이티브 뷰포트 스크롤(`Ctrl+E`/`Ctrl+Y`, `zz`/`zt`/`zb`), 디바운스(1.5초) / 포커스 이탈(`blur`) / 주기적(30초) 무중단 자동 저장 기능을 제공합니다.
  - 미저장 새 문서(`untitled.md`)는 앱을 실행한 작업 디렉토리(CWD)에 기본 저장되며, 동일 파일명이 존재하면 `untitled-1.md`, `untitled-2.md` 순으로 자동 생성됩니다.
  - 외부 에디터나 AI 도구가 파일을 수정하면 실시간으로 감지하여 자동 리로드하거나 충돌 해결 배너를 표시합니다.
  - OS 파일 탐색기에서 마크다운/텍스트 파일(다중 파일 포함)을 mdvim 창으로 드래그 앤 드롭해 바로 열 수 있습니다(빈 미수정 `untitled` 탭 재사용, 이미 열린 파일은 기존 탭으로 포커스, 폴더/바이너리/이미지 파일 차단 안내).
  - 최근 열거나 저장한 파일 목록(`~/.config/mdvim/recent.json`)을 기록하여 커맨드 팔레트(`Ctrl+Shift+P`)에서 즉시 다시 열 수 있습니다.
- **로컬 IPC 기반 AI 제어 (`mdvim-ctl`)**: 에이전트나 CLI 스크립트가 실행 중인 에디터 상태를 조회하고 명령 및 텍스트를 실시간으로 주입할 수 있습니다.

---

## 시스템 사전 요구사항

### 공통 필수 구성 요소

`mdvim`은 [Tauri v2](https://tauri.app/), [Svelte 5](https://svelte.dev/), 그리고 시스템에 설치된 **[Neovim](https://neovim.io/)**을 바탕으로 구동됩니다.

1. **Neovim** (v0.9.0 이상 권장): 터미널에서 `nvim --version` 명령어가 실행 가능해야 합니다.
2. **Node.js** (v18+ 또는 v20/v22 LTS) & **npm**
3. **Rust & Cargo** (최신 안정화 버전): [rustup.rs](https://rustup.rs/)를 통해 설치

---

### OS별 의존성 패키지 설치

#### 1. Linux

Tauri GUI 렌더링을 위한 WebKitGTK 및 시스템 라이브러리가 필요합니다.

##### Ubuntu / Debian 계열 (22.04, 24.04 등)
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

##### Fedora / RHEL 계열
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

##### Arch Linux 계열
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

macOS에서는 Xcode 명령줄 도구와 [Homebrew](https://brew.sh/)를 사용하는 것을 권장합니다.

```bash
# 1. Xcode Command Line Tools 설치
xcode-select --install

# 2. Homebrew를 통한 의존성 설치
brew install neovim node rust
```

---

#### 3. Windows

Windows에서는 C++ 빌드 환경과 Neovim 설치가 필요합니다.

1. **C++ 빌드 도구 (Visual Studio C++ Build Tools)**:
   - [Visual Studio Installer](https://visualstudio.microsoft.com/visual-cpp-build-tools/)에서 **"C++를 사용한 데스크톱 개발" (Desktop development with C++)** 워크로드를 설치합니다.
2. **WebView2**:
   - Windows 10(최신 빌드) 및 Windows 11에는 기본 탑재되어 있습니다. 미설치된 경우 [Evergreen Bootstrapper](https://developer.microsoft.com/microsoft-edge/webview2/)를 설치합니다.
3. **패키지 관리자(`winget` 또는 `choco`)를 통한 설치**:
   PowerShell(관리자 권한)에서 다음을 실행합니다.

```powershell
# Neovim 및 Node.js 설치
winget install Neovim.Neovim
winget install OpenJS.NodeJS
winget install Rustlang.Rustup

# 설치 후 터미널을 다시 열어 환경변수(PATH)를 갱신합니다.
nvim --version
cargo --version
node --version
```

---

## 설치 및 실행 가이드

### 1. 저장소 클론 및 패키지 설치

```bash
git clone https://github.com/gimslab/mdvim.git
cd mdvim

# Node.js 의존성 패키지 설치
npm install
```

### 2. 개발 모드로 실행

소스코드 변경 사항이 실시간으로 핫 리로드되는 개발 모드입니다.

```bash
npm run tauri dev
# 또는 헬퍼 스크립트 사용 (파일 인자 전달 가능)
./scripts/dev.sh
./scripts/dev.sh README.md
```

> **참고**: 최초 실행 시 Rust 크레이트 컴파일로 인해 몇 분 정도 소요될 수 있습니다.

### 3. 프로덕션 앱 패키징 (빌드)

현재 사용 중인 운영체제에 맞는 단독 실행 파일 및 인스톨러 패키지를 생성합니다.

```bash
npm run tauri build
```

#### macOS 전용 빌드 및 설치 안내

macOS에서는 `.app` 번들 또는 `.dmg` 이미지를 생성할 수 있습니다.

1. **`.app` 번들 단독 빌드**:
   ```bash
   npm run tauri build -- --bundles app
   ```
   빌드 결과물은 `src-tauri/target/release/bundle/macos/mdvim.app` 경로에 생성됩니다.

2. **애플리케이션 폴더로 설치 (`ditto` 권장)**:
   macOS 앱 번들은 내부 심볼릭 링크 및 메타데이터를 보존해야 하므로 `cp -r` 대신 `ditto` 사용을 권장합니다.

   - **사용자 전용 애플리케이션 폴더 (`~/Applications`)에 설치**:
     ```bash
     mkdir -p ~/Applications
     ditto src-tauri/target/release/bundle/macos/mdvim.app ~/Applications/mdvim.app
     ```
   - **전체 시스템 애플리케이션 폴더 (`/Applications`)에 설치**:
     ```bash
     sudo ditto src-tauri/target/release/bundle/macos/mdvim.app /Applications/mdvim.app
     ```

3. **격리 속성(Quarantine) 해제 (자체 빌드 앱 실행 차단 시)**:
   자체 빌드하거나 서명되지 않은 앱이 Finder/Gatekeeper에서 차단되는 경우, 확장 속성을 제거합니다:
   ```bash
   xattr -cr ~/Applications/mdvim.app
   # 또는 /Applications에 설치한 경우
   sudo xattr -cr /Applications/mdvim.app
   ```

4. **Neovim(`nvim`) 의존성**:
   `mdvim`은 실행 시 시스템의 `nvim` 바이너리를 임베드하여 구동됩니다. Homebrew를 통해 Neovim을 설치해 두면 GUI(Finder, Alfred, Spotlight) 실행 시에도 자동으로 감지합니다:
   ```bash
   brew install neovim
   ```

---

빌드가 완료되면 운영체제별로 아래 디렉토리에 설치 패키지가 생성됩니다.

| OS | 생성되는 패키지 형식 | 빌드 산출물 위치 |
|---|---|---|
| **Linux** | `.deb`, `.AppImage` | `src-tauri/target/release/bundle/deb/`<br>`src-tauri/target/release/bundle/appimage/` |
| **macOS** | `.dmg`, `.app` | `src-tauri/target/release/bundle/dmg/`<br>`src-tauri/target/release/bundle/macos/` |
| **Windows**| `.exe` (NSIS), `.msi` | `src-tauri/target/release/bundle/nsis/`<br>`src-tauri/target/release/bundle/msi/` |

---

## 기본 사용법 및 단축키

### 에디터 모드 및 Vim 조작

- **Normal 모드 (`Esc`)**: Vim 표준 모션 (`h`, `j`, `k`, `l`, `w`, `b`, `gg`, `G`), 서식 단위 편집 (`ciw`, `yap` 등), `ZZ` (저장 후 닫기), `ZQ` (저장하지 않고 강제 닫기)
- **Insert 모드 (`i`, `a`, `o`, `A`, `I`)**: 일반 텍스트 및 마크다운 입력
- **Visual 모드 (`v`, `V`, `Ctrl+v`)**: 범위 선택 및 조작
- **Command-line 모드 (`:`)**:
  - `:w`, `:w <경로>` (저장)
  - `:q` (탭 닫기), `:q!` (저장하지 않고 강제 탭 닫기), `:wq` / `:x` (저장 후 탭 닫기)
  - `:e <경로>` (파일 열기), `:tabnew` (새 탭), `:bn` / `:bp` (다음/이전 탭 전환)

### 주요 기능 단축키

| 단축키 | 동작 모드 | 기능 설명 |
|---|---|---|
| `Ctrl + Shift + M` | 항상 (`always`) | **단일 패인 뷰 전환**: 위지윅 렌더링 뷰 ⟷ 원본 마크다운 코드 뷰 토글 |
| `Ctrl + =` / `Ctrl + +` / `Cmd + =` | 항상 (`always`) | **폰트 크기 확대 (`+1px`)**: 에디터 본문·제목·목록을 비례 확대 (`8px`~`36px`, Numpad `+` 및 에디터 영역 `Ctrl/Cmd + 마우스 휠 위로` 포함) |
| `Ctrl + -` / `Cmd + -` | 항상 (`always`) | **폰트 크기 축소 (`-1px`)**: 에디터 본문·제목·목록을 비례 축소 (Numpad `-` 및 에디터 영역 `Ctrl/Cmd + 마우스 휠 아래로` 포함) |
| `Ctrl + 0` / `Cmd + 0` | 항상 (`always`) | **폰트 크기 초기화**: `config.toml` 기본값(미설정 시 `13px`)으로 복귀 (Numpad `0` 포함) |
| `Ctrl + Shift + P` / `F1` | 항상 (`always`) | **커맨드 팔레트**: 전체 명령어 및 최근 파일 검색·실행 (한국어/영어 지원, `↑`/`↓`·`Ctrl+N`/`Ctrl+P`·`PageUp`/`PageDown`·`Ctrl+Home`/`Ctrl+End` 목록 탐색) |
| `Ctrl + T` | 항상 (`always`) | **새 탭**: 새 문서 열기 (`untitled.md`, 중복 시 `untitled-N.md`) |
| `Ctrl + W` | 항상 (`always`) | **탭 닫기**: 현재 활성 탭 닫기 |
| `Ctrl + Q` / `Cmd + Q` / `Alt + F4` | 항상 (`always`) | **앱 종료**: 열린 변경사항을 자동 저장하고 `mdvim` 애플리케이션 종료 |
| `Ctrl + Tab` / `Ctrl + PageDown` | 항상 (`always`) | 다음 탭으로 이동 |
| `Ctrl + Shift + Tab` / `Ctrl + PageUp` | 항상 (`always`) | 이전 탭으로 이동 |
| `Ctrl + O` | 항상 (`always`) | 파일 열기 (시스템 네이티브 다이얼로그) |
| `Ctrl + S` | 항상 (`always`) | 현재 파일 저장 |
| `Ctrl + Shift + S` | 항상 (`always`) | 다른 이름으로 저장 |
| `Ctrl + L` | 항상 (`always`) | 현재 줄 **체크박스 (`- [ ]` ⟷ `- [x]`)** 토글 (일반/목록 줄은 체크박스로 변환) |
| `Ctrl + M` | 항상 (`always`) | 현재 줄 또는 HTML 블록 전체 **원본 보기/편집** (렌더링 뷰 전용). Normal 모드에서는 원본 표시 후 자동으로 Insert 진입, Insert 모드에서는 원본 ⟷ 렌더링 토글. 줄/블록을 떠나면 자동 복귀 |
| `Ctrl + B` | 입력 (`insert`) | 커서 위치 단어 **굵게 (`**bold**`)** 토글 |
| `Ctrl + I` | 입력 (`insert`) | 커서 위치 단어 *기울임 (`*italic*`)* 토글 |
| `Ctrl + D` | 입력 (`insert`) | 커서 위치 단어 ~~취소선 (`~~strikethrough~~`)~~ 토글 |

### 기본 네비게이션 및 텍스트 선택 키 (Navi / Edit 모드 공통)

Normal/Visual(Navi) 모드와 Insert/Select(Edit) 모드 모두에서 일반 에디터의 기본 이동·선택 키가 일관되게 동작합니다.

| 키 | 동작 | 비고 |
|---|---|---|
| `Home` / `End` (macOS `Cmd+←/→`) | 줄 맨 앞(`0`) / 줄 맨 끝 | 명령줄(`:`) 입력 중에도 동작 |
| `PageUp` / `PageDown` (macOS `Fn+↑/↓`) | 현재 창·폰트 크기 기준 1페이지 위/아래 | 커맨드 팔레트 목록 이동도 지원 |
| `Ctrl+Home` / `Ctrl+End` (macOS `Cmd+↑/↓`) | 문서 맨 처음 / 문서 맨 끝 | 커맨드 팔레트 목록 처음/끝 이동 포함 |
| `Ctrl+←/→` (macOS `Option+←/→`) | 단어 단위 좌/우 이동 | — |
| `Shift+Tab` | 내어쓰기 / 들여쓰기 레벨 감소 | Normal(`<<`), Insert(`<C-d>`), Visual(`<gv`) |
| `Shift+이동키` (`←/→/↑/↓/Home/End/PgUp/PgDn` 등) | 텍스트 선택 확장 | Normal에서는 Visual(`v`) 진입·확장, Insert에서는 Select 진입(타이핑 시 덮어쓰기, 일반 이동 시 선택 해제 후 Insert 유지) |
| `Ctrl+E` / `Ctrl+Y`, `zz` / `zt` / `zb` | Vim 뷰포트 스크롤 (Normal/Visual) | Neovim `topline` 동기화 기준 커서 고정 한 줄 스크롤(카운트 지원)·화면 재배치 (숨겨진 HTML 블록 연속 줄 자동 건너뜀) |

### 사용자 설정 커스터마이징 (`config.toml`)

키 매핑 및 에디터 설정(기본 폰트 크기 `fontSize`, 범위 `8`~`36`, 기본값 `13`)을 TOML 파일로 커스터마이징할 수 있습니다. 사용자 설정에 지정한 단축키는 기본 단축키 위에 병합(override)됩니다. 최초 실행 시 파일이 없으면 주석 처리된 기본 템플릿(`config.example.toml`)이 자동 생성되며, 커맨드 팔레트 `config.open` 또는 `mdvim config` CLI로 열어 저장하면 앱 재시작 없이 즉시 반영(핫 리로드)됩니다.
- **Linux / macOS**: `~/.config/mdvim/config.toml`
- **Windows**: `%APPDATA%\mdvim\config.toml` (또는 `%USERPROFILE%\.config\mdvim\config.toml`)

```toml
[general]
fontSize = 13
showInlineTitle = true
showToolbar = false
```
- `showToolbar`: 상단 툴바 버튼(열기·저장·렌더링/코드 뷰·MD 원본 확인·언어·커맨드) 표시 여부(기본값 `false`, 커맨드 팔레트 `view.toggleToolbar`로 토글 가능).

---

## 외부 AI 및 CLI 연동 (`mdvim` & `mdvim ctl`)

`mdvim`은 단일 네이티브 바이너리로 CLI 파일 열기, Vim 옵션, 표준 입출력(`stdin`/`stdout`) 파이프라인, 그리고 AI 제어(`mdvim ctl`)를 모두 지원합니다.
- **PATH 명령어 등록**:
  - Ubuntu `.deb` 패키지 설치 시 `/usr/bin/mdvim`에 자동 설치됩니다.
  - 로컬 빌드 배포 스크립트([scripts/deploy-mac.sh](./scripts/deploy-mac.sh), [scripts/deploy-linux.sh](./scripts/deploy-linux.sh)), `mdvim --install-path` 명령, 또는 앱 내 커맨드 팔레트(`CLI: PATH에 'mdvim' 명령어 설치`)로 심볼릭 링크를 자동 등록할 수 있습니다.

### 1. CLI 파일 열기 및 Vim 옵션
```bash
# 특정 파일 열기 (이미 실행 중인 mdvim 창이 있으면 새 탭으로 즉시 추가)
mdvim ~/docs/test.md
mdvim ./a.md ./b.md

# 특정 줄 번호, 마지막 줄, 검색 패턴 위치로 바로 이동하여 열기
mdvim +42 ~/docs/test.md
mdvim ~/docs/test.md:42:5
mdvim + ~/docs/test.md
mdvim +/TODO ~/docs/test.md

# 읽기 전용(-R), 초기 뷰 모드(--code / --rendered), 시작 Ex 명령(-c)
mdvim -R --code ~/docs/spec.md
mdvim -c "normal! zz" ~/docs/test.md

# 탭/창이 닫힐 때까지 터미널 대기 (git commit 등의 기본 $EDITOR로 사용 시)
export EDITOR="mdvim --wait"
mdvim -w COMMIT_EDITMSG

# 표준 입력(stdin) 및 표준 출력(stdout) 파이프라인 연동
cat draft.md | mdvim -
cat draft.md | mdvim - > edited.md
mdvim --stdout ~/docs/test.md | pbcopy
```

### 2. 외부 AI 및 자동화 제어 (`mdvim ctl`)
`mdvim`은 실행 중 로컬 IPC 소켓을 오픈하여 외부 에이전트나 터미널 스크립트와 통신할 수 있습니다.
- **Linux / macOS 소켓**: `/tmp/mdvim-<UID>.sock`
- **Windows 소켓**: `%TEMP%\mdvim.sock`

```bash
# 에디터 상태 확인 (활성 탭, 커서 위치, 문서 내용 등)
mdvim ctl get-state

# 명령어 목록 조회
mdvim ctl list-commands

# 명령어 실행 (예: 뷰 토글)
mdvim ctl exec view.toggleMode

# Neovim 키 시퀀스 전송
mdvim ctl send-keys "yy p"

# 커서 위치에 마크다운 텍스트 직접 삽입
mdvim ctl insert-text "## 자동 생성된 헤딩\n"
```

> AI 에이전트(Claude Code, Antigravity, Gemini CLI 등)와의 상세 연동 사양은 [SKILL.md](./SKILL.md)를 참고하세요.

---

## 문제 해결 (Troubleshooting)

### 1. `Failed to spawn nvim: No such file or directory` 에러
- **원인**: 시스템 `PATH`에 `nvim` 실행 바이너리가 없거나 인식되지 않는 경우입니다.
- **해결**:
  - 터미널이나 명령 프롬프트에서 `nvim --version`을 실행하여 Neovim이 정상 설치되어 있는지 확인합니다.
  - Windows의 경우 Neovim 설치 경로(예: `C:\Program Files\Neovim\bin`)가 시스템 환경 변수 `Path`에 등록되어 있는지 확인하고 터미널을 다시 시작하세요.

### 2. Linux에서 빌드 시 `webkit2gtk-4.1` 패키지를 찾을 수 없는 오류
- **원인**: 최신 배포판(Ubuntu 22.04+, Fedora 37+)에서는 `webkit2gtk-4.1`이 사용되며, 이전 버전 패키지(`webkit2gtk-4.0`)와 다릅니다.
- **해결**: [OS별 의존성 패키지 설치](#1-linux) 안내에 따라 `libwebkit2gtk-4.1-dev` 및 관련 라이브러리를 설치하세요.

### 3. Windows에서 빌드 중 C++ 링커(link.exe) 에러 발생
- **해결**: Visual Studio 설치 관리자를 실행하여 **C++를 사용한 데스크톱 개발** 도구가 온전히 설치되어 있는지 확인하고 컴퓨터를 재부팅 후 다시 시도하세요.
