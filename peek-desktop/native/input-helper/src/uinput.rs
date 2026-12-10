//! Linux uinput backend.
//!
//! Creates two virtual devices through /dev/uinput: a keyboard and an
//! absolute pointer. This works on Wayland and X11 without a portal, as
//! long as the user can write to /dev/uinput (usually the `input` group or
//! a udev rule). It is preferred over the libei portal when available
//! because it needs no desktop consent dialog of its own - Peek's own
//! consent gate is still the thing that decides whether events are sent.

use evdev::uinput::VirtualDevice;
use evdev::{
    AbsInfo, AbsoluteAxisCode, AttributeSet, InputEvent as EvEvent, KeyCode,
    RelativeAxisCode, UinputAbsSetup,
};

use super::InputEvent;

const EV_KEY: u16 = 1;
const EV_REL: u16 = 2;
const EV_ABS: u16 = 3;

const KEYMAP: &[(&str, KeyCode)] = &[
    ("KeyA", KeyCode::KEY_A), ("KeyB", KeyCode::KEY_B), ("KeyC", KeyCode::KEY_C),
    ("KeyD", KeyCode::KEY_D), ("KeyE", KeyCode::KEY_E), ("KeyF", KeyCode::KEY_F),
    ("KeyG", KeyCode::KEY_G), ("KeyH", KeyCode::KEY_H), ("KeyI", KeyCode::KEY_I),
    ("KeyJ", KeyCode::KEY_J), ("KeyK", KeyCode::KEY_K), ("KeyL", KeyCode::KEY_L),
    ("KeyM", KeyCode::KEY_M), ("KeyN", KeyCode::KEY_N), ("KeyO", KeyCode::KEY_O),
    ("KeyP", KeyCode::KEY_P), ("KeyQ", KeyCode::KEY_Q), ("KeyR", KeyCode::KEY_R),
    ("KeyS", KeyCode::KEY_S), ("KeyT", KeyCode::KEY_T), ("KeyU", KeyCode::KEY_U),
    ("KeyV", KeyCode::KEY_V), ("KeyW", KeyCode::KEY_W), ("KeyX", KeyCode::KEY_X),
    ("KeyY", KeyCode::KEY_Y), ("KeyZ", KeyCode::KEY_Z),
    ("Digit1", KeyCode::KEY_1), ("Digit2", KeyCode::KEY_2), ("Digit3", KeyCode::KEY_3),
    ("Digit4", KeyCode::KEY_4), ("Digit5", KeyCode::KEY_5), ("Digit6", KeyCode::KEY_6),
    ("Digit7", KeyCode::KEY_7), ("Digit8", KeyCode::KEY_8), ("Digit9", KeyCode::KEY_9),
    ("Digit0", KeyCode::KEY_0),
    ("F1", KeyCode::KEY_F1), ("F2", KeyCode::KEY_F2), ("F3", KeyCode::KEY_F3),
    ("F4", KeyCode::KEY_F4), ("F5", KeyCode::KEY_F5), ("F6", KeyCode::KEY_F6),
    ("F7", KeyCode::KEY_F7), ("F8", KeyCode::KEY_F8), ("F9", KeyCode::KEY_F9),
    ("F10", KeyCode::KEY_F10), ("F11", KeyCode::KEY_F11), ("F12", KeyCode::KEY_F12),
    ("Escape", KeyCode::KEY_ESC), ("Tab", KeyCode::KEY_TAB),
    ("Backspace", KeyCode::KEY_BACKSPACE), ("Enter", KeyCode::KEY_ENTER),
    ("Space", KeyCode::KEY_SPACE), ("CapsLock", KeyCode::KEY_CAPSLOCK),
    ("ArrowLeft", KeyCode::KEY_LEFT), ("ArrowRight", KeyCode::KEY_RIGHT),
    ("ArrowUp", KeyCode::KEY_UP), ("ArrowDown", KeyCode::KEY_DOWN),
    ("Home", KeyCode::KEY_HOME), ("End", KeyCode::KEY_END),
    ("PageUp", KeyCode::KEY_PAGEUP), ("PageDown", KeyCode::KEY_PAGEDOWN),
    ("Insert", KeyCode::KEY_INSERT), ("Delete", KeyCode::KEY_DELETE),
    ("PrintScreen", KeyCode::KEY_SYSRQ), ("Pause", KeyCode::KEY_PAUSE),
    ("NumLock", KeyCode::KEY_NUMLOCK), ("ScrollLock", KeyCode::KEY_SCROLLLOCK),
    ("ShiftLeft", KeyCode::KEY_LEFTSHIFT), ("ShiftRight", KeyCode::KEY_RIGHTSHIFT),
    ("ControlLeft", KeyCode::KEY_LEFTCTRL), ("ControlRight", KeyCode::KEY_RIGHTCTRL),
    ("AltLeft", KeyCode::KEY_LEFTALT), ("AltRight", KeyCode::KEY_RIGHTALT),
    ("MetaLeft", KeyCode::KEY_LEFTMETA), ("MetaRight", KeyCode::KEY_RIGHTMETA),
    ("Minus", KeyCode::KEY_MINUS), ("Equal", KeyCode::KEY_EQUAL),
    ("BracketLeft", KeyCode::KEY_LEFTBRACE), ("BracketRight", KeyCode::KEY_RIGHTBRACE),
    ("Backslash", KeyCode::KEY_BACKSLASH), ("Semicolon", KeyCode::KEY_SEMICOLON),
    ("Quote", KeyCode::KEY_APOSTROPHE), ("Backquote", KeyCode::KEY_GRAVE),
    ("Comma", KeyCode::KEY_COMMA), ("Period", KeyCode::KEY_DOT),
    ("Slash", KeyCode::KEY_SLASH), ("IntlBackslash", KeyCode::KEY_102ND),
    ("ContextMenu", KeyCode::KEY_COMPOSE),
    ("Numpad0", KeyCode::KEY_KP0), ("Numpad1", KeyCode::KEY_KP1),
    ("Numpad2", KeyCode::KEY_KP2), ("Numpad3", KeyCode::KEY_KP3),
    ("Numpad4", KeyCode::KEY_KP4), ("Numpad5", KeyCode::KEY_KP5),
    ("Numpad6", KeyCode::KEY_KP6), ("Numpad7", KeyCode::KEY_KP7),
    ("Numpad8", KeyCode::KEY_KP8), ("Numpad9", KeyCode::KEY_KP9),
    ("NumpadAdd", KeyCode::KEY_KPPLUS), ("NumpadSubtract", KeyCode::KEY_KPMINUS),
    ("NumpadMultiply", KeyCode::KEY_KPASTERISK), ("NumpadDivide", KeyCode::KEY_KPSLASH),
    ("NumpadDecimal", KeyCode::KEY_KPDOT), ("NumpadEnter", KeyCode::KEY_KPENTER),
];

