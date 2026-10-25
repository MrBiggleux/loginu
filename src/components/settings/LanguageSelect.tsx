import { LANGUAGES, useT, type Language } from '../../i18n';
import { useSettings } from '../../store/settings';
import { Select } from '../Select';

/** Choix de la langue, avec le drapeau de chaque langue (SVG, rendu identique partout). */
export function LanguageSelect() {
  const t = useT();
  const language = useSettings((s) => s.language);
  return (
    <Select<Language>
      style={{ width: 220 }}
      aria-label={t('settings.language.label')}
      value={language}
      onChange={(value) => useSettings.getState().set({ language: value })}
      options={LANGUAGES.map(({ code, name, flag: Flag }) => ({
        value: code,
        label: name,
        icon: <Flag className="flag" aria-hidden />,
      }))}
    />
  );
}
