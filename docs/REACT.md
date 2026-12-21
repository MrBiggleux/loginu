# React tips used in Loginu

This project is also a way to get better at React. Here are the concepts it uses, with the
Angular equivalent when it helps, and where to find them in the code (« astuce React » comments,
in French, point them out too).

## Components and state

- **Components = functions** that return JSX. No class, no decorator: inputs are _props_
  (≈ `@Input()`), outputs are functions passed as props (≈ `@Output()`), for example `onClose`
  in [`Popover.tsx`](../src/components/Popover.tsx).
- **`useState`** for a component's local state. Each `setX` triggers a new render.
- **Global state with zustand** ([`store/views.ts`](../src/store/views.ts)): the equivalent of
  an injected Angular service. `useViews((s) => s.tabs)` only re-renders the component when
  `tabs` changes; `useViews.getState()` reads the state or calls an action without
  subscribing (in an event handler, for example).
- **Persistence**: zustand's `persist` middleware saves the settings to `localStorage`
  ([`store/settings.ts`](../src/store/settings.ts)).

## Effects and refs

- **`useEffect`** ≈ `ngOnInit` / `ngOnChanges` / `ngOnDestroy` combined: it runs after the
  render when its dependencies change, and the function it returns does the cleanup
  (unsubscribing, `clearTimeout`…). Example: the search delay in
  [`Toolbar.tsx`](../src/components/Toolbar.tsx).
- **Do not call `setState` directly in an effect** to compute a derived value: compute it
  during the render, or store it in the store (see `updatedAt` in `views.ts`). The
  `react-hooks` linter flags it.
- **`useRef`** keeps a value between two renders without causing one: row cache in
  [`useRows.ts`](../src/hooks/useRows.ts), DOM element to scroll in `LogTable.tsx`. Do not
  read `ref.current` during the render: pass the element through state instead (see the
  popovers anchored via `e.currentTarget`).
- **`useLayoutEffect`** runs before painting: useful to position an element without a visual
  jump ([`Popover.tsx`](../src/components/Popover.tsx)).
- **`useSyncExternalStore`** to subscribe to a source outside React (system theme in
  [`useTheme.ts`](../src/hooks/useTheme.ts)).

## Translations

- [`useT()`](../src/i18n/index.ts) subscribes to the chosen language and returns the `t`
  function (`useCallback` keeps it identical as long as the language does not change).
  Changing the language re-renders the components that use it, without reloading.
- Keys are typed from the French dictionary (conditional types and _template literal
  types_): `t('toolbar.serach')` is a compile error.
- Do not store translated text in state: store the data (an error, a filter) and translate at
  render time, to follow the language (see `describeError`, `describeTimeWindow`).

## Custom hooks

A hook is a `useXxx` function that combines other hooks: it is React's way of sharing logic
between components (≈ a service with one state per component).
[`useRows`](../src/hooks/useRows.ts) loads the visible rows in blocks;
[`useTheme`](../src/hooks/useTheme.ts) applies the settings as CSS variables. The same
component is used in two places: [`Timeline.tsx`](../src/components/Timeline.tsx) (timeline
of the Statistics panel and, in its `compact` version, above the grid), with its data loaded
by [`useHistogram`](../src/hooks/useHistogram.ts). In
[`StatsPanel.tsx`](../src/components/panels/StatsPanel.tsx), `useWidth` tracks an element's
width with a `ResizeObserver` (the element arrives through a _callback ref_
`ref={setChart}`, stored in state), and `useStats` reloads the data when the view changes,
with a delay cancelled by the effect's cleanup: close updates from live tailing trigger only
one computation.

## Performance

- **Virtualization** ([`LogTable.tsx`](../src/components/LogTable.tsx),
  `@tanstack/react-virtual`): only the rows on screen exist in the DOM, even for millions of
  rows.
- **`useMemo`** caches an expensive computation as long as its dependencies do not change
  (compiled rules in `LogTable.tsx`).
- **`key`**: identifies an item in a list; changing a component's `key` recreates it.
  `App.tsx` uses `key={tab.id}` to start from a clean state for each tab.

## Mouse interactions

- **Home-made drag and drop** ([`store/drag.ts`](../src/store/drag.ts), taken from Makeneko):
  `onPointerDown` on a panel's tab, then `pointermove` / `pointerup` listeners set on
  `window` for the duration of the gesture. Each drop zone (“surface”) carries
  `data-drop-surface` and registers itself with `useDropSurface`; during the gesture,
  `elementFromPoint` finds the surface under the pointer, which computes the target. The drag
  state lives in a small zustand store: the guides
  ([`dock/Dock.tsx`](../src/components/dock/Dock.tsx)) show up and highlight without passing
  props. Same principle for resizing zones, groups and columns.
- **`ResizeObserver` in a callback ref**
  ([`panels/DetailPanel.tsx`](../src/components/panels/DetailPanel.tsx)): the Details panel
  picks its layout (side by side or stacked) from its actual size. Since React 19, a callback
  ref can return its cleanup, like an effect.
- **Pointer capture** ([`panels/Timeline.tsx`](../src/components/panels/Timeline.tsx)):
  `setPointerCapture` makes the timeline receive every movement of the gesture, even outside
  its bounds; no need for listeners on `window`. The chart is a plain SVG rendered by React:
  no charting library.
- **Reordering tabs** ([`TabStrip.tsx`](../src/components/TabStrip.tsx)): during the drag, the
  target is found in the DOM through the `data-tab-id` / `data-chip` attributes
  (`querySelectorAll` + `getBoundingClientRect`), without keeping a `ref` per tab.
- **Events from a portal bubble up the React tree**, not the DOM: a menu rendered by
  `createPortal` inside a tab forwards its clicks to the tab. Hence the `stopPropagation` in
  the tabs' context menu.
- **Component registry** ([`dock/panels.tsx`](../src/components/dock/panels.tsx)): an object
  that maps an identifier to a component; `PANELS[id].component` is rendered like any other
  component (a variable whose name starts with a capital letter).

## Miscellaneous

- **Portals** (`createPortal`): render an element elsewhere in the DOM (popover at the `body`
  level), while staying in the React tree.
- **`StrictMode`** ([`main.tsx`](../src/main.tsx)) runs effects twice in development to reveal
  forgotten cleanups: seeing double calls in dev is normal.
- **State as a discriminated union** ([`ai/AiMenu.tsx`](../src/components/ai/AiMenu.tsx)): a
  single `useState<SearchState>` (`idle`, `running`, `proposal`, `error`) rather than four
  booleans that could contradict each other; TypeScript only allows `state.result` in
  `proposal`.
- **Streamed answer** ([`store/assist.ts`](../src/store/assist.ts), `streamAi`): each chunk
  received updates the store; the component only has to read the text, and React only
  re-renders the answer. An effect's cleanup stops the request if the popover closes before
  the end.
- **Stale answer discarded** ([`settings/AiTab.tsx`](../src/components/settings/AiTab.tsx)): a
  counter in a `ref` numbers the connection tests; only the answer to the last one is kept,
  without an extra render (≈ RxJS `switchMap`).
