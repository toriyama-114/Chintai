import { FEATURE_LABEL, TYPE_LABEL, type Property } from '../data/properties';
import { accessLabel, annotate, floorLabel, WHO_LABEL, type Conditions } from './conditions';
import type { Detail } from './detail';
import { money, type reviewFavorite } from './favorite-review';

type Market = ReturnType<typeof reviewFavorite>;
// 「地図データ」は、評価のときにサーバーが周辺施設を調べられた項目に付く（scripts/review-api.mjs）。
type Finding = '掲載情報' | '試算' | '要確認' | '条件に注意' | '地図データ';

// 画面での見分け方。「情報あり」は良し悪しの判定ではなく、掲載情報や試算から言えることがある、という意味。
export type ReviewTone = 'warn' | 'check' | 'info';
export const REVIEW_TONES: { tone: ReviewTone; label: string; mark: string }[] = [
  { tone: 'warn', label: '注意', mark: '!' },
  { tone: 'check', label: '要確認', mark: '?' },
  { tone: 'info', label: '情報あり', mark: 'i' },
];
const TONE_BY_FINDING: Record<string, ReviewTone> = { 条件に注意: 'warn', 要確認: 'check', 掲載情報: 'info', 試算: 'info', 地図データ: 'info' };
// 保存済みの評価は古い形式のこともあるので、知らない結果は「要確認」に寄せる。
export const reviewTone = (finding: string): ReviewTone => TONE_BY_FINDING[finding] ?? 'check';

export const REVIEW_GROUPS: { title: string; ids: string[] }[] = [
  { title: '部屋のなか', ids: ['layout', 'climate', 'exposure'] },
  { title: '建物とまわり', ids: ['management', 'facilities', 'route', 'disaster'] },
  { title: '契約とお金', ids: ['lease', 'cost', 'market'] },
];

export interface ReviewTopic {
  id: string;
  title: string;
  finding: Finding;
  comment: string;
  evidence: string[];
  check: string;
}

function marketTopic(p: Property, market: Market): ReviewTopic {
  const base = { id: 'market', title: '家賃の背景と割安さ' };
  if (market.kind === 'insufficient') return {
    ...base, finding: '要確認', comment: `近い条件の募集は${market.count}件。家賃差の判断を保留します。`,
    evidence: [`管理費込み月額 ${money(p.rent + p.fee)}。試作の比較基準は5件以上です。`],
    check: '同じ建物の別室や直近の募集額、割引の適用期間を募集元に確認してください。',
  };
  const difference = market.delta === 0 ? '同額' : `月${money(Math.abs(market.delta))}${market.delta < 0 ? '安い' : '高い'}`;
  const evidence = [
    `管理費込み：この部屋 ${money(p.rent + p.fee)} ／ 中央値 ${money(market.monthlyMedian)}。賃料のみ：この部屋 ${money(p.rent)} ／ 中央値 ${money(market.rentMedian)}。`,
    `比較した募集の範囲は${money(market.min)}〜${money(market.max)}。建物名と住所の組み合わせは${market.buildingGroups}組です。`,
    ...market.clues,
  ];
  if (p.rent < market.rentMedian && market.delta >= 0) evidence.push('賃料のみで見えた割安さは、管理費を含めると消えます。');
  if (market.delta < 0 && !market.clues.length) evidence.push('比較した募集の階数・築年数・向きからは、安さを説明する傾向を確認できませんでした。');
  return { ...base, finding: '試算', comment: `管理費込みで類似募集${market.count}件の中央値と比べて${difference}です。`, evidence,
    check: '募集額の差が、期間限定の割引や契約条件によるものかを確認してください。比較で見えた傾向だけでは貸主の値付け理由は確定できません。' };
}

/** 募集元の備考にある「○○まで 350m」の形の記載を抜き出す。 */
function listedPlaces(notes: string | null | undefined): string[] {
  return (notes ?? '').split(/[／/。\n]/)
    .map((part) => part.trim()).filter((part) => /^.{1,65}まで\s*[\d,]+\s*[mｍ]$/i.test(part)).slice(0, 5);
}

