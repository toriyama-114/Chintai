// 物件サイト（SUUMO・D-ROOM・ハウスメイト）の賃貸一覧を取得して public/data/properties.json に保存する。
// どのサイトから取るかは fetch.config.json の sources で決める（既定は ["suumo"]）。
//
//   npm run fetch                       … fetch.config.json の条件で取得
//   npm run fetch -- --max-pages 2      … エリアごとのページ数を一時的に絞る（動作確認用）
//   npm run fetch -- --no-publish       … 取得だけ行い、リモート閲覧用のアップロードはしない
//   npm run fetch -- --only droom       … 指定したサイトだけ取り直す（ほかのサイトの分は前回のデータを残す）
//   npm run fetch -- --scan-only        … 一覧は取り直さず、こだわり条件（設備）の調査だけを進める
//   npm run fetch -- --scan-minutes 120 … 設備の調査にかける時間の目安（分）。超えたら残りは次回に回す
//
// こだわり条件（設備）について:
//   SUUMO の一覧には設備が載っていないので、fetch.config.json の scanFeatures に挙げた設備ごとに
//   「その設備で絞り込んだ一覧」を取り直して、全物件に設備を付ける（scripts/suumo/scan.mjs）。
//   一度調べた設備は次回以降に引き継ぎ、新しく見つかった部屋だけ詳細ページから設備を読む。
//   建物の構造（鉄筋系・鉄骨系・木造）も、同じやり方で全物件に付ける（fetch.config.json で "scanStructure": false にすると調べない）。
//
// 取得したデータは自分たちだけで使うためのもの。public/data/ は .gitignore に入れてあり、
// リポジトリにも公開サイトにも載らない。
import { copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { updateConditionLog } from './board-log.mjs';
import { REMOVED_PATH, localFavoriteBoard, removeEndedFavorites } from './fav-cleanup.mjs';
import { acquireLock } from './lock.mjs';
import { BlockedError, NotFoundError, createClient } from './suumo/client.mjs';
import { AGE_VALUES, AREA_VALUES, BUILDING_CODES, FEATURE_CODES, LAYOUT_CODES, RENT_VALUES, TOKYO_AREAS, WALK_VALUES } from './suumo/codes.mjs';
import { fetchDroom } from './droom/fetch.mjs';
import { fetchEheya } from './eheya/fetch.mjs';
import { fetchHebel } from './hebel/fetch.mjs';
import { fetchHousemate } from './housemate/fetch.mjs';
import { fetchPitat } from './pitat/fetch.mjs';
import { fetchRehouse } from './rehouse/fetch.mjs';
import { parseDetail, parseList } from './suumo/parse.mjs';
import { COMPUTED_FEATURES, STRUCT_SCANS, applyScan, applyStructure, carryOver, keptScans, readListPage, roomKey, sameScope, scanFeature } from './suumo/scan.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG_PATH = resolve(ROOT, 'fetch.config.json');
const EXAMPLE_PATH = resolve(ROOT, 'fetch.config.example.json');
export const DATA_DIR = resolve(ROOT, 'public/data');
export const DATA_PATH = resolve(DATA_DIR, 'properties.json');
export const DETAILS_PATH = resolve(DATA_DIR, 'details.json');
const LOCK_PATH = resolve(DATA_DIR, '.fetch.lock');
/** ほかの取得が動いているとき、終わるのを待つ時間 */
const LOCK_WAIT_MS = 45 * 60 * 1000;
/** 新しく見つかった部屋のうち、1 回の取得で詳細ページを読む件数の上限（既定） */
const DETAILS_PER_RUN = 1000;
/** 毎回の取得で、まだ調べていない設備の調査にかける時間の目安（分・既定） */
const SCAN_MINUTES_PER_RUN = 30;
/** 取得した詳細を保存しておく日数（一覧から消えた物件の分） */
const DETAIL_KEEP_MS = 30 * 24 * 60 * 60 * 1000;
const PAGE_SIZE = 50;
/** 1 エリアあたりのページ数の上限（設定で指定しない場合）。通常は最後のページに達して先に終わる */
const SAFETY_PAGES = 400;

const log = (msg) => console.log(`[fetch] ${msg}`);

async function readJson(path, fallback) {
  try {
    return JSON.parse(await readFile(path, 'utf8'));
  } catch {
    return fallback;
  }
}

/** 候補のうち v 以上で最小の値（上限に使う）。超える場合は null = 上限なし */
const snapUp = (values, v) => (v == null ? null : values.find((x) => x >= v) ?? null);
/** 候補のうち v 以下で最大の値（下限に使う） */
const snapDown = (values, v) => (v == null ? null : [...values].reverse().find((x) => x <= v) ?? null);

function resolveArea(area) {
  if (typeof area === 'string') {
    const sc = TOKYO_AREAS[area];
    if (!sc) throw new Error(`fetch.config.json: エリア「${area}」のコードが分かりません。東京都以外は { "name", "pref", "ta", "sc" } の形で指定してください。`);
    return { name: area, pref: '東京都', ta: '13', sc };
  }
  if (!area?.name || !area?.ta || !area?.sc) throw new Error('fetch.config.json: エリアの指定には name / ta / sc が必要です。');
  return { pref: '', ...area };
}

/** 検索条件 → 一覧ページのパス（並び替えパラメータは robots.txt で禁止されているので付けない） */
export function buildListPath(area, config, page) {
  const q = new URLSearchParams({ ar: area.ar ?? '030', bs: '040', ta: area.ta, sc: area.sc });
  const rentMin = snapDown(RENT_VALUES, config.rentMin);
  const rentMax = snapUp(RENT_VALUES, config.rentMax);
  q.set('cb', rentMin == null ? '0.0' : rentMin.toFixed(1));
  q.set('ct', rentMax == null ? '9999999' : rentMax.toFixed(1));
  q.set('et', String(snapUp(WALK_VALUES, config.walkMax) ?? 9999999));
  q.set('mb', String(snapDown(AREA_VALUES, config.areaMin) ?? 0));
  q.set('mt', String(snapUp(AREA_VALUES, config.areaMax) ?? 9999999));
  q.set('cn', String(snapUp(AGE_VALUES, config.ageMax) ?? 9999999));
  if (config.inclFee) q.append('co', '1');
  for (const layout of config.layouts ?? []) {
    const code = LAYOUT_CODES[layout];
    if (!code) throw new Error(`fetch.config.json: 間取り「${layout}」は指定できません。`);
    q.append('md', code);
  }
  for (const type of config.types ?? []) {
    const code = BUILDING_CODES[type];
    if (!code) throw new Error(`fetch.config.json: 建物種別「${type}」は指定できません。`);
    q.append('ts', code);
  }
  for (const feature of config.features ?? []) {
    const code = FEATURE_CODES[feature];
    if (!code) throw new Error(`fetch.config.json: こだわり条件「${feature}」は指定できません。`);
    q.append('tc', code);
  }
  for (const k of ['shkr1', 'shkr2', 'shkr3', 'shkr4']) q.set(k, '03');
  q.set('fw2', '');
  q.set('pc', String(PAGE_SIZE));
  if (page > 1) q.set('page', String(page));
  return `/jj/chintai/ichiran/FR301FC001/?${q}`;
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--no-publish') args.publish = false;
    else if (argv[i] === '--only') args.only = argv[++i].split(',');
    else if (argv[i] === '--max-pages') args.maxPages = Number(argv[++i]);
    else if (argv[i] === '--areas') args.areas = argv[++i].split(',');
    else if (argv[i] === '--scan-only') args.scanOnly = true;
    else if (argv[i] === '--scan-minutes') args.scanMinutes = Number(argv[++i]);
  }
  return args;
}

