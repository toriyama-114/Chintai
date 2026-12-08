// 物件の型と、こだわり条件の定義。物件データの読み込みは dataset.ts。

export const NOW_YEAR = 2026;

export type Layout = '1R' | '1K' | '1DK' | '1LDK' | '2K' | '2DK' | '2LDK' | '3K' | '3DK' | '3LDK' | '4LDK';
export type BuildingType = 'mansion' | 'apartment' | 'house';
export type Source = 'suumo' | 'droom' | 'housemate' | 'hebel' | 'eheya' | 'pitat' | 'rehouse';
export type Structure = 'RC' | 'SRC' | '鉄骨' | '軽量鉄骨' | '木造';

export interface Access {
  /** 路線名（「東急東横線」など） */
  line: string;
  station: string;
  /** 駅までの分数。バス便ならバス＋徒歩の合計 */
  walk: number;
  bus?: boolean;
}

export interface Property {
  id: string;
  /** どこのサイトの物件か */
  source: Source;
  /** 掲載元の物件ページ */
  url?: string;
  /** 間取り図・外観の画像 URL */
  plan?: string | null;
  image?: string | null;
  name: string;
  room: string;
  ward: string;
  address: string;
  /** 最寄り駅が先頭 */
  access: Access[];
  /** 賃料（円） */
  rent: number;
  /** 管理費・共益費（円） */
  fee: number;
  /** 敷金（円） */
  deposit: number;
  /** 礼金（円） */
  keyMoney: number;
  /** 絞り込み用の間取り区分 */
  layout: Layout;
  /** 表示用の間取り（「1SLDK」など） */
  layoutLabel: string;
  /** 専有面積（㎡） */
  area: number;
  /** 築年数（0 = 新築） */
  age: number;
  type: BuildingType;
  /** 構造。分からなければ null */
  structure: string | null;
  floor: number | null;
  floors: number;
  direction: string | null;
  /** 二人入居の可否。まだ確認できていなければ null */
  twoOk: boolean | null;
  /** 当てはまると分かっている、こだわり条件のID */
  features: string[];
  /** 別のサイトの同じ部屋と 1 件にまとめたときの、まとめられた側の ID。古い ID のお気に入りや共有リンクを引けるようにする */
  aliases?: string[];
  /** いま同じ部屋が載っている、ほかのサイト（SUUMO 以外の物件に付く。古いデータには無い） */
  also?: Source[];
  /** 入居できる時期（掲載元に書かれていれば） */
  moveIn?: string | null;
  /** 掲載（実データでは初めて見つけた日）からの日数。分からなければ null */
  daysAgo: number | null;
  /** おすすめ順の基礎点（0〜1） */
  score: number;
}

/** 掲載元の表示名 */
export const SOURCE_LABEL: Record<Source, string> = {
  suumo: 'SUUMO',
  droom: 'D-ROOM',
  housemate: 'ハウスメイト',
  hebel: 'ヘーベルメゾン',
  eheya: 'いい部屋ネット',
  pitat: 'ピタットハウス',
  rehouse: '三井のリハウス',
};

export const TYPE_LABEL: Record<BuildingType, string> = { mansion: 'マンション', apartment: 'アパート', house: '一戸建て' };

export interface FeatureGroup {
  title: string;
  items: [id: string, label: string][];
}

export const FEATURE_GROUPS: FeatureGroup[] = [
  {
    title: '人気の条件',
    items: [
      ['bt', 'バス・トイレ別'],
      ['f2', '2階以上'],
      ['wash', '室内洗濯機置場'],
      ['sink', '独立洗面台'],
      ['al', 'オートロック'],
      ['reheat', '追い焚き機能'],
      ['ac', 'エアコン付き'],
      ['pet', 'ペット相談可'],
      ['park', '駐車場あり'],
    ],
  },
  { title: '位置・向き', items: [['top', '最上階'], ['corner', '角部屋'], ['south', '南向き']] },
  { title: '入居条件', items: [['now', '即入居可'], ['share', 'ルームシェア可'], ['music', '楽器相談可']] },
  {
    title: 'キッチン',
    items: [
      ['stove2', 'コンロ2口以上'],
      ['gas', 'ガスコンロ対応'],
      ['ih', 'IHクッキングヒーター'],
      ['sysk', 'システムキッチン'],
      ['counter', 'カウンターキッチン'],
    ],
  },
  { title: 'バス・トイレ', items: [['washlet', '温水洗浄便座'], ['dryer', '浴室乾燥機']] },
  { title: 'セキュリティ', items: [['monitor', 'TVモニター付きインターホン'], ['camera', '防犯カメラ']] },
  {
    title: '室内設備・収納',
    items: [
      ['floor', 'フローリング'],
      ['wic', 'ウォークインクローゼット'],
      ['heat', '床暖房'],
      ['balcony', 'バルコニー'],
      ['net', 'インターネット無料'],
      ['citygas', '都市ガス'],
    ],
  },
  { title: '共用設備', items: [['box', '宅配ボックス'], ['ev', 'エレベーター'], ['bike', '駐輪場']] },
];

/** 敷金なし・礼金なしは賃料の欄で扱うが、条件としてはこだわり条件と同じ仕組みで持つ */
export const COST_FEATURES: [string, string][] = [['nodep', '敷金なし'], ['nokey', '礼金なし']];

export const FEATURE_LABEL = new Map<string, string>([...FEATURE_GROUPS.flatMap((g) => g.items), ...COST_FEATURES]);
