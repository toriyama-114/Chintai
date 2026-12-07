import { describe, expect, it } from 'vitest';
import { STATION_COORDS } from '../data/station-coords';
import { ALL_STATIONS } from '../data/stations';
import { dataset } from '../data/dataset';
import { routeBetween, travelTimesFrom, type RouteLeg } from '../data/transit';
import { annotate, DEFAULTS, sortHits } from './conditions';
import { OFFICE, OFFICE_STATIONS, officeCommute, officeMinutes } from './office';

const legMinutes = (legs: RouteLeg[]) => legs.reduce((sum, leg) => sum + leg.minutes, 0);

describe('経路（routeBetween）', () => {
  it('合計が travelTimesFrom と一致し、区間の分数を足すと合計になる', () => {
    for (const [from, to] of [
      ['入谷', '八丁堀'],
      ['赤土小学校前', '八丁堀'],
      ['葛西', '茅場町'],
      ['吉祥寺', '大手町'],
      ['自由が丘', '新富町'],
      ['武蔵小杉', '宝町'],
    ]) {
      const route = routeBetween(from, to)!;
      expect(route.minutes).toBe(travelTimesFrom(from).get(to));
      expect(legMinutes(route.legs)).toBe(route.minutes);
    }
  });

  it('乗り換えなしの区間は、通る駅の並びを 1 つの乗車として返す', () => {
    const route = routeBetween('入谷', '八丁堀')!;
    expect(route.legs).toEqual([
      { kind: 'ride', line: 'h', stations: ['入谷', '上野', '仲御徒町', '秋葉原', '小伝馬町', '人形町', '茅場町', '八丁堀'], minutes: 15 },
    ]);
  });

  it('乗り換え駅と、乗り換えの前後の路線が分かる', () => {
    const route = routeBetween('赤土小学校前', '八丁堀')!;
    const kinds = route.legs.map((leg) => leg.kind);
    expect(kinds[0]).toBe('ride');
    expect(kinds.at(-1)).toBe('ride');
    // 舎人ライナー → 日暮里で JR → 上野などで日比谷線、の 2 回の乗り換え
    const transfers = route.legs.filter((leg) => leg.kind === 'transfer');
    expect(transfers.length).toBe(2);
    expect(transfers[0]).toMatchObject({ at: '日暮里', from: 'nt', through: false, minutes: 5 });
    expect(transfers[1]).toMatchObject({ to: 'h' });
    // 区間はつながっている（乗車の終点が次の乗り換え駅）
    for (let i = 1; i < route.legs.length; i++) {
      const before = route.legs[i - 1];
      const after = route.legs[i];
      if (before.kind === 'ride' && after.kind === 'transfer') expect(after.at).toBe(before.stations.at(-1));
      if (before.kind === 'transfer' && after.kind === 'ride') expect(after.stations[0]).toBe(before.at);
    }
  });

  it('直通運転は乗り換えではなく直通として返す', () => {
    const route = routeBetween('学芸大学', '新宿三丁目')!;
    expect(route.legs.some((leg) => leg.kind === 'transfer' && leg.through && leg.at === '渋谷')).toBe(true);
  });

  it('名前の違う駅への徒歩連絡を区間として返す', () => {
    const route = routeBetween('築地', '月島')!;
    expect(route.legs[0]).toMatchObject({ kind: 'walk', from: '築地', to: '新富町', minutes: 7 });
  });

  it('同じ駅なら区間なし、未知の駅なら null', () => {
    expect(routeBetween('八丁堀', '八丁堀')).toEqual({ from: '八丁堀', to: '八丁堀', minutes: 0, legs: [] });
    expect(routeBetween('どこにもない', '八丁堀')).toBeNull();
    expect(routeBetween('八丁堀', 'どこにもない')).toBeNull();
  });

  it('着く路線を指定すると、その路線で着く経路だけを選ぶ', () => {
    const anyLine = routeBetween('池袋', '東京')!;
    const jr = routeBetween('池袋', '東京', ['jy', 'jc', 'jk', 'jo'])!;
    expect(anyLine.legs.at(-1)).toMatchObject({ kind: 'ride', line: 'm' });
    expect(['jy', 'jc', 'jk', 'jo']).toContain((jr.legs.at(-1) as { line: string }).line);
    expect(routeBetween('池袋', '東京', ['zz'])).toBeNull();
  });
});