export async function loadConfig() {
  if (!existsSync(CONFIG_PATH)) {
    await copyFile(EXAMPLE_PATH, CONFIG_PATH);
    log('fetch.config.json が無かったので、fetch.config.example.json から作成しました。エリアや条件を編集してください。');
  }
  return JSON.parse(await readFile(CONFIG_PATH, 'utf8'));
}

/**
 * 取得した部屋 → アプリが読む物件データ。
 * kept は前回のデータから引き継ぐ設備の情報（scan.mjs の carryOver）。
 * tracking が true なら、設備の分からない新しい部屋に fx: false の印を付ける（あとで詳細ページから読む）。
 */
function toProperty(room, area, config, detail, firstSeen, kept = null, tracking = false) {
  const features = new Set([...(config.features ?? []), ...(kept?.features ?? []), ...(detail?.features ?? [])]);
  const fx = detail ? true : kept ? kept.fx : tracking ? false : undefined;
  if (room.floor != null && room.floor >= 2) features.add('f2');
  if (room.floor != null && room.floors != null && room.floors >= 2 && room.floor === room.floors) features.add('top');
  if (room.deposit === 0) features.add('nodep');
  if (room.keyMoney === 0) features.add('nokey');
  return {
    id: room.id,
    source: 'suumo',
    url: room.url,
    name: room.name,
    room: '',
    ward: area.name,
    address: room.address,
    access: room.access,
    rent: room.rent,
    fee: room.fee,
    deposit: room.deposit,
    keyMoney: room.keyMoney,
    layout: room.layout,
    layoutLabel: room.layoutLabel,
    area: room.area,
    age: room.age ?? 0,
    type: room.type,
    structure: detail?.structure ?? kept?.structure ?? null,
    floor: room.floor,
    floors: room.floors ?? 1,
    direction: detail?.direction ?? null,
    twoOk: detail?.twoOk ?? null,
    features: [...features],
    firstSeen,
    plan: room.plan,
    image: room.image,
    ...(fx === undefined ? {} : { fx }),
  };
}

