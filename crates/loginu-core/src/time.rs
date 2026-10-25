//! Horodatages : lecture des formats courants vers des millisecondes UTC, et affichage
//! en heure locale. Le parsing est fait à la main (sans essais successifs de formats)
//! car il est appelé pour chaque évènement.

use std::cell::Cell;

use chrono::{Datelike, Local, LocalResult, NaiveDate, NaiveDateTime, TimeZone, Utc};

const MONTHS: [&[u8; 3]; 12] = [
    b"Jan", b"Feb", b"Mar", b"Apr", b"May", b"Jun", b"Jul", b"Aug", b"Sep", b"Oct", b"Nov", b"Dec",
];

fn num(bytes: &[u8]) -> Option<u32> {
    if bytes.is_empty() || !bytes.iter().all(u8::is_ascii_digit) {
        return None;
    }
    Some(
        bytes
            .iter()
            .fold(0u32, |n, b| n.wrapping_mul(10) + u32::from(b - b'0')),
    )
}

fn month(bytes: &[u8]) -> Option<u32> {
    MONTHS
        .iter()
        .position(|m| m.eq_ignore_ascii_case(bytes))
        .map(|i| i as u32 + 1)
}

/// Fraction de seconde → millisecondes (`.5` = 500, `.123456` = 123).
fn millis(bytes: &[u8]) -> (u32, usize) {
    let digits = bytes.iter().take_while(|b| b.is_ascii_digit()).count();
    let mut ms = 0;
    for i in 0..3 {
        ms = ms * 10
            + bytes
                .get(i)
                .filter(|_| i < digits)
                .map_or(0, |b| u32::from(b - b'0'));
    }
    (ms, digits)
}

/// Fuseaux nommés courants et non ambigus (PostgreSQL écrit `CEST`, `UTC`…), en heures.
/// CST, IST… désignent plusieurs fuseaux : l'heure est alors considérée comme locale.
const ZONES: [(&[u8], i32); 17] = [
    (b"UTC", 0),
    (b"GMT", 0),
    (b"WET", 0),
    (b"WEST", 1),
    (b"BST", 1),
    (b"CET", 1),
    (b"CEST", 2),
    (b"EET", 2),
    (b"EEST", 3),
    (b"MSK", 3),
    (b"JST", 9),
    (b"EST", -5),
    (b"EDT", -4),
    (b"MST", -7),
    (b"MDT", -6),
    (b"PST", -8),
    (b"PDT", -7),
];

/// Décalage `Z`, `+02:00`, `+0200`, `-05`, ou fuseau nommé (`UTC`, `CEST`…) → secondes.
fn offset(bytes: &[u8]) -> Option<i32> {
    let word = bytes.iter().take_while(|b| b.is_ascii_alphabetic()).count();
    if word >= 3 {
        return ZONES
            .iter()
            .find(|(name, _)| name.eq_ignore_ascii_case(&bytes[..word]))
            .map(|(_, hours)| hours * 3600);
    }
    match bytes.first()? {
        b'Z' | b'z' => Some(0),
        sign @ (b'+' | b'-') => {
            let rest: Vec<u8> = bytes[1..].iter().copied().filter(|b| *b != b':').collect();
            let hours = num(rest.get(0..2)?)? as i32;
            let minutes = rest.get(2..4).and_then(num).unwrap_or(0) as i32;
            let secs = hours * 3600 + minutes * 60;
            Some(if *sign == b'-' { -secs } else { secs })
        }
        _ => None,
    }
}

fn naive(y: u32, mo: u32, d: u32, h: u32, mi: u32, s: u32, ms: u32) -> Option<NaiveDateTime> {
    NaiveDate::from_ymd_opt(y as i32, mo, d)?.and_hms_milli_opt(h, mi, s, ms)
}

thread_local! {
    /// Dernier décalage local calculé, par heure : les logs sont presque toujours
    /// chronologiques, la conversion locale → UTC est donc mise en cache.
    static LOCAL_OFFSET: Cell<(i64, i64)> = const { Cell::new((i64::MIN, 0)) };
}

