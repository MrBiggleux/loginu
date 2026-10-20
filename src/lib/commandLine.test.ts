import { describe, expect, it } from 'vitest';
import { quoteArg, splitArgs } from './commandLine';

describe('ligne de commande', () => {
  it('sépare les arguments et garde ceux entre guillemets', () => {
    expect(splitArgs('--urls http://localhost:5000  --name "Mon API" ""')).toEqual([
      '--urls',
      'http://localhost:5000',
      '--name',
      'Mon API',
      '',
    ]);
    expect(splitArgs('   ')).toEqual([]);
  });

  it('met entre guillemets les arguments avec espaces', () => {
    expect(quoteArg('C:\\Program Files\\Acme\\Acme.dll')).toBe(
      '"C:\\Program Files\\Acme\\Acme.dll"',
    );
    expect(quoteArg('--console')).toBe('--console');
  });
});