/**
 * 一時ファイルを本来の場所へ移す。
 * Windows では、起動中のアプリ（開発サーバー）などが保存先を開いていると置き換えを拒否されることがあるので、
 * 少し待ってやり直し、それでも駄目なら中身を書き写す。長時間かけて取得した結果を失わないための処理。
 */
export async function replaceFile(tmp, dest) {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      await rename(tmp, dest);
      return;
    } catch (err) {
      if (!['EPERM', 'EBUSY', 'EACCES'].includes(err?.code)) throw err;
      await new Promise((r) => setTimeout(r, 1000 * (attempt + 1)));
    }
  }
  await copyFile(tmp, dest);
  await rm(tmp, { force: true });
}

/**
 * 詳細ページを読む順番に並べた、設備の分からない部屋（fx: false）。
 * 見つけた日の古い順に読む。一覧の順（エリアの順）のままだと、毎回前のほうのエリアの新着だけで
 * 1 回の上限を使い切り、後ろのエリアの部屋がいつまでも読まれないため。
 * 見つけた日の分からない部屋（初回の取得で見つけた部屋）がいちばん古い。同じ日なら一覧の順。
 */
export function detailQueue(properties) {
  return properties.filter((p) => (p.source ?? 'suumo') === 'suumo' && p.fx === false).sort((a, b) => (a.firstSeen ?? '').localeCompare(b.firstSeen ?? ''));
}

/** 取得元のサイトの名前（ログ用。アプリの src/data/properties.ts の SOURCE_LABEL と同じ） */
const SOURCE_LABELS = { suumo: 'SUUMO', droom: 'D-ROOM', housemate: 'ハウスメイト', hebel: 'ヘーベルメゾン', eheya: 'いい部屋ネット', pitat: 'ピタットハウス', rehouse: '三井のリハウス' };

/** まとめる相手 o にしか無い情報を、掲載 p に足す（設備は合わせ、二人入居の可否・構造・向きは p に無いときだけ） */
const fillFrom = (p, o) => ({
  ...p,
  features: [...new Set([...(p.features ?? []), ...(o.features ?? [])])],
  twoOk: p.twoOk ?? o.twoOk ?? null,
  structure: p.structure ?? o.structure ?? null,
  direction: p.direction ?? o.direction ?? null,
});

/** 別のサイトに載っている同じ部屋を見分けるためのキー（所在地・階・賃料・間取り・面積） */
const crossKey = (p) => [p.address, p.floor, p.rent, p.layout, p.area].join('|');

/**
 * SUUMO 以外のサイト（D-ROOM・ハウスメイト・いい部屋ネット）の部屋 found を、集めた部屋 byId に足す。→ まとめた部屋の数。
 * 同じ部屋（crossKey が同じ）がすでにあれば、そちらを外して found のほうを残す。そのとき、
 * - 外した側の ID を aliases（別名）に入れる（その ID で保存したお気に入りや共有リンクが切れないように）。
 *   前回までに付いた別名（previous）と、外した側がすでに持っていた別名も引き継ぐ。
 * - 今回初めて見つけた部屋なら、「初めて見つけた日」は外した側のものを引き継ぐ
 *   （新着やドラフトに出ている部屋が、まとめたとたんに消えたり出直したりしないように）。
 * - 「いま、ほかのどのサイトにも載っているか」を also に入れる（アプリの「SUUMO に載っていない部屋だけ」で使う）。
 *   別名は相手の掲載が消えても残すので、いまも載っているかは別名からは分からない。
 *   今回取り直していないサイト（stale）の分は相手の一覧が前回のままなので、前回の also を引き継ぐ。
 * - 外した側にしか無い情報（設備・二人入居の可否・構造・向き）を足す。サイトによって設備欄の書き方が違い
 *   （室内洗濯機置場が書かれていない、など）、まとめたとたんに絞り込みから外れないように。
 *   相手のサイトを取り直していない回は、前回まとめたときに足した分を引き継ぐ。
 */
