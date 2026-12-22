# macOS signing and notarization

Signed with a **Developer ID Application** certificate and **notarized** by Apple, Loginu opens
normally on macOS. Without that, macOS blocks its first launch, to be allowed in System Settings ›
Privacy & Security.

`release.yml` takes care of it with `scripts/macos-signing.sh`, for the application and for the
macOS server (`loginu-server`), as soon as the secrets below exist. Without them (fork, local
build), the application keeps the ad-hoc signature of `src-tauri/tauri.conf.json`
(`signingIdentity` `-`), which `APPLE_SIGNING_IDENTITY` replaces during a signed build.

## Secrets

Repository › Settings › Secrets and variables › Actions:

| Secret                       | Content                                                               |
| ---------------------------- | --------------------------------------------------------------------- |
| `APPLE_CERTIFICATE`          | the certificate and its private key, `.p12` in base64                 |
| `APPLE_CERTIFICATE_PASSWORD` | the password of the `.p12`                                            |
| `APPLE_API_ISSUER`           | App Store Connect API key: Issuer ID                                  |
| `APPLE_API_KEY`              | App Store Connect API key: Key ID                                     |
| `APPLE_API_PRIVATE_KEY`      | App Store Connect API key: content of the `.p8` file (the whole text) |

- **Certificate**: created in Xcode (Settings › Accounts › Manage Certificates) or on
  developer.apple.com, by the Account Holder. Export it from Keychain Access (**My
  Certificates**, `.p12` format, with a password), then `base64 -i certificate.p12 | pbcopy`. It
  is valid for 5 years; applications already signed stay valid after it expires.
- **API key**: App Store Connect › Users and Access › Integrations › Team Keys, "Developer"
  access. The `.p8` file can only be downloaded once.

With a certificate but an incomplete API key, the job fails rather than publish an application
that macOS would block. The certificate lives in a temporary keychain, deleted at the end of the
job like the key. The name of the certificate is the publisher macOS shows: it is public.

## Verify

Actions › Release › **Run workflow**, macOS only and without a tag: nothing is published, the
files are in the artifacts. The job itself checks the signature, the notarization ticket and
Gatekeeper's answer (`scripts/macos-signing.sh verify`). On a Mac, once installed:

```sh
spctl --assess --verbose=4 /Applications/Loginu.app
# expected: accepted, source=Notarized Developer ID
```

A single executable cannot carry the notarization ticket: for `loginu-server`, macOS asks Apple
for it on the first launch, which needs a connection.

The Windows installers are not signed: SmartScreen shows a warning.
