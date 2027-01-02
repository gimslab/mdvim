#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod cli;

use cli::{CliFileEntry, CursorTarget, LaunchSpec, WaitResultPayload};
use rmpv::{decode::read_value, encode::write_value, Value};
use serde::Serialize;
use std::collections::HashMap;
use std::io::{BufRead, BufReader, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, ChildStdin, ChildStdout, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use tokio::sync::{oneshot, Notify};

struct NvimSession {
    _child: Child,
    stdin: ChildStdin,
    stdout: BufReader<ChildStdout>,
    next_msgid: u64,
    last_lines: Vec<String>,
    last_cursor_row: usize,
    last_cursor_col_byte: usize,
    last_cursor_col_char: usize,
    last_viewport_lines: usize,
    last_topline: usize,
    tab_buffers: HashMap<String, i64>,
    active_tab_id: Option<String>,
}

#[derive(Serialize, Clone, Debug)]
struct YankEvent {
    regname: String,
    regtype: String, // "v", "V", "\x16"
    regcontents: Vec<String>,
    start_row: usize, // 0-based
    start_col: usize, // 1-based (from col("'["))
    end_row: usize,   // 0-based
    end_col: usize,   // 1-based (from col("']"))
    operator: String,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
struct VisualAnchor {
    row: usize,
    col_char: usize,
}

#[derive(Serialize, Clone, Debug, PartialEq, Eq)]
struct SelectionState {
    kind: String, // "char" | "line" | "block"
    is_select: bool,
    start_row: usize,
    start_col_char: usize,
    end_row: usize,
    end_col_char: usize,
    inclusive: bool,
}

#[derive(Serialize, Clone)]
struct NvimState {
    lines: Vec<String>,
    cursor_row: usize,
    cursor_col_byte: usize,
    cursor_col_char: usize,
    mode: String,
    blocking: bool,
    cmdline: String,
    cmdpos: usize,
    cmdpos_char: usize,
    selection: Option<SelectionState>,
    last_yank: Option<YankEvent>,
    ex_command: Option<String>,
    visual_anchor: Option<VisualAnchor>,
    topline: usize,
}

fn is_visual_mode(mode: &str) -> bool {
    mode.starts_with('v') || mode.starts_with('V') || mode.starts_with('\x16')
}

fn byte_col_to_char_col(line: &str, byte_col: usize) -> usize {
    let mut safe = byte_col.min(line.len());
    while safe > 0 && !line.is_char_boundary(safe) {
        safe -= 1;
    }
    line[..safe].chars().count()
}

fn char_col_to_byte_col(line: &str, char_col: usize, allow_past_end: bool) -> usize {
    if line.is_empty() {
        return 0;
    }
    let char_count = line.chars().count();
    let clamped = if allow_past_end {
        char_col.min(char_count)
    } else {
        char_col.min(char_count.saturating_sub(1))
    };
    line.chars().take(clamped).map(|c| c.len_utf8()).sum()
}

fn is_app_ex_command(cmd: &str) -> bool {
    let c = cmd.trim().trim_start_matches(':').trim();
    matches!(
        c,
        "w" | "w!"
            | "write"
            | "write!"
            | "q"
            | "q!"
            | "quit"
            | "quit!"
            | "qa"
            | "qa!"
            | "qall"
            | "qall!"
            | "wq"
            | "wq!"
            | "wqa"
            | "wqa!"
            | "x"
            | "x!"
            | "xa"
            | "xa!"
            | "xit"
            | "xit!"
            | "exit"
            | "exit!"
            | "bd"
            | "bd!"
            | "bdelete"
            | "bdelete!"
            | "bw"
            | "bw!"
            | "bwipeout"
            | "bwipeout!"
            | "tabc"
            | "tabc!"
            | "tabclose"
            | "tabclose!"
            | "close"
            | "close!"
            | "clo"
            | "clo!"
            | "cq"
            | "cq!"
            | "cquit"
            | "cquit!"
            | "e"
            | "e!"
            | "edit"
            | "edit!"
            | "enew"
            | "enew!"
            | "tabnew"
            | "tabe"
            | "tabedit"
            | "bn"
            | "bnext"
            | "bp"
            | "bprev"
            | "bprevious"
            | "tabn"
            | "tabnext"
            | "tabp"
            | "tabprev"
            | "tabprevious"
    ) || c.starts_with("w ")
        || c.starts_with("w! ")
        || c.starts_with("write ")
        || c.starts_with("write! ")
        || c.starts_with("e ")
        || c.starts_with("edit ")
}

fn find_nvim_path() -> std::path::PathBuf {
    if let Ok(path) = std::env::var("NVIM_PATH") {
        let p = std::path::PathBuf::from(path);
        if p.exists() {
            return p;
        }
    }

    #[cfg(target_os = "macos")]
    {
        let candidates = [
            "/opt/homebrew/bin/nvim",
            "/usr/local/bin/nvim",
            "/opt/local/bin/nvim",
            "/usr/bin/nvim",
        ];
        for candidate in candidates {
            let p = std::path::PathBuf::from(candidate);
            if p.exists() {
                return p;
            }
        }
    }

    if let Ok(home) = std::env::var("HOME") {
        let home_paths = [
            format!("{}/.local/bin/nvim", home),
            format!("{}/.cargo/bin/nvim", home),
            format!("{}/bin/nvim", home),
        ];
        for candidate in home_paths {
            let p = std::path::PathBuf::from(candidate);
            if p.exists() {
                return p;
            }
        }
    }

    std::path::PathBuf::from("nvim")
}

impl NvimSession {
    fn new(initial_lines: Vec<String>) -> Result<Self, String> {
        let nvim_bin = find_nvim_path();
        let mut child = Command::new(nvim_bin)
            .args(["--embed", "--headless", "-n"])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|e| format!("Failed to spawn nvim: {e}"))?;

        let stdin = child.stdin.take().ok_or("No stdin")?;
        let stdout = BufReader::new(child.stdout.take().ok_or("No stdout")?);

        let mut session = Self {
            _child: child,
            stdin,
            stdout,
            next_msgid: 1,
            last_lines: initial_lines.clone(),
            last_cursor_row: 0,
            last_cursor_col_byte: 0,
            last_cursor_col_char: 0,
            last_viewport_lines: 0,
            last_topline: 0,
            tab_buffers: HashMap::new(),
            active_tab_id: None,
        };

        session.call(
            "nvim_command",
            vec![Value::from(
                "set noswapfile hidden encoding=utf-8 shortmess+=IsF cmdheight=5 keymodel=startsel selectmode=key selection=inclusive scroll=0",
            )],
        )?;
        session.call(
            "nvim_command",
            vec![Value::from(
                "autocmd ModeChanged * let &selection = (mode(1) =~# '^[iRsS]' || mode(1)[0] ==# nr2char(19)) ? 'exclusive' : 'inclusive'",
            )],
        )?;
        session.call(
            "nvim_command",
            vec![Value::from(concat!(
                "function! MdvimPageMove(dir) abort\n",
                "  let l:step = max([1, winheight(0) - 2])\n",
                "  let l:cur = line('.')\n",
                "  let l:last = line('$')\n",
                "  let l:target = a:dir > 0 ? min([l:last, l:cur + l:step]) : max([1, l:cur - l:step])\n",
                "  call cursor(l:target, col('.'))\n",
                "endfunction\n",
                "function! MdvimPageMoveFromAnchor(dir) abort\n",
                "  if mode(1) !~# '^[sS]' && mode(1)[0] !=# nr2char(19)\n",
                "    return\n",
                "  endif\n",
                "  let l:step = max([1, winheight(0) - 2])\n",
                "  let l:anchor = getpos('v')\n",
                "  let l:r = l:anchor[1]\n",
                "  let l:c = l:anchor[2]\n",
                "  let l:last = line('$')\n",
                "  let l:target = a:dir > 0 ? min([l:last, l:r + l:step]) : max([1, l:r - l:step])\n",
                "  call cursor(l:target, l:c)\n",
                "endfunction",
            ))],
        )?;
        session.call(
            "nvim_command",
            vec![Value::from(concat!(
                "if empty(maparg('<Tab>', 's')) | execute 'snoremap <silent> <Tab> <BS><Tab>' | endif\n",
                "if empty(maparg('<Esc>', 's')) | execute 'snoremap <silent> <Esc> <C-\\><C-n>' | endif\n",
                "if empty(maparg('<BS>', 'x')) | execute 'xnoremap <silent> <BS> d' | endif\n",
                "if empty(maparg('<S-Tab>', 'i')) | execute 'inoremap <silent> <S-Tab> <C-d>' | endif\n",
                "if empty(maparg('<S-Tab>', 'n')) | execute 'nnoremap <silent> <S-Tab> <<' | endif\n",
                "if empty(maparg('<S-Tab>', 'x')) | execute 'xnoremap <silent> <S-Tab> <gv' | endif\n",
                "if empty(maparg('<PageDown>', 'n')) | execute 'nnoremap <silent> <PageDown> <Cmd>call MdvimPageMove(1)<CR>' | endif\n",
                "if empty(maparg('<PageUp>', 'n')) | execute 'nnoremap <silent> <PageUp> <Cmd>call MdvimPageMove(-1)<CR>' | endif\n",
                "if empty(maparg('<PageDown>', 'i')) | execute 'inoremap <silent> <PageDown> <Cmd>call MdvimPageMove(1)<CR>' | endif\n",
                "if empty(maparg('<PageUp>', 'i')) | execute 'inoremap <silent> <PageUp> <Cmd>call MdvimPageMove(-1)<CR>' | endif\n",
                "if empty(maparg('<PageDown>', 'x')) | execute 'xnoremap <silent> <PageDown> <Cmd>call MdvimPageMove(1)<CR>' | endif\n",
                "if empty(maparg('<PageUp>', 'x')) | execute 'xnoremap <silent> <PageUp> <Cmd>call MdvimPageMove(-1)<CR>' | endif\n",
                "if empty(maparg('<PageDown>', 's')) | execute 'snoremap <silent> <PageDown> <Cmd>call MdvimPageMove(1)<CR>' | endif\n",
                "if empty(maparg('<PageUp>', 's')) | execute 'snoremap <silent> <PageUp> <Cmd>call MdvimPageMove(-1)<CR>' | endif\n",
                "if empty(maparg('<S-PageDown>', 's')) | execute 'snoremap <silent> <S-PageDown> <Cmd>call MdvimPageMove(1)<CR>' | endif\n",
                "if empty(maparg('<S-PageUp>', 's')) | execute 'snoremap <silent> <S-PageUp> <Cmd>call MdvimPageMove(-1)<CR>' | endif\n",
                "if empty(maparg('<PageDown>', 'o')) | execute 'onoremap <silent> <PageDown> <Cmd>call MdvimPageMove(1)<CR>' | endif\n",
                "if empty(maparg('<PageUp>', 'o')) | execute 'onoremap <silent> <PageUp> <Cmd>call MdvimPageMove(-1)<CR>' | endif\n",
                "if empty(maparg('<C-f>', 'n')) | execute 'nnoremap <silent> <C-f> <Cmd>call MdvimPageMove(1)<CR>' | endif\n",
                "if empty(maparg('<C-b>', 'n')) | execute 'nnoremap <silent> <C-b> <Cmd>call MdvimPageMove(-1)<CR>' | endif\n",
                "if empty(maparg('<C-f>', 'x')) | execute 'xnoremap <silent> <C-f> <Cmd>call MdvimPageMove(1)<CR>' | endif\n",
                "if empty(maparg('<C-b>', 'x')) | execute 'xnoremap <silent> <C-b> <Cmd>call MdvimPageMove(-1)<CR>' | endif",
            ))],
        )?;
        session.call(
            "nvim_command",
            vec![Value::from(
                "autocmd TextYankPost * let g:mdvim_last_yank = deepcopy(v:event) | let g:mdvim_last_yank_pos = [line(\"'[\"), col(\"'[\"), line(\"']\"), col(\"']\")]",
            )],
        )?;
        session.call(
            "nvim_command",
            vec![Value::from(
                "nnoremap <silent> ZZ :<C-u>let g:mdvim_ex_cmd = 'wq'<CR> | nnoremap <silent> ZQ :<C-u>let g:mdvim_ex_cmd = 'q!'<CR>",
            )],
        )?;
        session.set_lines_clear_undo(0, &initial_lines)?;

        Ok(session)
    }

    fn ensure_alive(&mut self) -> Result<(), String> {
        if let Ok(Some(_)) = self._child.try_wait() {
            let lines = self.last_lines.clone();
            *self = Self::new(lines)?;
        }
        Ok(())
    }

    fn call(&mut self, method: &str, params: Vec<Value>) -> Result<Value, String> {
        self.ensure_alive()?;
        let msgid = self.next_msgid;
        self.next_msgid += 1;

        let req = Value::Array(vec![
            Value::from(0),
            Value::from(msgid),
            Value::from(method),
            Value::Array(params),
        ]);

        if let Err(e) = write_value(&mut self.stdin, &req)
            .map_err(|e| e.to_string())
            .and_then(|_| self.stdin.flush().map_err(|e| e.to_string()))
        {
            let lines = self.last_lines.clone();
            if let Ok(new_sess) = Self::new(lines) {
                *self = new_sess;
            }
            return Err(format!("Write/Flush error (session respawned): {e}"));
        }

        loop {
            let msg = match read_value(&mut self.stdout) {
                Ok(m) => m,
                Err(e) => {
                    let lines = self.last_lines.clone();
                    if let Ok(new_sess) = Self::new(lines) {
                        *self = new_sess;
                    }
                    return Err(format!("Read error (session respawned): {e}"));
                }
            };
            if let Value::Array(arr) = msg {
                if arr.len() >= 4 && arr[0].as_u64() == Some(1) && arr[1].as_u64() == Some(msgid) {
                    if !arr[2].is_nil() {
                        return Err(format!("RPC error: {:?}", arr[2]));
                    }
                    return Ok(arr[3].clone());
                }
            }
        }
    }

    fn set_lines(&mut self, lines: &[String]) -> Result<(), String> {
        let val_lines: Vec<Value> = lines.iter().map(|s| Value::from(s.as_str())).collect();
        self.call(
            "nvim_buf_set_lines",
            vec![
                Value::from(0),
                Value::from(0),
                Value::from(-1),
                Value::from(false),
                Value::Array(val_lines),
            ],
        )?;
        self.last_lines = lines.to_vec();
        Ok(())
    }

    fn set_lines_clear_undo(&mut self, bufnr: i64, lines: &[String]) -> Result<(), String> {
        let val_lines: Vec<Value> = lines.iter().map(|s| Value::from(s.as_str())).collect();
        self.call(
            "nvim_exec_lua",
            vec![
                Value::from(
                    "local bufnr, lines = ...\nlocal prev_ul = vim.bo[bufnr].undolevels\nif prev_ul == -1 then prev_ul = vim.go.undolevels end\nvim.bo[bufnr].undolevels = -1\nvim.api.nvim_buf_set_lines(bufnr, 0, -1, false, lines)\nvim.bo[bufnr].undolevels = prev_ul\nvim.bo[bufnr].modified = false",
                ),
                Value::Array(vec![Value::from(bufnr), Value::Array(val_lines)]),
            ],
        )?;
        self.last_lines = lines.to_vec();
        Ok(())
    }

    fn set_viewport_lines(&mut self, visible_lines: usize) -> Result<usize, String> {
        let clamped = visible_lines.clamp(4, 200);
        if self.last_viewport_lines == clamped {
            return Ok(clamped);
        }
        if let Ok(Value::Map(map)) = self.call("nvim_get_mode", vec![]) {
            for (k, v) in map {
                if k.as_str() == Some("blocking") && v.as_bool() == Some(true) {
                    return Ok(self.last_viewport_lines);
                }
            }
        }
        let cmd = format!(
            "let &lines = max([6, {} + &cmdheight + (&laststatus == 2 ? 1 : 0)]) | set scroll=0",
            clamped
        );
        self.call("nvim_command", vec![Value::from(cmd)])?;
        self.last_viewport_lines = clamped;
        Ok(clamped)
    }

    fn set_topline(&mut self, topline: usize) -> Result<NvimState, String> {
        let (_, blocking) = self.get_mode_and_blocking()?;
        if blocking {
            return self.get_state();
        }
        let max_row_1 = self.last_lines.len().max(1);
        let target_1 = (topline + 1).clamp(1, max_row_1);
        self.call(
            "nvim_exec_lua",
            vec![
                Value::from(concat!(
                    "local top = ...\n",
                    "local winh = math.max(1, vim.fn.winheight(0))\n",
                    "local last = vim.fn.line('$')\n",
                    "top = math.max(1, math.min(last, top))\n",
                    "local lnum = vim.fn.line('.')\n",
                    "if lnum < top then\n",
                    "  lnum = top\n",
                    "elseif lnum >= top + winh then\n",
                    "  lnum = math.min(last, top + winh - 1)\n",
                    "end\n",
                    "vim.fn.winrestview({ topline = top, lnum = lnum })",
                )),
                Value::Array(vec![Value::from(target_1 as u64)]),
            ],
        )?;
        self.get_state()
    }

    fn enter_insert_at_byte_col(
        &mut self,
        lines: &[String],
        row_1: usize,
        byte_col: usize,
    ) -> Result<(), String> {
        let clamped_row = row_1.max(1).min(lines.len().max(1));
        let line_len = lines.get(clamped_row - 1).map(|l| l.len()).unwrap_or(0);
        if line_len == 0 || byte_col >= line_len {
            let _ = self.call(
                "nvim_win_set_cursor",
                vec![
                    Value::from(0),
                    Value::Array(vec![Value::from(clamped_row as u64), Value::from(0u64)]),
                ],
            )?;
            self.call("nvim_input", vec![Value::from("A")])?;
        } else {
            let mut safe_col = byte_col;
            if let Some(line) = lines.get(clamped_row - 1) {
                while safe_col > 0 && !line.is_char_boundary(safe_col) {
                    safe_col -= 1;
                }
            }
            let _ = self.call(
                "nvim_win_set_cursor",
                vec![
                    Value::from(0),
                    Value::Array(vec![
                        Value::from(clamped_row as u64),
                        Value::from(safe_col as u64),
                    ]),
                ],
            )?;
            self.call("nvim_input", vec![Value::from("i")])?;
        }
        Ok(())
    }

    fn select_cancel_and_move(&mut self, action: &str) -> Result<NvimState, String> {
        let (mode, blocking) = self.get_mode_and_blocking()?;
        if blocking {
            return self.get_state();
        }

        let first = mode.as_bytes().first().copied().unwrap_or(b'n');
        if !matches!(first, b's' | b'S' | 0x13) {
            let is_insert_like = mode.starts_with('i') || mode.starts_with('R');
            let keys = if is_insert_like {
                match action {
                    "left" => "<Left>",
                    "right" => "<Right>",
                    "up" => "<Up>",
                    "down" => "<Down>",
                    "lineStart" => "<Home>",
                    "lineEnd" => "<End>",
                    "pageUp" => "<PageUp>",
                    "pageDown" => "<PageDown>",
                    "docStart" => "<C-Home><Home>",
                    "docEnd" => "<C-End><End>",
                    "wordLeft" => "<C-Left>",
                    "wordRight" => "<C-Right>",
                    _ => "",
                }
            } else {
                match action {
                    "left" => "<Left>",
                    "right" => "<Right>",
                    "up" => "<Up>",
                    "down" => "<Down>",
                    "lineStart" => "<Home>",
                    "lineEnd" => "<End>",
                    "pageUp" => "<PageUp>",
                    "pageDown" => "<PageDown>",
                    "docStart" => "gg0",
                    "docEnd" => "G$",
                    "wordLeft" => "<C-Left>",
                    "wordRight" => "<C-Right>",
                    _ => "",
                }
            };
            if !keys.is_empty() {
                self.call("nvim_input", vec![Value::from(keys)])?;
            }
            return self.get_state();
        }

        let lines = self.get_lines()?;

        let cursor_val = self.call("nvim_win_get_cursor", vec![Value::from(0)])?;
        let mut cursor_row_1 = 1usize;
        let mut cursor_byte_col = 0usize;
        if let Value::Array(arr) = cursor_val {
            if arr.len() >= 2 {
                cursor_row_1 = (arr[0].as_u64().unwrap_or(1) as usize)
                    .max(1)
                    .min(lines.len().max(1));
                let line_len = lines.get(cursor_row_1 - 1).map(|l| l.len()).unwrap_or(0);
                cursor_byte_col = (arr[1].as_u64().unwrap_or(0) as usize).min(line_len);
            }
        }

        let mut anchor_row_1 = cursor_row_1;
        let mut anchor_byte_col = cursor_byte_col;
        if let Ok(Value::Array(pos_arr)) =
            self.call("nvim_eval", vec![Value::from("getpos('v')")])
        {
            if pos_arr.len() >= 3 {
                anchor_row_1 = (pos_arr[1].as_u64().unwrap_or(cursor_row_1 as u64) as usize)
                    .max(1)
                    .min(lines.len().max(1));
                let anchor_col_1 = pos_arr[2].as_u64().unwrap_or(1) as usize;
                let anchor_len = lines.get(anchor_row_1 - 1).map(|l| l.len()).unwrap_or(0);
                anchor_byte_col = anchor_col_1.saturating_sub(1).min(anchor_len);
            }
        }

        let (start, end) = if first == b'S' {
            let sr = anchor_row_1.min(cursor_row_1);
            let er = anchor_row_1.max(cursor_row_1);
            let end_len = lines.get(er - 1).map(|l| l.len()).unwrap_or(0);
            ((sr, 0usize), (er, end_len))
        } else if (anchor_row_1, anchor_byte_col) <= (cursor_row_1, cursor_byte_col) {
            (
                (anchor_row_1, anchor_byte_col),
                (cursor_row_1, cursor_byte_col),
            )
        } else {
            (
                (cursor_row_1, cursor_byte_col),
                (anchor_row_1, anchor_byte_col),
            )
        };

        self.call("nvim_input", vec![Value::from("<C-\\><C-n>")])?;

        match action {
            "left" => self.enter_insert_at_byte_col(&lines, start.0, start.1)?,
            "right" => self.enter_insert_at_byte_col(&lines, end.0, end.1)?,
            "lineStart" => self.enter_insert_at_byte_col(&lines, cursor_row_1, 0)?,
            "lineEnd" => self.enter_insert_at_byte_col(&lines, cursor_row_1, usize::MAX)?,
            "docStart" => self.enter_insert_at_byte_col(&lines, 1, 0)?,
            "docEnd" => self.enter_insert_at_byte_col(&lines, lines.len().max(1), usize::MAX)?,
            "up" => {
                self.enter_insert_at_byte_col(&lines, cursor_row_1, cursor_byte_col)?;
                self.call("nvim_input", vec![Value::from("<Up>")])?;
            }
            "down" => {
                self.enter_insert_at_byte_col(&lines, cursor_row_1, cursor_byte_col)?;
                self.call("nvim_input", vec![Value::from("<Down>")])?;
            }
            "pageUp" => {
                self.enter_insert_at_byte_col(&lines, cursor_row_1, cursor_byte_col)?;
                self.call("nvim_input", vec![Value::from("<PageUp>")])?;
            }
            "pageDown" => {
                self.enter_insert_at_byte_col(&lines, cursor_row_1, cursor_byte_col)?;
                self.call("nvim_input", vec![Value::from("<PageDown>")])?;
            }
            "wordLeft" => {
                self.enter_insert_at_byte_col(&lines, cursor_row_1, cursor_byte_col)?;
                self.call("nvim_input", vec![Value::from("<C-Left>")])?;
            }
            "wordRight" => {
                self.enter_insert_at_byte_col(&lines, cursor_row_1, cursor_byte_col)?;
                self.call("nvim_input", vec![Value::from("<C-Right>")])?;
            }
            _ => {
                self.enter_insert_at_byte_col(&lines, cursor_row_1, cursor_byte_col)?;
            }
        }

        self.get_state()
    }

    fn get_mode_and_blocking(&mut self) -> Result<(String, bool), String> {
        let mode_val = self.call("nvim_get_mode", vec![])?;
        let mut mode = "n".to_string();
        let mut blocking = false;
        if let Value::Map(map) = mode_val {
            for (k, v) in map {
                if k.as_str() == Some("mode") {
                    mode = v.as_str().unwrap_or("n").to_string();
                } else if k.as_str() == Some("blocking") {
                    blocking = v.as_bool().unwrap_or(false);
                }
            }
        }
        Ok((mode, blocking))
    }

    fn get_lines(&mut self) -> Result<Vec<String>, String> {
        let lines_val = self.call(
            "nvim_buf_get_lines",
            vec![
                Value::from(0),
                Value::from(0),
                Value::from(-1),
                Value::from(false),
            ],
        )?;
        let mut lines = Vec::new();
        if let Value::Array(arr) = lines_val {
            for item in arr {
                lines.push(item.as_str().unwrap_or("").to_string());
            }
        }
        Ok(lines)
    }

    fn get_state(&mut self) -> Result<NvimState, String> {
        let (mode, blocking) = self.get_mode_and_blocking()?;

        if blocking {
            return Ok(NvimState {
                lines: self.last_lines.clone(),
                cursor_row: self.last_cursor_row,
                cursor_col_byte: self.last_cursor_col_byte,
                cursor_col_char: self.last_cursor_col_char,
                mode,
                blocking: true,
                cmdline: String::new(),
                cmdpos: 0,
                cmdpos_char: 0,
                selection: None,
                last_yank: None,
                ex_command: None,
                visual_anchor: None,
                topline: self.last_topline,
            });
        }

        let mut cmdline = String::new();
        let mut cmdpos = 0usize;
        let mut cmdpos_char = 0usize;
        if mode.starts_with('c') {
            if let Ok(val) = self.call(
                "nvim_call_function",
                vec![Value::from("getcmdline"), Value::Array(vec![])],
            ) {
                cmdline = val.as_str().unwrap_or("").to_string();
            }
            if let Ok(val) = self.call(
                "nvim_call_function",
                vec![Value::from("getcmdpos"), Value::Array(vec![])],
            ) {
                cmdpos = val.as_u64().unwrap_or(1) as usize;
            }
            cmdpos_char = byte_col_to_char_col(&cmdline, cmdpos.saturating_sub(1));
        }

        let lines = self.get_lines()?;

        let cursor_val = self.call("nvim_win_get_cursor", vec![Value::from(0)])?;
        let mut cursor_row = 0usize;
        let mut cursor_col_byte = 0usize;
        if let Value::Array(arr) = cursor_val {
            if arr.len() >= 2 {
                cursor_row = (arr[0].as_u64().unwrap_or(1) as usize).saturating_sub(1);
                cursor_col_byte = arr[1].as_u64().unwrap_or(0) as usize;
            }
        }

        let line_str = lines.get(cursor_row).map(|s| s.as_str()).unwrap_or("");
        let cursor_col_char = byte_col_to_char_col(line_str, cursor_col_byte);

        let visual_anchor = if is_visual_mode(&mode) {
            if let Ok(Value::Array(pos_arr)) = self.call(
                "nvim_call_function",
                vec![Value::from("getpos"), Value::Array(vec![Value::from("v")])],
            ) {
                if pos_arr.len() >= 3 {
                    let lnum_1 = pos_arr[1].as_u64().unwrap_or(1) as usize;
                    let col_1_byte = pos_arr[2].as_u64().unwrap_or(1) as usize;
                    let anchor_row = lnum_1
                        .saturating_sub(1)
                        .min(lines.len().saturating_sub(1));
                    let anchor_col_byte = col_1_byte.saturating_sub(1);
                    let anchor_line = lines.get(anchor_row).map(|s| s.as_str()).unwrap_or("");
                    let anchor_col_char = byte_col_to_char_col(anchor_line, anchor_col_byte);
                    Some(VisualAnchor {
                        row: anchor_row,
                        col_char: anchor_col_char,
                    })
                } else {
                    None
                }
            } else {
                None
            }
        } else {
            None
        };

        let topline = match self.call("nvim_eval", vec![Value::from("line('w0')")]) {
            Ok(v) => (v.as_u64().unwrap_or(1) as usize)
                .saturating_sub(1)
                .min(lines.len().saturating_sub(1)),
            Err(_) => self.last_topline.min(lines.len().saturating_sub(1)),
        };

        self.last_lines = lines.clone();
        self.last_cursor_row = cursor_row;
        self.last_cursor_col_byte = cursor_col_byte;
        self.last_cursor_col_char = cursor_col_char;
        self.last_topline = topline;

        let first_mode_byte = mode.as_bytes().first().copied().unwrap_or(b'n');
        let is_visual = matches!(first_mode_byte, b'v' | b'V' | 0x16);
        let is_select = matches!(first_mode_byte, b's' | b'S' | 0x13);
        let mut selection: Option<SelectionState> = None;
        if is_visual || is_select {
            if let Ok(Value::Array(arr)) = self.call(
                "nvim_eval",
                vec![Value::from("[getpos('v'), &selection]")],
            ) {
                if arr.len() >= 2 {
                    let mut anchor_row_1 = cursor_row + 1;
                    let mut anchor_col_1 = cursor_col_byte + 1;
                    if let Value::Array(pos_arr) = &arr[0] {
                        if pos_arr.len() >= 3 {
                            anchor_row_1 = pos_arr[1]
                                .as_u64()
                                .unwrap_or((cursor_row + 1) as u64)
                                as usize;
                            anchor_col_1 = pos_arr[2]
                                .as_u64()
                                .unwrap_or((cursor_col_byte + 1) as u64)
                                as usize;
                        }
                    }
                    let sel_opt = arr[1].as_str().unwrap_or("inclusive");
                    let inclusive = sel_opt != "exclusive";
                    let kind = match first_mode_byte {
                        b'V' | b'S' => "line",
                        0x16 | 0x13 => "block",
                        _ => "char",
                    }
                    .to_string();

                    let anchor_row = anchor_row_1
                        .saturating_sub(1)
                        .min(lines.len().saturating_sub(1));
                    let anchor_line = lines.get(anchor_row).map(|s| s.as_str()).unwrap_or("");
                    let anchor_byte = anchor_col_1.saturating_sub(1);
                    let anchor_col_char = byte_col_to_char_col(anchor_line, anchor_byte);

                    let (start_row, start_col_char, end_row, end_col_char) = if kind == "block" {
                        (
                            anchor_row.min(cursor_row),
                            anchor_col_char.min(cursor_col_char),
                            anchor_row.max(cursor_row),
                            anchor_col_char.max(cursor_col_char),
                        )
                    } else if (anchor_row, anchor_col_char) <= (cursor_row, cursor_col_char) {
                        (anchor_row, anchor_col_char, cursor_row, cursor_col_char)
                    } else {
                        (cursor_row, cursor_col_char, anchor_row, anchor_col_char)
                    };

                    selection = Some(SelectionState {
                        kind,
                        is_select,
                        start_row,
                        start_col_char,
                        end_row,
                        end_col_char,
                        inclusive,
                    });
                }
            }
        }

        // Check if ZZ / ZQ recorded an Ex command
        let mut ex_command: Option<String> = None;
        if let Ok(ex_val) = self.call(
            "nvim_eval",
            vec![Value::from("exists('g:mdvim_ex_cmd') ? g:mdvim_ex_cmd : ''")],
        ) {
            let s = ex_val.as_str().unwrap_or("").trim().to_string();
            if !s.is_empty() {
                let _ = self.call("nvim_command", vec![Value::from("unlet! g:mdvim_ex_cmd")]);
                ex_command = Some(s);
            }
        }

        // Check if TextYankPost recorded any yank event
        let yank_val = self.call(
            "nvim_eval",
            vec![Value::from(
                "exists('g:mdvim_last_yank') ? [g:mdvim_last_yank, g:mdvim_last_yank_pos] : []",
            )],
        )?;

        let mut last_yank: Option<YankEvent> = None;
        if let Value::Array(arr) = yank_val {
            if arr.len() >= 2 {
                let mut regname = String::new();
                let mut regtype = "V".to_string();
                let mut regcontents = Vec::new();
                let mut operator = "y".to_string();

                if let Value::Map(map) = &arr[0] {
                    for (k, v) in map {
                        if k.as_str() == Some("regname") {
                            regname = v.as_str().unwrap_or("").to_string();
                        } else if k.as_str() == Some("regtype") {
                            regtype = v.as_str().unwrap_or("V").to_string();
                        } else if k.as_str() == Some("operator") {
                            operator = v.as_str().unwrap_or("y").to_string();
                        } else if k.as_str() == Some("regcontents") {
                            if let Value::Array(c_arr) = v {
                                for line in c_arr {
                                    regcontents.push(line.as_str().unwrap_or("").to_string());
                                }
                            }
                        }
                    }
                }

                let mut start_row = 1usize;
                let mut start_col = 1usize;
                let mut end_row = 1usize;
                let mut end_col = 1usize;
                if let Value::Array(pos_arr) = &arr[1] {
                    if pos_arr.len() >= 4 {
                        start_row = pos_arr[0].as_u64().unwrap_or(1) as usize;
                        start_col = pos_arr[1].as_u64().unwrap_or(1) as usize;
                        end_row = pos_arr[2].as_u64().unwrap_or(1) as usize;
                        end_col = pos_arr[3].as_u64().unwrap_or(1) as usize;
                    }
                }

                // Clear the global variables in Neovim so we don't process it repeatedly
                let _ = self.call(
                    "nvim_command",
                    vec![Value::from("unlet! g:mdvim_last_yank g:mdvim_last_yank_pos")],
                );

                last_yank = Some(YankEvent {
                    regname,
                    regtype,
                    regcontents,
                    start_row: start_row.saturating_sub(1),
                    start_col,
                    end_row: end_row.saturating_sub(1),
                    end_col,
                    operator,
                });
            }
        }

        Ok(NvimState {
            lines,
            cursor_row,
            cursor_col_byte,
            cursor_col_char,
            mode,
            blocking: false,
            cmdline,
            cmdpos,
            cmdpos_char,
            selection,
            last_yank,
            ex_command,
            visual_anchor,
            topline,
        })
    }

    fn set_cursor(
        &mut self,
        row: usize,
        col_char: usize,
        exit_visual: bool,
    ) -> Result<NvimState, String> {
        let (mut mode, mut blocking) = self.get_mode_and_blocking()?;
        if blocking {
            let _ = self.call("nvim_input", vec![Value::from("<Esc>")]);
            let next = self.get_mode_and_blocking()?;
            mode = next.0;
            blocking = next.1;
            if blocking {
                let _ = self.call("nvim_input", vec![Value::from("<C-\\><C-n>")]);
                mode = self.get_mode_and_blocking()?.0;
            }
        }
        if mode == "c" {
            let _ = self.call("nvim_input", vec![Value::from("<C-\\><C-n>")]);
            mode = self.get_mode_and_blocking()?.0;
        } else if exit_visual
            && (is_visual_mode(&mode) || matches!(mode.as_bytes().first(), Some(b's' | b'S' | 0x13)))
        {
            let exit_seq = if is_visual_mode(&mode) { "<Esc>" } else { "<C-\\><C-n>" };
            let _ = self.call("nvim_input", vec![Value::from(exit_seq)]);
            mode = self.get_mode_and_blocking()?.0;
        }

        let is_insert = mode.starts_with('i');
        let lines = self.get_lines()?;
        let row_0 = row.min(lines.len().saturating_sub(1));
        let row_1 = row_0 + 1;
        let line_str = lines.get(row_0).map(|s| s.as_str()).unwrap_or("");
        let byte_col = char_col_to_byte_col(line_str, col_char, is_insert);
        let _ = self.call(
            "nvim_win_set_cursor",
            vec![
                Value::from(0),
                Value::Array(vec![Value::from(row_1 as u64), Value::from(byte_col as u64)]),
            ],
        );
        self.get_state()
    }

    fn set_visual_selection(
        &mut self,
        anchor_row: usize,
        anchor_col_char: usize,
        head_row: usize,
        head_col_char: usize,
        visual_mode: &str,
    ) -> Result<NvimState, String> {
        let (mode, blocking) = self.get_mode_and_blocking()?;
        if blocking || mode != "n" {
            let _ = self.call("nvim_input", vec![Value::from("<C-\\><C-n>")]);
            let _ = self.get_mode_and_blocking()?;
        }

        let lines = self.get_lines()?;
        let a_row = anchor_row.min(lines.len().saturating_sub(1));
        let h_row = head_row.min(lines.len().saturating_sub(1));
        let a_line = lines.get(a_row).map(|s| s.as_str()).unwrap_or("");
        let h_line = lines.get(h_row).map(|s| s.as_str()).unwrap_or("");
        let a_byte = char_col_to_byte_col(a_line, anchor_col_char, false);
        let h_byte = char_col_to_byte_col(h_line, head_col_char, false);

        let _ = self.call(
            "nvim_win_set_cursor",
            vec![
                Value::from(0),
                Value::Array(vec![
                    Value::from((a_row + 1) as u64),
                    Value::from(a_byte as u64),
                ]),
            ],
        );
        let trigger = if visual_mode == "V" {
            "V"
        } else if visual_mode == "\x16" {
            "<C-v>"
        } else {
            "v"
        };
        self.call("nvim_input", vec![Value::from(trigger)])?;
        // Flush pending mode transition before moving the Visual head cursor
        let _ = self.get_mode_and_blocking()?;
        let _ = self.call(
            "nvim_win_set_cursor",
            vec![
                Value::from(0),
                Value::Array(vec![
                    Value::from((h_row + 1) as u64),
                    Value::from(h_byte as u64),
                ]),
            ],
        );
        self.get_state()
    }

    fn enter_insert_at(&mut self, row: usize, col_char: usize) -> Result<NvimState, String> {
        let (mut mode, blocking) = self.get_mode_and_blocking()?;
        if blocking || (!mode.starts_with('i') && mode != "n") {
            let _ = self.call("nvim_input", vec![Value::from("<C-\\><C-n>")]);
            mode = self.get_mode_and_blocking()?.0;
        }
        let lines = self.get_lines()?;
        let row_0 = row.min(lines.len().saturating_sub(1));
        let line_str = lines.get(row_0).map(|s| s.as_str()).unwrap_or("");
        let char_count = line_str.chars().count();

        if mode.starts_with('i') {
            let byte_col = char_col_to_byte_col(line_str, col_char, true);
            let _ = self.call(
                "nvim_win_set_cursor",
                vec![
                    Value::from(0),
                    Value::Array(vec![
                        Value::from((row_0 + 1) as u64),
                        Value::from(byte_col as u64),
                    ]),
                ],
            );
        } else if char_count == 0 || col_char == 0 {
            let _ = self.call(
                "nvim_win_set_cursor",
                vec![
                    Value::from(0),
                    Value::Array(vec![Value::from((row_0 + 1) as u64), Value::from(0u64)]),
                ],
            );
            self.call("nvim_input", vec![Value::from("i")])?;
        } else if col_char >= char_count {
            let last_byte = char_col_to_byte_col(line_str, char_count.saturating_sub(1), false);
            let _ = self.call(
                "nvim_win_set_cursor",
                vec![
                    Value::from(0),
                    Value::Array(vec![
                        Value::from((row_0 + 1) as u64),
                        Value::from(last_byte as u64),
                    ]),
                ],
            );
            self.call("nvim_input", vec![Value::from("a")])?;
        } else {
            let byte_col = char_col_to_byte_col(line_str, col_char, false);
            let _ = self.call(
                "nvim_win_set_cursor",
                vec![
                    Value::from(0),
                    Value::Array(vec![
                        Value::from((row_0 + 1) as u64),
                        Value::from(byte_col as u64),
                    ]),
                ],
            );
            self.call("nvim_input", vec![Value::from("i")])?;
        }

        self.get_state()
    }

    fn paste_at_cursor(
        &mut self,
        text: &str,
        before_cursor: Option<bool>,
    ) -> Result<NvimState, String> {
        let (mode, blocking) = self.get_mode_and_blocking()?;
        if blocking {
            return self.get_state();
        }
        if matches!(mode.as_bytes().first(), Some(b's' | b'S' | 0x13)) {
            let _ = self.call("nvim_input", vec![Value::from("<BS>")]);
            let _ = self.call(
                "nvim_paste",
                vec![
                    Value::from(text),
                    Value::from(true),
                    Value::from(-1i64),
                ],
            )?;
        } else if mode.starts_with('i') || is_visual_mode(&mode) {
            let _ = self.call(
                "nvim_paste",
                vec![
                    Value::from(text),
                    Value::from(true),
                    Value::from(-1i64),
                ],
            )?;
        } else {
            let parts: Vec<Value> = text.split('\n').map(Value::from).collect();
            let after = !before_cursor.unwrap_or(true);
            let _ = self.call(
                "nvim_put",
                vec![
                    Value::Array(parts),
                    Value::from("c"),
                    Value::from(after),
                    Value::from(true),
                ],
            )?;
        }
        self.get_state()
    }

    fn set_buffer_with_cursor(
        &mut self,
        lines: &[String],
        cursor_row: usize,
        cursor_col_char: usize,
        join_undo: bool,
    ) -> Result<NvimState, String> {
        let (mode, _) = self.get_mode_and_blocking()?;
        let is_insert = mode.starts_with('i');
        if join_undo {
            let val_lines: Vec<Value> = lines.iter().map(|s| Value::from(s.as_str())).collect();
            self.call(
                "nvim_exec_lua",
                vec![
                    Value::from(
                        "local lines = ...; pcall(vim.cmd, 'undojoin'); vim.api.nvim_buf_set_lines(0, 0, -1, false, lines)",
                    ),
                    Value::Array(vec![Value::Array(val_lines)]),
                ],
            )?;
            self.last_lines = lines.to_vec();
        } else {
            self.set_lines(lines)?;
        }
        let row_1 = (cursor_row + 1).max(1).min(lines.len().max(1));
        let line_str = lines.get(row_1 - 1).map(|l| l.as_str()).unwrap_or("");
        let byte_col = char_col_to_byte_col(line_str, cursor_col_char, is_insert);
        let _ = self.call(
            "nvim_win_set_cursor",
            vec![
                Value::from(0),
                Value::Array(vec![Value::from(row_1 as u64), Value::from(byte_col as u64)]),
            ],
        );
        self.get_state()
    }

    fn switch_tab(
        &mut self,
        tab_id: &str,
        lines: &[String],
        cursor_row: usize,
        cursor_col_char: usize,
        force_reload: bool,
    ) -> Result<NvimState, String> {
        let (mode, blocking) = self.get_mode_and_blocking()?;
        if blocking || mode != "n" {
            let _ = self.call("nvim_input", vec![Value::from("<C-\\><C-n>")]);
            let _ = self.get_mode_and_blocking()?;
        }

        let existing_valid_buf = if let Some(&bufnr) = self.tab_buffers.get(tab_id) {
            match self.call(
                "nvim_exec_lua",
                vec![
                    Value::from("local b = ...; return vim.api.nvim_buf_is_valid(b)"),
                    Value::Array(vec![Value::from(bufnr)]),
                ],
            ) {
                Ok(v) if v.as_bool() == Some(true) => Some(bufnr),
                _ => {
                    self.tab_buffers.remove(tab_id);
                    None
                }
            }
        } else {
            None
        };

        if let (Some(bufnr), false) = (existing_valid_buf, force_reload) {
            self.call(
                "nvim_exec_lua",
                vec![
                    Value::from("local b = ...; vim.api.nvim_win_set_buf(0, b)"),
                    Value::Array(vec![Value::from(bufnr)]),
                ],
            )?;
        } else {
            let bufnr = if let Some(b) = existing_valid_buf {
                self.call(
                    "nvim_exec_lua",
                    vec![
                        Value::from("local b = ...; vim.api.nvim_win_set_buf(0, b)"),
                        Value::Array(vec![Value::from(b)]),
                    ],
                )?;
                b
            } else {
                let delete_old = self.tab_buffers.is_empty();
                let new_buf_val = self.call(
                    "nvim_exec_lua",
                    vec![
                        Value::from(
                            "local delete_old = ...\nlocal old_buf = vim.api.nvim_get_current_buf()\nlocal new_buf = vim.api.nvim_create_buf(false, false)\nvim.api.nvim_win_set_buf(0, new_buf)\nif delete_old and old_buf ~= new_buf then\n  pcall(vim.api.nvim_buf_delete, old_buf, { force = true })\nend\nreturn new_buf",
                        ),
                        Value::Array(vec![Value::from(delete_old)]),
                    ],
                )?;
                let b = new_buf_val
                    .as_i64()
                    .ok_or_else(|| "Failed to create Neovim buffer".to_string())?;
                self.tab_buffers.insert(tab_id.to_string(), b);
                b
            };
            self.set_lines_clear_undo(bufnr, lines)?;
        }

        self.active_tab_id = Some(tab_id.to_string());
        let cur_lines = self.get_lines()?;
        let row_1 = (cursor_row + 1).max(1).min(cur_lines.len().max(1));
        let line_str = cur_lines.get(row_1 - 1).map(|l| l.as_str()).unwrap_or("");
        let byte_col = char_col_to_byte_col(line_str, cursor_col_char, false);
        let _ = self.call(
            "nvim_win_set_cursor",
            vec![
                Value::from(0),
                Value::Array(vec![Value::from(row_1 as u64), Value::from(byte_col as u64)]),
            ],
        );
        self.get_state()
    }

    fn close_tab(&mut self, tab_id: &str) -> Result<(), String> {
        if let Some(bufnr) = self.tab_buffers.remove(tab_id) {
            let _ = self.call(
                "nvim_exec_lua",
                vec![
                    Value::from(
                        "local b = ...\nif vim.api.nvim_buf_is_valid(b) and vim.api.nvim_get_current_buf() ~= b then\n  pcall(vim.api.nvim_buf_delete, b, { force = true })\nend",
                    ),
                    Value::Array(vec![Value::from(bufnr)]),
                ],
            );
        }
        if self.active_tab_id.as_deref() == Some(tab_id) {
            self.active_tab_id = None;
        }
        Ok(())
    }
}

struct AppState(Mutex<NvimSession>);

#[tauri::command]
async fn nvim_get_state(state: tauri::State<'_, AppState>) -> Result<NvimState, String> {
    let mut s = state.0.lock().map_err(|e| e.to_string())?;
    s.get_state()
}

#[tauri::command]
async fn nvim_input(keys: String, state: tauri::State<'_, AppState>) -> Result<NvimState, String> {
    let mut s = state.0.lock().map_err(|e| e.to_string())?;

    // Check if a compound Ex command string was sent at once (e.g. ":q!<CR>")
    if keys.starts_with(':') && (keys.ends_with("<CR>") || keys.ends_with("<NL>")) {
        let inner = keys
            .trim_end_matches("<CR>")
            .trim_end_matches("<NL>")
            .trim_start_matches(':')
            .trim();
        if is_app_ex_command(inner) {
            let _ = s.call("nvim_input", vec![Value::from("<C-\\><C-n>")]);
            let mut st = s.get_state()?;
            st.ex_command = Some(inner.to_string());
            return Ok(st);
        }
    }

    // Check if Enter (<CR>) is pressed while in Command-line mode ('c')
    if keys == "<CR>" || keys == "<NL>" || keys == "\r" || keys == "\n" {
        if let Ok(Value::Map(map)) = s.call("nvim_get_mode", vec![]) {
            let mut in_cmd_mode = false;
            for (k, v) in map {
                if k.as_str() == Some("mode") && v.as_str() == Some("c") {
                    in_cmd_mode = true;
                }
            }
            if in_cmd_mode {
                if let Ok(val) = s.call(
                    "nvim_call_function",
                    vec![Value::from("getcmdline"), Value::Array(vec![])],
                ) {
                    let cmd = val
                        .as_str()
                        .unwrap_or("")
                        .trim()
                        .trim_start_matches(':')
                        .trim()
                        .to_string();
                    if is_app_ex_command(&cmd) {
                        // Cancel Neovim's command-line mode without executing `:q!` / `:q` / `:w` in headless Neovim
                        let _ = s.call("nvim_input", vec![Value::from("<C-\\><C-n>")]);
                        let mut st = s.get_state()?;
                        st.ex_command = Some(cmd);
                        return Ok(st);
                    }
                }
            }
        }
    }

    s.call("nvim_input", vec![Value::from(keys.as_str())])?;
    s.get_state()
}

#[tauri::command]
async fn nvim_exec_command(
    command: String,
    state: tauri::State<'_, AppState>,
) -> Result<NvimState, String> {
    let mut s = state.0.lock().map_err(|e| e.to_string())?;
    let trimmed = command.trim().trim_start_matches(':').trim();
    if is_app_ex_command(trimmed) {
        let mut st = s.get_state()?;
        st.ex_command = Some(trimmed.to_string());
        return Ok(st);
    }
    let _ = s.call("nvim_command", vec![Value::from(trimmed)]);
    s.get_state()
}

#[tauri::command]
async fn nvim_paste_text(
    text: String,
    state: tauri::State<'_, AppState>,
) -> Result<NvimState, String> {
    let mut s = state.0.lock().map_err(|e| e.to_string())?;
    if let Ok(Value::Map(map)) = s.call("nvim_get_mode", vec![]) {
        let mut is_select = false;
        for (k, v) in map {
            if k.as_str() == Some("mode") {
                let first = v.as_str().unwrap_or("").as_bytes().first().copied().unwrap_or(b'n');
                is_select = matches!(first, b's' | b'S' | 0x13);
            }
        }
        if is_select {
            let _ = s.call("nvim_input", vec![Value::from("<BS>")]);
        }
    }
    // nvim_paste handles multi-line text cleanly across all modes without mangling newlines
    let _ = s.call(
        "nvim_paste",
        vec![
            Value::from(text.as_str()),
            Value::from(true),  // crlf: false (literal)
            Value::from(-1i64), // phase: -1 (all at once)
        ],
    )?;
    s.get_state()
}

#[tauri::command]
async fn nvim_set_register(
    regname: String,
    lines: Vec<String>,
    regtype: String,
    state: tauri::State<'_, AppState>,
) -> Result<(), String> {
    let mut s = state.0.lock().map_err(|e| e.to_string())?;
    let r_name = if regname.is_empty() { "\"" } else { &regname };
    let val_lines: Vec<Value> = lines.iter().map(|l| Value::from(l.as_str())).collect();
    // Set both the target register and the unnamed register
    let _ = s.call(
        "nvim_call_function",
        vec![
            Value::from("setreg"),
            Value::Array(vec![
                Value::from(r_name),
                Value::Array(val_lines.clone()),
                Value::from(regtype.as_str()),
            ]),
        ],
    );
    if r_name != "\"" {
        let _ = s.call(
            "nvim_call_function",
            vec![
                Value::from("setreg"),
                Value::Array(vec![
                    Value::from("\""),
                    Value::Array(val_lines.clone()),
                    Value::from(regtype.as_str()),
                ]),
            ],
        );
    }
    // Also sync to system clipboard registers '+' and '*'
    for clip in ["+", "*"] {
        let _ = s.call(
            "nvim_call_function",
            vec![
                Value::from("setreg"),
                Value::Array(vec![
                    Value::from(clip),
                    Value::Array(val_lines.clone()),
                    Value::from(regtype.as_str()),
                ]),
            ],
        );
    }
    Ok(())
}

#[tauri::command]
async fn nvim_set_buffer(
    lines: Vec<String>,
    cursor_row: usize,
    cursor_col_char: usize,
    join_undo: Option<bool>,
    state: tauri::State<'_, AppState>,
) -> Result<NvimState, String> {
    let mut s = state.0.lock().map_err(|e| e.to_string())?;
    s.set_buffer_with_cursor(
        &lines,
        cursor_row,
        cursor_col_char,
        join_undo.unwrap_or(false),
    )
}

#[tauri::command]
async fn nvim_switch_tab(
    tab_id: String,
    lines: Vec<String>,
    cursor_row: usize,
    cursor_col_char: usize,
    force_reload: Option<bool>,
    state: tauri::State<'_, AppState>,
) -> Result<NvimState, String> {
    let mut s = state.0.lock().map_err(|e| e.to_string())?;
    s.switch_tab(
        &tab_id,
        &lines,
        cursor_row,
        cursor_col_char,
        force_reload.unwrap_or(false),
    )
}

#[tauri::command]
async fn nvim_close_tab(
    tab_id: String,
    state: tauri::State<'_, AppState>,
) -> Result<(), String> {
    let mut s = state.0.lock().map_err(|e| e.to_string())?;
    s.close_tab(&tab_id)
}

#[tauri::command]
async fn nvim_set_cursor(
    row: usize,
    col_char: usize,
    exit_visual: Option<bool>,
    state: tauri::State<'_, AppState>,
) -> Result<NvimState, String> {
    let mut s = state.0.lock().map_err(|e| e.to_string())?;
    s.set_cursor(row, col_char, exit_visual.unwrap_or(true))
}

#[tauri::command]
async fn nvim_set_visual_selection(
    anchor_row: usize,
    anchor_col_char: usize,
    head_row: usize,
    head_col_char: usize,
    visual_mode: String,
    state: tauri::State<'_, AppState>,
) -> Result<NvimState, String> {
    let mut s = state.0.lock().map_err(|e| e.to_string())?;
    s.set_visual_selection(
        anchor_row,
        anchor_col_char,
        head_row,
        head_col_char,
        &visual_mode,
    )
}

#[tauri::command]
async fn nvim_enter_insert_at(
    row: usize,
    col_char: usize,
    state: tauri::State<'_, AppState>,
) -> Result<NvimState, String> {
    let mut s = state.0.lock().map_err(|e| e.to_string())?;
    s.enter_insert_at(row, col_char)
}

#[tauri::command]
async fn nvim_paste_at_cursor(
    text: String,
    before_cursor: Option<bool>,
    state: tauri::State<'_, AppState>,
) -> Result<NvimState, String> {
    let mut s = state.0.lock().map_err(|e| e.to_string())?;
    s.paste_at_cursor(&text, before_cursor)
}

#[tauri::command]
async fn nvim_set_viewport_lines(
    visible_lines: usize,
    state: tauri::State<'_, AppState>,
) -> Result<usize, String> {
    let mut s = state.0.lock().map_err(|e| e.to_string())?;
    s.set_viewport_lines(visible_lines)
}

#[tauri::command]
async fn nvim_set_topline(
    topline: usize,
    state: tauri::State<'_, AppState>,
) -> Result<NvimState, String> {
    let mut s = state.0.lock().map_err(|e| e.to_string())?;
    s.set_topline(topline)
}

#[tauri::command]
async fn nvim_select_cancel_and_move(
    action: String,
    state: tauri::State<'_, AppState>,
) -> Result<NvimState, String> {
    let mut s = state.0.lock().map_err(|e| e.to_string())?;
    s.select_cancel_and_move(&action)
}

static NEXT_REQ_ID: AtomicU64 = AtomicU64::new(1);

struct PendingRequests(Mutex<HashMap<u64, oneshot::Sender<serde_json::Value>>>);
struct LastReportedState {
    state: Mutex<serde_json::Value>,
    ready: AtomicBool,
    notify: Notify,
}

impl LastReportedState {
    fn new() -> Self {
        Self {
            state: Mutex::new(serde_json::Value::Null),
            ready: AtomicBool::new(false),
            notify: Notify::new(),
        }
    }
}

struct InitialLaunchState {
    entries: Mutex<Vec<CliFileEntry>>,
    launch_cwd: PathBuf,
}

#[derive(Clone, Debug)]
struct WaitTabCompletion {
    content: String,
    aborted: bool,
}

struct WaitManagerInner {
    slots: HashMap<String, (Option<oneshot::Sender<WaitTabCompletion>>, String)>,
    init_tokens: Vec<String>,
    init_results: HashMap<String, WaitTabCompletion>,
    wait_out_path: Option<PathBuf>,
    wait_out_written: bool,
}

struct WaitManager(Mutex<WaitManagerInner>);

impl WaitManager {
    fn new(wait_out_path: Option<PathBuf>) -> Self {
        Self(Mutex::new(WaitManagerInner {
            slots: HashMap::new(),
            init_tokens: Vec::new(),
            init_results: HashMap::new(),
            wait_out_path,
            wait_out_written: false,
        }))
    }

    fn register_token(
        &self,
        token: String,
        fallback_content: String,
        is_init: bool,
    ) -> oneshot::Receiver<WaitTabCompletion> {
        let (tx, rx) = oneshot::channel();
        if let Ok(mut inner) = self.0.lock() {
            if is_init {
                inner.init_tokens.push(token.clone());
            }
            inner
                .slots
                .insert(token, (Some(tx), fallback_content));
        }
        rx
    }

    fn complete_token(&self, token: &str, content: String, aborted: bool) {
        if let Ok(mut inner) = self.0.lock() {
            let completion = WaitTabCompletion {
                content: content.clone(),
                aborted,
            };
            if let Some((mut tx_opt, _)) = inner.slots.remove(token) {
                if let Some(tx) = tx_opt.take() {
                    let _ = tx.send(completion.clone());
                }
            }
            if inner.init_tokens.iter().any(|t| t == token) {
                inner.init_results.insert(token.to_string(), completion);
                Self::maybe_write_init_wait_out(&mut inner);
            }
        }
    }

    fn flush_all(&self, reported: &LastReportedState, aborted: bool) {
        let reported_val = reported
            .state
            .lock()
            .map(|g| g.clone())
            .unwrap_or(serde_json::Value::Null);

        let mut live_by_token: HashMap<String, String> = HashMap::new();
        if let Some(tabs) = reported_val.get("tabs").and_then(|t| t.as_array()) {
            for t in tabs {
                if let (Some(tok), Some(md)) = (
                    t.get("waitToken").and_then(|v| v.as_str()),
                    t.get("rawMarkdown").and_then(|v| v.as_str()),
                ) {
                    live_by_token.insert(tok.to_string(), md.to_string());
                }
            }
        }
        if let Some(active) = reported_val.get("activeTab") {
            if let (Some(tok), Some(md)) = (
                active.get("waitToken").and_then(|v| v.as_str()),
                active.get("rawMarkdown").and_then(|v| v.as_str()),
            ) {
                live_by_token.insert(tok.to_string(), md.to_string());
            }
        }

        if let Ok(mut inner) = self.0.lock() {
            let remaining_keys: Vec<String> = inner.slots.keys().cloned().collect();
            for key in remaining_keys {
                if let Some((mut tx_opt, fallback)) = inner.slots.remove(&key) {
                    let final_content = live_by_token.remove(&key).unwrap_or(fallback);
                    let comp = WaitTabCompletion {
                        content: final_content,
                        aborted,
                    };
                    if let Some(tx) = tx_opt.take() {
                        let _ = tx.send(comp.clone());
                    }
                    if inner.init_tokens.iter().any(|t| t == &key) {
                        inner.init_results.insert(key, comp);
                    }
                }
            }
            Self::maybe_write_init_wait_out(&mut inner);
        }
    }

    fn maybe_write_init_wait_out(inner: &mut WaitManagerInner) {
        if inner.wait_out_written {
            return;
        }
        let Some(ref out_path) = inner.wait_out_path else {
            return;
        };
        if inner.init_tokens.is_empty() {
            return;
        }
        if !inner
            .init_tokens
            .iter()
            .all(|t| inner.init_results.contains_key(t))
        {
            return;
        }

        let mut aborted = false;
        let mut contents = Vec::new();
        for tok in &inner.init_tokens {
            if let Some(res) = inner.init_results.get(tok) {
                if res.aborted {
                    aborted = true;
                }
                contents.push(res.content.clone());
            }
        }

        let payload = WaitResultPayload { aborted, contents };
        if let Ok(json) = serde_json::to_string(&payload) {
            let tmp_path = out_path.with_extension("tmp");
            if std::fs::write(&tmp_path, json).is_ok() {
                let _ = std::fs::rename(&tmp_path, out_path);
                inner.wait_out_written = true;
            }
        }
    }
}

#[tauri::command]
async fn ctl_report_state(
    state_json: serde_json::Value,
    reported: tauri::State<'_, Arc<LastReportedState>>,
) -> Result<(), String> {
    {
        let mut st = reported.state.lock().map_err(|e| e.to_string())?;
        *st = state_json;
    }
    if !reported.ready.swap(true, Ordering::SeqCst) {
        reported.notify.notify_waiters();
    }
    Ok(())
}

#[tauri::command]
async fn ctl_response(
    req_id: u64,
    result: serde_json::Value,
    pending: tauri::State<'_, Arc<PendingRequests>>,
) -> Result<(), String> {
    let mut map = pending.0.lock().map_err(|e| e.to_string())?;
    if let Some(tx) = map.remove(&req_id) {
        let _ = tx.send(result);
    }
    Ok(())
}

#[tauri::command]
async fn app_complete_wait_tab(
    wait_token: String,
    content: String,
    aborted: bool,
    wait_mgr: tauri::State<'_, Arc<WaitManager>>,
) -> Result<(), String> {
    wait_mgr.complete_token(&wait_token, content, aborted);
    Ok(())
}

fn save_dirty_tabs_on_close(reported: &LastReportedState, launch_cwd: &Path) {
    let Ok(mut guard) = reported.state.lock() else {
        return;
    };
    let Some(tabs) = guard.get_mut("tabs").and_then(|t| t.as_array_mut()) else {
        return;
    };
    for tab in tabs.iter_mut() {
        let dirty = tab.get("dirty").and_then(|v| v.as_bool()).unwrap_or(false);
        let readonly = tab.get("readonly").and_then(|v| v.as_bool()).unwrap_or(false);
        let is_stdin = tab.get("isStdin").and_then(|v| v.as_bool()).unwrap_or(false);
        let has_conflict = tab.get("hasConflict").and_then(|v| v.as_bool()).unwrap_or(false);
        let path_opt = tab
            .get("path")
            .and_then(|v| v.as_str())
            .filter(|s| !s.is_empty())
            .map(|s| s.to_string());
        if !dirty || readonly || has_conflict || (is_stdin && path_opt.is_none()) {
            continue;
        }
        let Some(content) = tab
            .get("rawMarkdown")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string())
        else {
            continue;
        };
        let target_path = if let Some(ref p) = path_opt {
            resolve_user_path_with_base(p, launch_cwd)
        } else {
            let title = tab
                .get("title")
                .and_then(|v| v.as_str())
                .unwrap_or("untitled.md");
            find_unique_untitled_path(launch_cwd, title, &[])
        };
        if let Some(parent) = target_path.parent() {
            let _ = std::fs::create_dir_all(parent);
        }
        if std::fs::write(&target_path, &content).is_ok() {
            record_recent_file(&target_path.to_string_lossy());
            if let Some(obj) = tab.as_object_mut() {
                obj.insert("dirty".to_string(), serde_json::Value::Bool(false));
            }
        }
    }
}

