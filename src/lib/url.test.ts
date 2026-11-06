import { describe, expect, it } from 'vitest';
import { isUrlPath, normalizeUrl, splitCredentials, urlHost, urlName } from './url';

describe('url', () => {
  it('reconnaît les URL', () => {
    expect(isUrlPath('https://exemple.com/app.log')).toBe(true);
    expect(isUrlPath('HTTP://exemple.com')).toBe(true);
    expect(isUrlPath('stream://api')).toBe(false);
    expect(isUrlPath('C:\\logs\\app.log')).toBe(false);
  });

  it('complète et vérifie une adresse saisie', () => {
    expect(normalizeUrl('  https://exemple.com/app.log ')).toBe('https://exemple.com/app.log');
    expect(normalizeUrl('exemple.com/logs/app.log')).toBe('https://exemple.com/logs/app.log');
    expect(normalizeUrl('localhost:8080/log')).toBe('https://localhost:8080/log');
    expect(normalizeUrl('http://127.0.0.1:5000/logs?jour=1')).toBe(
      'http://127.0.0.1:5000/logs?jour=1',
    );
    expect(normalizeUrl('ftp://exemple.com/app.log')).toBeNull();
    expect(normalizeUrl('file:///var/log/app.log')).toBeNull();
    expect(normalizeUrl('https://')).toBeNull();
    expect(normalizeUrl('une adresse')).toBeNull();
    expect(normalizeUrl('')).toBeNull();
  });

  it('nomme une URL comme le moteur', () => {
    expect(urlName('https://exemple.com/logs/app.log?jour=1#fin')).toBe('app.log');
    expect(urlName('https://exemple.com/')).toBe('exemple.com');
    expect(urlHost('http://hote:8080/logs/app.log')).toBe('hote:8080');
    expect(urlHost('https://moi:secret@Bamboo.Exemple.fr/x.log')).toBe('bamboo.exemple.fr');
  });

  it('retire les identifiants collés dans l’adresse', () => {
    expect(splitCredentials('https://moi:p%40ss@hote/x.log')).toEqual({
      url: 'https://hote/x.log',
      user: 'moi',
      password: 'p@ss',
    });
    expect(splitCredentials('https://moi@hote/x.log')).toEqual({
      url: 'https://hote/x.log',
      user: 'moi',
      password: '',
    });
    expect(splitCredentials('https://hote/x.log?a=b@c')).toEqual({
      url: 'https://hote/x.log?a=b@c',
      user: null,
      password: null,
    });
  });
});