/// Interprète une date sans fuseau comme une heure locale.
pub fn local_to_utc_ms(dt: NaiveDateTime) -> i64 {
    let as_utc = dt.and_utc().timestamp_millis();
    let hour = as_utc.div_euclid(3_600_000);
    let (cached_hour, cached_offset) = LOCAL_OFFSET.get();
    if cached_hour == hour {
        return as_utc - cached_offset;
    }
    let offset_ms = match Local.from_local_datetime(&dt) {
        LocalResult::Single(t) | LocalResult::Ambiguous(t, _) => {
            i64::from(t.offset().local_minus_utc()) * 1000
        }
        LocalResult::None => 0,
    };
    LOCAL_OFFSET.set((hour, offset_ms));
    as_utc - offset_ms
}

/// Lit un horodatage et le convertit en millisecondes UTC. Formats reconnus :
/// - ISO 8601 et variantes : `2026-06-12 10:38:46,307`, `2026-06-12T10:38:46.307Z`,
///   `2026/06/12 10:38:46.307 +02:00` ;
/// - accès HTTP : `12/Jun/2026:10:38:46 +0200` ;
/// - syslog : `Jun 12 10:38:46` (année courante) ;
/// - ctime (journal d'erreurs d'Apache) : `Fri Jun 12 10:38:46.307123 2026` ;
/// - epoch en secondes (10 chiffres) ou millisecondes (13 chiffres).
///
/// Sans fuseau, l'heure est considérée comme locale.
pub fn parse_timestamp(text: &str) -> Option<i64> {
    let b = text.trim().as_bytes();
    if b.len() < 10 {
        return None;
    }

    if b.iter().all(u8::is_ascii_digit) {
        let value: i64 = text.trim().parse().ok()?;
        return match b.len() {
            13 => Some(value),
            10 => Some(value * 1000),
            _ => None,
        };
    }

    // AAAA-MM-JJ[ T]HH:MM:SS
    if b.len() >= 19
        && matches!(b[4], b'-' | b'/')
        && b[7] == b[4]
        && matches!(b[10], b' ' | b'T')
        && b[13] == b':'
        && b[16] == b':'
    {
        let mut ms = 0;
        let mut i = 19;
        if matches!(b.get(i), Some(b'.' | b',')) {
            let (value, digits) = millis(&b[i + 1..]);
            ms = value;
            i += 1 + digits;
        }
        let dt = naive(
            num(&b[0..4])?,
            num(&b[5..7])?,
            num(&b[8..10])?,
            num(&b[11..13])?,
            num(&b[14..16])?,
            num(&b[17..19])?,
            ms,
        )?;
        while b.get(i) == Some(&b' ') {
            i += 1;
        }
        return Some(match b.get(i..).and_then(offset) {
            Some(secs) => dt.and_utc().timestamp_millis() - i64::from(secs) * 1000,
            None => local_to_utc_ms(dt),
        });
    }

    // JJ/Mmm/AAAA:HH:MM:SS ±zzzz
    if b.len() >= 20 && b[2] == b'/' && b[6] == b'/' && b[11] == b':' {
        let dt = naive(
            num(&b[7..11])?,
            month(&b[3..6])?,
            num(&b[0..2])?,
            num(&b[12..14])?,
            num(&b[15..17])?,
            num(&b[18..20])?,
            0,
        )?;
        let rest = text.trim()[20..].trim_start().as_bytes();
        return Some(match offset(rest) {
            Some(secs) => dt.and_utc().timestamp_millis() - i64::from(secs) * 1000,
            None => local_to_utc_ms(dt),
        });
    }

    // J/M/AAAA H:MM:SS [AM|PM] (cultures .NET : en-US « 5/4/2021 7:14:45 PM »,
    // fr-FR « 13/01/2023 16:05:52 »)
    if let Some(ms) = parse_slashed(text.trim()) {
        return Some(ms);
    }

    // Jjj Mmm JJ HH:MM:SS[.ffffff] AAAA (ctime, journal d'erreurs d'Apache)
    if b.len() >= 24 && b[3] == b' ' && b[7] == b' ' && b[13] == b':' && b[16] == b':' {
        let day_text = std::str::from_utf8(&b[8..10]).ok()?.trim();
        let (ms, digits) = match b.get(19) {
            Some(b'.') => millis(&b[20..]),
            _ => (0, usize::MAX),
        };
        let year_at = if digits == usize::MAX {
            20
        } else {
            21 + digits
        };
        let dt = naive(
            num(b.get(year_at..year_at + 4)?)?,
            month(&b[4..7])?,
            day_text.parse().ok()?,
            num(&b[11..13])?,
            num(&b[14..16])?,
            num(&b[17..19])?,
            ms,
        )?;
        return Some(local_to_utc_ms(dt));
    }

    // Mmm JJ HH:MM:SS (syslog)
    if b.len() >= 15 && b[3] == b' ' && b[9] == b':' && b[12] == b':' {
        let day_text = std::str::from_utf8(&b[4..6]).ok()?.trim();
        let dt = naive(
            Local::now().year() as u32,
            month(&b[0..3])?,
            day_text.parse().ok()?,
            num(&b[7..9])?,
            num(&b[10..12])?,
            num(&b[13..15])?,
            0,
        )?;
        return Some(local_to_utc_ms(dt));
    }

    None
}

