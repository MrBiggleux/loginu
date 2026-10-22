import {
  ArrowUp,
  Briefcase,
  FileText,
  Folder,
  FolderSearch,
  HardDrive,
  Save,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { useLocale, useT } from '../i18n';
import { listDir, type Listing } from '../lib/backend/http';
import { formatBytes } from '../lib/text';
import { WORKSPACE_EXTENSION } from '../lib/workspaceFile';
import { useFileBrowser } from '../store/fileBrowser';

const separator = (path: string) => (path.includes('\\') && !path.includes('/') ? '\\' : '/');

/**
 * Navigateur de fichiers du serveur Loginu (mode serveur) : remplace les dialogues natifs
 * pour ouvrir des fichiers, suivre un dossier, ouvrir ou enregistrer un espace de travail.
 */
export function ServerFileBrowser() {
  const request = useFileBrowser((s) => s.request);
  if (!request) return null;
  return <Browser key={request.mode} />;
}

function Browser() {
  const { mode, defaultName, resolve } = useFileBrowser((s) => s.request)!;
  const [listing, setListing] = useState<Listing | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [name, setName] = useState(defaultName ?? '');
  const t = useT();
  const locale = useLocale();

  const go = (path: string | null) => {
    setSelected([]);
    listDir(path)
      .then((l) => {
        setListing(l);
        setError(null);
      })
      .catch((e: unknown) => setError(String((e as { code?: string })?.code ?? e)));
  };
  // Au départ : les dossiers autorisés (ou le seul d'entre eux).
  useEffect(() => {
    listDir(null)
      .then((roots) =>
        roots.entries.length === 1 ? listDir(roots.entries[0].path) : Promise.resolve(roots),
      )
      .then(setListing)
      .catch((e: unknown) => setError(String(e)));
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && resolve([]);
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [resolve]);

  const dir = listing?.path ?? null;
  const visible = (listing?.entries ?? []).filter(
    (e) =>
      e.dir || mode === 'files' || (mode === 'workspace' && e.name.toLowerCase().endsWith('.json')),
  );
  const pick = (path: string, isDir: boolean) => {
    if (isDir) return go(path);
    if (mode === 'files') {
      setSelected((s) => (s.includes(path) ? s.filter((p) => p !== path) : [...s, path]));
    } else setSelected([path]);
  };
  const confirm = () => {
    if (mode === 'folder' && dir) return resolve([dir]);
    if (mode === 'save' && dir && name.trim()) {
      const file = name.trim().endsWith('.json') ? name.trim() : name.trim() + WORKSPACE_EXTENSION;
      return resolve([`${dir}${dir.endsWith(separator(dir)) ? '' : separator(dir)}${file}`]);
    }
    if (selected.length > 0) resolve(selected);
  };
  const canConfirm =
    mode === 'folder' || mode === 'save'
      ? !!dir && (mode === 'folder' || !!name.trim())
      : selected.length > 0;
  const Icon = { files: FileText, folder: FolderSearch, workspace: Briefcase, save: Save }[mode];

  return (
    <>
      <div className="drawer-backdrop" onClick={() => resolve([])} />
      <div className="file-browser" role="dialog" aria-label={t(`browser.${mode}`)}>
        <header>
          <Icon size={16} />
          <h2>{t(`browser.${mode}`)}</h2>
          <div className="spacer" />
          <button className="icon-btn" onClick={() => resolve([])} aria-label={t('common.close')}>
            <X size={16} />
          </button>
        </header>
        <div className="path-bar">
          <button
            className="icon-btn small"
            title={t('browser.up')}
            disabled={!listing?.path}
            onClick={() => go(listing?.parent ?? null)}
          >
            <ArrowUp size={14} />
          </button>
          <code title={dir ?? undefined}>{dir ?? t('browser.roots')}</code>
        </div>
        <ul className="entries">
          {error && <li className="message">{error}</li>}
          {!error && listing && visible.length === 0 && (
            <li className="message">{t('browser.empty')}</li>
          )}
          {visible.map((entry, i) => (
            <li key={entry.path} style={{ animationDelay: `${Math.min(i, 20) * 12}ms` }}>
              <button
                className={`entry${selected.includes(entry.path) ? ' selected' : ''}`}
                onClick={() => pick(entry.path, entry.dir)}
                onDoubleClick={() => !entry.dir && resolve([entry.path])}
              >
                {listing?.path === null ? (
                  <HardDrive size={15} />
                ) : entry.dir ? (
                  <Folder size={15} />
                ) : (
                  <FileText size={15} />
                )}
                <span className="name">{entry.name}</span>
                {!entry.dir && <span className="size">{formatBytes(entry.size)}</span>}
                {entry.modified !== null && (
                  <span className="date">
                    {new Date(entry.modified).toLocaleString(locale, {
                      dateStyle: 'short',
                      timeStyle: 'short',
                    })}
                  </span>
                )}
              </button>
            </li>
          ))}
        </ul>
        <footer>
          {mode === 'save' && (
            <input
              className="input"
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && confirm()}
              spellCheck={false}
            />
          )}
          {mode === 'files' && selected.length > 0 && (
            <span className="hint">{t('common.files', { count: selected.length })}</span>
          )}
          <div className="spacer" />
          <button className="btn" onClick={() => resolve([])}>
            {t('common.cancel')}
          </button>
          <button className="btn primary" disabled={!canConfirm} onClick={confirm}>
            {t(`browser.confirm.${mode}`)}
          </button>
        </footer>
      </div>
    </>
  );
}
