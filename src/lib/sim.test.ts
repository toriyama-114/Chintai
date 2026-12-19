import { expect, it } from 'vitest';
import { dataset } from '../data/dataset';
import { initialCost } from './conditions';
import { CUSTOM_DEFAULTS, SIM_DEFAULTS, SIM_MAX_YEN, customToRoom, parseSim, simulate, type SimRoom } from './sim';

const room: SimRoom = { rent: 150000, fee: 10000, deposit: 150000, keyMoney: 150000 };

it('2年間の合計を、初期費用・家賃・そのほかに分けて求める', () => {
  const r = simulate(room, SIM_DEFAULTS);
  // 敷金 15万 + 礼金 15万 + 仲介手数料 16.5万 + 保証会社 8万 + 火災保険 2万 + 鍵交換 2.2万
  expect(r.groups.initial).toBe(150000 + 150000 + 165000 + 80000 + 20000 + 22000);
  expect(r.groups.rent).toBe(160000 * 24);
  // 保証会社の更新料は、2年のあいだに 1 回
  expect(r.groups.other).toBe(10000);
  expect(r.total).toBe(587000 + 3840000 + 10000);
  expect(r.perMonth).toBe(Math.round(4437000 / 24));
  expect(r.lines.reduce((sum, l) => sum + l.amount, 0)).toBe(r.total);
});

it('契約時の費用は、部屋の詳細の「初期費用の目安」から前家賃を除いたものと同じになる（鍵交換を足さないとき）', () => {
  for (const p of dataset().properties.slice(0, 50)) {
    const r = simulate(p, { ...SIM_DEFAULTS, keyChange: 0 });
    expect(r.groups.initial + p.rent + p.fee).toBe(initialCost(p).total);
  }
});

it('前提を変えると、その分だけ合計が変わる', () => {
  const base = simulate(room, SIM_DEFAULTS).total;
  expect(simulate(room, { ...SIM_DEFAULTS, brokerMonths: 0.5 }).total).toBe(base - 82500);
  expect(simulate(room, { ...SIM_DEFAULTS, brokerMonths: 0 }).total).toBe(base - 165000);
  expect(simulate(room, { ...SIM_DEFAULTS, monthlyOther: 20000 }).total).toBe(base + 480000);
  expect(simulate(room, { ...SIM_DEFAULTS, moving: 100000 }).total).toBe(base + 100000);
  expect(simulate(room, { ...SIM_DEFAULTS, insurance: 0, keyChange: 0 }).total).toBe(base - 42000);
});

it('保証会社を使わないときは、初回利用料も更新料も数えない', () => {
  const r = simulate(room, { ...SIM_DEFAULTS, guaranteeRate: 0 });
  expect(r.total).toBe(simulate(room, SIM_DEFAULTS).total - 80000 - 10000);
  expect(r.groups.other).toBe(0);
});

it('退去時に戻る敷金を見込むと、その分を初期費用から引く', () => {
  const half = simulate(room, { ...SIM_DEFAULTS, depositBack: 50 });
  expect(half.total).toBe(simulate(room, SIM_DEFAULTS).total - 75000);
  expect(half.lines.find((l) => l.amount < 0)).toMatchObject({ group: 'initial', amount: -75000 });
  // 敷金なしの部屋には、戻る敷金の行を出さない
  const none = simulate({ ...room, deposit: 0 }, { ...SIM_DEFAULTS, depositBack: 100 });
  expect(none.lines.some((l) => l.amount < 0)).toBe(false);
});

it('自分で入力した部屋は、敷金・礼金を賃料の月数から求める', () => {
  expect(customToRoom({ on: true, rent: 165000, fee: 8000, depositMonths: 1.5, keyMonths: 0 }))
    .toEqual({ rent: 165000, fee: 8000, deposit: 247500, keyMoney: 0 });
});

it('保存してあった内容が壊れていたら、はじめの値に戻す', () => {
  expect(parseSim(null)).toEqual({ settings: SIM_DEFAULTS, custom: CUSTOM_DEFAULTS });
  expect(parseSim('x')).toEqual({ settings: SIM_DEFAULTS, custom: CUSTOM_DEFAULTS });
  const parsed = parseSim({
    settings: { brokerMonths: 0.5, guaranteeRate: 45, insurance: -1, keyChange: '22000', moving: 1e12, depositBack: 100 },
    custom: { on: true, rent: 180000, depositMonths: 7 },
  });
  expect(parsed.settings).toEqual({ ...SIM_DEFAULTS, brokerMonths: 0.5, moving: SIM_MAX_YEN, depositBack: 100 });
  expect(parsed.custom).toEqual({ ...CUSTOM_DEFAULTS, on: true, rent: 180000 });
});
