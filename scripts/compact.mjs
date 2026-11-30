// リモート閲覧用にアップロードする前に、物件データを小さくする。
// 物件が数万件になると、スマホで読み込むときの時間とメモリに効いてくるため。
// 削ったものは、アプリ側（src/data/dataset.ts の fromRaw）が元に戻す。
//
// - url:  ID から作れるので持たない（https://suumo.jp/chintai/jnc_<ID>/）
// - plan / image: 決まった形の URL は「物件コード_種類」だけにする
// - source（SUUMO のとき）/ room / 値が null の項目: 持たない
// - fx: 取得スクリプトだけが使う印なので持たない

const IMAGE = /^https:\/\/img01\.suumo\.com\/front\/gazo\/fr\/bukken\/(\d{3})\/(\d+)\/(\d+)_(\w+)\.jpg$/;

function shortImage(url) {
  const m = url?.match(IMAGE);
  return m && m[2] === m[3] && m[2].endsWith(m[1]) ? `${m[2]}_${m[4]}` : url;
}

export function compactDataset(dataset) {
  return {
    ...dataset,
    properties: dataset.properties.map(({ source, url, room, plan, image, structure, direction, twoOk, fx: _fx, ...rest }) => {
      const p = { ...rest };
      if (source && source !== 'suumo') p.source = source;
      if (url !== `https://suumo.jp/chintai/jnc_${rest.id.slice(1)}/`) p.url = url;
      if (room) p.room = room;
      if (plan) p.plan = shortImage(plan);
      if (image) p.image = shortImage(image);
      if (structure != null) p.structure = structure;
      if (direction != null) p.direction = direction;
      if (twoOk != null) p.twoOk = twoOk;
      return p;
    }),
  };
}
