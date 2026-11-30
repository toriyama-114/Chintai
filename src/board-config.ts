// 共有ボード（お気に入りと検索条件をサーバー側に保存する機能）の保存先。
// Firebase Realtime Database の URL を入れる。空のままなら共有ボードは使わず、端末ごとの保存になる。
//   例: 'https://your-project-default-rtdb.asia-southeast1.firebasedatabase.app'
// この URL 自体は秘密ではない（保存する中身は鍵で暗号化される）。作り方は README を参照。
export const BOARD_DB_URL = 'https://futaribeya-afd01-default-rtdb.asia-southeast1.firebasedatabase.app';
