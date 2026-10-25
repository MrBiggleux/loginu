# Astuces React utilisées dans Loginu

Ce projet sert aussi à progresser en React. Voici les notions utilisées, avec l'équivalent
Angular quand il aide, et où les trouver dans le code (les commentaires « Astuce React » les
signalent aussi).

## Composants et état

- **Composants = fonctions** qui retournent du JSX. Pas de classe, pas de décorateur :
  les entrées sont les _props_ (≈ `@Input()`), les sorties sont des fonctions passées en props
  (≈ `@Output()`), par exemple `onClose` dans [`Popover.tsx`](../src/components/Popover.tsx).
- **`useState`** pour l'état local d'un composant. Chaque `setX` provoque un nouveau rendu.
- **État global avec zustand** ([`store/views.ts`](../src/store/views.ts)) : l'équivalent d'un
  service Angular injecté. `useViews((s) => s.tabs)` ne redessine le composant que si `tabs`
  change ; `useViews.getState()` lit l'état ou appelle une action sans s'abonner (dans un
  gestionnaire d'évènement, par exemple).
- **Persistance** : le middleware `persist` de zustand enregistre les réglages dans le
  `localStorage` ([`store/settings.ts`](../src/store/settings.ts)).

## Effets et références

- **`useEffect`** ≈ `ngOnInit` / `ngOnChanges` / `ngOnDestroy` réunis : il s'exécute après le
  rendu quand ses dépendances changent, et la fonction qu'il retourne fait le nettoyage
  (désabonnement, `clearTimeout`…). Exemple : le délai de la recherche dans
  [`Toolbar.tsx`](../src/components/Toolbar.tsx).
- **Ne pas appeler `setState` directement dans un effet** pour calculer une valeur dérivée :
  calculez-la pendant le rendu, ou stockez-la dans le store (voir `updatedAt` dans
  `views.ts`). Le linter `react-hooks` le signale.
- **`useRef`** garde une valeur entre deux rendus sans en provoquer : cache des lignes dans
  [`useRows.ts`](../src/hooks/useRows.ts), élément DOM à faire défiler dans `LogTable.tsx`.
  Ne lisez pas `ref.current` pendant le rendu : passez plutôt l'élément par l'état (voir les
  popovers ancrés via `e.currentTarget`).
- **`useLayoutEffect`** s'exécute avant l'affichage : utile pour positionner un élément sans
  saut visuel ([`Popover.tsx`](../src/components/Popover.tsx)).
- **`useSyncExternalStore`** pour s'abonner à une source extérieure à React (thème du système
  dans [`useTheme.ts`](../src/hooks/useTheme.ts)).

## Traductions

- [`useT()`](../src/i18n/index.ts) s'abonne à la langue choisie et renvoie la fonction `t`
  (`useCallback` la garde identique tant que la langue ne change pas). Changer de langue
  redessine les composants qui l'utilisent, sans rechargement.
- Les clés sont typées à partir du dictionnaire français (types conditionnels et
  _template literal types_) : `t('toolbar.serach')` est une erreur de compilation.
- Ne stockez pas de texte traduit dans l'état : stockez la donnée (une erreur, un filtre) et
  traduisez au rendu, pour suivre la langue (voir `describeError`, `describeTimeWindow`).

## Hooks personnalisés

Un hook est une fonction `useXxx` qui combine d'autres hooks : c'est la façon React de
partager de la logique entre composants (≈ un service avec un état par composant).
[`useRows`](../src/hooks/useRows.ts) charge les lignes visibles par blocs ;
[`useTheme`](../src/hooks/useTheme.ts) applique les réglages sous forme de variables CSS.
Un même composant sert à deux endroits : [`Timeline.tsx`](../src/components/Timeline.tsx)
(chronologie du panneau Statistiques et, en version `compact`, au-dessus de la grille), avec
ses données chargées par [`useHistogram`](../src/hooks/useHistogram.ts).
Dans [`StatsPanel.tsx`](../src/components/panels/StatsPanel.tsx), `useWidth` suit la largeur
d'un élément avec un `ResizeObserver` (l'élément arrive par un _callback ref_ `ref={setChart}`,
stocké dans l'état), et `useStats` recharge les données quand la vue change, avec un délai
annulé par le nettoyage de l'effet : les mises à jour rapprochées du suivi en temps réel ne
déclenchent qu'un seul calcul.

