# .NET companion shipped with Loginu

This folder receives the published `loginu-dotnet` (profiler, `run`, `env`, `ef6`), with its
`hook/` (startup hook) and `ef6/` (EF6 interceptor for .NET Framework) folders. It is copied
into the application's resources (`dotnet/`), where Loginu starts it with
`dotnet loginu-dotnet.dll`.

```bash
npm run dotnet:bundle   # dotnet publish dotnet/src/Loginu.Profiler -o src-tauri/resources/dotnet
```

The installer build (`.github/workflows/release.yml`) does this before `tauri build`. Only this
file is tracked by git.
