# Compagnons .NET de Loggy

Outils et bibliothèques .NET qui envoient à Loggy ce que les fichiers de log ne disent pas.

| Projet                                                           | Rôle                                                                        |
| ---------------------------------------------------------------- | --------------------------------------------------------------------------- |
| [`src/Loggy.Profiler`](src/Loggy.Profiler)                       | `loggy-dotnet` : profileur CPU en direct d'une application .NET (EventPipe) |
| [`src/Loggy.EntityFrameworkCore`](src/Loggy.EntityFrameworkCore) | Requêtes SQL d'EF Core envoyées à Loggy (intercepteur)                      |
| [`src/Loggy.EntityFramework6`](src/Loggy.EntityFramework6)       | Requêtes SQL d'EF6 (.NET Framework 4.6.2 et plus, et .NET)                  |
| [`src/Loggy.Sql`](src/Loggy.Sql)                                 | Cœur commun : évènement SQL, masquage des paramètres, envoi en arrière-plan |

Prérequis : SDK .NET 8. Vérifications :

```bash
dotnet test dotnet/Loggy.sln
```

## `loggy-dotnet` : profileur CPU en direct

S'attache à un processus .NET Core 3 et plus par son port de diagnostic (même utilisateur, sans
droits d'administrateur), active l'échantillonnage (`Microsoft-DotNETCore-SampleProfiler` :
la pile de chaque thread environ toutes les millisecondes) et envoie les piles à la réception
HTTP de Loggy (`POST /ingest/{source}`), où le panneau **Profil** en montre le flame graph.

```bash
dotnet pack dotnet/src/Loggy.Profiler -c Release
dotnet tool install --global loggy-dotnet --add-source dotnet/nupkg

loggy-dotnet ps                                   # processus .NET de l'utilisateur
loggy-dotnet profile --pid 1234                   # vers Loggy (http://localhost:5341)
loggy-dotnet profile --pid 1234 --loggy http://srv-logs:5341 --token …
loggy-dotnet profile --pid 1234 --output profil.jsonl --duration 30
```

Dans l'application de bureau : panneau **Profil** (ou « Flux reçus ») → **Profiler .NET**, avec
la réception HTTP active ; le chemin du compagnon se règle s'il n'est pas dans le `PATH`.

**Fonctionnement.** Le flux EventPipe est enregistré par fenêtres (`--window`, 2 s) : chacune
se termine par le « rundown » du runtime, qui décrit les méthodes compilées, et TraceEvent en
déduit le nom de chaque cadre. La fenêtre suivante démarre aussitôt, pendant que la précédente
est lue, cumulée par 100 ms, thread et pile, puis envoyée : une ligne JSON par pile, avec
`frames` (pile repliée `racine;…;feuille`), `samples`, `weight` (ms), `thread`, `process` et
`pid`. Un envoi raté est retenté à la fenêtre suivante.

**Limites.**

- C'est un échantillonnage : une méthode très courte n'apparaît que si elle est appelée souvent.
- Le surcoût est de quelques pour cent, plus le rundown à chaque fenêtre (une fenêtre plus
  longue le réduit).
- Les threads en attente (verrous, E/S, pool inoccupé) sont ignorés par défaut : `--waits` les
  garde, pour le temps d'une requête plutôt que celui du processeur.
- .NET Framework n'a pas d'EventPipe : il faudrait ETW (comme PerfView), avec des droits
  élevés. En attendant, un profil PerfView converti en speedscope s'ouvre dans Loggy.

## Entity Framework : les requêtes SQL dans Loggy

Successeur moderne d'[EFlogger](https://github.com/Diaver/EFlogger) : un intercepteur EF Core
(`DbCommandInterceptor`) ou EF6 (`IDbCommandInterceptor`) transforme chaque commande en
évènement — texte SQL, paramètres, durée, lignes lues ou modifiées, erreur, DbContext,
origine (requête LINQ, `SaveChanges`…) et activité en cours (`traceId`, `spanId`) — envoyé à
Loggy en arrière-plan.

```csharp
// EF Core (.NET 8 et plus)
builder.Services.AddDbContext<CommandesContext>(o => o
    .UseSqlServer(connectionString)
    .AddLoggy(new Uri("http://localhost:5341")));

// EF6 (.NET Framework 4.6.2 et plus), une fois au démarrage
LoggyEntityFramework6.Install(new LoggySqlOptions { LoggyUrl = new Uri("http://localhost:5341") });
```

Options (`LoggySqlOptions`) :

| Option                                          | Rôle                                                                                                  |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `LoggyUrl`, `Token`, `Source`                   | Réception HTTP de Loggy (bureau ou `loggy-server`), jeton, nom du flux (`sql-<programme>`)            |
| `FilePath`                                      | Fichier JSON lignes, en plus ou à la place du HTTP                                                    |
| `SlowQueryThreshold`                            | Au-delà (500 ms), la requête est en avertissement                                                     |
| `IncludeParameterValues`, `SensitiveParameters` | Valeurs des paramètres ; noms masqués (`password`, `token`, `key`…)                                   |
| `QueueCapacity`, `FlushInterval`                | File d'envoi bornée (les plus anciens sont abandonnés si Loggy est injoignable), envoi chaque seconde |
| `Filter`                                        | Ignore des requêtes                                                                                   |

Chaque requête est une ligne JSON aux champs déjà connus de Loggy : `duration` (barre et règle
« lents »), `operation` = `db`, `type` = `sql`, `rows`, `context`, `commandSource`,
`parameters` (colonnes `parameters:@nom`), `traceId` / `spanId` (corrélation avec la trace et
les logs). Dans le panneau Détail, la requête est mise en forme et colorée. Exemple :
[`samples/efcore-sql.log`](../samples/efcore-sql.log).

**EF Core** : une lecture est envoyée à la fermeture de son lecteur, avec le nombre de lignes
lues et la durée totale (exécution et lecture). **EF6** ne signale pas cette fermeture : la
durée s'arrête au début du résultat, sans le nombre de lignes lues.