## Performances

- **Virtualisation** ([`LogTable.tsx`](../src/components/LogTable.tsx), `@tanstack/react-virtual`) :
  seules les lignes à l'écran existent dans le DOM, même pour des millions de lignes.
- **`useMemo`** met en cache un calcul coûteux tant que ses dépendances ne changent pas
  (règles compilées dans `LogTable.tsx`).
- **`key`** : identifie un élément d'une liste ; changer la `key` d'un composant le recrée.
  `App.tsx` utilise `key={tab.id}` pour repartir d'un état propre à chaque onglet.

## Interactions à la souris

- **Glisser-déposer « maison »** ([`store/drag.ts`](../src/store/drag.ts), repris de
  Makeneko) : `onPointerDown` sur l'onglet d'un panneau, puis écouteurs `pointermove` /
  `pointerup` posés sur `window` le temps du geste. Chaque zone de dépôt (« surface ») porte
  `data-drop-surface` et s'enregistre avec `useDropSurface` ; pendant le geste,
  `elementFromPoint` trouve la surface sous le pointeur, qui calcule la cible. L'état du
  glisser est dans un petit store zustand : les guides ([`dock/Dock.tsx`](../src/components/dock/Dock.tsx))
  s'affichent et se mettent en surbrillance sans passer de props. Même principe pour le redimensionnement des zones, des groupes et des colonnes.
- **`ResizeObserver` dans une ref fonction** ([`panels/DetailPanel.tsx`](../src/components/panels/DetailPanel.tsx)) :
  le Détail choisit sa disposition (côte à côte ou empilée) selon sa taille réelle. Depuis
  React 19, une ref fonction peut renvoyer son nettoyage, comme un effet.
- **Capture du pointeur** ([`panels/Timeline.tsx`](../src/components/panels/Timeline.tsx)) :
  `setPointerCapture` fait recevoir à la chronologie tous les mouvements du geste, même
  hors de ses limites ; pas besoin d'écouteurs sur `window`. Le graphique est un simple SVG
  rendu par React : pas de bibliothèque de graphiques.
- **Réordonner des onglets** ([`TabStrip.tsx`](../src/components/TabStrip.tsx)) : pendant le
  glisser, la cible est retrouvée dans le DOM grâce aux attributs `data-tab-id` / `data-chip`
  (`querySelectorAll` + `getBoundingClientRect`), sans garder de `ref` par onglet.
- **Les évènements d'un portail remontent l'arbre React**, pas le DOM : un menu rendu par
  `createPortal` à l'intérieur d'un onglet transmet ses clics à l'onglet. D'où le
  `stopPropagation` du menu contextuel des onglets.
- **Registre de composants** ([`dock/panels.tsx`](../src/components/dock/panels.tsx)) : un objet
  qui associe un identifiant à un composant ; on rend `PANELS[id].component` comme n'importe
  quel composant (une variable dont le nom commence par une majuscule).

## Divers

- **Portails** (`createPortal`) : rendre un élément ailleurs dans le DOM (popover au niveau de
  `body`), tout en restant dans l'arbre React.
- **`StrictMode`** ([`main.tsx`](../src/main.tsx)) exécute deux fois les effets en
  développement pour révéler les nettoyages oubliés : normal de voir des doubles appels en dev.
- **État en union discriminée** ([`ai/AiMenu.tsx`](../src/components/ai/AiMenu.tsx)) : un seul
  `useState<SearchState>` (`idle`, `running`, `proposal`, `error`) plutôt que quatre booléens
  qui pourraient se contredire ; TypeScript n'autorise `state.result` que dans `proposal`.
- **Réponse en flux** ([`store/assist.ts`](../src/store/assist.ts), `streamAi`) : chaque
  morceau reçu met à jour le store ; le composant n'a qu'à lire le texte, React ne redessine
  que la réponse. Le nettoyage d'un effet arrête la demande si le popover se ferme avant la fin.
- **Réponse obsolète écartée** ([`settings/AiTab.tsx`](../src/components/settings/AiTab.tsx)) :
  un compteur dans une `ref` numérote les tests de connexion ; seule la réponse du dernier est
  gardée, sans rendu supplémentaire (≈ `switchMap` de RxJS).
