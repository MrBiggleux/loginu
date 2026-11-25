import {
  AlertTriangle,
  Briefcase,
  FileText,
  FolderOpen,
  FolderSearch,
  Globe,
  History,
  Star,
  X,
} from 'lucide-react';
import { useEffect, useState, type CSSProperties } from 'react';
import { useT } from '../i18n';
import { backend } from '../lib/backend';
import { baseName, dirName, shortenPath, workspaceName } from '../lib/workspaceFile';
import { urlHost, urlName } from '../lib/url';
import { useRecent, type RecentItem } from '../store/recent';
import { useViews } from '../store/views';
import { openWorkspace, resumeSession, useWorkspace } from '../store/workspace';

const ICONS = { file: FileText, folder: FolderSearch, url: Globe, workspace: Briefcase };

/**
 * Chemins qui n'existent plus (fichier supprimé, disque débranché…), vérifiés à
 * l'affichage. Astuce React : la clé `key` résume la liste, pour ne relancer la
 * vérification que si elle change.
 */
function useMissing(paths: string[]) {
  const [missing, setMissing] = useState<Set<string>>(new Set());
  const key = paths.join('\n');
  useEffect(() => {
    if (!key) return;
    let cancelled = false;
    const list = key.split('\n');
    backend
      .pathsExist(list)
      .then((exist) => !cancelled && setMissing(new Set(list.filter((_, i) => !exist[i]))))
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [key]);
  return missing;
}

/**
 * Colonne de droite de l'accueil (et d'un onglet vide) : les espaces de travail enregistrés
 * et la dernière session, les favoris, puis les fichiers et dossiers ouverts récemment.
 */
export function RecentList({ intoTab }: { intoTab: boolean }) {
  const items = useRecent((s) => s.items);
  const session = useWorkspace((s) => s.session);
  const hasTabs = useViews((s) => s.tabs.length > 0);
  const missing = useMissing(items.map((item) => item.path));
  const t = useT();

  // Les favoris ont leur section ; ils n'apparaissent pas dans les autres.
  const favorites = items.filter((item) => item.pinned);
  const workspaces = items.filter((item) => item.kind === 'workspace' && !item.pinned);
  const files = items.filter((item) => item.kind !== 'workspace' && !item.pinned);
  // La dernière session est proposée tant qu'aucun onglet n'est ouvert.
  const sessionTabs = !hasTabs ? (session?.tabs.length ?? 0) : 0;
  if (items.length === 0 && sessionTabs === 0) return null;

  const open = (item: RecentItem) => {
    if (item.kind === 'workspace') return void openWorkspace(item.path);
    const { activeId, openPaths } = useViews.getState();
    void openPaths([item.path], intoTab ? (activeId ?? undefined) : undefined);
  };

  return (
    <>
      {(workspaces.length > 0 || sessionTabs > 0) && (
        <section className="recent workspaces">
          <header>
            <h2>{t('workspace.workspaces')}</h2>
            <button className="btn ghost small" onClick={() => void openWorkspace()}>
              <FolderOpen size={13} /> {t('workspace.openOther')}
            </button>
          </header>
          <ul>
            {sessionTabs > 0 && (
              <li style={{ '--i': 0 } as CSSProperties}>
                <button className="recent-item session" onClick={() => void resumeSession()}>
                  <History size={16} />
                  <span className="text">
                    <span className="name">{t('workspace.resume')}</span>
                    <span className="dir">{t('workspace.tabsCount', { count: sessionTabs })}</span>
                  </span>
                </button>
              </li>
            )}
            {workspaces.map((item, i) => (
              <RecentRow
                key={item.path}
                item={item}
                index={i + 1}
                missing={missing.has(item.path)}
                onOpen={() => open(item)}
              />
            ))}
          </ul>
        </section>
      )}
      {favorites.length > 0 && (
        <section className="recent favorites">
          <header>
            <h2>
              <Star size={12} /> {t('workspace.favorites')}
            </h2>
          </header>
          <ul>
            {favorites.map((item, i) => (
              <RecentRow
                key={item.path}
                item={item}
                index={i}
                missing={missing.has(item.path)}
                onOpen={() => open(item)}
              />
            ))}
          </ul>
        </section>
      )}
      {files.length > 0 && (
        <section className="recent files">
          <header>
            <h2>{t('workspace.recentFiles')}</h2>
            <button
              className="btn ghost small"
              onClick={() => useRecent.getState().clear((kind) => kind !== 'workspace')}
            >
              {t('workspace.clearRecent')}
            </button>
          </header>
          <ul>
            {files.map((item, i) => (
              <RecentRow
                key={item.path}
                item={item}
                index={i}
                missing={missing.has(item.path)}
                onOpen={() => open(item)}
              />
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function RecentRow({
  item,
  index,
  missing,
  onOpen,
}: {
  item: RecentItem;
  index: number;
  missing: boolean;
  onOpen: () => void;
}) {
  const t = useT();
  const Icon = missing ? AlertTriangle : ICONS[item.kind];
  return (
    <li style={{ '--i': index } as CSSProperties}>
      <button
        className={`recent-item ${item.kind}${missing ? ' missing' : ''}`}
        data-tip={
          missing
            ? t('workspace.missingHint', { path: item.path })
            : `${t(`workspace.kinds.${item.kind}`)}\n${item.path}`
        }
        aria-label={`${t(`workspace.kinds.${item.kind}`)} ${item.path}`}
        disabled={missing}
        onClick={onOpen}
      >
        <Icon size={16} />
        <span className="text">
          <span className="name">
            {item.kind === 'workspace'
              ? workspaceName(item.path)
              : item.kind === 'url'
                ? urlName(item.path)
                : baseName(item.path)}
            {missing && <span className="missing-tag">{t('workspace.missingItem')}</span>}
          </span>
          <span className="dir">
            {item.kind === 'url'
              ? urlHost(item.path)
              : shortenPath(dirName(item.path).replace(/:\/+$/, ''))}
          </span>
        </span>
      </button>
      <div className="row-actions">
        <button
          className={`icon-btn small pin${item.pinned ? ' pinned' : ''}`}
          title={item.pinned ? t('workspace.unpin') : t('workspace.pin')}
          aria-pressed={!!item.pinned}
          onClick={() => useRecent.getState().togglePin(item.path)}
        >
          <Star size={13} />
        </button>
        <button
          className="icon-btn small"
          title={t('workspace.removeRecent')}
          onClick={() => useRecent.getState().remove(item.path)}
        >
          <X size={13} />
        </button>
      </div>
    </li>
  );
}
