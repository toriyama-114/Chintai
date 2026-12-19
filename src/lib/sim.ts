// 費用シミュレータ: その部屋に 2 年間（24ヶ月）住んだときにかかる費用の概算（「費用」タブ）。
//
// - 契約時の費用の求め方は、部屋の詳細の「初期費用の目安」（lib/conditions.ts の initialCost）に合わせてある。
//   違うのは 2 点。前家賃は 24ヶ月分の家賃に含まれるので、別には数えない。鍵交換費用を足せる。
// - 計算の前提（仲介手数料の月数など）と、自分で入力した部屋は、この端末に保存する（ふたりの端末では共有しない）。
import { useEffect, useState } from 'react';

/** 何ヶ月分を計算するか */
export const SIM_MONTHS = 24;

/** 選べる値 */
export const BROKER_MONTHS = [0, 0.5, 1];
export const GUARANTEE_RATES = [0, 30, 50, 80, 100];
export const DEPOSIT_BACK = [0, 50, 100];
export const DEPOSIT_MONTHS = [0, 0.5, 1, 1.5, 2, 3];

/** 計算の前提（どの部屋にも同じものを当てはめる） */
export interface SimSettings {
  /** 仲介手数料: 賃料の何ヶ月分か（税別。消費税 10% を足して数える） */
  brokerMonths: number;
  /** 保証会社の初回利用料: 総賃料（賃料＋管理費）の何 % か。0 なら保証会社を使わない */
  guaranteeRate: number;
  /** 保証会社の更新料（円／年）。保証会社を使うときだけ数える */
  guaranteeYearly: number;
  /** 火災保険料（円。2 年分） */
  insurance: number;
  /** 鍵交換費用（円） */
  keyChange: number;
  /** 引越し・家具など（円） */
  moving: number;
  /** 月々のほかの費用（円／月。光熱費・ネットなど） */
  monthlyOther: number;
  /** 退去時に戻ると見込む敷金の割合（%） */
  depositBack: number;
}

export const SIM_DEFAULTS: SimSettings = {
  brokerMonths: 1,
  guaranteeRate: 50,
  guaranteeYearly: 10000,
  insurance: 20000,
  keyChange: 22000,
  moving: 0,
  monthlyOther: 0,
  depositBack: 0,
};

/** 計算に使う、部屋の金額（円） */
export interface SimRoom {
  rent: number;
  fee: number;
  deposit: number;
  keyMoney: number;
}

/** 費用のまとまり。initial = 契約時（初期費用）／ rent = 家賃・管理費 ／ other = そのほか */
export type SimGroup = 'initial' | 'rent' | 'other';

export const SIM_GROUP_LABEL: Record<SimGroup, string> = {
  rent: `家賃・管理費（${SIM_MONTHS}ヶ月分）`,
  initial: '初期費用',
  other: 'そのほか',
};

export interface SimLine {
  group: SimGroup;
  label: string;
  /** 円。戻ってくるお金（敷金の返還）はマイナス */
  amount: number;
}

export interface SimResult {
  lines: SimLine[];
  /** まとまりごとの小計（円） */
  groups: Record<SimGroup, number>;
  /** 2 年間の合計（円） */
  total: number;
  /** 1ヶ月あたり（合計 ÷ 24。円） */
  perMonth: number;
}

/** 保証会社の更新料を払う回数（1 年ごと。2 年ちょうどで出るなら、1 年目の終わりの 1 回） */
const GUARANTEE_RENEWALS = Math.ceil(SIM_MONTHS / 12) - 1;

