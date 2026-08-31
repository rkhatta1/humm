use std::collections::HashSet;
use std::fs;
use std::io::{self, Read, Write};
use std::os::fd::AsRawFd;
use std::os::fd::FromRawFd;
use std::os::unix::fs::{FileTypeExt, PermissionsExt};
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};
use std::process;
use std::str;
use std::time::{SystemTime, UNIX_EPOCH};

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum DeviceSignal {
    Pressed,
    Released,
    Cleared,
    Repeat,
    Lost,
}

pub const CONTROL_KEYS: [u16; 2] = [29, 97];
pub const SHIFT_KEYS: [u16; 2] = [42, 54];
pub const ALT_KEYS: [u16; 2] = [56, 100];
pub const SUPER_KEYS: [u16; 2] = [125, 126];
pub const SPACE_KEY: u16 = 57;
pub const MODIFIER_CONTROL: u8 = 1;
pub const MODIFIER_ALT: u8 = 2;
pub const MODIFIER_SHIFT: u8 = 4;
pub const MODIFIER_SUPER: u8 = 8;
const ALL_MODIFIERS: u8 =
    MODIFIER_CONTROL | MODIFIER_ALT | MODIFIER_SHIFT | MODIFIER_SUPER;
const TRIGGER_KEYS: [u16; 45] = [
    1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 28,
    30, 31, 32, 33, 34, 35, 36, 37, 38, 44, 45, 46, 47, 48, 49, 50, 57, 103, 105, 106, 108,
];

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub struct ShortcutChord {
    modifier_mask: u8,
    trigger: u16,
}

impl ShortcutChord {
    pub fn new(modifier_mask: u8, trigger: u16) -> Option<Self> {
        if modifier_mask == 0
            || modifier_mask & !ALL_MODIFIERS != 0
            || !TRIGGER_KEYS.contains(&trigger)
        {
            return None;
        }
        Some(Self {
            modifier_mask,
            trigger,
        })
    }

    pub fn trigger(self) -> u16 {
        self.trigger
    }

    pub fn requires(self, modifier: u8) -> bool {
        self.modifier_mask & modifier != 0
    }

    pub fn is_relevant_key(self, key: u16) -> bool {
        key == self.trigger
            || (self.requires(MODIFIER_CONTROL) && CONTROL_KEYS.contains(&key))
            || (self.requires(MODIFIER_ALT) && ALT_KEYS.contains(&key))
            || (self.requires(MODIFIER_SHIFT) && SHIFT_KEYS.contains(&key))
            || (self.requires(MODIFIER_SUPER) && SUPER_KEYS.contains(&key))
    }
}

impl Default for ShortcutChord {
    fn default() -> Self {
        Self {
            modifier_mask: MODIFIER_CONTROL | MODIFIER_SHIFT,
            trigger: SPACE_KEY,
        }
    }
}

const MODIFIER_GROUPS: [(u8, [u16; 2]); 4] = [
    (MODIFIER_CONTROL, CONTROL_KEYS),
    (MODIFIER_ALT, ALT_KEYS),
    (MODIFIER_SHIFT, SHIFT_KEYS),
    (MODIFIER_SUPER, SUPER_KEYS),
];

pub struct ChordState {
    pressed_keys: HashSet<u16>,
    awaiting_clear: bool,
    shortcut: ShortcutChord,
}

impl Default for ChordState {
    fn default() -> Self {
        Self::new(ShortcutChord::default())
    }
}

impl ChordState {
    pub fn new(shortcut: ShortcutChord) -> Self {
        Self {
            pressed_keys: HashSet::new(),
            awaiting_clear: false,
            shortcut,
        }
    }

    pub fn from_pressed_keys(
        shortcut: ShortcutChord,
        keys: impl IntoIterator<Item = u16>,
    ) -> Self {
        let mut state = Self {
            pressed_keys: keys
                .into_iter()
                .filter(|key| shortcut.is_relevant_key(*key))
                .collect(),
            awaiting_clear: false,
            shortcut,
        };
        state.awaiting_clear = state.is_pressed();
        state
    }

    pub fn is_pressed(&self) -> bool {
        MODIFIER_GROUPS.iter().all(|(modifier, keys)| {
            !self.shortcut.requires(*modifier)
                || keys.iter().any(|key| self.pressed_keys.contains(key))
        }) && self.pressed_keys.contains(&self.shortcut.trigger())
    }

    pub fn shortcut(&self) -> ShortcutChord {
        self.shortcut
    }

    pub fn apply(&mut self, key_code: u16, value: i32) -> Vec<DeviceSignal> {
        if !self.shortcut.is_relevant_key(key_code) || value == 2 {
            return Vec::new();
        }

        let was_pressed = self.is_pressed();
        match value {
            0 => {
                self.pressed_keys.remove(&key_code);
            }
            1 => {
                self.pressed_keys.insert(key_code);
            }
            _ => return Vec::new(),
        }
        self.transitions_after_change(was_pressed)
    }

