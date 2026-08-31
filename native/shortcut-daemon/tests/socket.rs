use std::fs;
use std::io::{BufRead, BufReader, Write};
use std::os::unix::fs::PermissionsExt;
use std::os::unix::net::UnixStream;
use std::time::Duration;

use humm_shortcutd::{
    PeerChange, ShortcutChord, ShortcutServer, ShortcutTransition, current_uid,
};

#[test]
fn authorized_peer_receives_transitions_over_a_private_socket() {
    let socket_path = std::env::temp_dir().join(format!(
        "humm-shortcutd-{}-{}.sock",
        std::process::id(),
        std::thread::current().name().unwrap_or("socket-test"),
    ));
    let mut server = ShortcutServer::bind(&socket_path, current_uid()).unwrap();
    let client = UnixStream::connect(&socket_path).unwrap();
    client
        .set_read_timeout(Some(Duration::from_secs(1)))
        .unwrap();

    assert_eq!(server.poll_peer().unwrap(), PeerChange::Connected);
    assert!(server.send_state(ShortcutTransition::Pressed));

    let mut client = BufReader::new(client);
    let mut frame = String::new();
    client.read_line(&mut frame).unwrap();
    let fields = frame.split_whitespace().collect::<Vec<_>>();
    assert_eq!(fields[0], "3");
    assert!(!fields[1].is_empty());
    assert_eq!(fields[2..], ["0", "pressed"]);
    client.get_mut().write_all(b"CONFIG 5 57\n").unwrap();
    assert_eq!(
        server.poll_peer().unwrap(),
        PeerChange::Configured(ShortcutChord::default()),
    );
    assert_eq!(
        fs::metadata(&socket_path).unwrap().permissions().mode() & 0o777,
        0o660,
    );

    drop(client);
    assert_eq!(server.poll_peer().unwrap(), PeerChange::Disconnected);
    let replacement = UnixStream::connect(&socket_path).unwrap();
    replacement
        .set_read_timeout(Some(Duration::from_secs(1)))
        .unwrap();
    assert_eq!(server.poll_peer().unwrap(), PeerChange::Connected);
    assert!(server.send_state(ShortcutTransition::Cleared));

    let mut replacement = BufReader::new(replacement);
    frame.clear();
    replacement.read_line(&mut frame).unwrap();
    let fields = frame.split_whitespace().collect::<Vec<_>>();
    assert_eq!(fields[2..], ["1", "cleared"]);
}
