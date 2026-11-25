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

/** Hôte d'une URL (avec son port, sans identifiants), pour situer une source. */
export function urlHost(url: string) {
  const authority = url.replace(URL_SCHEME, '').split(/[/?#]/)[0];
  return authority.slice(authority.lastIndexOf('@') + 1).toLowerCase();
}

/**
 * Identifiants collés dans l'adresse (`https://moi:secret@hôte/…`) : retirés de l'URL, pour
 * ne jamais les garder dans les récents ni les espaces de travail ; ils rejoignent le
 * trousseau (authentification Basic).
 */
export function splitCredentials(url: string): {
  url: string;
  user: string | null;
  password: string | null;
} {
  const match = /^(https?:\/\/)([^/?#@]*)@/i.exec(url);
  if (!match) return { url, user: null, password: null };
  const [user, password = ''] = match[2].split(':');
  const decode = (s: string) => {
    try {
      return decodeURIComponent(s);
    } catch {
      return s;
    }
  };
  return {
    url: match[1] + url.slice(match[0].length),
    user: decode(user),
    password: decode(password),
  };
}

/** Nom d'hôte de cette machine : le trafic ne quitte pas le poste. */
function isLoopback(hostname: string) {
  const name = hostname.toLowerCase().replace(/^\[|\]$/g, '');
  return (
    name === 'localhost' ||
    name.endsWith('.localhost') ||
    name === '::1' ||
    /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(name)
  );
}

/**
 * Une authentification jointe à cette URL partirait-elle en clair sur le réseau ? Vrai pour
 * `http://`, sauf vers cette machine (`localhost`, `127.x.x.x`, `::1`). Une adresse `http://`
 * illisible compte comme en clair.
 */
export function sendsCredentialsInClear(url: string): boolean {
  if (!/^http:\/\//i.test(url.trim())) return false;
  try {
    return !isLoopback(new URL(url.trim()).hostname);
  } catch {
    return true;
  }
}
