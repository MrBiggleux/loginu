import { describe, expect, it } from 'vitest';
import { DEFAULT_RULES } from '../lib/presets';
import { migrateSettings } from './settings';

const migrate = (state: unknown, version: number) =>
  migrateSettings(state, version) as unknown as { rules: { id: string }[] };

describe('migration des réglages', () => {
  const errors = DEFAULT_RULES.find((r) => r.id === 'errors')!;

  it('propose une fois les règles intégrées ajoutées depuis', () => {
    const ids = migrate({ rules: [errors] }, 11).rules.map((r) => r.id);
    expect(ids).toEqual(['errors', 'slow-spans', 'http-errors']);
  });

  it('ne rajoute pas une règle déjà présente ou supprimée après coup', () => {
    expect(migrate({ rules: [errors] }, 12).rules.map((r) => r.id)).toEqual(['errors']);
    const kept = migrate({ rules: [errors, { ...errors, id: 'slow-spans' }] }, 11).rules;
    expect(kept.filter((r) => r.id === 'slow-spans')).toHaveLength(1);
  });
});
