#![forbid(unsafe_code)]

use std::collections::HashMap;
use std::env;
use std::fs;
use std::io::{self, BufRead, BufReader, Read, Write};
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

const MAC_SOUND_PORT: u16 = 47123;
const CONNECT_TIMEOUT: Duration = Duration::from_millis(250);
const IO_TIMEOUT: Duration = Duration::from_millis(300);

fn valid_slug(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 48
        && s.bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
}

fn home_dir() -> PathBuf {
    env::var_os("HOME")
        .map(PathBuf::from)
        .unwrap_or_else(|| PathBuf::from("/tmp"))
}

fn now_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map_or(0, |d| d.as_millis() as u64)
}

fn sanitize_key(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len().min(64));
    for ch in raw.chars().take(64) {
        if ch.is_ascii_alphanumeric() || matches!(ch, '_' | '.' | '-') {
            out.push(ch);
        } else {
            out.push('_');
        }
    }
    if out.is_empty() {
        "default".to_owned()
    } else {
        out
    }
}

fn fnv1a_64(bytes: &[u8]) -> u64 {
    let mut h = 0xcbf29ce484222325u64;
    for &b in bytes {
        h ^= u64::from(b);
        h = h.wrapping_mul(0x100000001b3);
    }
    h
}

fn send_socket_command(stream: &mut (impl Read + Write), name: &str) -> bool {
    if stream.write_all(format!("{name}\n").as_bytes()).is_err() {
        return false;
    }
    let _ = stream.flush();
    let mut reader = BufReader::new(stream);
    let mut reply = String::new();
    reader.read_line(&mut reply).is_ok() && reply.trim() == "ok"
}

#[cfg(target_os = "macos")]
fn try_macos_unix_socket(name: &str) -> bool {
    use std::os::unix::net::UnixStream;
    let sock = home_dir().join(".cache/agent-sounds/sock");
    let Ok(mut stream) = UnixStream::connect(&sock) else {
        return false;
    };
    let _ = stream.set_read_timeout(Some(IO_TIMEOUT));
    let _ = stream.set_write_timeout(Some(IO_TIMEOUT));
    send_socket_command(&mut stream, name)
}

fn try_tcp_sound_daemon(name: &str) -> bool {
    let addr = SocketAddr::from(([127, 0, 0, 1], MAC_SOUND_PORT));
    let Ok(mut stream) = TcpStream::connect_timeout(&addr, CONNECT_TIMEOUT) else {
        return false;
    };
    let _ = stream.set_nodelay(true);
    let _ = stream.set_read_timeout(Some(IO_TIMEOUT));
    let _ = stream.set_write_timeout(Some(IO_TIMEOUT));
    send_socket_command(&mut stream, name)
}

fn play_sound(name: &str, detach_fallback: bool) -> bool {
    if !valid_slug(name) {
        return false;
    }
    let home = home_dir();
    let custom = home.join(format!(".local/share/agent-sounds/{name}.mp3"));

    #[cfg(target_os = "macos")]
    {
        if try_macos_unix_socket(name) || try_tcp_sound_daemon(name) {
            return true;
        }
        let builtin = PathBuf::from(format!("/System/Library/Sounds/{name}.aiff"));
        let (target, vol) = if custom.is_file() {
            (custom, "1.0")
        } else if builtin.is_file() {
            (builtin, "1.8")
        } else {
            return false;
        };
        let mut cmd = Command::new("/usr/bin/afplay");
        cmd.args(["-v", vol])
            .arg(&target)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null());
        if detach_fallback {
            cmd.spawn().is_ok()
        } else {
            cmd.status().is_ok_and(|s| s.success())
        }
    }

    #[cfg(not(target_os = "macos"))]
    {
        let _ = detach_fallback;
        if try_tcp_sound_daemon(name) {
            return true;
        }
        let is_ssh = env::var_os("SSH_CONNECTION").is_some() || env::var_os("SSH_TTY").is_some();
        let has_remote_audio =
            env::var_os("PULSE_SERVER").is_some() || env::var_os("PIPEWIRE_REMOTE").is_some();
        if is_ssh && !has_remote_audio {
            return false;
        }
        if custom.is_file() {
            for prog in ["paplay", "pw-play"] {
                if Command::new(prog)
                    .arg(&custom)
                    .stdin(Stdio::null())
                    .stdout(Stdio::null())
                    .stderr(Stdio::null())
                    .status()
                    .is_ok_and(|s| s.success())
                {
                    return true;
                }
            }
        }
        false
    }
}

