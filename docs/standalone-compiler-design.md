# UIAPduino単独動作コンパイラ統合設計

## アーキテクチャ

従来のリアルタイム動作は維持する。`pinMode` / `digitalWrite` などの既存opcode、WebHID接続、標準ファームウェアのフラッシュ経路には変更を加えない。追加した `Build standalone BIN` ブロックは実行中の各Scratchターゲットのブロック辞書を読むだけで、ビルド専用画面を開く。

単独動作は別経路で処理する。

```text
Scratch runtime targets → Blocks.getScripts()/getBlock()
  → Scratch frontend (sourceBlockId付きIR、未対応ブロック診断)
  → C generator
  → build worker (RV32EC / ILP32E)
  → ELF検査・raw BIN
  → 明示操作による既存rv003usb WebHID flasher
  → CH32V003 standalone firmware
```

## Xcratch外部拡張への統合

Xcratchに渡す成果物は、`entry` と `blockClass` を名前付きexportする単一ES module（`uiapduino.mjs`）である。既存のRollup設定は拡張entryとblock classをmulti-entryで束ねる。Scratch VM本体のRollupには依存しない。以前の失敗原因だった `extension-support/argument-type`、`block-type`、`util/cast` の3つのVM内部importは、拡張ローカルの `extension-compat.mjs` に置き換えた。enum文字列はScratch VMの定義と一致させ、Castは拡張が使用する `toNumber`、`toString`、`toRgbColorList` のみ実装する。

現在のプロジェクト取得はextension constructorへ渡されるruntimeの`targets`をfrontendアダプタに渡し、各targetの`blocks.getScripts()` / `getBlock()`から到達可能なブロックを集める。Scratch VMにプロジェクト全体のシリアライズを依頼する`vm.toJSON()`は使わない。これらのBlocks accessorはScratch VM側のインターフェースであり、全Scratchホストが保証する拡張APIとはみなさない。JSON fixtureではplain block mapを使えるようにして、VM構造依存をfrontendに閉じ込めている。

ビルド画面は拡張の明示的な「単独動作用にビルド」ブロックからpopupで開き、extensionと同じoriginの`postMessage`で生成済みCと診断を渡す。ポップアップブロック、Wasm worker、WebHIDはブラウザのウィンドウコンテキストと許可が必要になる。Xcratchアプリ本体のloader実装はこのcheckoutに含まれず、静的解析だけではsandbox modeを確定できない。既存の外部拡張のリアルタイムWebHID接続は確認済みだが、ビルドブロックからpopupを開くXcratch実画面確認は別途必要である。

拡張単体バンドルの再現コマンドは `cd xcratch; npm run build:module`。これは拡張ソースを`src/vm/extensions/block`へ同期した後、Rollupで`dist/uiapduino.mjs`だけを生成する。Xcratch/Scratch VMのソース改変・ビルドはしない。通常の`npm run build`は既存の拡張公開先`docs/uiapduino.mjs`へモジュールをコピーするが、Wasm資材は自動コピーしない。Wasm資材の公開は再配布ライセンス未確認のため独立コマンドに分離した。

コンパイルはポップアップ画面を開いた後、ユーザーが「BINを生成」を押したときにWorkerを起動する。既存リアルタイム接続は使わず、ビルド画面と既存flasher APIを使う。書き込みボタンは生成結果が有効になるまで無効で、書き込み直前にサイズ、SHA-256、通常のXcratch接続が切れること、復元方法を表示し、確認ダイアログを経てWebHID選択を行う。通常ファームウェアへの復元BINは既知SHA-256と照合してから、別ボタンで書き込む。

## 初期IRと意味

IR v1は `greenFlag` イベントを1本だけ受け付け、`pinMode`, `digitalWrite`, `wait`, `repeat`, `forever` を文として持つ。各ノードはScratch block IDを保持する。GPIOの初期対応はUIAPduino D2（CH32V003 PC0）の出力だけ、HIGH/LOWは整数リテラル、待ち時間と繰り返し回数も数値リテラルに限定する。別イベント、複数スクリプト、D2以外、式や変数、条件は診断エラーとなり、ビルドと書き込みを止める。

Scratchのピン番号とCランタイムのピン定義を混ぜない。IRではScratch上のD2=2を保持し、C generatorがPC0レジスタ操作へ対応づける。`pinMode` は現状の入力値を検査し、ランタイム初期化はPC0をプッシュプル出力に設定する。

