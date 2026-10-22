import {
  Bookmark as BookmarkIcon,
  BookmarkPlus,
  ChevronDown,
  ChevronUp,
  CircleAlert,
  EyeOff,
  StickyNote,
  Trash2,
  X,
} from 'lucide-react';
import { memo, useEffect, useState } from 'react';
import { useLocale, useT } from '../../i18n';
import { backend } from '../../lib/backend';
import {
  bookmarkAt,
  bookmarkTitle,
  rowSummary,
  sortBookmarks,
  type Bookmark,
} from '../../lib/bookmarks';
import type { ErrorMark, ErrorMarks } from '../../lib/types';
import { levelTone } from '../../lib/rules';
import { modLabel } from '../../lib/shortcuts';
import { baseName } from '../../lib/workspaceFile';
import {
  bookmarkPositions,
  goToBookmark,
  goToPosition,
  jumpToBookmark,
  toggleRowBookmark,
  toggleSelectedBookmark,
} from '../../store/actions';
import { useSettings } from '../../store/settings';
import { useViews, type ViewTab } from '../../store/views';
import { BookmarkColors } from '../BookmarkColors';
import { Popover } from '../Popover';
import { useLiveVersion } from '../../hooks/useLiveVersion';

/** Erreurs listées dans le panneau (F2 les parcourt toutes, au-delà). */
const ERROR_LIMIT = 300;

/**
 * Panneau Signets : les lignes marquées de la vue (clic dans la marge des numéros de ligne,
 * {mod}+F2), triées par heure. Clic : aller à la ligne ; nom et note modifiables, couleur
 * au clic sur l'icône. F2 / Maj+F2 : signet suivant ou précédent. Réglage « Erreurs dans
 * les signets » : les erreurs de la vue s'y ajoutent, sans filtrer la grille.
 */
