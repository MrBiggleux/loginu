/**
 * Masquage des secrets avant tout envoi à un modèle d'IA (Réglages › IA, activé par défaut) :
 * mots de passe et jetons écrits `clé=valeur` (chaînes de connexion, JSON, en-têtes), jetons
 * `Bearer`, JWT, identifiants dans une adresse, clés d'API reconnaissables à leur préfixe,
 * clés privées PEM et adresses e-mail (le domaine est gardé). Le modèle voit `••••••`.
 */

export const MASK = '••••••';

/** Noms de champs dont la valeur est secrète (`Password=`, `"api_key":`, `token:`…). */
const SECRET_KEYS =
  '(?:password|passwd|pwd|pass|secret|client[_-]?secret|token|access[_-]?token|refresh[_-]?token|id[_-]?token|api[_-]?key|apikey|access[_-]?key|secret[_-]?key|private[_-]?key|authorization|credentials?|cookie|set-cookie|session[_-]?id|sas|sig|signature)';

const RULES: [RegExp, string | ((...groups: string[]) => string)][] = [
  // Clés privées PEM, en entier.
  [
    /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g,
    `-----BEGIN PRIVATE KEY-----${MASK}-----END PRIVATE KEY-----`,
  ],
  // `Authorization: Bearer …`, `Basic …` (avant les clés : la valeur commence par le schéma).
  [/\b(Bearer|Basic|Digest|Negotiate)\s+[A-Za-z0-9._~+/=-]{8,}/g, `$1 ${MASK}`],
  // JWT (en-tête et charge utile en base64url commençant par `{"`).
  [/\beyJ[\w-]{5,}\.eyJ[\w-]{5,}\.[\w-]*/g, MASK],
  // Identifiants dans une adresse : `scheme://user:mot-de-passe@hôte`.
  [/\b([a-z][a-z0-9+.-]*:\/\/[^\s:/@]+):[^\s@/]+@/gi, `$1:${MASK}@`],
  // JSON et YAML : `"password": "…"`, `password: …`.
  [
    new RegExp(`("${SECRET_KEYS}"\\s*:\\s*)"(?:[^"\\\\]|\\\\.)*"`, 'gi'),
    (_match, key: string) => `${key}"${MASK}"`,
  ],
  // `clé=valeur` (chaînes de connexion, paramètres d'URL, en-têtes, logfmt).
  [
    new RegExp(`(\\b${SECRET_KEYS}\\b["']?\\s*[=:]\\s*)("[^"]*"|'[^']*'|[^\\s;,&"'}\\])]+)`, 'gi'),
    (_match, key: string, value: string) =>
      // Déjà masquée (JSON ci-dessus, jeton `Bearer`) : gardée telle quelle.
      value.replace(/^["']|["']$/g, '') === MASK || /^(Bearer|Basic|Digest|Negotiate)$/i.test(value)
        ? `${key}${value}`
        : `${key}${MASK}`,
  ],
  // Clés reconnaissables à leur préfixe (Anthropic, OpenAI, GitHub, Slack, AWS, Google).
  [
    /\b(?:sk-(?:ant-)?[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9]{20,}|github_pat_\w{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{30,})\b/g,
    MASK,
  ],
  // Adresses e-mail : la personne est masquée, le domaine gardé (utile au diagnostic).
  [/\b[A-Za-z0-9._%+-]+@([A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,})\b/g, `${MASK}@$1`],
];

/** Texte sans ses secrets (voir l'en-tête du module). */
export function redact(text: string): string {
  let out = text;
  for (const [pattern, replacement] of RULES)
    out = out.replace(pattern, replacement as (substring: string, ...args: string[]) => string);
  return out;
}
