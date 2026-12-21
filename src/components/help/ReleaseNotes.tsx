import { Sparkles } from 'lucide-react';
import { useLocale } from '../../i18n';
import { helpContent, releaseNotesIn } from '../../help';
import { APP_VERSION, compareVersions } from '../../lib/releaseNotes';
import { useOnboarding } from '../../store/onboarding';
import { useSettings } from '../../store/settings';

/**
 * Notes de version de l'aide : une carte par version, la version installée en tête ;
 * celles parues depuis la version précédemment utilisée sont marquées « Nouveau ».
 */
export function ReleaseNotes() {
  const language = useSettings((s) => s.language);
  const { releases: text } = helpContent(language);
  const previous = useOnboarding((s) => s.previousVersion);
  const locale = useLocale();
  // Dans la langue de l'interface (anglais à défaut de traduction de la version).
  const releases = releaseNotesIn(language);
  // Une version de développement plus ancienne que le changelog : toutes les notes.
  const shown = releases.filter((r) => compareVersions(r.version, APP_VERSION) <= 0);
  const list = shown.length ? shown : releases;
  if (!list.length) return <p>{text.empty}</p>;

  const sectionTitle = (title: string) => {
    const emoji = Object.keys(text.sections).find((e) => title.startsWith(e));
    return emoji ? `${emoji} ${text.sections[emoji]}` : title;
  };
  const date = (value: string | null) =>
    value ? new Date(`${value}T12:00:00`).toLocaleDateString(locale, { dateStyle: 'long' }) : '';

  return (
    <div className="release-notes">
      {text.note && <p className="hint">{text.note}</p>}
      {list.map((release, i) => {
        const isNew =
          previous !== null &&
          compareVersions(release.version, previous) > 0 &&
          compareVersions(release.version, APP_VERSION) <= 0;
        return (
          <section
            key={release.version}
            className={`release${isNew ? ' new' : ''}`}
            style={{ animationDelay: `${Math.min(i, 6) * 40}ms` }}
          >
            <header>
              <h3>{release.version}</h3>
              {release.version === APP_VERSION && (
                <span className="chip release-installed">{text.installed}</span>
              )}
              {isNew && (
                <span className="chip release-new">
                  <Sparkles size={11} /> {text.isNew}
                </span>
              )}
              <div className="spacer" />
              <time dateTime={release.date ?? undefined}>{date(release.date)}</time>
            </header>
            {release.untranslated && text.untranslated && (
              <p className="release-untranslated">{text.untranslated}</p>
            )}
            {release.sections.map((section) => (
              <div key={section.title} className="release-section">
                <h4>{sectionTitle(section.title)}</h4>
                <ul>
                  {section.items.map((item, j) => (
                    <li key={j}>{item}</li>
                  ))}
                </ul>
              </div>
            ))}
          </section>
        );
      })}
    </div>
  );
}