fn io_err(e: std::io::Error) -> String {
    e.to_string()
}

fn key_code(code: &str) -> Option<KeyCode> {
    KEYMAP.iter().find(|(name, _)| *name == code).map(|(_, c)| *c)
}

pub struct UinputBackend {
    keyboard: VirtualDevice,
    pointer: VirtualDevice,
    pressed_keys: Vec<KeyCode>,
    pressed_buttons: Vec<KeyCode>,
}

impl UinputBackend {
    pub fn new() -> Result<Self, String> {
        let mut keys = AttributeSet::<KeyCode>::new();
        for (_, code) in KEYMAP {
            keys.insert(*code);
        }
        let keyboard = VirtualDevice::builder()
            .map_err(io_err)?
            .name("Peek Desktop keyboard")
            .with_keys(&keys)
            .map_err(io_err)?
            .build()
            .map_err(io_err)?;

        let mut buttons = AttributeSet::<KeyCode>::new();
        buttons.insert(KeyCode::BTN_LEFT);
        buttons.insert(KeyCode::BTN_MIDDLE);
        buttons.insert(KeyCode::BTN_RIGHT);
        let mut rel = AttributeSet::<RelativeAxisCode>::new();
        rel.insert(RelativeAxisCode::REL_WHEEL);
        let abs_x = UinputAbsSetup::new(
            AbsoluteAxisCode::ABS_X,
            AbsInfo::new(0, 0, 65535, 0, 0, 0),
        );
        let abs_y = UinputAbsSetup::new(
            AbsoluteAxisCode::ABS_Y,
            AbsInfo::new(0, 0, 65535, 0, 0, 0),
        );
        let pointer = VirtualDevice::builder()
            .map_err(io_err)?
            .name("Peek Desktop pointer")
            .with_keys(&buttons)
            .map_err(io_err)?
            .with_relative_axes(&rel)
            .map_err(io_err)?
            .with_absolute_axis(&abs_x)
            .map_err(io_err)?
            .with_absolute_axis(&abs_y)
            .map_err(io_err)?
            .build()
            .map_err(io_err)?;

        Ok(Self {
            keyboard,
            pointer,
            pressed_keys: Vec::new(),
            pressed_buttons: Vec::new(),
        })
    }