#[cfg(not(target_os = "macos"))]
fn ring_terminal_bell() {
    if let Ok(mut tty) = fs::OpenOptions::new().write(true).open("/dev/tty") {
        let _ = tty.write_all(b"\x07");
    }
}

#[derive(Clone, Debug)]
enum JsonVal {
    Null,
    Bool(bool),
    Num(f64),
    Str(String),
    Arr,
    Obj(HashMap<String, JsonVal>),
}

impl JsonVal {
    fn as_str(&self) -> Option<&str> {
        match self {
            Self::Str(s) => Some(s.as_str()),
            _ => None,
        }
    }

    fn as_bool(&self) -> Option<bool> {
        match self {
            Self::Bool(b) => Some(*b),
            _ => None,
        }
    }

    fn as_u64(&self) -> Option<u64> {
        match self {
            Self::Num(n) if *n >= 0.0 => Some(*n as u64),
            _ => None,
        }
    }

    fn is_truthy(&self) -> bool {
        !matches!(self, Self::Null | Self::Bool(false))
    }

    fn to_flat_string(&self) -> String {
        let raw = match self {
            Self::Null => String::new(),
            Self::Bool(b) => b.to_string(),
            Self::Num(n) => {
                if n.fract() == 0.0 && *n >= (i64::MIN as f64) && *n <= (i64::MAX as f64) {
                    (*n as i64).to_string()
                } else {
                    n.to_string()
                }
            }
            Self::Str(s) => s.clone(),
            Self::Arr | Self::Obj(_) => String::new(),
        };
        raw.replace(['\r', '\n'], " ")
    }
}

struct JsonParser<'a> {
    bytes: &'a [u8],
    pos: usize,
}

impl<'a> JsonParser<'a> {
    fn new(input: &'a str) -> Self {
        Self {
            bytes: input.as_bytes(),
            pos: 0,
        }
    }

    fn skip_ws(&mut self) {
        while self.pos < self.bytes.len() && matches!(self.bytes[self.pos], b' ' | b'\t' | b'\r' | b'\n') {
            self.pos += 1;
        }
    }

    fn parse_value(&mut self) -> Option<JsonVal> {
        self.skip_ws();
        let &b = self.bytes.get(self.pos)?;
        match b {
            b'"' => self.parse_string().map(JsonVal::Str),
            b'{' => self.parse_object(),
            b'[' => self.parse_array(),
            b't' if self.bytes[self.pos..].starts_with(b"true") => {
                self.pos += 4;
                Some(JsonVal::Bool(true))
            }
            b'f' if self.bytes[self.pos..].starts_with(b"false") => {
                self.pos += 5;
                Some(JsonVal::Bool(false))
            }
            b'n' if self.bytes[self.pos..].starts_with(b"null") => {
                self.pos += 4;
                Some(JsonVal::Null)
            }
            b'-' | b'0'..=b'9' => self.parse_number(),
            _ => None,
        }
    }

    fn parse_hex4(&mut self) -> Option<u16> {
        if self.pos + 4 > self.bytes.len() {
            return None;
        }
        let s = std::str::from_utf8(&self.bytes[self.pos..self.pos + 4]).ok()?;
        self.pos += 4;
        u16::from_str_radix(s, 16).ok()
    }

