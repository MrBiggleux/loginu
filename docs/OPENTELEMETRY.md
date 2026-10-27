# Traces et logs OpenTelemetry

Loginu reçoit les traces et les logs envoyés par les exportateurs **OTLP/HTTP** standard, en
protobuf (par défaut côté .NET) ou en JSON, compressés ou non (gzip). Aucun paquet propre à
Loginu n'est nécessaire côté application : il suffit de pointer l'exportateur vers Loginu.

| Où                    | Adresse des exportateurs                                            |
| --------------------- | ------------------------------------------------------------------- |
| Application de bureau | `http://<poste>:4318` (réglages → Réception réseau → OpenTelemetry) |
| Serveur Loginu        | `https://<serveur>` (port principal, avec le jeton)                 |
| Les deux, port HTTP   | `http://<poste>:5341` (mêmes routes que le port OTLP)               |

Routes : `POST /v1/traces` et `POST /v1/logs`.

## Ce que l'on voit

Un flux par service (`otel-<service.name>`), ouvert dans une vue comme un fichier et
fusionnable avec des fichiers de log locaux :

- **un span par ligne** (requête reçue, appel HTTP, requête SQL, span métier) : début,
  durée en millisecondes (`duration`), `kind` (`server`, `client`, `internal`…),
  `operation` (`http`, `db`, `rpc`, `messaging`), `status`, `traceId`, `spanId`,
  `parentSpanId`, attributs (`http.route`, `http.response.status_code`, `db.statement`…) et
  exception enregistrée. Le message est la requête SQL d'un span de base de données,
  `MÉTHODE URL` d'un appel HTTP sortant, sinon le nom du span (`GET api/orders/{id}`) ;
- **un log par ligne** : niveau, catégorie (`logger`), message (le modèle `ILogger` est
  rendu avec ses paramètres), exception, `traceId` et `spanId` de la requête en cours.

Dans la grille :

- **Ordre :** les évènements d'un flux OpenTelemetry sont rangés par heure de début, même
  seul dans la vue. Un span est exporté à sa fin, après ses enfants : la requête reprend sa
  place avant ses requêtes SQL.
- **Colonnes :** `kind`, `duration` et `http.response.status_code` sont affichées d'emblée,
  avant le message ; les autres (`service`, `status`, `http.route`…) depuis le menu des
  colonnes. La durée s'affiche dans l'unité adaptée (0,42 ms, 182 ms, 1,24 s) avec une barre
  sur une échelle logarithmique, orange à partir de 500 ms et rouge à partir de 2 s.
- **Niveau :** un span en erreur, ou une réponse HTTP 5xx, est au niveau ERROR ; une réponse
  4xx au niveau WARN. Puces, filtres, statistiques et règles s'appliquent donc.
- **Filtres :** `duration > 500` (filtre « supérieur à » sur la colonne), `operation = db`,
  `http.route = api/orders/{id}`… et regroupement par `http.route` pour comparer les
  endpoints.
- **Règles intégrées :** « Spans lents (> 500 ms) » et « Erreurs HTTP (4xx, 5xx) » ; la règle
  « Requêtes SQL » colore aussi les spans SQL. Les règles acceptent maintenant les
  comparaisons « est supérieur à » et « est inférieur à ».
