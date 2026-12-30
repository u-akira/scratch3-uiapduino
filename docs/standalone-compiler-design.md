# UIAPduino単独動作コンパイラ統合設計

## アーキテクチャ

従来のリアルタイム動作は維持する。`pinMode` / `digitalWrite` などの既存opcode、WebHID接続、標準ファームウェアのフラッシュ経路を維持する。単独動作の操作はXcratch拡張のパレットボタンから開始する。既存プロジェクトに残っている旧 `standaloneBuild` コマンドは互換性のためmetadataに残すが、実装はno-opとし、スクリプト実行から書き込みを起こさない。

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

拡張の `blockType: button` と `func` を使い、スタックに置けないパレット操作として「単独動作用に書き込む」「Scratch制御に戻す」を登録する。Scratch VMのExtensionManagerはBUTTONを特殊扱いし、opcodeは持たせず`func`名をUIへ渡す（`scratch-vm/src/extension-support/extension-manager.js`）。ただし、Scratch VMの公式extension docsではBUTTONはdevelopment/internal用と記載されており、外部拡張の安定APIとは限らない。拡張metadataの生成とmodule検証は通ったが、公開Xcratch上のクリック実動作は未確認である。拡張には既存の実行runtimeが渡されるため、`runtime.targets`と各`target.blocks` accessorから現在のScratchブロックを取得する。コンパイルログ・ブロック診断・確認は同じXcratchタブ内の拡張処理とブラウザ標準ダイアログで行い、別タブやpopupは開かない。Xcratch UIには外部拡張が任意DOMを差し込む公開APIが見当たらないため、独自の拡張内モーダルは作らない。

Xcratchのページoriginとローカル拡張originは異なる。通常の `new Worker(localhostURL)` は利用できないため、拡張はCORSでworker.jsを取得し、設定情報とともにBlob Workerを作成する。Blob Workerは`worker.js`を実行し、ローカルのツールJSを`importScripts`、Wasm/起動コード/linkerをfetchする。ローカル `serve.mjs` はこれらにCORSと`Cross-Origin-Resource-Policy: cross-origin`を付ける。XcratchのCSPが `worker-src blob:` を禁止している場合は実画面で失敗する可能性があり、これは公開環境のブラウザ確認が必要。

拡張単体バンドルの再現コマンドは `cd xcratch; npm run build:module`。これは拡張ソースを`src/vm/extensions/block`へ同期した後、Rollupで`dist/uiapduino.mjs`だけを生成する。Xcratch/Scratch VMのソース改変・ビルドはしない。通常の`npm run build`は既存の拡張公開先`docs/uiapduino.mjs`へモジュールをコピーするが、Wasm資材は自動コピーしない。Wasm資材の公開は再配布ライセンス未確認のため独立コマンドに分離した。

パレットの「単独動作用に書き込む」を最初に押すとScratchを解析してWorkerでコンパイルする。未対応ブロックまたは容量・配置エラーがあればBINを保持せず、書き込みへ進まない。WebHIDの権限取得はクリック直後のuser activationが必要なため、ビルド後にB803が許可済みで接続されていなければ、BINサイズとSHA-256を通知し、V1.4のリセットボタンを押して同じパレットボタンを再クリックする二段階にする。再クリック時にScratchソースが変わっていれば古いBINを破棄する。書き込み前にはサイズ、Flash/RAM、SHA-256、通常制御が切れること、復元操作を確認ダイアログで提示する。

「Scratch制御に戻す」はB803を選択・検出してから、埋め込み復元BINのサイズとSHA-256を再計算し、既知値 `16e3f82d30db48e26d0f4108158a44c8bc9141c84c390204c5021100ba35375b` に一致する場合だけ確認ダイアログを表示する。フラッシュ後は既存のD004再接続経路を呼び、Scratchプロジェクトには触れない。進行表示は既存の`flashStatus` reporter値とダイアログを使う。実機書き込みはこの実装作業では行わない。

## 初期IRと意味

IR v1は `greenFlag` イベントを1本だけ受け付け、`pinMode`, `digitalWrite`, `wait`, `repeat`, `forever` を文として持つ。各ノードはScratch block IDを保持する。GPIOの初期対応はUIAPduino D2（CH32V003 PC0）の出力だけ、HIGH/LOWは整数リテラル、待ち時間と繰り返し回数も数値リテラルに限定する。別イベント、複数スクリプト、D2以外、式や変数、条件は診断エラーとなり、ビルドと書き込みを止める。

