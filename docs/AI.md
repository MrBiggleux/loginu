# Aides IA

Facultatives et **désactivées par défaut** : tant que l'interrupteur de Réglages › IA est
éteint, aucun bouton lié à l'IA n'apparaît et rien n'est envoyé. La couche des fournisseurs
est reprise de Gitsune et Makeneko (même code, mêmes réglages) : une correction dans l'une se
reporte dans les autres.

## Ce que font les aides

| Aide                          | Où                                           | Envoyé                                                                                                  |
| ----------------------------- | -------------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| Explication d'un évènement    | Panneau Détail, bouton « Expliquer »         | Fichier, format, colonnes non vides, texte complet de l'évènement, les 10 évènements qui le précèdent   |
| Recherche en langage naturel  | Bouton ✨ de la barre d'outils (⌘K / Ctrl+K) | Description, noms des colonnes et 12 valeurs fréquentes des 12 premières, période de la vue, maintenant |
| Analyse de la sélection       | Barre de sélection « Analyser », bouton ✨   | Une ligne par évènement sélectionné (heure, niveau, source, message), 400 au plus, question éventuelle  |
| Analyse des erreurs de la vue | Bouton ✨                                    | Les erreurs et avertissements de la vue filtrée (400 au plus), même forme                               |

- **Secrets masqués** (Réglages › IA, activé par défaut) : `lib/redact.ts` remplace par
  `••••••` mots de passe et jetons écrits `clé=valeur` ou en JSON, jetons `Bearer`, JWT,
  identifiants d'une adresse, clés d'API reconnaissables (Anthropic, OpenAI, GitHub, Slack,
  AWS, Google), clés privées PEM, et la personne d'une adresse e-mail (le domaine reste).
- **Filtres vérifiés** (`lib/aiFilters.ts`) : le modèle répond en JSON (colonnes, opérateurs,
  valeurs, `from` / `to`) ; colonnes inconnues, opérateurs, regex et dates sont vérifiés. Une
  réponse invalide est renvoyée une fois au modèle avec son erreur. Les filtres proposés
  s'affichent en puces et ne s'appliquent qu'après « Appliquer » : les niveaux rejoignent les
  puces de la barre d'outils (groupe `levels`), la période le groupe `time-window`.
- **Analyse** : au-delà de 400 évènements, le début et la fin de la sélection sont envoyés
  (`[… N events in between not sent]`). Chaque question ajoute un échange dans le panneau
  « Analyses IA » ; le modèle reçoit à nouveau les évènements, pas les échanges précédents.
- **Historique des analyses** : gardé sur le poste (stockage local de l'application, clé
  `loginu-analyses`), 30 analyses au plus ; les lignes envoyées ne sont gardées que pour les
  5 plus récentes (nouvelles questions possibles), les autres se relisent seulement. Rien
  n'est renvoyé au modèle sans nouvelle demande ; la corbeille du panneau supprime une
  analyse.
- Les réponses arrivent au fil de l'eau (évènement `loginu://ai`) et s'arrêtent à tout moment
  (`ai_cancel`). Une explication est gardée pendant la session (revenir sur l'évènement la
  retrouve).

## Fournisseurs

| Fournisseur    | Accès                                                                                                 |
| -------------- | ----------------------------------------------------------------------------------------------------- |
| Claude         | Clé d'API Anthropic (Messages API)                                                                    |
| GitHub Copilot | Abonnement, par la CLI `copilot` (installée, puis connectée par code depuis Réglages, compte affiché) |
| Gemini         | Clé d'API Google (`streamGenerateContent`)                                                            |
| ChatGPT        | Clé d'API OpenAI (Responses API, `store: false`)                                                      |
| Modèle local   | Serveur compatible OpenAI : LM Studio (1234), Ollama (11434), Jan, llama.cpp                          |
| Compatible     | Point d'accès « Chat Completions » choisi (Azure OpenAI, Mistral, OpenRouter…), clé personnelle       |

Les clés sont rangées dans le trousseau du système (service `loginu`,
comptes `ai:anthropic`, `ai:openai`, `ai:gemini`, `ai:compatible` ; `src-tauri/src/keystore.rs`),
jamais dans un fichier ni renvoyées à l'interface. Un modèle local reçoit moins de contexte
(24 000 caractères au lieu de 60 000).

Le fournisseur « compatible OpenAI » (repris de Kodama) passe par le même chemin que le
modèle local (`complete_local`, `local_models`), avec l'adresse choisie dans Réglages › IA
(`aiCompatibleUrl`) et la clé du trousseau en `Authorization: Bearer` ; il passe par le client
Internet (proxy du poste), pas par le client sans proxy du modèle local. « Tester » liste ses
modèles (`GET /models`) avec la clé saisie, sinon celle du trousseau ; une réponse 401 ou 403
devient l'erreur « clé refusée ».

## Poste géré et serveur

La variable d'environnement `LOGINU_AI` l'emporte sur les réglages :

- `off` (ou `0`, `false`, `no`, `disabled`) : aides IA désactivées, rien n'apparaît ;
- `local` : seul le modèle local est permis, rien ne quitte la machine (un point d'accès
  compatible OpenAI est refusé).

Le serveur Loginu (`loginu-server`) ne propose pas d'aides IA : elles appartiennent à
l'application de bureau, où sont les clés de chacun (`http.ts` : règle « désactivées »).

## Code

- `src-tauri/src/ai.rs` : fournisseurs, flux SSE, consignes (explication, filtres, analyse) ;
  `copilot.rs` : GitHub Copilot CLI ; `assist.rs` : commandes Tauri, règle du poste ;
  `keystore.rs` : clés dans le trousseau.
- Interface : `lib/assist.ts` (fournisseurs, modèles, prix), `lib/redact.ts`,
  `lib/aiContext.ts` (lignes envoyées), `lib/aiFilters.ts`, `lib/aiMarkdown.ts` ;
  `store/assist.ts` (règle, clés, flux), `store/ai.ts` (explication, recherche, analyse) ;
  composants `components/ai/` et `components/settings/AiTab.tsx` ; démo `lib/backend/demoAi.ts`.
- Erreurs `ai*` et `copilot*` (`crates/loginu-core/src/error.rs`), traduites par l'interface.