export function evaluateTopics(p: Property, detail: Detail | null, market: Market): ReviewTopic[] {
  const features = new Set([...p.features, ...(detail?.features ?? [])]);
  const labels = (...ids: string[]) => ids.filter((id) => features.has(id)).map((id) => FEATURE_LABEL.get(id) ?? id).join('・');
  const common = labels('box', 'bike', 'al', 'monitor', 'camera', 'ev');
  const equipment = (detail?.equipment ?? '').split(/[、,／/]/).map((word) => word.trim());
  const climate = [labels('ac', 'heat', 'dryer'), ...equipment.filter((item) => ['複層ガラス', '二重サッシ', '24時間換気システム'].includes(item))].filter(Boolean).join('・');
  const facing = detail?.direction ?? p.direction;
  const low = p.type !== 'house' && p.floor !== null && p.floor <= 1;
  const top = p.type !== 'house' && p.floors > 1 && p.floor === p.floors;
  const nearest = p.access[0];
  const places = listedPlaces(detail?.notes);
  const twoOk = detail?.twoOk ?? p.twoOk;
  const consult = /二人入居相談/.test(detail?.conditions ?? '');
  const fixedTerm = /定期借家|定期建物賃貸借/.test(detail?.contract ?? '');
  const monthly = p.rent + p.fee;
  const costs = [
    ['保証会社', detail?.guarantee], ['その他初期費用', detail?.otherInitial], ['その他諸費用', detail?.otherCosts], ['保険', detail?.insurance],
  ].flatMap(([label, value]) => value ? [`${label}：${value}`] : []);
  return [
    { id: 'layout', title: 'ふたりの生活動線と家具配置', finding: '掲載情報',
      comment: /^1[RK]$/.test(p.layoutLabel) ? '居室が一つなので、就寝と仕事の時間が重なる日は家具の置き方が重要です。'
        : `${p.layoutLabel}で、寝る場所と夜に使う水回りをどう分けられるかがポイントです。`,
      evidence: [`${p.layoutLabel}・${p.area}㎡${detail?.layoutDetail ? `。間取り詳細：${detail.layoutDetail}` : ''}。`, ...[labels('sink', 'wic', 'counter')].filter(Boolean)],
      check: '寝室から洗面所までの動線を間取り図でたどり、ベッドを置いても収納扉と通路が使えるか採寸してください。' },
    { id: 'climate', title: '暑さ・寒さ・換気・湿気', finding: '要確認',
      comment: top ? '最上階です。夏の午後に寝室がどの程度暑くなるかを確認したい部屋です。'
        : climate ? '温熱に関わる設備の記載があります。窓の断熱性と換気の効き方は別に確認が必要です。' : '室温や湿気を判断するための窓・断熱・換気の情報が不足しています。',
      evidence: [climate ? `掲載設備：${climate}。` : '断熱性能・室温の実測値は評価用データにありません。', ...(top ? [`${floorLabel(p)}／${p.floors}階建。`] : [])],
      check: '窓のガラスとサッシの仕様、換気口の位置、窓際や収納の結露跡を確認してください。' },
    { id: 'exposure', title: '音・光・視線が部屋に届くか', finding: '要確認',
      comment: low ? `${floorLabel(p)}です。通りや共用通路から寝室の窓がどう見えるかが確認ポイントです。`
        : facing ? `${facing}向きです。隣棟との距離や窓の先の用途で、採光と視線の条件が変わります。` : '寝室の窓や隣室の位置が分からず、生活音と採光は現地での確認が必要です。',
      evidence: [[floorLabel(p), facing && `${facing}向き`, detail?.structure ?? p.structure].filter(Boolean).join('・')],
      check: '眠る時間帯に近い時刻に、寝室で窓を開閉して音を聞き、向かいの建物や搬入口の位置を確認してください。' },
    { id: 'management', title: '共用部・防犯・管理対応', finding: common ? '掲載情報' : '要確認',
      comment: features.has('box') ? '宅配ボックスがあり、不在時の受け取りに使えます。サイズや利用時間は要確認です。'
        : features.has('al') ? 'オートロックの記載があります。帰宅時の駐輪場や玄関まわりの見通しも確認してください。'
        : '共用部分の使い勝手と夜間の故障対応は、設備一覧だけでは判断できません。',
      evidence: [common ? `掲載設備：${common}。` : '管理の頻度や夜間連絡先を示す情報は確認できていません。'],
      check: 'ごみ出しの時間、駐輪場から玄関までの照明、夜間の水漏れの連絡先を管理会社に聞いてください。' },
    { id: 'facilities', title: '周辺施設が必要なときに使えるか', finding: '要確認',
      comment: places.length ? '募集元が周辺施設と距離を掲載しています。帰宅時に利用できるかは営業時間との照合が必要です。'
        : '買い物や通院を必要な曜日・時刻に済ませられるか、掲載情報では判定できません。',
      evidence: places.length ? places : [`掲載エリア：${p.ward}。施設名・営業時間の確認資料はありません。`],
      check: 'ふだんの帰宅時刻に開いている食品店と定休日の代替店、休日の診療科・薬局の受付時間を確認してください。' },
    { id: 'route', title: '日常の経路と移動の負担', finding: nearest ? '掲載情報' : '要確認',
      comment: !nearest ? '駅までの経路を特定できません。' : nearest.bus ? '最寄りの掲載経路はバスを含みます。待ち時間と最終便で帰りやすさが変わります。'
        : `${nearest.station}駅から${accessLabel(nearest)}。普段使う改札からの横断や坂は未確認です。`,
      evidence: p.access.length ? p.access.map((a) => `${a.line}・${a.station}駅 ${accessLabel(a)}`) : ['駅・停留所までの所要時間は未掲載です。'],
      check: '荷物を持つ日の経路を、駅の改札から建物の入口まで歩き、踏切・段差・夜の明るさを確認してください。' },
    { id: 'disaster', title: '災害時の避難と生活継続', finding: '要確認',
      comment: p.floor !== null && p.floor >= 3 ? '上階でも停電・断水時の給水や階段での移動は別に確認が必要です。'
        : '建物地点の浸水想定、耐震性、避難経路は未確認です。',
      evidence: [`掲載住所：${p.address || p.ward}。建物情報：${floorLabel(p)}。`, '災害地図と建物位置の照合や設備の調査は行っていません。'],
      check: '正確な建物位置を自治体の災害地図で照合し、避難先までの経路、停電時の給水・非常階段の利用方法を確認してください。' },
    { id: 'lease', title: '契約と暮らし方の自由度', finding: twoOk === false || fixedTerm ? '条件に注意' : twoOk === null || consult ? '要確認' : '掲載情報',
      comment: twoOk === false ? '掲載条件は二人入居不可です。ふたりでの申し込みには条件が合いません。'
        : fixedTerm ? '定期借家の記載があります。希望する居住年数が契約期間を超える場合は、再契約条件が重要です。'
        : consult ? '二人入居は相談扱いです。申し込み前に同居の条件を確認してください。'
        : twoOk ? '掲載上は二人入居の対象です。同居人の登録条件と契約期間を確認してください。' : '二人入居の可否が未確認です。内見の前に募集元に確認してください。',
      evidence: [`入居条件：${detail?.conditions ?? (twoOk === false ? '二人入居不可' : twoOk ? '二人入居可・相談を含む' : '未確認')}。`, `契約期間：${detail?.contract ?? '未確認'}。`, ...(detail?.notes ? [`募集元の備考：${detail.notes}`] : [])],
      check: features.has('net') ? 'ネット無料の回線方式と個別回線の工事可否、契約満了時の手続きを確認してください。' : '更新・再契約の条件、退去予告の期限、個別回線の工事可否を確認してください。' },
    { id: 'cost', title: '住む期間ごとの実質負担', finding: '試算',
      comment: `賃料・管理費・礼金の小計は、半年で${money(monthly * 6 + p.keyMoney)}、2年で${money(monthly * 24 + p.keyMoney)}です。`,
      evidence: [`月額${money(monthly)} × 居住月数 ＋ 礼金${money(p.keyMoney)}。敷金${money(p.deposit)}は預け入れが必要な現金として別に扱います。`, ...costs],
      check: '保証料・保険・仲介手数料・清掃費・更新料・短期解約違約金・割引は小計に含みません。見積書で各期間の支払総額を確認してください。' },
    marketTopic(p, market),
  ];
}

