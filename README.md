# ふたりべや — 同棲の部屋さがし

ふたりで住む部屋を探すための Web アプリです。アカウント登録は不要で、検索条件・お気に入りリスト・物件ページをそのまま URL で共有できます。

動かし方は 2 通りあります。

| | 物件データ | 使いどころ |
| --- | --- | --- |
| **自分たち専用（ローカル）** | SUUMO の掲載情報を自分の PC で取得 | 実際の部屋探し |
| **公開サイト（GitHub Pages）** | サンプル物件 | 画面や操作の確認 |

## 自分たち専用で使う

```sh
npm install
npm start        # データが古ければ取得し直してから起動（初回は数分かかります）
```

起動すると `Local:` と `Network:` の URL が表示されます。同じ Wi-Fi につないだスマホからは `Network:` の URL で開けます（初回は Windows のファイアウォールの確認が出ることがあります）。URL での共有も、この `Network:` の URL で行います。

### 取得する範囲を決める

`fetch.config.json`（初回の `npm start` / `npm run fetch` で `fetch.config.example.json` から作られます）を編集します。

| 項目 | 内容 |
| --- | --- |
| `areas` | 取得する市区町村（東京都は名前で指定。例 `["目黒区", "世田谷区"]`） |
| `rentMin` / `rentMax` | 賃料（万円） |
| `inclFee` | 管理費・共益費込みで賃料を判定するか |
| `layouts` | 間取り（`"1LDK"` `"2DK"` など） |
| `walkMax` / `areaMin` / `areaMax` / `ageMax` | 駅徒歩（分）・専有面積（㎡）・築年数 |
| `types` | 建物種別（`"mansion"` `"apartment"` `"house"`） |
| `features` | 必須のこだわり条件。`bt`=バス・トイレ別、`f2`=2階以上、`sink`=独立洗面台、`al`=オートロック、`pet`=ペット相談可 など（一覧は [scripts/suumo/codes.mjs](scripts/suumo/codes.mjs)） |
| `maxPagesPerArea` | エリアごとに取得するページ数の上限（1 ページ = 建物 50 件） |

件数が多いエリアは上限で打ち切られるので、条件を絞るほど取りこぼしが減ります。

### 毎日更新する

- `npm start` は、データが 20 時間以上前のものなら起動時に取得し直します。
- PC をつけっぱなしにしない場合は、タスク スケジューラに毎朝の取得を登録できます。

  ```powershell
  powershell -ExecutionPolicy Bypass -File scripts\schedule-daily.ps1
  ```

- 手動で更新するときは `npm run fetch`。

### 取得のしかたと注意

- 取得元は SUUMO の賃貸一覧です。robots.txt で許可されたパスだけを、3 秒以上の間隔を空けて取得します。アクセスを拒否された場合は、回避せずにそこで中止します。
- 一覧から分かるのは賃料・間取り・面積・築年数・階・最寄り駅などです。**二人入居の可否・設備・構造は、物件を開いたときにその 1 件だけ詳細ページを取得して表示**します（結果は保存され、次回の取得時に一覧にも反映されます）。
- 取得したデータ（`public/data/`）と `fetch.config.json` は `.gitignore` に入っていて、リポジトリにも公開サイトにも載りません。**自分たちで使う範囲にとどめ、取得したデータを公開・再配布しないでください。** SUUMO の利用規約は、私的利用の範囲を超える利用を認めていません。
- 募集状況や条件は変わります。申し込む前に必ず SUUMO のページで確認してください。

## 開発・公開サイト

```sh
npm run dev      # http://localhost:5173
npm test         # 検索ロジックと取得処理のテスト
npm run build    # dist/ に静的ファイルを出力
```

`main` に push すると GitHub Actions が GitHub Pages に公開します。公開サイトには実データが無いので、サンプル物件が表示されます。

## できること

- **ふたりの通勤先**: A さん・B さんそれぞれの通勤先の駅と所要時間の上限で絞り込み。物件ごとにふたり分の通勤時間を表示
- **検索条件**: エリア / 沿線・駅、賃料（管理費込み・敷金なし・礼金なし）、間取り、駅徒歩、専有面積、築年数、建物種別・構造、こだわり条件、情報の新しさ
- **二人入居の可否**: 物件を開くと掲載元の条件欄から判定して表示（実データ時）
- **費用の目安**: 物件ごとに初期費用の目安を表示
- **URL で共有**: 条件はすべてクエリに入るので、アドレスバーの URL がそのまま共有リンク。LINE 共有・リンクコピー・端末の共有メニューに対応
- **お気に入り**: 端末の localStorage に保存。リストごと URL で共有可能

## 物件データについて

`public/data/properties.json` があればそれを、無ければサンプル物件を使います（[src/data/dataset.ts](src/data/dataset.ts)）。サンプル物件は [src/data/properties.ts](src/data/properties.ts) が実在の路線・駅とエリアの相場感から決定的に生成するもので、実在する物件ではありません。

通勤時間は [src/data/transit.ts](src/data/transit.ts) が「1駅あたりの平均分数＋乗り換え時間」から求める概算で、実際のダイヤとは異なります。

## 構成

| パス | 内容 |
| --- | --- |
| `src/data/stations.ts` | 路線・駅・市区町村 |
| `src/data/transit.ts` | 駅間の所要時間（概算） |
| `src/data/properties.ts` | 物件の型、こだわり条件、サンプル生成 |
| `src/data/dataset.ts` | 実データ／サンプルの読み込み |
| `scripts/fetch-suumo.mjs` | 一覧の取得（`npm run fetch`） |
| `scripts/suumo/` | ページの解析、robots.txt の確認、詳細取得用のローカル API |
| `scripts/start.mjs` | 更新してから起動（`npm start`） |
| `src/lib/conditions.ts` | 検索条件・URL 変換・絞り込み・並び替え |
| `src/App.tsx` | 画面全体と履歴（戻るボタン）の制御 |
| `src/components/` | 絞り込み、駅選択、物件カード、詳細、共有シート |