    pub fn replace_pressed_keys(
        &mut self,
        keys: impl IntoIterator<Item = u16>,
    ) -> Vec<DeviceSignal> {
        let was_pressed = self.is_pressed();
        self.pressed_keys = keys
            .into_iter()
            .filter(|key| self.shortcut.is_relevant_key(*key))
            .collect();

        self.transitions_after_change(was_pressed)
    }

    fn transitions_after_change(&mut self, was_pressed: bool) -> Vec<DeviceSignal> {
        let is_pressed = self.is_pressed();
        let mut signals = Vec::with_capacity(2);

        match (was_pressed, is_pressed) {
            (false, true) => {
                self.awaiting_clear = true;
                signals.push(DeviceSignal::Pressed);
            }
            (true, false) => signals.push(DeviceSignal::Released),
            _ => {}
        }

        if self.awaiting_clear && !is_pressed && self.pressed_keys.is_empty() {
            self.awaiting_clear = false;
            signals.push(DeviceSignal::Cleared);
        }

        signals
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum ShortcutTransition {
    Pressed,
    Released,
    Cleared,
}

impl ShortcutTransition {
    fn protocol_state(self) -> &'static str {
        match self {
            Self::Pressed => "pressed",
            Self::Released => "released",
            Self::Cleared => "cleared",
        }
    }
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub enum PeerChange {
    None,
    Connected,
    Configured(ShortcutChord),
    Disconnected,
}

#[derive(Default)]
pub struct ShortcutState {
    pressed_devices: HashSet<u64>,
    uncleared_devices: HashSet<u64>,
}

impl ShortcutState {
    pub fn is_pressed(&self) -> bool {
        !self.pressed_devices.is_empty()
    }

    pub fn phase(&self) -> ShortcutTransition {
        if !self.pressed_devices.is_empty() {
            ShortcutTransition::Pressed
        } else if self.uncleared_devices.is_empty() {
            ShortcutTransition::Cleared
        } else {
            ShortcutTransition::Released
        }
    }

    pub fn apply(&mut self, device_id: u64, signal: DeviceSignal) -> Vec<ShortcutTransition> {
        let mut transitions = Vec::with_capacity(2);
        match signal {
            DeviceSignal::Pressed => {
                let was_released = self.pressed_devices.is_empty();
                let changed = self.pressed_devices.insert(device_id);
                self.uncleared_devices.insert(device_id);
                if changed && was_released {
                    transitions.push(ShortcutTransition::Pressed);
                }
            }
            DeviceSignal::Released => {
                let changed = self.pressed_devices.remove(&device_id);
                if changed && self.pressed_devices.is_empty() {
                    transitions.push(ShortcutTransition::Released);
                }
            }
            DeviceSignal::Cleared => {
                self.pressed_devices.remove(&device_id);
                let changed = self.uncleared_devices.remove(&device_id);
                if changed && self.uncleared_devices.is_empty() {
                    transitions.push(ShortcutTransition::Cleared);
                }
            }
            DeviceSignal::Lost => {
                let was_pressed = self.pressed_devices.remove(&device_id);
                let was_uncleared = self.uncleared_devices.remove(&device_id);
                if was_pressed && self.pressed_devices.is_empty() {
                    transitions.push(ShortcutTransition::Released);
                }
                if was_uncleared && self.uncleared_devices.is_empty() {
                    transitions.push(ShortcutTransition::Cleared);
                }
            }
            DeviceSignal::Repeat => {}
        }
        transitions
    }
}

pub struct ShortcutServer {
    listener: UnixListener,
    client: Option<UnixStream>,
    socket_path: Option<PathBuf>,
    allowed_uid: u32,
    epoch: String,
    next_sequence: u64,
    client_buffer: String,
}

impl ShortcutServer {
    pub fn bind(socket_path: &Path, allowed_uid: u32) -> io::Result<Self> {
        if socket_path.exists() {
            return Err(io::Error::new(
                io::ErrorKind::AlreadyExists,
                "shortcut socket path already exists",
            ));
        }

        let listener = UnixListener::bind(socket_path)?;
        if let Err(error) = fs::set_permissions(socket_path, fs::Permissions::from_mode(0o660)) {
            let _ = fs::remove_file(socket_path);
            return Err(error);
        }
        listener.set_nonblocking(true)?;

        Ok(Self {
            listener,
            client: None,
            socket_path: Some(socket_path.to_owned()),
            allowed_uid,
            epoch: create_epoch(),
            next_sequence: 0,
            client_buffer: String::new(),
        })
    }

    pub fn from_systemd(allowed_uid: u32) -> io::Result<Self> {
        let listen_pid = std::env::var("LISTEN_PID")
            .ok()
            .and_then(|value| value.parse::<u32>().ok());
        let listen_fds = std::env::var("LISTEN_FDS")
            .ok()
            .and_then(|value| value.parse::<u32>().ok());
        if listen_pid != Some(process::id()) || listen_fds != Some(1) {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "exactly one systemd socket is required",
            ));
        }

        // SAFETY: systemd's socket-activation contract owns descriptors starting
        // at 3; the PID/FDS checks above require exactly this process and one fd.
        let listener = unsafe { UnixListener::from_raw_fd(3) };
        listener.set_nonblocking(true)?;

        Ok(Self {
            listener,
            client: None,
            socket_path: None,
            allowed_uid,
            epoch: create_epoch(),
            next_sequence: 0,
            client_buffer: String::new(),
        })
    }

