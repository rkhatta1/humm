use std::collections::{HashMap, HashSet};
use std::env;
use std::ffi::{c_long, c_ulong, c_void};
use std::fs::{self, File};
use std::io::{self, Read};
use std::mem::{MaybeUninit, size_of};
use std::os::fd::AsRawFd;
use std::os::unix::fs::{MetadataExt, PermissionsExt};
use std::path::{Path, PathBuf};
use std::process::ExitCode;
use std::sync::mpsc::{self, Sender};
use std::thread;
use std::time::{Duration, Instant};

use humm_shortcutd::{
    ALT_KEYS, CONTROL_KEYS, ChordState, DeviceSignal, MODIFIER_ALT, MODIFIER_CONTROL,
    MODIFIER_SHIFT, MODIFIER_SUPER, PeerChange, SHIFT_KEYS, SUPER_KEYS, ShortcutChord,
    ShortcutServer, ShortcutState,
};

const DEFAULT_CONFIG_PATH: &str = "/etc/humm/shortcutd.conf";
const DEFAULT_INPUT_DIRECTORY: &str = "/dev/input";
const DEVICE_SCAN_INTERVAL: Duration = Duration::from_secs(1);
const EVENT_POLL_INTERVAL: Duration = Duration::from_millis(50);
const HEARTBEAT_INTERVAL: Duration = Duration::from_secs(1);
const EV_SYN: u16 = 0x00;
const EV_KEY: u16 = 0x01;
const SYN_REPORT: u16 = 0;
const SYN_DROPPED: u16 = 3;
const KEY_MAX: u16 = 0x2ff;
const LETTER_KEYS: [u16; 26] = [
    30, 48, 46, 32, 18, 33, 34, 35, 23, 36, 37, 38, 50, 49, 24, 25, 16, 19, 31, 20, 22, 47, 17, 45,
    21, 44,
];

struct Config {
    allowed_uid: u32,
    input_directory: PathBuf,
}

enum DeviceMessage {
    Signal {
        id: u64,
        path: PathBuf,
        signal: DeviceSignal,
    },
    Failed {
        id: u64,
        path: PathBuf,
        error: io::Error,
    },
}

#[repr(C)]
#[derive(Clone, Copy)]
struct TimeVal {
    seconds: c_long,
    microseconds: c_long,
}

#[repr(C)]
#[derive(Clone, Copy)]
struct InputEvent {
    time: TimeVal,
    event_type: u16,
    code: u16,
    value: i32,
}

fn main() -> ExitCode {
    if env::args().any(|argument| argument == "--help") {
        println!("usage: humm-shortcutd [--config PATH]");
        return ExitCode::SUCCESS;
    }

    match parse_config().and_then(run) {
        Ok(()) => ExitCode::SUCCESS,
        Err(error) => {
            eprintln!("humm-shortcutd: {error}");
            ExitCode::FAILURE
        }
    }
}

fn parse_config() -> io::Result<Config> {
    let mut config_path = PathBuf::from(DEFAULT_CONFIG_PATH);
    let mut arguments = env::args().skip(1);

    while let Some(argument) = arguments.next() {
        if argument != "--config" {
            return Err(invalid_config(format!("unknown argument: {argument}")));
        }
        config_path = arguments
            .next()
            .ok_or_else(|| invalid_config("missing value for --config"))?
            .into();
    }

    load_config(&config_path)
}

fn load_config(path: &Path) -> io::Result<Config> {
    let metadata = fs::metadata(path)?;
    if metadata.uid() != 0 || metadata.permissions().mode() & 0o777 != 0o640 {
        return Err(invalid_config(
            "configuration must be owned by root with mode 0640",
        ));
    }

    let contents = fs::read_to_string(path)?;
    let mut shortcut_configured = false;
    let mut allowed_uid = None;
    for (index, raw_line) in contents.lines().enumerate() {
        let line = raw_line.trim();
        if line.is_empty() || line.starts_with('#') {
            continue;
        }
        let (name, value) = line
            .split_once('=')
            .ok_or_else(|| invalid_config(format!("invalid configuration line {}", index + 1)))?;
        match name.trim() {
            "SHORTCUT" if !shortcut_configured && value.trim() == "CTRL+SHIFT+SPACE" => {
                shortcut_configured = true;
            }
            "SHORTCUT" if shortcut_configured => {
                return Err(invalid_config("duplicate SHORTCUT configuration"));
            }
            "SHORTCUT" => return Err(invalid_config("unsupported SHORTCUT configuration")),
            "ALLOWED_UID" if allowed_uid.is_none() => {
                allowed_uid = Some(
                    value
                        .trim()
                        .parse::<u32>()
                        .map_err(|_| invalid_config("ALLOWED_UID must be an unsigned integer"))?,
                );
            }
            "ALLOWED_UID" => {
                return Err(invalid_config("duplicate ALLOWED_UID configuration"));
            }
            _ => {
                return Err(invalid_config(format!(
                    "unknown configuration field: {name}"
                )));
            }
        }
    }

    if !shortcut_configured {
        return Err(invalid_config("SHORTCUT is required"));
    }

    Ok(Config {
        allowed_uid: allowed_uid.ok_or_else(|| invalid_config("ALLOWED_UID is required"))?,
        input_directory: PathBuf::from(DEFAULT_INPUT_DIRECTORY),
    })
}