#[tauri::command]
async fn app_exit(
    code: i32,
    aborted: Option<bool>,
    app_handle: tauri::AppHandle,
    wait_mgr: tauri::State<'_, Arc<WaitManager>>,
    reported: tauri::State<'_, Arc<LastReportedState>>,
    launch_state: tauri::State<'_, Arc<InitialLaunchState>>,
) -> Result<(), String> {
    let is_aborted = aborted.unwrap_or(code != 0);
    if !is_aborted {
        save_dirty_tabs_on_close(&reported, &launch_state.launch_cwd);
    }
    wait_mgr.flush_all(&reported, is_aborted);
    app_handle.exit(code);
    Ok(())
}

#[tauri::command]
async fn app_install_cli_path() -> Result<String, String> {
    install_cli_symlink()
}

const DEFAULT_CONFIG_TEMPLATE: &str = include_str!("../../config.example.toml");

fn get_config_path() -> std::path::PathBuf {
    let config_dir = std::env::var_os("XDG_CONFIG_HOME")
        .map(std::path::PathBuf::from)
        .or_else(|| {
            std::env::var_os("HOME").map(|h| std::path::PathBuf::from(h).join(".config"))
        })
        .unwrap_or_else(std::env::temp_dir);
    config_dir.join("mdvim").join("config.toml")
}

