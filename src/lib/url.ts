/**
 * Logs récupérés par URL (`http://…`, `https://…`) : le moteur télécharge le document et le
 * suit comme un fichier (voir `crates/loginu-core/src/remote.rs`). Fonctions pures, testées.
 */

const URL_SCHEME = /^https?:\/\//i;

/** Le chemin d'une source est-il une URL ? */
export const isUrlPath = (path: string) => URL_SCHEME.test(path);

/**
 * URL saisie, complétée et vérifiée : `https://` ajouté devant une adresse sans protocole
 * (`exemple.com/app.log`). `null` si ce n'est pas une adresse http(s) valide.
 */
export function normalizeUrl(input: string): string | null {
  const text = input.trim();
  if (!text || /\s/.test(text)) return null;
  const withScheme =
    /^[a-z][\w+.-]*:/i.test(text) && !/^[^:/]+:\d/.test(text) ? text : `https://${text}`;
  if (!URL_SCHEME.test(withScheme)) return null;
  try {
    const url = new URL(withScheme);
    return url.hostname ? withScheme : null;
  } catch {
    return null;
  }
}

/** Nom affiché d'une URL : son dernier segment (sans requête), ou son hôte (comme le moteur). */
export function urlName(url: string) {
  const rest = url.replace(URL_SCHEME, '').split(/[?#]/)[0];
  const segments = rest.split('/').filter(Boolean);
  return segments.length > 1 ? segments[segments.length - 1] : (segments[0] ?? url);
}

/** Hôte d'une URL (avec son port), pour situer une source. */
export function urlHost(url: string) {
  return url.replace(URL_SCHEME, '').split(/[/?#]/)[0];
}
