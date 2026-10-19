import { describe, expect, it } from 'vitest';
import { BUILTIN_PROFILES, type ParserProfile } from './presets';
import { testProfile } from './profileTest';
import { levelTone, normalizeLevel } from './rules';

const builtin = (id: string) => BUILTIN_PROFILES.find((p) => p.id === id)!;

/** Colonnes extraites d'un exemple (motif, puis colonnes regex). */
function fields(
  profile: ParserProfile,
  sample: string,
): { ok: boolean; [column: string]: string | boolean } {
  const result = testProfile({ ...profile, sample });
  expect(result).not.toBeNull();
  const values: Record<string, string> = Object.fromEntries(result!.fields.map(([k, v]) => [k, v]));
  return { ok: result!.ok, ...values };
}

describe('formats intégrés', () => {
  it('reconnaissent chacun leur propre exemple', () => {
    for (const profile of BUILTIN_PROFILES.filter((p) => p.format === 'regex' && p.pattern)) {
      expect(testProfile(profile)?.ok, profile.id).toBe(true);
    }
  });

  it('découpent les lignes log4net, avec ou sans NDC', () => {
    const log4net = builtin('log4net');
    expect(fields(log4net, log4net.sample)).toMatchObject({
      ok: true,
      timestamp: '2026-10-19 09:41:02,123',
      thread: '12',
      level: 'INFO',
      logger: 'Acme.Orders.OrderService',
      message: 'Commande 4242 créée',
    });
    expect(
      fields(log4net, '2026-10-19 09:41:03,004 [.NET ThreadPool Worker] ERROR Acme.Db - Délai'),
    ).toMatchObject({ thread: '.NET ThreadPool Worker', level: 'ERROR', message: 'Délai' });
    // Le format générique (niveau avant le thread) n'est pas pris pour du log4net.
    expect(fields(log4net, builtin('generic').sample).ok).toBe(false);
    expect(fields(builtin('generic'), log4net.sample).ok).toBe(false);
  });

  it('découpent la console ASP.NET Core : message en retrait, portées, une seule ligne', () => {
    const console = builtin('aspnetcore');
    expect(fields(console, console.sample)).toMatchObject({
      ok: true,
      level: 'info',
      logger: 'Microsoft.Hosting.Lifetime',
      eventId: '14',
      message: 'Now listening on: http://localhost:5000',
    });

    const failure = [
      '2026-10-19 09:41:02.123 fail: Microsoft.AspNetCore.Server.Kestrel[13]',
      '      => SpanId:4d1f, TraceId:9a8b => ConnectionId:0HN1 => RequestPath:/api/orders',
      '      Connection id "0HN1": An unhandled exception was thrown by the application.',
      '      System.InvalidOperationException: Commande introuvable',
      '         at Acme.Orders.OrdersController.Get(Int32 id)',
    ].join('\n');
    const parsed = fields(console, failure);
    expect(parsed).toMatchObject({
      ok: true,
      timestamp: '2026-10-19 09:41:02.123',
      level: 'fail',
      logger: 'Microsoft.AspNetCore.Server.Kestrel',
      eventId: '13',
      scope: 'SpanId:4d1f, TraceId:9a8b => ConnectionId:0HN1 => RequestPath:/api/orders',
    });
    expect(parsed.message).toMatch(/^Connection id "0HN1": An unhandled exception/);
    expect(parsed.message).toMatch(/at Acme\.Orders\.OrdersController\.Get\(Int32 id\)$/);

    expect(
      fields(console, 'warn: Microsoft.AspNetCore.HttpsPolicy[3] Failed to determine the port.'),
    ).toMatchObject({ ok: true, level: 'warn', message: 'Failed to determine the port.' });
    // Une ligne de message en retrait n'est pas un début d'évènement.
    expect(fields(console, '      Now listening on: http://localhost:5000').ok).toBe(false);
  });

  it('découpent le ERRORLOG de SQL Server : erreurs graves en ERROR, le reste en INFO', () => {
    const errorlog = builtin('sqlserver');
    expect(fields(errorlog, errorlog.sample)).toMatchObject({
      ok: true,
      timestamp: '2026-10-19 08:12:44.31',
      process: 'Logon',
      message: 'Error: 18456, Severity: 14, State: 8.',
      level: 'Error',
      errorNumber: '18456',
      severity: '14',
    });
    // Gravité 10 et moins : message d'information (niveau par défaut).
    expect(
      fields(errorlog, '2026-10-19 12:15:30.20 spid58      Error: 50000, Severity: 10, State: 1.'),
    ).toMatchObject({ ok: true, level: '', errorNumber: '50000', severity: '10' });
    expect(
      fields(errorlog, "2026-10-19 08:00:03.45 spid9s      Starting up database 'master'."),
    ).toMatchObject({ process: 'spid9s', level: '', errorNumber: '' });
    expect(errorlog.defaultLevel).toBe('INFO');
  });

  it("ne volent pas l'exemple d'un autre : le premier format qui le reconnaît est le sien", () => {
    const regexProfiles = BUILTIN_PROFILES.filter((p) => p.format === 'regex' && p.pattern);
    for (const profile of regexProfiles) {
      const first = regexProfiles.find((p) => testProfile({ ...p, sample: profile.sample })?.ok);
      expect(first?.id, profile.id).toBe(profile.id);
    }
  });

  it('découpent journalctl -o short-iso et rsyslog', () => {
    const journal = builtin('journalctl-short');
    expect(fields(journal, journal.sample)).toMatchObject({
      ok: true,
      host: 'srv-01',
      process: 'sshd',
      pid: '1234',
      level: '',
    });
    expect(
      fields(journal, '2026-10-19T09:41:03.120455+02:00 srv-01 dotnet[4187]: fail: Acme.Orders[0]'),
    ).toMatchObject({ process: 'dotnet', level: 'fail', message: 'fail: Acme.Orders[0]' });
    expect(fields(journal, '-- Boot 0f3c5a9e --')).toMatchObject({ ok: true, timestamp: '' });
  });

  it('découpent les journaux de serveurs et de frameworks', () => {
    expect(fields(builtin('spring-boot'), builtin('spring-boot').sample)).toMatchObject({
      level: 'WARN',
      pid: '2211',
      application: 'commandes',
      thread: 'nio-8080-exec-3',
      logger: 'c.a.commandes.web.CommandeController',
      message: 'Requête lente',
    });
    // Spring Boot 2 : sans nom d'application, thread complété par des espaces.
    expect(
      fields(
        builtin('spring-boot'),
        '2026-10-19 09:41:05.777  INFO 2211 --- [           main] o.s.b.w.e.t.TomcatWebServer  : Tomcat started',
      ),
    ).toMatchObject({ ok: true, application: '', thread: 'main', message: 'Tomcat started' });
    expect(fields(builtin('nginx-error'), builtin('nginx-error').sample)).toMatchObject({
      timestamp: '2026/10/19 09:41:03',
      level: 'error',
      connection: '21',
    });
    expect(fields(builtin('apache-error'), builtin('apache-error').sample)).toMatchObject({
      module: 'proxy',
      level: 'warn',
      pid: '1410',
      client: '10.0.0.15:52114',
    });
    // Apache 2.2 : ni module ni processus.
    expect(
      fields(builtin('apache-error'), '[Mon Oct 19 09:41:02 2026] [error] [client 10.0.0.1] Oups'),
    ).toMatchObject({ ok: true, level: 'error', client: '10.0.0.1', message: 'Oups' });
    expect(fields(builtin('postgresql'), builtin('postgresql').sample)).toMatchObject({
      pid: '1531',
      user: 'app',
      database: 'boutique',
      level: 'ERROR',
    });
    // DETAIL, HINT, STATEMENT : rattachés à l'évènement précédent (pas des débuts d'évènement).
    expect(
      fields(
        builtin('postgresql'),
        '2026-10-19 09:41:03.502 CEST [1531] app@boutique DETAIL:  Key (id)=(43) already exists.',
      ).ok,
    ).toBe(false);
    expect(fields(builtin('mysql'), builtin('mysql').sample)).toMatchObject({
      level: 'Warning',
      code: 'MY-010068',
      subsystem: 'Server',
    });
    expect(fields(builtin('python'), builtin('python').sample)).toMatchObject({
      logger: 'exporteur.collecte',
      level: 'WARNING',
    });
    expect(fields(builtin('python-basic'), builtin('python-basic').sample)).toMatchObject({
      level: 'WARNING',
      logger: 'purge.fichiers',
    });
    expect(fields(builtin('cbs'), builtin('cbs').sample)).toMatchObject({
      timestamp: '2026-10-19 09:41:05',
      level: 'Error',
      component: 'CBS',
    });
  });

  it('classent les niveaux abrégés de la console .NET', () => {
    expect(levelTone('fail')).toBe('error');
    expect(levelTone('crit')).toBe('error');
    expect(levelTone('dbug')).toBe('debug');
    expect(levelTone('trce')).toBe('trace');
  });

  it('harmonisent les niveaux de tous les formats, comme le moteur', () => {
    const cases: [string, string][] = [
      ['Verbose', 'TRACE'],
      ['dbug', 'DEBUG'],
      ['Information', 'INFO'],
      ['INF', 'INFO'],
      ['warning', 'WARN'],
      ['fail', 'ERROR'],
      ['SEVERE', 'ERROR'],
      ['crit', 'FATAL'],
      ['Critical', 'FATAL'],
      [' W ', 'WARN'],
      ['LOG', 'INFO'],
      ['Note', 'INFO'],
      ['DEBUG3', 'DEBUG'],
      ['trace5', 'TRACE'],
    ];
    for (const [name, level] of cases) expect(normalizeLevel(name), name).toBe(level);
    expect(normalizeLevel('AUDIT')).toBeNull();
  });
});
