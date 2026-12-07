// 会社（中央区八丁堀二丁目10番）までの通勤経路を、物件ごとに組み立てる。
// 合計 = 家→駅の徒歩（掲載の分数）＋ 乗車・乗り換え（src/data/transit.ts の概算。待ち時間は含めない）＋ 降りた駅→会社の徒歩。
// 降りる駅は会社の近くの駅を全部試し、合計がいちばん短いものを使う。
// 会社の位置は国土地理院の住所検索で求めた値を定数で持つ（外部サービスには問い合わせない）。
import type { Access, Property } from '../data/properties';
import { canonicalStation } from '../data/stations';
import { routeBetween, travelTimesFrom, type Route } from '../data/transit';

export const OFFICE = { label: '会社', place: '八丁堀2丁目', lat: 35.676205, lng: 139.77565 };

export interface OfficeStation {
  station: string;
  /** 出口の名前（表示用） */
  exit: string;
  /** 駅のホームから会社までの徒歩（分） */
  walk: number;
  /** この路線で着いたときだけ使う（出口が路線ごとに離れている駅） */
  lines?: string[];
}

/**
 * 会社の最寄りの駅と、会社までの徒歩（OpenStreetMap の出口からの距離をもとに、ホームから地上に出る分を足した概算）。
 * 八丁堀は、日比谷線のホームは会社に近く、JR京葉線のホームは深くて離れているので、着く路線で分ける。
 */
export const OFFICE_STATIONS: OfficeStation[] = [
  { station: '八丁堀', exit: 'A5出口', walk: 3, lines: ['h'] },
  { station: '八丁堀', exit: '京葉線', walk: 6, lines: ['je'] },
  { station: '宝町', exit: 'A8出口', walk: 5 },
  { station: '茅場町', exit: '1番出口', walk: 7 },
  { station: '京橋', exit: '', walk: 8 },
  { station: '新富町', exit: '', walk: 10 },
  { station: '東京', exit: '八重洲南口', walk: 13, lines: ['jy', 'jc', 'jk', 'jo'] },
];

export interface OfficeCommute {
  /** 家から歩く駅（掲載の交通のうちの 1 つ） */
  access: Access;
  /** 路線網での駅名 */
  home: string;
  route: Route;
  office: OfficeStation;
  /** 家→駅、乗車・乗り換え、駅→会社の合計（分） */
  minutes: number;
}

/** 駅（路線網での駅名）から会社までの分（乗車・乗り換え＋降りた駅から会社までの徒歩）。つながらなければ null。 */
function stationToOffice(home: string): number | null {
  // 会社の近くの駅の側から全駅への時間を、駅ごとに 1 回だけ求めて使い回す（路線網は行きと帰りで同じ時間）
  let best: number | null = null;
  for (const office of OFFICE_STATIONS) {
    const ride = travelTimesFrom(office.station, office.lines).get(home);
    if (ride !== undefined && (best === null || ride + office.walk < best)) best = ride + office.walk;
  }
  return best;
}

/**
 * 物件から会社までの合計（分）。officeCommute(p)?.minutes と同じ値で、経路は組み立てない。
 * 駅ごとの結果を覚えておくので、一覧の並び替えのように多くの物件に使っても軽い。
 */
export function officeMinutes(p: Pick<Property, 'access'>): number | null {
  let best: number | null = null;
  for (const access of p.access) {
    const home = canonicalStation(access.station);
    const ride = home ? stationToOffice(home) : null;
    if (ride !== null && (best === null || access.walk + ride < best)) best = access.walk + ride;
  }
  return best;
}

/** 物件から会社までの、いちばん短い経路。掲載の駅がどれも路線データに無ければ null。 */
export function officeCommute(p: Pick<Property, 'access'>): OfficeCommute | null {
  let best: OfficeCommute | null = null;
  for (const access of p.access) {
    const home = canonicalStation(access.station);
    if (!home) continue;
    for (const office of OFFICE_STATIONS) {
      const route = routeBetween(home, office.station, office.lines);
      if (!route) continue;
      const minutes = access.walk + route.minutes + office.walk;
      if (!best || minutes < best.minutes) best = { access, home, route, office, minutes };
    }
  }
  return best;
}