export function BookmarksPanel({ tab }: { tab: ViewTab }) {
  const t = useT();
  const { clearBookmarks } = useViews.getState();
  const bookmarks = sortBookmarks(tab.bookmarks);
  const errorsOn = useSettings((s) => s.errorBookmarks);
  const errors = useErrorMarks(tab, errorsOn);
  const canJump = bookmarks.length > 0 || (errorsOn && !!errors?.total);
  // Signets masqués par les filtres : recalculés quand la vue ou la liste change.
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  useEffect(() => {
    let cancelled = false;
    void bookmarkPositions(tab).then((positions) => {
      if (cancelled) return;
      setHidden(new Set(tab.bookmarks.filter((_, i) => positions[i] === null).map((b) => b.id)));
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- la vue change par `generation`
  }, [tab.id, tab.generation, tab.bookmarks]);

  return (
    <div className="bookmarks-panel">
      <div className="panel-toolbar">
        <span className="bookmarks-count">{t('bookmarks.count', { count: bookmarks.length })}</span>
        <div className="spacer" />
        <button
          className={`icon-btn small${errorsOn ? ' active' : ''}`}
          title={t('bookmarks.errorsToggle')}
          aria-pressed={errorsOn}
          onClick={() => useSettings.getState().set({ errorBookmarks: !errorsOn })}
        >
          <CircleAlert size={14} />
        </button>
        <button
          className="icon-btn small"
          title={t('bookmarks.add', { mod: modLabel(t) })}
          disabled={!tab.selected}
          onClick={() => void toggleSelectedBookmark(tab)}
        >
          <BookmarkPlus size={14} />
        </button>
        <button
          className="icon-btn small"
          title={t('bookmarks.previous')}
          disabled={!canJump}
          onClick={() => void jumpToBookmark(tab, -1)}
        >
          <ChevronUp size={14} />
        </button>
        <button
          className="icon-btn small"
          title={t('bookmarks.next')}
          disabled={!canJump}
          onClick={() => void jumpToBookmark(tab, 1)}
        >
          <ChevronDown size={14} />
        </button>
        <button
          className="icon-btn small"
          title={t('bookmarks.clear')}
          disabled={bookmarks.length === 0}
          onClick={() => clearBookmarks(tab.id)}
        >
          <Trash2 size={14} />
        </button>
      </div>
      <div className="bookmarks-scroll">
        {bookmarks.length === 0 ? (
          errorsOn ? (
            <p className="bookmarks-note">{t('bookmarks.none')}</p>
          ) : (
            <div className="panel-empty centered">
              <BookmarkIcon size={22} />
              <p>{t('bookmarks.empty', { mod: modLabel(t) })}</p>
            </div>
          )
        ) : (
          <ul className="bookmarks">
            {bookmarks.map((b, i) => (
              <BookmarkItem
                key={b.id}
                tab={tab}
                bookmark={b}
                hidden={hidden.has(b.id)}
                delay={Math.min(i, 10) * 25}
              />
            ))}
          </ul>
        )}
        {errorsOn && <ErrorSection tab={tab} errors={errors} />}
      </div>
    </div>
  );
}

/**
 * Erreurs de la vue (signets automatiques), dans l'ordre de la grille : rechargées quand
 * la vue change (filtres, tri ; nouvelles lignes au plus chaque seconde en direct).
 */
function useErrorMarks(tab: ViewTab, enabled: boolean) {
  const [errors, setErrors] = useState<ErrorMarks | null>(null);
  const version = useLiveVersion(tab.generation, tab.dataVersion, 1000);
  useEffect(() => {
    if (!enabled) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      backend
        .errorMarks(tab.id, ERROR_LIMIT)
        .then((marks) => !cancelled && setErrors(marks))
        .catch(() => !cancelled && setErrors(null));
    }, 150);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [enabled, tab.id, version]);
  return enabled ? errors : null;
}

function ErrorSection({ tab, errors }: { tab: ViewTab; errors: ErrorMarks | null }) {
  const t = useT();
  const locale = useLocale();
  const multi = tab.sources.length > 1;
  return (
    <section className="error-marks">
      <h4 className="error-marks-title">
        <CircleAlert size={13} />
        {t('bookmarks.errors')}
        {errors && <span className="error-marks-count">{errors.total.toLocaleString(locale)}</span>}
      </h4>
      {errors?.total === 0 && <p className="bookmarks-note">{t('bookmarks.noErrors')}</p>}
      {errors && errors.marks.length > 0 && (
        <ul className="bookmarks">
          {errors.marks.map((mark, i) => {
            const source = tab.sources[mark.source];
            const pinned = source && bookmarkAt(tab.bookmarks, source.path, mark.line);
            return (
              <ErrorItem
                key={`${mark.source}:${mark.index}`}
                tabId={tab.id}
                columns={tab.columns}
                mark={mark}
                sourceName={multi ? source?.name : undefined}
                pinnedColor={pinned ? pinned.color : null}
                selected={tab.selected?.source === mark.source && tab.selected.index === mark.index}
                delay={Math.min(i, 10) * 25}
              />
            );
          })}
        </ul>
      )}
      {errors && errors.total > errors.marks.length && (
        <p className="bookmarks-note">
          {t('bookmarks.moreErrors', {
            shown: errors.marks.length.toLocaleString(locale),
            total: errors.total.toLocaleString(locale),
          })}
        </p>
      )}
    </section>
  );
}

const currentTab = (id: number) => useViews.getState().tabs.find((x) => x.id === id);

/**
 * Une erreur de la vue : clic pour y aller (avec son contexte), ou en faire un signet.
 * Mémorisée : la liste (des centaines d'erreurs) ne se redessine pas à chaque changement de
 * sélection ou mise à jour de l'onglet, seulement l'élément concerné.
 */
const ErrorItem = memo(function ErrorItem({
  tabId,
  columns,
  mark,
  sourceName,
  pinnedColor,
  selected,
  delay,
}: {
  tabId: number;
  columns: ViewTab['columns'];
  mark: ErrorMark;
  sourceName: string | undefined;
  pinnedColor: string | null;
  selected: boolean;
  delay: number;
}) {
  const t = useT();
  const locale = useLocale();
  const { level, preview } = rowSummary(columns, mark.cells);
  return (
    <li
      className={`bookmark auto${selected ? ' selected' : ''}`}
      style={
        {
          animationDelay: `${delay}ms`,
          '--bookmark': pinnedColor ? `var(--tg-${pinnedColor})` : 'var(--error)',
        } as React.CSSProperties
      }
    >
      <span className={`bookmark-color${pinnedColor ? '' : ' outline'}`} aria-hidden>
        <BookmarkIcon size={14} />
      </span>
      <div className="bookmark-body">
        <button
          className="bookmark-title"
          title={t('bookmarks.goError')}
          onClick={() => {
            const tab = currentTab(tabId);
            if (tab) void goToPosition(tab, mark.position);
          }}
        >
          {level && <span className={`level-badge ${levelTone(level) ?? ''}`}>{level}</span>}
          <span className="text">{preview || `#${mark.line}`}</span>
        </button>
        <p className="bookmark-meta">
          {sourceName && <span>{sourceName}</span>}
          <span>{t('detail.line', { line: mark.line })}</span>
          {mark.ts !== null && <span>{new Date(mark.ts).toLocaleTimeString(locale)}</span>}
        </p>
      </div>
      {!pinnedColor && (
        <div className="bookmark-actions">
          <button
            className="icon-btn small"
            title={t('bookmarks.pin')}
            onClick={() => {
              const tab = currentTab(tabId);
              if (tab) toggleRowBookmark(tab, mark, 'red');
            }}
          >
            <BookmarkPlus size={12} />
          </button>
        </div>
      )}
    </li>
  );
});

function BookmarkItem({
  tab,
  bookmark: b,
  hidden,
  delay,
}: {
  tab: ViewTab;
  bookmark: Bookmark;
  hidden: boolean;
  delay: number;
}) {
  const t = useT();
  const locale = useLocale();
  const { updateBookmark, removeBookmark } = useViews.getState();
  const [editing, setEditing] = useState(false);
  const [noteOpen, setNoteOpen] = useState(!!b.note);
  // Choix de la couleur : pastilles sous l'icône du signet.
  const [picker, setPicker] = useState<HTMLElement | null>(null);
  const update = (patch: Partial<Bookmark>) => updateBookmark(tab.id, b.id, patch);
  const source = tab.sources.find((s) => s.path === b.path);
  const multi = tab.sources.length > 1;
  const selected =
    tab.selected?.index === b.index && tab.sources[tab.selected.source]?.path === b.path;

  return (
    <li
      className={`bookmark${hidden ? ' hidden' : ''}${selected ? ' selected' : ''}`}
      style={
        {
          animationDelay: `${delay}ms`,
          '--bookmark': `var(--tg-${b.color})`,
        } as React.CSSProperties
      }
    >
      <button
        className={`bookmark-color${picker ? ' open' : ''}`}
        title={t('bookmarks.color')}
        aria-haspopup="dialog"
        aria-expanded={!!picker}
        onClick={(e) => setPicker(picker ? null : e.currentTarget)}
      >
        <BookmarkIcon size={14} />
      </button>
      {picker && (
        <Popover anchor={picker} onClose={() => setPicker(null)}>
          <h4>{t('bookmarks.color')}</h4>
          <BookmarkColors
            value={b.color}
            onChange={(color) => {
              update({ color });
              setPicker(null);
            }}
          />
        </Popover>
      )}
      <div className="bookmark-body">
        {editing ? (
          <input
            className="input small"
            autoFocus
            // Texte sélectionné : la saisie remplace le nom proposé.
            onFocus={(e) => e.currentTarget.select()}
            defaultValue={b.label || b.preview}
            placeholder={b.preview}
            onBlur={(e) => {
              update({ label: e.target.value === b.preview ? '' : e.target.value });
              setEditing(false);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur();
              if (e.key === 'Escape') setEditing(false);
            }}
          />
        ) : (
          <button
            className="bookmark-title"
            title={t('bookmarks.goHint')}
            onClick={() => void goToBookmark(tab, b)}
            onDoubleClick={() => setEditing(true)}
          >
            {b.level && (
              <span className={`level-badge ${levelTone(b.level) ?? ''}`}>{b.level}</span>
            )}
            <span className="text">{bookmarkTitle(b)}</span>
          </button>
        )}
        <p className="bookmark-meta">
          {(multi || !source) && <span>{source?.name ?? baseName(b.path)}</span>}
          <span>{t('detail.line', { line: b.line })}</span>
          {b.ts !== null && <span>{new Date(b.ts).toLocaleTimeString(locale)}</span>}
          {hidden && (
            <span className="hidden-flag" title={t('bookmarks.hidden')}>
              <EyeOff size={11} /> {t('bookmarks.filtered')}
            </span>
          )}
        </p>
        {noteOpen && (
          <textarea
            className="input bookmark-note"
            rows={2}
            placeholder={t('bookmarks.notePlaceholder')}
            defaultValue={b.note}
            onBlur={(e) => {
              update({ note: e.target.value });
              if (!e.target.value.trim()) setNoteOpen(false);
            }}
          />
        )}
      </div>
      <div className="bookmark-actions">
        {!noteOpen && (
          <button
            className="icon-btn small"
            title={t('bookmarks.addNote')}
            onClick={() => setNoteOpen(true)}
          >
            <StickyNote size={12} />
          </button>
        )}
        <button
          className="icon-btn small"
          title={t('bookmarks.remove')}
          onClick={() => removeBookmark(tab.id, b.id)}
        >
          <X size={12} />
        </button>
      </div>
    </li>
  );
}
