//! Peek Desktop input helper.
//!
//! Reads newline-delimited JSON from stdin, writes newline-delimited JSON to
//! stdout, and injects mouse/keyboard events only while a consent token is
//! armed. The Electron main process is the only writer, but the token check
//! lives here too so a compromised renderer cannot skip the gate.
//!
//! Commands:
//!   {"cmd":"arm","token":"..."}
//!   {"cmd":"disarm"}
//!   {"cmd":"event","token":"...","event":{...}}
//!   {"cmd":"ping"} / {"cmd":"quit"}

use std::collections::HashSet;
use std::io::{self, BufRead, Write};

use enigo::{
    Axis, Button, Coordinate, Direction, Enigo, Key, Keyboard, Mouse, Settings,
};
use serde::Deserialize;

#[derive(Debug, Deserialize)]
#[serde(tag = "cmd", rename_all = "lowercase")]
enum Command {
    Arm { token: String },
    Disarm,
    Event { token: String, event: InputEvent },
    Ping,
    Quit,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "t", rename_all = "lowercase")]
enum InputEvent {
    Mouse { x: i32, y: i32 },
    Button { b: u8, down: bool },
    Wheel { dy: f64 },
    Key {
        code: String,
        #[serde(default)]
        key: String,
        down: bool,
    },
}

enum ApplyError {
    Fatal(String),
    Warn(String),
}

impl From<String> for ApplyError {
    fn from(value: String) -> Self {
        ApplyError::Fatal(value)
    }
}

struct Helper {
    enigo: Option<Enigo>,
    armed: Option<String>,
    pressed_keys: Vec<Key>,
    pressed_set: HashSet<Key>,
    pressed_buttons: Vec<Button>,
}

impl Helper {
    fn new() -> Self {
        Self {
            enigo: None,
            armed: None,
            pressed_keys: Vec::new(),
            pressed_set: HashSet::new(),
            pressed_buttons: Vec::new(),
        }
    }

    fn engine(&mut self) -> Result<&mut Enigo, String> {
        if self.enigo.is_none() {
            let enigo = Enigo::new(&Settings::default()).map_err(|e| format!("could not start input backend: {e}"))?;
            self.enigo = Some(enigo);
        }
        Ok(self.enigo.as_mut().expect("just set"))
    }

    fn release_all(&mut self) {
        if let Some(enigo) = self.enigo.as_mut() {
            for button in self.pressed_buttons.drain(..).rev() {
                let _ = enigo.button(button, Direction::Release);
            }
            for key in self.pressed_keys.drain(..).rev() {
                let _ = enigo.key(key, Direction::Release);
            }
        }
        self.pressed_set.clear();
    }

    fn press_key(&mut self, key: Key, down: bool) -> Result<(), String> {
        let enigo = self.engine()?;
        let dir = if down { Direction::Press } else { Direction::Release };
        enigo.key(key, dir).map_err(|e| e.to_string())?;
        if down {
            if self.pressed_set.insert(key) {
                self.pressed_keys.push(key);
            }
        } else {
            self.pressed_set.remove(&key);
            self.pressed_keys.retain(|k| *k != key);
        }
        Ok(())
    }

    fn apply(&mut self, event: InputEvent) -> Result<(), ApplyError> {
        match event {
            InputEvent::Mouse { x, y } => self
                .engine()?
                .move_mouse(x, y, Coordinate::Abs)
                .map_err(|e| ApplyError::Fatal(e.to_string())),
            InputEvent::Button { b, down } => {
                let button = match b {
                    0 => Button::Left,
                    1 => Button::Middle,
                    2 => Button::Right,
                    _ => return Err(ApplyError::Warn(format!("unsupported mouse button {b}"))),
                };
                let dir = if down { Direction::Press } else { Direction::Release };
                self.engine()?.button(button, dir).map_err(|e| ApplyError::Fatal(e.to_string()))?;
                if down {
                    if !self.pressed_buttons.contains(&button) {
                        self.pressed_buttons.push(button);
                    }
                } else {
                    self.pressed_buttons.retain(|x| *x != button);
                }
                Ok(())
            }
            InputEvent::Wheel { dy } => {
                // DOM deltaY is positive when scrolling down; enigo's positive
                // vertical scroll goes up. Flip the sign.
                let steps = (-dy / 120.0).round() as i32;
                if steps == 0 {
                    return Ok(());
                }
                self.engine()?.scroll(steps, Axis::Vertical).map_err(|e| ApplyError::Fatal(e.to_string()))
            }
            InputEvent::Key { code, key, down } => match map_key(&code, &key) {
                Some(k) => self.press_key(k, down).map_err(ApplyError::Fatal),
                None => Err(ApplyError::Warn(format!("key not forwarded: {code}"))),
            },
        }
    }
}

