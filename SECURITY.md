**English** · [Français](SECURITY.fr.md)

# Security

Only the latest released version of Loginu is maintained.

## Reporting a vulnerability

**Do not open a public issue.** Use GitHub's private reporting instead: **Security › Report a
vulnerability** in this repository. Describe the problem, the version concerned and, if you can,
the steps to reproduce it. Leave out anything sensitive (real logs, host names, tokens).

Reports are read by the author only; the fix is published with a release note once available.

## Scope

Loginu is a desktop application: logs, workspaces and settings stay on the computer, passwords,
tokens and API keys in the system keyring. Reports about these are especially welcome:

- a password, token or API key leaving the keyring or the engine, or sent to another host than
  the one it was saved for (logs opened by URL);
- log content sent to an AI provider beyond what the settings allow, or without masking when
  masking is on;
- a file read or written outside what the user chose;
- network reception (HTTP, UDP, syslog, OTLP) reachable from outside the machine when it should
  only listen locally, or `loginu-server` serving files or the API without its token when one is
  set;
- the .NET companion (`loginu-dotnet`, startup hook) attaching to or reading a process the user
  did not pick.
