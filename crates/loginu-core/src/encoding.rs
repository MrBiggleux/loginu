//! Encodages des fichiers :
//! - UTF-16 (ERRORLOG de SQL Server, journaux de certains outils Windows), repéré par son
//!   BOM et transcodé en UTF-8 à la lecture : le découpage en lignes et les décodeurs ne
//!   voient que de l'UTF-8 ;
//! - sans BOM, chaque ligne (ou bloc log4j) est lue en UTF-8 si elle est valide, sinon en
//!   Windows-1252 (anciennes applications Windows : `é` sur un seul octet). La décision par
//!   ligne convient au suivi en direct (un fichier peut ne contenir que de l'ASCII au
//!   début) et aux fichiers qui mélangent les deux.

use std::borrow::Cow;
use std::fmt;

use encoding_rs::{Encoding, UTF_8, WINDOWS_1252};

/// Texte d'une ligne ou d'un bloc sans BOM : UTF-8 s'il est valide, sinon Windows-1252.
pub fn decode_text(bytes: &[u8]) -> Cow<'_, str> {
    match std::str::from_utf8(bytes) {
        Ok(text) => Cow::Borrowed(text),
        Err(_) => WINDOWS_1252.decode_without_bom_handling(bytes).0,
    }
}

/// Transcodage progressif : un caractère coupé entre deux lectures (octet impair, paire
/// de substitution) est gardé pour la lecture suivante.
pub(crate) struct Transcoder(encoding_rs::Decoder);

impl fmt::Debug for Transcoder {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "Transcoder({})", self.0.encoding().name())
    }
}

impl Transcoder {
    /// Début de fichier : longueur du BOM à sauter et transcodeur si le fichier n'est pas
    /// en UTF-8. Sans BOM, le fichier est lu en UTF-8.
    pub fn sniff(start: &[u8]) -> (usize, Option<Self>) {
        match Encoding::for_bom(start) {
            Some((encoding, bom)) if encoding != UTF_8 => {
                (bom, Some(Self(encoding.new_decoder_without_bom_handling())))
            }
            Some((_, bom)) => (bom, None),
            None => (0, None),
        }
    }

    pub fn decode(&mut self, data: &[u8]) -> Vec<u8> {
        let capacity = self
            .0
            .max_utf8_buffer_length(data.len())
            .unwrap_or(data.len() * 3);
        let mut text = String::with_capacity(capacity);
        let _ = self.0.decode_to_string(data, &mut text, false);
        text.into_bytes()
    }
}

/// Texte d'un échantillon de début de fichier (détection du format), quel que soit son
/// encodage.
pub(crate) fn sample_text(bytes: &[u8]) -> String {
    match Transcoder::sniff(bytes) {
        (bom, Some(mut transcoder)) => {
            String::from_utf8(transcoder.decode(&bytes[bom..])).unwrap_or_default()
        }
        // Ligne par ligne, comme à la lecture.
        (bom, None) => bytes[bom..]
            .split(|&b| b == b'\n')
            .map(decode_text)
            .collect::<Vec<_>>()
            .join("\n"),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn utf16le(text: &str) -> Vec<u8> {
        let mut bytes = vec![0xFF, 0xFE];
        bytes.extend(text.encode_utf16().flat_map(u16::to_le_bytes));
        bytes
    }

    #[test]
    fn decodes_utf16_split_anywhere() {
        let bytes = utf16le("Démarrage 🚀\r\nfin");
        let (bom, transcoder) = Transcoder::sniff(&bytes);
        let mut transcoder = transcoder.unwrap();
        // Coupé en plein caractère, puis en pleine paire de substitution.
        let mut out = transcoder.decode(&bytes[bom..5]);
        out.extend(transcoder.decode(&bytes[5..25]));
        out.extend(transcoder.decode(&bytes[25..]));
        assert_eq!(String::from_utf8(out).unwrap(), "Démarrage 🚀\r\nfin");
    }

    #[test]
    fn reads_windows_1252_lines_and_keeps_valid_utf8() {
        assert_eq!(
            decode_text(b"Op\xe9ration termin\xe9e \x80 12"),
            "Opération terminée € 12"
        );
        assert_eq!(
            decode_text("Opération déjà faite".as_bytes()),
            "Opération déjà faite"
        );
        assert!(matches!(decode_text(b"ascii"), Cow::Borrowed("ascii")));
        // Un fichier qui mélange les deux : chaque ligne est lue dans son encodage.
        assert_eq!(sample_text(b"caf\xe9\ncr\xc3\xa8me\n"), "café\ncrème\n");
    }

    #[test]
    fn keeps_utf8_and_strips_its_bom() {
        assert_eq!(Transcoder::sniff(b"\xEF\xBB\xBFabc").0, 3);
        assert!(Transcoder::sniff(b"\xEF\xBB\xBFabc").1.is_none());
        assert!(Transcoder::sniff(b"abc").1.is_none());
        assert_eq!(sample_text(&utf16le("a\nb")), "a\nb");
        assert_eq!(sample_text(b"\xEF\xBB\xBFa\nb"), "a\nb");
    }
}
