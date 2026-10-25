import { useT } from '../../i18n';
import { AI_PROVIDERS } from '../../lib/assist';
import type { AiService } from '../../lib/types';
import { allowedProvider, useAssist } from '../../store/assist';
import { useSettings } from '../../store/settings';
import { AiProviderMark } from '../AiProviderMark';
import { Select } from '../Select';

/**
 * Choix du fournisseur IA, avec le logo et l'accès de chaque fournisseur (un <select> natif
 * ne peut pas afficher d'image) ; un nouveau fournisseur s'ajoute à `AI_PROVIDERS`. Les
 * fournisseurs refusés par la règle du poste restent visibles, grisés.
 */
export function AiProviderSelect() {
  const t = useT();
  const provider = useSettings((s) => s.aiProvider);
  const policy = useAssist((s) => s.policy);
  return (
    <Select<AiService>
      aria-label={t('assist.provider')}
      value={provider}
      style={{ width: 250 }}
      onChange={(aiProvider) => useSettings.getState().set({ aiProvider })}
      options={AI_PROVIDERS.map((p) => ({
        value: p,
        label: t(`assist.providers.${p}`),
        hint: t(`assist.providerHints.${p}`),
        icon: <AiProviderMark provider={p} size={16} />,
        disabled: !allowedProvider(policy, p),
      }))}
    />
  );
}
