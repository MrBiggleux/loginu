[English](SECURITY.md) · **Français**

# Sécurité

Seule la dernière version publiée de Loginu est maintenue.

## Signaler une vulnérabilité

**N'ouvrez pas d'issue publique.** Utilisez le signalement privé de GitHub : **Security › Report
a vulnerability** dans ce dépôt. Décrivez le problème, la version concernée et, si possible, les
étapes pour le reproduire. Laissez de côté tout ce qui est sensible (logs réels, noms de
machines, jetons).

Les signalements sont lus par l'auteur seul ; la correction est publiée avec une note de version
dès qu'elle est disponible.

## Périmètre

Loginu est une application de bureau : logs, espaces de travail et réglages restent sur
l'ordinateur, mots de passe, jetons et clés d'API dans le trousseau du système. Les signalements
sur ces points sont particulièrement bienvenus :

- un mot de passe, un jeton ou une clé d'API qui sort du trousseau ou du moteur, ou qui part vers
  un autre hôte que celui pour lequel il a été enregistré (logs ouverts par URL) ;
- du contenu de logs envoyé à un fournisseur d'IA au-delà de ce que permettent les réglages, ou
  sans masquage quand il est activé ;
- un fichier lu ou écrit en dehors de ce que l'utilisateur a choisi ;
- la réception réseau (HTTP, UDP, syslog, OTLP) joignable depuis l'extérieur de la machine
  alors qu'elle ne devait écouter qu'en local, ou `loginu-server` qui sert des fichiers ou l'API
  sans son jeton quand il en a un ;
- le compagnon .NET (`loginu-dotnet`, startup hook) qui s'attache à un processus ou le lit sans
  que l'utilisateur l'ait choisi.