- **Corrélation :** `traceId` est une colonne de corrélation par défaut. « Suivre cet
  identifiant » réunit les spans et les logs d'une même requête, y compris ceux lus dans des
  fichiers (Serilog, NLog et log4net écrivent le `TraceId` de l'activité en cours).

## Panneau Trace : la cascade d'une requête

Clic droit sur un span ou un log portant un `traceId` → « Voir la trace » (ou bouton
« Trace » du détail, à côté de « Même identifiant ») ; le panneau suit ensuite la sélection
de la grille.

- **Cascade :** les spans imbriqués selon `parentSpanId`, sur une ligne de temps commune
  alignée sur le début de la requête ; couleur par type (HTTP, base de données, RPC,
  messages, interne), spans en erreur rayés de rouge, durée à côté de chaque barre.
- **Logs :** placés à leur instant, en points colorés selon le niveau, sur la ligne de leur
  span (ou de son plus proche parent affiché) ; les logs sans span connu (fichiers Serilog
  portant le même `TraceId`) sur la ligne « Logs ».
- **Chemin critique :** les spans qui déterminent la durée totale sont entourés (case à
  cocher pour l'afficher ou non).
- **Interactions :** replier ou déplier une branche, survol d'une barre pour le détail du
  span (attributs, requête SQL complète, exception), clic pour sélectionner le span ou le
  log dans la grille, zoom horizontal (boutons ou Ctrl + molette), « Filtrer la grille »
  pour n'y garder que la trace.

## Panneau Profil : où part le temps sur toutes les requêtes

Le panneau « Profil » (bouton Panneaux de la barre de titre, ancré par défaut en bas de la fenêtre) cumule les
spans de la vue filtrée : la période choisie sur la chronologie et les filtres s'appliquent.
Chaque trace est parcourue de ses racines (spans sans parent connu : requêtes reçues, tâches)
vers ses feuilles ; un même chemin de noms (`GET api/orders/{id}` → `OrderService.Load` →
`SELECT … FROM Orders`) cumule durée, temps propre, appels, p50 / p95 et erreurs.

- **Flame graph :** largeur = temps total ; clic pour zoomer (les ancêtres restent au-dessus,
  un clic remonte), recherche qui met en évidence les appels et donne leur part du total,
  couleurs par type d'opération ou par service ; les petits appels d'un même parent sont
  réunis sous « … ».
- **Arbre d'appels :** les mêmes chemins en tableau, triable par temps total, temps propre,
  nombre d'appels ou p95 ; le chemin le plus coûteux est déplié.
- **Endpoints :** par span racine, appels, moyenne, p50, p95, max et taux d'erreur ; un clic
  liste les requêtes les plus lentes, ouvertes dans le panneau Trace.

Le même flame graph affiche les profils CPU (piles échantillonnées, colonne `frames`) :
bascule « Traces / CPU » quand la vue contient les deux.

## Profils CPU : où part le temps processeur

Les traces disent combien de temps prend une requête ; un profil CPU dit **dans quelles
méthodes** le processeur passe ce temps, sans instrumenter le code. Loginu ouvre les profils
déjà capturés comme des fichiers de log (format « Profil CPU », détecté à l'ouverture) :

| Format                          | Produit par                                               |
| ------------------------------- | --------------------------------------------------------- |
| speedscope (`.speedscope.json`) | `dotnet-trace convert --format speedscope`, py-spy, rbspy |
| Chrome trace (`traceEvents`)    | DevTools de Chrome, Perfetto, `chrome://tracing`          |
| profil V8 (`.cpuprofile`)       | `node --cpu-prof`, DevTools                               |

Avec .NET (aucun droit d'administrateur : même utilisateur que l'application) :

```
dotnet tool install --global dotnet-trace
dotnet-trace collect -p <pid> --duration 00:00:30
dotnet-trace convert --format speedscope trace.nettrace
```

Chaque pile est cumulée par fenêtre de 100 ms et par thread : un évènement par pile, avec
`frames` (pile repliée `racine;…;feuille`), `samples`, `weight` (ms), `thread` et `offset`
(ms depuis le début). La grille permet de filtrer un thread ou une période, et le panneau
Profil en montre le flame graph et l'arbre d'appels. Un profil daté (horodatages absolus)
se place sur la chronologie, à côté des logs de la même période ; la plupart des profils
(horloge monotone) ne le sont pas.

## Profileur .NET en direct

Plutôt qu'un profil capturé puis converti, le compagnon `loginu-dotnet` profile une application
.NET en continu : panneau **Profil** → **Profiler .NET** (réception HTTP active), ou
`loginu-dotnet profile --pid …` en ligne de commande, vers l'application de bureau ou un
`loginu-server`. Les piles arrivent dans un flux `profile-<processus>-<pid>`, horodatées : la
chronologie et ses filtres choisissent la période du flame graph, à côté des logs et des traces
de la même période. Voir [dotnet/README.md](../dotnet/README.md).

## ASP.NET Core (.NET 6 et plus)

Paquets :

```
dotnet add package OpenTelemetry.Extensions.Hosting
dotnet add package OpenTelemetry.Exporter.OpenTelemetryProtocol
dotnet add package OpenTelemetry.Instrumentation.AspNetCore
dotnet add package OpenTelemetry.Instrumentation.Http
dotnet add package OpenTelemetry.Instrumentation.SqlClient   # requêtes SQL (SqlClient, EF Core)
```

`Program.cs` :

```csharp
builder.Services.AddOpenTelemetry()
    .ConfigureResource(r => r.AddService("api-commandes"))
    .WithTracing(t => t
        .AddAspNetCoreInstrumentation()        // endpoints : route, statut, durée
        .AddHttpClientInstrumentation()        // appels HTTP sortants
        .AddSqlClientInstrumentation()         // requêtes SQL et leur durée
        .AddSource("Acme.Commandes")           // spans métier (ActivitySource)
        .AddOtlpExporter())
    .WithLogging(l => l.AddOtlpExporter());   // logs ILogger, liés à la requête
```

Sans `Endpoint` dans le code, l'exportateur lit les variables d'environnement standard :

```
OTEL_EXPORTER_OTLP_ENDPOINT=http://srv-logs:4318
OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
# Serveur Loginu protégé par un jeton :
OTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer <jeton>
```

Pour un endpoint dans le code, donner l'adresse complète de chaque signal et le protocole
HTTP (le protocole par défaut de .NET est gRPC, que Loginu ne reçoit pas encore) :

```csharp
.AddOtlpExporter(o =>
{
    o.Endpoint = new Uri("http://srv-logs:4318/v1/traces");
    o.Protocol = OtlpExportProtocol.HttpProtobuf;
})
```

Spans métier, pour mesurer une méthode :

```csharp
private static readonly ActivitySource Source = new("Acme.Commandes");

using var activity = Source.StartActivity("CalculerRemise");
activity?.SetTag("commande.id", id);
```

## ASP.NET sur .NET Framework (4.6.2 et plus)

Paquets `OpenTelemetry`, `OpenTelemetry.Exporter.OpenTelemetryProtocol`,
`OpenTelemetry.Instrumentation.AspNet` (module `TelemetryHttpModule` ajouté au `web.config`)
et `OpenTelemetry.Instrumentation.SqlClient`. Dans `Global.asax.cs` :

```csharp
private TracerProvider tracerProvider;

protected void Application_Start()
{
    tracerProvider = Sdk.CreateTracerProviderBuilder()
        .ConfigureResource(r => r.AddService("site-commandes"))
        .AddAspNetInstrumentation()
        .AddSqlClientInstrumentation()
        .AddOtlpExporter(o =>
        {
            o.Endpoint = new Uri("http://srv-logs:4318/v1/traces");
            o.Protocol = OtlpExportProtocol.HttpProtobuf;
        })
        .Build();
}

protected void Application_End() => tracerProvider?.Dispose();
```

Les logs log4net, NLog ou Serilog de l'application gardent leur chemin habituel (fichier,
UDP, sink Seq) : quand ils portent le `TraceId` de l'activité en cours, la corrélation les
relie aux spans.

## Limites actuelles

- **Stockage :** en mémoire et borné, comme les autres flux reçus (réglage « Mémoire par
  flux »). Un historique long demanderait un stockage sur disque.
- **Ordre à la milliseconde :** dans un même envoi (les exportateurs .NET envoient par lots),
  une requête précède toujours ses spans enfants. D'un envoi à l'autre, un parent et un
  enfant commencés dans la même milliseconde gardent leur ordre d'arrivée.
- **gRPC (port 4317) :** pas encore reçu ; utiliser `http/protobuf`.
- **Sécurité :** sur le bureau, la réception n'a pas de contrôle d'accès (comme HTTP et
  UDP) : « Accepter les autres machines » est à réserver à un réseau de confiance. Le
  serveur Loginu exige son jeton.
