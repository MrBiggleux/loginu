import { describe, expect, it } from 'vitest';
import { canCorrelate, correlationMatch, toggleCorrelation } from './correlation';

const names = ['correlationId', 'traceId'];

describe('colonnes de corrélation', () => {
  it('reconnaît un nom sans casse et les propriétés hiérarchiques', () => {
    expect(correlationMatch('CorrelationId', names)).toBe('correlationId');
    expect(correlationMatch('request:headers:traceid', names)).toBe('traceId');
    expect(correlationMatch('http.traceId', names)).toBe('traceId');
    expect(correlationMatch('mytraceId', names)).toBeNull();
  });

  it('ajoute une colonne, ou retire le nom qui la désigne', () => {
    expect(toggleCorrelation('OrderId', names)).toEqual([...names, 'OrderId']);
    expect(toggleCorrelation('TraceId', names)).toEqual(['correlationId']);
    expect(toggleCorrelation('Properties:correlationId', names)).toEqual(['traceId']);
  });

  it('écarte les colonnes calculées par la vue', () => {
    expect(canCorrelate('@correlation')).toBe(false);
    expect(canCorrelate('RequestId')).toBe(true);
  });
});
