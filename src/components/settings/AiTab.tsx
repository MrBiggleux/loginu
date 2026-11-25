import {
  Check,
  CircleAlert,
  CircleCheck,
  Copy,
  Download,
  ExternalLink,
  KeyRound,
  Link2,
  Loader2,
  LogIn,
  PlugZap,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useLocale, useT } from '../../i18n';
import { describeError } from '../../i18n/errors';
import {
  COMPATIBLE_EXAMPLES,
  COPILOT_AUTO,
  COPILOT_INSTALL_URL,
  DEFAULT_MODELS,
  formatPrice,
  knownModels,
  LOCAL_SERVERS,
  localServerOf,
  providerInfo,
} from '../../lib/assist';
import { backend } from '../../lib/backend';
import type { AiKeyedService, CopilotDeviceCode } from '../../lib/types';
import { hasKey, useAssist } from '../../store/assist';
import { useSettings } from '../../store/settings';
import { useViews } from '../../store/views';
import { Combobox, Select } from '../Select';
import { Setting, Switch } from '../ui';
import { AiProviderSelect } from './AiProviderSelect';

const spinner = <Loader2 size={14} className="spin" />;
const flash = (text: string) => useViews.getState().toast(text, 'info');
const failed = (error: unknown) => useViews.getState().toast(error);
/** Page ouverte dans le navigateur ; un refus (permission, navigateur absent) est signalé. */
const openPage = (url: string) => backend.openUrl(url).catch(failed);

/** Modèle de Copilot CLI : « auto » proposé, tout autre nom de modèle accepté. */
const COPILOT_SUGGESTIONS = [COPILOT_AUTO];

/** Champ du nom de modèle (Copilot, modèle local ou compatible) : largeur fixe, à côté de sa description. */
const MODEL_INPUT = { width: 250, flex: 'none' } as const;

/**
 * Réglages › IA (repris de Gitsune et Makeneko, corriger ensemble ; point d'accès compatible
 * OpenAI repris de Kodama) : interrupteur des fonctions IA (désactivées par défaut),
 * fournisseur, modèle et sa clé d'API (dans le trousseau du système : l'interface ne sait que
 * si elle existe), pour Copilot sa CLI et sa connexion, pour un modèle local l'adresse de son
 * serveur, pour un point d'accès compatible son adresse et sa clé ; masquage des secrets
 * avant envoi.
 */
export function AiTab() {
  const t = useT();
  const enabled = useSettings((s) => s.aiEnabled);
  const provider = useSettings((s) => s.aiProvider);
  const redact = useSettings((s) => s.aiRedact);
  const set = useSettings((s) => s.set);
  const policy = useAssist((s) => s.policy);

  if (policy.disabled) {
    return (
      <section className="section">
        <h3>{t('assist.title')}</h3>
        <p className="hint">{t('assist.intro')}</p>
        <div className="callout warn">
          <ShieldAlert size={15} />
          <span>{backend.kind === 'server' ? t('assist.serverOff') : t('assist.policyOff')}</span>
        </div>
      </section>
    );
  }

  return (
    <>
      <section className="section ai-settings">
        <h3>{t('assist.title')}</h3>
        <p className="hint">{t('assist.intro')}</p>
        {policy.localOnly && (
          <div className="callout info">
            <ShieldCheck size={15} />
            <span>{t('assist.policyLocal')}</span>
          </div>
        )}
        <Setting title={t('assist.enabled')} desc={t('assist.enabledDesc')}>
          <Switch
            on={enabled}
            label={t('assist.enabled')}
            onChange={(aiEnabled) => set({ aiEnabled })}
          />
        </Setting>
        {enabled && (
          <>
            <Setting title={t('assist.provider')} desc={t('assist.providerDesc')}>
              <AiProviderSelect />
            </Setting>
            {provider === 'copilot' ? (
              <CopilotSettings />
            ) : provider === 'local' ? (
              <LocalSettings />
            ) : provider === 'compatible' ? (
              <CompatibleSettings />
            ) : (
              <KeyedSettings key={provider} provider={provider} />
            )}
          </>
        )}
      </section>
      {enabled && (
        <section className="section">
          <h3>{t('assist.privacy.title')}</h3>
          <p className="hint">{t('assist.privacy.hint')}</p>
          <Setting title={t('assist.privacy.redact')} desc={t('assist.privacy.redactDesc')}>
            <Switch
              on={redact}
              label={t('assist.privacy.redact')}
              onChange={(aiRedact) => set({ aiRedact })}
            />
          </Setting>
        </section>
      )}
    </>
  );
}

