import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { replaceFile } from './fetch-suumo.mjs';
import { STALE_MS, fetchPlan } from './start.mjs';

describe('取得結果の保存', () => {
  it('一時ファイルを保存先に置き換え、一時ファイルは残さない', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'room-save-'));
    try {
      const dest = join(dir, 'properties.json');
      await writeFile(dest, 'old');
      await writeFile(`${dest}.tmp`, 'new');
      await replaceFile(`${dest}.tmp`, dest);
      expect(await readFile(dest, 'utf8')).toBe('new');
      expect(existsSync(`${dest}.tmp`)).toBe(false);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('保存先がまだ無くても置ける', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'room-save-'));
    try {
      const dest = join(dir, 'properties.json');
      await writeFile(`${dest}.tmp`, 'first');
      await replaceFile(`${dest}.tmp`, dest);
      expect(await readFile(dest, 'utf8')).toBe('first');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});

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