Scratchのピン番号とCランタイムのピン定義を混ぜない。IRではScratch上のD2=2を保持し、C generatorがPC0レジスタ操作へ対応づける。`pinMode` は現状の入力値を検査し、ランタイム初期化はPC0をプッシュプル出力に設定する。

時間待ちは`volatile` busy-loopであり、CH32V003のクロックに対する校正値ではない。初期PoCは見える点滅と実行意味の接続を検証し、1秒精度を保証しない。後続ではクロック初期化とタイマまたは校正済み遅延へ置き換える。

## メモリと書き込み安全策

コンパイラWorkerはELF machine `0xf3`, entry `0x00000000`, flags `0x9` (RVC+RVE)、ロード範囲、Flash 16 KiB、RAM 2 KiBを確認する。linker scriptは実行Flash alias `0x00000000`を使い続ける。raw BINは既存flasherから物理Flash `0x08000000`に書かれる。容量・アドレス条件を満たさない場合はBINを返さず、書き込みボタンを有効にしない。

復元BINは `sketches/ScratchUiapduino.ino.bin`。ビルド画面で取得後SHA-256 `16e3f82d30db48e26d0f4108158a44c8bc9141c84c390204c5021100ba35375b` と一致することを確認する。実機フラッシュは本実装作業では行わない。

対象基板はUIAPduino CH32V003 V1.4。起動時にFLASH BOOT_MODE bit 14を設定し、リセットボタン操作後にPFIC system resetを要求してrv003usbブートローダへ移る。V1.4公式例に合わせてPD4 (USB D-) をLOWにする。現行生成runtimeは24 MHz HCLKを明示的に設定し、/8のSysTickカウンタにcompare値3000を設定するため、1 ms tickとなる。ユーザーは変数更新・比較を含むrepeat_untilと小数秒waitの組合せが実機で動作することを確認した。初回の対応BIN導入時は従来のブート操作が必要で、対応BIN導入後はリセットボタンからB803へ切り替える経路が実機確認済み。

現行生成BINの書き込みと復元を本統合コードから実機確認したわけではない。今回の変更では実機フラッシュを実行していない。書き込みは既存rv003usb flasherから物理Flash `0x08000000`へ行い、ブートローダー領域には触れない前提を維持する。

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
- [x] Xcratch画面からの起動とVMの実block辞書を使った統合確認（API/metadataとruntime adapterのテスト。公開画面E2Eは未確認）

### P1: Xcratch UI

- [x] パレット操作ボタンからのビルド・書き込み・復元
- [x] 同一画面内のビルド結果通知、BINサイズ/SHA/メモリ確認
- [x] 明示確認付きWebHID書き込みと復元
- [x] Xcratch外部拡張向けRollupバンドル（Scratch VM全体のビルドなし）
- [ ] 公開XcratchでBlob Worker/CSP/WebHIDを含む実画面E2E確認
- [ ] ブラウザで復元画像と実flasherの非破壊範囲を最終確認
- [ ] 承認済みのWasmライセンス表示と公開資材の整備

### P2: 言語・ハードウェア拡張

- [x] Phase 1変数、整数演算、比較、条件分岐、動的scalar引数。制約は `docs/standalone-block-support.md` を参照
- [ ] 複数スクリプトの協調スケジューラ
- [ ] 高精度時間源
- [x] NeoPixel IR/API/driver。新しい組合せの実機波形検証は未実施
- [ ] 初回資材取得後のCache API/IndexedDBによるオフライン利用

## Phase 1 expression and safety update

IR v2 stores expressions as typed AST nodes (`number`, `boolean`, `variable`, `binary`, `unary`) with source block IDs. It does not store C text or target-specific integer type names. Phase 1 lowers general numeric values to checked signed 32-bit operations. Fractional division is never silently truncated; a non-integral integer division halts through the runtime fault path. Fractional literal seconds remain supported by `control_wait` and are rounded to milliseconds. Dynamic wait values are integer seconds.

