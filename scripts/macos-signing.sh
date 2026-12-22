#!/usr/bin/env bash
# Signature et notarisation de l'application et du serveur macOS, en CI (release.yml). Sans le
# secret APPLE_CERTIFICATE, ne fait rien : signature ad hoc de tauri.conf.json, comme en local.
# Marche à suivre et secrets : docs/SIGNATURE.md. (Même principe que le script de Gitsune.)
#
#   scripts/macos-signing.sh setup            trousseau temporaire, certificat importé,
#                                             variables pour Tauri (GITHUB_ENV)
#   scripts/macos-signing.sh binary <fichier> signe et notarise un exécutable seul (serveur)
#   scripts/macos-signing.sh verify <.app>    contrôle la signature et la notarisation
#   scripts/macos-signing.sh cleanup          supprime le trousseau temporaire et la clé
#
# Variables lues par `setup` (secrets) :
#   APPLE_CERTIFICATE           certificat « Developer ID Application » (.p12 en base64)
#   APPLE_CERTIFICATE_PASSWORD  mot de passe du .p12
#   APPLE_API_ISSUER, APPLE_API_KEY, APPLE_API_PRIVATE_KEY
#                               clé d'API App Store Connect (contenu du fichier .p8)
#
# Les journaux d'Actions sont publics : ne jamais y afficher le contenu d'un secret.
set -euo pipefail

TEMP="${RUNNER_TEMP:-/tmp}"
KEYCHAIN="$TEMP/loginu-signature.keychain-db"
KEYS="$TEMP/private_keys"

# Variable pour les étapes suivantes du job.
export_env() {
  echo "$1=$2" >> "$GITHUB_ENV"
}

setup() {
  if [[ -z "${APPLE_CERTIFICATE:-}" ]]; then
    echo "::notice::Pas de certificat Apple (secret APPLE_CERTIFICATE) : signature ad hoc, sans notarisation."
    return
  fi
  if [[ -z "${APPLE_API_KEY:-}" || -z "${APPLE_API_ISSUER:-}" || -z "${APPLE_API_PRIVATE_KEY:-}" ]]; then
    echo "::error::Certificat présent, mais secrets de notarisation incomplets (APPLE_API_ISSUER, APPLE_API_KEY, APPLE_API_PRIVATE_KEY)."
    exit 1
  fi

  # Trousseau temporaire, déverrouillé pour la durée du job, ajouté à la liste de recherche
  # (codesign et Tauri y trouvent l'identité).
  local password p12="$TEMP/loginu-certificat.p12"
  password="$(openssl rand -base64 24)"
  echo "::add-mask::$password"
  umask 077
  echo "$APPLE_CERTIFICATE" | base64 --decode > "$p12"
  security create-keychain -p "$password" "$KEYCHAIN"
  security set-keychain-settings -lut 21600 "$KEYCHAIN"
  security unlock-keychain -p "$password" "$KEYCHAIN"
  security import "$p12" -P "${APPLE_CERTIFICATE_PASSWORD:-}" -A -t cert -f pkcs12 -k "$KEYCHAIN"
  rm -f "$p12"
  # Sans cela, codesign demanderait l'autorisation d'utiliser la clé (fenêtre impossible en CI).
  security set-key-partition-list -S apple-tool:,apple: -s -k "$password" "$KEYCHAIN" > /dev/null
  # shellcheck disable=SC2046 # liste de trousseaux : un mot par trousseau
  security list-keychains -d user -s "$KEYCHAIN" $(security list-keychains -d user | tr -d '"')

  # Identité : empreinte SHA-1 du certificat « Developer ID Application » importé. Dans
  # APPLE_SIGNING_IDENTITY, elle remplace le `signingIdentity` de tauri.conf.json.
  local identity
  identity="$(security find-identity -v -p codesigning "$KEYCHAIN" |
    awk '/Developer ID Application/ && !found { print $2; found = 1 }')"
  if [[ -z "$identity" ]]; then
    echo "::error::Aucun certificat « Developer ID Application » valide, avec sa clé privée, dans APPLE_CERTIFICATE."
    exit 1
  fi
  export_env APPLE_SIGNING_IDENTITY "$identity"
  echo "Certificat « Developer ID Application » importé."

  local key="$KEYS/AuthKey_${APPLE_API_KEY}.p8"
  mkdir -p "$KEYS"
  printf '%s\n' "$APPLE_API_PRIVATE_KEY" > "$key"
  # Contrôles avant la compilation : clé lisible, puis identifiants acceptés par Apple (sans
  # afficher l'historique des notarisations, les journaux sont publics).
  if ! openssl pkey -in "$key" -noout 2> /dev/null; then
    echo "::error::APPLE_API_PRIVATE_KEY n'est pas une clé lisible : y mettre tout le texte du fichier .p8, lignes BEGIN et END comprises."
    exit 1
  fi
  if ! xcrun notarytool history --key "$key" --key-id "$APPLE_API_KEY" --issuer "$APPLE_API_ISSUER" > /dev/null; then
    echo "::error::Identifiants de notarisation refusés par Apple : vérifier que APPLE_API_KEY et APPLE_API_ISSUER vont avec la clé."
    exit 1
  fi
  export_env APPLE_API_ISSUER "$APPLE_API_ISSUER"
  export_env APPLE_API_KEY "$APPLE_API_KEY"
  export_env APPLE_API_KEY_PATH "$key"
  echo "Clé d'API de notarisation prête."
}

# Un exécutable seul ne peut pas porter le ticket de notarisation (« staple ») : macOS le
# demande à Apple au premier lancement.
binary() {
  if [[ -z "${APPLE_SIGNING_IDENTITY:-}" ]]; then
    echo "Pas de certificat : $1 garde sa signature ad hoc."
    return
  fi
  codesign --force --options runtime --timestamp --sign "$APPLE_SIGNING_IDENTITY" "$1"
  codesign --verify --strict "$1"

  local zip result status id
  local auth=(--key "$APPLE_API_KEY_PATH" --key-id "$APPLE_API_KEY" --issuer "$APPLE_API_ISSUER")
  zip="$TEMP/$(basename "$1").zip"
  ditto -c -k "$1" "$zip"
  result="$(xcrun notarytool submit "$zip" "${auth[@]}" --wait --timeout 30m --output-format json)"
  rm -f "$zip"
  status="$(jq -r '.status' <<< "$result")"
  if [[ "$status" != Accepted ]]; then
    echo "::error::Notarisation de $(basename "$1") refusée : $status"
    id="$(jq -r '.id' <<< "$result")"
    xcrun notarytool log "$id" "${auth[@]}" || true
    exit 1
  fi
  echo "$(basename "$1") : signé et notarisé."
}

verify() {
  if [[ -z "${APPLE_SIGNING_IDENTITY:-}" ]]; then
    echo "Pas de certificat : rien à contrôler."
    return
  fi
  codesign --verify --deep --strict "$1"
  xcrun stapler validate -q "$1"
  spctl --assess --type execute "$1"
  echo "$(basename "$1") : signature, notarisation et Gatekeeper validés."
}

cleanup() {
  if [[ -f "$KEYCHAIN" ]]; then
    security delete-keychain "$KEYCHAIN" || true
  fi
  rm -rf "$KEYS" "$TEMP/loginu-certificat.p12"
}

case "${1:-}" in
  setup) setup ;;
  binary) binary "${2:?fichier à signer}" ;;
  verify) verify "${2:?application à contrôler}" ;;
  cleanup) cleanup ;;
  *)
    echo "Usage : $0 setup | binary <fichier> | verify <application> | cleanup" >&2
    exit 2
    ;;
esac
