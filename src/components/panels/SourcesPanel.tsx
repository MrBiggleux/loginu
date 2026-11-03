import {
  ChevronDown,
  ChevronRight,
  Copy,
  Crosshair,
  Eraser,
  Eye,
  EyeOff,
  FilePlus2,
  Folder,
  FolderPlus,
  Globe,
  Plug,
  Settings2,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { useLocale, useT, type Translate } from '../../i18n';
import { formatLabel, profileLabel, sourceColor, type ParserProfile } from '../../lib/presets';
import { formatBytes, formatCount } from '../../lib/text';
import { PARSER_COLUMN, SOURCE_COLUMN, type FolderInfo, type SourceInfo } from '../../lib/types';
import { backend } from '../../lib/backend';
import { openFiles, openFolder } from '../../store/actions';
import { useOpenUrl } from '../../store/openUrl';
import { useDotnet } from '../../store/dotnet';
import { useSettings } from '../../store/settings';
import { Modal } from '../Modal';
import { Popover } from '../Popover';
import { Select } from '../Select';
import { StreamList } from '../StreamList';
import { MenuItem } from '../ui';
import { useViews, type FolderSettings, type ViewTab } from '../../store/views';

/** Groupes de filtres pilotés par ce panneau. */
const SOURCES_GROUP = 'sources';
const PARSERS_GROUP = 'parsers';

interface Group {
  /** Valeur de la colonne `@parser` (utilisée par le filtre). */
  parser: string;
  /** Nom affiché, dans la langue courante. */
  label: string;
  items: { source: SourceInfo; index: number }[];
  total: number;
}

function groupByParser(sources: SourceInfo[], profiles: ParserProfile[], t: Translate): Group[] {
  const groups = new Map<string, Group>();
  sources.forEach((source, index) => {
    const parser = source.parserName || formatLabel(source.format, t);
    const profile = profiles.find((p) => p.id === source.profileId);
    const label = profile ? profileLabel(profile, t) : parser;
    const group = groups.get(parser) ?? { parser, label, items: [], total: 0 };
    group.items.push({ source, index });
    group.total += source.total;
    groups.set(parser, group);
  });
  return [...groups.values()];
}

/** Valeurs masquées par un groupe de filtres « ne fait pas partie de ». */
const hiddenIn = (tab: ViewTab, group: string) =>
  new Set(tab.query.filters.find((f) => f.group === group)?.values ?? []);

/** Remplace le filtre d'un groupe (aucun filtre si rien n'est masqué). */
function setHidden(tab: ViewTab, group: string, column: string, values: Set<string>) {
  void useViews.getState().addFilters(
    tab.id,
    values.size === 0
      ? []
      : [
          {
            column,
            op: 'notIn',
            value: '',
            values: [...values],
            caseSensitive: true,
            enabled: true,
            group,
          },
        ],
    group,
  );
}

/** Position d'un menu contextuel (clic droit). */
type MenuAnchor = { x: number; y: number };

/** Ouvre un menu contextuel à la place du menu de la WebView. */
const openMenu = (setMenu: (anchor: MenuAnchor) => void) => (e: React.MouseEvent) => {
  e.preventDefault();
  setMenu({ x: e.clientX, y: e.clientY });
};

const copyPath = (path: string) => void navigator.clipboard?.writeText(path);

const toggleIn = (set: Set<string>, value: string) => {
  const next = new Set(set);
  if (next.has(value)) next.delete(value);
  else next.add(value);
  return next;
};

/**
 * Panneau « Sources » : fichiers de la vue regroupés par format. On peut y ajouter ou
 * retirer des fichiers, changer leur format ou leur décalage horaire, et masquer une
 * source ou tout un format (filtre par parser).
 */
export function SourcesPanel({ tab }: { tab: ViewTab }) {
  const t = useT();
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const merged = tab.sources.length > 1;
  const profiles = useSettings((s) => s.profiles);
  const groups = groupByParser(tab.sources, profiles, t);
  const hiddenSources = hiddenIn(tab, SOURCES_GROUP);
  const hiddenParsers = hiddenIn(tab, PARSERS_GROUP);

  const showOnlyParser = (parser: string) => {
    setHidden(tab, SOURCES_GROUP, SOURCE_COLUMN, new Set());
    setHidden(
      tab,
      PARSERS_GROUP,
      PARSER_COLUMN,
      new Set(groups.map((g) => g.parser).filter((p) => p !== parser)),
    );
  };

  return (
    <div className="sources-panel">
      <div className="panel-toolbar">
        <button className="btn small primary" onClick={() => openFiles(true)}>
          <FilePlus2 size={13} /> {t('sources.addFiles')}
        </button>
        <button
          className="icon-btn small"
          title={t('sources.followFolder')}
          onClick={() => openFolder(true)}
        >
          <FolderPlus size={15} />
        </button>
        {backend.kind !== 'server' && (
          <button
            className="icon-btn small"
            title={t('sources.addUrl')}
            onClick={() => useOpenUrl.getState().show(tab.id)}
          >
            <Globe size={15} />
          </button>
        )}
        {backend.kind !== 'server' && (
          <button
            className="icon-btn small"
            title={t('dotnet.hint')}
            onClick={() => useDotnet.getState().show('launch')}
          >
            <Plug size={15} />
          </button>
        )}
      </div>

      {tab.folders.length > 0 && (
        <div className="source-group">
          <div className="source-group-head">
            <span className="name">{t('sources.folders')}</span>
          </div>
          {tab.folders.map((folder, index) => (
            <FolderItem key={`${folder.path}-${index}`} tab={tab} folder={folder} index={index} />
          ))}
        </div>
      )}

      <StreamList tab={tab} />

      {tab.sources.length === 0 && tab.folders.length === 0 && (
        <p className="panel-empty">{t('sources.none')}</p>
      )}

      {groups.map((group) => {
        const parserHidden = hiddenParsers.has(group.parser);
        const isCollapsed = collapsed.has(group.parser);
        return (
          <div key={group.parser} className={`source-group${parserHidden ? ' muted' : ''}`}>
            <div className="source-group-head">
              <button
                className="icon-btn small"
                onClick={() => setCollapsed(toggleIn(collapsed, group.parser))}
                aria-label={isCollapsed ? t('common.expand') : t('common.collapse')}
              >
                {isCollapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
              </button>
              <span className="name" title={group.label}>
                {group.label}
              </span>
              <span className="count">{formatCount(group.total)}</span>
              {merged && groups.length > 1 && (
                <>
                  <button
                    className="icon-btn small"
                    title={t('sources.onlyThisFormat')}
                    onClick={() => showOnlyParser(group.parser)}
                  >
                    <Crosshair size={13} />
                  </button>
                  <button
                    className="icon-btn small"
                    title={parserHidden ? t('sources.showFormat') : t('sources.hideFormat')}
                    onClick={() =>
                      setHidden(
                        tab,
                        PARSERS_GROUP,
                        PARSER_COLUMN,
                        toggleIn(hiddenParsers, group.parser),
                      )
                    }
                  >
                    {parserHidden ? <EyeOff size={13} /> : <Eye size={13} />}
                  </button>
                </>
              )}
            </div>
            {!isCollapsed &&
              group.items.map(({ source, index }) => (
                <SourceItem
                  key={`${source.path}-${index}`}
                  tab={tab}
                  source={source}
                  index={index}
                  merged={merged}
                  hidden={hiddenSources.has(source.name) || parserHidden}
                  onToggle={() =>
                    setHidden(
                      tab,
                      SOURCES_GROUP,
                      SOURCE_COLUMN,
                      toggleIn(hiddenSources, source.name),
                    )
                  }
                  onIsolate={() => {
                    setHidden(tab, PARSERS_GROUP, PARSER_COLUMN, new Set());
                    setHidden(
                      tab,
                      SOURCES_GROUP,
                      SOURCE_COLUMN,
                      new Set(tab.sources.map((s) => s.name).filter((n) => n !== source.name)),
                    );
                  }}
                />
              ))}
          </div>
        );
      })}

      <footer className="panel-footer">
        <span>
          {t('sources.summary', {
            sources: t('common.sources', { count: tab.sources.length }),
            events: t('common.events', { count: tab.stats.total }),
            size: formatBytes(tab.stats.size),
          })}
        </span>
        {tab.stats.matched < tab.stats.total && (
          <span className="filtered">
            {t('sources.filtered', { count: formatCount(tab.stats.matched) })}
          </span>
        )}
      </footer>
    </div>
  );
}

interface ItemProps {
  tab: ViewTab;
  source: SourceInfo;
  index: number;
  merged: boolean;
  hidden: boolean;
  onToggle: () => void;
  onIsolate: () => void;
}

function SourceItem({ tab, source, index, merged, hidden, onToggle, onIsolate }: ItemProps) {
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState<MenuAnchor | null>(null);
  const t = useT();
  const locale = useLocale();
  const run = (action: () => void) => () => {
    setMenu(null);
    action();
  };
  return (
    <div className={`source-item${hidden ? ' muted' : ''}${open ? ' open' : ''}`}>
      <div
        className="source-item-head"
        onClick={() => setOpen(!open)}
        onContextMenu={openMenu(setMenu)}
        title={t('sources.menuHint', { path: source.path })}
      >
        <span
          className="dot"
          style={{ color: merged ? sourceColor(index) : 'var(--text-faint)' }}
        />
        <span className="name">{source.name}</span>
        {source.folder !== null && (
          <span
            className="from-folder"
            title={t('sources.fromFolder', { path: tab.folders[source.folder]?.path ?? '' })}
          >
            <Folder size={12} />
          </span>
        )}
        {source.offsetMinutes !== 0 && (
          <span className="offset-badge">
            {source.offsetMinutes > 0 ? '+' : ''}
            {source.offsetMinutes} min
          </span>
        )}
        <span className="count">{source.total.toLocaleString(locale)}</span>
        {merged && (
          <button
            className="icon-btn small"
            title={hidden ? t('sources.showSource') : t('sources.hideSource')}
            onClick={(e) => {
              e.stopPropagation();
              onToggle();
            }}
          >
            {hidden ? <EyeOff size={13} /> : <Eye size={13} />}
          </button>
        )}
      </div>
      {open && (
        <SourceEditor
          tab={tab}
          source={source}
          index={index}
          merged={merged}
          onIsolate={onIsolate}
        />
      )}
      {menu && (
        <Popover anchor={{ x: menu.x, y: menu.y - 6 }} onClose={() => setMenu(null)} width={240}>
          <h4 title={source.path}>{source.name}</h4>
          <div className="menu">
            <MenuItem
              icon={<Settings2 size={13} />}
              label={t('sources.properties')}
              active={open}
              onClick={run(() => setOpen(!open))}
            />
            <MenuItem
              icon={<Copy size={13} />}
              label={t('sources.copyPath')}
              onClick={run(() => copyPath(source.path))}
            />
            {merged && (
              <>
                <div className="menu-separator" />
                <MenuItem
                  icon={<Crosshair size={13} />}
                  label={t('sources.isolate')}
                  onClick={run(onIsolate)}
                />
                <MenuItem
                  icon={hidden ? <Eye size={13} /> : <EyeOff size={13} />}
                  label={hidden ? t('sources.showSource') : t('sources.hideSource')}
                  onClick={run(onToggle)}
                />
              </>
            )}
            <div className="menu-separator" />
            <MenuItem
              icon={<Trash2 size={13} />}
              label={t('sources.removeFromView')}
              onClick={run(() => void useViews.getState().removeSource(tab.id, index))}
            />
          </div>
        </Popover>
      )}
    </div>
  );
}

function SourceEditor({
  tab,
  source,
  index,
  merged,
  onIsolate,
}: Pick<ItemProps, 'tab' | 'source' | 'index' | 'merged' | 'onIsolate'>) {
  const profiles = useSettings((s) => s.profiles);
  const [offset, setOffset] = useState(String(source.offsetMinutes));
  const { setSourceProfile, setSourceOffset, removeSource } = useViews.getState();
  const t = useT();
  const locale = useLocale();
  const date = (ts: number | null) => (ts === null ? '—' : new Date(ts).toLocaleString(locale));

  const applyOffset = () => {
    const minutes = Number.parseInt(offset, 10);
    if (!Number.isNaN(minutes) && minutes !== source.offsetMinutes) {
      void setSourceOffset(tab.id, index, minutes);
    }
  };

  return (
    <div className="source-editor">
      <div className="source-meta">
        <span className="path">{source.path}</span>
        <span>
          {t('sources.stats', {
            events: t('common.events', { count: source.total }),
            lines: t('common.lines', { count: source.lines }),
            size: formatBytes(source.size),
          })}
        </span>
        <span>
          {date(source.firstTs)} → {date(source.lastTs)}
        </span>
      </div>
      <div className="form-row">
        <label>{t('sources.format')}</label>
        <Select
          aria-label={t('sources.format')}
          value={source.profileId}
          onChange={(id) => setSourceProfile(tab.id, index, id)}
          options={profiles.map((p) => ({ value: p.id, label: profileLabel(p, t) }))}
        />
      </div>
      <div className="form-row">
        <label>{t('sources.offset')}</label>
        <input
          className="input"
          type="number"
          value={offset}
          onChange={(e) => setOffset(e.target.value)}
          onBlur={applyOffset}
          onKeyDown={(e) => e.key === 'Enter' && applyOffset()}
        />
      </div>
      <div className="form-actions">
        {merged && (
          <button className="btn small" onClick={onIsolate}>
            <Crosshair size={13} /> {t('sources.isolate')}
          </button>
        )}
        <button className="btn small" onClick={() => removeSource(tab.id, index)}>
          <Trash2 size={13} /> {t('common.remove')}
        </button>
      </div>
    </div>
  );
}

const folderName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

/** Dossier suivi : nombre de fichiers, motifs, et réglages modifiables. */
function FolderItem({ tab, folder, index }: { tab: ViewTab; folder: FolderInfo; index: number }) {
  const [open, setOpen] = useState(false);
  const [menu, setMenu] = useState<MenuAnchor | null>(null);
  const [emptying, setEmptying] = useState(false);
  // Astuce React : `useCallback` garde la même fonction d'un rendu à l'autre ; sans lui, la
  // fenêtre de confirmation relancerait son effet (la liste des fichiers) à chaque rendu.
  const closeEmptying = useCallback(() => setEmptying(false), []);
  const t = useT();
  const run = (action: () => void) => () => {
    setMenu(null);
    action();
  };
  return (
    <div className={`source-item folder-item${open ? ' open' : ''}`}>
      <div
        className="source-item-head"
        onClick={() => setOpen(!open)}
        onContextMenu={openMenu(setMenu)}
        title={t('sources.menuHint', { path: folder.path })}
      >
        <Folder size={13} className="folder-icon" />
        <span className="name">{folderName(folder.path)}</span>
        <span className="pattern-badge">{folder.pattern || '*'}</span>
        <span className="count">{t('common.files', { count: folder.files })}</span>
        <button
          className="icon-btn small"
          title={t('sources.editFolder')}
          onClick={(e) => {
            e.stopPropagation();
            setOpen(!open);
          }}
        >
          <Settings2 size={13} />
        </button>
      </div>
      {open && (
        <FolderEditor tab={tab} folder={folder} index={index} onDone={() => setOpen(false)} />
      )}
      {menu && (
        <Popover anchor={{ x: menu.x, y: menu.y - 6 }} onClose={() => setMenu(null)} width={240}>
          <h4 title={folder.path}>{folderName(folder.path)}</h4>
          <div className="menu">
            <MenuItem
              icon={<Settings2 size={13} />}
              label={t('sources.editFolder')}
              active={open}
              onClick={run(() => setOpen(!open))}
            />
            <MenuItem
              icon={<Copy size={13} />}
              label={t('sources.copyPath')}
              onClick={run(() => copyPath(folder.path))}
            />
            <div className="menu-separator" />
            {/* Le serveur ne supprime pas de fichiers depuis le navigateur. */}
            {backend.kind !== 'server' && (
              <MenuItem
                icon={<Eraser size={13} />}
                label={t('sources.emptyFolder')}
                onClick={run(() => setEmptying(true))}
              />
            )}
            <MenuItem
              icon={<Trash2 size={13} />}
              label={t('sources.stopFollowing')}
              onClick={run(() => void useViews.getState().removeFolder(tab.id, index))}
            />
          </div>
        </Popover>
      )}
      {emptying && (
        <EmptyFolderDialog tab={tab} folder={folder} index={index} onClose={closeEmptying} />
      )}
    </div>
  );
}

/** Nombre de fichiers listés dans la confirmation (les autres sont comptés). */
const LISTED_FILES = 100;

/**
 * Confirmation de « Vider le dossier » : un essai à blanc donne la liste des fichiers qui
 * seront supprimés du disque (tous ceux du motif, pas seulement les 200 affichés).
 */
function EmptyFolderDialog({
  tab,
  folder,
  index,
  onClose,
}: {
  tab: ViewTab;
  folder: FolderInfo;
  index: number;
  onClose: () => void;
}) {
  const t = useT();
  const [files, setFiles] = useState<string[] | null>(null);
  const pattern = folder.pattern || '*';

  useEffect(() => {
    let cancelled = false;
    backend.emptyFolder(tab.id, index, true).then(
      (result) => !cancelled && setFiles(result.files),
      (error: unknown) => {
        if (cancelled) return;
        onClose();
        useViews.getState().toast(error);
      },
    );
    return () => {
      cancelled = true;
    };
  }, [tab.id, index, onClose]);

  // Chemins relatifs au dossier, plus lisibles.
  const relative = (path: string) =>
    path.startsWith(folder.path) ? path.slice(folder.path.length).replace(/^[\\/]+/, '') : path;

  return (
    <Modal
      title={t('sources.emptyTitle')}
      icon={<Eraser size={18} />}
      width={560}
      className="empty-folder-dialog"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={onClose}>
            {t('common.cancel')}
          </button>
          <button
            className="btn danger"
            disabled={!files?.length}
            onClick={() => {
              onClose();
              void useViews.getState().emptyFolder(tab.id, index);
            }}
          >
            <Trash2 size={14} /> {t('common.delete')}
          </button>
        </>
      }
    >
      {files === null ? (
        <p className="note">{t('common.loading')}</p>
      ) : files.length === 0 ? (
        <p>{t('sources.emptyNothing', { pattern, path: folder.path })}</p>
      ) : (
        <>
          <p className="question">
            {t('sources.emptyConfirm', { count: files.length, path: folder.path })}
          </p>
          <p className="note">
            {t(folder.recursive ? 'sources.emptyScopeRecursive' : 'sources.emptyScope', {
              pattern,
            })}
          </p>
          <ul className="files">
            {files.slice(0, LISTED_FILES).map((file) => (
              <li key={file} title={file}>
                {relative(file)}
              </li>
            ))}
          </ul>
          {files.length > LISTED_FILES && (
            <p className="note">{t('sources.emptyMore', { count: files.length - LISTED_FILES })}</p>
          )}
          <p className="danger-text">{t('sources.emptyWarning')}</p>
        </>
      )}
    </Modal>
  );
}

function FolderEditor({
  tab,
  folder,
  index,
  onDone,
}: {
  tab: ViewTab;
  folder: FolderInfo;
  index: number;
  onDone: () => void;
}) {
  const t = useT();
  const profiles = useSettings((s) => s.profiles);
  const [settings, setSettings] = useState<FolderSettings>({
    pattern: folder.pattern,
    recursive: folder.recursive,
    offsetMinutes: folder.offsetMinutes,
    profileId: folder.profileId,
  });
  const { updateFolder, removeFolder } = useViews.getState();
  const patch = (p: Partial<FolderSettings>) => setSettings((s) => ({ ...s, ...p }));

  return (
    <div className="source-editor">
      <div className="source-meta">
        <span className="path">{folder.path}</span>
        <span>{t('sources.folderHint')}</span>
      </div>
      <div className="form-row">
        <label>{t('sources.pattern')}</label>
        <input
          className="input mono"
          value={settings.pattern}
          placeholder="*.log;*.txt"
          onChange={(e) => patch({ pattern: e.target.value })}
        />
        <label className="form-inline field-label">
          <input
            type="checkbox"
            checked={settings.recursive}
            onChange={(e) => patch({ recursive: e.target.checked })}
          />
          {t('sources.recursive')}
        </label>
      </div>
      <div className="form-row">
        <label>{t('sources.folderFormat')}</label>
        <Select
          aria-label={t('sources.folderFormat')}
          value={settings.profileId ?? ''}
          onChange={(id) => patch({ profileId: id || null })}
          options={[
            { value: '', label: t('sources.autoFormat') },
            ...profiles.map((p) => ({ value: p.id, label: profileLabel(p, t) })),
          ]}
        />
      </div>
      <div className="form-row">
        <label>{t('sources.offset')}</label>
        <input
          className="input"
          type="number"
          value={settings.offsetMinutes}
          onChange={(e) => patch({ offsetMinutes: Number.parseInt(e.target.value, 10) || 0 })}
        />
      </div>
      <div className="form-actions">
        <button className="btn small" onClick={() => removeFolder(tab.id, index)}>
          <Trash2 size={13} /> {t('sources.stopFollowing')}
        </button>
        <button
          className="btn small primary"
          onClick={() => {
            void updateFolder(tab.id, index, settings);
            onDone();
          }}
        >
          {t('sources.apply')}
        </button>
      </div>
    </div>
  );
}