fn ensure_default_config_file(force: bool) -> Result<(std::path::PathBuf, bool), String> {
    let path = get_config_path();
    if path.exists() && !force {
        return Ok((path, false));
    }
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("Failed to create config dir {:?}: {e}", parent))?;
    }
    std::fs::write(&path, DEFAULT_CONFIG_TEMPLATE)
        .map_err(|e| format!("Failed to write config file {:?}: {e}", path))?;
    Ok((path, true))
}

#[tauri::command]
async fn app_load_config() -> Result<Option<String>, String> {
    let path = get_config_path();
    if !path.exists() {
        let _ = ensure_default_config_file(false);
    }
    if path.exists() {
        std::fs::read_to_string(&path)
            .map(Some)
            .map_err(|e| format!("Failed to read config file {:?}: {e}", path))
    } else {
        Ok(None)
    }
}

#[tauri::command]
async fn app_ensure_config_path() -> Result<String, String> {
    let (path, _) = ensure_default_config_file(false)?;
    Ok(path.to_string_lossy().to_string())
}

#[tauri::command]
async fn app_save_config(content: String) -> Result<String, String> {
    let path = get_config_path();
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    std::fs::write(&path, content)
        .map(|_| path.to_string_lossy().to_string())
        .map_err(|e| format!("Failed to write config file {:?}: {e}", path))
}