/** Fournisseur à clé d'API : modèle et clé. */
function KeyedSettings({ provider }: { provider: AiKeyedService }) {
  const t = useT();
  const locale = useLocale();
  // Catalogue du kit : modèles proposés (prix en dollars par million de jetons), page des clés.
  const models = knownModels(provider);
  const info = providerInfo(provider);
  const model = useSettings((s) => s.aiModels[provider] ?? DEFAULT_MODELS[provider]);
  const set = useSettings((s) => s.set);
  const status = useAssist((s) => s.status);
  const load = useAssist((s) => s.load);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState<'save' | 'verify' | 'remove' | null>(null);

  useEffect(() => {
    void load();
  }, [load]);

  const saved = hasKey(status, provider);
  const typed = key.trim();
  const tier = models.find((m) => m.id === model)?.tier;

  /** Astuce React : une seule fonction pour les trois boutons, `busy` dit lequel tourne. */
  const run = async (kind: 'save' | 'verify' | 'remove', action: () => Promise<string>) => {
    setBusy(kind);
    try {
      flash(await action());
    } catch (error) {
      failed(error);
    } finally {
      setBusy(null);
      void load();
    }
  };

  const save = () =>
    run('save', async () => {
      await backend.setAiKey(provider, typed);
      setKey('');
      return t('assist.saved');
    });
  const verify = () =>
    run('verify', async () => {
      await backend.aiCheck(provider, typed || null);
      return t('assist.verified');
    });
  const remove = () =>
    run('remove', async () => {
      await backend.setAiKey(provider, null);
      return t('assist.removed');
    });

  return (
    <>
      <Setting
        title={t('assist.model')}
        desc={`${tier ? `${t(`assist.modelHints.${tier}`)}. ` : ''}${t('assist.modelDesc')}`}
      >
        <Select
          aria-label={t('assist.model')}
          value={model}
          style={{ width: 250 }}
          onChange={(id) =>
            set({ aiModels: { ...useSettings.getState().aiModels, [provider]: id } })
          }
          options={models.map((m) => ({
            value: m.id,
            label: m.name,
            // Prix dans la langue de l'interface (`formatPrice` du kit), d'un seul tenant
            // (espaces insécables) s'il passe à la ligne.
            hint: `${t(`assist.modelHints.${m.tier}`)} · ${formatPrice(m, locale).replace(/ /g, '\u00a0')}`,
          }))}
        />
      </Setting>
      <div className="setting column">
        <div>
          <div>{t('assist.key')}</div>
          <div className="desc">
            {saved ? (
              <span className="ai-badge ok">
                <Check size={11} /> {t('assist.keySaved')}
              </span>
            ) : (
              t('assist.keyDesc')
            )}
          </div>
          <div className="desc faint">{t(`assist.keyNotes.${provider}`)}</div>
        </div>
        <form
          className="ai-input-row"
          onSubmit={(e) => {
            e.preventDefault();
            if (typed) void save();
          }}
        >
          <label className="ai-input">
            <KeyRound size={14} />
            <input
              className="input mono"
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={key}
              placeholder={info.keyPlaceholder ?? undefined}
              aria-label={t('assist.key')}
              onChange={(e) => setKey(e.target.value)}
            />
          </label>
          <button type="submit" className="btn primary" disabled={!typed || !!busy}>
            {busy === 'save' ? spinner : <Check size={14} />} {t('assist.save')}
          </button>
          <button
            type="button"
            className="btn"
            disabled={(!typed && !saved) || !!busy}
            onClick={() => void verify()}
          >
            {busy === 'verify' ? spinner : <ShieldCheck size={14} />} {t('assist.verify')}
          </button>
        </form>
        <div className="ai-key-actions">
          {info.keysUrl && (
            <button
              type="button"
              className="btn ghost small"
              onClick={() => void openPage(info.keysUrl ?? '')}
            >
              <ExternalLink size={13} /> {t('assist.createKey')}
            </button>
          )}
          {saved && (
            <button
              type="button"
              className="btn ghost small danger-text"
              disabled={!!busy}
              onClick={() => void remove()}
            >
              {busy === 'remove' ? spinner : <Trash2 size={13} />} {t('assist.remove')}
            </button>
          )}
        </div>
      </div>
    </>
  );
}

