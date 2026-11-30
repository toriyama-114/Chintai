// 物件サイト（SUUMO・D-ROOM）の賃貸一覧を取得して public/data/properties.json に保存する。
// どのサイトから取るかは fetch.config.json の sources で決める（既定は ["suumo"]）。
//
//   npm run fetch                       … fetch.config.json の条件で取得
//   npm run fetch -- --max-pages 2      … エリアごとのページ数を一時的に絞る（動作確認用）
//   npm run fetch -- --no-publish       … 取得だけ行い、リモート閲覧用のアップロードはしない
//   npm run fetch -- --only droom       … 指定したサイトだけ取り直す（ほかのサイトの分は前回のデータを残す）
//
// 取得したデータは自分たちだけで使うためのもの。public/data/ は .gitignore に入れてあり、
// リポジトリにも公開サイトにも載らない。
import { copyFile, mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BlockedError, createClient } from './suumo/client.mjs';
import { AGE_VALUES, AREA_VALUES, BUILDING_CODES, FEATURE_CODES, LAYOUT_CODES, RENT_VALUES, TOKYO_AREAS, WALK_VALUES } from './suumo/codes.mjs';
import { fetchDroom } from './droom/fetch.mjs';
import { parseList } from './suumo/parse.mjs';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CONFIG_PATH = resolve(ROOT, 'fetch.config.json');
const EXAMPLE_PATH = resolve(ROOT, 'fetch.config.example.json');
export const DATA_DIR = resolve(ROOT, 'public/data');
export const DATA_PATH = resolve(DATA_DIR, 'properties.json');
export const DETAILS_PATH = resolve(DATA_DIR, 'details.json');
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

/** 取得した部屋 → アプリが読む物件データ */
function toProperty(room, area, config, detail, firstSeen) {
  const features = new Set([...(config.features ?? []), ...(detail?.features ?? [])]);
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
    structure: detail?.structure ?? null,
    floor: room.floor,
    floors: room.floors ?? 1,
    direction: detail?.direction ?? null,
    twoOk: detail?.twoOk ?? null,
    features: [...features],
    firstSeen,
    plan: room.plan,
    image: room.image,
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

/** 別のサイトに載っている同じ部屋を見分けるためのキー（所在地・階・賃料・間取り・面積） */
const crossKey = (p) => [p.address, p.floor, p.rent, p.layout, p.area].join('|');

export async function fetchAll({ maxPages, areas: onlyAreas, publish = true, only } = {}) {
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

  const sources = config.sources ?? ['suumo'];
  /** 今回取り直すサイト。--only で絞った場合、それ以外は前回のデータをそのまま残す */
  const run = only ? sources.filter((x) => only.includes(x)) : sources;
  if (!run.length) throw new Error(`取得するサイトがありません（sources: ${sources.join(', ')}）。`);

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
      const result = parseList(await client.get(buildListPath(area, config, page)));
      total = result.total || total;
      for (const room of result.rooms) {
        if (byId.has(room.id)) continue;
        const key = [room.address, room.floor, room.rent, room.layoutLabel, room.area, room.age].join('|');
        if (sameRoom.has(key)) continue;
        sameRoom.add(key);
        // 前回のデータがあれば「初めて見つけた日」を引き継ぐ。初回は SUUMO の新着マークだけを頼りにする
        const firstSeen = firstSeenById.has(room.id) ? firstSeenById.get(room.id) : previous || room.isNew ? today : null;
        byId.set(room.id, toProperty(room, area, config, details[room.id], firstSeen));
      }
      log(`${area.name} ${page}ページ目: 建物 ${result.buildings} 件（累計 ${byId.size} 部屋 / SUUMO 上の該当 ${total.toLocaleString('ja-JP')} 件）`);
      if (result.buildings < PAGE_SIZE) break;
    }
    scope.push({ name: area.name, pref: area.pref, pages: Math.min(page, pageLimit), total, truncated: page > pageLimit });
  }

  // ---- D-ROOM ----
  if (sources.includes('droom')) {
    const hadDroom = previousOf('droom').length > 0;
    let droom = previousOf('droom');
    if (run.includes('droom')) {
      try {
        droom = await fetchDroom({
          config,
          areas,
          log,
          maxPages,
          // はじめて D-ROOM を取り込む回は、全件が「今日見つけた物件」になってしまうので日付を付けない
          firstSeenOf: (id) => (firstSeenById.has(id) ? firstSeenById.get(id) : hadDroom ? today : null),
        });
      } catch (err) {
        log(`D-ROOM の取得に失敗しました。前回の D-ROOM のデータ（${droom.length} 部屋）をそのまま使います: ${err?.message ?? err}`);
      }
    }
    // 同じ部屋が SUUMO にも載っていれば、管理会社のサイトである D-ROOM のほうを残す。
    // 消える SUUMO 側の ID は aliases（別名）として持たせ、その ID で保存したお気に入りや共有リンクが切れないようにする。
    const suumoByKey = new Map([...byId.values()].map((p) => [crossKey(p), p.id]));
    const previousAliases = new Map(previousOf('droom').map((p) => [p.id, p.aliases ?? []]));
    let merged = 0;
    for (const p of droom) {
      const aliases = new Set([...(previousAliases.get(p.id) ?? []), ...(p.aliases ?? [])]);
      const dup = suumoByKey.get(crossKey(p));
      if (dup) {
        aliases.add(dup);
        if (byId.delete(dup)) merged++;
      }
      byId.set(p.id, aliases.size ? { ...p, aliases: [...aliases] } : p);
    }
    if (merged) log(`SUUMO と D-ROOM の両方に載っていた ${merged} 部屋を 1 件にまとめました。`);
  }

  const all = [...byId.values()];
  const dataset = {
    source: 'suumo',
    updatedAt: new Date().toISOString(),
    counts: {
      suumo: all.filter((p) => (p.source ?? 'suumo') === 'suumo').length,
      droom: all.filter((p) => p.source === 'droom').length,
    },
    conditions: {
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
    },
    areas: scope,
    properties: all,
  };

  await mkdir(DATA_DIR, { recursive: true });
  const tmp = `${DATA_PATH}.tmp`;
  await writeFile(tmp, JSON.stringify(dataset));
  await replaceFile(tmp, DATA_PATH);
  log(`${dataset.properties.length.toLocaleString('ja-JP')} 部屋を保存しました → public/data/properties.json`);
  const cut = scope.filter((x) => x.truncated);
  if (cut.length > 0) {
    const names = cut.length <= 5 ? cut.map((x) => x.name).join('・') : `${scope.length} エリア中 ${cut.length} エリア`;
    log(`注意: ${names} は ${pageLimit} ページで打ち切りました。条件を絞るか maxPagesPerArea を増やしてください。`);
  }

  // リモート閲覧用に、暗号化して GitHub に置く（fetch.config.json で "publish": true のとき）
  if (config.publish && publish && !maxPages && !onlyAreas) {
    log(`内訳: SUUMO ${dataset.counts.suumo.toLocaleString('ja-JP')} 部屋 / D-ROOM ${dataset.counts.droom.toLocaleString('ja-JP')} 部屋`);
    const { publishData } = await import('./publish-data.mjs');
    try {
      await publishData();
    } catch (err) {
      log(`アップロードに失敗しました（取得したデータは保存済みです）: ${err?.message ?? err}`);
    }
  }
  return dataset;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  fetchAll(parseArgs(process.argv.slice(2))).catch((err) => {
    console.error(`[fetch] ${err instanceof BlockedError ? err.message : err.stack ?? err}`);
    process.exit(1);
  });
}