// ---- AIに渡す情報 ----

const NOTE_LIMIT = 800;
const cut = (text: string) => (text.length > NOTE_LIMIT ? `${text.slice(0, NOTE_LIMIT)}…` : text);

/**
 * AIの採点に使う、この部屋の事実の一覧（1行に1つ）。
 * ルールで作った感想文ではなく、掲載情報とアプリの計算値をそのまま渡す。分からないものは「不明」「未確認」と書き、空欄と区別できるようにする。
 * 通勤先の駅名は送らない（所要時間と上限だけ）。
 */
export function reviewFacts(p: Property, detail: Detail | null, market: Market, c: Conditions, year = new Date().getFullYear()): string[] {
  const features = [...new Set([...p.features, ...(detail?.features ?? [])])].map((id) => FEATURE_LABEL.get(id) ?? id);
  const structure = detail?.structure ?? p.structure;
  const facing = detail?.direction ?? p.direction;
  const twoOk = detail?.twoOk ?? p.twoOk;
  const monthly = p.rent + p.fee;
  const hit = annotate(p, c);
  const commute = ([['A', hit.a, c.commuteA], ['B', hit.b, c.commuteB]] as const).flatMap(([who, minutes, set]) =>
    !set || minutes === null ? [] : [`${WHO_LABEL[who]}の通勤先まで${Number.isFinite(minutes) ? `約${minutes}分` : '所要時間不明'}${set.max != null ? `（上限${set.max}分）` : ''}`]);
  const capped = c.inclFee ? monthly : p.rent;
  const extra = ([['保証会社', detail?.guarantee], ['その他初期費用', detail?.otherInitial], ['その他諸費用', detail?.otherCosts], ['保険', detail?.insurance]] as const)
    .flatMap(([label, value]) => (value ? [`${label}＝${value}`] : []));
  const places = listedPlaces(detail?.notes);
  const lines: (string | false | null | undefined)[] = [
    `建物：${TYPE_LABEL[p.type]}・構造は${structure ?? '不明'}・${p.age === 0 ? '新築' : `築${p.age}年`}（${year - p.age}年ごろ建築）・${p.floors}階建`,
    `部屋：${p.type === 'house' ? '一戸建て' : floorLabel(p)}・向きは${facing ?? '不明'}・${p.layoutLabel}${detail?.layoutDetail ? `（${detail.layoutDetail}）` : ''}・専有面積${p.area}㎡`,
    `所在地：${p.address || p.ward}`,
    `交通：${p.access.length ? p.access.map((a) => `${a.line} ${a.station}駅 ${accessLabel(a)}`).join('／') : '未掲載'}`,
    commute.length ? `ふたりの通勤（アプリの概算）：${commute.join('／')}` : 'ふたりの通勤：通勤先が未設定',
    `費用：賃料${money(p.rent)}・管理費${money(p.fee)}（月額${money(monthly)}）・敷金${money(p.deposit)}・礼金${money(p.keyMoney)}`
      + (p.rent > 0 ? `。敷金と礼金の合計は賃料の${Math.round(((p.deposit + p.keyMoney) / p.rent) * 10) / 10}か月分` : ''),
    `ほかの費用：${extra.length ? extra.join('／') : detail ? '記載なし' : '未確認'}`,
    `期間ごとの小計（賃料・管理費・礼金のみ）：半年${money(monthly * 6 + p.keyMoney)}・2年${money(monthly * 24 + p.keyMoney)}`,
    c.rentMax !== null && `ふたりの家賃の上限：${c.rentMax}万円（${c.inclFee ? '管理費込み' : '賃料のみ'}で判定）。この部屋は${capped > c.rentMax * 10000 ? '上限を超える' : '上限内'}`,
    market.kind === 'compared'
      ? `類似募集との比較：近い条件の募集${market.count}件の中央値は管理費込み${money(market.monthlyMedian)}。この部屋は${money(monthly)}で、差は${market.delta > 0 ? '+' : ''}${Math.round((market.delta / market.monthlyMedian) * 1000) / 10}%。募集の範囲は${money(market.min)}〜${money(market.max)}`
      : `類似募集との比較：近い条件の募集は${market.count}件で、比較の基準（5件以上）に満たない`,
    ...(market.kind === 'compared' ? market.clues.map((clue) => `安さの手がかり：${clue}`) : []),
    `設備・条件（掲載）：${features.length ? features.join('・') : '記載なし'}`,
    detail?.equipment && `設備の詳細（掲載文）：${cut(detail.equipment)}`,
    `二人入居：${twoOk === true ? '可' : twoOk === false ? '不可' : '未確認'}${detail?.conditions ? `。入居条件＝${detail.conditions}` : ''}`,
    `契約：${detail?.contract ?? '未確認'}${detail?.moveIn ?? p.moveIn ? `。入居時期＝${detail?.moveIn ?? p.moveIn}` : ''}${detail?.parking ? `。駐車場＝${detail.parking}` : ''}`,
    // 長く決まっていない部屋かどうかの手がかり。アプリが見つける前から載っていた日数は分からない。
    p.daysAgo !== null && `掲載からの日数：アプリが最初に見つけてから${p.daysAgo}日（それより前から掲載されていた可能性がある）`,
    `周辺施設（掲載）：${places.length ? places.join('／') : '記載なし'}`,
    detail?.notes && `募集元の備考（掲載文）：${cut(detail.notes)}`,
    !detail && '掲載元の詳細ページ：取得できていない（設備・契約条件・備考は一覧に載っている分だけ）',
  ];
  return lines.filter((line): line is string => Boolean(line));
}
