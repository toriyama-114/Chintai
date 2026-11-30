import { describe, expect, it } from 'vitest';
import { STALE_MS, fetchPlan } from './start.mjs';

describe('起動時の取得の判断', () => {
  it('データが無ければ、取得してから起動する', () => {
    expect(fetchPlan(Infinity)).toBe('first');
  });

  it('データが古ければ、先に起動して裏で取得する', () => {
    expect(fetchPlan(STALE_MS + 1)).toBe('background');
  });

  it('データが新しければ取得しない', () => {
    expect(fetchPlan(STALE_MS - 1)).toBe('none');
    expect(fetchPlan(0)).toBe('none');
  });

  it('--no-fetch なら、データが無くても古くても取得しない', () => {
    expect(fetchPlan(Infinity, { noFetch: true })).toBe('none');
    expect(fetchPlan(STALE_MS * 2, { noFetch: true })).toBe('none');
  });
});
