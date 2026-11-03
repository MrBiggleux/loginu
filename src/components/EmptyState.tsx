import {
  FolderOpen,
  FolderSearch,
  Globe,
  Layers,
  Radio,
  Regex,
  Palette,
  BookOpen,
  Plug,
  Sparkles,
} from 'lucide-react';
import { useOnboarding } from '../store/onboarding';
import { useOpenUrl } from '../store/openUrl';
import { useViews } from '../store/views';
import { useHelp } from '../store/help';
import { useDotnet } from '../store/dotnet';
import { Fragment, useState } from 'react';
import { useT } from '../i18n';
import { backend } from '../lib/backend';
import { shortcutKeys, isMac, type ShortcutId } from '../lib/shortcuts';
import { openFiles, openFolder } from '../store/actions';
import { RecentList } from './RecentList';
import { StreamList } from './StreamList';

/** Accueil, ou contenu d'un onglet vide (`intoTab` : les fichiers s'y ajoutent). */
export function EmptyState({ intoTab = false }: { intoTab?: boolean }) {
  const [dragging, setDragging] = useState(false);
  const t = useT();

  return (
    <div className={`empty${intoTab ? ' in-tab' : ''}`}>
      <div className="empty-layout">
        <div
          className={`drop-zone${dragging ? ' dragging' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
          }}
        >
          <img src="/loginu.svg" alt="" />
          <h1>{intoTab ? t('empty.emptyTab') : t('empty.title')}</h1>
          <p>{t('empty.text')}</p>
          <div className="empty-actions">
            <button className="btn primary" onClick={() => openFiles(intoTab)}>
              <FolderOpen size={15} /> {t('empty.choose')}
            </button>
            <button className="btn" onClick={() => openFolder(intoTab)}>
              <FolderSearch size={15} /> {t('empty.chooseFolder')}
            </button>
            {backend.kind !== 'server' && (
              <button
                className="btn"
                data-tip={t('empty.openUrlHint')}
                onClick={() =>
                  useOpenUrl
                    .getState()
                    .show(intoTab ? (useViews.getState().activeId ?? undefined) : undefined)
                }
              >
                <Globe size={15} /> {t('empty.openUrl')}
              </button>
            )}
            {backend.kind !== 'server' && (
              <button
                className="btn"
                title={t('dotnet.hint')}
                onClick={() => useDotnet.getState().show('launch')}
              >
                <Plug size={15} /> {t('dotnet.button')}
              </button>
            )}
          </div>
          <div className="features">
            <span className="chip">
              <Radio size={13} /> {t('empty.featureLive')}
            </span>
            <span className="chip">
              <Layers size={13} /> {t('empty.featureMerge')}
            </span>
            <span className="chip">
              <Regex size={13} /> {t('empty.featureRegex')}
            </span>
            <span className="chip">
              <Palette size={13} /> {t('empty.featureRules')}
            </span>
          </div>
          <div className="shortcuts">
            <Keys id="open" label={t('empty.shortcutOpen')} />
            <Keys id="search" label={t('empty.shortcutSearch')} />
            <Keys id="settings" label={t('empty.shortcutSettings')} />
          </div>
          <div className="empty-links">
            <button
              className="help-link empty-help"
              onClick={() => useOnboarding.getState().startTour()}
            >
              <Sparkles size={13} /> {t('empty.tour')}
            </button>
            <button
              className="help-link empty-help"
              onClick={() => useHelp.getState().show('overview')}
            >
              <BookOpen size={13} /> {t('empty.integrate')}
            </button>
          </div>
          {backend.kind === 'demo' && (
            <p style={{ fontSize: 12 }}>{t('empty.demo', { command: 'npm run app' })}</p>
          )}
        </div>
        <div className="empty-side">
          <StreamList />
          <RecentList intoTab={intoTab} />
        </div>
      </div>
    </div>
  );
}

/** Un raccourci en touches séparées : « ⌘ O » sur macOS, « Ctrl + O » ailleurs. */
function Keys({ id, label }: { id: ShortcutId; label: string }) {
  const t = useT();
  const keys = shortcutKeys(id, t);
  return (
    <span>
      {keys.map((key, i) => (
        <Fragment key={i}>
          {i > 0 && !isMac && ' + '}
          <span className="kbd">{key}</span>
        </Fragment>
      ))}{' '}
      {label}
    </span>
  );
}