Runtime faults halt in a tight loop without changing reset/boot registers. The program configures the existing V1.4 PD4 LOW reset-to-bootloader path before executing user blocks. Hardware recovery remains expected through the physical reset path, but the new fault cases have not been physically exercised.

Local combined Wasm validation used RV32EC/ILP32E, entry `0x00000000`, ELF flags `0x9` (RVC/RVE), Flash 1,876 bytes including initialized data, RAM 396 bytes plus 512-byte stack reserve. A NeoPixel-free GPIO build retained no `.data` or `.bss` and had `.text` 392 bytes after linker garbage collection. These measurements are local toolchain results, not physical-board measurements.


## Phase 1.1 regression record

The compiler now resolves connected Scratch inputs before shadows, rejects missing connected references, and refuses unsupported connected reporters hidden behind shadows. IR v2 is validated before C source generation; IR v1 retains its separate compatibility path. digitalWrite uses normal firmware semantics for literals, variables, and expressions: zero is LOW and nonzero is HIGH.

Host C execution checks multiplication overflow in either order, including INT32_MIN * -1, and exercises add/subtract/negate/divide/modulo boundaries. Runtime arithmetic faults still halt in a tight loop without changing the V1.4 reset/restore setup. Fault recovery itself has not been tested on hardware.

Local Phase 1.1 Wasm fixtures used RV32EC/ILP32E with entry 0x00000000, ELF flags 0x9 (RVC/RVE), and no undefined symbols. GPIO-only output measured .text 432, .data 4, .bss 0, BIN 436 bytes. The NeoPixel fixture measured .text 1,224, .data 4, .bss 392, BIN 1,228 bytes. With a 512-byte stack reserve the RAM totals are 516 and 908 bytes, both within the 2 KiB limit. These fixtures differ from the earlier combined integration fixture, so the raw size figures are not a same-program before/after comparison.

The user confirmed three earlier hardware cases: variable-driven GPIO blinking; repeat_until with variable updates, comparison and fractional wait; and variable-driven NeoPixel brightness. Other arithmetic boundaries, runtime fault recovery, and dynamic NeoPixel color/index combinations remain unverified on hardware.

## Phase 2 NeoPixel IR and behavior

IR v2 now includes an abstract `color` value for `neoGetColor`. Its C lowering is a 24-bit packed RGB value, but the IR does not expose that representation. A color reporter is accepted only as the color input to `neoSetColor`, `neoSetRange`, or `neoFill`. It reads the logical, pre-brightness RGB buffer; invalid indexes return packed black. Color values cannot be assigned to variables or used in general numeric/string expressions.

Dynamic RGB, HSV, range, dim, and index inputs reuse Expression IR. The numeric backend still uses checked signed 32-bit integer operations. HSV is implemented with bounded integer products and a shift/add multiplier so RV32EC does not need `__mulsi3`; all integer H/S/V combinations were checked against the regular runtime's floating-point HSV formula, with a maximum per-channel error of 1. This is a host comparison, not a board measurement.

Batch state uses a depth counter and dirty flag. Mutating operations mark the logical buffer dirty and call auto-show. Auto-show sends only when batch depth is zero; explicit show always transmits. The outermost batch exit sends one frame if dirty. `neoBegin` inside a batch is rejected because begin resets batch state and sends the startup black frame. NeoPixel begin now sends black after initializing the device, matching the normal runtime. The selected channel order persists across begin, matching the normal runtime.

The existing static logical RGB buffer and scaled transmit buffer remain the only full LED buffers. The pre-send loop applies color order and brightness before IRQ masking. The SPI emission loop and its timing remain unchanged. P2 integrated Wasm output measured `.text` 2,408, `.data` 0, `.bss` 404 bytes; the 512-byte stack reservation produces 916 bytes of RAM. An empty no-NeoPixel program measured `.text` 348, `.data` 0, `.bss` 0. RV32EC/ILP32E, entry address 0x00000000, RVC/RVE flags, and successful link were confirmed. Phase 2 color order, batch timing, and startup black frame still need physical-board confirmation.

### P2.1 review fixes

範囲外の固定INDEXを`neoSetColor`のno-opへ下げる前に、COLORのExpression IRを完全検証する。IR v1の`neoSetColor`、`neoSetRange`、`neoFill`もRGB配列が3要素の整数0..255であることをC生成前に検証する。数値入力と色リテラルはパーサーを分離し、従来の固定HEX色textを維持する。

