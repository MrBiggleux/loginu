# Identité visuelle de Loginu

_Log_ + _inu_ (犬, chien) : un shiba inu détective, qui tire la langue sous son chapeau à carreaux.
Même famille et même style que Gitsune, Makeneko et Datanuki : un fond en dégradé diagonal
propre à chaque application (sarcelle pour Loginu), aplats avec un léger dégradé vertical, encre
violet sombre et un accessoire aux couleurs vives (la flamme, le grelot, la feuille ; ici le
chapeau).

| Fichier                                        | Usage                                              |
| ---------------------------------------------- | -------------------------------------------------- |
| [`public/loginu.svg`](../../public/loginu.svg) | Icône de l'application (barre de titre, favicon)   |
| [`loginu-epure.svg`](loginu-epure.svg)         | Variante simple : la tête du shiba, sans chapeau   |
| [`loginu-loupe.svg`](loginu-loupe.svg)         | Variante simple : une loupe à oreilles et à langue |
| [`loginu-chapeau.svg`](loginu-chapeau.svg)     | Variante simple : le chapeau au-dessus des lignes  |

Couleurs : fond sarcelle `#22b3c9` → `#0d5e73` (diagonale, du haut gauche au bas droit), pelage `#f3a964` →
`#d77f3b`, masque crème `#fbf3e6`, encre `#2a2238`, langue `#ec7f8b`, joues `#f7b4b4`, chapeau
`#d8a56c` → `#b9824c` à carreaux `#8a5326` et `#e8364f`, nœud `#f5b700`.

Couleur d'accent par défaut de l'interface (thèmes Loginu, `src/styles/themes.css`) : la
sarcelle du fond, `#22b3c9` en sombre (texte foncé posé dessus, `--on-accent`) et `#0f7a8f`
en clair, plus foncée pour rester lisible sur fond blanc (texte blanc dessus).

Les icônes de l'application de bureau (`src-tauri/icons/`) se régénèrent depuis le SVG :

```bash
npx tauri icon public/loginu.svg -o /tmp/loginu-icons   # puis copier les fichiers déjà suivis
```