fn detect_default_launch_dir() -> std::path::PathBuf {
    let cwd = std::env::current_dir().unwrap_or_else(|_| std::path::PathBuf::from("."));
    // When running via `npm run tauri dev`, Cargo runs inside `src-tauri/`,
    // so step up to the workspace root where the user invoked the command.
    if cwd.file_name().and_then(|n| n.to_str()) == Some("src-tauri") {
        if let Some(parent) = cwd.parent() {
            if parent.join("package.json").exists() {
                return parent.to_path_buf();
            }
        }
    }
    cwd
}

fn resolve_user_path_with_base(raw: &str, base_dir: &Path) -> std::path::PathBuf {
    cli::resolve_path_from_cwd(raw, base_dir)
}

fn file_mtime_ms(path: &std::path::Path) -> u64 {
    std::fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn get_recent_files_path() -> std::path::PathBuf {
    let config_dir = std::env::var_os("XDG_CONFIG_HOME")
        .map(std::path::PathBuf::from)
        .or_else(|| {
            std::env::var_os("HOME").map(|h| std::path::PathBuf::from(h).join(".config"))
        })
        .unwrap_or_else(std::env::temp_dir);
    config_dir.join("mdvim").join("recent.json")
}

fn load_recent_files_list() -> Vec<String> {
    let path = get_recent_files_path();
    if let Ok(raw) = std::fs::read_to_string(&path) {
        if let Ok(list) = serde_json::from_str::<Vec<String>>(&raw) {
            return list;
        }
    }
    Vec::new()
}

fn record_recent_file(file_path: &str) {
    let trimmed = file_path.trim();
    if trimmed.is_empty() {
        return;
    }
    let mut list = load_recent_files_list();
    list.retain(|p| p != trimmed);
    list.insert(0, trimmed.to_string());
    list.truncate(15);
    let path = get_recent_files_path();
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    if let Ok(json) = serde_json::to_string_pretty(&list) {
        let _ = std::fs::write(&path, json);
    }
}

#[tauri::command]
async fn app_get_recent_files() -> Result<Vec<String>, String> {
    Ok(load_recent_files_list())
}

#[derive(Serialize)]
struct ReadFileResult {
    path: String,
    content: String,
    mtime_ms: u64,
}

fn read_text_file_checked(path: &std::path::Path) -> Result<(String, u64), String> {
    if path.exists() {
        if path.is_dir() {
            return Err(format!("ERR_IS_DIRECTORY:{}", path.display()));
        }
        let bytes = std::fs::read(path)
            .map_err(|e| format!("Failed to read file {:?}: {e}", path))?;
        let content = String::from_utf8(bytes)
            .map_err(|_| format!("ERR_BINARY_FILE:{}", path.display()))?;
        if content.contains('\0') {
            return Err(format!("ERR_BINARY_FILE:{}", path.display()));
        }
        Ok((content, file_mtime_ms(path)))
    } else {
        Ok((String::new(), 0))
    }
}

#[tauri::command]
async fn app_read_file(
    path: String,
    launch_state: tauri::State<'_, Arc<InitialLaunchState>>,
) -> Result<ReadFileResult, String> {
    let resolved = resolve_user_path_with_base(&path, &launch_state.launch_cwd);
    let (content, mtime_ms) = read_text_file_checked(&resolved)?;
    let resolved_str = resolved.to_string_lossy().to_string();
    record_recent_file(&resolved_str);
    Ok(ReadFileResult {
        path: resolved_str,
        content,
        mtime_ms,
    })
}

#[tauri::command]
async fn app_check_file_modified(
    path: String,
    known_mtime_ms: u64,
    launch_state: tauri::State<'_, Arc<InitialLaunchState>>,
) -> Result<Option<ReadFileResult>, String> {
    let resolved = resolve_user_path_with_base(&path, &launch_state.launch_cwd);
    if !resolved.exists() {
        return Ok(None);
    }
    let current_mtime = file_mtime_ms(&resolved);
    if current_mtime == 0 || current_mtime == known_mtime_ms {
        return Ok(None);
    }
    let content = std::fs::read_to_string(&resolved)
        .map_err(|e| format!("Failed to read modified file {:?}: {e}", resolved))?;
    Ok(Some(ReadFileResult {
        path: resolved.to_string_lossy().to_string(),
        content,
        mtime_ms: current_mtime,
    }))
}

#[tauri::command]
async fn app_get_cli_files(
    launch_state: tauri::State<'_, Arc<InitialLaunchState>>,
) -> Result<Vec<CliFileEntry>, String> {
    let mut guard = launch_state.entries.lock().map_err(|e| e.to_string())?;
    for entry in guard.iter() {
        if let Some(ref p) = entry.path {
            record_recent_file(p);
        }
    }
    Ok(std::mem::take(&mut *guard))
}

#[tauri::command]
async fn app_write_file(
    path: String,
    content: String,
    launch_state: tauri::State<'_, Arc<InitialLaunchState>>,
) -> Result<String, String> {
    let resolved = resolve_user_path_with_base(&path, &launch_state.launch_cwd);
    if let Some(parent) = resolved.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    std::fs::write(&resolved, content)
        .map(|_| {
            let s = resolved.to_string_lossy().to_string();
            record_recent_file(&s);
            s
        })
        .map_err(|e| format!("Failed to write file {:?}: {e}", resolved))
}

fn find_unique_untitled_path(
    base_dir: &std::path::Path,
    desired_name: &str,
    reserved_names: &[String],
) -> std::path::PathBuf {
    let safe_name = desired_name.replace(['/', '\\'], "_");
    let initial = if safe_name.is_empty() {
        "untitled.md".to_string()
    } else {
        safe_name
    };

    let candidate_path = base_dir.join(&initial);
    if !candidate_path.exists() && !reserved_names.iter().any(|r| r == &initial) {
        return candidate_path;
    }

    let path_obj = std::path::Path::new(&initial);
    let ext = path_obj
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("md");
    let raw_stem = path_obj
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or("untitled");

    let base_stem = if let Some((prefix, suffix)) = raw_stem.rsplit_once('-') {
        if !prefix.is_empty() && !suffix.is_empty() && suffix.chars().all(|c| c.is_ascii_digit()) {
            prefix
        } else {
            raw_stem
        }
    } else {
        raw_stem
    };

    let mut idx = 1u64;
    loop {
        let file_name = if ext.is_empty() {
            format!("{}-{}", base_stem, idx)
        } else {
            format!("{}-{}.{}", base_stem, idx, ext)
        };
        let p = base_dir.join(&file_name);
        if !p.exists() && !reserved_names.iter().any(|r| r == &file_name) {
            return p;
        }
        idx += 1;
    }
}

#[tauri::command]
async fn app_next_untitled_name(
    reserved_names: Vec<String>,
    launch_state: tauri::State<'_, Arc<InitialLaunchState>>,
) -> Result<String, String> {
    let base_dir = &launch_state.launch_cwd;
    let target = find_unique_untitled_path(base_dir, "untitled.md", &reserved_names);
    Ok(target
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("untitled.md")
        .to_string())
}

#[tauri::command]
async fn app_save_draft(
    name: String,
    content: String,
    launch_state: tauri::State<'_, Arc<InitialLaunchState>>,
) -> Result<String, String> {
    let base_dir = &launch_state.launch_cwd;
    let target = find_unique_untitled_path(base_dir, &name, &[]);
    std::fs::write(&target, content)
        .map(|_| {
            let s = target.to_string_lossy().to_string();
            record_recent_file(&s);
            s
        })
        .map_err(|e| format!("Failed to write draft {:?}: {e}", target))
}

fn get_ipc_socket_path() -> std::path::PathBuf {
    #[cfg(unix)]
    {
        let uid = unsafe { libc::getuid() };
        std::path::PathBuf::from(format!("/tmp/mdvim-{}.sock", uid))
    }
    #[cfg(not(unix))]
    {
        std::env::temp_dir().join("mdvim.sock")
    }
}

fn start_ipc_server(
    app_handle: tauri::AppHandle,
    reported_state: Arc<LastReportedState>,
    pending_requests: Arc<PendingRequests>,
    wait_manager: Arc<WaitManager>,
) -> PathBuf {
    let default_socket = get_ipc_socket_path();
    #[cfg(unix)]
    let socket_path = {
        if default_socket.exists() {
            if std::os::unix::net::UnixStream::connect(&default_socket).is_ok() {
                // Primary instance is active (--new-window case); bind a secondary socket
                let uid = unsafe { libc::getuid() };
                let pid = std::process::id();
                PathBuf::from(format!("/tmp/mdvim-{}-{}.sock", uid, pid))
            } else {
                let _ = std::fs::remove_file(&default_socket);
                default_socket
            }
        } else {
            default_socket
        }
    };
    #[cfg(not(unix))]
    let socket_path = default_socket;

    let bound_socket = socket_path.clone();

    std::thread::spawn(move || {
        let rt = tokio::runtime::Builder::new_current_thread()
            .enable_all()
            .build()
            .expect("Failed to create tokio runtime for IPC");

        rt.block_on(async move {
            use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader as TokioBufReader};
            #[cfg(unix)]
            use tokio::net::UnixListener;

            #[cfg(unix)]
            let listener = match UnixListener::bind(&socket_path) {
                Ok(l) => l,
                Err(e) => {
                    eprintln!("Failed to bind IPC socket {:?}: {e}", socket_path);
                    return;
                }
            };

            #[cfg(unix)]
            loop {
                let (stream, _) = match listener.accept().await {
                    Ok(conn) => conn,
                    Err(e) => {
                        eprintln!("IPC accept error: {e}");
                        continue;
                    }
                };

                let app = app_handle.clone();
                let rep = reported_state.clone();
                let pend = pending_requests.clone();
                let wmgr = wait_manager.clone();

                tokio::spawn(async move {
                    let (reader, mut writer) = stream.into_split();
                    let mut lines = TokioBufReader::new(reader).lines();

                    while let Ok(Some(line)) = lines.next_line().await {
                        let trimmed = line.trim();
                        if trimmed.is_empty() {
                            continue;
                        }

                        let req: serde_json::Value = match serde_json::from_str(trimmed) {
                            Ok(v) => v,
                            Err(e) => {
                                let err_resp = serde_json::json!({
                                    "status": "error",
                                    "message": format!("Invalid JSON: {e}")
                                });
                                let _ = writer.write_all(format!("{err_resp}\n").as_bytes()).await;
                                continue;
                            }
                        };

                        let method = req.get("method").and_then(|m| m.as_str()).unwrap_or("");
                        if method == "ping" {
                            let pong = serde_json::json!({ "status": "ok", "pong": true });
                            let _ = writer.write_all(format!("{pong}\n").as_bytes()).await;
                            continue;
                        }

                        // Wait until frontend has mounted and reported initial state
                        if !rep.ready.load(Ordering::SeqCst) {
                            let _ = tokio::time::timeout(
                                std::time::Duration::from_secs(10),
                                rep.notify.notified(),
                            )
                            .await;
                        }

                        let req_id = NEXT_REQ_ID.fetch_add(1, Ordering::SeqCst);

                        let response = match method {
                            "focus-window" => {
                                use tauri::Manager;
                                if let Some(win) = app.get_webview_window("main") {
                                    let _ = win.unminimize();
                                    let _ = win.show();
                                    let _ = win.set_focus();
                                }
                                serde_json::json!({ "status": "ok" })
                            }
                            "get-state" => {
                                let st = rep
                                    .state
                                    .lock()
                                    .map(|g| g.clone())
                                    .unwrap_or(serde_json::Value::Null);
                                serde_json::json!({ "status": "ok", "state": st })
                            }
                            "open-files" => {
                                use tauri::{Emitter, Manager};
                                if let Some(win) = app.get_webview_window("main") {
                                    let _ = win.unminimize();
                                    let _ = win.show();
                                    let _ = win.set_focus();
                                }

                                let params = req
                                    .get("params")
                                    .cloned()
                                    .unwrap_or(serde_json::Value::Null);
                                let wait = params
                                    .get("wait")
                                    .and_then(|v| v.as_bool())
                                    .unwrap_or(false);
                                let mut entries: Vec<CliFileEntry> = params
                                    .get("entries")
                                    .cloned()
                                    .and_then(|v| serde_json::from_value(v).ok())
                                    .unwrap_or_default();

                                let mut wait_rxs = Vec::new();
                                if wait {
                                    for (idx, entry) in entries.iter_mut().enumerate() {
                                        let tok = format!("ipc-wait-{}-{}", req_id, idx);
                                        entry.wait_token = Some(tok.clone());
                                        let rx = wmgr.register_token(
                                            tok,
                                            entry.content.clone(),
                                            false,
                                        );
                                        wait_rxs.push(rx);
                                    }
                                }

                                for entry in &entries {
                                    if let Some(ref p) = entry.path {
                                        record_recent_file(p);
                                    }
                                }

                                let (tx, rx) = oneshot::channel();
                                if let Ok(mut map) = pend.0.lock() {
                                    map.insert(req_id, tx);
                                }
                                let payload = serde_json::json!({
                                    "id": req_id,
                                    "method": "open-files",
                                    "params": { "entries": entries }
                                });

                                if let Err(e) = app.emit("ctl-request", payload) {
                                    if let Ok(mut map) = pend.0.lock() {
                                        map.remove(&req_id);
                                    }
                                    serde_json::json!({
                                        "status": "error",
                                        "message": format!("Failed to dispatch open-files to frontend: {e}")
                                    })
                                } else {
                                    let ack = tokio::time::timeout(
                                        std::time::Duration::from_secs(5),
                                        rx,
                                    )
                                    .await;
                                    match ack {
                                        Ok(Ok(_)) => {
                                            if !wait {
                                                serde_json::json!({ "status": "ok" })
                                            } else {
                                                let mut aborted = false;
                                                let mut contents = Vec::new();
                                                for wait_rx in wait_rxs {
                                                    if let Ok(comp) = wait_rx.await {
                                                        if comp.aborted {
                                                            aborted = true;
                                                        }
                                                        contents.push(comp.content);
                                                    }
                                                }
                                                serde_json::json!({
                                                    "status": "ok",
                                                    "aborted": aborted,
                                                    "contents": contents
                                                })
                                            }
                                        }
                                        Ok(Err(_)) => serde_json::json!({
                                            "status": "error",
                                            "message": "Channel closed before open-files response"
                                        }),
                                        Err(_) => {
                                            if let Ok(mut map) = pend.0.lock() {
                                                map.remove(&req_id);
                                            }
                                            serde_json::json!({
                                                "status": "error",
                                                "message": "open-files timed out after 5s"
                                            })
                                        }
                                    }
                                }
                            }
                            "exec" | "list-commands" | "insert-text" | "send-keys" => {
                                use tauri::Emitter;
                                let (tx, rx) = oneshot::channel();
                                {
                                    if let Ok(mut map) = pend.0.lock() {
                                        map.insert(req_id, tx);
                                    }
                                }
                                let payload = serde_json::json!({
                                    "id": req_id,
                                    "method": method,
                                    "params": req.get("params").cloned().unwrap_or(serde_json::Value::Null)
                                });
                                if let Err(e) = app.emit("ctl-request", payload) {
                                    if let Ok(mut map) = pend.0.lock() {
                                        map.remove(&req_id);
                                    }
                                    serde_json::json!({ "status": "error", "message": format!("Failed to dispatch to frontend: {e}") })
                                } else {
                                    match tokio::time::timeout(
                                        std::time::Duration::from_secs(5),
                                        rx,
                                    )
                                    .await
                                    {
                                        Ok(Ok(res)) => res,
                                        Ok(Err(_)) => serde_json::json!({ "status": "error", "message": "Channel closed before response" }),
                                        Err(_) => {
                                            if let Ok(mut map) = pend.0.lock() {
                                                map.remove(&req_id);
                                            }
                                            serde_json::json!({ "status": "error", "message": "Request timed out after 5s" })
                                        }
                                    }
                                }
                            }
                            _ => {
                                serde_json::json!({
                                    "status": "error",
                                    "message": format!("Unknown IPC method: {method}")
                                })
                            }
                        };

                        let _ = writer.write_all(format!("{response}\n").as_bytes()).await;
                    }
                });
            }
        });
    });

    bound_socket
}

