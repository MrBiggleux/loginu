# Loginu visual identity

_Log_ + _inu_ (犬, dog): a detective shiba inu, sticking its tongue out under its checked hat.
Same family and same style as Gitsune, Makeneko and Datanuki: a diagonal gradient background
specific to each application (teal for Loginu), flat shapes with a slight vertical gradient,
dark violet ink and a brightly colored accessory (the flame, the bell, the leaf; here the hat).

| File                                           | Use                                                                                 |
| ---------------------------------------------- | ----------------------------------------------------------------------------------- |
| [`public/loginu.svg`](../../public/loginu.svg) | Application icon (title bar, favicon)                                               |
| [`loginu-epure.svg`](loginu-epure.svg)         | Simple variant: the shiba's head, without the hat                                   |
| [`loginu-loupe.svg`](loginu-loupe.svg)         | Simple variant: a magnifying glass with ears and a tongue                           |
| [`loginu-chapeau.svg`](loginu-chapeau.svg)     | Simple variant: the hat above the lines                                             |
| [`social-preview.png`](social-preview.png)     | GitHub social preview (1280×640), from [`social-preview.html`](social-preview.html) |

Colors: teal background `#22b3c9` → `#0d5e73` (diagonal, from top left to bottom right), fur
`#f3a964` → `#d77f3b`, cream mask `#fbf3e6`, ink `#2a2238`, tongue `#ec7f8b`, cheeks
`#f7b4b4`, hat `#d8a56c` → `#b9824c` checked with `#8a5326` and `#e8364f`, bow `#f5b700`.

Default accent color of the interface (Loginu themes, `src/styles/themes.css`): the teal of
the background, `#22b3c9` in dark (dark text on top of it, `--on-accent`) and `#0f7a8f` in
light, darker to stay readable on a white background (white text on top).

The desktop application icons (`src-tauri/icons/`) are regenerated from the SVG:

```bash
npx tauri icon public/loginu.svg -o /tmp/loginu-icons   # then copy the files already tracked
```