/// Dates à barres obliques, dont l'ordre jour/mois dépend de la culture : AM/PM indique
/// l'ordre américain (mois/jour), une valeur > 12 tranche, sinon jour/mois.
fn parse_slashed(text: &str) -> Option<i64> {
    let (date, rest) = text.split_once(' ')?;
    let mut parts = date.split('/');
    let (a, b, year) = (parts.next()?, parts.next()?, parts.next()?);
    if parts.next().is_some() || year.len() != 4 || a.len() > 2 || b.len() > 2 {
        return None;
    }
    let (a, b, year) = (
        num(a.as_bytes())?,
        num(b.as_bytes())?,
        num(year.as_bytes())?,
    );

    let rest = rest.trim();
    let (clock, meridiem) = match rest.rsplit_once(' ') {
        Some((clock, m)) if m.eq_ignore_ascii_case("AM") || m.eq_ignore_ascii_case("PM") => {
            (clock, Some(m.eq_ignore_ascii_case("PM")))
        }
        _ => (rest, None),
    };
    let mut hms = clock.split(':');
    let (h, mi, s) = (hms.next()?, hms.next()?, hms.next()?);
    let (s, ms) = match s.split_once(['.', ',']) {
        Some((s, frac)) => (s, millis(frac.as_bytes()).0),
        None => (s, 0),
    };
    let mut hour = num(h.as_bytes())?;
    if let Some(pm) = meridiem {
        hour = match (hour, pm) {
            (12, false) => 0,
            (12, true) => 12,
            (h, true) => h + 12,
            (h, false) => h,
        };
    }

    let month_first = match (a > 12, b > 12) {
        (true, _) => false,
        (_, true) => true,
        _ => meridiem.is_some(),
    };
    let (month, day) = if month_first { (a, b) } else { (b, a) };
    let dt = naive(
        year,
        month,
        day,
        hour,
        num(mi.as_bytes())?,
        num(s.as_bytes())?,
        ms,
    )?;
    Some(local_to_utc_ms(dt))
}

/// Date + heure UTC séparées (format W3C/IIS).
pub fn parse_utc(date: &str, time: &str) -> Option<i64> {
    let text = format!("{date} {time}Z");
    parse_timestamp(&text)
}

