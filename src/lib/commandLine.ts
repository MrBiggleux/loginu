// Ligne de commande d'une application lancée par Loginu (assistant « Application .NET »).

/** Arguments : séparés par des espaces, groupés par des guillemets (`--name "Mon API"`). */
export const splitArgs = (text: string) =>
  [...text.matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]);

/** Argument affiché dans une commande : entre guillemets s'il contient un espace. */
export const quoteArg = (arg: string) => (/\s/.test(arg) ? `"${arg}"` : arg);