export function mergeDirect(byId, found, { previous = [], firstSeenById = new Map(), stale = new Set() } = {}) {
  // 同じ部屋が SUUMO に複数の会社から載っていることがあるので、キーごとにすべての ID を持つ
  const idsByKey = new Map();
  for (const p of byId.values()) idsByKey.set(crossKey(p), [...(idsByKey.get(crossKey(p)) ?? []), p.id]);
  const previousById = new Map(previous.map((p) => [p.id, p]));
  let merged = 0;
  for (const item of found) {
    const { also: _also, ...rest } = item;
    let p = rest;
    const before = previousById.get(p.id);
    const aliases = new Set([...(before?.aliases ?? []), ...(p.aliases ?? [])]);
    const also = new Set((before?.also ?? []).filter((s) => stale.has(s)));
    // also を持たない古いデータから引き継ぐときは、分からないままにしておく（アプリは別名から推し量る）
    const unknown = Boolean(before) && before.also === undefined && stale.size > 0;
    const gones = (idsByKey.get(crossKey(p)) ?? []).filter((id) => id !== p.id && byId.has(id)).map((id) => byId.get(id));
    if (!gones.length && before && (before.also ?? []).some((s) => stale.has(s))) p = fillFrom(p, before);
    for (const gone of gones) {
      p = fillFrom(p, gone);
      aliases.add(gone.id);
      for (const alias of gone.aliases ?? []) aliases.add(alias);
      also.add(gone.source ?? 'suumo');
      for (const s of gone.also ?? []) also.add(s);
      byId.delete(gone.id);
    }
    if (gones.length) {
      // 今回初めて見つけた部屋なら、外した側のいちばん早い「初めて見つけた日」を引き継ぐ（どれも分からなければ null）
      const dates = gones.map((g) => g.firstSeen).filter(Boolean).sort();
      if (!firstSeenById.has(p.id)) p = { ...p, firstSeen: dates[0] ?? null };
      merged++;
    }
    aliases.delete(p.id);
    also.delete(p.source);
    if (aliases.size) p = { ...p, aliases: [...aliases] };
    byId.set(p.id, unknown && !also.size ? p : { ...p, also: [...also] });
  }
  return merged;
}

export async function fetchAll(options = {}) {
  // 取得が同時に 2 つ走らないようにする（毎朝の自動取得と、手動の取得が重なったときなど）
  const release = await acquireLock(LOCK_PATH, { waitMs: LOCK_WAIT_MS, log });
  try {
    return await fetchAllLocked(options);
  } finally {
    await release();
  }
}

/** 共有ボードの検索条件の変更を conditions.log に書き足し、この取得のログにも出す（失敗しても取得は続ける） */
async function logConditionChanges() {
  try {
    const lines = await updateConditionLog();
    if (!lines?.length) return;
    log(`絞り込み条件の変更 ${lines.length / 2} 件を conditions.log に記録しました:`);
    for (const line of lines) log(`  ${line}`);
  } catch (err) {
    log(`絞り込み条件の変更を記録できませんでした: ${err?.message ?? err}`);
  }
}

