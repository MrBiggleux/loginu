import { Check } from 'lucide-react';
import { useT, type MessageKey } from '../../i18n';
import { useSystemHighContrast, useThemeKind } from '../../hooks/useTheme';
import { ACCENT_PRESETS } from '../../lib/presets';
import { THEMES, themeFor, type ThemeInfo, type ThemeKind } from '../../lib/themes';
import { useLayout } from '../../store/layout';
import {
  FONT_STACKS,
  useSettings,
  type Density,
  type FontId,
  type Theme,
} from '../../store/settings';
import { Select } from '../Select';
import { Segmented, Setting, Switch } from '../ui';
import { LanguageSelect } from './LanguageSelect';

const POLL_OPTIONS = [250, 500, 1000, 2000, 5000];

export function AppearanceTab() {
  const s = useSettings();
  const t = useT();
  return (
    <>
      <section className="section">
        <h3>{t('settings.language.title')}</h3>
        <Setting title={t('settings.language.label')}>
          <LanguageSelect />
        </Setting>
      </section>

      <section className="section">
        <h3>{t('settings.theme.title')}</h3>
        <Setting title={t('settings.theme.mode')}>
          <Segmented<Theme>
            value={s.theme}
            onChange={(theme) => s.set({ theme })}
            options={[
              { value: 'system', label: t('settings.theme.system') },
              { value: 'light', label: t('settings.theme.light') },
              { value: 'dark', label: t('settings.theme.dark') },
            ]}
          />
        </Setting>
        <ThemeGrid kind="dark" />
        <ThemeGrid kind="light" />
        <SystemContrast />
        <Setting title={t('settings.theme.accent')}>
          <div className="swatches">
            <button
              className={`swatch theme-accent${s.accent ? '' : ' active'}`}
              onClick={() => s.set({ accent: '' })}
              title={t('settings.theme.accentTheme')}
              aria-label={t('settings.theme.accentTheme')}
            />
            {ACCENT_PRESETS.map((color) => (
              <button
                key={color}
                className={`swatch${s.accent === color ? ' active' : ''}`}
                style={{ background: color }}
                onClick={() => s.set({ accent: color })}
                aria-label={color}
              />
            ))}
            <input
              type="color"
              value={s.accent || themeAccent()}
              onChange={(e) => s.set({ accent: e.target.value })}
            />
          </div>
        </Setting>
        <Setting title={t('settings.theme.syntax')} desc={t('settings.theme.syntaxHint')}>
          <Switch
            on={s.syntaxHighlight}
            onChange={(syntaxHighlight) => s.set({ syntaxHighlight })}
          />
        </Setting>
      </section>

      <section className="section">
        <h3>{t('settings.lines.title')}</h3>
        <Setting title={t('settings.lines.density')}>
          <Segmented<Density>
            value={s.density}
            onChange={(density) => s.set({ density })}
            options={[
              { value: 'compact', label: t('settings.lines.compact') },
              { value: 'normal', label: t('settings.lines.normal') },
              { value: 'comfortable', label: t('settings.lines.comfortable') },
            ]}
          />
        </Setting>
        <Setting title={t('settings.lines.font')}>
          <Select<FontId>
            style={{ width: 220 }}
            aria-label={t('settings.lines.font')}
            value={s.fontFamily}
            onChange={(fontFamily) => s.set({ fontFamily })}
            options={(Object.keys(FONT_STACKS) as FontId[]).map((id) => ({
              value: id,
              label: t(`settings.fonts.${id}`),
            }))}
          />
        </Setting>
        <Setting title={t('settings.lines.fontSize')} desc={`${s.fontSize} px`}>
          <input
            type="range"
            min={10}
            max={18}
            value={s.fontSize}
            onChange={(e) => s.set({ fontSize: Number(e.target.value) })}
          />
        </Setting>
        <Setting title={t('settings.lines.zebra')}>
          <Switch on={s.zebra} onChange={(zebra) => s.set({ zebra })} />
        </Setting>
        <Setting title={t('settings.lines.lineNumbers')}>
          <Switch
            on={s.showLineNumbers}
            onChange={(showLineNumbers) => s.set({ showLineNumbers })}
          />
        </Setting>
        <Setting
          title={t('settings.lines.errorBookmarks')}
          desc={t('settings.lines.errorBookmarksHint')}
        >
          <Switch on={s.errorBookmarks} onChange={(errorBookmarks) => s.set({ errorBookmarks })} />
        </Setting>
        <Setting title={t('settings.lines.newestFirst')} desc={t('settings.lines.newestFirstHint')}>
          <Switch on={s.newestFirst} onChange={(newestFirst) => s.set({ newestFirst })} />
        </Setting>
        <Setting title={t('settings.lines.animations')} desc={t('settings.lines.animationsHint')}>
          <Switch
            on={s.animateNewLines}
            onChange={(animateNewLines) => s.set({ animateNewLines })}
          />
        </Setting>
      </section>

      <section className="section">
        <h3>{t('settings.panels.title')}</h3>
        <Setting title={t('settings.panels.layout')} desc={t('settings.panels.layoutHint')}>
          <button className="btn small" onClick={() => useLayout.getState().resetLayout()}>
            {t('settings.panels.reset')}
          </button>
        </Setting>
      </section>

      <section className="section">
        <h3>{t('settings.refresh.title')}</h3>
        <Setting title={t('settings.refresh.label')} desc={t('settings.refresh.hint')}>
          <Select
            aria-label={t('settings.refresh.label')}
            value={String(s.pollInterval)}
            style={{ width: 140 }}
            onChange={(ms) => s.set({ pollInterval: Number(ms) })}
            options={POLL_OPTIONS.map((ms) => ({
              value: String(ms),
              label: ms < 1000 ? `${ms} ms` : `${ms / 1000} s`,
            }))}
          />
        </Setting>
      </section>

      <section className="section">
        <h3>{t('settings.session.title')}</h3>
        <Setting title={t('settings.session.restore')} desc={t('settings.session.restoreHint')}>
          <Switch on={s.restoreSession} onChange={(restoreSession) => s.set({ restoreSession })} />
        </Setting>
      </section>
    </>
  );
}

