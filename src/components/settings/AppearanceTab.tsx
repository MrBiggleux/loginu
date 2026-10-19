import { useT } from '../../i18n';
import { ACCENT_PRESETS } from '../../lib/presets';
import { useLayout } from '../../store/layout';
import {
  FONT_STACKS,
  useSettings,
  type Density,
  type FontId,
  type Theme,
} from '../../store/settings';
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
        <Setting title={t('settings.theme.accent')}>
          <div className="swatches">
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
              value={s.accent}
              onChange={(e) => s.set({ accent: e.target.value })}
            />
          </div>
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
          <select
            className="select"
            value={s.fontFamily}
            onChange={(e) => s.set({ fontFamily: e.target.value as FontId })}
          >
            {(Object.keys(FONT_STACKS) as FontId[]).map((id) => (
              <option key={id} value={id}>
                {t(`settings.fonts.${id}`)}
              </option>
            ))}
          </select>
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
          <button className="btn small" onClick={() => useLayout.getState().reset()}>
            {t('settings.panels.reset')}
          </button>
        </Setting>
      </section>

      <section className="section">
        <h3>{t('settings.refresh.title')}</h3>
        <Setting title={t('settings.refresh.label')} desc={t('settings.refresh.hint')}>
          <select
            className="select"
            value={s.pollInterval}
            onChange={(e) => s.set({ pollInterval: Number(e.target.value) })}
          >
            {POLL_OPTIONS.map((ms) => (
              <option key={ms} value={ms}>
                {ms < 1000 ? `${ms} ms` : `${ms / 1000} s`}
              </option>
            ))}
          </select>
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