    fn parse_string(&mut self) -> Option<String> {
        if *self.bytes.get(self.pos)? != b'"' {
            return None;
        }
        self.pos += 1;
        let mut out = String::new();
        while self.pos < self.bytes.len() {
            let b = self.bytes[self.pos];
            if b == b'"' {
                self.pos += 1;
                return Some(out);
            }
            if b == b'\\' {
                self.pos += 1;
                let esc = *self.bytes.get(self.pos)?;
                self.pos += 1;
                match esc {
                    b'"' => out.push('"'),
                    b'\\' => out.push('\\'),
                    b'/' => out.push('/'),
                    b'b' => out.push('\x08'),
                    b'f' => out.push('\x0c'),
                    b'n' => out.push('\n'),
                    b'r' => out.push('\r'),
                    b't' => out.push('\t'),
                    b'u' => {
                        let code = self.parse_hex4()?;
                        if (0xD800..=0xDBFF).contains(&code)
                            && self.bytes.get(self.pos..self.pos + 2) == Some(b"\\u")
                        {
                            self.pos += 2;
                            let low = self.parse_hex4()?;
                            let combined =
                                0x10000 + (((u32::from(code) - 0xD800) << 10) | (u32::from(low) - 0xDC00));
                            if let Some(ch) = char::from_u32(combined) {
                                out.push(ch);
                            }
                        } else if let Some(ch) = char::from_u32(u32::from(code)) {
                            out.push(ch);
                        }
                    }
                    _ => return None,
                }
            } else {
                let rest = std::str::from_utf8(&self.bytes[self.pos..]).ok()?;
                let ch = rest.chars().next()?;
                out.push(ch);
                self.pos += ch.len_utf8();
            }
        }
        None
    }

    fn parse_number(&mut self) -> Option<JsonVal> {
        let start = self.pos;
        if self.bytes.get(self.pos) == Some(&b'-') {
            self.pos += 1;
        }
        while self.pos < self.bytes.len()
            && matches!(self.bytes[self.pos], b'0'..=b'9' | b'.' | b'e' | b'E' | b'+' | b'-')
        {
            self.pos += 1;
        }
        let s = std::str::from_utf8(&self.bytes[start..self.pos]).ok()?;
        s.parse::<f64>().ok().map(JsonVal::Num)
    }

    fn parse_array(&mut self) -> Option<JsonVal> {
        self.pos += 1;
        loop {
            self.skip_ws();
            if *self.bytes.get(self.pos)? == b']' {
                self.pos += 1;
                return Some(JsonVal::Arr);
            }
            let _ = self.parse_value()?;
            self.skip_ws();
            match *self.bytes.get(self.pos)? {
                b',' => self.pos += 1,
                b']' => {
                    self.pos += 1;
                    return Some(JsonVal::Arr);
                }
                _ => return None,
            }
        }
    }

    fn parse_object(&mut self) -> Option<JsonVal> {
        self.pos += 1;
        let mut map = HashMap::new();
        loop {
            self.skip_ws();
            if *self.bytes.get(self.pos)? == b'}' {
                self.pos += 1;
                return Some(JsonVal::Obj(map));
            }
            let key = self.parse_string()?;
            self.skip_ws();
            if *self.bytes.get(self.pos)? != b':' {
                return None;
            }
            self.pos += 1;
            let val = self.parse_value()?;
            map.insert(key, val);
            self.skip_ws();
            match *self.bytes.get(self.pos)? {
                b',' => self.pos += 1,
                b'}' => {
                    self.pos += 1;
                    return Some(JsonVal::Obj(map));
                }
                _ => return None,
            }
        }
    }
}

fn first_truthy<'a>(obj: &'a HashMap<String, JsonVal>, keys: &[&str]) -> Option<&'a JsonVal> {
    for &key in keys {
        if let Some(val) = obj.get(key) {
            if val.is_truthy() {
                return Some(val);
            }
        }
    }
    None
}

fn lock_dir() -> PathBuf {
    let base = env::var_os("XDG_RUNTIME_DIR")
        .or_else(|| env::var_os("TMPDIR"))
        .map(PathBuf::from)
        .unwrap_or_else(|| home_dir().join(".cache"));
    let dir = base.join("agent-sounds-state");
    let _ = fs::create_dir_all(&dir);
    dir
}

