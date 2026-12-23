import type { HelpContent } from './types';

/** Aide en français (langue de référence). */
export const fr: HelpContent = {
  title: 'Aide',
  search: 'Rechercher dans l’aide…',
  noResults: 'Aucun sujet ne correspond.',
  groups: { use: 'Utiliser Loginu', integrate: 'Intégrer vos logs' },
  copy: 'Copier',
  copied: 'Copié',
  shortcuts: {
    head: ['Action', 'Raccourci'],
    open: 'Ouvrir des fichiers',
    openInTab: 'Ajouter des fichiers à la vue courante',
    openUrl: 'Ouvrir une URL (logs servis en HTTP)',
    openUrlInTab: 'Ajouter une URL à la vue courante',
    newTab: 'Nouvel onglet',
    search: 'Rechercher dans la vue',
    settings: 'Réglages',
    saveWorkspace: 'Enregistrer l’espace de travail',
    saveWorkspaceAs: 'Enregistrer l’espace de travail sous…',
    focus: 'Mode focus : la liste des évènements en plein écran (Échap pour revenir)',
    aiSearch: 'Aides IA : recherche en langage naturel, analyses',
    help: 'Aide',
    extra: [
      ['Sélectionner plusieurs lignes', 'Maj + clic, {mod} + clic'],
      ['Fermer un menu, l’aide ou les réglages', 'Échap'],
      ['Annuler une ouverture longue (fichiers, espace de travail)', 'Échap'],
      ['Zoomer dans la cascade d’une trace', '{mod} + molette'],
      ['Poser un signet sur la ligne sélectionnée', '{mod} + F2'],
      ['Signet suivant / précédent', 'F2 / Maj + F2'],
      ['Déposer des fichiers dans la vue courante', 'Maj enfoncée pendant le dépôt'],
    ],
  },
  topics: {
    start: {
      title: 'Prise en main',
      summary: 'Ouvrir des fichiers et des dossiers, fusionner les sources, retrouver sa session.',
      keywords:
        'ouvrir fichier dossier onglet vue fusion espace de travail glisser déposer assistant prise en main rapide découverte',
      blocks: [
        { type: 'tour', label: 'Prise en main rapide' },
        {
          type: 'p',
          text: 'Loginu lit vos fichiers de logs sur place, sans les copier ni les importer : même un fichier de plusieurs Go s’ouvre en quelques secondes, et les lignes ajoutées s’affichent en direct.',
        },
        {
          type: 'steps',
          items: [
            '**Ouvrir** : bouton « Ouvrir » ({mod} + O), ou glisser-déposer des fichiers sur la fenêtre. Le format de chaque fichier est détecté automatiquement.',
            '**Suivre un dossier** : ses fichiers actuels et futurs (rotation, nouveau fichier par jour) sont ajoutés à la vue, selon un motif (`*.log;*.txt`).',
            '**Ouvrir une URL** ({mod} + L, ou le globe de la barre de titre) : un log servi en HTTP(S) est téléchargé, son format détecté, puis il est suivi comme un fichier (relu toutes les 5 s ; seule la fin est redemandée quand le serveur accepte les requêtes `Range`, sinon le document est relu moins souvent, selon sa taille et tant qu’il ne change pas). Serveur qui demande de se connecter (Bamboo, Jenkins, GitLab…) : section « Authentification » de la fenêtre, jeton personnel ou identifiant et mot de passe, gardés dans le trousseau du système pour cet hôte.',
            '**Fusionner** : plusieurs fichiers ouverts ensemble forment une seule vue, triée par heure. Idéal pour suivre une requête d’un service à l’autre. La colonne « Source » indique d’où vient chaque ligne.',
            '**Onglets** : une vue par onglet ; clic droit pour les renommer, les regrouper ou les colorer.',
          ],
        },
        {
          type: 'tip',
          text: 'Un fichier mal découpé ? Changez son format dans le panneau Sources (clic sur la source), ou créez le vôtre dans Réglages → Formats (voir [Formats et colonnes](#formats)).',
        },
        { type: 'h', text: 'Retrouver son travail' },
        {
          type: 'list',
          items: [
            'Les onglets, filtres et formats sont rouverts au démarrage.',
            '**Espaces de travail** ({mod} + S) : un fichier `.loginu.json` avec les sources (chemins relatifs) et les filtres, à partager avec l’équipe.',
            'L’accueil liste les espaces de travail, les favoris (étoile) et les fichiers récents.',
          ],
        },
        { type: 'h', text: 'Les panneaux' },
        {
          type: 'p',
          text: 'Sources, Détail, Statistiques, Trace, Profil, Signets et Analyses IA se placent à gauche, à droite, sous la grille (même largeur qu’elle) ou en bas de la fenêtre (toute la largeur), comme dans Visual Studio : glissez leur onglet, des guides apparaissent. Les flèches au bord et la boussole du centre l’ancrent dans une zone ; celles d’un panneau l’ajoutent à ses onglets ou le placent à côté (au-dessus, en dessous, à gauche, à droite). Déposé dans une barre d’onglets, il s’y range à l’endroit marqué. Clic droit sur un onglet : l’ancrer ailleurs, le fermer, replier sa zone ou revenir à la disposition d’origine. La croix d’un groupe le ferme, ou replie la zone s’il y est seul ; le bouton Panneaux de la barre de titre affiche ou ferme chaque panneau, à sa place.',
        },
      ],
    },
    search: {
      title: 'Rechercher et filtrer',
      summary: 'Recherche plein texte, filtres par colonne, chronologie, regroupement et export.',
      keywords: 'recherche regex filtre colonne niveau chronologie période grouper export csv',
      blocks: [
        {
          type: 'list',
          items: [
            '**Recherche** ({mod} + F) : dans tout le texte des évènements, propriétés comprises. Boutons `Aa` (casse) et `.*` (expression régulière).',
            '**Niveaux** : les puces INFO, WARN, ERROR de la barre d’outils filtrent d’un clic. Les niveaux de tous les formats sont harmonisés (`Information`, `INF`, `fail`, `W`… deviennent INFO, ERROR, WARN).',
            '**Filtres par colonne** : clic droit sur une cellule → « Filtrer sur… » ou « Exclure… », ou bouton « + Filtre » (égal, contient, regex, liste de valeurs, supérieur à…). Exemple : `duration > 500` pour les requêtes lentes.',
            '**Période** : glissez sur la chronologie pour ne garder qu’une plage de temps ; clic droit sur une ligne → « fenêtre de 30 s autour ».',
            '**Regrouper** par colonne (logger, route, utilisateur…) pour compter et parcourir par valeur.',
          ],
        },
        { type: 'h', text: 'Signets' },
        {
          type: 'p',
          text: 'Comme des points d’arrêt : **clic dans la marge des numéros de ligne** (ou {mod} + F2, ou clic droit → « Poser un signet ») marque une ligne ; la grille ne fait que poser des signets, on les retire depuis le panneau **Signets** (pas de perte d’un clic malheureux). Ce panneau les liste par heure : clic pour y aller, double-clic pour les renommer, une note pour chacun, montrée en infobulle au survol du signet dans la marge ; un clic sur l’icône du signet (ou le clic droit sur la ligne) ouvre le choix de sa couleur. **F2** et **Maj + F2** passent au signet suivant ou précédent dans la grille. Les signets sont gardés avec l’onglet et dans les espaces de travail. Le réglage **Erreurs dans les signets** (bouton d’alerte du panneau, ou Paramètres › Apparence) y ajoute les erreurs de la vue, marquées en creux dans la marge : F2 passe d’une erreur à l’autre sans filtrer la grille, leur contexte reste visible.',
        },
        { type: 'h', text: 'Trier' },
        {
          type: 'list',
          items: [
            '**Clic sur un en-tête** : tri croissant, un second clic inverse l’ordre. Les nombres sont triés comme des nombres, les niveaux par gravité, les valeurs vides restent à la fin.',
            '**Plus récents en haut** : clic sur l’en-tête de l’heure, ou par défaut pour tous les onglets (Réglages → Apparence). En mode **Suivre**, les nouvelles lignes arrivent alors en haut ; sans suivi, l’écran ne bouge pas quand elles arrivent.',
            'Trié sur une autre colonne, les lignes reçues sont insérées à leur rang. Dans une vue groupée, les lignes de chaque groupe restent dans l’ordre chronologique (éventuellement inversé).',
            'Clic droit sur un en-tête → **Choisir les colonnes…** : afficher ou masquer des colonnes d’un coup, avec recherche.',
            '**Glisser un en-tête** pour déplacer sa colonne (ou clic droit → Déplacer vers la gauche / la droite) ; l’ordre vaut pour toutes les vues et pour l’export CSV.',
          ],
        },
        {
          type: 'p',
          text: '**Exporter** : la vue filtrée en texte brut ou en CSV (bouton d’export), ou les lignes sélectionnées dans le presse-papiers.',
        },
        {
          type: 'tip',
          text: 'Les règles de mise en forme (Réglages → Mise en forme) colorent les lignes ou les cellules : erreurs, requêtes SQL, spans lents… Elles s’appliquent à l’affichage seulement, sans masquer de lignes.',
        },
      ],
    },
    correlate: {
      title: 'Suivre une requête',
      summary: 'Identifiants de corrélation, « Suivre cet identifiant » et cascade d’une trace.',
      keywords:
        'corrélation correlationId traceId requestId trace cascade span suivre profil flame graph endpoint p95',
      blocks: [
        {
          type: 'p',
          text: 'Une même requête laisse des traces dans plusieurs fichiers et services. Loginu les relie par leur identifiant : `traceId`, `correlationId`, `X-Correlation-Id`, `requestId`… (liste réglable dans Réglages → Colonnes).',
        },
        {
          type: 'list',
          items: [
            'La colonne **Corrélation** affiche cet identifiant, quel que soit son nom dans chaque source.',
            'Le panneau **Détail** liste les autres évènements de même identifiant, avec leur décalage dans le temps.',
            'Clic droit → **Suivre cet identifiant** : ne garder que les évènements qui le contiennent, dans toutes les sources.',
            'Clic droit → **Voir la trace** : la cascade de la requête dans le panneau Trace.',
          ],
        },
        { type: 'h', text: 'Le panneau Trace' },
        {
          type: 'p',
          text: 'Les spans OpenTelemetry (requêtes, appels HTTP, requêtes SQL) s’y affichent imbriqués sur une ligne de temps, avec leur durée ; les logs de la trace sont des points placés à leur instant. Le **chemin critique** entoure les spans qui font la durée totale. Survol : détail du span (requête SQL complète, exception) ; clic : sélection dans la grille ; {mod} + molette : zoom.',
        },
        {
          type: 'tip',
          text: 'Pour obtenir des spans, l’application doit exporter ses traces OpenTelemetry vers Loginu : voir [OpenTelemetry (.NET)](#opentelemetry). Sans spans, le panneau montre déjà les logs de même `traceId`.',
        },
        { type: 'h', text: 'Le panneau Profil' },
        {
          type: 'p',
          text: 'Où part le temps **sur l’ensemble des requêtes**, pas seulement dans une seule : les spans de la vue filtrée (période choisie sur la chronologie, filtres) sont cumulés par chemin d’appel.',
        },
        {
          type: 'list',
          items: [
            '**Flame graph** : la largeur d’un appel est son temps total ; clic pour zoomer, recherche pour mettre en évidence (et mesurer la part de) un appel, couleurs par type d’opération ou par service.',
            '**Arbre d’appels** : temps total, temps propre (hors appels enfants), nombre d’appels et p95, triables ; le chemin le plus coûteux est déplié.',
            '**Endpoints** : appels, moyenne, p50, p95, max et taux d’erreur par requête reçue ; un clic liste les requêtes les plus lentes, à ouvrir dans le panneau Trace.',
          ],
        },
      ],
    },
    formats: {
      title: 'Formats et colonnes',
      summary: 'Formats reconnus, création d’un format regex, colonnes calculées.',
      keywords: 'format parser regex colonne motif groupe nommé multi-lignes détection',
      blocks: [
        {
          type: 'p',
          text: 'Loginu reconnaît automatiquement une quarantaine de formats : log4net, NLog, Serilog, console ASP.NET Core, IIS (W3C), SQL Server, JSON (CLEF, pino, GELF, Docker, journald), syslog, logfmt, Kubernetes, Nginx, Apache, PostgreSQL, MySQL, Spring Boot, Python… Des exemples de chaque format sont dans le dossier `samples/` du projet.',
        },
        {
          type: 'tip',
          text: '**Profils CPU** : un fichier speedscope (`dotnet-trace convert --format speedscope`, py-spy), Chrome trace ou `.cpuprofile` (Node, DevTools) s’ouvre comme un log ; ses piles s’affichent dans le panneau **Profil** (flame graph, arbre d’appels), filtrables par thread.',
        },
        {
          type: 'tip',
          text: '**Traces réseau du navigateur (HAR)** : dans les DevTools (Chrome, Edge, Firefox, Safari), onglet Réseau → « Exporter le HAR ». Chaque requête devient une ligne : méthode, chemin et statut, durée (barre et règle « lents »), en erreur (5xx, requête bloquée) ou en avertissement (4xx). Le détail montre les en-têtes, les étapes (`timing:wait`…) et les corps texte ; un en-tête `traceparent` ou `X-Correlation-Id` relie la requête aux logs du serveur.',
        },
        { type: 'h', text: 'Créer un format' },
        {
          type: 'steps',
          items: [
            'Réglages → Formats → « Nouveau format ».',
            'Écrire un motif dont les **groupes nommés** deviennent des colonnes : `(?<timestamp>…)`, `(?<level>…)`, `(?<message>…)`.',
            'Activer « multi-lignes » si un évènement peut s’étendre sur plusieurs lignes (piles d’appels) : les lignes qui ne correspondent pas sont rattachées à la précédente.',
            'Tester sur un exemple, puis « Appliquer aux vues ouvertes ».',
          ],
        },
        {
          type: 'code',
          title: 'Exemple : 2026-10-19 09:41:02.123 [WARN] Commandes - Stock faible',
          code: String.raw`^(?<timestamp>\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}\.\d{3}) \[(?<level>\w+)\] (?<logger>\S+) - (?<message>.*)$`,
        },
        {
          type: 'tip',
          text: '**Colonnes regex** : extraire une valeur du message (identifiant de commande, durée…) sans toucher au motif principal, par exemple `user=(?<value>\\w+)`.',
        },
      ],
    },
    shortcuts: {
      title: 'Raccourcis clavier',
      summary: 'Les raccourcis de Loginu, selon votre système.',
      keywords: 'clavier raccourci touche',
      blocks: [{ type: 'shortcuts' }],
    },
    server: {
      title: 'Serveur Loginu (interface web)',
      summary: 'Consulter les logs d’un serveur depuis un navigateur, sans y accéder directement.',
      keywords: 'serveur web navigateur docker jeton token https distant',
      blocks: [
        {
          type: 'p',
          text: '`loginu-server` est Loginu sans fenêtre : il sert la même interface dans un navigateur, lit les dossiers autorisés du serveur et reçoit les logs envoyés par le réseau (HTTP, UDP, syslog, OpenTelemetry).',
        },
        {
          type: 'code',
          title: 'Ligne de commande',
          code: `loginu-server --listen 0.0.0.0:8443 --tls-cert cert.pem --tls-key key.pem \\
  --root /var/log --token "$LOGINU_TOKEN" --udp 0.0.0.0:7071 --syslog 0.0.0.0:514`,
        },
        {
          type: 'code',
          title: 'Docker',
          code: `docker run -d -p 8080:8080 -p 514:5514/udp -p 514:5514/tcp \\
  -v /var/log:/logs:ro -e LOGINU_TOKEN=changez-moi ghcr.io/mrbiggleux/loginu-server`,
        },
        {
          type: 'list',
          items: [
            '**Accès** : seuls les dossiers `--root` sont lisibles ; avec `--token`, l’interface, l’API et la réception HTTP exigent le jeton (`Authorization: Bearer`).',
            '**Réception** : les applications envoient leurs logs et leurs traces au serveur au lieu d’écrire des fichiers (voir les guides d’intégration).',
            'Chaque option a sa variable d’environnement (`LOGINU_LISTEN`, `LOGINU_ROOTS`…) : `loginu-server --help`.',
          ],
        },
      ],
    },
    sql: {
      title: 'Requêtes SQL',
      summary: 'Requêtes reconnues dans les logs : mise en forme, copie et exécution sur une base.',
      keywords:
        'sql requête query base de données oracle postgres postgresql sql server exécuter copier paramètres connexion datanuki trousseau',
      blocks: [
        {
          type: 'p',
          text: 'Quand un évènement contient une requête SQL, le panneau **Détail** l’affiche mise en forme (une clause par ligne) et colorée. Elle est reconnue dans les évènements des intégrations SQL (EF Core, EF6, spans OpenTelemetry de base de données) et dans les messages ordinaires, au début ou après un préfixe : `Executing command: SELECT … FROM …`, `Hibernate: select …`, les paramètres d’EF Core puis la requête.',
        },
        {
          type: 'tip',
          text: 'Loginu reconnaît une **instruction complète** (`SELECT … FROM`, `UPDATE … SET`, `BEGIN TRAN`…), pas un mot-clé isolé : « Begin MyClass.MyMethod » reste un message.',
        },
        { type: 'h', text: 'Copier' },
        {
          type: 'list',
          items: [
            '**Copier** : la requête mise en forme.',
            '**Copier avec les valeurs** : les paramètres (`@p0`, `:id`…) remplacés par leurs valeurs, lues dans l’évènement, pour la coller telle quelle dans un outil SQL.',
          ],
        },
        { type: 'h', text: 'Exécuter sur une base' },
        {
          type: 'steps',
          items: [
            'Réglages → **Bases de données** : ajouter une connexion **SQL Server**, **PostgreSQL** ou **Oracle** (chaîne de connexion ADO.NET, mot de passe à part).',
            'Dans le Détail, bouton **Exécuter…** : la requête est modifiable, et ses paramètres sont préremplis avec les valeurs de l’évènement (`NULL` pour une valeur nulle).',
            '**Exécuter** ({mod} + Entrée) : les lignes renvoyées (500 au plus), le nombre de lignes modifiées et la durée s’affichent ; les résultats se copient pour un tableur.',
          ],
        },
        { type: 'h', text: 'Analyser les performances (Explain)' },
        {
          type: 'list',
          items: [
            '**Plan estimé** (bouton « Plan… » du Détail, ou dans le dialogue) : le plan prévu par la base, sans exécuter la requête. PostgreSQL : `EXPLAIN` ; SQL Server : `SHOWPLAN_XML` ; Oracle : `EXPLAIN PLAN`.',
            '**Plan réel** : la requête est exécutée (dans la transaction annulée si la case est cochée) pour mesurer chaque opération : temps, lignes réelles, blocs lus. PostgreSQL : `EXPLAIN ANALYZE` ; SQL Server : `STATISTICS XML` ; Oracle : `DBMS_XPLAN.DISPLAY_CURSOR` (texte, droits sur `V$SQL_PLAN` nécessaires).',
            'L’arbre des opérations montre la **part propre** de chacune (temps réel, sinon coût) ; la plus coûteuse est marquée d’une flamme. Une icône signale les alertes de la base (tri sur disque, conversion implicite, index manquant) et les **estimations éloignées** de la réalité (×10 ou plus), signe de statistiques à mettre à jour.',
            'Clic sur une opération : ses conditions (filtre, jointure, recherche) et ses compteurs. **Plan brut** : le JSON, le XML ou le texte de la base, à copier dans un autre outil.',
          ],
        },
        {
          type: 'tip',
          text: 'Par défaut, une requête qui modifie des données est exécutée **dans une transaction annulée** (ROLLBACK) : on voit son effet sans rien changer. Les instructions de structure (`CREATE`, `DROP`…) sont validées par certaines bases malgré tout (Oracle).',
        },
        {
          type: 'p',
          text: 'L’exécution passe par le compagnon .NET de Loginu (`loginu-dotnet sql`, livré avec l’application ; il demande le runtime .NET 10 ou plus récent). Les pilotes sont ceux de Microsoft (SqlClient), Npgsql et Oracle (Managed Data Access) : aucun client à installer. Les mots de passe ne sont enregistrés que si vous le demandez, en clair dans les réglages de ce poste ; sinon ils sont oubliés à la fermeture.',
        },
        { type: 'h', text: 'Connexions de Datanuki' },
        {
          type: 'p',
          text: 'Si **Datanuki** est installé sur le poste, ses connexions SQL Server, PostgreSQL et Oracle sont proposées dans le choix de la connexion (groupe « Connexions de Datanuki ») et listées dans **Réglages → Bases de données**, sans rien ressaisir. Elles sont lues, jamais modifiées : on les gère dans Datanuki. Leurs mots de passe restent dans le **trousseau du système**, lus seulement au moment d’exécuter (macOS peut demander l’autorisation). Les connexions de Loginu restent disponibles pour les bases que Datanuki ne connaît pas ; un interrupteur des réglages masque celles de Datanuki.',
        },
      ],
    },
    ai: {
      title: 'Aides IA',
      summary:
        'Expliquer un évènement, chercher en langage naturel et analyser une sélection ou les erreurs d’une vue.',
      keywords:
        'ia ai intelligence artificielle claude chatgpt openai gemini copilot modèle local lm studio ollama compatible azure mistral openrouter expliquer analyser résumer incident cause recherche langage naturel clé api trousseau secrets masqués',
      blocks: [
        {
          type: 'p',
          text: 'Les aides IA sont **facultatives et désactivées par défaut** : tant que l’interrupteur de Réglages → **IA** est éteint, aucun bouton lié à l’IA n’apparaît et rien n’est envoyé. Elles utilisent le fournisseur de votre choix : **Claude**, **ChatGPT** ou **Gemini** (votre clé d’API, rangée dans le trousseau du système), **GitHub Copilot** (votre abonnement, par sa CLI), un **modèle local** (LM Studio, Ollama, Jan, llama.cpp : rien ne quitte la machine) ou un **point d’accès compatible OpenAI** (Azure OpenAI, Mistral, OpenRouter, une passerelle d’entreprise… : son adresse et votre clé personnelle, rangée elle aussi dans le trousseau ; **Tester** liste ses modèles et vérifie la clé).',
        },
        {
          type: 'p',
          text: '**GitHub Copilot** : installez GitHub Copilot CLI, puis **Se connecter** (Réglages → IA) : Loginu affiche un code à usage unique, déjà copié, et ouvre la page de GitHub où le coller (`copilot login --device-code` dans un terminal revient au même) ; une session de GitHub CLI (`gh`) convient aussi. Le réglage **Connexion** indique le compte que la CLI utilisera (`@identifiant`, session `gh` ou variable d’environnement `GH_TOKEN`…), lu sur la machine sans requête ; **Changer de compte** relance la connexion.',
        },
        { type: 'h', text: 'Expliquer un évènement' },
        {
          type: 'p',
          text: 'Dans le panneau **Détail**, le bouton **Expliquer** envoie l’évènement, ses colonnes et les 10 évènements qui le précèdent. La réponse arrive au fil de l’eau sous le message : ce que l’évènement signifie, sa cause probable et quoi vérifier. Elle reste là pendant la session.',
        },
        { type: 'h', text: 'Chercher en langage naturel' },
        {
          type: 'steps',
          items: [
            'Bouton ✨ de la barre d’outils (ou {mod} + K) : décrivez ce que vous cherchez, par exemple « les erreurs de PaymentService depuis 9 h, sauf les timeouts ».',
            'Le modèle reçoit les noms des colonnes et quelques valeurs fréquentes, et propose des **filtres** : niveaux, colonnes, texte, période. Ils sont vérifiés (colonnes existantes, expressions régulières valides) avant d’être affichés.',
            '**Appliquer** : les filtres rejoignent la barre des filtres, où chacun se désactive ou se retire comme les autres. Ils remplacent les niveaux et la période déjà choisis.',
          ],
        },
        { type: 'h', text: 'Analyser une sélection ou les erreurs' },
        {
          type: 'list',
          items: [
            '**Analyser** (barre de sélection, sous la grille) : les lignes sélectionnées (Maj + clic, {mod} + clic).',
            '**Analyser les erreurs de la vue** (bouton ✨) : les erreurs et avertissements de la vue filtrée.',
            'Le panneau **Analyses IA** donne un résumé, la chronologie, la cause probable et des pistes ; posez ensuite vos questions sur ces mêmes évènements. Au-delà de 400 évènements, le début et la fin sont envoyés.',
            'Les analyses sont **gardées** d’une session à l’autre : la liste du haut du panneau rouvre les précédentes (les 30 dernières ; les questions restent possibles sur les 5 plus récentes). La corbeille en supprime une.',
          ],
        },
        { type: 'h', text: 'Confidentialité' },
        {
          type: 'list',
          items: [
            'Rien n’est envoyé sans une action de votre part, et seulement ce que la demande utilise : jamais un fichier entier.',
            '**Masquer les secrets** (activé par défaut) : mots de passe, jetons, clés d’API, chaînes de connexion, clés privées et adresses e-mail deviennent `••••••` avant l’envoi.',
            'Les clés d’API sont dans le trousseau du système (Windows, macOS, Linux), jamais dans un fichier ni dans l’interface.',
          ],
        },
        {
          type: 'tip',
          text: 'Poste géré : la variable d’environnement `LOGINU_AI=off` désactive les aides IA, `LOGINU_AI=local` n’autorise que le modèle local (pas un point d’accès compatible OpenAI, qui n’est pas sur la machine). Le serveur Loginu n’en propose pas : elles appartiennent à l’application de bureau.',
        },
      ],
    },
    releases: {
      title: 'Notes de version',
      summary: 'Ce qui a changé dans chaque version de Loginu.',
      keywords:
        'nouveautés version changelog mise à jour automatique installer corrections historique',
      blocks: [
        {
          type: 'p',
          text: 'Les notes s’affichent dans la langue de l’interface ; une version pas encore traduite reste en anglais.',
        },
        { type: 'h', text: 'Mises à jour automatiques' },
        {
          type: 'list',
          items: [
            '**Recherche** : au lancement puis toutes les six heures, l’application de bureau regarde la dernière version publiée sur GitHub. Une nouvelle version s’annonce par une notification et une pastille dans la barre de titre.',
            '**Installation** : un clic sur la pastille montre les nouveautés de chaque version sautée ; « Télécharger » récupère le paquet et vérifie sa signature, puis « Redémarrer et installer » le met en place. Rien n’est téléchargé ni installé sans votre accord ; « Ignorer cette version » la fait taire jusqu’à la suivante.',
            '**Réglages › Mises à jour** : version installée, recherche automatique à couper, « Rechercher maintenant ». Sur un poste géré, `LOGINU_UPDATES=off` les désactive (le service informatique déploie les versions).',
            '**Selon le système** : sous Windows, l’installateur montre son avancement puis relance Loginu ; sous Linux, une installation `.deb` ou `.rpm` demande le mot de passe administrateur, l’AppImage se remplace elle-même ; sous macOS, l’application est remplacée sur place. Le serveur Loginu, lui, se met à jour par son image Docker ou son archive.',
          ],
        },
        { type: 'releases' },
      ],
    },
    overview: {
      title: 'Choisir son intégration',
      summary: 'Fichiers lus sur place ou logs envoyés à Loginu : quelle méthode pour quel besoin.',
      keywords: 'intégration réseau fichier http udp syslog otlp port',
      blocks: [
        {
          type: 'p',
          text: 'Deux façons de donner ses logs à Loginu, qui se combinent dans une même vue :',
        },
        {
          type: 'table',
          head: ['Méthode', 'Pour', 'Adresse'],
          rows: [
            ['Fichiers', 'Tout ce qui écrit déjà des fichiers ; aucune modification', '—'],
            ['HTTP (JSON, Seq)', 'Serilog (sink Seq), scripts, `curl`', '{http}'],
            ['OpenTelemetry', 'Traces et logs .NET, Java, Node, Python', '{otlp}'],
            ['UDP log4j XML', 'log4net, NLog', 'port {udpPort}'],
            ['Syslog UDP / TCP', 'Linux, rsyslog, équipements réseau', 'port {syslogPort}'],
          ],
        },
        {
          type: 'p',
          text: 'La réception se règle dans Réglages → Réception réseau (désactivée par défaut). Chaque émetteur devient un **flux**, listé sur l’accueil et ouvert dans une vue comme un fichier.',
        },
        {
          type: 'tip',
          text: 'Pour voir la cascade des requêtes (panneau Trace), utilisez OpenTelemetry. Pour relier ces traces à des logs écrits dans des fichiers, faites écrire le `TraceId` par votre bibliothèque de logs : chaque guide indique comment.',
        },
      ],
    },
    serilog: {
      title: 'Serilog',
      summary: 'Fichiers texte ou JSON (CLEF), et envoi direct à Loginu par le sink Seq.',
      keywords: 'serilog clef compactjsonformatter seq sink fichier .net',
      blocks: [
        { type: 'h', text: 'Fichier JSON (recommandé)' },
        {
          type: 'p',
          text: 'Le format compact (CLEF) garde toutes les propriétés de l’évènement, chacune en colonne dans Loginu, et le `TraceId` de la requête (Serilog 3.1 et plus).',
        },
        {
          type: 'code',
          title: 'Program.cs — paquets Serilog.Sinks.File, Serilog.Formatting.Compact',
          code: `Log.Logger = new LoggerConfiguration()
    .Enrich.FromLogContext()
    .WriteTo.File(new CompactJsonFormatter(), "logs/app-.clef",
        rollingInterval: RollingInterval.Day)
    .CreateLogger();`,
        },
        { type: 'h', text: 'Fichier texte' },
        {
          type: 'p',
          text: 'Le modèle par défaut de Serilog est reconnu (« Serilog (fichier) ») :',
        },
        {
          type: 'code',
          code: `.WriteTo.File("logs/app-.log", rollingInterval: RollingInterval.Day,
    outputTemplate: "{Timestamp:yyyy-MM-dd HH:mm:ss.fff zzz} [{Level:u3}] {Message:lj}{NewLine}{Exception}")`,
        },
        { type: 'h', text: 'Envoi direct à Loginu' },
        {
          type: 'p',
          text: 'Loginu imite l’API d’ingestion de Seq : le sink Seq fonctionne sans autre réglage (réception HTTP activée).',
        },
        {
          type: 'code',
          title: 'Paquet Serilog.Sinks.Seq',
          code: `.WriteTo.Seq("{http}")
// Serveur Loginu protégé : .WriteTo.Seq("https://serveur-loginu", apiKey: "<jeton>")`,
        },
        {
          type: 'tip',
          text: 'Pour un flux nommé : `{http}/api/events/raw?source=mon-api` (sinon, un flux par adresse d’émetteur).',
        },
      ],
    },
    mel: {
      title: 'ILogger et ASP.NET Core',
      summary: 'Console simple ou JSON (Microsoft.Extensions.Logging), redirigée vers un fichier.',
      keywords: 'ilogger microsoft.extensions.logging console json asp.net core dotnet',
      blocks: [
        {
          type: 'p',
          text: 'Sans bibliothèque supplémentaire, les logs `ILogger` partent dans la console : Loginu lit cette sortie dès qu’elle est écrite dans un fichier (service Windows, conteneur, `journald`, redirection `> app.log`).',
        },
        { type: 'h', text: 'Console lisible' },
        {
          type: 'code',
          title: 'Program.cs',
          code: `builder.Logging.AddSimpleConsole(o =>
{
    o.TimestampFormat = "yyyy-MM-dd HH:mm:ss.fff ";
    o.IncludeScopes = true;   // portées « => » en colonne scope
});`,
        },
        {
          type: 'p',
          text: 'Format reconnu : « Console ASP.NET Core » (`info: Catégorie[EventId]`, message en retrait).',
        },
        { type: 'h', text: 'Console JSON' },
        {
          type: 'code',
          code: `builder.Logging.AddJsonConsole(o => o.IncludeScopes = true);`,
        },
        {
          type: 'p',
          text: 'Une ligne JSON par évènement : horodatage, niveau, catégorie et état (paramètres du message) deviennent des colonnes.',
        },
        {
          type: 'tip',
          text: 'Pour la cascade des requêtes et des logs reliés aux traces sans fichier, exportez plutôt en OpenTelemetry : voir [OpenTelemetry (.NET)](#opentelemetry).',
        },
      ],
    },
    opentelemetry: {
      title: 'OpenTelemetry (.NET)',
      summary: 'Traces (requêtes, HTTP, SQL) et logs ILogger envoyés à Loginu en OTLP.',
      keywords: 'opentelemetry otlp trace span tracing aspnetcore sqlclient httpclient activity',
      blocks: [
        {
          type: 'p',
          text: 'OpenTelemetry est le standard de .NET pour le tracing : chaque requête reçue, appel HTTP sortant et requête SQL devient un **span** avec sa durée. Loginu les reçoit en OTLP/HTTP sur {otlp} et les affiche dans la grille et dans le panneau Trace.',
        },
        {
          type: 'code',
          title: 'Paquets',
          code: `dotnet add package OpenTelemetry.Extensions.Hosting
dotnet add package OpenTelemetry.Exporter.OpenTelemetryProtocol
dotnet add package OpenTelemetry.Instrumentation.AspNetCore
dotnet add package OpenTelemetry.Instrumentation.Http
dotnet add package OpenTelemetry.Instrumentation.SqlClient`,
        },
        {
          type: 'code',
          title: 'Program.cs',
          code: `builder.Services.AddOpenTelemetry()
    .ConfigureResource(r => r.AddService("mon-api"))
    .WithTracing(t => t
        .AddAspNetCoreInstrumentation()   // endpoints : route, statut, durée
        .AddHttpClientInstrumentation()   // appels HTTP sortants
        .AddSqlClientInstrumentation()    // requêtes SQL
        .AddSource("Acme.Commandes")      // vos spans métier
        .AddOtlpExporter())
    .WithLogging(l => l.AddOtlpExporter()); // logs ILogger, reliés aux traces`,
        },
        {
          type: 'code',
          title: 'Variables d’environnement (ou launchSettings.json)',
          code: `OTEL_EXPORTER_OTLP_ENDPOINT={otlp}
OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf
# Serveur Loginu protégé :
OTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer <jeton>`,
        },
        {
          type: 'tip',
          text: 'Le protocole par défaut de .NET est gRPC, que Loginu ne reçoit pas encore : gardez `http/protobuf`. Avec un endpoint dans le code, donnez l’adresse complète (`{otlp}/v1/traces`) et `Protocol = OtlpExportProtocol.HttpProtobuf`.',
        },
        { type: 'h', text: 'Mesurer une méthode' },
        {
          type: 'code',
          code: `private static readonly ActivitySource Source = new("Acme.Commandes");

using var activity = Source.StartActivity("CalculerRemise");
activity?.SetTag("commande.id", id);`,
        },
        {
          type: 'p',
          text: 'ASP.NET sur .NET Framework (4.6.2 et plus) : paquet `OpenTelemetry.Instrumentation.AspNet` et `Sdk.CreateTracerProviderBuilder()` dans `Global.asax` (détail dans `docs/OPENTELEMETRY.md`).',
        },
      ],
    },
    profiler: {
      title: 'Profileur .NET en direct',
      summary:
        'Où une application .NET passe son temps processeur, sans modifier son code ni la redémarrer.',
      keywords:
        'profileur profiler cpu eventpipe dotnet-trace flame graph échantillonnage loginu-dotnet speedscope',
      blocks: [
        {
          type: 'p',
          text: 'Le compagnon **loginu-dotnet** s’attache à un processus .NET (Core 3 et plus) par son port de diagnostic — même utilisateur, sans droits d’administrateur — et relève la pile de chaque thread environ toutes les millisecondes. Les piles arrivent dans Loginu par la réception HTTP, et le panneau **Profil** en montre le flame graph, à côté des logs et des traces de la même période.',
        },
        {
          type: 'tip',
          text: 'Le compagnon est livré avec Loginu : il suffit du runtime .NET 10 ou plus sur la machine. Pour l’utiliser ailleurs (serveur) : `dotnet pack dotnet/src/Loginu.Profiler -c Release`, puis `dotnet tool install --global loginu-dotnet --add-source dotnet/nupkg`.',
        },
        { type: 'h', text: 'Profiler depuis Loginu' },
        {
          type: 'steps',
          items: [
            'Panneau **Profil** (ou flux reçus) → **Profiler .NET** : la liste des processus .NET de la machine ; la réception HTTP s’active si besoin.',
            '**Profiler** : la vue du flux `profile-<processus>-<pid>` s’ouvre dès les premières piles (2 s) ; **Arrêter** pour finir.',
          ],
        },
        { type: 'h', text: 'En ligne de commande (serveur)' },
        {
          type: 'code',
          title: 'Vers l’application de bureau ou un loginu-server',
          code: 'loginu-dotnet ps\nloginu-dotnet profile --pid 1234 --loginu {http}\nloginu-dotnet profile --pid 1234 --output profil.jsonl --duration 30',
        },
        {
          type: 'list',
          items: [
            '`--window 2` : durée d’une fenêtre (les piles partent à sa fin) ; `--duration 60` : arrêt automatique.',
            '`--waits` : garde les threads en attente (verrous, E/S, pool inoccupé) — utile pour le temps d’une requête, trompeur pour le CPU.',
            '`--token` (ou `LOGINU_TOKEN`) : jeton d’un loginu-server protégé.',
          ],
        },
        {
          type: 'tip',
          text: 'C’est un échantillonnage : une méthode très courte n’apparaît que si elle est appelée souvent ; le surcoût est de quelques pour cent. Pour .NET Framework, capturez un profil avec PerfView et ouvrez-le converti en speedscope ([Formats et colonnes](#formats)).',
        },
      ],
    },
    'entity-framework': {
      title: 'Entity Framework (requêtes SQL)',
      summary:
        'Chaque requête d’EF Core ou d’EF6 dans Loginu, sans modifier l’application : SQL, paramètres, durée, lignes, erreur.',
      keywords:
        'entity framework ef core ef6 sql requête intercepteur dbcontext eflogger paramètres lente startup hook dotnet_startup_hooks web.config iis launchsettings déploiement dll',
      blocks: [
        {
          type: 'p',
          text: 'Chaque requête d’EF Core ou d’EF6 arrive dans Loginu : texte SQL, paramètres (valeurs sensibles masquées), durée, lignes lues ou modifiées, erreur, DbContext, origine (LINQ, `SaveChanges`) et `traceId` de la requête en cours. Le plus simple ne demande aucune modification de l’application : Loginu exécute les commandes pour vous.',
        },
        { type: 'action', label: 'Brancher une application .NET', tab: 'launch' },
        { type: 'h', text: 'Sans code : Loginu lance l’application (.NET 6 et plus)' },
        {
          type: 'steps',
          items: [
            '**Application .NET** (accueil, panneau Sources ou flux reçus) → **Lancer**.',
            'Choisissez le projet (`.csproj` ou son dossier), la DLL ou l’exécutable, puis **Lancer avec Loginu** : la réception HTTP s’active si besoin.',
            'Les flux `sql-<application>` (et `console-<application>`, la sortie console) s’ouvrent dès les premiers évènements ; **Arrêter** arrête l’application.',
          ],
        },
        {
          type: 'p',
          text: 'Loginu démarre l’application avec un **startup hook** .NET (`DOTNET_STARTUP_HOOKS`), livré avec lui : il écoute les évènements d’EF Core (toutes versions) et installe l’intercepteur d’EF6, sans rien changer au code ni au projet. **Profil CPU** ajoute le flame graph de l’application ([Profileur .NET](#profiler)).',
        },
        {
          type: 'code',
          title: 'Les mêmes commandes, en ligne de commande',
          code: 'loginu-dotnet run src/Acme.Api --console\nloginu-dotnet run bin/Release/net8.0/Acme.Api.dll --profile -- --urls http://localhost:5000',
        },
        { type: 'h', text: 'Application lancée ailleurs (Visual Studio, IIS, service)' },
        {
          type: 'p',
          text: 'Onglet **Visual Studio, IIS, service** de l’assistant : les variables d’environnement à poser, en PowerShell, cmd, bash ou en extrait de `launchSettings.json` (profil de lancement de Visual Studio), puis relancez l’application.',
        },
        {
          type: 'code',
          title: 'loginu-dotnet env --shell powershell',
          code: '$env:DOTNET_STARTUP_HOOKS = "C:\\Program Files\\Loginu\\dotnet\\hook\\Loginu.StartupHook.dll"\n$env:LOGINU_URL = "{http}"',
        },
        { type: 'h', text: '.NET Framework (EF6, 4.6.2 et plus)' },
        { type: 'action', label: 'Installer dans un site ou une application', tab: 'ef6' },
        {
          type: 'p',
          text: 'Choisissez le dossier du site (avec son `web.config`) ou de l’application (`.exe`). Loginu copie `Loginu.EntityFramework6.dll` et `Loginu.Sql.dll` — sans autre dépendance, ni redirection de liaison — dans son dossier `bin`, et déclare l’intercepteur dans le `.config`, après une sauvegarde (`.loginu.bak`). **Simuler** montre les changements sans rien modifier ; **Retirer** les annule.',
        },
        {
          type: 'code',
          title: 'web.config, section entityFramework (écrite par Loginu)',
          code: '<interceptors>\n  <interceptor type="Loginu.EntityFramework6.LoginuEf6Interceptor, Loginu.EntityFramework6">\n    <parameters><parameter value="{http}" /></parameters>\n  </interceptor>\n</interceptors>',
        },
        { type: 'h', text: 'Dans le code (bibliothèques)' },
        {
          type: 'p',
          text: 'Pour garder l’envoi dans le code, référencez **Loginu.EntityFrameworkCore** ou **Loginu.EntityFramework6** (dossier `dotnet/` du projet).',
        },
        {
          type: 'code',
          title: 'EF Core (.NET 8 et plus) — Program.cs',
          code: 'builder.Services.AddDbContext<CommandesContext>(o => o\n    .UseSqlServer(connectionString)\n    .AddLoginu(new Uri("{http}")));',
        },
        {
          type: 'code',
          title: 'EF6 — Global.asax.cs ou Main',
          code: 'LoginuEntityFramework6.Install(new LoginuSqlOptions\n{\n    LoginuUrl = new Uri("{http}"),\n    SlowQueryThreshold = TimeSpan.FromMilliseconds(300),\n});',
        },
        {
          type: 'list',
          items: [
            '`FilePath` : écrit aussi (ou seulement) dans un fichier JSON lignes, à ouvrir dans Loginu.',
            '`SensitiveParameters` : noms des paramètres masqués (`password`, `token`, `key`… par défaut) ; `IncludeParameterValues = false` les masque tous.',
            '`SlowQueryThreshold` : au-delà (500 ms par défaut), la requête arrive en avertissement ; la règle « Spans et requêtes SQL lents » colore sa durée.',
            '`Filter` : ignore des requêtes (santé, migrations…).',
            'Sans code (startup hook, intercepteur du `.config`) : variables `LOGINU_URL`, `LOGINU_TOKEN`, `LOGINU_SOURCE`, `LOGINU_FILE`, `LOGINU_SLOW_MS`, `LOGINU_SQL_VALUES=false`.',
          ],
        },
        {
          type: 'tip',
          text: 'Dans le panneau Détail, la requête est mise en forme et colorée. Avec le même `traceId` que les logs et les spans OpenTelemetry, « Voir la trace » et « Même identifiant » relient chaque requête à la requête HTTP qui l’a lancée.',
        },
      ],
    },
    nlog: {
      title: 'NLog',
      summary: 'Fichier au layout par défaut ou JSON, et envoi UDP à Loginu.',
      keywords: 'nlog jsonlayout network udp log4jxmlevent nlog.config',
      blocks: [
        {
          type: 'p',
          text: 'Le layout par défaut de NLog est reconnu (« NLog (layout par défaut) ») : `${longdate}|${level:uppercase=true}|${logger}|${message}`.',
        },
        { type: 'h', text: 'Fichier JSON, avec le TraceId' },
        {
          type: 'code',
          title: 'nlog.config — paquet NLog.DiagnosticSource pour ${activity}',
          code: `<target xsi:type="File" name="json" fileName="logs/app.json">
  <layout xsi:type="JsonLayout" includeEventProperties="true">
    <attribute name="time" layout="\${longdate}" />
    <attribute name="level" layout="\${level:upperCase=true}" />
    <attribute name="logger" layout="\${logger}" />
    <attribute name="message" layout="\${message}" />
    <attribute name="exception" layout="\${exception:format=tostring}" />
    <attribute name="traceId" layout="\${activity:property=TraceId}" />
  </layout>
</target>`,
        },
        { type: 'h', text: 'Envoi direct à Loginu (UDP)' },
        {
          type: 'code',
          title: 'nlog.config — NLog 6 : paquet NLog.Targets.Network',
          code: `<target xsi:type="Network" name="loginu" address="udp://127.0.0.1:{udpPort}"
        layout="\${log4jxmlevent:includeEventProperties=true}" />`,
        },
        {
          type: 'p',
          text: 'Chaque application devient un flux (nom de l’application), avec ses propriétés en colonnes.',
        },
      ],
    },
    log4net: {
      title: 'log4net',
      summary: 'Fichier texte ou XML, et envoi UDP à Loginu (UdpAppender).',
      keywords: 'log4net udpappender xmllayoutschemalog4j patternlayout rollingfileappender',
      blocks: [
        {
          type: 'p',
          text: 'Le modèle courant de log4net est reconnu (« log4net / logback ») : `%date [%thread] %-5level %logger [%property{NDC}] - %message%newline`.',
        },
        { type: 'h', text: 'Envoi direct à Loginu (UDP)' },
        {
          type: 'code',
          title: 'log4net.config',
          code: `<appender name="Loginu" type="log4net.Appender.UdpAppender">
  <remoteAddress value="127.0.0.1" />
  <remotePort value="{udpPort}" />
  <layout type="log4net.Layout.XmlLayoutSchemaLog4j" />
</appender>
<root>
  <level value="INFO" />
  <appender-ref ref="Loginu" />
</root>`,
        },
        {
          type: 'p',
          text: 'Le même layout XML dans un `RollingFileAppender` donne un fichier lu au format « log4j / log4net XML », propriétés comprises (`log4net:HostName`, contexte…).',
        },
        {
          type: 'tip',
          text: 'Pour relier ces logs aux traces : `ThreadContext.Properties["traceId"] = Activity.Current?.TraceId.ToString();` au début de chaque requête (middleware ou filtre).',
        },
      ],
    },
    java: {
      title: 'Java (Logback, Log4j 2, Spring Boot)',
      summary: 'Formats texte usuels, JSON (logstash-logback-encoder) et OpenTelemetry.',
      keywords: 'java logback log4j2 spring boot logstash json slf4j',
      blocks: [
        {
          type: 'list',
          items: [
            '**Spring Boot** : son format par défaut est reconnu tel quel.',
            '**Logback / Log4j 2** : le modèle `%d{yyyy-MM-dd HH:mm:ss.SSS} %-5level [%thread] %logger - %msg%n` est reconnu par le format « Générique ».',
          ],
        },
        { type: 'h', text: 'JSON avec logstash-logback-encoder' },
        {
          type: 'code',
          title: 'logback.xml',
          code: `<appender name="JSON" class="ch.qos.logback.core.rolling.RollingFileAppender">
  <file>logs/app.json</file>
  <encoder class="net.logstash.logback.encoder.LogstashEncoder" />
  <rollingPolicy class="ch.qos.logback.core.rolling.TimeBasedRollingPolicy">
    <fileNamePattern>logs/app.%d{yyyy-MM-dd}.json</fileNamePattern>
  </rollingPolicy>
</appender>`,
        },
        {
          type: 'tip',
          text: 'Traces : l’agent Java OpenTelemetry (`-javaagent:opentelemetry-javaagent.jar`) avec `OTEL_EXPORTER_OTLP_ENDPOINT={otlp}` et `OTEL_EXPORTER_OTLP_PROTOCOL=http/protobuf`.',
        },
      ],
    },
    'node-python': {
      title: 'Node.js et Python',
      summary: 'pino, bunyan, winston ; module logging de Python.',
      keywords: 'node nodejs pino bunyan winston python logging json syslog',
      blocks: [
        { type: 'h', text: 'Node.js' },
        {
          type: 'p',
          text: 'pino et bunyan écrivent une ligne JSON par évènement, reconnue telle quelle (niveaux numériques 10 à 60 compris). Avec winston, utilisez `format.json()` et `format.timestamp()`.',
        },
        {
          type: 'code',
          code: `const logger = require('pino')(require('pino').destination('logs/app.log'));
logger.info({ orderId: 42 }, 'Commande créée');`,
        },
        { type: 'h', text: 'Python' },
        {
          type: 'p',
          text: 'Les formats `%(asctime)s - %(name)s - %(levelname)s - %(message)s` et celui de `basicConfig()` (`NIVEAU:logger:message`) sont reconnus. Pour un envoi direct, le `SysLogHandler` vise la réception syslog de Loginu :',
        },
        {
          type: 'code',
          code: `import logging, logging.handlers
handler = logging.handlers.SysLogHandler(address=("{host}", {syslogPort}))
logging.getLogger().addHandler(handler)`,
        },
      ],
    },
    syslog: {
      title: 'Syslog (Linux, réseau)',
      summary: 'rsyslog, syslog-ng et équipements réseau envoient leurs messages à Loginu.',
      keywords:
        'syslog rsyslog syslog-ng rfc5424 rfc3164 udp tcp 514 réception réseau équipement routeur pare-feu',
      blocks: [
        {
          type: 'p',
          text: 'Loginu reçoit le syslog en UDP et en TCP sur le même port ({syslogPort}), en RFC 5424 et RFC 3164 : un flux par émetteur. Les fichiers `/var/log/syslog`, `/var/log/messages` sont aussi lus directement.',
        },
        {
          type: 'code',
          title: '/etc/rsyslog.d/loginu.conf — @@ en TCP, @ en UDP',
          code: `*.* @@{host}:{syslogPort};RSYSLOG_SyslogProtocol23Format`,
        },
        {
          type: 'code',
          title: 'syslog-ng',
          code: `destination d_loginu { network("{host}" port({syslogPort}) transport("tcp") flags(syslog-protocol)); };
log { source(s_src); destination(d_loginu); };`,
        },
        {
          type: 'code',
          title: 'Test depuis Linux',
          code: `logger -n {host} -P {syslogPort} -T --rfc5424 "Bonjour Loginu"`,
        },
        {
          type: 'tip',
          text: 'Le port 514 demande des droits d’administrateur sous Linux et macOS : choisissez un port au-dessus de 1024 sur le poste, ou publiez 514 vers 5514 avec Docker. Syslog n’a pas d’authentification : réservez-le à un réseau de confiance.',
        },
      ],
    },
    journald: {
      title: 'journald (systemd)',
      summary: 'Exporter le journal d’un service avec journalctl et l’ouvrir dans Loginu.',
      keywords: 'journald journalctl systemd json export short-iso service unit',
      blocks: [
        {
          type: 'p',
          text: 'Les sorties `json`, `json-pretty`, `json-seq`, `export` et `short-iso` de `journalctl` sont reconnues : niveau, programme, unité systemd et PID en colonnes.',
        },
        {
          type: 'code',
          title: 'Exporter le journal d’un service',
          code: `journalctl -u mon-service --since "1 hour ago" -o json --all > mon-service.json`,
        },
        {
          type: 'code',
          title: 'Suivre en direct (le fichier est lu au fil de l’eau)',
          code: `journalctl -u mon-service -f -o json --all > /tmp/mon-service.json`,
        },
        {
          type: 'tip',
          text: '`--all` garde les champs de plus de 4 Ko (piles d’appels). Pour un envoi continu par le réseau, laissez journald transmettre à rsyslog (`ForwardToSyslog=yes`), puis voir [Syslog](#syslog).',
        },
      ],
    },
    containers: {
      title: 'Docker et Kubernetes',
      summary: 'Lire les fichiers de logs des conteneurs, contenu JSON compris.',
      keywords: 'docker kubernetes k8s conteneur pod containerd cri json-file',
      blocks: [
        {
          type: 'p',
          text: 'Les fichiers écrits par Docker (`json-file`) et par Kubernetes (containerd, CRI-O) sont reconnus. La ligne de l’application est décodée si elle est en JSON ou en logfmt, et les lignes coupées sont recollées.',
        },
        {
          type: 'table',
          head: ['Plateforme', 'Fichiers'],
          rows: [
            ['Docker', '`/var/lib/docker/containers/<id>/<id>-json.log`'],
            ['Kubernetes', '`/var/log/pods/<namespace>_<pod>_<uid>/<conteneur>/0.log`'],
          ],
        },
        {
          type: 'p',
          text: 'Suivez le dossier (motif `*.log`, récursif) pour que les nouveaux conteneurs s’ajoutent seuls. Sur un serveur, lancez `loginu-server` avec `--root /var/lib/docker/containers` ou `--root /var/log/pods`.',
        },
        {
          type: 'tip',
          text: 'Dans le conteneur, écrivez vos logs en JSON sur la sortie standard (Serilog CLEF, `AddJsonConsole`, pino…) : chaque propriété devient une colonne.',
        },
      ],
    },
    windows: {
      title: 'IIS, SQL Server et Windows',
      summary: 'Où trouver les logs IIS, HTTPERR, pare-feu, SQL Server et CBS.',
      keywords: 'iis w3c httperr pare-feu firewall sql server errorlog cbs dism windows',
      blocks: [
        {
          type: 'table',
          head: ['Source', 'Emplacement par défaut'],
          rows: [
            ['IIS (W3C)', '`%SystemDrive%\\inetpub\\logs\\LogFiles\\W3SVC<n>\\u_ex*.log`'],
            ['HTTP.sys (HTTPERR)', '`%SystemRoot%\\System32\\LogFiles\\HTTPERR`'],
            ['Pare-feu Windows', '`%SystemRoot%\\System32\\LogFiles\\Firewall\\pfirewall.log`'],
            ['SQL Server', '`…\\MSSQL<version>.<instance>\\MSSQL\\Log\\ERRORLOG`'],
            ['CBS / DISM', '`%windir%\\Logs\\CBS\\CBS.log`, `%windir%\\Logs\\DISM\\dism.log`'],
          ],
        },
        {
          type: 'list',
          items: [
            'Les champs W3C sont lus d’après l’en-tête `#Fields:` : ajoutez dans IIS ceux qui vous intéressent (temps de réponse, octets, en-têtes personnalisés).',
            'L’ERRORLOG de SQL Server est en UTF-16 : il est transcodé à la lecture. Les erreurs de gravité 11 et plus sont au niveau ERROR.',
            'La journalisation du pare-feu est désactivée par défaut : Pare-feu Windows Defender → Propriétés → Journalisation.',
          ],
        },
        {
          type: 'tip',
          text: 'Pour suivre un serveur Windows sans s’y connecter, installez-y `loginu-server` avec `--root` sur les dossiers de logs, puis ouvrez son interface web.',
        },
      ],
    },
  },
  releases: {
    installed: 'Version installée',
    isNew: 'Nouveau',
    note: '',
    empty: 'Aucune note de version pour le moment.',
    untranslated: 'Pas encore traduite : texte d’origine en anglais.',
    sections: {
      '✨': 'Nouveautés',
      '🐛': 'Corrections',
      '⚡': 'Performances',
      '♻️': 'Refonte du code',
      '📚': 'Documentation',
      '📦': 'Build et dépendances',
    },
  },
  tour: {
    title: 'Prise en main rapide',
    step: 'Étape {current} sur {total}',
    previous: 'Précédent',
    next: 'Suivant',
    skip: 'Passer',
    finish: 'C’est parti',
    steps: [
      {
        icon: 'welcome',
        title: 'Bienvenue dans Loginu',
        text: 'Un lecteur de logs rapide : il lit vos fichiers **sur place**, même de plusieurs Go, et affiche les nouvelles lignes en direct. Voici l’essentiel en une minute.',
      },
      {
        icon: 'open',
        title: 'Ouvrir des logs',
        text: 'Ouvrez des fichiers ({mod} + O) ou glissez-les sur la fenêtre : leur format est détecté automatiquement.',
        points: [
          '**Plusieurs fichiers** forment une seule vue, fusionnée par heure.',
          '**Un dossier suivi** ajoute aussi ses futurs fichiers (rotation, un fichier par jour).',
          '**Une URL** ({mod} + L) : un log servi en HTTP(S), suivi lui aussi en direct.',
        ],
        actions: [
          { action: 'open', label: 'Ouvrir des fichiers…' },
          { action: 'openFolder', label: 'Suivre un dossier…' },
        ],
      },
      {
        icon: 'live',
        title: 'Suivre en direct',
        text: 'Le bouton **Suivre** garde la grille collée aux dernières lignes. Préférez-vous les plus récentes en haut ? Choisissez-le ici (modifiable dans Réglages → Apparence).',
        actions: [{ action: 'newestFirst', label: 'Plus récents en haut' }],
      },
      {
        icon: 'search',
        title: 'Rechercher et filtrer',
        text: 'Retrouvez l’évènement qui compte parmi des millions.',
        points: [
          '**Recherche** ({mod} + F), en texte ou en expression régulière.',
          '**Niveaux** d’un clic, **filtres** par clic droit sur une cellule (« Filtrer sur… », « Exclure… »).',
          '**Chronologie** : glissez pour ne garder qu’une période.',
        ],
      },
      {
        icon: 'sort',
        title: 'Trier et choisir les colonnes',
        text: 'Un clic sur un en-tête trie la grille (un second clic inverse l’ordre). Clic droit sur un en-tête : filtrer, grouper, masquer la colonne ou **choisir les colonnes** affichées.',
      },
      {
        icon: 'panels',
        title: 'Des panneaux à votre main',
        text: 'Détail, Sources, Statistiques, Trace et Profil se rangent à gauche, à droite, sous la grille ou en bas de la fenêtre : glissez leur onglet, des guides montrent où il ira. Leur taille n’a pas de limite, la grille garde juste de quoi rester lisible.',
      },
      {
        icon: 'sql',
        title: 'Requêtes SQL',
        text: 'Une requête dans un log est mise en forme dans le Détail. Copiez-la, avec ou sans les valeurs de ses paramètres, ou **exécutez-la** sur SQL Server, PostgreSQL ou Oracle.',
      },
      {
        icon: 'integrate',
        title: 'Envoyer les logs de vos applications',
        text: 'Loginu reçoit aussi les logs par le réseau (Serilog, NLog, log4net, syslog, OpenTelemetry) et branche une application .NET sans modifier son code : requêtes d’Entity Framework, console et profil CPU.',
        actions: [{ action: 'dotnet', label: 'Application .NET…' }],
      },
      {
        icon: 'done',
        title: 'Vous êtes prêt',
        text: 'L’aide (F1) détaille chaque fonction et chaque intégration. Cette prise en main y reste disponible.',
        actions: [
          { action: 'help', label: 'Ouvrir l’aide' },
          { action: 'releases', label: 'Voir les nouveautés' },
        ],
      },
    ],
  },
};
