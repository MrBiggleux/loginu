# Compagnons .NET de Loginu

Outils et bibliothèques .NET qui envoient à Loginu ce que les fichiers de log ne disent pas.

| Projet                                                           | Rôle                                                                         |
| ---------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| [`src/Loggy.Profiler`](src/Loggy.Profiler)                       | `loggy-dotnet` : profileur en direct (EventPipe), `run`, `env`, `ef6`, `sql` |
| [`src/Loggy.StartupHook`](src/Loggy.StartupHook)                 | Startup hook : requêtes EF Core et EF6 d'une application, sans son code      |
| [`src/Loggy.EntityFrameworkCore`](src/Loggy.EntityFrameworkCore) | Requêtes SQL d'EF Core envoyées à Loginu (intercepteur)                      |
| [`src/Loggy.EntityFramework6`](src/Loggy.EntityFramework6)       | Requêtes SQL d'EF6 (.NET Framework 4.6.2 et plus, et .NET)                   |
| [`src/Loggy.Sql`](src/Loggy.Sql)                                 | Cœur commun (sans dépendance) : évènement SQL, masquage, envoi               |

Le compagnon est livré avec l'application de bureau (ressources `dotnet/`) : la machine n'a
besoin que du runtime .NET 8 ou plus, et Loginu exécute lui-même ses commandes (assistant
**Application .NET**, profileur). Pour le développement : SDK .NET 8. Vérifications :

```bash
dotnet test dotnet/Loggy.sln
```

## `loggy-dotnet` : profileur CPU en direct

S'attache à un processus .NET Core 3 et plus par son port de diagnostic (même utilisateur, sans
droits d'administrateur), active l'échantillonnage (`Microsoft-DotNETCore-SampleProfiler` :
la pile de chaque thread environ toutes les millisecondes) et envoie les piles à la réception
HTTP de Loginu (`POST /ingest/{source}`), où le panneau **Profil** en montre le flame graph.

```bash
dotnet pack dotnet/src/Loggy.Profiler -c Release
dotnet tool install --global loggy-dotnet --add-source dotnet/nupkg

loggy-dotnet ps                                   # processus .NET de l'utilisateur
loggy-dotnet profile --pid 1234                   # vers Loginu (http://localhost:5341)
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
  élevés. En attendant, un profil PerfView converti en speedscope s'ouvre dans Loginu.

## Entity Framework : les requêtes SQL dans Loginu

Successeur moderne d'[EFlogger](https://github.com/Diaver/EFlogger) : chaque commande devient un
évènement — texte SQL, paramètres, durée, lignes lues ou modifiées, erreur, DbContext,
origine (requête LINQ, `SaveChanges`…) et activité en cours (`traceId`, `spanId`) — envoyé à
Loginu en arrière-plan. Trois façons de le brancher, de la plus simple à la plus explicite.

### 1. Sans code : `loggy-dotnet run` (.NET 6 et plus)

```bash
loggy-dotnet run src/Acme.Api                      # projet (dotnet run) : requêtes → sql-Acme.Api
loggy-dotnet run bin/Release/net8.0/Acme.Api.dll --console --profile -- --urls http://localhost:5000
```

L'application démarre avec le startup hook de Loginu (`DOTNET_STARTUP_HOOKS`) : il écoute le
DiagnosticListener d'EF Core (toutes versions, sans référence à EF Core) et installe
l'intercepteur d'EF6 au chargement d'EF6. `--console` envoie aussi la sortie console
(`console-<application>`, messages multi-lignes de la console ASP.NET Core regroupés, niveau
de `info:`/`warn:`/`fail:`) ; `--profile` le profil CPU. Arrêter loggy-dotnet arrête
l'application. Dans l'application de bureau : **Application .NET** → **Lancer**.

### 2. Application lancée ailleurs : `loggy-dotnet env`

```bash
loggy-dotnet env --shell powershell        # ou cmd, bash, json, launchSettings
```

Les variables à poser (Visual Studio, IIS, service Windows, conteneur) : `DOTNET_STARTUP_HOOKS`
(chemin du hook livré) et `LOGGY_URL` ; `launchSettings` donne l'extrait
`"environmentVariables"` d'un profil de lancement de Visual Studio.

### 3. .NET Framework (EF6) : `loggy-dotnet ef6 install`

```bash
loggy-dotnet ef6 install C:\inetpub\Acme.Legacy --dry-run   # montre les changements
loggy-dotnet ef6 install C:\inetpub\Acme.Legacy             # site (web.config, bin\)
loggy-dotnet ef6 install C:\Apps\Acme.Desktop.exe            # application (Acme.Desktop.exe.config)
loggy-dotnet ef6 uninstall C:\inetpub\Acme.Legacy
```

Copie `Loggy.EntityFramework6.dll` et `Loggy.Sql.dll` — sans autre dépendance, donc sans
redirection de liaison — dans le dossier des assemblies, et déclare l'intercepteur dans le
`.config` (section `entityFramework` ajoutée si EF6 est configuré par code), après une
sauvegarde `.loggy.bak`. `uninstall` retire l'intercepteur et les seuls fichiers copiés.

```xml
<entityFramework>
  <interceptors>
    <interceptor type="Loggy.EntityFramework6.LoggyEf6Interceptor, Loggy.EntityFramework6">
      <parameters><parameter value="http://localhost:5341" /></parameters>
    </interceptor>
  </interceptors>
