import { Briefcase, ChevronDown, FolderOpen, Save, SaveAll, X } from 'lucide-react';
import { useState } from 'react';
import { useT } from '../i18n';
import { shortcutLabel } from '../lib/shortcuts';
import { workspaceName } from '../lib/workspaceFile';
import { useViews } from '../store/views';
import { closeWorkspace, openWorkspace, saveWorkspace, useWorkspace } from '../store/workspace';
import { Popover } from './Popover';

/** Barre de titre : espace de travail courant, ouvrir, enregistrer (sous), fermer. */
export function WorkspaceMenu() {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const path = useWorkspace((s) => s.path);
  const hasTabs = useViews((s) => s.tabs.length > 0);
  const t = useT();
  const run = (action: () => unknown) => () => {
    setAnchor(null);
    void action();
  };

  return (
    <>
      <button
        className={`btn ghost workspace-btn${anchor ? ' active' : ''}`}
        title={t('workspace.title')}
        onClick={(e) => setAnchor(anchor ? null : e.currentTarget)}
      >
        <Briefcase size={15} />
        {path && <span className="name">{workspaceName(path)}</span>}
        <ChevronDown size={13} className="chevron" />
      </button>
      {anchor && (
        <Popover anchor={anchor} onClose={() => setAnchor(null)} width={300}>
          <h4>{t('workspace.title')}</h4>
          <p className="hint workspace-path" title={path ?? undefined}>
            {path ? t('workspace.current', { path }) : t('workspace.unsaved')}
          </p>
          <div className="menu">
            <button className="btn ghost small" onClick={run(() => openWorkspace())}>
              <FolderOpen size={13} /> {t('workspace.open')}
            </button>
            <button
              className="btn ghost small"
              disabled={!hasTabs}
              onClick={run(() => saveWorkspace())}
            >
              <Save size={13} /> {t('workspace.save')}
              <span className="shortcut">{shortcutLabel('saveWorkspace', t)}</span>
            </button>
            <button
              className="btn ghost small"
              disabled={!hasTabs}
              onClick={run(() => saveWorkspace(true))}
            >
              <SaveAll size={13} /> {t('workspace.saveAs')}
              <span className="shortcut">{shortcutLabel('saveWorkspaceAs', t)}</span>
            </button>
            {path && (
              <>
                <div className="menu-separator" />
                <button className="btn ghost small" onClick={run(closeWorkspace)}>
                  <X size={13} /> {t('workspace.close')}
                </button>
              </>
            )}
          </div>
          <p className="hint">{t('workspace.hint')}</p>
        </Popover>
      )}
    </>
  );
}