    pub fn poll_peer(&mut self) -> io::Result<PeerChange> {
        if let Some(change) = self.poll_client()? {
            return Ok(change);
        }

        loop {
            match self.listener.accept() {
                Ok((stream, _)) => {
                    if peer_uid(&stream)? == self.allowed_uid && self.client.is_none() {
                        stream.set_nonblocking(true)?;
                        self.client = Some(stream);
                        self.client_buffer.clear();
                        return Ok(PeerChange::Connected);
                    }
                }
                Err(error) if error.kind() == io::ErrorKind::WouldBlock => {
                    return Ok(PeerChange::None);
                }
                Err(error) => return Err(error),
            }
        }
    }

    pub fn send_state(&mut self, state: ShortcutTransition) -> bool {
        let Some(client) = self.client.as_mut() else {
            return false;
        };
        let frame = format!(
            "3 {} {} {}\n",
            self.epoch,
            self.next_sequence,
            state.protocol_state(),
        );

        if client.write_all(frame.as_bytes()).is_err() {
            self.client = None;
            return false;
        }

        self.next_sequence = self.next_sequence.wrapping_add(1);
        true
    }

    fn poll_client(&mut self) -> io::Result<Option<PeerChange>> {
        let Some(client) = self.client.as_mut() else {
            return Ok(None);
        };
        let mut input = [0_u8; 128];

        match client.read(&mut input) {
            Ok(0) => {
                self.client = None;
                return Ok(Some(PeerChange::Disconnected));
            }
            Ok(count) => {
                let chunk = str::from_utf8(&input[..count]).map_err(|_| {
                    io::Error::new(io::ErrorKind::InvalidData, "invalid client command")
                })?;
                self.client_buffer.push_str(chunk);
                if self.client_buffer.len() > 128 {
                    self.client = None;
                    return Ok(Some(PeerChange::Disconnected));
                }
                let Some(newline) = self.client_buffer.find('\n') else {
                    return Ok(None);
                };
                let command = self.client_buffer[..newline].to_owned();
                if !self.client_buffer[newline + 1..].is_empty() {
                    self.client = None;
                    return Ok(Some(PeerChange::Disconnected));
                }
                self.client_buffer.clear();
                return match parse_shortcut_command(&command) {
                    Ok(shortcut) => Ok(Some(PeerChange::Configured(shortcut))),
                    Err(_) => {
                        self.client = None;
                        Ok(Some(PeerChange::Disconnected))
                    }
                };
            }
            Err(error) if error.kind() == io::ErrorKind::WouldBlock => {}
            Err(error) => {
                self.client = None;
                return Err(error);
            }
        }

        Ok(None)
    }
}

fn parse_shortcut_command(command: &str) -> io::Result<ShortcutChord> {
    let parts = command.split_whitespace().collect::<Vec<_>>();
    if parts.len() != 3 || parts[0] != "CONFIG" {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "invalid client command",
        ));
    }
    let modifier_mask = parts[1]
        .parse::<u8>()
        .map_err(|_| io::Error::new(io::ErrorKind::InvalidData, "invalid modifier mask"))?;
    let trigger = parts[2]
        .parse::<u16>()
        .map_err(|_| io::Error::new(io::ErrorKind::InvalidData, "invalid trigger key"))?;
    ShortcutChord::new(modifier_mask, trigger)
        .ok_or_else(|| io::Error::new(io::ErrorKind::InvalidData, "unsupported shortcut"))
}

fn create_epoch() -> String {
    let timestamp = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    format!("{:x}-{:x}", process::id(), timestamp)
}

impl Drop for ShortcutServer {
    fn drop(&mut self) {
        let Some(socket_path) = self.socket_path.as_ref() else {
            return;
        };
        if fs::symlink_metadata(socket_path).is_ok_and(|metadata| metadata.file_type().is_socket())
        {
            let _ = fs::remove_file(socket_path);
        }
    }
}