/// Map a DOM `KeyboardEvent.code` (a physical key) to enigo. Printable keys
/// use their US-layout base character, so the host's own layout decides what
/// Shift and friends produce. This is a v1 limitation for non-US layouts.
fn map_key(code: &str, typed: &str) -> Option<Key> {
    let key = match code {
        "ShiftLeft" => Key::LShift,
        "ShiftRight" => Key::RShift,
        "ControlLeft" => Key::LControl,
        "ControlRight" => Key::RControl,
        "AltLeft" | "AltRight" => Key::Alt,
        "MetaLeft" | "MetaRight" => Key::Meta,
        "CapsLock" => Key::CapsLock,
        "Escape" => Key::Escape,
        "Tab" => Key::Tab,
        "Backspace" => Key::Backspace,
        "Enter" => Key::Return,
        "Space" => Key::Space,
        "ArrowLeft" => Key::LeftArrow,
        "ArrowRight" => Key::RightArrow,
        "ArrowUp" => Key::UpArrow,
        "ArrowDown" => Key::DownArrow,
        "Home" => Key::Home,
        "End" => Key::End,
        "PageUp" => Key::PageUp,
        "PageDown" => Key::PageDown,
        "Insert" => Key::Insert,
        "Delete" => Key::Delete,
        "PrintScreen" => Key::PrintScr,
        "Pause" => Key::Pause,
        "NumLock" => Key::Numlock,
        // ScrollLock is cfg'd to Unix in enigo; use the raw value elsewhere.
        "ScrollLock" => Key::Other(if cfg!(target_os = "linux") { 0xff14 } else { 0x91 }),
        "Numpad0" => Key::Numpad0,
        "Numpad1" => Key::Numpad1,
        "Numpad2" => Key::Numpad2,
        "Numpad3" => Key::Numpad3,
        "Numpad4" => Key::Numpad4,
        "Numpad5" => Key::Numpad5,
        "Numpad6" => Key::Numpad6,
        "Numpad7" => Key::Numpad7,
        "Numpad8" => Key::Numpad8,
        "Numpad9" => Key::Numpad9,
        "NumpadAdd" => Key::Add,
        "NumpadSubtract" => Key::Subtract,
        "NumpadMultiply" => Key::Multiply,
        "NumpadDivide" => Key::Divide,
        "NumpadDecimal" => Key::Decimal,
        "NumpadEnter" => Key::Return,
        "F1" => Key::F1, "F2" => Key::F2, "F3" => Key::F3, "F4" => Key::F4,
        "F5" => Key::F5, "F6" => Key::F6, "F7" => Key::F7, "F8" => Key::F8,
        "F9" => Key::F9, "F10" => Key::F10, "F11" => Key::F11, "F12" => Key::F12,
        "Minus" => Key::Unicode('-'),
        "Equal" => Key::Unicode('='),
        "BracketLeft" => Key::Unicode('['),
        "BracketRight" => Key::Unicode(']'),
        "Backslash" => Key::Unicode('\\'),
        "Semicolon" => Key::Unicode(';'),
        "Quote" => Key::Unicode('\''),
        "Backquote" => Key::Unicode('`'),
        "Comma" => Key::Unicode(','),
        "Period" => Key::Unicode('.'),
        "Slash" => Key::Unicode('/'),
        _ if code.starts_with("Key") && code.len() == 4 => {
            Key::Unicode(code[3..].to_ascii_lowercase().chars().next()?)
        }
        _ if code.starts_with("Digit") && code.len() == 6 => {
            Key::Unicode(code[5..].chars().next()?)
        }
        _ => {
            // Unknown physical key: fall back to the character the guest
            // actually typed, if there is exactly one.
            let mut chars = typed.chars();
            match (chars.next(), chars.next()) {
                (Some(c), None) => Key::Unicode(c),
                _ => return None,
            }
        }
    };
    Some(key)
}

fn emit(value: serde_json::Value) {
    let stdout = io::stdout();
    let mut lock = stdout.lock();
    let _ = writeln!(lock, "{value}");
    let _ = lock.flush();
}

fn error(message: impl Into<String>) {
    emit(serde_json::json!({ "t": "error", "message": message.into() }));
}

fn warn(message: impl Into<String>) {
    emit(serde_json::json!({ "t": "warn", "message": message.into() }));
}

fn main() {
    let platform = if cfg!(target_os = "windows") { "windows" } else { "linux" };
    let backend = if cfg!(target_os = "linux") && std::env::var_os("WAYLAND_DISPLAY").is_some() {
        "enigo-libei"
    } else if cfg!(target_os = "linux") {
        "enigo-x11"
    } else {
        "enigo-win32"
    };
    emit(serde_json::json!({ "t": "ready", "platform": platform, "backend": backend }));

    let mut helper = Helper::new();
    let stdin = io::stdin();
    for line in stdin.lock().lines() {
        let Ok(line) = line else { break };
        if line.trim().is_empty() {
            continue;
        }
        let command: Command = match serde_json::from_str(&line) {
            Ok(c) => c,
            Err(e) => {
                error(format!("bad command: {e}"));
                continue;
            }
        };
        match command {
            Command::Arm { token } => {
                helper.armed = Some(token);
                emit(serde_json::json!({ "t": "armed" }));
            }
            Command::Disarm => {
                helper.release_all();
                helper.armed = None;
                emit(serde_json::json!({ "t": "disarmed" }));
            }
            Command::Event { token, event } => {
                if helper.armed.as_deref() != Some(token.as_str()) {
                    error("event rejected: no matching consent token");
                    continue;
                }
                match helper.apply(event) {
                    Ok(()) => {}
                    Err(ApplyError::Warn(e)) => warn(e),
                    Err(ApplyError::Fatal(e)) => {
                        helper.armed = None;
                        helper.release_all();
                        error(e);
                        emit(serde_json::json!({ "t": "disarmed" }));
                    }
                }
            }
            Command::Ping => emit(serde_json::json!({ "t": "pong" })),
            Command::Quit => {
                helper.release_all();
                break;
            }
        }
    }
    helper.release_all();
}
