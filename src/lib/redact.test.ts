import { describe, expect, it } from 'vitest';
import { MASK, redact } from './redact';

describe('redact', () => {
  it('masque les mots de passe des chaînes de connexion', () => {
    expect(redact('Server=db;User Id=app;Password=S3cr3t!;Encrypt=true')).toBe(
      `Server=db;User Id=app;Password=${MASK};Encrypt=true`,
    );
    expect(redact('pwd = "a b c" next')).toBe(`pwd = ${MASK} next`);
  });

  it('masque les champs secrets du JSON', () => {
    expect(redact('{"user":"bob","password":"x\\"y","apiKey": "k-123"}')).toBe(
      `{"user":"bob","password":"${MASK}","apiKey": "${MASK}"}`,
    );
  });

  it('masque les jetons et les clés', () => {
    expect(redact('Authorization: Bearer abc.def-123456')).toBe(`Authorization: Bearer ${MASK}`);
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.c2lnbmF0dXJl';
    expect(redact(`token ${jwt} ok`)).toBe(`token ${MASK} ok`);
    expect(redact('key sk-ant-api03-ABCDEFGHIJKLMNOPQRST used')).toBe(`key ${MASK} used`);
    expect(redact('AKIAABCDEFGHIJKLMNOP')).toBe(MASK);
    expect(redact('GET /api?access_token=abc123&page=2')).toBe(
      `GET /api?access_token=${MASK}&page=2`,
    );
  });

  it("masque les identifiants d'une adresse et les e-mails", () => {
    expect(redact('amqp://guest:hunter2@rabbit:5672/')).toBe(`amqp://guest:${MASK}@rabbit:5672/`);
    expect(redact('Mail sent to jane.doe@example.com')).toBe(`Mail sent to ${MASK}@example.com`);
  });

  it('masque les clés privées PEM', () => {
    const pem = '-----BEGIN RSA PRIVATE KEY-----\nMIIE\nabc\n-----END RSA PRIVATE KEY-----';
    expect(redact(`key:\n${pem}\nend`)).toBe(
      `key:\n-----BEGIN PRIVATE KEY-----${MASK}-----END PRIVATE KEY-----\nend`,
    );
  });

  it('garde le reste du texte', () => {
    const line = '2026-10-25 10:02:11 ERROR Connection refused to db:5432 (timeout 30s)';
    expect(redact(line)).toBe(line);
    expect(redact('tokens: 1200 used')).toBe('tokens: 1200 used');
  });
});