fn invalid_config(message: impl Into<String>) -> io::Error {
    io::Error::new(io::ErrorKind::InvalidInput, message.into())
}

fn run(config: Config) -> io::Result<()> {
    let mut server = ShortcutServer::from_systemd(config.allowed_uid)?;
    let (sender, receiver) = mpsc::channel();
    let mut active_devices = HashMap::<PathBuf, u64>::new();
    let mut shortcut = ShortcutState::default();
    let mut next_device_id = 1_u64;
    let shortcut_chord = loop {
        match server.poll_peer()? {
            PeerChange::Connected => {
                if !server.send_state(shortcut.phase()) {
                    return Ok(());
                }
            }
            PeerChange::Configured(shortcut_chord) => break shortcut_chord,
            PeerChange::Disconnected => return Ok(()),
            PeerChange::None => {}
        }
        thread::sleep(EVENT_POLL_INTERVAL);
    };

    let mut next_scan = Instant::now();
    let mut next_heartbeat = Instant::now();

    loop {
        match server.poll_peer()? {
            PeerChange::Connected => {}
            PeerChange::Configured(_) => return Ok(()),
            PeerChange::Disconnected => return Ok(()),
            PeerChange::None => {}
        }

        if Instant::now() >= next_scan {
            reconcile_devices(
                &config,
                shortcut_chord,
                &sender,
                &mut active_devices,
                &mut shortcut,
                &mut server,
                &mut next_device_id,
            )?;
            next_scan = Instant::now() + DEVICE_SCAN_INTERVAL;
        }

        if Instant::now() >= next_heartbeat {
            if !server.send_state(shortcut.phase()) {
                return Ok(());
            }
            next_heartbeat = Instant::now() + HEARTBEAT_INTERVAL;
        }

        if let Ok(message) = receiver.recv_timeout(EVENT_POLL_INTERVAL) {
            if !handle_device_message(message, &mut active_devices, &mut shortcut, &mut server) {
                return Ok(());
            }
            while let Ok(message) = receiver.try_recv() {
                if !handle_device_message(message, &mut active_devices, &mut shortcut, &mut server)
                {
                    return Ok(());
                }
            }
        }
    }
}

fn reconcile_devices(
    config: &Config,
    shortcut_chord: ShortcutChord,
    sender: &Sender<DeviceMessage>,
    active_devices: &mut HashMap<PathBuf, u64>,
    shortcut: &mut ShortcutState,
    server: &mut ShortcutServer,
    next_device_id: &mut u64,
) -> io::Result<()> {
    let discovered = scan_event_paths(&config.input_directory)?;
    let removed = active_devices
        .keys()
        .filter(|path| !discovered.contains(*path))
        .cloned()
        .collect::<Vec<_>>();

    for path in removed {
        if let Some(id) = active_devices.remove(&path) {
            for transition in shortcut.apply(id, DeviceSignal::Lost) {
                if !server.send_state(transition) {
                    return Ok(());
                }
            }
        }
    }

    for path in discovered {
        if active_devices.contains_key(&path) {
            continue;
        }

        let Some((device, chord)) = open_eligible_keyboard(&path, shortcut_chord)? else {
            continue;
        };
        let id = *next_device_id;
        *next_device_id = next_device_id.wrapping_add(1);
        active_devices.insert(path.clone(), id);
        if chord.is_pressed() {
            for transition in shortcut.apply(id, DeviceSignal::Pressed) {
                if !server.send_state(transition) {
                    return Ok(());
                }
            }
        }
        spawn_device_reader(device, path, id, chord, sender.clone());
    }

    Ok(())
}