/** GitHub Copilot : la CLI (installée ?), sa connexion au compte GitHub et le modèle. */
function CopilotSettings() {
  const t = useT();
  const copilot = useAssist((s) => s.copilot);
  const loadCopilot = useAssist((s) => s.loadCopilot);
  const model = useSettings((s) => s.aiModels.copilot ?? DEFAULT_MODELS.copilot);
  const set = useSettings((s) => s.set);
  const [detecting, setDetecting] = useState(false);
  const [logging, setLogging] = useState(false);
  // Code à saisir sur GitHub (flux « device code »), tant que la connexion est en attente.
  const [device, setDevice] = useState<CopilotDeviceCode | null>(null);
  // Astuce React : `useRef` garde une valeur d'un rendu à l'autre sans en provoquer : ici,
  // savoir dans le `catch` que l'échec vient du bouton « Annuler ».
  const cancelled = useRef(false);

  const detect = async () => {
    setDetecting(true);
    await loadCopilot();
    setDetecting(false);
  };
  // Recherche de la CLI à l'ouverture de la section (installée entre-temps ?).
  useEffect(() => {
    void loadCopilot();
  }, [loadCopilot]);

  // « Code copié » seulement si la copie a réussi (presse-papiers refusé : le code reste affiché).
  const copyCode = (code: string) =>
    void navigator.clipboard?.writeText(code).then(
      () => flash(t('assist.copilot.codeCopied')),
      () => undefined,
    );
  const login = async () => {
    setLogging(true);
    cancelled.current = false;
    try {
      // Code reçu : copié et page de GitHub ouverte d'emblée, il ne reste qu'à le coller.
      await backend.copilotLogin((code) => {
        setDevice(code);
        copyCode(code.code);
        void openPage(code.url);
      });
      flash(t('assist.copilot.loggedIn'));
    } catch (error) {
      if (!cancelled.current) failed(error);
    } finally {
      // Compte connecté relu dans tous les cas (connexion faite sur GitHub).
      setDevice(null);
      await loadCopilot();
      setLogging(false);
    }
  };
  const cancelLogin = () => {
    cancelled.current = true;
    void backend.copilotLoginCancel();
  };

  const installed = !!copilot?.installed;
  const auth = installed ? (copilot?.auth ?? null) : null;
  const authDesc = !auth
    ? `${t('assist.copilot.notConnected')} ${t('assist.copilot.loginDesc')}`
    : auth.source === 'env'
      ? t('assist.copilot.viaEnv', { variable: auth.detail ?? '' })
      : auth.source === 'gh'
        ? t('assist.copilot.viaGh', { login: auth.login ?? '' })
        : auth.login
          ? t('assist.copilot.viaLogin', { login: auth.login })
          : t('assist.copilot.viaConfig');
  return (
    <>
      <Setting
        title={t('assist.copilot.cli')}
        desc={
          !copilot
            ? t('assist.copilot.detecting')
            : installed
              ? t('assist.copilot.installed', { version: copilot.version ?? '' })
              : t('assist.copilot.missing')
        }
      >
        <div className="ai-actions">
          {copilot && !installed && (
            <button
              type="button"
              className="btn"
              onClick={() => void openPage(COPILOT_INSTALL_URL)}
            >
              <Download size={14} /> {t('assist.copilot.install')}
            </button>
          )}
          <button
            type="button"
            className="btn ghost"
            disabled={detecting}
            onClick={() => void detect()}
          >
            {detecting ? spinner : <RefreshCw size={14} />} {t('assist.copilot.detect')}
          </button>
        </div>
      </Setting>
      <Setting title={t('assist.copilot.login')} desc={authDesc}>
        <div className="ai-copilot-auth">
          {installed && (
            <span className={`ai-badge ${auth ? 'ok' : 'warn'}`}>
              {auth ? <CircleCheck size={11} /> : <CircleAlert size={11} />}{' '}
              {auth
                ? auth.login
                  ? `@${auth.login}`
                  : t('assist.copilot.connected')
                : t('assist.copilot.disconnected')}
            </span>
          )}
          <button
            type="button"
            className={`btn${auth ? ' ghost' : ''}`}
            disabled={!installed || logging}
            onClick={() => void login()}
          >
            {logging ? spinner : <LogIn size={14} />}{' '}
            {logging
              ? t('assist.copilot.loggingIn')
              : auth
                ? t('assist.copilot.switchAccount')
                : t('assist.copilot.loginButton')}
          </button>
        </div>
      </Setting>
      {logging && (
        <div className="ai-device" role="status" aria-live="polite">
          {device ? (
            <>
              <div className="ai-device-head">
                <strong>{t('assist.copilot.deviceTitle')}</strong>
                <code className="ai-device-code">{device.code}</code>
              </div>
              <p className="hint">{t('assist.copilot.deviceHint')}</p>
            </>
          ) : (
            <p className="hint">{t('assist.copilot.loggingIn')}</p>
          )}
          <div className="ai-actions">
            {device && (
              <>
                <button type="button" className="btn" onClick={() => copyCode(device.code)}>
                  <Copy size={14} /> {t('assist.copilot.copyCode')}
                </button>
                <button type="button" className="btn" onClick={() => void openPage(device.url)}>
                  <ExternalLink size={14} /> {t('assist.copilot.openDevice')}
                </button>
              </>
            )}
            <span className="grow" />
            {spinner}
            <button type="button" className="btn ghost" onClick={cancelLogin}>
              {t('common.cancel')}
            </button>
          </div>
        </div>
      )}
      <Setting title={t('assist.model')} desc={t('assist.copilot.modelDesc')}>
        <Combobox
          className="mono"
          style={MODEL_INPUT}
          value={model}
          suggestions={COPILOT_SUGGESTIONS}
          placeholder={COPILOT_AUTO}
          aria-label={t('assist.model')}
          onChange={(value) =>
            set({ aiModels: { ...useSettings.getState().aiModels, copilot: value.trim() } })
          }
        />
      </Setting>
      <p className="hint ai-note">{t('assist.copilot.note')}</p>
    </>
  );
}