    pub fn apply(&mut self, event: &InputEvent) -> Result<(), String> {
        match event {
            InputEvent::Mouse { nx, ny, .. } => {
                let x = (nx.clamp(0.0, 1.0) * 65535.0).round() as i32;
                let y = (ny.clamp(0.0, 1.0) * 65535.0).round() as i32;
                self.pointer
                    .emit(&[
                        EvEvent::new(EV_ABS, AbsoluteAxisCode::ABS_X.0, x),
                        EvEvent::new(EV_ABS, AbsoluteAxisCode::ABS_Y.0, y),
                    ])
                    .map_err(io_err)
            }
            InputEvent::Button { b, down } => {
                let code = match b {
                    0 => KeyCode::BTN_LEFT,
                    1 => KeyCode::BTN_MIDDLE,
                    2 => KeyCode::BTN_RIGHT,
                    _ => return Ok(()),
                };
                self.pointer
                    .emit(&[EvEvent::new(EV_KEY, code.0, i32::from(*down))])
                    .map_err(io_err)?;
                if *down {
                    if !self.pressed_buttons.contains(&code) {
                        self.pressed_buttons.push(code);
                    }
                } else {
                    self.pressed_buttons.retain(|c| *c != code);
                }
                Ok(())
            }
            InputEvent::Wheel { dy } => {
                // REL_WHEEL is positive when scrolling up; DOM deltaY is
                // positive when scrolling down.
                let steps = (-dy / 120.0).round() as i32;
                if steps == 0 {
                    return Ok(());
                }
                self.pointer
                    .emit(&[EvEvent::new(EV_REL, RelativeAxisCode::REL_WHEEL.0, steps)])
                    .map_err(io_err)
            }
            InputEvent::Key { code, down, .. } => {
                let Some(kc) = key_code(code) else {
                    return Err(format!("key not forwarded: {code}"));
                };
                self.keyboard
                    .emit(&[EvEvent::new(EV_KEY, kc.0, i32::from(*down))])
                    .map_err(io_err)?;
                if *down {
                    if !self.pressed_keys.contains(&kc) {
                        self.pressed_keys.push(kc);
                    }
                } else {
                    self.pressed_keys.retain(|c| *c != kc);
                }
                Ok(())
            }
        }
    }

    pub fn release_all(&mut self) {
        for code in self.pressed_keys.drain(..).rev() {
            let _ = self.keyboard.emit(&[EvEvent::new(EV_KEY, code.0, 0)]);
        }
        for code in self.pressed_buttons.drain(..).rev() {
            let _ = self.pointer.emit(&[EvEvent::new(EV_KEY, code.0, 0)]);
        }
    }
}
