// テストの前に、テスト用の物件データを「いまの物件データ」として入れておく。
// アプリ本体は取得した実データしか表示しないので、テストで駅やエリアを照らし合わせる相手はここで用意する。
import { setDataset } from './data/dataset';
import { sampleDataset } from './data/sample';

setDataset(sampleDataset());