/// Opens an http(s)/mailto URL in the system default handler.
#[tauri::command]
fn app_open_url(url: String) -> Result<(), String> {
    let lower = url.to_ascii_lowercase();
    if !(lower.starts_with("http://")
        || lower.starts_with("https://")
        || lower.starts_with("mailto:"))
    {
        return Err("지원하지 않는 URL 스킴입니다 (http/https/mailto만 허용)".into());
    }
    #[cfg(target_os = "windows")]
    let res = std::process::Command::new("rundll32")
        .args(["url.dll,FileProtocolHandler", &url])
        .spawn();
    #[cfg(target_os = "macos")]
    let res = std::process::Command::new("open").arg(&url).spawn();
    #[cfg(all(unix, not(target_os = "macos")))]
    let res = std::process::Command::new("xdg-open").arg(&url).spawn();
    res.map(|_| ()).map_err(|e| e.to_string())
}

struct ClipboardState(Mutex<Option<arboard::Clipboard>>);

impl ClipboardState {
    fn with_clipboard<T, F>(&self, mut f: F) -> Result<T, arboard::Error>
    where
        F: FnMut(&mut arboard::Clipboard) -> Result<T, arboard::Error>,
    {
        let mut guard = self.0.lock().map_err(|e| arboard::Error::Unknown {
            description: e.to_string(),
        })?;
        if guard.is_none() {
            *guard = Some(arboard::Clipboard::new()?);
        }
        match f(guard.as_mut().unwrap()) {
            Ok(v) => Ok(v),
            Err(arboard::Error::ContentNotAvailable) => Err(arboard::Error::ContentNotAvailable),
            Err(_) => {
                *guard = None;
                *guard = Some(arboard::Clipboard::new()?);
                f(guard.as_mut().unwrap())
            }
        }
    }
}

#[tauri::command]
async fn app_clipboard_read(
    selection: Option<String>,
    state: tauri::State<'_, ClipboardState>,
) -> Result<String, String> {
    let sel = selection.as_deref().unwrap_or("clipboard");

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        use arboard::{GetExtLinux, LinuxClipboardKind};
        if sel == "primary" {
            let primary_res = state.with_clipboard(|cb| {
                cb.get().clipboard(LinuxClipboardKind::Primary).text()
            });
            if let Ok(text) = primary_res {
                if !text.is_empty() {
                    return Ok(text);
                }
            }
        }
        match state.with_clipboard(|cb| {
            cb.get().clipboard(LinuxClipboardKind::Clipboard).text()
        }) {
            Ok(text) => Ok(text),
            Err(arboard::Error::ContentNotAvailable) => Ok(String::new()),
            Err(e) => Err(format!("Clipboard read failed: {e}")),
        }
    }

    #[cfg(not(all(unix, not(target_os = "macos"))))]
    {
        let _ = sel;
        match state.with_clipboard(|cb| cb.get_text()) {
            Ok(text) => Ok(text),
            Err(arboard::Error::ContentNotAvailable) => Ok(String::new()),
            Err(e) => Err(format!("Clipboard read failed: {e}")),
        }
    }
}

#[tauri::command]
async fn app_clipboard_write(
    text: String,
    selection: Option<String>,
    state: tauri::State<'_, ClipboardState>,
) -> Result<(), String> {
    let sel = selection.as_deref().unwrap_or("clipboard");

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        use arboard::{LinuxClipboardKind, SetExtLinux};
        let kind = if sel == "primary" {
            LinuxClipboardKind::Primary
        } else {
            LinuxClipboardKind::Clipboard
        };
        state
            .with_clipboard(|cb| cb.set().clipboard(kind).text(text.clone()))
            .map_err(|e| format!("Clipboard write failed: {e}"))
    }

    #[cfg(not(all(unix, not(target_os = "macos"))))]
    {
        if sel == "primary" {
            return Ok(());
        }
        state
            .with_clipboard(|cb| cb.set_text(text.clone()))
            .map_err(|e| format!("Clipboard write failed: {e}"))
    }
}

#[tauri::command]
fn app_get_platform() -> String {
    std::env::consts::OS.to_string()
}

#[cfg(unix)]
fn is_stdin_piped_or_redirected() -> bool {
    unsafe {
        if libc::isatty(libc::STDIN_FILENO) != 0 {
            return false;
        }
        let mut st: libc::stat = std::mem::zeroed();
        if libc::fstat(libc::STDIN_FILENO, &mut st) != 0 {
            return false;
        }
        let fmt = st.st_mode & libc::S_IFMT;
        fmt == libc::S_IFIFO || fmt == libc::S_IFREG
    }
}

#[cfg(not(unix))]
fn is_stdin_piped_or_redirected() -> bool {
    false
}

#[cfg(unix)]
fn is_stdout_piped_or_redirected() -> bool {
    unsafe {
        if libc::isatty(libc::STDOUT_FILENO) != 0 {
            return false;
        }
        let mut st: libc::stat = std::mem::zeroed();
        if libc::fstat(libc::STDOUT_FILENO, &mut st) != 0 {
            return false;
        }
        let fmt = st.st_mode & libc::S_IFMT;
        fmt == libc::S_IFIFO || fmt == libc::S_IFREG
    }
}

#[cfg(not(unix))]
fn is_stdout_piped_or_redirected() -> bool {
    false
}

#[cfg(unix)]
fn is_terminal_session() -> bool {
    unsafe {
        libc::isatty(libc::STDIN_FILENO) != 0
            || libc::isatty(libc::STDOUT_FILENO) != 0
            || libc::isatty(libc::STDERR_FILENO) != 0
            || std::env::var_os("TERM").is_some()
    }
}

#[cfg(not(unix))]
fn is_terminal_session() -> bool {
    false
}

#[cfg(unix)]
fn send_ipc_sync(method: &str, params: serde_json::Value) -> Result<serde_json::Value, String> {
    use std::os::unix::net::UnixStream;
    let sock_path = get_ipc_socket_path();
    let mut stream = UnixStream::connect(&sock_path).map_err(|e| {
        format!(
            "Cannot connect to mdvim at {:?}: {e}\nMake sure mdvim is running.",
            sock_path
        )
    })?;
    let payload = serde_json::json!({
        "method": method,
        "params": params
    });
    let line = format!("{payload}\n");
    stream
        .write_all(line.as_bytes())
        .map_err(|e| format!("Failed to write to IPC socket: {e}"))?;
    stream
        .flush()
        .map_err(|e| format!("Failed to flush IPC socket: {e}"))?;

    let mut reader = BufReader::new(stream);
    let mut resp_line = String::new();
    reader
        .read_line(&mut resp_line)
        .map_err(|e| format!("Failed to read IPC response: {e}"))?;
    let trimmed = resp_line.trim();
    if trimmed.is_empty() {
        return Err("Empty response from mdvim IPC server".into());
    }
    serde_json::from_str(trimmed).map_err(|e| format!("Invalid JSON response from IPC: {e}"))
}

