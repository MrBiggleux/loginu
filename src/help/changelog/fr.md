# Changelog (français)

<!--
  Traduction de CHANGELOG.md (écrit par release-please, en anglais) : mêmes versions, mêmes
  sections et mêmes éléments dans le même ordre (vérifié par src/lib/releaseNotes.test.ts).
  Une version pas encore traduite s'affiche en anglais. Ne jamais modifier CHANGELOG.md à la main.
  Issues, pull requests et commits des versions jusqu'à la 0.4.0 : dépôt MrBiggleux/loginu-archive
  (historique réécrit à la publication du dépôt ; les tags, eux, sont restés).
-->

## [0.7.1](https://github.com/MrBiggleux/loginu/compare/v0.7.0...v0.7.1)


### 🐛 Corrections

* **tauri:** installateurs de nouveau publiés (absents de la 0.7.0)

## [0.7.0](https://github.com/MrBiggleux/loginu/compare/v0.6.1...v0.7.0) (2026-12-23)


### ✨ Nouveautés

* **dotnet:** le compagnon .NET passe à .NET 10 et demande le runtime .NET 10 ou plus récent ([#33](https://github.com/MrBiggleux/loginu/issues/33)) ([606a6f3](https://github.com/MrBiggleux/loginu/commit/606a6f34892bb22869b5471cca223636d35f3fd1))


### 📦 Build et dépendances

* mise à jour de 15 dépendances npm ([#22](https://github.com/MrBiggleux/loginu/issues/22)) ([c640ed3](https://github.com/MrBiggleux/loginu/commit/c640ed3851489bbd46340f5149b2c506607354ac))
* mise à jour de 9 dépendances NuGet ([#28](https://github.com/MrBiggleux/loginu/issues/28)) ([cfc55db](https://github.com/MrBiggleux/loginu/commit/cfc55db3c6e05261f731b686dba4e896c166f496))

## [0.6.1](https://github.com/MrBiggleux/loginu/compare/v0.6.0...v0.6.1) (2026-12-22)


### 🐛 Corrections

* **sql:** la détection des requêtes ne fige plus l'interface sur certains messages ([#30](https://github.com/MrBiggleux/loginu/issues/30)) ([36edc50](https://github.com/MrBiggleux/loginu/commit/36edc500f3407ae9cb459ed34d0a4410f8afb44c))

## [0.6.0](https://github.com/MrBiggleux/loginu/compare/v0.5.0...v0.6.0) (2026-12-22)


### ✨ Nouveautés

* mises à jour automatiques depuis les releases GitHub ([#23](https://github.com/MrBiggleux/loginu/issues/23)) ([3080e79](https://github.com/MrBiggleux/loginu/commit/3080e791c5213d855c2b117a6a1ebaadb519c8c3))
* **macos:** application et serveur signés et notarisés par Apple ([#24](https://github.com/MrBiggleux/loginu/issues/24)) ([eb21767](https://github.com/MrBiggleux/loginu/commit/eb217670582f0624f9a3bd69c014dc5ffcbced83))

## [0.5.0](https://github.com/MrBiggleux/loginu/compare/v0.4.0...v0.5.0) (2026-12-21)


### ✨ Nouveautés

* **aide:** notes de version en anglais, traduites en français ([1a060da](https://github.com/MrBiggleux/loginu/commit/1a060da1a3614fcb997d83aacae336fad222382b))
* **url:** avertissement quand une authentification partirait en clair (http://) ([6c4fd09](https://github.com/MrBiggleux/loginu/commit/6c4fd092191d45cb2d10e6dc0f4b1bb9385ce67a))


### ⚡ Performances

* **url:** relectures espacées quand le serveur ignore Range ([b0e4280](https://github.com/MrBiggleux/loginu/commit/b0e42801b5626ff25a29620360d8d64c8fe82fc8))


### 📚 Documentation

* releases compilées sur Actions, PUBLICATION_LOCALE facultative ([#19](https://github.com/MrBiggleux/loginu/issues/19)) ([352db67](https://github.com/MrBiggleux/loginu/commit/352db679775939a33dca42adb8a2840eaa91196a))


### 📦 Build et dépendances

* **deps:** mises à jour de sécurité de cookie, vite, eslint et typescript-eslint ([#21](https://github.com/MrBiggleux/loginu/issues/21)) ([da9634d](https://github.com/MrBiggleux/loginu/commit/da9634dfc7fded49d9394b2c176767914848476c))
* **publication:** script de publication commun à toute la suite ([00d1213](https://github.com/MrBiggleux/loginu/commit/00d121350a02bb8ba1fbf4ae200b01889459c585))

## [0.4.0](https://github.com/MrBiggleux/loginu/compare/v0.3.0...v0.4.0) (2026-11-25)


### ✨ Nouveautés

* **url:** authentification par hôte des logs ouverts par URL ([5221a8f](https://github.com/MrBiggleux/loginu-archive/commit/5221a8fae73ca1efc1d3a8e0caba708f1793b9c5))
* **ia:** fournisseur « compatible OpenAI » repris de Kodama ([971e047](https://github.com/MrBiggleux/loginu-archive/commit/971e047de0244be4823c5ec81437bb3708f27c2b))
* logs par URL, kit du Bestiaire, dépendances à jour et CI à la main ([#78](https://github.com/MrBiggleux/loginu-archive/issues/78)) ([4715f27](https://github.com/MrBiggleux/loginu-archive/commit/4715f27dd1759efeac7c95205b0ae36203e07ee8))
* menus contextuels du panneau Sources, bouton Panneaux et connexion à Copilot par code ([#70](https://github.com/MrBiggleux/loginu-archive/issues/70)) ([b15aed1](https://github.com/MrBiggleux/loginu-archive/commit/b15aed1d7c593f902f7ffec8d070348af3cbc130))
* ouvrir et suivre des logs par URL ([6c441f3](https://github.com/MrBiggleux/loginu-archive/commit/6c441f36a762dc754295abcf0166339ca96c79bf))
* **publication:** publier une version soi-même pour le site du Bestiaire ([3200e6d](https://github.com/MrBiggleux/loginu-archive/commit/3200e6da294e1311552762536c0117f38540a995))


### 🐛 Corrections

* **panneaux:** message d'un panneau vide visible même réduit ([4d980dc](https://github.com/MrBiggleux/loginu-archive/commit/4d980dcd6b7b2d5f0714f6367d3bc1519ca3069e))
* **ia:** ne jamais vérifier une clé « compatible » chez un autre fournisseur ([d1cbe0a](https://github.com/MrBiggleux/loginu-archive/commit/d1cbe0a037147ff6ec32368e930df5119488b392))


### ♻️ Refonte du code

* **ia:** couche IA reprise du kit du Bestiaire (bestiaire-ai, @bestiaire/ai) ([5b783b6](https://github.com/MrBiggleux/loginu-archive/commit/5b783b6ad6070872bad7ef0e31c95825a9fbdc81))
* **core:** décodeur par octets, détection sur des octets et profils intégrés côté moteur ([0239938](https://github.com/MrBiggleux/loginu-archive/commit/023993800e5efd0c0d800319f3760a1ef6a3a696))
* kit du Bestiaire fusionné avec la lecture des logs par URL ([f414b57](https://github.com/MrBiggleux/loginu-archive/commit/f414b579c7ab3d32890115f6b8c7d40040548718))
* **ingest:** réception des logs reprise du kit (bestiaire-logingest) ([0cbf3e2](https://github.com/MrBiggleux/loginu-archive/commit/0cbf3e299ca774d308f034d6a43fba584bc2e907))


### 📦 Build et dépendances

* Bump Microsoft.Data.SqlClient and 5 others ([9054c34](https://github.com/MrBiggleux/loginu-archive/commit/9054c345f68527447ad33d95321eb3c57da52d92))
* Bump the cargo group across 1 directory with 4 updates ([4962776](https://github.com/MrBiggleux/loginu-archive/commit/4962776aa8410d148e575debc5676bfa9bc33b59))
* Bump the npm group across 1 directory with 9 updates ([95c255e](https://github.com/MrBiggleux/loginu-archive/commit/95c255e82a4e3600dae79274b347c004ea6f35b8))
* **kit:** moteur d'analyse et rendu des logs repris du kit du Bestiaire ([6e6cf01](https://github.com/MrBiggleux/loginu-archive/commit/6e6cf013eb64b98d17d0d8de2e59616871ae3b55))
* **dotnet:** version des compagnons .NET tenue par release-please ([#67](https://github.com/MrBiggleux/loginu-archive/issues/67)) ([e8db2d4](https://github.com/MrBiggleux/loginu-archive/commit/e8db2d4ad7734fae3c7a6adb07c29502162c23b3))

## [0.3.0](https://github.com/MrBiggleux/loginu/compare/v0.2.0...v0.3.0) (2026-10-25)


### ⚠ BREAKING CHANGES

* l'image Docker devient ghcr.io/mrbiggleux/loginu-server et les binaires loginu-server / loginu-dotnet ; les paquets .NET s'appellent Loginu.* (namespaces et types renommés : AddLoggy → AddLoginu, LoggySqlOptions → LoginuSqlOptions).

### ✨ Nouveautés

* aides IA, thèmes à contraste élevé, accent sarcelle et nom Loginu partout ([#61](https://github.com/MrBiggleux/loginu-archive/issues/61)) ([5f0748d](https://github.com/MrBiggleux/loginu-archive/commit/5f0748d9f164334d4a84d7d2dff6c03f45899065))
* **ia:** historique des analyses dans un panneau dédié ([5f0748d](https://github.com/MrBiggleux/loginu-archive/commit/5f0748d9f164334d4a84d7d2dff6c03f45899065))
* icône Loginu sur fond sarcelle, CI allégée (sans macOS Intel) ([#58](https://github.com/MrBiggleux/loginu-archive/issues/58)) ([dc87baf](https://github.com/MrBiggleux/loginu-archive/commit/dc87bafd4e17a98c93a1bd89767df1e65401b4c7))

## [0.2.0](https://github.com/MrBiggleux/loginu/compare/loggy-v0.1.0...v0.2.0) (2026-10-20)


### ✨ Nouveautés

* accueil au démarrage avec espaces de travail et fichiers récents ([5f40059](https://github.com/MrBiggleux/loginu-archive/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* aide intégrée, prise en main et guides d'intégration ([22185ea](https://github.com/MrBiggleux/loginu-archive/commit/22185eacc91ed998b066394c964c30b5dbb5ddc8))
* annulation des ouvertures longues ([22185ea](https://github.com/MrBiggleux/loginu-archive/commit/22185eacc91ed998b066394c964c30b5dbb5ddc8))
* assistant « Application .NET » — requêtes EF Core et EF6, console et profil d'une application sans modifier son code ([6dc24d8](https://github.com/MrBiggleux/loginu-archive/commit/6dc24d85fbf20c40f815487637dc95ea20df2794))
* avancement des ouvertures longues (barre de progression) ([5f40059](https://github.com/MrBiggleux/loginu-archive/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* chronologie au-dessus de la grille des logs ([#22](https://github.com/MrBiggleux/loginu-archive/issues/22)) ([61d4a4a](https://github.com/MrBiggleux/loginu-archive/commit/61d4a4af2373b45ae924e10933a96ea11bf4c208))
* colonnes de corrélation choisies d'un clic ([22185ea](https://github.com/MrBiggleux/loginu-archive/commit/22185eacc91ed998b066394c964c30b5dbb5ddc8))
* coloration syntaxique du panneau Détail (JSON, piles d'appels, exceptions, valeurs) ([6dc24d8](https://github.com/MrBiggleux/loginu-archive/commit/6dc24d85fbf20c40f815487637dc95ea20df2794))
* espaces de travail, session restaurée et éléments récents ([#4](https://github.com/MrBiggleux/loginu-archive/issues/4)) ([40f7ac3](https://github.com/MrBiggleux/loginu-archive/commit/40f7ac34c0b4880a1945cbcd2e1abecdd3a2f7aa))
* export de la vue filtrée et copie de plusieurs lignes ([#8](https://github.com/MrBiggleux/loginu-archive/issues/8)) ([40f7ac3](https://github.com/MrBiggleux/loginu-archive/commit/40f7ac34c0b4880a1945cbcd2e1abecdd3a2f7aa))
* favoris parmi les fichiers, dossiers et espaces de travail récents ([5f40059](https://github.com/MrBiggleux/loginu-archive/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* format ERRORLOG de SQL Server et lecture des fichiers UTF-16 ([5f40059](https://github.com/MrBiggleux/loginu-archive/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* format journalctl -o export ([5f40059](https://github.com/MrBiggleux/loginu-archive/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* format journalctl -o json-pretty et objets JSON indentés sur plusieurs lignes ([5f40059](https://github.com/MrBiggleux/loginu-archive/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* format journalctl -o short-iso et rsyslog à date ISO ([5f40059](https://github.com/MrBiggleux/loginu-archive/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* format journald (journalctl -o json) ([5f40059](https://github.com/MrBiggleux/loginu-archive/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* format Syslog RFC 5424 ([5f40059](https://github.com/MrBiggleux/loginu-archive/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* formats Docker, Kubernetes CRI, logfmt, GELF et journaux de serveurs ([5f40059](https://github.com/MrBiggleux/loginu-archive/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* formats log4net et console ASP.NET Core ([5f40059](https://github.com/MrBiggleux/loginu-archive/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* groupes d'onglets et regroupement des entrées par colonne ([#20](https://github.com/MrBiggleux/loginu-archive/issues/20)) ([f1abdf1](https://github.com/MrBiggleux/loginu-archive/commit/f1abdf13a6d940725842171780222663a46ac828))
* import des profils CPU (speedscope, Chrome trace, cpuprofile) ([3feca01](https://github.com/MrBiggleux/loginu-archive/commit/3feca01963a141262799e2a6499c4a97f19987c7))
* infobulle avec le chemin complet des éléments récents ([5f40059](https://github.com/MrBiggleux/loginu-archive/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* lecture des fichiers en Windows-1252 ([5f40059](https://github.com/MrBiggleux/loginu-archive/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* lignes Docker coupées au-delà de 16 Ko recollées ([5f40059](https://github.com/MrBiggleux/loginu-archive/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* loggy-dotnet run, env et ef6 install, compagnon livré avec l'application ([6dc24d8](https://github.com/MrBiggleux/loginu-archive/commit/6dc24d85fbf20c40f815487637dc95ea20df2794))
* menu contextuel sur les en-têtes de colonnes de la grille ([4452189](https://github.com/MrBiggleux/loginu-archive/commit/44521892108b835bc9800394b3630b5a1bc414b6))
* mode focus de la liste des évènements ([22185ea](https://github.com/MrBiggleux/loginu-archive/commit/22185eacc91ed998b066394c964c30b5dbb5ddc8))
* niveaux harmonisés pour tous les formats ([5f40059](https://github.com/MrBiggleux/loginu-archive/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* panneau Détail adaptatif, séparateur réglable ([5f40059](https://github.com/MrBiggleux/loginu-archive/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* panneau Profil, flame graph des traces et statistiques par endpoint ([3feca01](https://github.com/MrBiggleux/loginu-archive/commit/3feca01963a141262799e2a6499c4a97f19987c7))
* panneau Trace, cascade d'une requête ([22185ea](https://github.com/MrBiggleux/loginu-archive/commit/22185eacc91ed998b066394c964c30b5dbb5ddc8))
* panneaux superposés dans une même zone d'ancrage ([5f40059](https://github.com/MrBiggleux/loginu-archive/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* profileur CPU .NET en direct (compagnon loggy-dotnet) ([3feca01](https://github.com/MrBiggleux/loginu-archive/commit/3feca01963a141262799e2a6499c4a97f19987c7))
* réception de logs par HTTP et UDP, et format JSON (une ligne par évènement) ([#1](https://github.com/MrBiggleux/loginu-archive/issues/1)) ([40f7ac3](https://github.com/MrBiggleux/loginu-archive/commit/40f7ac34c0b4880a1945cbcd2e1abecdd3a2f7aa))
* réception OpenTelemetry (OTLP/HTTP) des traces et des logs ([41a8330](https://github.com/MrBiggleux/loginu-archive/commit/41a8330ba8390474e60ac4e143b7c50fa8fea2b2))
* réception syslog réseau en UDP et en TCP ([5f40059](https://github.com/MrBiggleux/loginu-archive/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* requêtes SQL d'Entity Framework (EF Core et EF6) dans Loggy ([3feca01](https://github.com/MrBiggleux/loginu-archive/commit/3feca01963a141262799e2a6499c4a97f19987c7))
* serveur Loggy avec interface web, en HTTP ou HTTPS ([#24](https://github.com/MrBiggleux/loginu-archive/issues/24)) ([40f7ac3](https://github.com/MrBiggleux/loginu-archive/commit/40f7ac34c0b4880a1945cbcd2e1abecdd3a2f7aa))
* spans OpenTelemetry dans la grille (durée, règles, ordre) ([41a8330](https://github.com/MrBiggleux/loginu-archive/commit/41a8330ba8390474e60ac4e143b7c50fa8fea2b2))
* suivre un identifiant de corrélation à travers les sources ([#3](https://github.com/MrBiggleux/loginu-archive/issues/3)) ([40f7ac3](https://github.com/MrBiggleux/loginu-archive/commit/40f7ac34c0b4880a1945cbcd2e1abecdd3a2f7aa))
* thèmes complets (Darcula, IntelliJ, One Dark, Nord, Solarized, GitHub) en clair et en sombre ([6dc24d8](https://github.com/MrBiggleux/loginu-archive/commit/6dc24d85fbf20c40f815487637dc95ea20df2794))
* zone d'ancrage en bas de la fenêtre, sur toute la largeur ([22185ea](https://github.com/MrBiggleux/loginu-archive/commit/22185eacc91ed998b066394c964c30b5dbb5ddc8))


### 🐛 Corrections

* démarrage de l'application sur une machine sans toolchain Rust par défaut ([3feca01](https://github.com/MrBiggleux/loginu-archive/commit/3feca01963a141262799e2a6499c4a97f19987c7))
* filtre « sources masquées » compact et toujours supprimable ([1d22b96](https://github.com/MrBiggleux/loginu-archive/commit/1d22b9690b8837e6895eff0ecfca65073f5d67a3))
* le fond des lignes couvre toute la largeur quand la grille est étroite ([40f7ac3](https://github.com/MrBiggleux/loginu-archive/commit/40f7ac34c0b4880a1945cbcd2e1abecdd3a2f7aa))
* les deux colonnes de l'accueil ont la même hauteur ([5f40059](https://github.com/MrBiggleux/loginu-archive/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* les entrées des menus contextuels ne débordent plus quand la valeur est longue ([4452189](https://github.com/MrBiggleux/loginu-archive/commit/44521892108b835bc9800394b3630b5a1bc414b6))
* liste « fait partie de » sur la colonne de corrélation, avec recherche ([22185ea](https://github.com/MrBiggleux/loginu-archive/commit/22185eacc91ed998b066394c964c30b5dbb5ddc8))
* Loggy.Sql sans dépendance NuGet, déployable tel quel sous .NET Framework ([6dc24d8](https://github.com/MrBiggleux/loginu-archive/commit/6dc24d85fbf20c40f815487637dc95ea20df2794))
* navigation dans l'aide sous Windows (WebView2) ([3feca01](https://github.com/MrBiggleux/loginu-archive/commit/3feca01963a141262799e2a6499c4a97f19987c7))
* TraceId et SpanId de Serilog CLEF reliés aux traces ([22185ea](https://github.com/MrBiggleux/loginu-archive/commit/22185eacc91ed998b066394c964c30b5dbb5ddc8))
* un groupe de panneaux fusionné reprend toute la largeur de sa zone ([22185ea](https://github.com/MrBiggleux/loginu-archive/commit/22185eacc91ed998b066394c964c30b5dbb5ddc8))
* un onglet vide affiche l'accueil en plein écran, sans les panneaux ([5f40059](https://github.com/MrBiggleux/loginu-archive/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* une erreur d'affichage n'efface plus toute la fenêtre ([3feca01](https://github.com/MrBiggleux/loginu-archive/commit/3feca01963a141262799e2a6499c4a97f19987c7))


### 📦 Build et dépendances

* Bump @types/node ([#26](https://github.com/MrBiggleux/loginu-archive/issues/26)) ([80cb5af](https://github.com/MrBiggleux/loginu-archive/commit/80cb5af694b5d88f3d36f154746593594a78b366))
* Bump the cargo group across 1 directory with 2 updates ([#45](https://github.com/MrBiggleux/loginu-archive/issues/45)) ([ad8acf9](https://github.com/MrBiggleux/loginu-archive/commit/ad8acf942dbb652b180ca1fdfabb57c471da575a))
* les intégrations Entity Framework gardent EF Core 8 comme version minimale ([444ecf4](https://github.com/MrBiggleux/loginu-archive/commit/444ecf441ee2a0a2ba36b5e900e322553a044a61))
* TraceEvent 4.0 pour le profileur .NET ([444ecf4](https://github.com/MrBiggleux/loginu-archive/commit/444ecf441ee2a0a2ba36b5e900e322553a044a61))

## 0.1.0 (2026-10-19)


### ✨ Nouveautés

* première version de Loggy, lecteur de logs multiplateforme ([#11](https://github.com/MrBiggleux/loginu-archive/issues/11)) ([eff47b7](https://github.com/MrBiggleux/loginu-archive/commit/eff47b7e68e31ef76ad36d5056c5211dcd9815cf))