/// Affichage en heure locale, à la milliseconde.
pub fn format_local(ms: i64) -> String {
    match Local.timestamp_millis_opt(ms) {
        LocalResult::Single(t) | LocalResult::Ambiguous(t, _) => {
            t.format("%Y-%m-%d %H:%M:%S%.3f").to_string()
        }
        LocalResult::None => Utc
            .timestamp_millis_opt(ms)
            .single()
            .map(|t| t.format("%Y-%m-%d %H:%M:%S%.3f").to_string())
            .unwrap_or_default(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    const BASE: i64 = 1_781_260_726_307; // 2026-06-12T10:38:46.307Z

    #[test]
    fn parses_iso_variants_with_offsets() {
        assert_eq!(parse_timestamp("2026-06-12T10:38:46.307Z"), Some(BASE));
        assert_eq!(
            parse_timestamp("2026-06-12 12:38:46,307 +02:00"),
            Some(BASE)
        );
        assert_eq!(parse_timestamp("2026/06/12 12:38:46.3071+0200"), Some(BASE));
        assert_eq!(parse_timestamp("2026-06-12 10:38:46Z"), Some(BASE - 307));
    }

    #[test]
    fn ctime_and_named_utc_zones() {
        let utc = |text: &str| parse_timestamp(text).unwrap();
        // Journal d'erreurs d'Apache, avec ou sans fraction (heure locale).
        assert_eq!(
            parse_timestamp("Mon Oct 19 09:41:02.118000 2026"),
            parse_timestamp("2026-10-19 09:41:02.118")
        );
        assert_eq!(
            parse_timestamp("Mon Oct  5 09:41:02 2026"),
            parse_timestamp("2026-10-05 09:41:02")
        );
        // PostgreSQL : fuseau nommé UTC ou GMT.
        assert_eq!(
            utc("2026-10-19 07:41:02.118 UTC"),
            utc("2026-10-19T07:41:02.118Z")
        );
        assert_eq!(utc("2026-10-19 07:41:02 GMT"), utc("2026-10-19T07:41:02Z"));
        assert_eq!(utc("2026-10-19 09:41:02 CEST"), utc("2026-10-19T07:41:02Z"));
        assert_eq!(utc("2026-01-19 03:41:02 EST"), utc("2026-01-19T08:41:02Z"));
        // Fuseau ambigu : heure locale.
        assert_eq!(
            parse_timestamp("2026-10-19 09:41:02 CST"),
            parse_timestamp("2026-10-19 09:41:02")
        );
    }

    #[test]
    fn naive_dates_use_local_time() {
        let naive = parse_timestamp("2026-06-12 10:38:46.307").unwrap();
        let expected = local_to_utc_ms(
            NaiveDate::from_ymd_opt(2026, 6, 12)
                .unwrap()
                .and_hms_milli_opt(10, 38, 46, 307)
                .unwrap(),
        );
        assert_eq!(naive, expected);
    }

    #[test]
    fn parses_access_log_epoch_and_w3c() {
        assert_eq!(
            parse_timestamp("12/Jun/2026:12:38:46 +0200"),
            Some(BASE - 307)
        );
        assert_eq!(parse_timestamp("1781260726307"), Some(BASE));
        assert_eq!(parse_timestamp("1781260726"), Some(BASE - 307));
        assert_eq!(parse_utc("2026-06-12", "10:38:46"), Some(BASE - 307));
    }

    #[test]
    fn parses_dotnet_culture_dates() {
        let local = |y, mo, d, h, mi, s| {
            local_to_utc_ms(
                NaiveDate::from_ymd_opt(y, mo, d)
                    .unwrap()
                    .and_hms_opt(h, mi, s)
                    .unwrap(),
            )
        };
        assert_eq!(
            parse_timestamp("5/4/2021 7:14:45 PM"),
            Some(local(2021, 5, 4, 19, 14, 45))
        );
        assert_eq!(
            parse_timestamp("8/3/2021 12:05:00 AM"),
            Some(local(2021, 8, 3, 0, 5, 0))
        );
        assert_eq!(
            parse_timestamp("13/01/2023 16:05:52"),
            Some(local(2023, 1, 13, 16, 5, 52))
        );
        assert_eq!(
            parse_timestamp("02/03/2023 16:05:52"),
            Some(local(2023, 3, 2, 16, 5, 52))
        );
        assert_eq!(
            parse_timestamp("1/13/2023 4:05:52 PM"),
            Some(local(2023, 1, 13, 16, 5, 52))
        );
    }

    #[test]
    fn rejects_garbage() {
        assert_eq!(parse_timestamp("hello world, not a date"), None);
        assert_eq!(parse_timestamp("2026-13-40 99:99:99"), None);
        assert_eq!(parse_timestamp("12:00"), None);
    }
}
