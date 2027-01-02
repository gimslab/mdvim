# mdvim 요구사항 및 기술 스펙 정의서 (v0.1)

> 본 문서는 37개 문답을 통해 수집된 요구사항([ideas.md](file:///home/gim/projects/mdvim/docs/ideas.md))과 2개의 기술 검증 스파이크(`spikes/01-projection`, `spikes/02-tauri-ime`) 결과를 바탕으로 정리된 **mdvim**의 공식 요구사항 및 아키텍처 스펙입니다.

---

## 1. 제품 비전 및 핵심 가치

**mdvim**은 마크다운(`.md`), 텍스트(`.txt`), 추후 HTML(`.html`) 파일을 보고 편집하는 크로스플랫폼 데스크톱 에디터입니다.

1. **원천적인 Vim 경험 (True Neovim Embedding)**
   - 단순한 키바인딩 에뮬레이션이 아니라 실제 **Neovim(`nvim --embed`)**을 임베딩하여 모든 Vim 모션, 텍스트 객체, 매크로, 레지스터, Ex 명령, 그리고 사용자의 기존 `init.lua` / `.vimrc` 및 플러그인을 그대로 지원합니다.
2. **단일 패인 코드 뷰 ↔ 완전 WYSIWYG 렌더링 뷰 토글**
   - 한 화면(단일 패인)에서 **코드 뷰(원본 마크다운)**와 **렌더링 뷰(완전 WYSIWYG)**를 즉시 전환할 수 있습니다.
   - 렌더링 뷰에서는 마크다운 문법 기호(`**`, `# `, `- ` 등)가 화면에 절대 노출되지 않으며, **렌더링된 화면 텍스트 위에서도 Vim의 모든 편집 동작이 보이는 그대로 동작**합니다.

---

## 2. 플랫폼 및 기술 스택

| 영역 | 선택 사양 | 비고 |
|---|---|---|
| **데스크톱 프레임워크** | **Tauri v2** (Rust) | Linux, macOS, Windows 3대 OS 모두 지원 필수 |
| **프론트엔드** | **Svelte 5 + TypeScript** | 경량 반응성, 정교한 DOM/커서/Preedit 제어 |
| **Vim 엔진** | **Neovim (`nvim --embed`)** | 시스템에 설치된 `nvim` 우선 사용, 없으면 앱 동봉(bundled) 바이너리 폴백 |
| **Neovim 설정 로드** | 사용자 `init.lua` / `.vimrc` 및 플러그인 기본 로드 | UI/좌표 충돌 방지를 위한 안전 래퍼 포함 |
| **앱 설정 저장** | **TOML 설정 파일** (`config.toml`) 우선 지원 | OS 표준 경로(`~/.config/mdvim/config.toml` 등), 추후 설정 UI 추가 |
| **다국어 (i18n)** | **한국어(`ko`) / 영어(`en`)** 초기부터 구조화 | 메시지 카탈로그 분리 |
| **CI/CD 및 배포** | **GitHub Actions** | Linux / macOS / Windows 3대 OS 자동 빌드 및 릴리스 파이프라인 |
| **라이선스** | 오픈소스 공개 | 동봉/포함 의존성(Neovim Apache-2.0 등) 라이선스 준수 |

---

## 3. 뷰 모드 및 마크다운 지원 범위

### 3.1 파일 형식별 뷰 동작
- **`.md` / `.markdown` (Markdown)**: 기본적으로 렌더링 뷰(WYSIWYG)로 열리며, 코드 뷰 ↔ 렌더링 뷰 토글(`Ctrl+Shift+M`) 가능.
- **비-마크다운 일반 텍스트 파일 (`.txt`, 확장자 없는 파일 등)**: 열 때 기본적으로 **코드 뷰(원본 텍스트)**로 열려 raw text 기준으로 바로 편집할 수 있음 (명시적 `--rendered` CLI 옵션이나 `Ctrl+Shift+M` 수동 전환은 허용).
- **`.html` (HTML)**: MVP 이후 단계에서 렌더링 편집 범위 결정 (우선 코드 뷰 중심).

### 3.2 마크다운 문법 지원 단계
- **Phase 1 (MVP)**: **CommonMark + GFM (GitHub Flavored Markdown)**
  - 제목(`#`~`######`), 굵게(`**`), 기울임(`*`), 취소선(`~~`), 인라인 코드(`` ` ``)
  - 순서 없는 목록(`-`, `*`, `+`), 순서 있는 목록(`1.`), 체크박스 작업 목록(`- [ ]`, `- [x]`)
  - 인용문(`>`), 코드 블록(` ``` ` + 문법 하이라이트), 표(GFM Table), 수평선(`---`), 링크(`[text](url)`), 이미지(`![alt](src)`)
- **Phase 2 (확장)**:
  - 수식(LaTeX/KaTeX), Mermaid 다이어그램, 위키링크(`[[ ]]`), 콜아웃(Callouts), 각주, YAML 프런트매터.

---

## 4. 핵심 아키텍처: WYSIWYG 투영 버퍼 & 역변환 엔진

Spike 1(`spikes/01-projection`)과 Spike 2(`spikes/02-tauri-ime`)에서 검증된 핵심 메커니즘입니다.

```mermaid
flowchart LR
  MD["원본 Markdown AST / 라인 모델"]
  PROJ["투영 텍스트 (기호 제거된 가시 텍스트)"]
  NVIM["임베디드 Neovim (--embed)"]
  UI["Svelte 5 렌더러 (WYSIWYG / Code View)"]
  YANK["서식 사이드카 레지스터 맵"]

  MD -->|"project()"| PROJ
  PROJ <-->|"msgpack-RPC"| NVIM
  NVIM -->|"편집/커서/모드 상태"| UI
  NVIM -->|"역변환 diff / 이벤트"| MD
  NVIM <-->|"TextYankPost / Paste"| YANK
```

### 4.1 투영(Projection) 및 무손실 역변환 원칙
1. **무변경 바이트 보존 (Byte-Identical No-op Roundtrip)**
   - 사용자가 수정하지 않은 줄과 블록은 재직렬화하지 않고 원본 문자열(`raw`)을 그대로 유지하여 공백, 들여쓰기, 줄바꿈(LF/CRLF), 비정형 마크다운을 100% 보존합니다.
2. **서식 경계 입력 규칙**
   - 문자를 교체(replace, `cw` 등)할 때는 교체 대상 첫 글자의 인라인 서식을 상속합니다.
   - 순수 삽입(insert, `i`/`a`)할 때는 왼쪽 인접 글자의 인라인 서식을 상속합니다(굵은 글씨 끝에서 타이핑하면 굵게 연장, 시작 앞에서 타이핑하면 일반 텍스트).
   - 서식 구간 양끝에 입력된 공백은 마크다운 문법이 깨지지 않도록 마커(`**`) 바깥으로 자동 정규화합니다.
3. **서식 보존 복사/잘라내기 및 붙여넣기 (Rich Yank & Paste)**
   - 렌더링 뷰에서 `yy`, `dd`, `yw`, `dw` 등으로 복사/삭제 후 `p`/`P`로 붙여넣을 때 제목/목록 접두어와 인라인 서식(`**굵게**` 등)이 함께 복제되어야 합니다.
   - 이를 위해 Neovim의 `TextYankPost` 이벤트 발생 시 해당 레지스터(`v:event.regname`)에 대응하는 마크다운 서식 조각(Rich Span)을 사이드카 맵에 기록하고, 붙여넣기 시 서식을 복원합니다.
4. **통합 Undo / Redo 히스토리 (`u` / `Ctrl+R`)**
   - 코드 뷰와 렌더링 뷰를 전환해도 Undo/Redo 히스토리가 초기화되지 않고 하나로 이어져야 합니다.
   - 뷰 전환 시 버퍼를 파괴적으로 덮어쓰지 않고 문서 트랜잭션/Undo 상태를 동기화합니다.

### 4.2 렌더링 뷰 구조적 요소 및 서식 편집 규칙
- **서식 입력 방법 및 줄 이탈 시 즉시 렌더링**:
  - 단축키(예: Insert 모드 `Ctrl+B` 굵게, `Ctrl+I` 기울임 등) 지원.
  - **줄 이탈/확정 시 즉시 렌더링**: 렌더링 뷰에서 `# 안녕하세요`, `- 목록`, `**굵은 글씨**` 등 마크다운 문법 기호를 직접 타이핑한 뒤 `Enter`를 쳐서 다음 줄로 넘어가거나 다른 줄로 이동할 때(또는 `Esc`로 Insert 모드를 마칠 때), 코드 뷰로 갔다 올 필요 없이 **즉시 마크다운 기호가 파싱·숨김 처리되고 해당 줄이 렌더링**됩니다.
- **목록 및 인용 줄바꿈**:
  - 목록(`-`, `1.`, `- [ ]`)이나 인용(`>`) 줄에서 `Enter` 또는 `o`를 누르면 다음 항목 접두어가 자동으로 이어집니다.
  - 내용이 비어 있는 목록/인용 항목에서 한 번 더 `Enter`(또는 `Backspace`)를 누르면 목록/인용이 해제되고 일반 줄로 전환됩니다.
  - 렌더링 뷰에서 1단계 및 중첩 목록은 깊이별 들여쓰기(`24px/level`)와 세로 가이드선(`.indent-guide`)을 표시하며, 순서 없는 목록(`•`), 체크박스(`[ ]`/`[x]`), 순서 있는 목록(`1.`, `2.`) 마커를 동일 열 기준으로 정렬합니다.
  - 연속된 인용문(`>`) 블록 사이의 빈 인용 구분 줄(`>`)도 끊어지지 않는 단일 인용문 블록으로 렌더링합니다.
- **표 (GFM Table)**:
  - **GFM Table 인식**: 헤더 행 + 정렬 구분선(`|---|---|`, `:---`, `:---:`, `---:`) + 0개 이상의 본문 행으로 구성된 연속 블록을 표로 인식합니다. 셀 내부의 이스케이프 파이프(`\|`)와 인라인 코드(`` `a|b` ``) 안의 파이프는 열 구분자로 취급하지 않으며, 양 끝 외곽 파이프(`|`)가 생략된 GFM 표도 지원합니다.
  - **렌더링 뷰 표시**: 헤더 배경/굵은 글씨, 셀 테두리·패딩, 열 정렬(`left`/`center`/`right`), 콘텐츠 길이 기반 비례 열 너비(`grid-template-columns`), 셀 내부 인라인 서식(`**`, `*`, `~~`, `` ` ``, 링크) 및 자동 줄바꿈을 표시합니다.
  - **구분선 행 처리**: 구분선 행(`|---|---|`)은 Normal/Visual/Select 모드에서 항상 접힌 상태를 유지하고, 수직 이동(`j`/`k`/방향키 등) 시 헤더 ⟷ 본문 행으로 자동 건너뜁니다. 마우스 히트 테스트에서도 접힌 구분선 행을 제외하며, Insert 모드에서 구분선 행을 직접 편집하거나 `Ctrl+M`으로 현재 줄 원본 보기를 연 경우에만 표시됩니다.
  - **Vim 편집 및 마우스/선택 호환**: 각 행이 1:1 `data-row`와 `data-col-start`/`data-col-len`을 유지하여 Vim 모션(`hjkl`, `w`, `b`, `ciw`, `yy`, `dd` 등), 마우스 클릭/드래그, Visual/Select 선택, `Ctrl+M` 현재 줄 원본 보기, 무변경 바이트 보존(`raw`)이 그대로 동작합니다. Normal 모드에서는 파이프(`|`)와 외곽 공백 열을 자동으로 건너뛰어 셀 내용에 커서가 안착하며, 경계 위치에서도 원본 `|` 문자를 화면에 노출하지 않고 제로폭 커서(`.table-boundary-cursor`)로 표시합니다. (향후 셀 이동 단축키 및 행/열 추가·삭제 커맨드 확장 예정)
- **코드 블록 (Code Block, `computeCodeBlockLayout`, `computeCodeHighlightMap`)**:
  - ```` ```lang ... ``` ```` 및 `~~~` 펜스드 코드 블록을 구분된 박스로 렌더링하고 우측 상단에 마크다운 원문의 언어 문자열을 그대로 표시합니다.
  - 블록 내부에서는 인라인 마크다운 파싱을 비활성화하고 `highlight.js` 기반 구문 강조를 적용하면서도 Neovim 커서·선택·WYSIWYG 편집이 그대로 동작하며, 커서를 펜스 줄로 옮기면 원문 펜스를 직접 편집할 수 있습니다.
- **체크박스 (Task List)**:
  - 마우스 클릭 또는 단축키로 완료 여부를 즉시 토글합니다.
- **링크 (Link)**:
  - `Ctrl+클릭`으로 시스템 브라우저에서 열기(`http`/`https`/`mailto`만 허용). 커맨드 `format.editLink`(커맨드 팔레트, 기본 단축키 없음)로 팝업을 띄워 텍스트/URL을 편집하며, URL을 비우면 링크가 제거됩니다.
  - 링크 텍스트 내부에 입력하면 링크가 유지되고, 링크 경계 바깥에 입력한 글자는 링크에 포함되지 않습니다. (링크 텍스트 안의 중첩 서식은 미지원)
- **CommonMark 4.6 HTML 블록 렌더링 (`computeHtmlBlockLayout`, `sanitizeHtml`, `renderHtmlBlockWithCursor`)**:
  - 펜스드 코드 블록(` ``` `, `~~~`) 외부의 CommonMark 4.6 HTML 블록(`<p align="center">`, `<div>`, `<details>`, `<table>`, `<!-- ... -->` 등)을 감지하여, 외부 의존성 없는 allowlist 기반 sanitizer(`src/lib/html/sanitize.ts`)로 안전하게 렌더링합니다(`<script>`, `<iframe>`, `on*`, `javascript:` URL 등 차단).
  - 렌더링 상태에서는 첫 줄(`startRow`)에 프리뷰(`.html-block-preview`)를 표시하고 연속 줄(`continuation`)은 숨기며, 커서가 블록 위에 올라가더라도 자동으로 원문 코드로 전환하지 않고 테두리 하이라이트, 가시 텍스트 위 블록 커서(`.html-cursor-char`), 원문 줄 수 기준 배지(`HTML 2/3 · Ctrl+M`)로 위치를 표시합니다.
  - **태그 전용 줄 자동 건너뛰기 (`resolveHtmlSkipRow`)**: 렌더링된 HTML 블록을 수직 이동할 때 화면 영역을 차지하지 않는 태그 전용 줄(`<p align="center">`, `</p>` 등)은 이동 방향으로 자동 건너뛰고 가시 콘텐츠 줄로 바로 이동합니다(가시 줄이 전혀 없는 주석 블록은 `startRow`에만 정착).
  - **읽기 전용 보호 (`isBlockedKeyOnRenderedHtml`)**: 렌더링된 HTML 블록 위에서는 모든 편집·변형 키(`i`/`I`/`a`/`A`/`o`/`O`/`p`/`P`/`d`/`c`/`x`/`r`/`s` 등), 붙여넣기, 서식 단축키를 차단합니다. `Ctrl+M`으로 블록 전체를 원문 편집 모드로 열었을 때만 편집할 수 있으며, 다시 `Ctrl+M`으로 렌더링 모드로 복귀할 때 자동으로 Normal 모드로 전환합니다.
  - 블록 내부 `<a href>` 링크는 일반 클릭 시 WebView 이탈을 차단하고 `Ctrl/Cmd+클릭`으로만 엽니다.
- **현재 줄 / HTML 블록 원본 보기 (Line/Block Reveal, `Ctrl+M`, `edit.revealLine`)**:
  - 렌더링 뷰에서 커서가 있는 **줄 하나**(또는 커서가 HTML 블록 내에 있을 경우 **해당 HTML 블록 전체**)를 원본 소스(`# `, `**굵게**`, `<p align="center">...` 등)로 표시하고 직접 편집합니다. 위지윅 상태에서 편집하는 흐름을 유지하되, 꼭 필요할 때만 원본을 열어보는 용도입니다.
  - **Normal/Visual 모드**: 줄 또는 HTML 블록 전체를 원본으로 바꾼 뒤 자동으로 Insert 모드에 진입합니다(Visual은 먼저 `Esc`). 이미 원본인 상태이면 Insert 진입만 수행합니다.
  - **Insert 모드**: 현재 줄 또는 HTML 블록 전체를 원본 ⟷ 렌더링으로 토글하며 모드는 유지합니다.
  - **자동 복귀**: 커서가 다른 줄(HTML 블록인 경우 블록 범위 밖)로 이동하면 원본 줄은 다시 파싱되어 렌더링으로 돌아갑니다. 같은 줄/블록 내부에 머무는 동안(`Esc` 포함)에는 원본 상태가 유지됩니다.
  - **커서 열 보정**: 렌더링 열 ⟷ 원본 열을 변환합니다(복귀 시 열은 근사값).
  - 원본 줄은 연한 노란 배경의 고정폭 글꼴로 구분합니다. 코드 뷰에서는 동작하지 않습니다.
- **이미지 (Image, MVP 포함)**:
  - 로컬/원격 이미지를 렌더링 뷰에 인라인 표시하고, 단축키 팝업으로 경로/대체 텍스트를 편집합니다.
  - **클립보드 이미지 붙여넣기**: 클립보드의 이미지를 붙여넣으면 현재 마크다운 파일과 같은 폴더(또는 `./assets/` 하위 폴더, 설정 가능)에 파일로 저장한 뒤 상대 경로 마크다운 링크를 자동 삽입합니다.

---

## 5. Neovim RPC 및 한글 IME 처리 명세 (Spike 2 검증 반영)

### 5.1 Neovim RPC 데드락 및 UI 프리징 방지 (필수 구현 수칙)
1. **비동기 백엔드 커맨드**:
   - 모든 Tauri RPC 커맨드는 `async fn` 또는 전용 I/O 워커 스레드로 분리하여 GTK/macOS/Windows 메인 UI 이벤트 루프가 절대 블로킹되지 않게 합니다.
2. **`nvim_get_mode()` 선행 확인**:
   - Vim이 후속 키 입력을 대기하는 상태(`r`, `f`, `t`, `q`, `@`, 레지스터 선택, Hit-Enter 프롬프트 등)에서는 `nvim_get_mode()`가 `blocking: true`를 반환합니다.
   - `blocking: true` 상태에서 `nvim_buf_get_lines`나 `nvim_win_get_cursor`를 호출하면 Neovim이 응답을 보류하여 RPC 데드락이 발생하므로, **반드시 논블로킹 API인 `nvim_get_mode()`를 먼저 호출**하고 `blocking: true`일 때는 버퍼/커서 조회를 건너뜁니다.

### 5.2 한글 IME 조합 입력 처리 (필수 구현 수칙)
1. **Insert 모드 한글 조합 (Preedit & Commit)**:
   - 조합 중(`compositionstart` ~ `compositionupdate`)에는 글자를 Neovim으로 보내지 않고 에디터 커서 위치에 인라인 Preedit 오버레이로 렌더링합니다.
   - **중복 입력 방지 (WebKitGTK + IBus 대응)**:
     - 조합 중이거나 `compositionend` 직후에 숨겨진 `<textarea>`의 `.value`를 강제로 수정하지 않습니다(IBus 컨텍스트 리셋으로 인한 이중 커밋 방지).
     - `keydown` 핸들러에서는 비-ASCII 완성형 문자(`charCodeAt(0) > 127`) 및 IME 조합 키(`isComposing`, `keyCode === 229`)를 Neovim으로 전달하지 않으며, 완성된 한글은 오직 `compositionend`의 `e.data`를 통해서만 직렬 큐로 전송합니다.
2. **조합 도중 `Esc` 키 입력**:
   - 한글 조합 도중 `Esc`를 누르면 현재 조합 중인 글자(preedit)를 먼저 Neovim 버퍼에 확정한 뒤 `<Esc>`를 보내 Normal 모드로 전환합니다.
3. **Normal 모드 한/영 상태**:
   - 표준 Vim 동작과 동일하게 Normal 모드에서 IME가 한글 상태이면 영문 모션(`hjkl` 등)으로 강제 변환하지 않습니다.

### 5.3 커맨드 기반 단축키 라우팅 규칙
- 모든 액션은 고유 커맨드 ID로 정의되며, 어떤 단축키를 어느 모드(`normal`, `insert`, `visual`, `always`)에서 어떤 커맨드(또는 Neovim 자체 키)로 실행할지 **설정 파일(`config.toml`)에서 사용자가 자유롭게 커스터마이징 가능**해야 합니다.
- **기본값**:
  - **`always` (전역)**: `Ctrl+Shift+P` (커맨드 팔레트 열기), `Ctrl+Shift+M` (뷰 모드 토글), `Ctrl+Tab`/`Ctrl+PageDown` (다음 탭, `tab.next`), `Ctrl+Shift+Tab`/`Ctrl+PageUp` (이전 탭, `tab.prev`), `Ctrl+=` / `Ctrl++` / `Ctrl+NumpadAdd` (폰트 크기 확대 `+1px`, `view.fontSizeIncrease`), `Ctrl+-` / `Ctrl+NumpadSubtract` (폰트 크기 축소 `-1px`, `view.fontSizeDecrease`), `Ctrl+0` / `Ctrl+Numpad0` (폰트 크기 초기화, `view.fontSizeReset`), `Ctrl+S` (파일 저장), `Ctrl+M` (현재 줄 원본 보기, `edit.revealLine`), `Ctrl+Q` / `Cmd+Q` / `Alt+F4` (앱 종료, `app.quit`). `Ctrl+K`는 Vim의 디그래프 입력과 충돌하므로 사용하지 않습니다.
  - **`normal` 모드**: `Ctrl+B`(페이지 위), `Ctrl+F`(페이지 아래), `Ctrl+E`/`Ctrl+Y`(커서 고정 뷰포트 스크롤), `Ctrl+R`(Redo), `Ctrl+V`(Visual Block), `Ctrl+C`/`Ctrl+X`/`Ctrl+A` 등 표준 Vim 키를 Neovim에 우선 전달합니다.
  - **`insert` 모드**: `Ctrl+B`(`format.toggleBold`), `Ctrl+I`(`format.toggleItalic`), `Ctrl+D`(`format.toggleStrikethrough`) 등을 서식 커맨드로 동작시킵니다.
  - **OS 클립보드 단축키 (플랫폼·모드 친화적)**:
    - **macOS (`always`)**: `Cmd+C`(`edit.copy`), `Cmd+X`(`edit.cut`), `Cmd+V`(`edit.paste`), `Cmd+A`(`edit.selectAll`)를 전역 지원하며, `Ctrl` 조합 키는 순수 Vim 키로 유지합니다.
    - **Linux / Windows**: `visual` 모드(`v`/`V`/`Ctrl+V`)에서 `Ctrl+C`/`Ctrl+X`/`Ctrl+V`, `insert` 모드에서 `Ctrl+V`, 전역(`always`)에서 `Ctrl+Shift+C`/`Ctrl+Shift+X`/`Ctrl+Shift+V`를 지원하여 Normal 모드의 순수 Vim 키(`Ctrl+V` 블록 선택 등)와 충돌을 방지합니다.

### 5.4 기본 네비게이션 및 텍스트 선택 키 명세 (Navi / Edit 모드 공통)
Vim 표준 모션(`hjkl`, `0`, `^`, `$`, `gg`, `G`, `Ctrl+F/B/D/U` 등)과 별개로 일반 데스크톱 에디터의 기본 네비게이션·선택 키를 렌더링 뷰·코드 뷰, **Navi(Normal/Visual/Operator-pending) 모드와 Edit(Insert/Select) 모드 모두에서 일관되게** 지원합니다.

| 동작 | Linux / Windows | macOS | 기준 및 동작 요약 |
|---|---|---|---|
| **줄 맨 앞 / 맨 끝** | `Home` / `End` | `Home`/`End` (`Fn+←/→`), `Cmd+←/→` | 논리 줄(개행 `\n` 기준) `0`번 열 / 끝 (Insert에서 `End`는 EOL 뒤) |
| **한 페이지 위 / 아래** | `PageUp` / `PageDown` | `PageUp`/`PageDown` (`Fn+↑/↓`) | 실제 `.editor-pane` 높이·`fontSize` 동기화 기준 1화면(약 2줄 겹침) 이동 |
| **문서 맨 처음 / 맨 끝** | `Ctrl+Home` / `Ctrl+End` | `Ctrl+Home`/`End`, `Cmd+↑/↓` | 1행 0열 / 마지막 행 끝으로 이동 |
| **단어 좌 / 우 이동** | `Ctrl+←` / `Ctrl+→` | `Option+←` / `Option+→` | 단어 단위 좌·우 이동 (`Cmd+←/→`와 플랫폼별 구분) |
| **내어쓰기 / 역방향 탭** | `Shift+Tab` | `Shift+Tab` | Neovim `<S-Tab>` 전달 (Insert `<C-d>`, Normal `<<`, Visual `<gv`) |
| **텍스트 선택 (`Shift` 조합)** | `Shift+←/→/↑/↓/Home/End/PgUp/PgDn`, `Ctrl+Shift+Home/End/←/→` | 동일 + `Cmd+Shift+방향키`, `Opt+Shift+←/→` | Normal에서는 Visual(`v`) 진입·확장, Insert에서는 Select(`s`) 진입·확장 |

- **모드별 세부 동작**:
  - **Navi (Normal / Visual / Operator-pending)**:
    - Normal에서 `Shift+이동키` 입력 시 Visual(`v`) 모드로 진입하여 선택 영역을 표시하며(`y`/`d`/`c`/`Backspace` 및 렌더링 뷰 Rich Yank 그대로 동작), Visual 모드에서는 `Shift` 유무와 무관하게 이동 키가 선택 영역을 확장합니다(`Esc`로 해제).
    - `d<End>`, `y<Home>`, `d<PageDown>` 등 Operator-pending 조합을 지원합니다.
  - **Edit (Insert / Select)**:
    - 일반 이동 키(`Home`, `End`, `PageUp`, `PageDown`, 단어 이동 등) 입력 시 **Insert 모드가 해제되지 않고 유지**됩니다(렌더링 뷰에서 줄 이탈 시 [`reparseCompletedLines`](file:///home/antigravity/gimslab/mdvim/src/lib/projection/index.ts#L341-L392) 즉시 렌더링과 양립).
    - Insert에서 `Shift+이동키` 입력 시 **Select(`s`, exclusive) 모드**로 진입해 선택 하이라이트를 표시합니다. 선택 상태에서 문자 입력(한글 IME 포함) 시 선택 영역이 교체되며 Insert 모드를 유지하고, `Backspace`/`Delete` 시 선택 삭제 후 Insert 유지, `Shift` 없는 이동 키 입력 시 선택을 해제하고 Insert 모드로 계속 이동합니다(`Esc` 시 Normal 복귀).
- **뷰포트·IME·팔레트·설정 연동**:
  - **뷰포트 페이지 이동 동기화**: `ResizeObserver` 및 `fontSize`/뷰 모드 변경 시 `.editor-pane` 가시 높이와 폰트 크기로 계산한 줄 수를 백엔드(`nvim_set_viewport_lines`)에 동기화하며, `PageUp`/`PageDown` 및 `Ctrl+F/B` 시 화면 내 상대 커서 오프셋을 유지해 스크롤합니다.
  - **한글 IME 조합 안전성**: 한글 조합(`preeditText`) 중 네비게이션·선택 키를 누르면 조합 글자를 먼저 버퍼에 확정한 뒤 중복 커밋 없이 이동하며, WebKitGTK/IBus의 비조합 `keyCode === 229`(`Process`) 상태에서도 `event.code` 폴백으로 키 누락을 방지합니다.
  - **Vim 명령줄(`:`) & 커맨드 팔레트**: 명령줄 입력 중 `Home`/`End` 이동 및 커서 위치 표시를 지원하고, 커맨드 팔레트 목록에서도 `PageUp`/`PageDown` 및 `Home`/`End`(검색어가 비어 있거나 `Ctrl/Cmd` 조합 시) 탐색을 지원합니다.
  - **`config.toml` 커스터마이징**: `Home`, `End`, `PageUp`(`PgUp`), `PageDown`(`PgDn`), `Left`/`Right`/`Up`/`Down`, `Shift+Tab`, `Delete`, `Backspace` 토큰 정규화를 지원하여 사용자가 원하는 커맨드로 재정의할 수 있습니다.

---

## 6. 파일 관리, 저장 및 UI 구성 (MVP 범위)

### 6.1 UI 레이아웃 및 뷰포트 스크롤
- **상단 바**: 열려 있는 여러 파일을 전환하는 **탭 바(Tab Bar)** + 우측 툴바 버튼(열기/저장/뷰 모드/MD 원본 확인/언어/커맨드 팔레트).
  - **단일 줄 탭 바**: 여러 탭이 열리거나 창 너비가 좁아져도 탭이 두 줄로 줄바꿈되지 않고 한 줄을 유지하며, 긴 파일명은 말줄임(`title` 툴팁으로 전체 경로 표시)으로 처리합니다. 하단 가로 스크롤바는 숨김(`scrollbar-width: none` + WebKit 폴백) 처리하고, 탭 바 위 마우스 휠 가로 스크롤 및 탭 전환·추가·닫기·제목 변경·리사이즈 시 활성 탭 자동 가로 스크롤을 지원합니다.
  - **상단 툴바 기본 숨김**: 우측 툴바 버튼 그룹은 기본적으로 숨김 상태(`config.toml`의 `showToolbar = false` 기본값)로 깔끔한 편집 공간을 제공하며, 커맨드 팔레트 `view.toggleToolbar` 또는 `config.toml`로 토글할 수 있습니다.
- **중앙 패인**: 단일 패인 에디터 영역 (분할 화면 없음) + 오버레이 모달 형태의 **커맨드 팔레트(Command Palette)**.
  - **초기 빈 문서**: CLI 파일 인자 없이 앱을 실행하면 안내 문구 없이 비어 있는 새 문서(`untitled.md` / `untitled-N.md`)로 시작합니다.
  - **인라인 문서 제목 (Inline Title)**: 렌더링 뷰 최상단에 파일 이름(`.md`/`.markdown` 확장자 제외)을 읽기 전용 헤드라인으로 표시합니다(`config.toml`의 `showInlineTitle = true` 기본값, 커맨드 `view.toggleInlineTitle`로 토글 가능, `[stdin]` 제외).
- **하단 바**:
  - **상태바(Statusline)**: 현재 Vim 모드(`NORMAL`, `INSERT`, `VISUAL`, 키 입력 대기 등), 커서 위치(행/열), 파일명 및 저장 상태, 뷰 모드 표시. 기본 폰트 크기와 다를 때는 우측에 현재 폰트 크기 배지(`14px` 등)를 조건부로 표시하며 클릭 시 기본값으로 초기화합니다.
  - **Vim 명령줄**: `:`(Ex 명령) 및 `/`, `?`(검색) 입력 시 하단 바에 표시.
- **폰트 크기 및 테마**:
  - 기본(Default) 테마는 **Light(라이트) 테마**로 제공합니다.
  - 에디터 본문 폰트 크기는 `config.toml`의 `[general] fontSize`로 설정할 수 있으며 기본값은 **`13px`**(허용 범위 `8`~`36px`)입니다. 렌더링 뷰 본문·인라인 제목·H1~H4·목록 마커/체크박스와 코드 뷰 본문이 `--editor-font-size` 기준으로 비례 스케일링되며, 상단 바·상태바·다이얼로그 등 앱 크롬 UI는 고정 크기를 유지합니다.
  - 단축키(`Ctrl/Cmd+=`, `Ctrl/Cmd++`, `Ctrl/Cmd+-`, `Ctrl/Cmd+0`, Numpad 포함) 및 에디터 영역 `Ctrl/Cmd + 마우스 휠`로 세션 중 1px씩 동적 조절·초기화할 수 있으며, 변경/초기화 시 레이아웃 밀림 없는 플로팅 토스트(약 1.2초)로 피드백을 제공합니다.
- **커서 이동에 따른 뷰포트 자동 스크롤 (Cursor Follow Viewport Scroll)**:
  - **트리거 조건**: `cursor_row` 또는 `cursor_col_char` 변경 시(키보드 모션 `j`/`k`/`gg`/`G`/`Ctrl+D`/`Ctrl+U` 등, 텍스트 입력/줄바꿈/삭제/붙여넣기, 외부 IPC 제어 포함), 그리고 뷰 모드 전환(`rendered` ⟷ `code`), 폰트 크기 변경, 현재 줄 원본 보기(`Ctrl+M`)로 줄 높이가 변경될 때 동작합니다.
  - **최소 거리 스크롤 원칙 (일반 에디터 / Vim 표준)**:
    - 커서가 현재 `.editor-pane` 가시 영역(상·하단 여유 마진 안쪽) 내에 있으면 스크롤 위치를 변경하지 않습니다.
    - 커서가 가시 영역의 하단 경계 아래로 내려가면 커서 하단이 가시 영역 바닥(여유 마진 위)에 오도록 최소한의 거리만 아래로 스크롤합니다.
    - 커서가 가시 영역의 상단 경계 위로 올라가면 커서 상단이 가시 영역 상단(여유 마진 아래)에 오도록 최소한의 거리만 위로 스크롤합니다.
  - **스크롤 여유 마진 (Scroll Margin / `scrolloff`)**: 커서가 뷰포트 맨 끝 픽셀에 붙지 않도록 상·하단에 약 1~2줄 높이(예: `28px`)의 여유 간격을 유지합니다. 단, 문서의 첫 줄(`row === 0`)로 이동했을 때는 최상단 패딩까지 보이도록 `scrollTop = 0`으로 맞추고, 마지막 줄에서는 최하단 패딩까지 자연스럽게 노출합니다.
  - **자동 줄바꿈(Wrapped Line) 및 가변 줄 높이 대응**: 제목(`h1`~`h3`)의 크기 차이와 긴 문장의 자동 줄바꿈(`pre-wrap`)을 정확히 반영하기 위해, 단순 행 번호 계산이 아닌 **실제 렌더링된 커서 DOM 요소(`.cursor-block`, `.cursor-bar`, 또는 폴백으로 `.line.active-line`)의 `getBoundingClientRect()` 좌표**를 기준으로 스크롤을 보정합니다.
  - **즉각적인 반응성 (No Scroll Lag)**: 연속 키 입력(Key Repeat) 시 커서가 화면 밖으로 밀리지 않도록 애니메이션(`smooth`) 없이 즉시(`scrollTop` 직접 갱신) 스크롤합니다.
  - **마우스 휠 스크롤과의 조화**: 사용자가 마우스 휠/트랙패드로만 화면을 스크롤할 때는(커서 좌표가 변하지 않는 한) 강제로 커서 위치로 되돌리지 않으며, 이후 키보드로 커서를 이동하거나 입력할 때 다시 커서 위치로 뷰포트를 복귀시킵니다.
  - **Vim 뷰포트 스크롤 동기화 (`Ctrl+E`/`Ctrl+Y`, `zz`/`zt`/`zb`)**: 백엔드 `NvimState.topline`(`line('w0') - 1`)과 `nvim_set_topline`을 통해 Neovim 창 최상단 줄과 `.editor-pane` 스크롤 위치를 동기화합니다. Normal/Visual 모드에서 `Ctrl+E`/`Ctrl+Y`(카운트 포함) 및 `zz`/`zt`/`zb`가 Vim 네이티브대로 동작하며, 렌더링 뷰의 숨겨진/접힌 줄(`.html-block-continuation` 등 높이 `0` 행)은 `resolveVisibleToplineRow`로 스크롤 방향의 다음 가시 줄을 자동 건너뛰고, 수동 마우스 스크롤 직후에만 `topline`을 재동기화해 연속 키 입력 시 되감김을 방지합니다. (Insert 모드의 `<C-e>`/`<C-y>`는 기존 Neovim 동작 유지)
  - **탭별 독립 버퍼 및 커서·스크롤 위치 보존**: 각 탭은 독립된 Neovim 버퍼를 사용하여 파일 로드·외부 리로드 시 undo 히스토리를 초기화(초기 로드 직후 `u` 입력 시 내용 삭제 방지)하고 탭 전환(`Ctrl+Tab`/`Ctrl+PageDown`, `Ctrl+Shift+Tab`/`Ctrl+PageUp`, 탭 클릭 등) 시 각 탭의 undo 이력과 마지막 커서 위치(`cursorRow`, `cursorCol`)·스크롤 위치(`scrollTop`)를 보존·복원합니다.
- **마우스 조작, Visual 선택 렌더링 및 우클릭 컨텍스트 메뉴 (`mouse=a` + OS 기본 동작)**:
  - **클릭 커서 이동**: 렌더링 뷰·코드 뷰 모두에서 가변 폰트, 자동 줄바꿈, 한글/영문 혼용 텍스트에 대해 정확한 문자 좌표로 커서를 이동합니다. 단일 클릭은 현재 모드(Normal/Insert)를 유지하며, Visual/Command 모드는 해제하고 IME 조합 중 텍스트는 먼저 확정합니다. 체크박스 토글 및 링크 `Ctrl/Cmd+클릭`은 기존 동작을 유지합니다.
  - **드래그 & 보조 선택 제스처**: 마우스 드래그(`v`), 더블클릭(단어 선택·확장), 트리플클릭(줄 단위 `V` 선택·확장), `Shift+클릭`(범위 확장), 드래그 중 뷰포트 상·하단 경계 자동 스크롤(`requestAnimationFrame`)을 지원합니다. 키보드 Visual(`v`, `V`, `Ctrl+V`)과 마우스 선택 모두 동일한 DOM 하이라이트(`.visual-sel`)로 렌더링됩니다.
  - **Insert 모드 복귀 규칙**: Insert 모드에서 마우스 선택(드래그/더블클릭/트리플클릭/`Shift+클릭`)으로 Visual 모드에 진입한 뒤 복사·잘라내기·삭제·붙여넣기를 실행하면 완료 후 원래 Insert 모드로 자동 복귀합니다.
  - **우클릭 컨텍스트 메뉴 & 가운데 버튼 붙여넣기**: 커스텀 플로팅 메뉴(잘라내기 · 복사 · 붙여넣기 · 삭제 · 모두 선택, `ko`/`en` 다국어·단축키 표시·경계 자동 보정)를 제공하며 선택 없음/읽기 전용 상태에 따라 항목을 비활성화합니다. 선택 영역 바깥 우클릭 시 클릭 위치로 커서를 이동하고, 안쪽 우클릭 시 선택을 유지합니다. 가운데 버튼(휠 클릭)은 클릭 위치로 커서를 이동한 뒤 Linux에서는 `PRIMARY` 버퍼(드래그 시 자동 동기화, 비어 있으면 일반 클립보드 폴백), macOS/Windows에서는 일반 클립보드 내용을 붙여넣습니다.
  - **크로스플랫폼 클립보드 & Rich Markdown**: Rust `arboard` 네이티브 클립보드(`ClipboardState`)를 통해 외부 도구 없이 안정적으로 동작하며, 렌더링 뷰에서 복사/잘라내기 시 마크다운 원본 서식을 보존하고 붙여넣기 시 마크다운 문법을 즉시 파싱·렌더링(단일 `undojoin` 히스토리 통합)합니다.

### 6.2 파일 열기, 저장 및 외부 변경 감지
- **단일 파일 중심 + 멀티 탭**: 폴더 트리(Vault) 없이 개별 파일을 여러 탭으로 열어 편집합니다(폴더 트리 지원은 추후 단계).
- **OS 드래그 앤 드롭 열기 (Drag & Drop)**:
  - Tauri v2 네이티브 드래그 앤 드롭 이벤트(`onDragDropEvent`)를 사용해 OS 파일 탐색기에서 단일 또는 다중 파일을 창 위로 끌어 놓아 엽니다.
  - 드래그 진입/이동 중 반투명 드롭 오버레이(한/영 i18n)를 표시하며, 커맨드 팔레트·링크 편집·컨텍스트 메뉴 등 모달/팝업이 열려 있을 때는 오버레이 표시와 드롭을 무시합니다.
  - 현재 탭이 전혀 수정되지 않은 빈 `untitled` 탭이면 재사용하고, 그 외에는 새 탭으로 엽니다. 이미 열려 있는 파일은 중복 생성하지 않고 기존 탭으로 포커스를 전환하며, 여러 파일 동시 드롭 시 마지막으로 열린 탭을 활성화합니다.
  - 폴더, 바이너리 파일(UTF-8 디코딩 불가 또는 NUL 바이트 포함), 이미지 파일(`.png`, `.jpg`, `.webp` 등)은 열기를 차단하고 상태바 안내 메시지를 표시합니다.
- **최근 파일 목록 (Recent Files)**: 최근에 열었던 파일 목록을 기록하고 빠르게 다시 열 수 있습니다.
- **자동 저장 (Auto-save) + `:w` / `:q` 호환**:
  - 일정 시간 간격, 타이핑이 멈췄을 때(debounce), 창이 포커스를 잃었을 때(blur) 모두 자동 저장이 동작합니다.
  - Vim의 `:w`, `:q`, `:wq`, `:qa` 명령도 그대로 동작합니다.
  - **탭과 `:q` 및 OS 종료 단축키 규칙**: 열린 탭이 여러 개일 때 `:q`는 현재 탭만 닫고, 마지막 남은 탭에서 `:q`를 실행하거나 `:qa`를 실행하면 앱을 종료합니다. 또한 macOS(`Cmd+Q`), Windows/Linux(`Alt+F4`, `Ctrl+Q`) 등 각 OS별 애플리케이션 종료 단축키(`app.quit`)나 창 닫기 이벤트 발생 시에도 미저장 변경사항을 자동 저장하고 `--wait` 대기 상태를 정리한 뒤 동일하게 앱을 종료합니다.
- **외부 파일 변경 감지 (File Watcher)**:
  - 외부 프로그램이 파일을 변경했을 때 현재 버퍼가 수정 중(dirty)이 아니면 자동으로 다시 불러오고, 수정 중이면 충돌 알림을 띄워 사용자가 선택하게 합니다.
- **CLI 실행, Vim 옵션 및 표준 입출력(stdin/stdout) 지원 ([CLI_DESIGN.md](file:///home/gim/projects/mdvim/docs/CLI_DESIGN.md))**:
  - **단일 네이티브 바이너리 + 심볼릭 링크**: 별도 외부 래퍼 스크립트 없이 `mdvim` 단일 바이너리가 CLI 파서, IPC 클라이언트, GUI 런처를 겸합니다 (`--install-path` 및 커맨드 팔레트 `cli.installPath` 지원).
  - **단일 인스턴스 재사용 및 백그라운드 런칭**: 이미 실행 중인 `mdvim` 창이 있으면 로컬 IPC(`open-files`)로 기존 창의 새 탭에 파일을 열고 즉시 터미널 프롬프트를 반환합니다 (`--new-window`로 새 창 강제 가능).
  - **Vim 호환 옵션**: `+{줄번호}`, `+`(마지막 줄), `+/{패턴}`, `<파일>:<줄>[:<열>]`, `-c <명령>`, `-R`/`--readonly`(읽기 전용), `-n`, `--code`/`--rendered` 지원.
  - **대기 및 파이프라인 필터(`stdin`/`stdout`)**:
    - `-w`/`--wait`/`-f`: 탭/창이 닫힐 때까지 터미널 대기 (`$EDITOR` / `git commit` 호환, `:cq` 시 종료 코드 `1` 반환).
    - `-` 또는 파이프 입력(`stdin`): 표준 입력으로 전달된 텍스트를 `[stdin]` 버퍼 탭으로 열기.
    - `--stdout` 또는 파이프/리다이렉션 출력(`stdout`): 탭/창 종료 시 최종 편집된 마크다운 본문을 `stdout`으로 출력 (`cat a.md | mdvim - > b.md`).

---

## 7. 확장성: 커맨드 아키텍처, 커맨드 팔레트 & 외부 AI 개발 툴 제어

### 7.1 단일 커맨드 레지스트리 (Unified Command Registry)
- 앱의 모든 액션은 고유 ID(예: `view.toggleMode`, `view.setMode`, `view.fontSizeIncrease`, `view.fontSizeDecrease`, `view.fontSizeReset`, `format.toggleBold`, `format.toggleItalic`, `format.toggleCode`, `format.toggleCheckbox`, `edit.copy`, `edit.cut`, `edit.paste`, `edit.delete`, `edit.selectAll`, `tab.new`, `tab.switch`, `tab.close`, `app.quit`, `file.open`, `file.save`, `editor.getDocument`, `editor.setDocument`, `editor.insertMarkdown`, `nvim.sendKeys`, `nvim.execCommand` 등)와 JSON 인자/반환 스키마를 가진 **Command**로 정의됩니다.
- UI 버튼, 단축키, 커맨드 팔레트, Neovim Ex 명령(`:Commands` 등), 외부 AI 개발 툴은 모두 동일한 Command Registry를 통해 액션을 수행합니다.

### 7.2 커맨드 팔레트 (Command Palette) 및 단축키 매핑
- **커맨드 팔레트**:
  - 기본 단축키 `Ctrl+Shift+P`(macOS `Cmd+Shift+P`) 또는 Vim Normal 모드 단축키 / `:Commands`로 호출합니다.
  - 한국어/영어 제목 및 커맨드 ID에 대한 실시간 검색(Fuzzy/Substring)을 지원하며, 각 커맨드에 설정된 현재 단축키 배지를 함께 표시합니다.
  - 검색어 입력 전후 모두 `↑`/`↓`, `Ctrl+N`/`Ctrl+P`, `PageUp`/`PageDown`, `Ctrl+Home`/`Ctrl+End`로 필터링된 목록을 탐색할 수 있으며, IME 조합 중 `Enter` 오실행 방지, 실제 포인터 이동 시에만 호버 선택 갱신, 고대비 선택 하이라이트(배경 강조 + 좌측 액센트 바)를 제공합니다.
- **자유로운 사용자 단축키 및 설정 관리 (`config.toml`)**:
  - 사용자는 모든 등록된 커맨드에 대해 원하는 키 조합과 활성 모드 조건(`when = "normal" | "insert" | "visual" | "always"`)을 자유롭게 지정할 수 있습니다.
  - 최초 실행 시 `~/.config/mdvim/config.toml`이 없으면 모든 설정 항목이 주석 처리된 기본 템플릿(`config.example.toml` 기반)을 자동 생성하며, 커맨드 팔레트 `config.open`(설정 파일 열기)으로 열어 저장하면 앱 재시작 없이 즉시 반영(핫 리로드)됩니다.
  - CLI에서 `mdvim --print-default-config`(주석 기본 템플릿 출력) 및 `mdvim config init [--force]`(기본 설정 파일 생성/초기화)를 지원합니다.

### 7.3 외부 AI 개발 툴 제어 인터페이스 (CLI + Local IPC) 및 `SKILL.md`
1. **Local IPC 서버 + CLI 브리지 (`mdvim ctl`)**:
   - 실행 중인 `mdvim` 인스턴스는 로컬 IPC 소켓(Linux/macOS: Unix Domain Socket, Windows: Named Pipe / Local TCP)을 열어 외부 제어 요청(JSON-RPC)을 수신합니다.
   - CLI 서브커맨드(예: `mdvim ctl list-commands`, `mdvim ctl get-state`, `mdvim ctl exec <command-id> ['{"arg":...}']`)를 통해 Claude Code, Gemini CLI, Antigravity 등 모든 외부 AI 에이전트가 쉘 명령 한 줄로 mdvim을 제어할 수 있습니다.
2. **전체 제어 권한 (Full State & Action Access)**:
   - **상태 조회**: 열린 탭 목록, 활성 탭의 원본 마크다운(`rawMarkdown`), 화면 투영 텍스트(`projectedLines`), 커서 위치(행/열), 현재 Vim 모드(`mode`), 수정 상태(`dirty`) 전체 조회.
   - **액션 실행**: 등록된 모든 커맨드 실행, 마크다운/텍스트 삽입 및 교체, Neovim 키 시퀀스(`nvim.sendKeys`) 및 Ex 명령(`nvim.execCommand`) 직접 실행.
3. **`SKILL.md` (`skills.md`) 동반 개발**:
   - 외부 AI 도구가 mdvim의 제어 프로토콜과 사용 가능한 모든 커맨드 목록, 예제 명령어를 즉시 학습·활용할 수 있도록 루트(또는 `SKILL.md`)를 **일급 소스코드**로 취급하여 새 커맨드나 기능이 추가될 때마다 항상 함께 업데이트합니다.