Numeric input parsing now uses the same full decimal-token check for numeric shadows, numeric text blocks, and inline text. Empty text, nonnumeric strings, non-finite values, and values outside signed 32-bit range are rejected before rounding, clamping, or modulo normalization. Fractional literal inputs may be rounded where the block defines that behavior; fractional arithmetic expressions remain invalid under the Phase 1 integer model. `neoSetColor` validates its color before converting an out-of-range literal index to a no-op.

`neo_prepare_scaled()` performs channel permutation and brightness scaling before IRQ masking. Host C tests inspect the prepared buffer for all six color orders at 100%, 50%, and 0%, check that logical RGB remains unchanged, and verify order persistence through `neoBegin`. The IRQ-masked SPI emission section is unchanged. The same integrated Wasm fixture remains 2,408 bytes with 404 bytes of static RAM and 512 bytes reserved for stack; the no-NeoPixel fixture remains 348 bytes with zero BSS.

## Phase 3 GPIO, digital input, ADC, and PWM

Phase 3 extends IR v2 with GPIO pin modes and writes, live boolean `digitalRead`, live number ADC reporters, and PWM statements. PIN and ADC channel selectors are fixed integer literals. The central `board-pins.mjs` registry maps Scratch D numbers to package pins, ADC channels and default PWM channels, and validation rejects reserved or conflicting resources before C generation. Existing IR v1 compatibility remains separate.

The generated runtime shares GPIOA/C/D register helpers, initializes safe output latches before output mode, and uses live input register reads. ADC uses a 6 MHz clock, calibration, longest sample time and bounded polling with the common runtime fault path. PWM initializes only requested TIM1/TIM2 instances at 1 kHz and clamps duty to 0..255; `pinMode` stops a matching PWM channel. ADC reporters have side effects, so arithmetic and comparison lowering sequences left and right subexpressions explicitly; boolean and/or retain short-circuit behavior and loop conditions re-read on each check.

The current pin map, WCH register references, limits and eleven fixture resource reports are in [`standalone-compiler-phase3-plan.md`](standalone-compiler-phase3-plan.md). The hardware procedure is [`standalone-compiler-phase3-hardware-test.md`](standalone-compiler-phase3-hardware-test.md). Windows and Ubuntu CI pass. A third party reported a successful standalone NeoPixel run, but did not identify the tested MJS commit or Scratch block layout. Phase 3 GPIO, input, ADC, PWM, PWM/NeoPixel coexistence and restore checks remain pending.

## Phase 4 servo and HC-SR04

IR v2 adds the `servo`, `servoConfig`, `distanceConfig` statements and numeric side-effecting `distanceRead` reporter. The servo driver uses default-mapped TIM1/TIM2 output compare, checks period/pulse bounds, preserves absolute pulse widths when a timer period is reconfigured, and clamps angle to 0..180. At 50 Hz its timer tick is 1/3 µs, which is finer than normal firmware's 8-bit PWM quantization. Settings remain statements and MIN/MAX reversal is supported.

Distance measurement reuses the CH32V003 32-bit SysTick upcounter temporarily at HCLK/8 for a 10 µs Trig pulse and bounded Echo waits. It uses unsigned `current-start` elapsed ticks so a counter rollover is safe. Echo must be LOW before a trigger; rise and fall waits are bounded, failures return 0, and trigger starts are spaced at least 60 ms apart per the HC-SR04 datasheet recommendation. Quick reporter calls block for the remaining measurement interval. Distance returns nearest integer cm using `(us+29)/58`, ties upward, which differs from normal firmware's one-decimal output. Distance expressions participate in recursive resource checks and explicit left-to-right staging; Scratch `and`/`or` retain short-circuit behavior and repeat/wait conditions read again each time. Phase 4 register/source decisions and conservative resource constraints are in [`standalone-compiler-phase4-plan.md`](standalone-compiler-phase4-plan.md); wiring and voltage checks are in [`standalone-compiler-phase4-hardware-test.md`](standalone-compiler-phase4-hardware-test.md). Physical servo and sensor behavior is still unverified.
