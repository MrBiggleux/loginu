//! Réception syslog (RFC 5424, et RFC 3164 précédé de sa priorité) sur le même port en UDP
//! et en TCP, comme rsyslog, syslog-ng, les équipements réseau ou les serveurs Linux
//! l'envoient. Un flux par émetteur (`syslog-<ip>`), lu avec le format « Syslog ».

use std::net::SocketAddr;

use loginu_core::stream::{self, sanitize_name};
use loginu_core::FormatKind;
use tokio::io::AsyncReadExt;
use tokio::net::{TcpListener, TcpStream, UdpSocket};

/// Taille au-delà de laquelle un message TCP sans fin de ligne est coupé.
const MAX_MESSAGE: usize = 256 * 1024;

/// UDP (RFC 5426) : un message par datagramme. Certains émetteurs en regroupent
/// plusieurs, un par ligne : une ligne qui ne commence pas par `<` prolonge la précédente.
pub(crate) async fn receive_udp(socket: UdpSocket) {
    let mut buffer = vec![0u8; 65_536];
    loop {
        let Ok((len, remote)) = socket.recv_from(&mut buffer).await else {
            continue;
        };
        let mut messages: Vec<Vec<u8>> = Vec::new();
        for line in buffer[..len].split(|&c| c == b'\n') {
            match messages.last_mut() {
                Some(last) if !line.starts_with(b"<") => {
                    last.push(b'\n');
                    last.extend_from_slice(line);
                }
                _ => messages.push(line.to_vec()),
            }
        }
        append(&messages, remote, "udp");
    }
}

/// TCP (RFC 6587) : une tâche par connexion.
pub(crate) async fn accept_tcp(listener: TcpListener) {
    loop {
        if let Ok((socket, remote)) = listener.accept().await {
            tokio::spawn(read_tcp(socket, remote));
        }
    }
}

async fn read_tcp(mut socket: TcpStream, remote: SocketAddr) {
    let mut buffer = Vec::new();
    let mut chunk = vec![0u8; 16 * 1024];
    loop {
        match socket.read(&mut chunk).await {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                buffer.extend_from_slice(&chunk[..n]);
                let messages = split_frames(&mut buffer);
                append(&messages, remote, "tcp");
            }
        }
    }
    // Connexion fermée : ce qui reste est un dernier message.
    append(&[buffer], remote, "tcp");
}

/// Messages complets du tampon ; le reste attend la suite. Deux découpages (RFC 6587) :
/// comptage d'octets (`LONGUEUR <PRI>…`) ou fin de ligne (LF, ou NUL pour certains
/// émetteurs).
pub(crate) fn split_frames(buffer: &mut Vec<u8>) -> Vec<Vec<u8>> {
    let mut messages = Vec::new();
    let mut start = 0;
    while start < buffer.len() {
        let rest = &buffer[start..];
        let digits = rest.iter().take_while(|c| c.is_ascii_digit()).count();
        let counted = (1..=7).contains(&digits) && rest.get(digits) == Some(&b' ');
        if counted && matches!(rest.get(digits + 1), Some(b'<') | None) {
            let len: usize = std::str::from_utf8(&rest[..digits])
                .ok()
                .and_then(|n| n.parse().ok())
                .unwrap_or(0);
            let end = digits + 1 + len;
            if rest.len() < end {
                break;
            }
            messages.push(rest[digits + 1..end].to_vec());
            start += end;
            continue;
        }
        match rest.iter().position(|&c| c == b'\n' || c == 0) {
            Some(end) => {
                messages.push(rest[..end].to_vec());
                start += end + 1;
            }
            None => {
                if rest.len() > MAX_MESSAGE {
                    messages.push(rest.to_vec());
                    start = buffer.len();
                }
                break;
            }
        }
    }
    buffer.drain(..start);
    messages
}

/// Une ligne par évènement, prête pour le décodeur : texte en UTF-8 (ou Windows-1252),
/// fins de ligne internes remplacées par « ⏎ ». `None` pour un message vide.
pub(crate) fn normalize(message: &[u8]) -> Option<String> {
    let text = loginu_core::encoding::decode_text(message);
    let text = text
        .trim_start_matches('\u{feff}')
        .trim_end_matches(['\r', '\n', '\0', ' ']);
    if text.trim().is_empty() {
        return None;
    }
    Some(text.replace("\r\n", "\n").replace('\n', " ⏎ "))
}

fn append(messages: &[Vec<u8>], remote: SocketAddr, protocol: &str) {
    let mut lines = Vec::new();
    let mut events = 0;
    for line in messages.iter().filter_map(|m| normalize(m)) {
        lines.extend_from_slice(line.as_bytes());
        lines.push(b'\n');
        events += 1;
    }
    if events > 0 {
        stream::append(
            &sanitize_name(&format!("syslog-{}", remote.ip())),
            FormatKind::Syslog5424,
            protocol,
            &remote.to_string(),
            &lines,
            events,
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn frames(buffer: &mut Vec<u8>) -> Vec<String> {
        split_frames(buffer)
            .iter()
            .map(|m| String::from_utf8_lossy(m).into_owned())
            .collect()
    }

    #[test]
    fn splits_octet_counted_and_line_framed_messages() {
        let mut buffer = b"<13>1 - a b - - - un\n<13>1 - a b - - - deux\0".to_vec();
        assert_eq!(
            frames(&mut buffer),
            ["<13>1 - a b - - - un", "<13>1 - a b - - - deux"]
        );
        assert!(buffer.is_empty());

        // Comptage d'octets : le message peut contenir une fin de ligne ; la suite attend.
        let message = "<14>1 - a b - - - ligne 1\nligne 2";
        let mut buffer =
            format!("{} {message}{} <14>1 - a", message.len(), message.len()).into_bytes();
        assert_eq!(frames(&mut buffer), [message]);
        assert_eq!(buffer, format!("{} <14>1 - a", message.len()).into_bytes());
        buffer.extend_from_slice(&message.as_bytes()[9..]);
        assert_eq!(frames(&mut buffer), [message]);
        assert!(buffer.is_empty());

        // Fin de ligne manquante : on attend.
        let mut buffer = b"<13>Oct 19 09:41:02 srv su: en cours".to_vec();
        assert!(frames(&mut buffer).is_empty());
        assert_eq!(buffer.len(), 36);
    }

    #[test]
    fn normalizes_messages_to_single_lines() {
        assert_eq!(
            normalize(b"<13>1 - a b - - - un\r\ndeux\r\n").as_deref(),
            Some("<13>1 - a b - - - un ⏎ deux")
        );
        assert_eq!(
            normalize(b"<13>Oct 19 09:41:02 srv app: op\xe9ration").as_deref(),
            Some("<13>Oct 19 09:41:02 srv app: opération")
        );
        assert_eq!(normalize(b" \r\n\0"), None);
    }
}
