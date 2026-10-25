import { describe, expect, it } from 'vitest';
import { emptyQuery } from './types';
import {
  dirName,
  mapPaths,
  parseWorkspace,
  relativePath,
  resolvePath,
  shortenPath,
  snapshot,
  workspaceName,
  type TabLike,
} from './workspaceFile';

const tab = (patch: Partial<TabLike> = {}): TabLike => ({
  id: 1,
  sources: [
    { path: '/var/log/app/api.log', profileId: 'log4j', offsetMinutes: 0, folder: null },
    { path: '/var/log/app/rotated/a.log', profileId: 'raw', offsetMinutes: 0, folder: 0 },
  ],
  folders: [
    {
      path: '/var/log/app/rotated',
      pattern: '*.log',
      recursive: false,
      offsetMinutes: 60,
      profileId: null,
    },
  ],
  query: emptyQuery(),
  grouping: null,
  live: true,
  ...patch,
});

describe('espaces de travail', () => {
  it('enregistre les onglets sans les fichiers des dossiers suivis', () => {
    const file = snapshot(
      [tab({ id: 4 }), tab({ id: 7, customTitle: 'API', groupId: 'g', live: false })],
      [
        { id: 'g', name: 'Prod', color: 'blue', collapsed: false },
        { id: 'vide', name: '', color: 'red', collapsed: false },
      ],
      7,
    );
    expect(file.active).toBe(1);
    expect(file.tabs[0].sources.map((s) => s.path)).toEqual(['/var/log/app/api.log']);
    expect(file.tabs[1]).toMatchObject({ title: 'API', groupId: 'g', paused: true });
    expect(file.tabGroups.map((g) => g.id)).toEqual(['g']);
    // Aller-retour par le texte.
    expect(parseWorkspace(JSON.stringify(file))).toEqual(file);
  });

  it('enregistre les signets de l’onglet, s’il en a', () => {
    const bookmark = {
      id: 'b1',
      path: '/var/log/app/api.log',
      line: 42,
      index: 40,
      label: 'Début de la panne',
      note: 'à regarder',
      color: 'red' as const,
      ts: 1_792_395_661_000,
      level: 'ERROR',
      preview: 'Timeout',
      createdAt: 0,
    };
    const file = snapshot([tab({ bookmarks: [bookmark] }), tab({ id: 2 })], [], 1);
    expect(file.tabs[0].bookmarks).toEqual([bookmark]);
    expect(file.tabs[1]).not.toHaveProperty('bookmarks');
    expect(parseWorkspace(JSON.stringify(file)).tabs[0].bookmarks).toEqual([bookmark]);
  });

  it('raccourcit un chemin par le début', () => {
    expect(shortenPath('/var/log')).toBe('/var/log');
    expect(shortenPath('/Users/jane.doe/Repositories/loginu/samples', 30)).toBe(
      '…/Repositories/loginu/samples',
    );
    expect(shortenPath('C:\\Users\\moi\\Documents\\Projets\\api\\logs', 24)).toBe(
      '…\\Projets\\api\\logs',
    );
    expect(shortenPath('/x/un-nom-de-dossier-vraiment-tres-long', 12)).toBe('…t-tres-long');
  });

  it('relit les espaces de travail de Loggy (versions ≤ 0.2)', () => {
    const old = { app: 'loggy', version: 1, tabs: [], tabGroups: [], active: 0 };
    expect(parseWorkspace(JSON.stringify(old)).app).toBe('loginu');
    expect(workspaceName('/ws/équipe.loggy.json')).toBe('équipe');
    expect(workspaceName('C:\\ws\\Équipe.LOGINU.json')).toBe('Équipe');
  });

  it('refuse un fichier qui n’est pas un espace de travail', () => {
    expect(() => parseWorkspace('{"tabs": []}')).toThrow();
    expect(() => parseWorkspace('[1, 2]')).toThrow();
  });

  it('rend les chemins relatifs au fichier, et inversement', () => {
    expect(relativePath('/home/me/ws', '/home/me/ws/logs/a.log')).toBe('logs/a.log');
    expect(relativePath('/home/me/ws', '/var/log/b.log')).toBe('../../../var/log/b.log');
    expect(relativePath('C:\\Projets\\ws', 'c:\\projets\\logs\\a.log')).toBe('../logs/a.log');
    expect(relativePath('C:\\Projets', 'D:\\logs\\a.log')).toBe('D:\\logs\\a.log');
    expect(relativePath('/home', 'demo://app.log')).toBe('demo://app.log');

    expect(resolvePath('/home/me/ws', 'logs/a.log')).toBe('/home/me/ws/logs/a.log');
    expect(resolvePath('/home/me/ws', '../../../var/log/b.log')).toBe('/var/log/b.log');
    expect(resolvePath('C:\\Projets\\ws', '../logs/a.log')).toBe('C:\\Projets\\logs\\a.log');
    expect(resolvePath('\\\\srv\\partage\\ws', 'a.log')).toBe('\\\\srv\\partage\\ws\\a.log');
    expect(resolvePath('/home', 'D:\\x.log')).toBe('D:\\x.log');

    expect(dirName('/home/me/ws/projet.loginu.json')).toBe('/home/me/ws');
    expect(dirName('C:\\ws\\projet.loginu.json')).toBe('C:\\ws');
    expect(dirName('/projet.loginu.json')).toBe('/');

    const file = snapshot([tab()], [], 1);
    const base = '/var/log';
    const shared = mapPaths(file, (p) => relativePath(base, p));
    expect(shared.tabs[0].folders[0].path).toBe('app/rotated');
    expect(mapPaths(shared, (p) => resolvePath(base, p))).toEqual(file);
  });
});
