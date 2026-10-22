# Compagnon .NET livré avec Loginu

Ce dossier reçoit `loggy-dotnet` publié (profileur, `run`, `env`, `ef6`), avec ses dossiers
`hook/` (startup hook) et `ef6/` (intercepteur EF6 pour .NET Framework). Il est copié dans les
ressources de l'application (`dotnet/`), où Loginu le lance par `dotnet loggy-dotnet.dll`.

```bash
npm run dotnet:bundle   # dotnet publish dotnet/src/Loggy.Profiler -o src-tauri/resources/dotnet
```

La construction des installateurs (`.github/workflows/release.yml`) le fait avant
`tauri build`. Seul ce fichier est suivi par git.