describe('会社までの通勤（officeCommute）', () => {
  it('家→駅の徒歩＋乗車＋駅→会社の徒歩で、いちばん短い組み合わせを選ぶ', () => {
    const commute = officeCommute({ access: [{ line: '東京メトロ日比谷線', station: '入谷', walk: 8 }] })!;
    expect(commute.office.station).toBe('八丁堀');
    expect(commute.minutes).toBe(8 + 15 + 3);
    expect(commute.home).toBe('入谷');
  });

  it('複数の駅が使えるときは、合計が短いほうの駅から歩く', () => {
    const commute = officeCommute({
      access: [
        { line: '東京メトロ東西線', station: '葛西', walk: 12 },
        { line: '東京メトロ日比谷線', station: '入谷', walk: 20 },
      ],
    })!;
    expect(commute.access.station).toBe('葛西');
    expect(commute.office.station).toBe('茅場町');
    expect(commute.minutes).toBe(12 + routeBetween('葛西', '茅場町')!.minutes + 7);
  });

  it('掲載の駅名の表記ゆれを直してから引き、路線データに無い駅だけなら null', () => {
    expect(officeCommute({ access: [{ line: 'JR中央線', station: '阿佐ヶ谷', walk: 5 }] })?.home).toBe('阿佐ケ谷');
    expect(officeCommute({ access: [{ line: 'どこかの線', station: 'どこにもない', walk: 5 }] })).toBeNull();
  });

  it('JR京葉線の駅からは京葉線の八丁堀で降り、会社まではホームが深い分だけ長く歩く', () => {
    const commute = officeCommute({ access: [{ line: 'JR京葉線', station: '葛西臨海公園', walk: 20 }] })!;
    expect(commute.office).toMatchObject({ station: '八丁堀', lines: ['je'], walk: 6 });
    expect(commute.route.legs).toEqual([
      { kind: 'ride', line: 'je', stations: ['葛西臨海公園', '新木場', '潮見', '越中島', '八丁堀'], minutes: 10 },
    ]);
    expect(commute.minutes).toBe(20 + 10 + 6);
  });

  it('東京駅の京葉線への乗り換えと、大手町からの徒歩連絡は、離れたホームの分だけ長い', () => {
    const transfer = routeBetween('神田', '潮見')!.legs.find((leg) => leg.kind === 'transfer');
    expect(transfer).toMatchObject({ at: '東京', to: 'je', minutes: 12 });
    // 京葉線のホームを使わない乗り換えは 5 分のまま
    expect(routeBetween('赤土小学校前', '八丁堀')!.legs.filter((leg) => leg.kind === 'transfer').map((leg) => leg.minutes)).toEqual([5, 5]);
    // 大手町から京葉線のホームへは、ほかのホームへの徒歩連絡（9 分）より長い
    expect(routeBetween('大手町', '東京', ['je'])!.minutes).toBeGreaterThan(routeBetween('大手町', '東京', ['jy'])!.minutes);
    expect(routeBetween('大手町', '東京', ['je'])!.minutes).toBeGreaterThanOrEqual(12);
  });

  it('会社の近くの駅に住んでいれば、乗車なしで歩くだけ', () => {
    const commute = officeCommute({ access: [{ line: '都営浅草線', station: '宝町', walk: 2 }] })!;
    expect(commute.route.legs).toEqual([]);
    expect(commute.minutes).toBe(2 + 5);
  });
});

describe('会社までの合計（officeMinutes）', () => {
  it('行きと帰りで同じ分数になる（小数の足し方で 1 分ずれない）', () => {
    for (const from of ALL_STATIONS) {
      for (const office of OFFICE_STATIONS) {
        expect(travelTimesFrom(office.station, office.lines).get(from), `${from}→${office.station}`).toBe(
          routeBetween(from, office.station, office.lines)?.minutes,
        );
      }
    }
  });

  it('詳細画面の経路（officeCommute）と同じ分数で、分からなければ null', () => {
    const rooms = [
      { access: [{ line: '東京メトロ日比谷線', station: '入谷', walk: 8 }] },
      { access: [{ line: '東京メトロ東西線', station: '葛西', walk: 12 }, { line: '東京メトロ日比谷線', station: '入谷', walk: 20 }] },
      { access: [{ line: 'JR中央線', station: '阿佐ヶ谷', walk: 5 }] },
      { access: [{ line: '都営浅草線', station: '宝町', walk: 2 }] },
      { access: [{ line: 'どこかの線', station: 'どこにもない', walk: 5 }] },
    ];
    for (const room of rooms) expect(officeMinutes(room)).toBe(officeCommute(room)?.minutes ?? null);
  });

  it('「会社まで近い順」は会社までの合計が短い順で、分からない物件は最後', () => {
    const room = (id: string, station: string, walk: number) =>
      annotate({ ...dataset().properties[0], id, access: [{ line: '', station, walk }] }, DEFAULTS);
    const sorted = sortHits([room('far', '葛西', 15), room('unknown', 'どこにもない', 1), room('near', '入谷', 3)], 'office');
    expect(sorted.map((h) => h.p.id)).toEqual(['near', 'far', 'unknown']);
  });
});

describe('駅の位置', () => {
  it('路線データの全駅に位置があり、首都圏の範囲に収まる', () => {
    expect(ALL_STATIONS.filter((s) => !STATION_COORDS[s])).toEqual([]);
    for (const [lat, lng] of Object.values(STATION_COORDS)) {
      expect(lat).toBeGreaterThan(35.4);
      expect(lat).toBeLessThan(35.9);
      expect(lng).toBeGreaterThan(139.3);
      expect(lng).toBeLessThan(140.05);
    }
  });

  it('会社の近くの駅は、会社から 1.2km 以内にある', () => {
    for (const { station } of OFFICE_STATIONS) {
      const [lat, lng] = STATION_COORDS[station];
      const meters = Math.hypot((lng - OFFICE.lng) * Math.cos((OFFICE.lat * Math.PI) / 180) * 111320, (lat - OFFICE.lat) * 110940);
      expect(meters, station).toBeLessThan(1200);
    }
  });
});