</entityFramework>
```

### 4. Dans le code

```csharp
// EF Core (.NET 8 et plus)
builder.Services.AddDbContext<CommandesContext>(o => o
    .UseSqlServer(connectionString)
    .AddLoggy(new Uri("http://localhost:5341")));

// EF6 (.NET Framework 4.6.2 et plus), une fois au démarrage
LoggyEntityFramework6.Install(new LoggySqlOptions { LoggyUrl = new Uri("http://localhost:5341") });
```

Options (`LoggySqlOptions`, ou variables d'environnement pour les branchements sans code :
`LOGGY_URL`, `LOGGY_TOKEN`, `LOGGY_SOURCE`, `LOGGY_FILE`, `LOGGY_SLOW_MS`,
`LOGGY_SQL_VALUES=false`) :

| Option                                          | Rôle                                                                                                   |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `LoggyUrl`, `Token`, `Source`                   | Réception HTTP de Loginu (bureau ou `loggy-server`), jeton, nom du flux (`sql-<programme>`)            |
| `FilePath`                                      | Fichier JSON lignes, en plus ou à la place du HTTP                                                     |
| `SlowQueryThreshold`                            | Au-delà (500 ms), la requête est en avertissement                                                      |
| `IncludeParameterValues`, `SensitiveParameters` | Valeurs des paramètres ; noms masqués (`password`, `token`, `key`…)                                    |
| `QueueCapacity`, `FlushInterval`                | File d'envoi bornée (les plus anciens sont abandonnés si Loginu est injoignable), envoi chaque seconde |
| `Filter`                                        | Ignore des requêtes                                                                                    |

Chaque requête est une ligne JSON aux champs déjà connus de Loginu : `duration` (barre et règle
« lents »), `operation` = `db`, `type` = `sql`, `rows`, `context`, `commandSource`,
`parameters` (colonnes `parameters:@nom`), `traceId` / `spanId` (corrélation avec la trace et
les logs). Dans le panneau Détail, la requête est mise en forme et colorée. Exemple :
[`samples/efcore-sql.log`](../samples/efcore-sql.log).

**EF Core** : une lecture est envoyée à la fermeture de son lecteur, avec le nombre de lignes
lues et la durée totale (exécution et lecture). **EF6** ne signale pas cette fermeture : la
durée s'arrête au début du résultat, sans le nombre de lignes lues.

## `loggy-dotnet sql` : exécuter une requête des logs

Utilisé par le panneau Détail de Loginu (**Exécuter…**) : la demande arrive en JSON sur l'entrée
standard (jamais sur la ligne de commande, mot de passe compris), le résultat sort en JSON.
Pilotes 100 % managés : `Microsoft.Data.SqlClient` (SQL Server), `Npgsql` (PostgreSQL),
`Oracle.ManagedDataAccess.Core` (Oracle), sans client à installer.

```json
{
  "provider": "postgres",
  "connectionString": "Host=localhost;Database=shop;Username=app",
  "password": "…",
  "sql": "SELECT * FROM orders WHERE id = @id",
  "parameters": [{ "name": "@id", "value": "5" }],
  "maxRows": 500,
  "timeout": 30,
  "rollback": true
}
```

Réponse : `results` (colonnes, lignes, `truncated`), `recordsAffected`, `durationMs`,
`rolledBack`, `messages` (PRINT, NOTICE), ou `error`. `"test": true` ouvre seulement la
connexion (`serverVersion`, `database`). `"explain": "plan"` renvoie le plan estimé, et
`"explain": "analyze"` le plan réel (la requête est exécutée), en arbre commun aux trois bases
(`plan.nodes` : opération, objet, conditions, lignes estimées et réelles, coût et temps
cumulés, alertes) avec le plan d'origine (`plan.raw` : JSON de PostgreSQL, XML de SQL Server,
texte de `DBMS_XPLAN` pour Oracle). Les valeurs viennent d'un log, donc du texte :
PostgreSQL déduit leur type de la requête, SQL Server convertit selon la colonne comparée,
Oracle reçoit les dates ISO en dates ; `NULL` donne une valeur nulle. `rollback` (par défaut)
exécute dans une transaction annulée.