#[cfg(not(unix))]
fn send_ipc_sync(_method: &str, _params: serde_json::Value) -> Result<serde_json::Value, String> {
    Err("Unix domain socket IPC is only supported on Unix platforms".into())
}

fn build_entries_from_parsed(
    parsed: &cli::ParsedCliArgs,
    stdin_content: Option<String>,
) -> Vec<CliFileEntry> {
    let mut entries = Vec::new();
    let (global_line, jump_last_line, search_pattern) = match &parsed.cursor_target {
        Some(CursorTarget::Line(n)) => (Some(*n), false, None),
        Some(CursorTarget::LastLine) => (None, true, None),
        Some(CursorTarget::Pattern(p)) => (None, false, Some(p.clone())),
        None => (None, false, None),
    };

    for f in &parsed.files {
        if f.path.is_dir() {
            continue;
        }
        let exists = f.path.exists();
        let (content, mtime_ms) = if exists {
            (
                std::fs::read_to_string(&f.path).unwrap_or_default(),
                file_mtime_ms(&f.path),
            )
        } else {
            (String::new(), 0)
        };
        let path_str = f.path.to_string_lossy().to_string();
        let title = f
            .path
            .file_name()
            .and_then(|n| n.to_str())
            .map(|s| s.to_string());

        entries.push(CliFileEntry {
            path: Some(path_str),
            title,
            content,
            mtime_ms,
            exists,
            is_stdin: false,
            readonly: parsed.readonly,
            view_mode: parsed.view_mode.clone(),
            target_line: f.line.or(global_line),
            target_col: f.col,
            jump_last_line,
            search_pattern: search_pattern.clone(),
            commands: parsed.commands.clone(),
            wait_token: None,
        });
    }

    if let Some(stdin_str) = stdin_content {
        entries.push(CliFileEntry {
            path: None,
            title: Some("[stdin]".to_string()),
            content: stdin_str,
            mtime_ms: 0,
            exists: false,
            is_stdin: true,
            readonly: parsed.readonly,
            view_mode: parsed.view_mode.clone(),
            target_line: global_line,
            target_col: None,
            jump_last_line,
            search_pattern,
            commands: parsed.commands.clone(),
            wait_token: None,
        });
    }

    entries
}

fn run_ctl_cli(ctl_args: &[String], caller_cwd: &Path) -> i32 {
    let sub = ctl_args.first().map(|s| s.as_str()).unwrap_or("help");
    match sub {
        "-h" | "--help" | "help" => {
            cli::print_cli_help();
            0
        }
        "ping" => match send_ipc_sync("ping", serde_json::Value::Null) {
            Ok(res) => {
                println!(
                    "{}",
                    serde_json::to_string_pretty(&res).unwrap_or_default()
                );
                0
            }
            Err(e) => {
                eprintln!("Error: {e}");
                1
            }
        },
        "get-state" => match send_ipc_sync("get-state", serde_json::Value::Null) {
            Ok(res) => {
                let st = res.get("state").cloned().unwrap_or(serde_json::Value::Null);
                println!(
                    "{}",
                    serde_json::to_string_pretty(&st).unwrap_or_default()
                );
                0
            }
            Err(e) => {
                eprintln!("Error: {e}");
                1
            }
        },
        "list-commands" => match send_ipc_sync("list-commands", serde_json::Value::Null) {
            Ok(res) => {
                if res.get("status").and_then(|s| s.as_str()) == Some("ok") {
                    let cmds = res
                        .get("commands")
                        .cloned()
                        .unwrap_or(serde_json::Value::Array(vec![]));
                    println!(
                        "{}",
                        serde_json::to_string_pretty(&cmds).unwrap_or_default()
                    );
                    0
                } else {
                    eprintln!(
                        "Error: {}",
                        res.get("message")
                            .and_then(|m| m.as_str())
                            .unwrap_or("Failed to list commands")
                    );
                    1
                }
            }
            Err(e) => {
                eprintln!("Error: {e}");
                1
            }
        },
        "exec" => {
            let Some(cmd_id) = ctl_args.get(1) else {
                eprintln!("Error: command-id required. Usage: mdvim ctl exec <command-id> [args-json]");
                return 1;
            };
            let parsed_args = ctl_args.get(2).map(|raw| {
                serde_json::from_str::<serde_json::Value>(raw)
                    .unwrap_or_else(|_| serde_json::Value::String(raw.clone()))
            });
            let params = serde_json::json!({
                "id": cmd_id,
                "args": parsed_args
            });
            match send_ipc_sync("exec", params) {
                Ok(res) => {
                    if res.get("status").and_then(|s| s.as_str()) == Some("ok") {
                        println!(
                            "{}",
                            serde_json::to_string_pretty(&res).unwrap_or_default()
                        );
                        0
                    } else {
                        eprintln!(
                            "Error executing {}: {}",
                            cmd_id,
                            res.get("message")
                                .and_then(|m| m.as_str())
                                .unwrap_or("Unknown error")
                        );
                        1
                    }
                }
                Err(e) => {
                    eprintln!("Error: {e}");
                    1
                }
            }
        }
        "send-keys" => {
            let keys = ctl_args.iter().skip(1).cloned().collect::<Vec<_>>().join(" ");
            if keys.is_empty() {
                eprintln!("Error: keys required. Usage: mdvim ctl send-keys <keys>");
                return 1;
            }
            match send_ipc_sync("send-keys", serde_json::json!({ "keys": keys })) {
                Ok(res) => {
                    println!(
                        "{}",
                        serde_json::to_string_pretty(&res).unwrap_or_default()
                    );
                    0
                }
                Err(e) => {
                    eprintln!("Error: {e}");
                    1
                }
            }
        }
        "insert-text" => {
            let raw = ctl_args.iter().skip(1).cloned().collect::<Vec<_>>().join(" ");
            if raw.is_empty() {
                eprintln!("Error: text required. Usage: mdvim ctl insert-text <text>");
                return 1;
            }
            let text = raw
                .replace("\\r\\n", "\n")
                .replace("\\n", "\n")
                .replace("\\t", "\t");
            match send_ipc_sync("insert-text", serde_json::json!({ "text": text })) {
                Ok(res) => {
                    println!(
                        "{}",
                        serde_json::to_string_pretty(&res).unwrap_or_default()
                    );
                    0
                }
                Err(e) => {
                    eprintln!("Error: {e}");
                    1
                }
            }
        }
        "open" => {
            let sub_parsed = cli::parse_cli_args(&ctl_args[1..], caller_cwd);
            let entries = build_entries_from_parsed(&sub_parsed, None);
            if entries.is_empty() {
                eprintln!("Error: file path required. Usage: mdvim ctl open <file...>");
                return 1;
            }
            match send_ipc_sync(
                "open-files",
                serde_json::json!({ "entries": entries, "wait": sub_parsed.wait }),
            ) {
                Ok(res) => {
                    println!(
                        "{}",
                        serde_json::to_string_pretty(&res).unwrap_or_default()
                    );
                    0
                }
                Err(e) => {
                    eprintln!("Error: {e}");
                    1
                }
            }
        }
        "install-path" => match install_cli_symlink() {
            Ok(msg) => {
                println!("{msg}");
                0
            }
            Err(e) => {
                eprintln!("Error: {e}");
                1
            }
        },
        other => {
            eprintln!("Unknown ctl subcommand: {other}");
            cli::print_cli_help();
            1
        }
    }
}

fn install_cli_symlink() -> Result<String, String> {
    let exe = std::env::current_exe().map_err(|e| format!("Failed to locate executable: {e}"))?;

    #[cfg(unix)]
    {
        let mut candidates: Vec<PathBuf> = Vec::new();

        #[cfg(target_os = "macos")]
        {
            if Path::new("/opt/homebrew/bin").is_dir() {
                candidates.push(PathBuf::from("/opt/homebrew/bin/mdvim"));
            }
            candidates.push(PathBuf::from("/usr/local/bin/mdvim"));
            if let Some(home) = std::env::var_os("HOME") {
                candidates.push(PathBuf::from(home).join(".local/bin/mdvim"));
            }
        }

        #[cfg(not(target_os = "macos"))]
        {
            if let Some(home) = std::env::var_os("HOME") {
                candidates.push(PathBuf::from(home).join(".local/bin/mdvim"));
            }
            candidates.push(PathBuf::from("/usr/local/bin/mdvim"));
        }

        let mut last_err = String::new();
        for link_path in candidates {
            if link_path == exe {
                return Ok(format!(
                    "'mdvim' binary is already installed directly at {:?}",
                    exe
                ));
            }
            if let Some(parent) = link_path.parent() {
                if !parent.exists() && std::fs::create_dir_all(parent).is_err() {
                    continue;
                }
            }
            if link_path.exists() || link_path.symlink_metadata().is_ok() {
                let _ = std::fs::remove_file(&link_path);
            }
            match std::os::unix::fs::symlink(&exe, &link_path) {
                Ok(()) => {
                    let link_dir = link_path
                        .parent()
                        .map(|p| p.to_string_lossy().to_string())
                        .unwrap_or_default();
                    let path_env = std::env::var("PATH").unwrap_or_default();
                    let in_path = path_env.split(':').any(|p| p == link_dir);
                    if in_path {
                        return Ok(format!(
                            "Installed CLI symlink: {} -> {}",
                            link_path.display(),
                            exe.display()
                        ));
                    } else {
                        return Ok(format!(
                            "Installed CLI symlink: {} -> {}\nNote: Add `{}` to your PATH (e.g. `export PATH=\"{}:$PATH\"`).",
                            link_path.display(),
                            exe.display(),
                            link_dir,
                            link_dir
                        ));
                    }
                }
                Err(e) => {
                    last_err = format!("{:?}: {e}", link_path);
                }
            }
        }
        Err(format!("Failed to create mdvim symlink ({last_err})"))
    }

    #[cfg(not(unix))]
    {
        Ok(format!("Executable is located at {}", exe.display()))
    }
}

fn print_stdout_contents(contents: &[String]) {
    let mut out = std::io::stdout().lock();
    for (idx, item) in contents.iter().enumerate() {
        if idx > 0 && !contents[idx - 1].ends_with('\n') {
            let _ = out.write_all(b"\n");
        }
        let _ = out.write_all(item.as_bytes());
    }
    if let Some(last) = contents.last() {
        if !last.ends_with('\n') && !last.is_empty() {
            let _ = out.write_all(b"\n");
        }
    }
    let _ = out.flush();
}

