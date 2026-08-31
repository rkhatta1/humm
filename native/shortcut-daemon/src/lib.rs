use std::collections::HashSet;
use std::fs;
use std::io::{self, Read, Write};
use std::os::fd::AsRawFd;
use std::os::fd::FromRawFd;
use std::os::unix::fs::{FileTypeExt, PermissionsExt};
use std::os::unix::net::{UnixListener, UnixStream};
use std::path::{Path, PathBuf};
use std::process;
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
pub const SPACE_KEY: u16 = 57;
pub const CHORD_KEYS: [u16; 5] = [
    CONTROL_KEYS[0],
    CONTROL_KEYS[1],
    SHIFT_KEYS[0],
    SHIFT_KEYS[1],
    SPACE_KEY,
];

#[derive(Default)]
pub struct ChordState {
    pressed_keys: HashSet<u16>,
    awaiting_clear: bool,
}

impl ChordState {
    pub fn from_pressed_keys(keys: impl IntoIterator<Item = u16>) -> Self {
        let mut state = Self {
            pressed_keys: keys
                .into_iter()
                .filter(|key| CHORD_KEYS.contains(key))
                .collect(),
            awaiting_clear: false,
        };
        state.awaiting_clear = state.is_pressed();
        state
    }

    pub fn is_pressed(&self) -> bool {
        CONTROL_KEYS
            .iter()
            .any(|key| self.pressed_keys.contains(key))
            && SHIFT_KEYS.iter().any(|key| self.pressed_keys.contains(key))
            && self.pressed_keys.contains(&SPACE_KEY)
    }

    pub fn apply(&mut self, key_code: u16, value: i32) -> Vec<DeviceSignal> {
        if !CHORD_KEYS.contains(&key_code) || value == 2 {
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
            .filter(|key| CHORD_KEYS.contains(key))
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
        })
    }

    pub fn poll_peer(&mut self) -> io::Result<PeerChange> {
        if self.poll_client()? {
            return Ok(PeerChange::Disconnected);
        }

        loop {
            match self.listener.accept() {
                Ok((stream, _)) => {
                    if peer_uid(&stream)? == self.allowed_uid && self.client.is_none() {
                        stream.set_nonblocking(true)?;
                        self.client = Some(stream);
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
            "2 {} {} {}\n",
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

    fn poll_client(&mut self) -> io::Result<bool> {
        let Some(client) = self.client.as_mut() else {
            return Ok(false);
        };
        let mut unexpected_input = [0_u8; 1];

        match client.read(&mut unexpected_input) {
            Ok(0) | Ok(_) => {
                self.client = None;
                return Ok(true);
            }
            Err(error) if error.kind() == io::ErrorKind::WouldBlock => {}
            Err(error) => {
                self.client = None;
                return Err(error);
            }
        }

        Ok(false)
    }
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
    use super::{ChordState, DeviceSignal, ShortcutState, ShortcutTransition};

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
}
