import { Sparkles } from 'lucide-react';
import { useLocale } from '../../i18n';
import { helpContent, releaseNotesIn } from '../../help';
import { APP_VERSION, compareVersions, type Release } from '../../lib/releaseNotes';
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
  // Dans la langue de l'interface (anglais à défaut de traduction de la version).
  const releases = releaseNotesIn(language);
  // Une version de développement plus ancienne que le changelog : toutes les notes.
  const shown = releases.filter((r) => compareVersions(r.version, APP_VERSION) <= 0);
  const list = shown.length ? shown : releases;
  if (!list.length) return <p>{text.empty}</p>;

  return (
    <div className="release-notes">
      {text.note && <p className="hint">{text.note}</p>}
      {list.map((release, i) => (
        <ReleaseCard
          key={release.version}
          release={release}
          index={i}
          installed={release.version === APP_VERSION}
          isNew={
            previous !== null &&
            compareVersions(release.version, previous) > 0 &&
            compareVersions(release.version, APP_VERSION) <= 0
          }
        />
      ))}
    </div>
  );
}

/**
 * Carte d'une version : titre, date, sections traduites. Aussi dans la fenêtre d'une mise à
 * jour (`UpdateDialog`), pour les versions à venir.
 */
export function ReleaseCard({
  release,
  index,
  installed = false,
  isNew = false,
}: {
  release: Release;
  /** Rang dans la liste : décale l'animation d'apparition. */
  index: number;
  installed?: boolean;
  isNew?: boolean;
}) {
  const language = useSettings((s) => s.language);
  const { releases: text } = helpContent(language);
  const locale = useLocale();
  const sectionTitle = (title: string) => {
    const emoji = Object.keys(text.sections).find((e) => title.startsWith(e));
    return emoji ? `${emoji} ${text.sections[emoji]}` : title;
  };
  const date = (value: string | null) =>
    value ? new Date(`${value}T12:00:00`).toLocaleDateString(locale, { dateStyle: 'long' }) : '';

  return (
    <section
      className={`release${isNew ? ' new' : ''}`}
      style={{ animationDelay: `${Math.min(index, 6) * 40}ms` }}
    >
      <header>
        <h3>{release.version}</h3>
        {installed && <span className="chip release-installed">{text.installed}</span>}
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
}