fn read_turn_file(path: &Path) -> Option<(u64, u64, String)> {
    let content = fs::read_to_string(path).ok()?;
    let mut parts = content.split_whitespace();
    let start: u64 = parts.next()?.parse().ok()?;
    let sig: u64 = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
    let state = parts.next().unwrap_or("").to_owned();
    Some((start, sig, state))
}

fn run_hook(mark_mode: bool) -> i32 {
    let dir = lock_dir();
    let mut input = String::new();
    let _ = io::stdin().read_to_string(&mut input);
    let obj = match JsonParser::new(&input).parse_value() {
        Some(JsonVal::Obj(map)) => map,
        _ => HashMap::new(),
    };

    if mark_mode {
        if obj
            .get("invocationNum")
            .and_then(JsonVal::as_u64)
            .is_some_and(|n| n > 0)
        {
            println!("{{}}");
            return 0;
        }
        let session_raw = first_truthy(
            &obj,
            &[
                "conversationId",
                "session_id",
                "thread_id",
                "transcript_path",
                "transcriptPath",
            ],
        )
        .map(JsonVal::to_flat_string)
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| "default".to_owned());
        let prompt_text = first_truthy(&obj, &["lastUserInput", "prompt"])
            .map(JsonVal::to_flat_string)
            .unwrap_or_default();
        let session_key = sanitize_key(&session_raw);
        let turn_file = dir.join(format!("turn_{session_key}"));
        let now = now_ms();
        let prompt_sig = fnv1a_64(prompt_text.as_bytes());
        if let Some((prev_start, prev_sig, prev_state)) = read_turn_file(&turn_file) {
            if prev_state == "bg_pending" && !prompt_text.is_empty() && prev_sig == prompt_sig {
                let _ = fs::write(&turn_file, format!("{prev_start} {prev_sig} active\n"));
                println!("{{}}");
                return 0;
            }
        }
        let _ = fs::write(&turn_file, format!("{now} {prompt_sig} active\n"));
        println!("{{}}");
        return 0;
    }

    let event = first_truthy(&obj, &["hook_event_name", "hookEventName"])
        .map(JsonVal::to_flat_string)
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| {
            if first_truthy(&obj, &["toolCall", "tool_call"]).is_some() {
                "PreToolUse".to_owned()
            } else {
                String::new()
            }
        });
    let notif_type = obj
        .get("notification_type")
        .and_then(JsonVal::as_str)
        .unwrap_or("");
    let term_reason = first_truthy(&obj, &["terminationReason", "termination_reason"])
        .map(JsonVal::to_flat_string)
        .unwrap_or_default();
    let session_raw = first_truthy(
        &obj,
        &[
            "conversationId",
            "session_id",
            "thread_id",
            "transcript_path",
            "transcriptPath",
        ],
    )
    .map(JsonVal::to_flat_string)
    .filter(|s| !s.is_empty())
    .unwrap_or_else(|| "default".to_owned());
    let fully_idle = obj.get("fullyIdle").and_then(JsonVal::as_bool);

    let session_key = sanitize_key(&session_raw);
    let turn_file = dir.join(format!("turn_{session_key}"));

    if notif_type == "idle_prompt" {
        println!("{{}}");
        return 0;
    }
    if term_reason == "USER_CANCELED" {
        let _ = fs::remove_file(&turn_file);
        println!("{{}}");
        return 0;
    }

    let mut done_sound = "poe2-divine-orb".to_owned();
    let mut soft_sound = "poe2-alert-3".to_owned();
    let mut attention_sound = "poe2-trade-woop".to_owned();
    let mut deep_work_seconds: u64 = 20;

    let config_file = home_dir().join(".config/agent-sounds/config.env");
    if let Ok(contents) = fs::read_to_string(&config_file) {
        for line in contents.lines() {
            let line = line.trim_end_matches('\r');
            let Some((key, val)) = line.split_once('=') else {
                continue;
            };
            match key {
                "DONE_SOUND" if valid_slug(val) => done_sound = val.to_owned(),
                "SOFT_SOUND" if valid_slug(val) => soft_sound = val.to_owned(),
                "ATTENTION_SOUND" if valid_slug(val) => attention_sound = val.to_owned(),
                "DEEP_WORK_SECONDS" => {
                    if let Ok(secs) = val.parse::<u64>() {
                        if secs <= 9999 {
                            deep_work_seconds = secs;
                        }
                    }
                }
                _ => {}
            }
        }
    }

    let now = now_ms();
    let (mut sound, priority): (String, u8) = match event.as_str() {
        "Notification" | "PermissionRequest" | "PreToolUse" => (attention_sound, 3),
        _ => {
            if fully_idle == Some(false) {
                if let Some((prev_start, prev_sig, _)) = read_turn_file(&turn_file) {
                    let _ = fs::write(&turn_file, format!("{prev_start} {prev_sig} bg_pending\n"));
                } else {
                    let _ = fs::write(&turn_file, format!("{now} 0 bg_pending\n"));
                }
                (soft_sound, 1)
            } else {
                let mut elapsed_ms: Option<u64> = None;
                if let Ok(raw) = env::var("AGENT_SOUND_ELAPSED_SECONDS") {
                    if let Ok(secs) = raw.parse::<u64>() {
                        if secs <= 999_999 {
                            elapsed_ms = Some(secs * 1000);
                        }
                    }
                } else if let Some((start_ms, _, _)) = read_turn_file(&turn_file) {
                    let _ = fs::remove_file(&turn_file);
                    if now >= start_ms {
                        let diff = now - start_ms;
                        if diff < 86_400_000 {
                            elapsed_ms = Some(diff);
                        }
                    }
                }
                let deep_work_ms = deep_work_seconds * 1000;
                if elapsed_ms.is_some_and(|ms| ms < deep_work_ms) {
                    (soft_sound, 1)
                } else {
                    (done_sound, 2)
                }
            }
        }
    };

    if let Ok(override_slug) = env::var("AGENT_SOUND_OVERRIDE") {
        if valid_slug(&override_slug) {
            sound = override_slug;
        }
    }

    let mut should_play = true;
    if env::var("AGENT_SOUND_BYPASS_DEBOUNCE").as_deref() != Ok("1") {
        let lock_file = dir.join("play_notification_last");
        if let Ok(contents) = fs::read_to_string(&lock_file) {
            let mut parts = contents.split_whitespace();
            let last_ms: u64 = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
            let last_prio: u8 = parts.next().and_then(|s| s.parse().ok()).unwrap_or(0);
            if now >= last_ms && (now - last_ms) < 2000 && priority <= last_prio {
                should_play = false;
            }
        }
        if should_play {
            let _ = fs::write(&lock_file, format!("{now} {priority}\n"));
        }
    }

    if should_play {
        if env::var("AGENT_SOUND_DRY_RUN").as_deref() == Ok("1") {
            eprintln!("{sound}");
        } else if !play_sound(&sound, true) {
            #[cfg(not(target_os = "macos"))]
            ring_terminal_bell();
        }
    }

    println!("{{}}");
    0
}

fn main() {
    let args: Vec<String> = env::args().collect();
    let invoked_name = args
        .first()
        .and_then(|a| Path::new(a).file_name())
        .and_then(|n| n.to_str())
        .unwrap_or("");
    let code = if invoked_name == "agent-notify-hook"
        || args.get(1).map(String::as_str) == Some("--hook")
    {
        let mark_arg = if args.get(1).map(String::as_str) == Some("--hook") {
            args.get(2).map(String::as_str)
        } else {
            args.get(1).map(String::as_str)
        };
        run_hook(mark_arg == Some("mark"))
    } else {
        let name = args.get(1).map(String::as_str).unwrap_or("");
        if play_sound(name, false) {
            0
        } else {
            1
        }
    };
    std::process::exit(code);
}
