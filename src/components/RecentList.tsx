import { Briefcase, FileText, FolderSearch, X } from 'lucide-react';
import type { CSSProperties } from 'react';
import { useT } from '../i18n';
import { baseName, dirName, workspaceName } from '../lib/workspaceFile';
import { useRecent, type RecentItem } from '../store/recent';
import { useViews } from '../store/views';
import { openWorkspace } from '../store/workspace';

const ICONS = { file: FileText, folder: FolderSearch, workspace: Briefcase };

/** Fichiers, dossiers et espaces de travail récents (accueil, onglet vide). */
export function RecentList({ intoTab }: { intoTab: boolean }) {
  const items = useRecent((s) => s.items);
  const t = useT();
  if (items.length === 0) return null;

  const open = (item: RecentItem) => {
    if (item.kind === 'workspace') return void openWorkspace(item.path);
    const { activeId, openPaths } = useViews.getState();
    void openPaths([item.path], intoTab ? (activeId ?? undefined) : undefined);
  };

  return (
    <section className="recent">
      <header>
        <h2>{t('workspace.recent')}</h2>
        <button className="btn ghost small" onClick={() => useRecent.getState().clear()}>
          {t('workspace.clearRecent')}
        </button>
      </header>
      <ul>
        {items.map((item, i) => {
          const Icon = ICONS[item.kind];
          return (
            <li key={item.path} style={{ '--i': i } as CSSProperties}>
              <button
                className={`recent-item ${item.kind}`}
                title={`${t(`workspace.kinds.${item.kind}`)} — ${item.path}`}
                onClick={() => open(item)}
              >
                <Icon size={16} />
                <span className="text">
                  <span className="name">
                    {item.kind === 'workspace' ? workspaceName(item.path) : baseName(item.path)}
                  </span>
                  <span className="dir">{dirName(item.path).replace(/:\/+$/, '')}</span>
                </span>
              </button>
              <button
                className="icon-btn small remove"
                title={t('workspace.removeRecent')}
                onClick={() => useRecent.getState().remove(item.path)}
              >
                <X size={13} />
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