fn main() {
    #[cfg(target_os = "macos")]
    {
        if let Ok(path) = std::env::var("PATH") {
            let mut parts: Vec<&str> = path.split(':').collect();
            let extra = ["/opt/homebrew/bin", "/usr/local/bin"];
            let mut prefix = Vec::new();
            for p in extra {
                if !parts.contains(&p) {
                    prefix.push(p);
                }
            }
            if !prefix.is_empty() {
                prefix.extend(parts);
                std::env::set_var("PATH", prefix.join(":"));
            }
        } else {
            std::env::set_var(
                "PATH",
                "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin",
            );
        }
    }

    let raw_args: Vec<String> = std::env::args().skip(1).collect();
    let caller_cwd = detect_default_launch_dir();
    let parsed = cli::parse_cli_args(&raw_args, &caller_cwd);

    if parsed.help {
        cli::print_cli_help();
        std::process::exit(0);
    }

    if parsed.version {
        println!("mdvim {}", env!("CARGO_PKG_VERSION"));
        std::process::exit(0);
    }

    if parsed.install_path {
        match install_cli_symlink() {
            Ok(msg) => {
                println!("{msg}");
                std::process::exit(0);
            }
            Err(e) => {
                eprintln!("Error: {e}");
                std::process::exit(1);
            }
        }
    }

    if parsed.print_default_config {
        print!("{DEFAULT_CONFIG_TEMPLATE}");
        std::process::exit(0);
    }

    if let Some(force) = parsed.config_init {
        match ensure_default_config_file(force) {
            Ok((path, true)) => {
                if force {
                    println!("Overwrote config file with default template: {}", path.display());
                } else {
                    println!("Created default config file: {}", path.display());
                }
                std::process::exit(0);
            }
            Ok((path, false)) => {
                println!(
                    "Config file already exists: {} (use `mdvim config init --force` to overwrite)",
                    path.display()
                );
                std::process::exit(0);
            }
            Err(e) => {
                eprintln!("Error: {e}");
                std::process::exit(1);
            }
        }
    }

    if let Some(ref ctl_args) = parsed.ctl_args {
        let code = run_ctl_cli(ctl_args, &caller_cwd);
        std::process::exit(code);
    }

    // Check if this process is the spawned GUI child process (`--_gui-launch <spec_path>`)
    let launch_spec: LaunchSpec = if let Some(ref spec_path) = parsed.gui_launch_spec {
        let spec = std::fs::read_to_string(spec_path)
            .ok()
            .and_then(|s| serde_json::from_str::<LaunchSpec>(&s).ok())
            .unwrap_or_default();
        let _ = std::fs::remove_file(spec_path);
        spec
    } else {
        // We are in the primary CLI / launcher entry point
        let auto_stdin =
            !parsed.read_stdin && parsed.files.is_empty() && is_stdin_piped_or_redirected();
        let mut stdin_content: Option<String> = None;
        if parsed.read_stdin || auto_stdin {
            let mut buf = String::new();
            if std::io::stdin().read_to_string(&mut buf).is_ok()
                && (parsed.read_stdin || !buf.is_empty())
            {
                stdin_content = Some(buf);
            }
        }

        let has_stdin = stdin_content.is_some();
        let should_output_stdout =
            parsed.stdout_output || (has_stdin && is_stdout_piped_or_redirected());
        let should_wait = parsed.wait || should_output_stdout;

        let mut entries = build_entries_from_parsed(&parsed, stdin_content);

        // If an existing mdvim instance is running (and `--new-window` was not requested),
        // hand off the request over the IPC socket!
        #[cfg(unix)]
        if !parsed.new_window {
            let sock_path = get_ipc_socket_path();
            if sock_path.exists() && std::os::unix::net::UnixStream::connect(&sock_path).is_ok() {
                if entries.is_empty() && !should_wait {
                    let _ = send_ipc_sync("focus-window", serde_json::Value::Null);
                    std::process::exit(0);
                }

                if entries.is_empty() && should_wait {
                    // `mdvim --wait` with no file arguments: create a blank waited tab
                    entries.push(CliFileEntry {
                        path: None,
                        title: None,
                        content: String::new(),
                        mtime_ms: 0,
                        exists: false,
                        is_stdin: has_stdin,
                        readonly: parsed.readonly,
                        view_mode: parsed.view_mode.clone(),
                        target_line: None,
                        target_col: None,
                        jump_last_line: false,
                        search_pattern: None,
                        commands: parsed.commands.clone(),
                        wait_token: None,
                    });
                }

                match send_ipc_sync(
                    "open-files",
                    serde_json::json!({
                        "entries": entries,
                        "wait": should_wait
                    }),
                ) {
                    Ok(res) => {
                        let aborted = res
                            .get("aborted")
                            .and_then(|v| v.as_bool())
                            .unwrap_or(false);
                        if aborted {
                            std::process::exit(1);
                        }
                        if should_output_stdout {
                            if let Some(arr) = res.get("contents").and_then(|v| v.as_array()) {
                                let texts: Vec<String> = arr
                                    .iter()
                                    .filter_map(|x| x.as_str().map(|s| s.to_string()))
                                    .collect();
                                print_stdout_contents(&texts);
                            }
                        }
                        std::process::exit(0);
                    }
                    Err(_) => {
                        let _ = std::fs::remove_file(&sock_path);
                    }
                }
            } else if sock_path.exists() {
                let _ = std::fs::remove_file(&sock_path);
            }
        }

        // No running instance found (or `--new-window` requested).
        // If invoked from a terminal (and not `cargo run` / `tauri dev`), spawn the GUI child with
        // stdio redirected to /dev/null so GTK/WebKit logs don't pollute the terminal or stdout pipe.
        let in_cargo_dev = std::env::var_os("CARGO").is_some();
        if should_wait || (!in_cargo_dev && is_terminal_session()) {
            if let Ok(exe) = std::env::current_exe() {
                let pid = std::process::id();
                let ts = std::time::SystemTime::now()
                    .duration_since(std::time::UNIX_EPOCH)
                    .map(|d| d.as_nanos())
                    .unwrap_or(0);
                let spec_path =
                    std::env::temp_dir().join(format!("mdvim-launch-{}-{}.json", pid, ts));
                let wait_out_path = if should_wait {
                    Some(std::env::temp_dir().join(format!("mdvim-wait-{}-{}.json", pid, ts)))
                } else {
                    None
                };

                let spec = LaunchSpec {
                    entries: entries.clone(),
                    wait_out_path: wait_out_path.clone(),
                    launch_cwd: Some(caller_cwd.clone()),
                };

                if let Ok(spec_json) = serde_json::to_string(&spec) {
                    if std::fs::write(&spec_path, spec_json).is_ok() {
                        let mut cmd = Command::new(exe);
                        cmd.arg("--_gui-launch")
                            .arg(&spec_path)
                            .stdin(Stdio::null())
                            .stdout(Stdio::null())
                            .stderr(Stdio::null());

                        #[cfg(unix)]
                        if !should_wait {
                            use std::os::unix::process::CommandExt;
                            unsafe {
                                cmd.pre_exec(|| {
                                    libc::setsid();
                                    Ok(())
                                });
                            }
                        }

                        if let Ok(mut child) = cmd.spawn() {
                            if let Some(wait_path) = wait_out_path {
                                loop {
                                    if wait_path.exists() {
                                        break;
                                    }
                                    if let Ok(Some(_status)) = child.try_wait() {
                                        break;
                                    }
                                    std::thread::sleep(std::time::Duration::from_millis(30));
                                }

                                let payload = std::fs::read_to_string(&wait_path)
                                    .ok()
                                    .and_then(|s| serde_json::from_str::<WaitResultPayload>(&s).ok());
                                let _ = std::fs::remove_file(&wait_path);

                                if let Some(p) = payload {
                                    if p.aborted {
                                        std::process::exit(1);
                                    }
                                    if should_output_stdout {
                                        print_stdout_contents(&p.contents);
                                    }
                                }
                                std::process::exit(0);
                            } else {
                                // Wait briefly (up to 1500ms) for the child to bind the IPC socket
                                // so back-to-back CLI commands (`mdvim a.md && mdvim b.md`) connect cleanly.
                                let sock = get_ipc_socket_path();
                                for _ in 0..50 {
                                    #[cfg(unix)]
                                    if std::os::unix::net::UnixStream::connect(&sock).is_ok() {
                                        break;
                                    }
                                    #[cfg(not(unix))]
                                    if sock.exists() {
                                        break;
                                    }
                                    if let Ok(Some(_)) = child.try_wait() {
                                        break;
                                    }
                                    std::thread::sleep(std::time::Duration::from_millis(30));
                                }
                                std::process::exit(0);
                            }
                        }
                    }
                }
            }
        }

        LaunchSpec {
            entries,
            wait_out_path: None,
            launch_cwd: Some(caller_cwd),
        }
    };

    let initial = vec![String::new()];
    let session = NvimSession::new(initial).expect("Failed to start embedded Neovim");

    let reported_state = Arc::new(LastReportedState::new());
    let pending_requests = Arc::new(PendingRequests(Mutex::new(HashMap::new())));
    let wait_manager = Arc::new(WaitManager::new(launch_spec.wait_out_path.clone()));

    let mut init_entries = launch_spec.entries;
    if launch_spec.wait_out_path.is_some() {
        if init_entries.is_empty() {
            init_entries.push(CliFileEntry {
                path: None,
                title: None,
                content: String::new(),
                mtime_ms: 0,
                exists: false,
                is_stdin: false,
                readonly: false,
                view_mode: None,
                target_line: None,
                target_col: None,
                jump_last_line: false,
                search_pattern: None,
                commands: Vec::new(),
                wait_token: None,
            });
        }
        for (idx, entry) in init_entries.iter_mut().enumerate() {
            let tok = format!("init-wait-{}", idx);
            entry.wait_token = Some(tok.clone());
            let _ = wait_manager.register_token(tok, entry.content.clone(), true);
        }
    }

    let launch_cwd = launch_spec
        .launch_cwd
        .unwrap_or_else(detect_default_launch_dir);
    let initial_launch_state = Arc::new(InitialLaunchState {
        entries: Mutex::new(init_entries),
        launch_cwd,
    });

    let rep_for_setup = reported_state.clone();
    let pend_for_setup = pending_requests.clone();
    let wmgr_for_setup = wait_manager.clone();

    let rep_for_win = reported_state.clone();
    let wmgr_for_win = wait_manager.clone();
    let init_for_win = initial_launch_state.clone();

    let rep_for_run = reported_state.clone();
    let wmgr_for_run = wait_manager.clone();
    let init_for_run = initial_launch_state.clone();

    let app = tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_fs::init())
        .manage(AppState(Mutex::new(session)))
        .manage(ClipboardState(Mutex::new(None)))
        .manage(reported_state.clone())
        .manage(pending_requests.clone())
        .manage(wait_manager.clone())
        .manage(initial_launch_state)
        .invoke_handler(tauri::generate_handler![
            nvim_get_state,
            nvim_input,
            nvim_exec_command,
            nvim_paste_text,
            nvim_set_register,
            nvim_set_buffer,
            nvim_switch_tab,
            nvim_close_tab,
            nvim_set_cursor,
            nvim_set_visual_selection,
            nvim_enter_insert_at,
            nvim_paste_at_cursor,
            nvim_set_viewport_lines,
            nvim_set_topline,
            nvim_select_cancel_and_move,
            ctl_report_state,
            ctl_response,
            app_complete_wait_tab,
            app_exit,
            app_install_cli_path,
            app_load_config,
            app_ensure_config_path,
            app_save_config,
            app_read_file,
            app_write_file,
            app_save_draft,
            app_next_untitled_name,
            app_check_file_modified,
            app_get_cli_files,
            app_get_recent_files,
            app_open_url,
            app_clipboard_read,
            app_clipboard_write,
            app_get_platform
        ])
        .setup(move |app| {
            let _bound_socket = start_ipc_server(
                app.handle().clone(),
                rep_for_setup,
                pend_for_setup,
                wmgr_for_setup,
            );
            Ok(())
        })
        .on_window_event(move |window, event| match event {
            tauri::WindowEvent::CloseRequested { .. } => {
                save_dirty_tabs_on_close(&rep_for_win, &init_for_win.launch_cwd);
                wmgr_for_win.flush_all(&rep_for_win, false);
            }
            tauri::WindowEvent::Destroyed => {
                use tauri::Manager;
                save_dirty_tabs_on_close(&rep_for_win, &init_for_win.launch_cwd);
                wmgr_for_win.flush_all(&rep_for_win, false);
                window.app_handle().exit(0);
            }
            _ => {}
        })
        .build(tauri::generate_context!())
        .expect("error while building mdvim");

    app.run(move |_app_handle, event| {
        if matches!(
            event,
            tauri::RunEvent::ExitRequested { .. } | tauri::RunEvent::Exit
        ) {
            save_dirty_tabs_on_close(&rep_for_run, &init_for_run.launch_cwd);
            wmgr_for_run.flush_all(&rep_for_run, false);
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn utf8_column_conversion_helpers() {
        let s = "안녕ab";
        assert_eq!(byte_col_to_char_col(s, 0), 0);
        assert_eq!(byte_col_to_char_col(s, 3), 1);
        assert_eq!(byte_col_to_char_col(s, 4), 1); // mid-codepoint clamps safely down
        assert_eq!(byte_col_to_char_col(s, 6), 2);
        assert_eq!(byte_col_to_char_col(s, 99), 4);

        assert_eq!(char_col_to_byte_col(s, 0, false), 0);
        assert_eq!(char_col_to_byte_col(s, 1, false), 3);
        assert_eq!(char_col_to_byte_col(s, 3, false), 7);
        assert_eq!(char_col_to_byte_col(s, 10, false), 7);
        assert_eq!(char_col_to_byte_col(s, 10, true), 8);
        assert_eq!(char_col_to_byte_col("", 5, true), 0);
    }

    #[test]
    fn visual_mode_detection() {
        assert!(is_visual_mode("v"));
        assert!(is_visual_mode("V"));
        assert!(is_visual_mode("\x16"));
        assert!(!is_visual_mode("n"));
        assert!(!is_visual_mode("i"));
        assert!(!is_visual_mode("c"));
    }

    #[test]
    fn nvim_session_cursor_and_visual_anchor() {
        let mut sess = NvimSession::new(vec![
            "안녕 hello".to_string(),
            "second line".to_string(),
        ])
        .expect("spawn nvim");

        // Normal mode cursor movement with UTF-8
        let st = sess.set_cursor(0, 4, true).unwrap();
        assert_eq!(st.mode, "n");
        assert_eq!(st.cursor_row, 0);
        assert_eq!(st.cursor_col_char, 4);
        assert_eq!(st.visual_anchor, None);

        // Enter Insert mode past end of line and move cursor inside Insert mode
        let st_ins = sess.enter_insert_at(0, 8).unwrap();
        assert!(st_ins.mode.starts_with('i'));
        assert_eq!(st_ins.cursor_col_char, 8);

        let st_ins_moved = sess.set_cursor(1, 3, true).unwrap();
        assert!(st_ins_moved.mode.starts_with('i'));
        assert_eq!(st_ins_moved.cursor_row, 1);
        assert_eq!(st_ins_moved.cursor_col_char, 3);

        // Visual selection sets visual_anchor and head cursor accurately
        let st_vis = sess.set_visual_selection(0, 3, 1, 5, "v").unwrap();
        assert_eq!(st_vis.mode, "v");
        assert_eq!(
            st_vis.visual_anchor,
            Some(VisualAnchor { row: 0, col_char: 3 })
        );
        assert_eq!(st_vis.cursor_row, 1);
        assert_eq!(st_vis.cursor_col_char, 5);

        // Linewise Visual
        let st_line = sess.set_visual_selection(0, 0, 1, 0, "V").unwrap();
        assert_eq!(st_line.mode, "V");
        assert_eq!(st_line.visual_anchor.as_ref().map(|a| a.row), Some(0));
        assert_eq!(st_line.cursor_row, 1);

        // Clicking exits Visual when exit_visual = true
        let st_exit = sess.set_cursor(1, 2, true).unwrap();
        assert_eq!(st_exit.mode, "n");
        assert_eq!(st_exit.visual_anchor, None);
        assert_eq!(st_exit.cursor_col_char, 2);
    }

    #[test]
    fn nvim_session_paste_and_single_undo_join() {
        let mut sess =
            NvimSession::new(vec!["hello world".to_string()]).expect("spawn nvim");

        // Normal mode paste before cursor ('w' at col 6)
        sess.set_cursor(0, 6, true).unwrap();
        let st_norm = sess.paste_at_cursor("**bold** ", Some(true)).unwrap();
        assert_eq!(st_norm.mode, "n");
        assert_eq!(st_norm.lines, vec!["hello **bold** world"]);

        // Simulate reparsePastedLines updating buffer with undojoin
        let st_reparsed = sess
            .set_buffer_with_cursor(&["hello bold world".to_string()], 0, 10, true)
            .unwrap();
        assert_eq!(st_reparsed.lines, vec!["hello bold world"]);

        // Pressing 'u' once must undo both the reparse AND the paste back to original!
        sess.call("nvim_input", vec![Value::from("u")]).unwrap();
        let st_undone = sess.get_state().unwrap();
        assert_eq!(st_undone.lines, vec!["hello world"]);

        // Insert mode paste stays in Insert mode
        sess.enter_insert_at(0, 5).unwrap();
        let st_ins_paste = sess.paste_at_cursor(" dear", Some(true)).unwrap();
        assert!(st_ins_paste.mode.starts_with('i'));
        assert_eq!(st_ins_paste.lines, vec!["hello dear world"]);

        // Visual replacement paste replaces selected range cleanly
        sess.set_visual_selection(0, 6, 0, 9, "v").unwrap();
        let st_vis_paste = sess.paste_at_cursor("my", None).unwrap();
        assert_eq!(st_vis_paste.mode, "n");
        assert_eq!(st_vis_paste.lines, vec!["hello my world"]);
        assert_eq!(st_vis_paste.cursor_col_char, 7);

        // Linewise Visual (V) Select All replacement paste
        sess.set_lines(&["line 1".to_string(), "line 2".to_string()])
            .unwrap();
        sess.set_visual_selection(0, 0, 1, 0, "V").unwrap();
        let st_vline_paste = sess.paste_at_cursor("replaced", None).unwrap();
        assert_eq!(st_vline_paste.mode, "n");
        assert_eq!(st_vline_paste.lines, vec!["replaced"]);
        assert_eq!(st_vline_paste.cursor_col_char, 7);
    }

    fn new_session(lines: &[&str]) -> NvimSession {
        let vec_lines = lines.iter().map(|s| s.to_string()).collect();
        NvimSession::new(vec_lines).expect("nvim --embed should start in test")
    }

    fn set_cursor(sess: &mut NvimSession, row_0: usize, col_char: usize) -> NvimState {
        let lines = sess.last_lines.clone();
        let line = lines.get(row_0).map(|s| s.as_str()).unwrap_or("");
        let byte_col: usize = line.chars().take(col_char).map(|c| c.len_utf8()).sum();
        let _ = sess.call("nvim_input", vec![Value::from("<C-\\><C-n>")]).unwrap();
        let _ = sess
            .call(
                "nvim_win_set_cursor",
                vec![
                    Value::from(0),
                    Value::Array(vec![
                        Value::from((row_0 + 1) as u64),
                        Value::from(byte_col as u64),
                    ]),
                ],
            )
            .unwrap();
        sess.get_state().unwrap()
    }

    fn send_keys(sess: &mut NvimSession, keys: &str) -> NvimState {
        sess.call("nvim_input", vec![Value::from(keys)]).unwrap();
        sess.get_state().unwrap()
    }

    fn paste_text(sess: &mut NvimSession, text: &str) -> NvimState {
        if let Ok(Value::Map(map)) = sess.call("nvim_get_mode", vec![]) {
            let mut is_select = false;
            for (k, v) in map {
                if k.as_str() == Some("mode") {
                    let first = v.as_str().unwrap_or("").as_bytes().first().copied().unwrap_or(b'n');
                    is_select = matches!(first, b's' | b'S' | 0x13);
                }
            }
            if is_select {
                let _ = sess.call("nvim_input", vec![Value::from("<BS>")]).unwrap();
            }
        }
        let _ = sess
            .call(
                "nvim_paste",
                vec![Value::from(text), Value::from(true), Value::from(-1i64)],
            )
            .unwrap();
        sess.get_state().unwrap()
    }

    #[test]
    fn test_home_end_and_word_nav_in_normal_and_insert_modes() {
        let mut sess = new_session(&["    hello world", "second 가나다", "third line"]);

        // Normal mode Home moves to col 0 (even on indented line), End moves to last char
        set_cursor(&mut sess, 0, 7);
        let st = send_keys(&mut sess, "<Home>");
        assert_eq!(st.mode, "n");
        assert_eq!((st.cursor_row, st.cursor_col_char), (0, 0));

        let st = send_keys(&mut sess, "<End>");
        assert_eq!(st.mode, "n");
        assert_eq!((st.cursor_row, st.cursor_col_char), (0, 14));

        // Normal word nav and doc jump
        let st = send_keys(&mut sess, "<C-Left>");
        assert_eq!((st.cursor_row, st.cursor_col_char), (0, 10));
        let st = send_keys(&mut sess, "<Home><C-Right>");
        assert_eq!((st.cursor_row, st.cursor_col_char), (0, 4));
        let st = send_keys(&mut sess, "<C-Right>");
        assert_eq!((st.cursor_row, st.cursor_col_char), (0, 10));
        let st = send_keys(&mut sess, "G$");
        assert_eq!((st.cursor_row, st.cursor_col_char), (2, 9));
        let st = send_keys(&mut sess, "gg0");
        assert_eq!((st.cursor_row, st.cursor_col_char), (0, 0));

        // Insert mode Home/End stay in Insert mode and End goes past EOL
        set_cursor(&mut sess, 1, 3);
        let st = send_keys(&mut sess, "i<Home>");
        assert_eq!(st.mode, "i");
        assert_eq!((st.cursor_row, st.cursor_col_char), (1, 0));

        let st = send_keys(&mut sess, "<End>");
        assert_eq!(st.mode, "i");
        assert_eq!((st.cursor_row, st.cursor_col_char), (1, 10)); // "second 가나다" has 10 chars

        // Insert word nav & doc jump keep Insert mode
        let st = send_keys(&mut sess, "<C-Left>");
        assert_eq!(st.mode, "i");
        assert_eq!((st.cursor_row, st.cursor_col_char), (1, 7));

        let st = send_keys(&mut sess, "<C-Home><Home>");
        assert_eq!(st.mode, "i");
        assert_eq!((st.cursor_row, st.cursor_col_char), (0, 0));

        let st = send_keys(&mut sess, "<C-End><End>");
        assert_eq!(st.mode, "i");
        assert_eq!((st.cursor_row, st.cursor_col_char), (2, 10)); // past-EOL of "third line"
    }

    #[test]
    fn test_shift_tab_and_operator_pending() {
        let mut sess = new_session(&["        indented", "alpha beta gamma"]);

        // Insert Shift+Tab unindents
        set_cursor(&mut sess, 0, 8);
        let st = send_keys(&mut sess, "i<S-Tab>");
        assert_eq!(st.mode, "i");
        assert_eq!(st.lines[0], "indented");

        // Operator-pending d<End> and d<Home>
        set_cursor(&mut sess, 1, 6); // 'beta gamma'
        let st = send_keys(&mut sess, "d<End>");
        assert_eq!(st.mode, "n");
        assert_eq!(st.lines[1], "alpha ");

        set_cursor(&mut sess, 1, 3);
        let st = send_keys(&mut sess, "d<Home>");
        assert_eq!(st.mode, "n");
        assert_eq!(st.lines[1], "ha ");
    }

    #[test]
    fn test_normal_shift_selection_visual_mode_and_rich_actions() {
        let mut sess = new_session(&["hello world", "second line"]);

        // Normal Shift+Right -> Visual mode, inclusive=true
        set_cursor(&mut sess, 0, 0);
        let st = send_keys(&mut sess, "v<Right><Right>");
        assert_eq!(st.mode, "v");
        let sel = st.selection.expect("visual selection expected");
        assert_eq!(sel.kind, "char");
        assert!(!sel.is_select);
        assert!(sel.inclusive);
        assert_eq!((sel.start_row, sel.start_col_char), (0, 0));
        assert_eq!((sel.end_row, sel.end_col_char), (0, 2));

        // Plain <End> in Visual mode must EXTEND selection, never cancel it
        let st = send_keys(&mut sess, "<End>");
        assert_eq!(st.mode, "v");
        let sel = st.selection.expect("visual selection still active");
        assert_eq!((sel.start_row, sel.start_col_char), (0, 0));
        assert_eq!((sel.end_row, sel.end_col_char), (0, 11));

        // Visual <Home> keeps Visual mode active
        let st = send_keys(&mut sess, "<Home>");
        assert_eq!(st.mode, "v");
        let st = send_keys(&mut sess, "v"); // exit back to normal to reset test cleanly
        assert_eq!(st.mode, "n");

        set_cursor(&mut sess, 0, 0);
        let st = send_keys(&mut sess, "v<Right><Right><Right><Right>d");
        assert_eq!(st.mode, "n");
        assert_eq!(st.lines[0], " world");
        assert!(st.last_yank.is_some());

        // Visual <BS>
        set_cursor(&mut sess, 1, 0);
        let st = send_keys(&mut sess, "v<Right><BS>");
        assert_eq!(st.mode, "n");
        assert_eq!(st.lines[1], "cond line");
    }

    #[test]
    fn test_insert_shift_selection_select_mode_and_edit_cancel() {
        let mut sess = new_session(&["가나다라마", "second line", "third line"]);

        // Insert Shift+Left from past-EOL on Korean line
        set_cursor(&mut sess, 0, 5);
        let st = send_keys(&mut sess, "A<S-Left>");
        assert_eq!(st.mode, "s");
        let sel = st.selection.clone().expect("select mode selection");
        assert!(sel.is_select);
        assert!(!sel.inclusive);
        assert_eq!((sel.start_row, sel.start_col_char), (0, 4));
        assert_eq!((sel.end_row, sel.end_col_char), (0, 5));

        // Plain left cancels selection and lands at start (col 4) in Insert mode
        let st = sess.select_cancel_and_move("left").unwrap();
        assert_eq!(st.mode, "i");
        assert!(st.selection.is_none());
        assert_eq!((st.cursor_row, st.cursor_col_char), (0, 4));

        // Insert Shift+Home from EOL selects entire Korean line, then typing ASCII replaces it and stays 'i'
        let st = send_keys(&mut sess, "<End><S-Home>");
        assert_eq!(st.mode, "s");
        let sel = st.selection.clone().expect("select entire line");
        assert_eq!((sel.start_col_char, sel.end_col_char), (0, 5));

        let st = send_keys(&mut sess, "abc");
        assert_eq!(st.mode, "i");
        assert_eq!(st.lines[0], "abc");

        // Insert Shift+End selects from col 0 to EOL, then Hangul paste replaces and stays 'i'
        let st = send_keys(&mut sess, "<Home><S-End>");
        assert_eq!(st.mode, "s");
        let st = paste_text(&mut sess, "한글");
        assert_eq!(st.mode, "i");
        assert_eq!(st.lines[0], "한글");
        assert_eq!(st.lines[1], "second line");

        // Select right-cancel from forward selection lands at end (past-EOL)
        let st = send_keys(&mut sess, "<Home><S-End>");
        assert_eq!(st.mode, "s");
        let st = sess.select_cancel_and_move("right").unwrap();
        assert_eq!(st.mode, "i");
        assert_eq!((st.cursor_row, st.cursor_col_char), (0, 2));

        // Select + <BS> deletes selection and keeps Insert mode
        let st = send_keys(&mut sess, "<S-Home><BS>");
        assert_eq!(st.mode, "i");
        assert_eq!(st.lines[0], "");

        // Select + <Del> deletes selection and keeps Insert mode
        set_cursor(&mut sess, 1, 0);
        let st = send_keys(&mut sess, "i<S-End><Del>");
        assert_eq!(st.mode, "i");
        assert_eq!(st.lines[1], "");

        // Multi-line Select via <C-S-Home><S-Home> and <C-S-End><S-End>
        set_cursor(&mut sess, 2, 5);
        let st = send_keys(&mut sess, "i<C-S-Home><S-Home>");
        assert_eq!(st.mode, "s");
        let sel = st.selection.clone().expect("docStart select");
        assert_eq!((sel.start_row, sel.start_col_char), (0, 0));
        assert_eq!((sel.end_row, sel.end_col_char), (2, 5));

        let st = sess.select_cancel_and_move("docStart").unwrap();
        assert_eq!(st.mode, "i");
        assert_eq!((st.cursor_row, st.cursor_col_char), (0, 0));

        let st = send_keys(&mut sess, "<C-S-End><S-End>");
        assert_eq!(st.mode, "s");
        let sel = st.selection.clone().expect("docEnd select");
        assert_eq!((sel.start_row, sel.start_col_char), (0, 0));
        assert_eq!((sel.end_row, sel.end_col_char), (2, 10));

        // Esc exits Select mode to Normal mode and restores inclusive selection
        let st = send_keys(&mut sess, "<Esc>");
        assert_eq!(st.mode, "n");
        assert!(st.selection.is_none());
        let sel_opt = sess.call("nvim_eval", vec![Value::from("&selection")]).unwrap();
        assert_eq!(sel_opt.as_str(), Some("inclusive"));

        // Direct Insert -> <S-Right> -> <Esc> also exits cleanly to Normal mode
        set_cursor(&mut sess, 2, 0);
        let st = send_keys(&mut sess, "i<S-Right>");
        assert_eq!(st.mode, "s");
        let st = send_keys(&mut sess, "<Esc>");
        assert_eq!(st.mode, "n");
        let sel_opt = sess.call("nvim_eval", vec![Value::from("&selection")]).unwrap();
        assert_eq!(sel_opt.as_str(), Some("inclusive"));

        // Insert Shift+PageDown then Shift+PageUp selects down and back in Select mode
        set_cursor(&mut sess, 0, 0);
        let st = send_keys(&mut sess, "i<S-Down><Cmd>call MdvimPageMoveFromAnchor(1)<CR>");
        assert_eq!(st.mode, "s");
        assert_eq!(st.cursor_row, 2);
        let st = send_keys(&mut sess, "<S-PageUp>");
        assert_eq!(st.mode, "s");
        assert_eq!(st.cursor_row, 0);
    }

    #[test]
    fn test_viewport_lines_sync_changes_page_jumps() {
        let lines: Vec<String> = (0..80).map(|i| format!("line {}", i)).collect();
        let mut sess = NvimSession::new(lines).unwrap();

        sess.set_viewport_lines(10).unwrap();
        set_cursor(&mut sess, 0, 0);
        let st_small = send_keys(&mut sess, "<PageDown>");
        let jump_small = st_small.cursor_row;
        assert_eq!(jump_small, 8);
        let st_small_up = send_keys(&mut sess, "<PageUp>");
        assert_eq!(st_small_up.cursor_row, 0);

        sess.set_viewport_lines(28).unwrap();
        set_cursor(&mut sess, 0, 0);
        let st_large = send_keys(&mut sess, "<PageDown>");
        let jump_large = st_large.cursor_row;
        assert_eq!(jump_large, 26);
        assert!(jump_large > jump_small * 2);

        let st_back_pg = send_keys(&mut sess, "<PageUp>");
        assert_eq!(st_back_pg.cursor_row, 0);

        // Ctrl+F / Ctrl+B / Ctrl+D / Ctrl+U also follow synced viewport symmetrically
        let st_fwd = send_keys(&mut sess, "<C-f>");
        assert_eq!(st_fwd.cursor_row, 26);
        let st_back = send_keys(&mut sess, "<C-b>");
        assert_eq!(st_back.cursor_row, 0);
        let st_half = send_keys(&mut sess, "<C-d>");
        assert!((12..=15).contains(&st_half.cursor_row));
        let st_half_up = send_keys(&mut sess, "<C-u>");
        assert_eq!(st_half_up.cursor_row, 0);

        // Insert mode PageDown / PageUp preserves Insert mode
        set_cursor(&mut sess, 0, 0);
        let st_ins = send_keys(&mut sess, "i<PageDown>");
        assert_eq!(st_ins.mode, "i");
        assert_eq!(st_ins.cursor_row, jump_large);
        let st_ins_up = send_keys(&mut sess, "<PageUp>");
        assert_eq!(st_ins_up.mode, "i");
        assert_eq!(st_ins_up.cursor_row, 0);

        // Operator-pending d<PageDown> deletes one page of lines cleanly
        set_cursor(&mut sess, 0, 0);
        let st_op = send_keys(&mut sess, "d<PageDown>");
        assert_eq!(st_op.mode, "n");
        assert_eq!(st_op.lines.len(), 80 - jump_large);
        assert_eq!(st_op.lines[0], "line 26");
    }

    #[test]
    fn test_cmdline_home_end_and_set_buffer_preserves_insert() {
        let mut sess = new_session(&["first", "second"]);

        let st = send_keys(&mut sess, ":echo '한글'");
        assert_eq!(st.mode, "c");
        assert_eq!(st.cmdpos_char, 9);

        let st = send_keys(&mut sess, "<Home>");
        assert_eq!(st.mode, "c");
        assert_eq!(st.cmdpos_char, 0);

        let st = send_keys(&mut sess, "<End>");
        assert_eq!(st.mode, "c");
        assert_eq!(st.cmdpos_char, 9);

        let _ = send_keys(&mut sess, "<Esc>");

        // Updating buffer lines while in Insert mode keeps Insert mode intact
        set_cursor(&mut sess, 1, 0);
        let st = send_keys(&mut sess, "i");
        assert_eq!(st.mode, "i");
        sess.set_lines(&["UPDATED".to_string(), "second".to_string()]).unwrap();
        let _ = sess
            .call(
                "nvim_win_set_cursor",
                vec![Value::from(0), Value::Array(vec![Value::from(2u64), Value::from(3u64)])],
            )
            .unwrap();
        let st = sess.get_state().unwrap();
        assert_eq!(st.mode, "i");
        assert_eq!((st.cursor_row, st.cursor_col_char), (1, 3));
    }

    #[test]
    fn test_per_tab_buffers_and_undo_reset_on_load() {
        let mut sess = NvimSession::new(vec![String::new()]).expect("spawn nvim");

        // 1. Freshly loaded file: pressing 'u' immediately must NOT clear the content
        let st_a = sess
            .switch_tab(
                "tab-a",
                &["# Title A".to_string(), "body line A".to_string()],
                0,
                0,
                false,
            )
            .unwrap();
        assert_eq!(st_a.lines, vec!["# Title A", "body line A"]);

        let st_a_u = send_keys(&mut sess, "u");
        assert_eq!(st_a_u.lines, vec!["# Title A", "body line A"]);

        // 2. Edit tab-a, undo once -> returns to loaded content; undo again -> stays at loaded content
        let st_a_ed = send_keys(&mut sess, "dd");
        assert_eq!(st_a_ed.lines, vec!["body line A"]);

        let st_a_undo1 = send_keys(&mut sess, "u");
        assert_eq!(st_a_undo1.lines, vec!["# Title A", "body line A"]);

        let st_a_undo2 = send_keys(&mut sess, "u");
        assert_eq!(st_a_undo2.lines, vec!["# Title A", "body line A"]);

        // Make another edit on tab-a before switching away
        let st_a_ed2 = send_keys(&mut sess, "oextra line<Esc>");
        assert_eq!(st_a_ed2.lines, vec!["# Title A", "extra line", "body line A"]);

        // 3. Open tab-b: pressing 'u' must NOT revert to tab-a or empty
        let st_b = sess
            .switch_tab("tab-b", &["tab B line 1".to_string()], 0, 0, false)
            .unwrap();
        assert_eq!(st_b.lines, vec!["tab B line 1"]);

        let st_b_u = send_keys(&mut sess, "u");
        assert_eq!(st_b_u.lines, vec!["tab B line 1"]);

        // Edit tab-b
        let st_b_ed = send_keys(&mut sess, "A edited<Esc>");
        assert_eq!(st_b_ed.lines, vec!["tab B line 1 edited"]);

        // 4. Switch back to tab-a: preserves edited content AND its independent undo history
        let st_a_back = sess
            .switch_tab(
                "tab-a",
                &["# Title A".to_string(), "extra line".to_string(), "body line A".to_string()],
                0,
                0,
                false,
            )
            .unwrap();
        assert_eq!(st_a_back.lines, vec!["# Title A", "extra line", "body line A"]);

        let st_a_back_u = send_keys(&mut sess, "u");
        assert_eq!(st_a_back_u.lines, vec!["# Title A", "body line A"]);

        let st_a_back_u2 = send_keys(&mut sess, "u");
        assert_eq!(st_a_back_u2.lines, vec!["# Title A", "body line A"]);

        // 5. Switch back to tab-b and verify its edit & undo are also preserved independently
        let st_b_back = sess
            .switch_tab("tab-b", &["ignored".to_string()], 0, 0, false)
            .unwrap();
        assert_eq!(st_b_back.lines, vec!["tab B line 1 edited"]);

        let st_b_back_u = send_keys(&mut sess, "u");
        assert_eq!(st_b_back_u.lines, vec!["tab B line 1"]);

        // 6. Force reload replaces content and clears undo history
        let st_b_reloaded = sess
            .switch_tab("tab-b", &["reloaded from disk".to_string()], 0, 0, true)
            .unwrap();
        assert_eq!(st_b_reloaded.lines, vec!["reloaded from disk"]);

        let st_b_reloaded_u = send_keys(&mut sess, "u");
        assert_eq!(st_b_reloaded_u.lines, vec!["reloaded from disk"]);

        // 7. Close tab-a without disrupting active tab-b
        sess.close_tab("tab-a").unwrap();
        assert!(!sess.tab_buffers.contains_key("tab-a"));
        let st_b_after_close = sess.get_state().unwrap();
        assert_eq!(st_b_after_close.lines, vec!["reloaded from disk"]);
    }

    #[test]
    fn test_viewport_topline_scrolling() {
        let lines: Vec<String> = (1..=40).map(|i| format!("line {}", i)).collect();
        let mut sess = NvimSession::new(lines).unwrap();
        sess.set_viewport_lines(10).unwrap();

        let st0 = set_cursor(&mut sess, 5, 0);
        assert_eq!(st0.topline, 0);
        assert_eq!(st0.cursor_row, 5);

        // <C-e> scrolls viewport down by 1 line while keeping cursor row unchanged
        let st1 = send_keys(&mut sess, "<C-e>");
        assert_eq!(st1.topline, 1);
        assert_eq!(st1.cursor_row, 5);

        // 3<C-e> scrolls viewport down by 3 lines while keeping cursor row unchanged
        let st2 = send_keys(&mut sess, "3<C-e>");
        assert_eq!(st2.topline, 4);
        assert_eq!(st2.cursor_row, 5);

        // <C-e> past cursor pushes cursor down with viewport
        let st3 = send_keys(&mut sess, "3<C-e>");
        assert_eq!(st3.topline, 7);
        assert!(st3.cursor_row >= 7);

        // <C-y> scrolls viewport back up by 1 line
        let st4 = send_keys(&mut sess, "<C-y>");
        assert_eq!(st4.topline, 6);

        // zt puts cursor line at top of viewport
        let st5 = set_cursor(&mut sess, 15, 0);
        assert_eq!(st5.cursor_row, 15);
        let st6 = send_keys(&mut sess, "zt");
        assert_eq!(st6.topline, 15);
        assert_eq!(st6.cursor_row, 15);

        // set_topline syncs Neovim viewport top row and returns updated state
        let st7 = sess.set_topline(20).unwrap();
        assert_eq!(st7.topline, 20);
        assert_eq!(st7.cursor_row, 20);
        let st8 = send_keys(&mut sess, "<C-e>");
        assert_eq!(st8.topline, 21);
    }

    #[test]
    fn test_read_text_file_checked_validation() {
        let unique = format!(
            "mdvim_read_check_{}_{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        let temp_dir = std::env::temp_dir().join(unique);
        std::fs::create_dir_all(&temp_dir).unwrap();

        // 1. Directory is rejected with ERR_IS_DIRECTORY:
        let dir_err = read_text_file_checked(&temp_dir).unwrap_err();
        assert!(
            dir_err.starts_with("ERR_IS_DIRECTORY:"),
            "expected ERR_IS_DIRECTORY, got: {dir_err}"
        );

        // 2. Non-UTF8 binary file is rejected with ERR_BINARY_FILE:
        let bin_path = temp_dir.join("sample.png");
        std::fs::write(&bin_path, [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0xFF]).unwrap();
        let bin_err = read_text_file_checked(&bin_path).unwrap_err();
        assert!(
            bin_err.starts_with("ERR_BINARY_FILE:"),
            "expected ERR_BINARY_FILE for invalid UTF-8, got: {bin_err}"
        );

        // 3. UTF-8 file containing NUL byte is rejected with ERR_BINARY_FILE:
        let nul_path = temp_dir.join("nul.bin");
        std::fs::write(&nul_path, b"hello\0world").unwrap();
        let nul_err = read_text_file_checked(&nul_path).unwrap_err();
        assert!(
            nul_err.starts_with("ERR_BINARY_FILE:"),
            "expected ERR_BINARY_FILE for NUL byte, got: {nul_err}"
        );

        // 4. Valid UTF-8 text file reads normally
        let txt_path = temp_dir.join("note.md");
        std::fs::write(&txt_path, "# Hello\n한글 테스트\n").unwrap();
        let (content, mtime) = read_text_file_checked(&txt_path).unwrap();
        assert_eq!(content, "# Hello\n한글 테스트\n");
        assert!(mtime > 0);

        // 5. Non-existent path returns empty content and mtime 0
        let missing_path = temp_dir.join("new.md");
        let (missing_content, missing_mtime) = read_text_file_checked(&missing_path).unwrap();
        assert_eq!(missing_content, "");
        assert_eq!(missing_mtime, 0);

        let _ = std::fs::remove_dir_all(&temp_dir);
    }
}

