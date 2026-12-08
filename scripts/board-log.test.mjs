import { describe, expect, it } from 'vitest';
import { FEATURE_LABEL } from '../src/data/properties';
import { FEATURES, describeChange, newLogLines } from './board-log.mjs';

describe('絞り込み条件の変更のログ', () => {
  it('変わった項目だけを、画面と同じ言葉で書く', () => {
    const before = 'c1=八丁堀~30&ly=2k.2dk&wk=15&f=al';
    const after = 'c1=八丁堀~30&ly=2dk.2ldk&wk=20&f=al.reheat&two=0&so=fresh';
    expect(describeChange(before, after)).toBe(
      '駅徒歩 15分以内 → 20分以内 ／ 二人入居 不可を除く → 指定しない ／ 並び順 おすすめ順 → 新着順 ／ 間取り ＋2LDK −2K ／ こだわり ＋追い焚き機能',
    );
  });

  it('掲載元の絞り込みの変更も書く', () => {
    expect(describeChange('src=droom', 'src=droom.eheya&ns=1&so=office')).toBe(
      'SUUMO に無い部屋 指定しない → だけにする ／ 並び順 おすすめ順 → 会社まで近い順 ／ 掲載元 ＋いい部屋ネット',
    );
    expect(describeChange('src=droom&ns=1', '')).toBe('SUUMO に無い部屋 だけにする → 指定しない ／ 掲載元 −D-ROOM');
  });

  it('記録済みのものは書き足さず、新しい変更だけを前回との差で書く', () => {
    const t = Date.UTC(2026, 10, 30, 15, 0, 0); // 日本時間 12/1 0:00
    const first = newLogLines('', [{ q: 'wk=15', at: t }]);
    expect(first).toEqual(['2026-12-01 00:00:00  最初の記録: 駅徒歩 15分以内', '    wk=15']);

    const log = `${first.join('\n')}\n`;
    const entries = [
      { q: 'wk=15', at: t }, // 記録済み
      { q: 'wk=15&ar=%E6%B1%9F%E6%9D%B1%E5%8C%BA', at: t + 60_000 },
      { q: 'wk=15&ar=江東区', at: t + 60_000 }, // 履歴と「いまの条件」に同じものがある
    ];
    expect(newLogLines(log, entries)).toEqual(['2026-12-01 00:01:00  エリア ＋江東区', '    wk=15&ar=江東区']);
    expect(newLogLines(log, entries.slice(0, 1))).toEqual([]);
  });

  it('こだわり条件の名前はアプリと同じ', () => {
    expect(FEATURES).toEqual(Object.fromEntries(FEATURE_LABEL));
  });
});
