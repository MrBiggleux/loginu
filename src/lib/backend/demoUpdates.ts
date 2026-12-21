// Mises à jour automatiques de la démonstration et du serveur Loginu : aucune, sauf si
// `loginu-demo-update` est posé dans le stockage local de la démonstration (captures d'écran,
// essais de l'interface). Le changelog simulé suit le format de release-please, pour que la
// fenêtre de mise à jour le découpe comme le vrai.
import { APP_VERSION } from '../releaseNotes';
import type { Backend } from './index';

type UpdateMethods = Pick<
  Backend,
  'appUpdateStatus' | 'appUpdateCheck' | 'appUpdateDownload' | 'appUpdateInstall'
>;

/** Clé du stockage local qui fait annoncer une mise à jour par la démonstration. */
export const DEMO_UPDATE_FLAG = 'loginu-demo-update';

/** Version mineure suivante (0.4.0 → 0.5.0). */
export function nextMinor(version: string): string {
  const [major = 0, minor = 0] = version.split('.').map((n) => Number.parseInt(n, 10) || 0);
  return `${major}.${minor + 1}.0`;
}

/** Date du jour (AAAA-MM-JJ), celle de la release simulée. */
const today = () => new Date().toISOString().slice(0, 10);

const changelog = (version: string) => `# Changelog

## [${version}](https://github.com/MrBiggleux/loginu/compare/v${APP_VERSION}...v${version}) (${today()})


### ✨ New features

* automatic updates from the GitHub releases ([0000000](https://github.com/MrBiggleux/loginu/commit/0000000))
* **timeline:** zoom on a selected period ([0000001](https://github.com/MrBiggleux/loginu/commit/0000001))


### 🐛 Fixes

* **url:** resume a download cut by the server ([0000002](https://github.com/MrBiggleux/loginu/commit/0000002))
`;

const translation = (version: string) => `# Changelog (français)

## ${version}

### ✨ Nouveautés

* mises à jour automatiques depuis les releases GitHub
* **frise:** zoom sur une période sélectionnée

### 🐛 Corrections

* **url:** reprise d'un téléchargement coupé par le serveur
`;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export const demoUpdates: UpdateMethods = {
  appUpdateStatus: async () => ({
    allowed: true,
    policy: { disabled: false },
    currentVersion: APP_VERSION,
  }),
  async appUpdateCheck(language) {
    await wait(400);
    if (!localStorage.getItem(DEMO_UPDATE_FLAG)) return null;
    const version = nextMinor(APP_VERSION);
    return {
      version,
      currentVersion: APP_VERSION,
      date: new Date().toISOString(),
      notes: null,
      changelog: changelog(version),
      translation: language === 'fr' ? translation(version) : null,
    };
  },
  async appUpdateDownload(onProgress) {
    const total = 18 * 1024 * 1024;
    for (let received = 0; received < total; received += 1024 * 1024) {
      onProgress({ received, total });
      await wait(120);
    }
    onProgress({ received: total, total });
  },
  // « Redémarre » la page : la démonstration n'installe rien.
  async appUpdateInstall() {
    await wait(600);
    localStorage.removeItem(DEMO_UPDATE_FLAG);
    window.location.reload();
  },
};

/** Serveur Loginu : il se met à jour par son image Docker ou son archive, jamais d'ici. */
export const noUpdates: UpdateMethods = {
  appUpdateStatus: async () => ({
    allowed: false,
    policy: { disabled: false },
    currentVersion: APP_VERSION,
  }),
  appUpdateCheck: async () => {
    throw { code: 'updateUnavailable' };
  },
  appUpdateDownload: async () => {
    throw { code: 'updateUnavailable' };
  },
  appUpdateInstall: async () => {
    throw { code: 'updateUnavailable' };
  },
};
