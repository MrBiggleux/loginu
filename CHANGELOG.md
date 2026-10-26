# Changelog

## [0.3.0](https://github.com/MrBiggleux/loginu/compare/v0.2.0...v0.3.0) (2026-10-25)


### ⚠ BREAKING CHANGES

* l'image Docker devient ghcr.io/mrbiggleux/loginu-server et les binaires loginu-server / loginu-dotnet ; les paquets .NET s'appellent Loginu.* (namespaces et types renommés : AddLoggy → AddLoginu, LoggySqlOptions → LoginuSqlOptions).

### ✨ Nouveautés

* aides IA, thèmes à contraste élevé, accent sarcelle et nom Loginu partout ([#61](https://github.com/MrBiggleux/loginu/issues/61)) ([5f0748d](https://github.com/MrBiggleux/loginu/commit/5f0748d9f164334d4a84d7d2dff6c03f45899065))
* **ia:** historique des analyses dans un panneau dédié ([5f0748d](https://github.com/MrBiggleux/loginu/commit/5f0748d9f164334d4a84d7d2dff6c03f45899065))
* icône Loginu sur fond sarcelle, CI allégée (sans macOS Intel) ([#58](https://github.com/MrBiggleux/loginu/issues/58)) ([dc87baf](https://github.com/MrBiggleux/loginu/commit/dc87bafd4e17a98c93a1bd89767df1e65401b4c7))

## [0.2.0](https://github.com/MrBiggleux/loggy/compare/v0.1.0...v0.2.0) (2026-10-20)


### ✨ Nouveautés

* accueil au démarrage avec espaces de travail et fichiers récents ([5f40059](https://github.com/MrBiggleux/loggy/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* aide intégrée, prise en main et guides d'intégration ([22185ea](https://github.com/MrBiggleux/loggy/commit/22185eacc91ed998b066394c964c30b5dbb5ddc8))
* annulation des ouvertures longues ([22185ea](https://github.com/MrBiggleux/loggy/commit/22185eacc91ed998b066394c964c30b5dbb5ddc8))
* assistant « Application .NET » — requêtes EF Core et EF6, console et profil d'une application sans modifier son code ([6dc24d8](https://github.com/MrBiggleux/loggy/commit/6dc24d85fbf20c40f815487637dc95ea20df2794))
* avancement des ouvertures longues (barre de progression) ([5f40059](https://github.com/MrBiggleux/loggy/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* chronologie au-dessus de la grille des logs ([#22](https://github.com/MrBiggleux/loggy/issues/22)) ([61d4a4a](https://github.com/MrBiggleux/loggy/commit/61d4a4af2373b45ae924e10933a96ea11bf4c208))
* colonnes de corrélation choisies d'un clic ([22185ea](https://github.com/MrBiggleux/loggy/commit/22185eacc91ed998b066394c964c30b5dbb5ddc8))
* coloration syntaxique du panneau Détail (JSON, piles d'appels, exceptions, valeurs) ([6dc24d8](https://github.com/MrBiggleux/loggy/commit/6dc24d85fbf20c40f815487637dc95ea20df2794))
* espaces de travail, session restaurée et éléments récents ([#4](https://github.com/MrBiggleux/loggy/issues/4)) ([40f7ac3](https://github.com/MrBiggleux/loggy/commit/40f7ac34c0b4880a1945cbcd2e1abecdd3a2f7aa))
* export de la vue filtrée et copie de plusieurs lignes ([#8](https://github.com/MrBiggleux/loggy/issues/8)) ([40f7ac3](https://github.com/MrBiggleux/loggy/commit/40f7ac34c0b4880a1945cbcd2e1abecdd3a2f7aa))
* favoris parmi les fichiers, dossiers et espaces de travail récents ([5f40059](https://github.com/MrBiggleux/loggy/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* format ERRORLOG de SQL Server et lecture des fichiers UTF-16 ([5f40059](https://github.com/MrBiggleux/loggy/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* format journalctl -o export ([5f40059](https://github.com/MrBiggleux/loggy/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* format journalctl -o json-pretty et objets JSON indentés sur plusieurs lignes ([5f40059](https://github.com/MrBiggleux/loggy/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* format journalctl -o short-iso et rsyslog à date ISO ([5f40059](https://github.com/MrBiggleux/loggy/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* format journald (journalctl -o json) ([5f40059](https://github.com/MrBiggleux/loggy/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* format Syslog RFC 5424 ([5f40059](https://github.com/MrBiggleux/loggy/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* formats Docker, Kubernetes CRI, logfmt, GELF et journaux de serveurs ([5f40059](https://github.com/MrBiggleux/loggy/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* formats log4net et console ASP.NET Core ([5f40059](https://github.com/MrBiggleux/loggy/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* groupes d'onglets et regroupement des entrées par colonne ([#20](https://github.com/MrBiggleux/loggy/issues/20)) ([f1abdf1](https://github.com/MrBiggleux/loggy/commit/f1abdf13a6d940725842171780222663a46ac828))
* import des profils CPU (speedscope, Chrome trace, cpuprofile) ([3feca01](https://github.com/MrBiggleux/loggy/commit/3feca01963a141262799e2a6499c4a97f19987c7))
* infobulle avec le chemin complet des éléments récents ([5f40059](https://github.com/MrBiggleux/loggy/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* lecture des fichiers en Windows-1252 ([5f40059](https://github.com/MrBiggleux/loggy/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* lignes Docker coupées au-delà de 16 Ko recollées ([5f40059](https://github.com/MrBiggleux/loggy/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* loggy-dotnet run, env et ef6 install, compagnon livré avec l'application ([6dc24d8](https://github.com/MrBiggleux/loggy/commit/6dc24d85fbf20c40f815487637dc95ea20df2794))
* menu contextuel sur les en-têtes de colonnes de la grille ([4452189](https://github.com/MrBiggleux/loggy/commit/44521892108b835bc9800394b3630b5a1bc414b6))
* mode focus de la liste des évènements ([22185ea](https://github.com/MrBiggleux/loggy/commit/22185eacc91ed998b066394c964c30b5dbb5ddc8))
* niveaux harmonisés pour tous les formats ([5f40059](https://github.com/MrBiggleux/loggy/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* panneau Détail adaptatif, séparateur réglable ([5f40059](https://github.com/MrBiggleux/loggy/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* panneau Profil, flame graph des traces et statistiques par endpoint ([3feca01](https://github.com/MrBiggleux/loggy/commit/3feca01963a141262799e2a6499c4a97f19987c7))
* panneau Trace, cascade d'une requête ([22185ea](https://github.com/MrBiggleux/loggy/commit/22185eacc91ed998b066394c964c30b5dbb5ddc8))
* panneaux superposés dans une même zone d'ancrage ([5f40059](https://github.com/MrBiggleux/loggy/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* profileur CPU .NET en direct (compagnon loggy-dotnet) ([3feca01](https://github.com/MrBiggleux/loggy/commit/3feca01963a141262799e2a6499c4a97f19987c7))
* réception de logs par HTTP et UDP, et format JSON (une ligne par évènement) ([#1](https://github.com/MrBiggleux/loggy/issues/1)) ([40f7ac3](https://github.com/MrBiggleux/loggy/commit/40f7ac34c0b4880a1945cbcd2e1abecdd3a2f7aa))
* réception OpenTelemetry (OTLP/HTTP) des traces et des logs ([41a8330](https://github.com/MrBiggleux/loggy/commit/41a8330ba8390474e60ac4e143b7c50fa8fea2b2))
* réception syslog réseau en UDP et en TCP ([5f40059](https://github.com/MrBiggleux/loggy/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* requêtes SQL d'Entity Framework (EF Core et EF6) dans Loggy ([3feca01](https://github.com/MrBiggleux/loggy/commit/3feca01963a141262799e2a6499c4a97f19987c7))
* serveur Loggy avec interface web, en HTTP ou HTTPS ([#24](https://github.com/MrBiggleux/loggy/issues/24)) ([40f7ac3](https://github.com/MrBiggleux/loggy/commit/40f7ac34c0b4880a1945cbcd2e1abecdd3a2f7aa))
* spans OpenTelemetry dans la grille (durée, règles, ordre) ([41a8330](https://github.com/MrBiggleux/loggy/commit/41a8330ba8390474e60ac4e143b7c50fa8fea2b2))
* suivre un identifiant de corrélation à travers les sources ([#3](https://github.com/MrBiggleux/loggy/issues/3)) ([40f7ac3](https://github.com/MrBiggleux/loggy/commit/40f7ac34c0b4880a1945cbcd2e1abecdd3a2f7aa))
* thèmes complets (Darcula, IntelliJ, One Dark, Nord, Solarized, GitHub) en clair et en sombre ([6dc24d8](https://github.com/MrBiggleux/loggy/commit/6dc24d85fbf20c40f815487637dc95ea20df2794))
* zone d'ancrage en bas de la fenêtre, sur toute la largeur ([22185ea](https://github.com/MrBiggleux/loggy/commit/22185eacc91ed998b066394c964c30b5dbb5ddc8))


### 🐛 Corrections

* démarrage de l'application sur une machine sans toolchain Rust par défaut ([3feca01](https://github.com/MrBiggleux/loggy/commit/3feca01963a141262799e2a6499c4a97f19987c7))
* filtre « sources masquées » compact et toujours supprimable ([1d22b96](https://github.com/MrBiggleux/loggy/commit/1d22b9690b8837e6895eff0ecfca65073f5d67a3))
* le fond des lignes couvre toute la largeur quand la grille est étroite ([40f7ac3](https://github.com/MrBiggleux/loggy/commit/40f7ac34c0b4880a1945cbcd2e1abecdd3a2f7aa))
* les deux colonnes de l'accueil ont la même hauteur ([5f40059](https://github.com/MrBiggleux/loggy/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* les entrées des menus contextuels ne débordent plus quand la valeur est longue ([4452189](https://github.com/MrBiggleux/loggy/commit/44521892108b835bc9800394b3630b5a1bc414b6))
* liste « fait partie de » sur la colonne de corrélation, avec recherche ([22185ea](https://github.com/MrBiggleux/loggy/commit/22185eacc91ed998b066394c964c30b5dbb5ddc8))
* Loggy.Sql sans dépendance NuGet, déployable tel quel sous .NET Framework ([6dc24d8](https://github.com/MrBiggleux/loggy/commit/6dc24d85fbf20c40f815487637dc95ea20df2794))
* navigation dans l'aide sous Windows (WebView2) ([3feca01](https://github.com/MrBiggleux/loggy/commit/3feca01963a141262799e2a6499c4a97f19987c7))
* TraceId et SpanId de Serilog CLEF reliés aux traces ([22185ea](https://github.com/MrBiggleux/loggy/commit/22185eacc91ed998b066394c964c30b5dbb5ddc8))
* un groupe de panneaux fusionné reprend toute la largeur de sa zone ([22185ea](https://github.com/MrBiggleux/loggy/commit/22185eacc91ed998b066394c964c30b5dbb5ddc8))
* un onglet vide affiche l'accueil en plein écran, sans les panneaux ([5f40059](https://github.com/MrBiggleux/loggy/commit/5f400599df71075a0b61295f457b283ac6ea1cb3))
* une erreur d'affichage n'efface plus toute la fenêtre ([3feca01](https://github.com/MrBiggleux/loggy/commit/3feca01963a141262799e2a6499c4a97f19987c7))


### 📦 Build et dépendances

* Bump @types/node ([#26](https://github.com/MrBiggleux/loggy/issues/26)) ([80cb5af](https://github.com/MrBiggleux/loggy/commit/80cb5af694b5d88f3d36f154746593594a78b366))
* Bump the cargo group across 1 directory with 2 updates ([#45](https://github.com/MrBiggleux/loggy/issues/45)) ([ad8acf9](https://github.com/MrBiggleux/loggy/commit/ad8acf942dbb652b180ca1fdfabb57c471da575a))
* les intégrations Entity Framework gardent EF Core 8 comme version minimale ([444ecf4](https://github.com/MrBiggleux/loggy/commit/444ecf441ee2a0a2ba36b5e900e322553a044a61))
* TraceEvent 4.0 pour le profileur .NET ([444ecf4](https://github.com/MrBiggleux/loggy/commit/444ecf441ee2a0a2ba36b5e900e322553a044a61))

## 0.1.0 (2026-10-19)


### ✨ Nouveautés

* première version de Loggy, lecteur de logs multiplateforme ([#11](https://github.com/MrBiggleux/loggy/issues/11)) ([eff47b7](https://github.com/MrBiggleux/loggy/commit/eff47b7e68e31ef76ad36d5056c5211dcd9815cf))