export function simulate(room: SimRoom, s: SimSettings): SimResult {
  const monthly = room.rent + room.fee;
  const back = Math.round((room.deposit * s.depositBack) / 100);
  const lines: SimLine[] = [
    { group: 'initial', label: '敷金', amount: room.deposit },
    { group: 'initial', label: '礼金', amount: room.keyMoney },
    {
      group: 'initial',
      label: s.brokerMonths ? `仲介手数料（賃料${s.brokerMonths}ヶ月分＋税）` : '仲介手数料',
      amount: Math.round(room.rent * s.brokerMonths * 1.1),
    },
    {
      group: 'initial',
      label: s.guaranteeRate ? `保証会社の初回利用料（総賃料の${s.guaranteeRate}%）` : '保証会社の初回利用料',
      amount: Math.round((monthly * s.guaranteeRate) / 100 / 100) * 100,
    },
    { group: 'initial', label: '火災保険料（2年分）', amount: s.insurance },
    { group: 'initial', label: '鍵交換費用', amount: s.keyChange },
    ...(back > 0 ? [{ group: 'initial' as const, label: `退去時に戻る敷金（見込み・${s.depositBack}%）`, amount: -back }] : []),
    { group: 'rent', label: `賃料（${SIM_MONTHS}ヶ月分）`, amount: room.rent * SIM_MONTHS },
    { group: 'rent', label: `管理費・共益費（${SIM_MONTHS}ヶ月分）`, amount: room.fee * SIM_MONTHS },
    {
      group: 'other',
      label: `保証会社の更新料（${GUARANTEE_RENEWALS}回）`,
      amount: s.guaranteeRate ? s.guaranteeYearly * GUARANTEE_RENEWALS : 0,
    },
    { group: 'other', label: `月々のほかの費用（${SIM_MONTHS}ヶ月分）`, amount: s.monthlyOther * SIM_MONTHS },
    { group: 'other', label: '引越し・家具など', amount: s.moving },
  ];
  const groups: Record<SimGroup, number> = { initial: 0, rent: 0, other: 0 };
  for (const line of lines) groups[line.group] += line.amount;
  const total = groups.initial + groups.rent + groups.other;
  return { lines, groups, total, perMonth: Math.round(total / SIM_MONTHS) };
}

// ---- この端末への保存 ----

/** 物件データに無い部屋を、自分で入力して比べるためのもの */
export interface CustomRoom {
  on: boolean;
  rent: number;
  fee: number;
  /** 敷金・礼金は「賃料の何ヶ月分」で入力する */
  depositMonths: number;
  keyMonths: number;
}

export const CUSTOM_DEFAULTS: CustomRoom = { on: false, rent: 150000, fee: 10000, depositMonths: 1, keyMonths: 1 };

export function customToRoom(c: CustomRoom): SimRoom {
  return { rent: c.rent, fee: c.fee, deposit: Math.round(c.rent * c.depositMonths), keyMoney: Math.round(c.rent * c.keyMonths) };
}

export interface SimState {
  settings: SimSettings;
  custom: CustomRoom;
}

/** 入力できる金額の上限（円） */
export const SIM_MAX_YEN = 9_990_000;

const amount = (v: unknown, fallback: number) =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.min(Math.round(v), SIM_MAX_YEN) : fallback;
const oneOf = (v: unknown, allowed: number[], fallback: number) => (typeof v === 'number' && allowed.includes(v) ? v : fallback);
const record = (v: unknown): Record<string, unknown> => (v && typeof v === 'object' ? (v as Record<string, unknown>) : {});

/** 保存してあった内容を読む。壊れている値や、選べなくなった値は、はじめの値に戻す */
export function parseSim(raw: unknown): SimState {
  const s = record(record(raw).settings);
  const c = record(record(raw).custom);
  const d = SIM_DEFAULTS;
  return {
    settings: {
      brokerMonths: oneOf(s.brokerMonths, BROKER_MONTHS, d.brokerMonths),
      guaranteeRate: oneOf(s.guaranteeRate, GUARANTEE_RATES, d.guaranteeRate),
      guaranteeYearly: amount(s.guaranteeYearly, d.guaranteeYearly),
      insurance: amount(s.insurance, d.insurance),
      keyChange: amount(s.keyChange, d.keyChange),
      moving: amount(s.moving, d.moving),
      monthlyOther: amount(s.monthlyOther, d.monthlyOther),
      depositBack: oneOf(s.depositBack, DEPOSIT_BACK, d.depositBack),
    },
    custom: {
      on: c.on === true,
      rent: amount(c.rent, CUSTOM_DEFAULTS.rent),
      fee: amount(c.fee, CUSTOM_DEFAULTS.fee),
      depositMonths: oneOf(c.depositMonths, DEPOSIT_MONTHS, CUSTOM_DEFAULTS.depositMonths),
      keyMonths: oneOf(c.keyMonths, DEPOSIT_MONTHS, CUSTOM_DEFAULTS.keyMonths),
    },
  };
}

const SIM_KEY = 'futaribeya:sim';

function loadSim(): SimState {
  try {
    return parseSim(JSON.parse(localStorage.getItem(SIM_KEY) ?? 'null'));
  } catch {
    return parseSim(null);
  }
}

export function useSim() {
  const [state, setState] = useState<SimState>(loadSim);

  useEffect(() => {
    try {
      localStorage.setItem(SIM_KEY, JSON.stringify(state));
    } catch {
      // 保存できなくても、画面を開いているあいだは使えるようにする
    }
  }, [state]);

  return [state, setState] as const;
}