async function fetchAllLocked({ maxPages, areas: onlyAreas, publish = true, only, scanOnly = false, scanMinutes } = {}) {
  await logConditionChanges();
  const config = await loadConfig();
  const areas = (onlyAreas ?? config.areas ?? []).map(resolveArea);
  if (!areas.length) throw new Error('fetch.config.json: areas にエリアを 1 つ以上指定してください。');
  // maxPagesPerArea を指定しなければ、各エリアを最後のページまで取得する（暴走防止の上限だけ設ける）
  const pageLimit = maxPages ?? config.maxPagesPerArea ?? SAFETY_PAGES;

  const previous = await readJson(DATA_PATH, null);
  const details = await readJson(DETAILS_PATH, {});
  const previousOf = (source) => (previous?.properties ?? []).filter((p) => (p.source ?? 'suumo') === source);
  const firstSeenById = new Map((previous?.properties ?? []).map((p) => [p.id, p.firstSeen ?? null]));
  const today = new Date().toISOString().slice(0, 10);

  const conditions = {
    rentMin: config.rentMin ?? null,
    rentMax: config.rentMax ?? null,
    inclFee: Boolean(config.inclFee),
    layouts: config.layouts ?? [],
    walkMax: config.walkMax ?? null,
    areaMin: config.areaMin ?? null,
    areaMax: config.areaMax ?? null,
    ageMax: config.ageMax ?? null,
    types: config.types ?? [],
    features: config.features ?? [],
  };
  // 設備の調査結果は、条件とエリアが前回と同じときだけ引き継ぐ
  const keepScan = !maxPages && sameScope(previous, conditions, areas.map((a) => a.name));
  const scanList = (config.scanFeatures ?? []).filter((f) => {
    if (!FEATURE_CODES[f]) throw new Error(`fetch.config.json: scanFeatures の「${f}」は指定できません。`);
    return !COMPUTED_FEATURES.includes(f) && !conditions.features.includes(f);
  });
  // scanFeatures から外した設備は、調べ済みでもアプリの選択肢から外す
  const featureScan = keepScan ? keptScans(previous.featureScan, scanList) : {};
  const droppedScans = keepScan ? Object.keys(previous.featureScan ?? {}).filter((f) => !(f in featureScan)) : [];
  /** 構造ごとの調査を終えた日時（rc / steel / wood / other → ISO 形式）。4 つそろうと、アプリで構造の絞り込みが使える */
  const structureScan = keepScan ? { ...(previous.structureScan ?? {}) } : {};
  const kept = keepScan ? carryOver(previous.properties) : () => null;
  /** 設備や構造を調べ済みなら、新しく見つかった部屋の分も詳細ページから追いかける */
  const tracking = Object.keys(featureScan).length + Object.keys(structureScan).length > 0;
  if (scanOnly && !keepScan) throw new Error('条件かエリアが前回の取得から変わっています。先に npm run fetch を実行してください。');

  const sources = config.sources ?? ['suumo'];
  /** 今回取り直すサイト。--only で絞った場合、それ以外は前回のデータをそのまま残す */
  const run = scanOnly ? [] : only ? sources.filter((x) => only.includes(x)) : sources;
  if (!run.length && !scanOnly) throw new Error(`取得するサイトがありません（sources: ${sources.join(', ')}）。`);

  const byId = new Map();
  // 同じ部屋が別の建物名・別の不動産会社で載ることがあるので、所在地と部屋の条件が同じなら 1 件にまとめる
  const sameRoom = new Set();
  let scope = [];

  if (!run.includes('suumo')) {
    // SUUMO は取り直さない: 前回の分をそのまま使う
    if (sources.includes('suumo')) for (const p of previousOf('suumo')) byId.set(p.id, p);
    scope = previous?.areas ?? [];
  }

  const client = createClient({ delayMs: Math.max(2000, config.delayMs ?? 3000), log });
  for (const area of run.includes('suumo') ? areas : []) {
    let page = 1;
    let total = 0;
    for (; page <= pageLimit; page++) {
      const result = await readListPage({ client, path: buildListPath(area, config, page), pageSize: PAGE_SIZE });
      total = result.total || total;
      for (const room of result.rooms) {
        if (byId.has(room.id)) continue;
        const key = roomKey(room);
        if (sameRoom.has(key)) continue;
        sameRoom.add(key);
        // 前回のデータがあれば「初めて見つけた日」を引き継ぐ。初回は SUUMO の新着マークだけを頼りにする
        const firstSeen = firstSeenById.has(room.id) ? firstSeenById.get(room.id) : previous || room.isNew ? today : null;
        byId.set(room.id, toProperty(room, area, config, details[room.id], firstSeen, kept(room), tracking));
      }
      log(`${area.name} ${page}ページ目: 建物 ${result.buildings} 件（累計 ${byId.size} 部屋 / SUUMO 上の該当 ${total.toLocaleString('ja-JP')} 件）`);
      if (!result.more) break;
    }
    scope.push({ name: area.name, pref: area.pref, pages: Math.min(page, pageLimit), total, truncated: page > pageLimit });
  }

  // ---- SUUMO 以外のサイト（ハウスメイト・D-ROOM・いい部屋ネット）----
  // 同じ部屋が SUUMO にも載っていれば、管理会社のサイト（ハウスメイト・D-ROOM）のほうを残す。
  // 消える側の ID は aliases（別名）として持たせ、その ID で保存したお気に入りや共有リンクが切れないようにする。
  // いい部屋ネットは SUUMO と同じく多くの会社の募集が集まるサイトなので、最後に読んで、ほかのサイトに無い部屋だけを足す
  // （前回までに取り込んだ部屋は、あとから SUUMO に載っても、いい部屋ネットの掲載のまま残す）。
  /** 多くの会社の募集が集まるサイト用: 前回までに取り込んだ部屋の ID と、「ほかのサイトですでに集めた部屋か」 */
  const unlisted = (source) => {
    const listed = new Set([...byId.values()].map(crossKey));
    return { known: new Set(previousOf(source).map((p) => p.id)), isListed: (room) => listed.has(crossKey(room)) };
  };
  /** 駅を指定して取得するサイトの駅（以前の設定名 housemateStations も読む） */
  const stations = config.stations ?? config.housemateStations ?? [];
  const direct = [
    { id: 'housemate', label: 'ハウスメイト', fetch: (firstSeenOf) => fetchHousemate({ config, stations, areas, log, maxPages, firstSeenOf }) },
    { id: 'droom', label: 'D-ROOM', fetch: (firstSeenOf) => fetchDroom({ config, areas, log, maxPages, firstSeenOf }) },
    { id: 'hebel', label: 'ヘーベルメゾン', fetch: (firstSeenOf) => fetchHebel({ config, areas, log, maxPages, firstSeenOf }) },
    // ここから下は多くの会社の募集が集まるサイト。ほかのサイトに無い部屋だけを足す
    { id: 'eheya', label: 'いい部屋ネット', fetch: (firstSeenOf) => fetchEheya({ config, stations, areas, log, maxPages, firstSeenOf, ...unlisted('eheya') }) },
    { id: 'pitat', label: 'ピタットハウス', fetch: (firstSeenOf) => fetchPitat({ config, stations, areas, log, maxPages, firstSeenOf, ...unlisted('pitat') }) },
    { id: 'rehouse', label: '三井のリハウス', fetch: (firstSeenOf) => fetchRehouse({ config, areas, log, maxPages, firstSeenOf, ...unlisted('rehouse') }) },
  ];
  /** 今回取り直していないサイト（一覧が前回のまま）。取得に失敗したサイトも入る */
  const stale = new Set(sources.filter((x) => !run.includes(x)));
  /** 前回のデータにあった部屋の「初めて見つけた日」（部屋の条件から引く。掲載元が変わっても引き継げるように） */
  const firstSeenByKey = new Map((previous?.properties ?? []).map((p) => [crossKey(p), p.firstSeen ?? null]));
  for (const site of scanOnly ? [] : direct.filter((x) => sources.includes(x.id))) {
    const had = previousOf(site.id).length > 0;
    let found = previousOf(site.id);
    if (run.includes(site.id)) {
      try {
        // はじめて取り込む回は、全件が「今日見つけた物件」になってしまうので日付を付けない。
        // 前回は別のサイトの掲載として持っていた部屋（room を渡されたとき）は、その日付を引き継ぐ
        found = await site.fetch((id, room) => {
          if (firstSeenById.has(id)) return firstSeenById.get(id);
          if (room && firstSeenByKey.has(crossKey(room))) return firstSeenByKey.get(crossKey(room));
          return had ? today : null;
        });
      } catch (err) {
        stale.add(site.id);
        log(`${site.label} の取得に失敗しました。前回の ${site.label} のデータ（${found.length} 部屋）をそのまま使います: ${err?.message ?? err}`);
      }
    }
    const merged = mergeDirect(byId, found, { previous: previousOf(site.id), firstSeenById, stale });
    if (merged) log(`ほかのサイトにも載っていた ${merged} 部屋を、${site.label} の掲載にまとめました。`);
  }

  // ---- 新しく見つかった部屋の設備（SUUMO の詳細ページ）----
  // 設備ごとの調査は「その時点で載っていた部屋」にしか効かないので、あとから載った部屋は 1 件ずつ詳細を読む。
  // 詳細からは、二人入居の可否・構造・向きも分かる。
  // 管理会社のサイトとまとめた部屋は、上で byId から外れているので読まない（そちらに詳細がある）。
  if (run.includes('suumo') && !maxPages) {
    const waiting = detailQueue([...byId.values()]);
    const pending = waiting.slice(0, Math.max(0, config.detailsPerRun ?? DETAILS_PER_RUN));
    if (pending.length) {
      log(
        `設備の分からない ${waiting.length.toLocaleString('ja-JP')} 部屋のうち ${pending.length.toLocaleString('ja-JP')} 部屋を、詳細ページから読みます（約 ${Math.ceil((pending.length * 3) / 60)} 分）。`,
      );
      let done = 0;
      try {
        for (const p of pending) {
          try {
            const detail = { ...parseDetail(await client.get(`/chintai/jnc_${p.id.slice(1)}/`)), fetchedAt: new Date().toISOString() };
            details[p.id] = detail;
            p.features = [...new Set([...p.features, ...detail.features])];
            p.twoOk = detail.twoOk ?? p.twoOk;
            p.structure = detail.structure ?? p.structure;
            p.direction = detail.direction ?? p.direction;
            p.fx = true;
          } catch (err) {
            // 募集が終わった部屋はそのままにする（次回の一覧からは消える）
            if (!(err instanceof NotFoundError)) throw err;
          }
          if (++done % 100 === 0) {
            await writeFile(DETAILS_PATH, JSON.stringify(details));
            log(`詳細 ${done} / ${pending.length} 件`);
          }
        }
      } catch (err) {
        log(`詳細ページの取得を途中でやめました（ここまでの分は保存します）: ${err?.message ?? err}`);
      }
    }
    // 一覧から消えて 30 日たった物件の詳細は捨てる
    const now = Date.now();
    for (const [id, d] of Object.entries(details)) {
      if (!byId.has(id) && now - Date.parse(d.fetchedAt ?? 0) > DETAIL_KEEP_MS) delete details[id];
    }
    await mkdir(DATA_DIR, { recursive: true });
    await writeFile(DETAILS_PATH, JSON.stringify(details));
  }

  // 設備の調査だけを進めるときは、前回のデータをそのまま使う
  const all = scanOnly ? previous.properties : [...byId.values()];
  const dataset = {
    source: 'suumo',
    updatedAt: scanOnly ? previous.updatedAt : new Date().toISOString(),
    counts: Object.fromEntries(Object.keys(SOURCE_LABELS).map((s) => [s, all.filter((p) => (p.source ?? 'suumo') === s).length])),
    conditions,
    areas: scanOnly ? previous.areas : scope,
    /** 設備ごとの調査を終えた日時（設備 ID → ISO 形式）。ここにある設備は、アプリで絞り込みに使える */
    featureScan,
    structureScan,
    /** 調べる予定の設備（fetch.config.json の scanFeatures）。アプリが「まだ調べ終わっていない設備がある」ことを知るために持たせる */
    scanFeatures: scanList,
    properties: all,
  };

  const save = async () => {
    await mkdir(DATA_DIR, { recursive: true });
    const tmp = `${DATA_PATH}.tmp`;
    await writeFile(tmp, JSON.stringify(dataset));
    await replaceFile(tmp, DATA_PATH);
  };
  const canPublish = config.publish && publish && !maxPages && !onlyAreas;
  const upload = async () => {
    if (!canPublish) return;
    const { publishData } = await import('./publish-data.mjs');
    try {
      await publishData();
    } catch (err) {
      log(`アップロードに失敗しました（取得したデータは保存済みです）: ${err?.message ?? err}`);
    }
  };

  if (droppedScans.length) log(`調べる対象から外した設備を、選択肢から外します: ${droppedScans.join(', ')}`);
  if (!scanOnly) {
    await save();
    log(`${dataset.properties.length.toLocaleString('ja-JP')} 部屋を保存しました → public/data/properties.json`);
  } else if (droppedScans.length || JSON.stringify(previous.scanFeatures ?? null) !== JSON.stringify(scanList)) {
    // 設備の調査だけを進めるときも、外した分はすぐに反映する
    await save();
    await upload();
  }
  const cut = scope.filter((x) => x.truncated);
  if (cut.length > 0) {
    const names = cut.length <= 5 ? cut.map((x) => x.name).join('・') : `${scope.length} エリア中 ${cut.length} エリア`;
    log(`注意: ${names} は ${pageLimit} ページで打ち切りました。条件を絞るか maxPagesPerArea を増やしてください。`);
  }

  // リモート閲覧用に、暗号化して GitHub に置く（fetch.config.json で "publish": true のとき）
  if (canPublish && !scanOnly) {
    log(`内訳: ${Object.entries(SOURCE_LABELS).map(([s, label]) => `${label} ${dataset.counts[s].toLocaleString('ja-JP')} 部屋`).join(' / ')}`);
    await upload();
  }

  // ---- 掲載が終わったお気に入りを外す（共有ボード）----
  // SUUMO の一覧を最後まで読み直した回だけ行う（データに無い = 一覧から消えた、と言えるのはそのときだけなので）。
  // fetch.config.json で "removeEndedFavorites": false にすると行わない。
  if (!scanOnly && run.includes('suumo') && !maxPages && !onlyAreas && !cut.length && config.removeEndedFavorites !== false) {
    try {
      const board = await localFavoriteBoard();
      if (board) await removeEndedFavorites({ board, properties: dataset.properties, recordPath: REMOVED_PATH, log, delayMs: Math.max(2000, config.delayMs ?? 3000) });
    } catch (err) {
      log(`掲載が終わったお気に入りを外せませんでした（次の取得でもう一度試します）: ${err?.message ?? err}`);
    }
  }

  // ---- こだわり条件（設備）の調査 ----
  // まだ調べていない設備を、時間の目安に収まる分だけ進める。1 つ終わるごとに保存・アップロードするので、
  // 途中で止めても終わった分は残り、アプリではその設備から順に絞り込みに使えるようになる。
  // 建物の構造も同じやり方で調べる（構造で絞り込んだ一覧に出てきた部屋に、その構造を付ける）。構造を先に調べる。
  const todo = [
    ...(config.scanStructure === false ? [] : STRUCT_SCANS.filter((s) => !structureScan[s.id])).map((s) => ({
      label: `構造 ${s.label}`,
      scan: { query: `kz=${s.kz}` },
      apply(hits) {
        // 詳細ページから構造が分かっている部屋が、どの区分に出てきたかをログに残す（区分の対応を確かめられるように）
        const known = {};
        for (const p of dataset.properties) {
          if ((p.source ?? 'suumo') !== 'suumo' || !p.structure) continue;
          if (hits.ids.has(p.id) || hits.keys.has(roomKey(p))) known[p.structure] = (known[p.structure] ?? 0) + 1;
        }
        const breakdown = Object.entries(known).map(([name, n]) => `${name} ${n}`);
        if (breakdown.length) log(`${s.label} に出てきた部屋の、詳細ページでの構造: ${breakdown.join(' / ')}`);
        structureScan[s.id] = new Date().toISOString();
        return applyStructure(dataset.properties, s.label, hits);
      },
    })),
    ...scanList
      .filter((f) => !featureScan[f])
      .map((feature) => ({
        label: `設備 ${feature}`,
        scan: { feature },
        apply(hits) {
          featureScan[feature] = new Date().toISOString();
          return applyScan(dataset.properties, feature, hits);
        },
      })),
  ];
  const minutes = scanMinutes ?? (scanOnly ? Infinity : config.scanMinutesPerRun ?? SCAN_MINUTES_PER_RUN);
  if (todo.length && sources.includes('suumo') && !maxPages && !onlyAreas && minutes > 0) {
    log(`設備の調査: 残り ${todo.length} 項目（${todo.map((t) => t.label).join(', ')}）`);
    const started = Date.now();
    let finished = 0;
    for (const step of todo) {
      if (Date.now() - started > minutes * 60_000) break;
      try {
        const hits = await scanFeature({ client, areas, config, ...step.scan, label: step.label, buildListPath, pageLimit: SAFETY_PAGES, pageSize: PAGE_SIZE, log });
        const tagged = step.apply(hits);
        await save();
        finished++;
        log(`${step.label}: ${tagged.toLocaleString('ja-JP')} 部屋に付けました（${hits.pages} ページ）。残り ${todo.length - finished} 項目`);
        await upload();
      } catch (err) {
        log(`設備の調査を中断しました（終わった分は保存済みです）: ${err?.message ?? err}`);
        break;
      }
    }
    if (finished < todo.length) log(`設備の調査は ${todo.length - finished} 項目が残っています。次回の取得で続きを調べます。`);
  }
  return dataset;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  fetchAll(parseArgs(process.argv.slice(2))).catch((err) => {
    console.error(`[fetch] ${err instanceof BlockedError ? err.message : err.stack ?? err}`);
    process.exit(1);
  });
}