/**
 * Contraste élevé du système : le thème à contraste élevé de la famille affichée remplace
 * celui choisi tant que le système le demande (réglage d'accessibilité de Windows ou macOS).
 */
function SystemContrast() {
  const t = useT();
  const follow = useSettings((s) => s.followSystemContrast);
  const active = useSystemHighContrast();
  return (
    <Setting
      title={t('settings.theme.systemContrast')}
      desc={
        active && follow
          ? t('settings.theme.systemContrastActive')
          : t('settings.theme.systemContrastHint')
      }
    >
      <Switch
        on={follow}
        label={t('settings.theme.systemContrast')}
        onChange={(followSystemContrast) => useSettings.getState().set({ followSystemContrast })}
      />
    </Setting>
  );
}

/** Accent du thème affiché (pour le sélecteur de couleur, qui veut une valeur). */
function themeAccent() {
  const value = getComputedStyle(document.documentElement).getPropertyValue('--accent').trim();
  return /^#[0-9a-f]{6}$/i.test(value) ? value : ACCENT_PRESETS[0];
}

/**
 * Thèmes d'une famille, en cartes d'aperçu : chaque carte porte la palette (`data-palette`)
 * et dessine une petite fenêtre avec ses vraies couleurs.
 */
function ThemeGrid({ kind }: { kind: ThemeKind }) {
  const s = useSettings();
  const t = useT();
  const chosen = themeFor(kind, kind === 'dark' ? s.darkTheme : s.lightTheme);
  const shown = useThemeKind() === kind;
  const choose = (theme: ThemeInfo) =>
    s.set({
      ...(kind === 'dark' ? { darkTheme: theme.id } : { lightTheme: theme.id }),
      // Un thème de l'autre famille que celle affichée : on passe dans son mode, pour le voir.
      ...(!shown && { theme: kind }),
    });
  return (
    <div className="theme-group">
      <div className="theme-group-head">
        <span>
          {t(kind === 'dark' ? 'settings.theme.darkThemes' : 'settings.theme.lightThemes')}
        </span>
        {s.theme === 'system' && (
          <span className="desc">
            {t(kind === 'dark' ? 'settings.theme.whenDark' : 'settings.theme.whenLight')}
          </span>
        )}
      </div>
      <div className="theme-grid">
        {THEMES.filter((theme) => theme.kind === kind).map((theme) => {
          const active = theme.id === chosen;
          return (
            <button
              key={theme.id}
              className={`theme-card${active ? ' active' : ''}`}
              aria-pressed={active}
              onClick={() => choose(theme)}
            >
              <ThemePreview theme={theme} />
              <span className="theme-name">
                {theme.name ?? t(`settings.theme.palettes.${theme.id}` as MessageKey)}
                {active && shown && (
                  <span className="theme-shown">{t('settings.theme.shown')}</span>
                )}
                {active && <Check size={13} />}
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Mini-fenêtre aux couleurs du thème : barre, lignes de log, pile d'appels colorée. */
function ThemePreview({ theme }: { theme: ThemeInfo }) {
  return (
    <span className="theme-preview" data-kind={theme.kind} data-palette={theme.id} aria-hidden>
      <span className="tp-bar">
        <span className="tp-accent" />
        <span className="tp-line short" />
      </span>
      <span className="tp-row">
        <span className="tp-level error">ERR</span>
        <span className="syn-type">InvalidOperation</span>
      </span>
      <span className="tp-row">
        <span className="tp-level warn">WRN</span>
        <span className="syn-keyword">at </span>
        <span className="syn-method">Load</span>
        <span className="syn-number">(42)</span>
      </span>
      <span className="tp-row">
        <span className="tp-level info">INF</span>
        <span className="syn-key">"user"</span>
        <span className="tp-faint">: </span>
        <span className="syn-string">"ana"</span>
      </span>
    </span>
  );
}