/** État du serveur local : en cours de test, joignable (ses modèles) ou en erreur. */
type LocalCheck =
  { kind: 'checking' } | { kind: 'ok'; models: string[] } | { kind: 'error'; message: string };

/** Délai avant de tester une adresse en cours de saisie. */
const CHECK_DELAY = 600;

/**
 * Modèle local (LM Studio, Ollama, Jan, llama.cpp…) : serveur, adresse de son API et modèle,
 * choisi parmi ceux que le serveur propose. Aucune clé : rien ne quitte la machine.
 */
function LocalSettings() {
  const t = useT();
  const url = useSettings((s) => s.aiLocalUrl);
  const model = useSettings((s) => s.aiModels.local ?? '');
  const set = useSettings((s) => s.set);
  const [check, setCheck] = useState<LocalCheck>({ kind: 'checking' });
  // Astuce React : un compteur dans une ref écarte la réponse d'un test devenu obsolète
  // (adresse modifiée entre-temps) sans provoquer de rendu.
  const latest = useRef(0);
  // Serveur changé dans la liste : son premier modèle remplace celui de l'ancien serveur.
  const switched = useRef(false);

  const setModel = (local: string) =>
    set({ aiModels: { ...useSettings.getState().aiModels, local } });

  const run = async (endpoint: string, announce: boolean) => {
    const id = ++latest.current;
    setCheck({ kind: 'checking' });
    try {
      const models = await backend.aiLocalModels(endpoint);
      if (id !== latest.current) return;
      setCheck({ kind: 'ok', models });
      // Premier modèle proposé tant qu'aucun n'est choisi (ou après un changement de serveur).
      const current = useSettings.getState().aiModels.local?.trim();
      if (models[0] && (!current || (switched.current && !models.includes(current))))
        setModel(models[0]);
      switched.current = false;
      if (announce) flash(t('assist.local.connected', { count: models.length }));
    } catch (error) {
      if (id !== latest.current) return;
      setCheck({ kind: 'error', message: describeError(error, t) });
    }
  };

  // Test de l'adresse à l'ouverture et après chaque saisie (différé : pas une requête par
  // touche frappée).
  useEffect(() => {
    const timer = setTimeout(() => void run(url, false), CHECK_DELAY);
    return () => clearTimeout(timer);
    // `run` change à chaque rendu ; seule l'adresse relance le test.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url]);

  const server = localServerOf(url);
  const models = check.kind === 'ok' ? check.models : [];
  const unknownModel = check.kind === 'ok' && !!model.trim() && !models.includes(model.trim());

  return (
    <>
      <Setting title={t('assist.local.server')} desc={t('assist.local.serverDesc')}>
        <Select<string>
          aria-label={t('assist.local.server')}
          value={server?.id ?? 'custom'}
          style={{ width: 250 }}
          onChange={(id) => {
            const preset = LOCAL_SERVERS.find((s) => s.id === id);
            if (!preset) return;
            switched.current = true;
            set({ aiLocalUrl: preset.url });
          }}
          options={[
            ...LOCAL_SERVERS.map((s) => ({ value: s.id, label: s.name, hint: s.url })),
            // Adresse saisie à la main : choisie en tapant l'adresse, pas dans la liste.
            { value: 'custom', label: t('assist.local.custom'), disabled: true },
          ]}
        />
      </Setting>
      <div className="setting column">
        <div>
          <div>{t('assist.local.url')}</div>
          <div className="desc">
            {check.kind === 'checking' ? (
              t('assist.local.checking')
            ) : check.kind === 'ok' ? (
              <span className="ai-badge ok">
                <Check size={11} /> {t('assist.local.reachable', { count: check.models.length })}
              </span>
            ) : (
              <span className="ai-local-error">
                <CircleAlert size={12} /> {check.message}
              </span>
            )}
          </div>
        </div>
        <form
          className="ai-input-row"
          onSubmit={(e) => {
            e.preventDefault();
            void run(url, true);
          }}
        >
          <label className="ai-input">
            <Link2 size={14} />
            <input
              className="input mono"
              value={url}
              spellCheck={false}
              autoComplete="off"
              placeholder={LOCAL_SERVERS[0].url}
              aria-label={t('assist.local.url')}
              onChange={(e) => set({ aiLocalUrl: e.target.value })}
            />
          </label>
          <button type="submit" className="btn" disabled={check.kind === 'checking'}>
            {check.kind === 'checking' ? spinner : <PlugZap size={14} />} {t('assist.local.test')}
          </button>
        </form>
        {server && (
          <div className="ai-key-actions">
            <button
              type="button"
              className="btn ghost small"
              onClick={() => void openPage(server.site)}
            >
              <ExternalLink size={13} /> {t('assist.local.download', { name: server.name })}
            </button>
          </div>
        )}
      </div>
      <Setting
        title={t('assist.model')}
        desc={
          unknownModel
            ? t('assist.local.unknownModel')
            : check.kind === 'ok' && !models.length
              ? t('assist.local.noModels')
              : t('assist.local.modelDesc')
        }
      >
        <Combobox
          className="mono"
          style={MODEL_INPUT}
          value={model}
          suggestions={models}
          placeholder={t('assist.local.modelPlaceholder')}
          aria-label={t('assist.model')}
          onChange={(value) => setModel(value.trim())}
        />
      </Setting>
      <p className="hint ai-note">{t('assist.local.note')}</p>
    </>
  );
}

/**
 * Point d'accès compatible OpenAI (Azure OpenAI, Mistral, OpenRouter, passerelle
 * d'entreprise…), repris de Kodama : adresse, clé personnelle (au trousseau, comme les
 * autres) et modèle, choisi parmi ceux qu'il propose.
 */
function CompatibleSettings() {
  const t = useT();
  const url = useSettings((s) => s.aiCompatibleUrl);
  const model = useSettings((s) => s.aiModels.compatible ?? '');
  const set = useSettings((s) => s.set);
  const status = useAssist((s) => s.status);
  const load = useAssist((s) => s.load);
  const [key, setKey] = useState('');
  const [busy, setBusy] = useState<'save' | 'test' | 'remove' | null>(null);
  const [models, setModels] = useState<string[] | null>(null);

  useEffect(() => {
    void load();
  }, [load]);

  const saved = hasKey(status, 'compatible');
  const typed = key.trim();
  const setModel = (compatible: string) =>
    set({ aiModels: { ...useSettings.getState().aiModels, compatible } });

  const run = async (kind: 'save' | 'test' | 'remove', action: () => Promise<string>) => {
    setBusy(kind);
    try {
      flash(await action());
    } catch (error) {
      failed(error);
    } finally {
      setBusy(null);
      void load();
    }
  };
  const save = () =>
    run('save', async () => {
      await backend.setAiKey('compatible', typed);
      setKey('');
      return t('assist.saved');
    });
  // Test : la liste des modèles (adresse joignable, clé acceptée), avec la clé saisie ou,
  // à défaut, celle du trousseau.
  const test = () =>
    run('test', async () => {
      const list = await backend.aiLocalModels(url, 'compatible', typed || null);
      setModels(list);
      if (list[0] && !useSettings.getState().aiModels.compatible?.trim()) setModel(list[0]);
      return t('assist.compatible.connected', { count: list.length });
    });
  const remove = () =>
    run('remove', async () => {
      await backend.setAiKey('compatible', null);
      return t('assist.removed');
    });

  return (
    <>
      <div className="setting column">
        <div>
          <div>{t('assist.local.url')}</div>
          <div className="desc">{t('assist.compatible.urlDesc')}</div>
          <div className="desc faint">
            {t('assist.compatible.examples', { list: COMPATIBLE_EXAMPLES.join(' · ') })}
          </div>
        </div>
        <label className="ai-input">
          <Link2 size={14} />
          <input
            className="input mono"
            value={url}
            spellCheck={false}
            autoComplete="off"
            placeholder={COMPATIBLE_EXAMPLES[0]}
            aria-label={t('assist.local.url')}
            onChange={(e) => set({ aiCompatibleUrl: e.target.value })}
          />
        </label>
      </div>
      <div className="setting column">
        <div>
          <div>{t('assist.key')}</div>
          <div className="desc">
            {saved ? (
              <span className="ai-badge ok">
                <Check size={11} /> {t('assist.keySaved')}
              </span>
            ) : (
              t('assist.keyDesc')
            )}
          </div>
        </div>
        <form
          className="ai-input-row"
          onSubmit={(e) => {
            e.preventDefault();
            if (typed) void save();
          }}
        >
          <label className="ai-input">
            <KeyRound size={14} />
            <input
              className="input mono"
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={key}
              placeholder="sk-…"
              aria-label={t('assist.key')}
              onChange={(e) => setKey(e.target.value)}
            />
          </label>
          <button type="submit" className="btn primary" disabled={!typed || !!busy}>
            {busy === 'save' ? spinner : <Check size={14} />} {t('assist.save')}
          </button>
          <button
            type="button"
            className="btn"
            disabled={!url.trim() || (!typed && !saved) || !!busy}
            onClick={() => void test()}
          >
            {busy === 'test' ? spinner : <PlugZap size={14} />} {t('assist.local.test')}
          </button>
        </form>
        {saved && (
          <div className="ai-key-actions">
            <button
              type="button"
              className="btn ghost small danger-text"
              disabled={!!busy}
              onClick={() => void remove()}
            >
              {busy === 'remove' ? spinner : <Trash2 size={13} />} {t('assist.remove')}
            </button>
          </div>
        )}
      </div>
      <Setting title={t('assist.model')} desc={t('assist.compatible.modelDesc')}>
        <Combobox
          className="mono"
          style={MODEL_INPUT}
          value={model}
          suggestions={models ?? []}
          placeholder={t('assist.local.modelPlaceholder')}
          aria-label={t('assist.model')}
          onChange={(value) => setModel(value.trim())}
        />
      </Setting>
      <p className="hint ai-note">{t('assist.compatible.note')}</p>
    </>
  );
}