fn scan_event_paths(input_directory: &Path) -> io::Result<HashSet<PathBuf>> {
    let mut paths = HashSet::new();
    for entry in fs::read_dir(input_directory)? {
        let entry = entry?;
        let name = entry.file_name();
        let Some(name) = name.to_str() else {
            continue;
        };
        let is_event = name.strip_prefix("event").is_some_and(|suffix| {
            !suffix.is_empty() && suffix.bytes().all(|byte| byte.is_ascii_digit())
        });
        if !is_event {
            continue;
        }
        let is_keyboard = match is_udev_keyboard(&entry.path()) {
            Ok(is_keyboard) => is_keyboard,
            Err(error) if error.kind() == io::ErrorKind::NotFound => false,
            Err(error) => return Err(error),
        };
        if is_keyboard {
            paths.insert(entry.path());
        }
    }
    Ok(paths)
}

fn is_udev_keyboard(path: &Path) -> io::Result<bool> {
    let device_number = fs::metadata(path)?.rdev();
    let major = ((device_number & 0x0000_0000_000f_ff00) >> 8)
        | ((device_number & 0xffff_f000_0000_0000) >> 32);
    let minor =
        (device_number & 0x0000_0000_0000_00ff) | ((device_number & 0x0000_0fff_fff0_0000) >> 12);
    let database_path = PathBuf::from(format!("/run/udev/data/c{major}:{minor}"));
    let contents = match fs::read_to_string(database_path) {
        Ok(contents) => contents,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(false),
        Err(error) => return Err(error),
    };

    Ok(contents.lines().any(|line| line == "E:ID_INPUT_KEYBOARD=1"))
}

fn open_eligible_keyboard(
    path: &Path,
    shortcut: ShortcutChord,
) -> io::Result<Option<(File, ChordState)>> {
    let device = match File::open(path) {
        Ok(device) => device,
        Err(error) if error.kind() == io::ErrorKind::PermissionDenied => return Ok(None),
        Err(error) => return Err(error),
    };
    let capabilities = key_capabilities(&device)?;
    let modifier_supported = |modifier, keys: &[u16]| {
        !shortcut.requires(modifier)
            || keys.iter().any(|key| bit_is_set(&capabilities, *key))
    };
    let eligible = bit_is_set(&capabilities, shortcut.trigger())
        && modifier_supported(MODIFIER_CONTROL, &CONTROL_KEYS)
        && modifier_supported(MODIFIER_ALT, &ALT_KEYS)
        && modifier_supported(MODIFIER_SHIFT, &SHIFT_KEYS)
        && modifier_supported(MODIFIER_SUPER, &SUPER_KEYS)
        && LETTER_KEYS
            .iter()
            .all(|letter| bit_is_set(&capabilities, *letter));

    if !eligible {
        return Ok(None);
    }

    let chord = ChordState::from_pressed_keys(
        shortcut,
        pressed_shortcut_keys(&device, shortcut)?,
    );
    Ok(Some((device, chord)))
}

fn key_capabilities(device: &File) -> io::Result<Vec<u8>> {
    let mut bitmap = vec![0_u8; usize::from(KEY_MAX / 8 + 1)];
    let request = eviocgbit(EV_KEY, bitmap.len());
    // SAFETY: EVIOCGBIT writes at most the encoded bitmap length to this live
    // allocation, and the file descriptor remains open during the call.
    let result = unsafe {
        ioctl(
            device.as_raw_fd(),
            request,
            bitmap.as_mut_ptr().cast::<c_void>(),
        )
    };
    if result == -1 {
        return Err(io::Error::last_os_error());
    }
    Ok(bitmap)
}

fn bit_is_set(bitmap: &[u8], code: u16) -> bool {
    bitmap
        .get(usize::from(code / 8))
        .is_some_and(|byte| byte & (1 << (code % 8)) != 0)
}

fn spawn_device_reader(
    mut device: File,
    path: PathBuf,
    id: u64,
    chord: ChordState,
    sender: Sender<DeviceMessage>,
) {
    thread::spawn(move || {
        let result = observe_device(&mut device, id, &path, chord, &sender);
        let message = match result {
            Ok(()) => DeviceMessage::Signal {
                id,
                path,
                signal: DeviceSignal::Lost,
            },
            Err(error) => DeviceMessage::Failed { id, path, error },
        };
        let _ = sender.send(message);
    });
}

fn observe_device(
    device: &mut File,
    id: u64,
    path: &Path,
    mut chord: ChordState,
    sender: &Sender<DeviceMessage>,
) -> io::Result<()> {
    let mut sync_lost = false;

    while let Some(event) = read_event(device)? {
        if sync_lost {
            if event.event_type == EV_SYN && event.code == SYN_REPORT {
                let shortcut = chord.shortcut();
                for signal in
                    chord.replace_pressed_keys(pressed_shortcut_keys(device, shortcut)?)
                {
                    send_signal(sender, id, path, signal)?;
                }
                sync_lost = false;
            }
            continue;
        }
        if event.event_type == EV_SYN && event.code == SYN_DROPPED {
            sync_lost = true;
            continue;
        }
        if event.event_type != EV_KEY {
            continue;
        }

        for signal in chord.apply(event.code, event.value) {
            send_signal(sender, id, path, signal)?;
        }
    }

    Ok(())
}

