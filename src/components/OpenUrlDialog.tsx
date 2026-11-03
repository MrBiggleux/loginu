import { Globe, Link } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useT } from '../i18n';
import { normalizeUrl } from '../lib/url';
import { useOpenUrl } from '../store/openUrl';
import { useRecent } from '../store/recent';
import { tabTitle, useActiveTab, useViews } from '../store/views';
import { Modal } from './Modal';
import { Combobox } from './Select';

/**
 * « Ouvrir une URL » : le moteur télécharge le document, détecte son format et le suit
 * comme un fichier (relu toutes les 5 s, seule la fin quand le serveur le permet).
 */
export function OpenUrlDialog() {
  const t = useT();
  const into = useOpenUrl((s) => s.into);
  const close = useOpenUrl((s) => s.close);
  const items = useRecent((s) => s.items);
  const active = useActiveTab();
  // Ajout à la vue courante : proposé dès qu'un onglet est ouvert, coché si demandé.
  const [addToView, setAddToView] = useState(into !== undefined);
  const [text, setText] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const recent = useMemo(
    () => items.filter((item) => item.kind === 'url').map((item) => item.path),
    [items],
  );
  const url = normalizeUrl(text);
  const invalid = submitted && !url;

  const submit = () => {
    setSubmitted(true);
    if (!url) return;
    close();
    const target = addToView && active ? active.id : undefined;
    void useViews.getState().openPaths([url], target);
  };

  return (
    <Modal
      title={t('openUrl.title')}
      icon={<Globe size={18} />}
      width={560}
      className="open-url-dialog"
      onClose={close}
      footer={
        <>
          <button type="button" className="btn" onClick={close}>
            {t('common.cancel')}
          </button>
          <button
            type="submit"
            form="open-url-form"
            className="btn primary"
            disabled={!text.trim()}
          >
            <Link size={14} /> {t('openUrl.open')}
          </button>
        </>
      }
    >
      <form
        id="open-url-form"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <label className="form-row">
          <span className="field-label">{t('openUrl.label')}</span>
          <Combobox
            autoFocus
            value={text}
            onChange={(value) => {
              setText(value);
              setSubmitted(false);
            }}
            suggestions={recent}
            placeholder="https://exemple.com/logs/app.log"
            className={`mono${invalid ? ' invalid' : ''}`}
            spellCheck={false}
            aria-invalid={invalid}
          />
        </label>
        {invalid && (
          <p className="open-url-error" role="alert">
            {t('openUrl.invalid')}
          </p>
        )}
        {active && (
          <label className="open-url-check">
            <input
              type="checkbox"
              checked={addToView}
              onChange={(e) => setAddToView(e.target.checked)}
            />
            {t('openUrl.addToView', { view: tabTitle(active, t) })}
          </label>
        )}
        <p className="note">{t('openUrl.note')}</p>
      </form>
    </Modal>
  );
}