#[cfg(target_os = "linux")]
pub fn current_uid() -> u32 {
    // SAFETY: geteuid has no arguments and no failure mode.
    unsafe { geteuid() }
}

#[cfg(target_os = "linux")]
fn peer_uid(stream: &UnixStream) -> io::Result<u32> {
    let mut credentials = UCred::default();
    let mut length = size_of::<UCred>() as u32;
    // SAFETY: the stream owns a valid socket fd and both output pointers remain
    // valid for the declared credential size for the duration of getsockopt.
    let result = unsafe {
        getsockopt(
            stream.as_raw_fd(),
            SOL_SOCKET,
            SO_PEERCRED,
            (&mut credentials as *mut UCred).cast(),
            &mut length,
        )
    };

    if result == -1 {
        return Err(io::Error::last_os_error());
    }
    if length as usize != size_of::<UCred>() {
        return Err(io::Error::new(
            io::ErrorKind::InvalidData,
            "unexpected peer credential size",
        ));
    }

    Ok(credentials.uid)
}

#[cfg(not(target_os = "linux"))]
compile_error!("humm-shortcutd supports Linux only");

#[cfg(target_os = "linux")]
use std::ffi::c_void;
#[cfg(target_os = "linux")]
use std::mem::size_of;

#[cfg(target_os = "linux")]
const SOL_SOCKET: i32 = 1;
#[cfg(target_os = "linux")]
const SO_PEERCRED: i32 = 17;

#[cfg(target_os = "linux")]
#[derive(Default)]
#[repr(C)]
struct UCred {
    pid: i32,
    uid: u32,
    gid: u32,
}

#[cfg(target_os = "linux")]
unsafe extern "C" {
    fn geteuid() -> u32;
    fn getsockopt(
        socket: i32,
        level: i32,
        option_name: i32,
        option_value: *mut c_void,
        option_length: *mut u32,
    ) -> i32;
}

#[cfg(test)]
mod tests {
    use super::{
        ChordState, DeviceSignal, MODIFIER_ALT, MODIFIER_CONTROL, ShortcutChord,
        ShortcutState, ShortcutTransition, parse_shortcut_command,
    };

    #[test]
    fn emits_edges_only_for_ctrl_shift_space_on_one_keyboard() {
        let mut chord = ChordState::default();

        assert_eq!(chord.apply(29, 1), []);
        assert_eq!(chord.apply(42, 1), []);
        assert_eq!(chord.apply(57, 1), [DeviceSignal::Pressed]);
        assert_eq!(chord.apply(57, 2), []);
        assert_eq!(chord.apply(57, 0), [DeviceSignal::Released]);
        assert_eq!(chord.apply(29, 0), []);
        assert_eq!(chord.apply(42, 0), [DeviceSignal::Cleared]);
        assert_eq!(
            chord.replace_pressed_keys([29, 42, 57]),
            [DeviceSignal::Pressed],
        );
        assert_eq!(
            chord.replace_pressed_keys([29, 42]),
            [DeviceSignal::Released],
        );
        assert_eq!(chord.replace_pressed_keys([]), [DeviceSignal::Cleared]);
    }

    #[test]
    fn emits_only_global_edges_and_releases_when_the_last_device_is_lost() {
        let mut state = ShortcutState::default();

        assert_eq!(
            state.apply(1, DeviceSignal::Pressed),
            [ShortcutTransition::Pressed],
        );
        assert_eq!(state.apply(1, DeviceSignal::Repeat), []);
        assert_eq!(state.apply(1, DeviceSignal::Pressed), []);
        assert_eq!(state.apply(2, DeviceSignal::Pressed), []);
        assert_eq!(state.apply(1, DeviceSignal::Released), []);
        assert_eq!(state.apply(1, DeviceSignal::Cleared), []);
        assert_eq!(
            state.apply(2, DeviceSignal::Lost),
            [ShortcutTransition::Released, ShortcutTransition::Cleared],
        );
        assert_eq!(state.apply(2, DeviceSignal::Released), []);
    }

    #[test]
    fn supports_a_configured_modifier_chord() {
        let shortcut = ShortcutChord::new(MODIFIER_CONTROL | MODIFIER_ALT, 35).unwrap();
        let mut chord = ChordState::new(shortcut);

        assert_eq!(parse_shortcut_command("CONFIG 3 35").unwrap(), shortcut);
        assert_eq!(chord.apply(29, 1), []);
        assert_eq!(chord.apply(56, 1), []);
        assert_eq!(chord.apply(35, 1), [DeviceSignal::Pressed]);
        assert_eq!(chord.apply(35, 0), [DeviceSignal::Released]);
    }
}