fn send_signal(
    sender: &Sender<DeviceMessage>,
    id: u64,
    path: &Path,
    signal: DeviceSignal,
) -> io::Result<()> {
    sender
        .send(DeviceMessage::Signal {
            id,
            path: path.to_owned(),
            signal,
        })
        .map_err(|_| io::Error::new(io::ErrorKind::BrokenPipe, "daemon stopped"))
}

fn read_event(reader: &mut impl Read) -> io::Result<Option<InputEvent>> {
    let mut event = MaybeUninit::<InputEvent>::uninit();
    // SAFETY: InputEvent is a C-layout plain-data representation of Linux's
    // input_event; MaybeUninit is assumed initialized only after every byte is read.
    let bytes = unsafe {
        std::slice::from_raw_parts_mut(event.as_mut_ptr().cast::<u8>(), size_of::<InputEvent>())
    };
    let mut read = 0;

    while read < bytes.len() {
        match reader.read(&mut bytes[read..])? {
            0 if read == 0 => return Ok(None),
            0 => {
                return Err(io::Error::new(
                    io::ErrorKind::UnexpectedEof,
                    "partial evdev event",
                ));
            }
            count => read += count,
        }
    }

    // SAFETY: the loop above filled the complete InputEvent byte representation.
    Ok(Some(unsafe { event.assume_init() }))
}

fn pressed_shortcut_keys(device: &File, shortcut: ShortcutChord) -> io::Result<Vec<u16>> {
    let mut bitmap = vec![0_u8; usize::from(KEY_MAX / 8 + 1)];
    // SAFETY: EVIOCGKEY writes at most the encoded bitmap length to this live
    // allocation, and the file descriptor remains open during the call.
    let result = unsafe {
        ioctl(
            device.as_raw_fd(),
            eviocgkey(bitmap.len()),
            bitmap.as_mut_ptr().cast::<c_void>(),
        )
    };
    if result == -1 {
        return Err(io::Error::last_os_error());
    }
    Ok((0..=KEY_MAX)
        .filter(|key| shortcut.is_relevant_key(*key) && bit_is_set(&bitmap, *key))
        .collect())
}

fn handle_device_message(
    message: DeviceMessage,
    active_devices: &mut HashMap<PathBuf, u64>,
    shortcut: &mut ShortcutState,
    server: &mut ShortcutServer,
) -> bool {
    let (id, path, signal, failure) = match message {
        DeviceMessage::Signal { id, path, signal } => (id, path, signal, None),
        DeviceMessage::Failed { id, path, error } => (id, path, DeviceSignal::Lost, Some(error)),
    };
    if active_devices.get(&path) != Some(&id) {
        return true;
    }
    if matches!(signal, DeviceSignal::Lost) {
        active_devices.remove(&path);
    }
    let transitions = shortcut.apply(id, signal);
    if let Some(error) = failure {
        eprintln!("humm-shortcutd: {}: {error}", path.display());
    }
    transitions
        .into_iter()
        .all(|transition| server.send_state(transition))
}

const IOC_NRBITS: u32 = 8;
const IOC_TYPEBITS: u32 = 8;
const IOC_SIZEBITS: u32 = 14;
const IOC_NRSHIFT: u32 = 0;
const IOC_TYPESHIFT: u32 = IOC_NRSHIFT + IOC_NRBITS;
const IOC_SIZESHIFT: u32 = IOC_TYPESHIFT + IOC_TYPEBITS;
const IOC_DIRSHIFT: u32 = IOC_SIZESHIFT + IOC_SIZEBITS;
const IOC_READ: u32 = 2;

const fn ioc(direction: u32, kind: u8, number: u8, size: usize) -> c_ulong {
    ((direction << IOC_DIRSHIFT)
        | ((kind as u32) << IOC_TYPESHIFT)
        | ((number as u32) << IOC_NRSHIFT)
        | ((size as u32) << IOC_SIZESHIFT)) as c_ulong
}

const fn eviocgbit(event_type: u16, size: usize) -> c_ulong {
    ioc(IOC_READ, b'E', 0x20 + event_type as u8, size)
}

const fn eviocgkey(size: usize) -> c_ulong {
    ioc(IOC_READ, b'E', 0x18, size)
}

unsafe extern "C" {
    fn ioctl(file_descriptor: i32, request: c_ulong, ...) -> i32;
}
