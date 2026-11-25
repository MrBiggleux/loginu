import { Globe, KeyRound, Link, ShieldCheck, Trash2, TriangleAlert, UserRound } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useT } from '../i18n';
import { backend } from '../lib/backend';
import type { UrlAuth, UrlAuthKind } from '../lib/types';
import { normalizeUrl, sendsCredentialsInClear, splitCredentials, urlHost } from '../lib/url';
import { useOpenUrl } from '../store/openUrl';
import { useRecent } from '../store/recent';
import { tabTitle, useActiveTab, useViews } from '../store/views';
import { Modal } from './Modal';
import { Combobox, Select } from './Select';

type AuthChoice = UrlAuthKind | 'none';

/**
 * « Ouvrir une URL » : le moteur télécharge le document, détecte son format et le suit
 * comme un fichier (relu toutes les 5 s, seule la fin quand le serveur le permet).
 * Authentification par hôte (jeton personnel ou identifiant et mot de passe), rangée dans le
 * trousseau du système avant l'ouverture.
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
  // Type choisi par l'utilisateur ; sinon celui déjà enregistré pour l'hôte, sinon aucun.
  const [chosen, setChosen] = useState<AuthChoice | null>(null);
  const [token, setToken] = useState('');
  const [user, setUser] = useState('');
  const [password, setPassword] = useState('');
  const [moved, setMoved] = useState(false);
  const recent = useMemo(
    () => items.filter((item) => item.kind === 'url').map((item) => item.path),
    [items],
  );
  const url = normalizeUrl(text);
  const host = url ? urlHost(url) : '';
  const invalid = submitted && !url;
  const saved = useSavedAuth(host);
  const kind: AuthChoice = chosen ?? saved ?? 'none';

  const typed = kind === 'bearer' ? !!token.trim() : kind === 'basic' ? !!user.trim() : false;
  const willForget = !!saved && kind === 'none';
  // Authentification saisie ou enregistrée, envoyée vers une adresse non chiffrée.
  const inClear = !!url && kind !== 'none' && sendsCredentialsInClear(url);

  const onText = (value: string) => {
    // Identifiants collés dans l'adresse : déplacés vers le trousseau, jamais gardés dedans.
    const split = splitCredentials(value.trim());
    if (split.user !== null) {
      setChosen('basic');
      setUser(split.user);
      setPassword(split.password ?? '');
      setMoved(true);
    }
    setText(split.user !== null ? split.url : value);
    setSubmitted(false);
  };

  const submit = async () => {
    setSubmitted(true);
    if (!url) return;
    const auth: UrlAuth | null =
      kind === 'bearer' && typed
        ? { kind: 'bearer', token: token.trim() }
        : kind === 'basic' && typed
          ? { kind: 'basic', user: user.trim(), password }
          : null;
    try {
      if (auth || willForget) {
        await backend.setUrlAuth(host, auth);
        savedKinds.set(host, auth?.kind ?? null);
      }
    } catch (error) {
      useViews.getState().toast(error);
      return;
    }
    close();
    const target = addToView && active ? active.id : undefined;
    void useViews.getState().openPaths([url], target);
  };

  const forget = async () => {
    try {
      await backend.setUrlAuth(host, null);
      useViews.getState().toast(t('openUrl.forgotten', { host }), 'info');
      setChosen('none');
      savedKinds.set(host, null);
    } catch (error) {
      useViews.getState().toast(error);
    }
  };

  const options = [
    { value: 'none' as const, label: t('openUrl.authKind.none') },
    { value: 'bearer' as const, label: t('openUrl.authKind.bearer') },
    { value: 'basic' as const, label: t('openUrl.authKind.basic') },
  ];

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
          void submit();
        }}
      >
        <label className="form-row">
          <span className="field-label">{t('openUrl.label')}</span>
          <Combobox
            autoFocus
            value={text}
            onChange={onText}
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

        <fieldset className="open-url-auth">
          <legend>
            <ShieldCheck size={13} /> {t('openUrl.auth')}
          </legend>
          <div className="open-url-auth-row">
            <Select
              value={kind}
              options={options}
              onChange={setChosen}
              aria-label={t('openUrl.auth')}
            />
            {saved && (
              <button type="button" className="btn small" onClick={() => void forget()}>
                <Trash2 size={13} /> {t('openUrl.forget')}
              </button>
            )}
          </div>
          {kind === 'bearer' && (
            <label className="ai-input">
              <KeyRound size={14} />
              <input
                className="input mono"
                type="password"
                autoComplete="off"
                spellCheck={false}
                value={token}
                placeholder={t('openUrl.tokenPlaceholder')}
                aria-label={t('openUrl.token')}
                onChange={(e) => setToken(e.target.value)}
              />
            </label>
          )}
          {kind === 'basic' && (
            <div className="open-url-auth-row">
              <label className="ai-input">
                <UserRound size={14} />
                <input
                  className="input"
                  autoComplete="off"
                  spellCheck={false}
                  value={user}
                  placeholder={t('openUrl.user')}
                  aria-label={t('openUrl.user')}
                  onChange={(e) => setUser(e.target.value)}
                />
              </label>
              <label className="ai-input">
                <KeyRound size={14} />
                <input
                  className="input mono"
                  type="password"
                  autoComplete="off"
                  value={password}
                  placeholder={t('openUrl.password')}
                  aria-label={t('openUrl.password')}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </label>
            </div>
          )}
          {inClear && (
            <p className="open-url-warning" role="alert">
              <TriangleAlert size={14} aria-hidden />
              <span>{t('openUrl.inClear', { host })}</span>
            </p>
          )}
          <p className="note">
            {moved && kind === 'basic'
              ? t('openUrl.credentialsMoved')
              : saved && kind === saved && !typed
                ? `${t(`openUrl.saved.${saved}`, { host })} ${t('openUrl.keep')}`
                : t('openUrl.authHint', { host: host || '…' })}
          </p>
        </fieldset>
        <p className="note">{t('openUrl.note')}</p>
      </form>
    </Modal>
  );
}

/** Types d'authentification déjà lus, par hôte (une interrogation du trousseau par hôte). */
const savedKinds = new Map<string, UrlAuthKind | null>();

/**
 * Authentification enregistrée pour l'hôte de l'adresse saisie (`null` : aucune), lue une
 * fois la frappe stabilisée.
 *
 * Astuce React : l'effet ne fait que lancer la lecture ; la valeur affichée est déduite du
 * cache et du dernier résultat reçu, sans `setState` synchrone dans l'effet.
 */
function useSavedAuth(host: string): UrlAuthKind | null {
  const [fetched, setFetched] = useState<{ host: string; kind: UrlAuthKind | null }>();
  const known = host ? savedKinds.get(host) : null;
  useEffect(() => {
    if (!host || savedKinds.has(host)) return;
    let cancelled = false;
    const timer = setTimeout(() => {
      backend
        .urlAuthKinds([host])
        .then(([kind]) => {
          savedKinds.set(host, kind ?? null);
          if (!cancelled) setFetched({ host, kind: kind ?? null });
        })
        .catch(() => undefined);
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [host]);
  if (known !== undefined) return known;
  return fetched?.host === host ? fetched.kind : null;
}