時間待ちは`volatile` busy-loopであり、CH32V003のクロックに対する校正値ではない。初期PoCは見える点滅と実行意味の接続を検証し、1秒精度を保証しない。後続ではクロック初期化とタイマまたは校正済み遅延へ置き換える。

## メモリと書き込み安全策

コンパイラWorkerはELF machine `0xf3`, entry `0x00000000`, flags `0x9` (RVC+RVE)、ロード範囲、Flash 16 KiB、RAM 2 KiBを確認する。linker scriptは実行Flash alias `0x00000000`を使い続ける。raw BINは既存flasherから物理Flash `0x08000000`に書かれる。容量・アドレス条件を満たさない場合はBINを返さず、書き込みボタンを有効にしない。

復元BINは `sketches/ScratchUiapduino.ino.bin`。ビルド画面で取得後SHA-256 `16e3f82d30db48e26d0f4108158a44c8bc9141c84c390204c5021100ba35375b` と一致することを確認する。実機フラッシュは本実装作業では行わない。

UIAPduino V1.3のシームレス切替は、起動時にFLASH `BOOT_MODE` bit 14を設定し、次にリセットボタンが押された際、アプリからPFICのシステムリセットを要求してrv003usbブートローダへ移る方式を使う。CH32V003直書きCランタイムでは、WCH `SystemReset_StartMode(Start_Mode_BOOT)` / `NVIC_SystemReset()`相当のレジスタ処理と、公式例のPD3 LOW設定を行う。初回の対応BIN導入時は従来のブート操作が必要。次回からUSBを抜かずにリセットボタンで書き込みモードにできる想定。Low-Profile版などリセットボタンがない基板には適用できない。PoC BINへの実機書き込みは未実施。

## 配布とライセンス

`xcratch/scripts/publish-wasm-assets.mjs` はビルド時に必要な5ツールのJS/Wasm（合計約39.1 MB）、起動コード、linker、既存WebHID flasher、復元BINを `docs/` へコピーする。sysroot全体は約163 MBで、初期Cランタイムがヘッダやライブラリを必要としないため公開配布には含めない。コンパイラ資材は初期ロードを避け、ユーザーがビルドを押したときだけWorkerがロードする。

**配布前の未解決事項:** 参照した `NoNamedCat/riscv-wasm-toolchain` リポジトリにはライセンスファイルがなく、release archiveの第三者コンポーネントごとの再配布条件と対応ソース提供をこの実装時点で確定できていない。したがってこのスクリプトを実行して生成された約39 MBのWasm資材を、許諾確認前に公開サイトへpushしないこと。ローカルブラウザPoCは既存の `.poc/wasm-toolchain/` 資材を使える。再配布が許可されない場合は、許諾済みの再ビルド済み資材または別候補へ切り替える。

## 対応ロードマップ

### P0: ブロックからBIN

- [x] 実際のopcodeと入力名を確認
- [x] Scratch blocksからIR、未対応ブロック診断
- [x] IRからD2 GPIO Cを生成
- [x] Web Workerコンパイル連携とELF/Flash/RAM検査
- [x] 単体テスト
- [x] Scratch JSON → Wasm ELF/BIN再現ビルド
- [x] Chrome実Web WorkerでELF/BIN生成確認
- [ ] Xcratch画面からの起動とVMの実block辞書を使った統合確認

### P1: Xcratch UI

- [x] ビルド専用画面を開くブロック
- [x] C表示、ビルド、BIN download、SHA・メモリ表示
- [x] 明示的なWebHID書き込みと復元ボタン
- [x] Xcratch外部拡張向けRollupバンドル（Scratch VM全体のビルドなし）
- [ ] Xcratch画面からの起動とVMの実block辞書を使った統合確認
- [ ] ブラウザで復元画像と実flasherの非破壊範囲を最終確認
- [ ] 承認済みのWasmライセンス表示と公開資材の整備

### P2: 言語・ハードウェア拡張

- [ ] 変数、演算、比較、条件分岐
- [ ] 複数スクリプトの協調スケジューラ
- [ ] 高精度時間源
- [ ] NeoPixel IR/API/driver。NeoPixel実機検証は別途実施
- [ ] 初回資材取得後のCache API/IndexedDBによるオフライン利用
