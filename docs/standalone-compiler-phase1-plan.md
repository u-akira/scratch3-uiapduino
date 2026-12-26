# 単独動作コンパイラ Phase 1 対応方針とタスク

## 目的

Scratch変数・演算・条件・動的引数を、既存のScratch runtime → IR → C → Wasm → BIN経路へ段階的に追加する。未対応構文や安全性を確認できない値は診断して停止する。NeoPixel送信波形、フラッシャ、通常ファームウェア、実機書き込み経路は変更しない。

## 対応方針

1. **IRを先に定義する。** IR v2で式を `{type, sourceBlockId, ...}` の構造ノードとして表す。v1 C文字列式との混在は許さず、generator境界でIR versionと各ノードを検証する。
2. **変数IDとスコープを保持する。** frontendは各targetのvariable mapからID、初期値、scopeを抽出する。C識別子はIDから決定的に生成し、Scratch表示名を識別に使わない。Stageとsprite-localの同名変数を別IDとして扱う。
3. **数値意味を限定して明示する。** Phase 1では符号付き32-bit整数を基本数値型とするが、IRは型タグを持つ抽象値としCの`int32_t`へ直結させない。将来の固定小数点・浮動小数点を妨げない。一般演算の割り切れない除算を暗黙に切り捨てない。既存の小数秒waitは維持し、一般式とwaitリテラルで受理範囲を明確に分ける。範囲外、小数、NaN/Infinity、ゼロ除算、overflowをコンパイル時に証明できない場合はruntime guardを出す。
4. **実行時異常は停止状態へ遷移する。** ゼロ除算、符号付きoverflow、INT32_MINの符号反転・-1除算、割り切れない整数除算、repeat/wait範囲外を検出したら、後続処理を実行せず停止する。停止は割り込みやboot/reset設定を破壊せず、V1.4のPD4 LOWリセット・復元経路を使える状態にする。
5. **制御ブロックは共通解析する。** top-level列とSUBSTACKで同じparserを使う。repeat回数はループ開始時に一度評価し、repeat_until / wait_untilは条件を各反復・待機確認時に評価する。
6. **可変引数は範囲を検証してから使う。** VALUEは0/1、brightnessは通常runtimeに合わせたクランプまたは安全なno-op、LED番号は通常runtimeの範囲外挙動に合わせて安全に扱う。Scratchの1始まりを検証後に0始まりへ変換し、実行時countに対しても保護する。OFFSETとSTEPの意味・幅・wrap規則は通常runtimeと照合して定める。
7. **実行対象を fail-closed にする。** 非対応イベント帽子、マイブロック呼び出し、参照切れ、接続循環、未対応の入れ子reporterを検出し、opcode・block ID・target・名前・理由を返す。未使用の孤立ブロックと管理操作は対象外のままにする。
8. **対応表示の定義を一元化する。** UIの✓表示とfrontendが扱うopcodeを共通registryから導く。引数制約のあるopcodeは制約をドキュメントへ記載する。
9. **実出力で確かめる。** Nodeテストに加えて、生成Cを実Wasm toolchainでELF/BINへリンクし、ELF属性、BIN検査、Flash/RAM/stack制限を確認する。NeoPixelなしの出力ではdriverとバッファがlinker GC後に残らないことをmap/sizeで確認する。公開ビルドと実機書き込みは行わない。

## タスク

### P1-0 現状・前提の固定

- [x] standalone frontend / C generator / worker / linker / NeoPixel driver / UI opcode表示 / extension opcode定義のデータフローを確認。
- [x] variable map形状・初期値・Stage/sprite scope・Scratch数値coercionをVMソースで確認。
- [x] repeat/wait上限と通常NeoPixel INDEX/OFFSET/STEP仕様を確認。
- [x] 24 MHz HCLKとSysTick compare 3000の関係を現行コードで確認。旧値へ戻していない。
- [x] 指定Node tests、module build/verify、GPIO baseline Wasm build結果を記録。

**完了条件:** 実装前提と現状のビルドサイズが再現可能で、既存NeoPixel送信処理を変更せずに済む境界が特定されている。

### P1-1 IR v2と式の意味

- [x] `number`, `boolean`, `variable`, `binary`, `unary`式ノードと文ノードのschemaを定義する。式IRへCソース文字列を格納しない。
- [x] `sourceBlockId`、IR version、変数宣言（ID・scope・初期値・型）を定義する。
- [x] 数値型、比較・論理演算、truthiness、剰余、ゼロ除算、overflow、型不一致の診断規則を決める。
- [x] 数値演算のC loweringを実装し、無効IRをgenerator入口で拒否する。
- [x] operator各種の入れ子・型・境界に関する意味テストを追加する。

**完了条件:** IR schemaテストと意味ベースの評価テストが通り、不正IRがCへ出ない。

### P1-2 変数とScratch標準演算

- [x] `projectTargetsFromRuntime`でtarget variable metadataをIR入力へ渡す。
- [x] `data_variable`, `data_setvariableto`, `data_changevariableby`をIDベースで実装する。
- [x] Stage/globalとsprite-localの同名変数、初期値、未解決IDを検証する。
- [x] add/subtract/multiply/divide/mod/equals/lt/gt/and/or/notを式IRへ変換する。
- [x] ネスト式、変数代入・加算・参照、条件式・数値引数での演算利用をテストする。

**完了条件:** 異なるtargetの同名変数が衝突せず、初期値と代入結果が生成コードの観測可能な挙動に反映される。

### P1-3 制御ブロックと上限検査

- [x] top-levelとsubstackの制御解析を単一parserへまとめる。
- [x] if / if_else / repeat / waitを式IRで処理する。
- [x] repeat回数の安全上限を定義しfrontendとgeneratorの双方で検証する。回数はloop entry時に1回評価する。
- [x] repeat_until / wait_untilを実装し、条件評価タイミングと待機間隔を明記する。
- [x] wait秒→millisecond/u32変換の有限性・丸め・上限・積のoverflowを検証する。小数秒対応を維持する。
- [x] 境界値・境界外・条件変化タイミングを含むテストを追加する。

**完了条件:** ループや待機に範囲外値・未定義演算が生成されず、評価回数を挙動テストで確認できる。

### P1-4 UIAPduino動的引数

- [x] digitalWrite VALUEを式に対応し、0/1以外を安全に扱う。
- [x] neoBrightness、neoSetColor INDEX、neoRainbow OFFSET、neoShift STEPを式に対応する。
- [x] LED番号の1始まり検証と0始まり変換、実行時countに対する境界保護を行う。
- [x] 通常runtime仕様との差を照合し、今回扱わない可変引数（COUNT、GPIO PIN等）を明記する。
- [x] NeoPixel driverの波形生成・送信中処理を変更せず、既存回帰テストを維持する。

**完了条件:** 動的値でも配列外アクセス・危険な符号変換がなく、固定値の既存GPIO/NeoPixelケースが維持される。

### P1-5 解析診断と対応表示

- [x] event/scriptの実行対象判定を整理し、非対応イベント帽子を無視しない。
- [x] 複数green flag、serial event併存、block参照切れ、循環、未対応reporter/mutator/my-block呼び出しを診断する。
- [x] 実行経路上の未対応ブロックをopcode・ID・target・block name・reason付きで列挙する。
- [x] 孤立した単独ブロックと管理操作ブロックは引き続きコンパイル対象外にする。
- [x] palette ✓/×とfrontendのopcode定義を共有し、制約付きopcodeの制限をblock support docへ書く。

**完了条件:** 対象となる不正・未対応構成はすべてコンパイルを止め、対応表示に不一致がない。

### P1-6 実Wasm・メモリ・module検証

- [x] 組み合わせfixtureからWasmでELF/BINを生成する。
- [x] signed arithmetic、除算・剰余を使う場合のリンク結果とcompiler helper依存を検査する。
- [x] Flash 16 KiB、RAM 2 KiB、stack予約512 bytes、RV32EC/ILP32E、entry 0x00000000、write address 0x08000000を確認する。
- [x] NeoPixelあり/なしでFlash/RAM/mapを比較し、未使用driver/bufferの残留を確認する。
- [x] ELF検証、BIN size/SHA-256検証、PD4 LOW reset/recovery経路を回帰確認する。
- [x] Xcratch `npm run build:module` と `npm run verify:module` を実行する。
- [x] standalone opcode別対応表と設計書を更新する。実機未検証項目は未検証と記録する。

**完了条件:** 指定Nodeテスト全件、実Wasm BIN生成、容量検査、Xcratch module build/verifyが成功する。実機書き込みはしない。

## 保留・対象外

- `neoSetRgb`, `neoSetHsv`, `neoSetRange`, `neoDim`, `neoBatch`, `neoSeen`, `neoGetColor`
- D2以外GPIO、入力/ADC/PWM、マイブロック、乱数・数学関数、timer、並行script、message、list/string、UART、USB keyboard/mouse
- Issue #3/#4/#7、通常firmware、flasher、公開サイト、実機自動書き込み
- Toolchain資材のライセンス確認は別タスク。今回のローカル検証を公開配布許諾と混同しない。

## 既存資料との整合メモ

既存`standalone-compiler-tasks.md`とmilestones/designには初期実装時点の状態が混在している。特にNeoPixelを「未実装」とする記述やSysTick値・クロック前提に現行コードと異なる記述がある。P1-0で現行ソースと履歴を根拠に解決し、確認後に既存資料を更新する。

### P1-0調査記録（2026-12-25）

- Scratch VM `Target.variables`は変数IDをkeyにした辞書。sprite targetはID参照時にlocalを先に検索し、なければStage変数を参照する。よってfrontendはtarget毎にlocal ID集合を収集し、blockのVARIABLE IDを解決するときはlocal→Stageの順で確定する。
- `Variable`のscalar初期値は0、listは空配列、broadcastは名前。Phase 1はscalarのみ対応する。現在値をruntimeから読む場合はプロジェクト開始時の初期値と一致する保証がないため、変数宣言値の取り扱いを別途決める。初期値0固定がVMのロード直後状態で確認できる場合は0を採用する。
- Scratch `operator_divide`は通常の数値除算であり、5/2は2.5。整数だけの演算IRへ無理に縮めず、divideは型/値を保てる場合だけ許可し、分数を整数型へ暗黙変換しない。Scratch `operator_mod`は負数でfloor-division相当の剰余へ補正する。
- Scratch Castは数値位置のNaNを0へcoerceする。Phase 1は値が数値として静的に確認できる式だけを受け、文字列やNaNの一般coercionはサポート外として診断する。
- Baseline指定Nodeテストは28/28成功。Xcratch `npm.cmd run build:module`と`npm.cmd run verify:module`は成功。
- 通常firmwareの範囲仕様はindex.jsで確認済み。brightnessは丸めて0..100へclamp、INDEXは1始まりでcount外をno-op、STEPは丸めてcountで循環、OFFSETは色相の0..100 scaleへ加算する。
- 実Wasm baseline（Scratch JSON由来GPIO program）は`.text` 392 bytes、`.data` 0、`.bss` 0、ELF entry `0x00000000`、flags `0x9`。NeoPixel driver出力はlinker GCで未使用関数・バッファが除外された。
- P1-0の検証は完了。local/global同名変数fixtureと数値式の意味テストはP1-2へ移管する。

### P1-1進捗

- [x] `expression.mjs`にnumber/boolean/variable/binary/unary構造ノード、抽象`valueType`、`sourceBlockId`、再帰validatorを追加。C型名とC式文字列はIRに入らない。
- [x] node単体テスト4件を追加。既存込み32/32成功。
- [x] IR v2 top-level validatorを追加し、generator入口でv1 compatibilityとv2 validationを行う。
- [x] add/sub/mul/negate/divide/modのchecked C loweringを追加。software u32 divisionを使い、RV32EC向けにhardware M命令やdivision compiler helperへ依存せずリンクできることを確認。
- [x] runtime faultは無限ループ停止。runtime fault helperを含む一時Wasm programはELF/BIN生成成功、`.text` 172 bytes / `.data` 0 / `.bss` 0。
- [x] Nodeテストは34/34成功。
- [x] IR v2式をstatement IRへ結線し、変数/演算/制御/dynamic argument fixtureを追加。

### P1-2進捗

- [x] runtime targetからscalar variable ID/name/valueを収集し、Stage/sprite scopeをIR metadataに保持。list/broadcastは除外。
- [x] `data_variable`, `data_setvariableto`, `data_changevariableby`をIR v2へ追加。演算式はID参照を保ったままC loweringする。
- [x] repeat count / wait durationで式を受け、repeatの動的countはloop開始前に一度だけ評価。動的整数countはruntimeで0..1,000,000を検査。数値リテラル小数秒waitは既存ミリ秒丸めを維持。
- [x] Stageとsprite変数ID、同名変数、代入・加算・入れ子演算のfixtureを追加。
- [x] 指定Nodeテスト35/35成功。
- [x] fixtureでStage/globalとsprite localのscope、現在値4/9のC初期化、nested add/multiply、assignment/change、repeat countの1回評価、wait変数式を確認。
- [x] Scratch VM runtime `greenFlag()`はstopAll→project start→timer reset→edge hat reset→start hatsを行い、scalar value resetを行わない。よってcompile時の`target.variables[id].value`をstandalone起動値として採用する。Scratch project load直後のscalar defaultは0。
- [x] Node 35/35、Xcratch module build/verify成功。
- [x] 式/制御/NeoPixelを含む組み合わせIRの実Wasm ELF/BIN生成をP1-6で確認。

### P1-3進捗

- [x] `repeat_until`と`wait_until` IR/C出力を追加。repeat-untilはbody先頭で条件再評価、wait-untilは33msごとに再評価。
- [x] repeat回数はfrontend literal 0..1,000,000、C generator static/dynamic双方で同範囲を検証し、dynamic countはloop開始前に一度evaluate。
- [x] literal waitはround(seconds*1000)後にu32 millisecond範囲を検証。dynamic waitは非負かつ最大4,294,967秒をruntime検査。
- [x] repeat境界拒否とrepeat_until/wait_untilの生成テスト追加。standalone test 19/19成功。
- [x] `parseExecutableBlock`を導入し、top-level列とSUBSTACKが同じcontrol parserを利用。
- [x] 指定Node test 37/37成功。Xcratch module build/verify成功。

### P1-4進捗

- [x] digitalWrite VALUE、neoBrightness、neoSetColor INDEX、neoRainbow OFFSET、neoShift STEPをExpression IRへ対応。
- [x] brightnessは通常runtime同様にround+clamp 0..100。LED indexはScratch 1-basedをroundし、1..neo_countのみ0-based変換して送信、範囲外はno-op。
- [x] rainbow offsetは100単位で循環してphaseへ変換。shiftはround後、既存driverがcount moduloで循環。
- [x] 変数駆動GPIO/NeoPixel引数fixture、範囲外static index no-op回帰テスト。Node 38/38、Xcratch build/verify成功。
- [x] 実Wasm統合BINとFlash/RAM計測はP1-6で確認。

### P1-5進捗

- [x] extension palette ✓ and frontend UIAP opcode set share `standalone/block-support.mjs`.
- [x] non-green event hats (including `uiapduino_whenSerialReceived`) and multiple green flags stop compilation.
- [x] Missing input/next refs, nested unsupported reporters, and custom block calls report block ID/opcode/target/reason. Unused admin blocks remain ignored.
- [x] Tests cover registry, serial event coexistence, multiple hats, missing refs, unsupported reporter and procedures call.
- [x] Node 42/42 and Xcratch build/verify successful.

### P1-6進捗

- [x] Combined IR Wasm ELF/BIN was built with variable arithmetic, if, repeat/wait, D2 output, and variable NeoPixel brightness/index/rainbow/shift.
- [x] Wasm ELF: entry `0x00000000`, flags `0x9` RVC/RVE, Flash load `.text` 1872 bytes plus `.data` 4 bytes; BIN 1876 bytes. Below 16 KiB.
- [x] RAM: `.data` 4 + `.bss` 392 = 396 bytes; 512-byte stack reserve yields 908 bytes, below 2 KiB.
- [x] `llvm-nm -u` reports no undefined references, including M-extension compiler helpers.
- [x] NeoPixel-free representative GPIO build had `.text` 392 bytes, `.data`/`.bss` 0, confirming linker GC removes driver and buffers.
- [x] Post-change Node suite 42/42, `npm.cmd run build:module`, and `npm.cmd run verify:module` succeeded.
- [x] Combined BIN SHA-256 `8c94a4a4609e912f3bfb9569b111193f294b008737cf65689a3576ee7d517cd7`; ELF SHA-256 `358c16894e4966abf855bf2f07847949403bc9aae61a4c0bc40908c372ec0376`.
- [x] P1-6 build verified locally. No hardware write or physical board check was performed.


## Phase 1.1 regression fixes (2026-12-26)

- [x] Scratch input resolution prefers a connected primary block to its shadow in serialized project JSON and live VM input shapes. Missing connected IDs and unsupported connected reporters fail compilation; unconnected numeric, text, and math_whole_number shadows remain supported.
- [x] Fixed checked multiplication overflow detection for both operand orders. Host C execution tests cover multiplication boundaries plus add, subtract, negate, division, and modulo behavior.
- [x] Hardened IR v2 validation for structured expressions, variable IDs/types, required statement fields, literal ranges, and unknown nodes. IR v1 compatibility remains a separate path and its generated version header is preserved.
- [x] Aligned digitalWrite with index.js and normal firmware semantics: zero LOW, nonzero HIGH for constants, variables, and expressions.
- [x] Node suite: 56/56. Wasm GPIO fixture: BIN 436 bytes, .text 432, .data 4, .bss 0. Wasm NeoPixel fixture: BIN 1,228 bytes, .text 1,224, .data 4, .bss 392. A 512-byte stack reserve gives RAM totals 516 and 908 bytes. Both fit Flash 16 KiB / RAM 2 KiB.
- [x] ELF entry 0x00000000, flags 0x9 (RVC/RVE), RV32E attributes; no undefined symbols. Xcratch module build and verify passed.
- [x] User-confirmed hardware cases: variable-driven GPIO blinking; repeat_until with variable updates, comparison and fractional wait; variable-driven NeoPixel brightness. No Phase 1.1 hardware write was performed.

Issue #5 remains open; current frontend and generator enforce repeat count 0..1,000,000 and the test suite exercises the boundaries. Issue #6 remains open; current clock setup uses 24 MHz HCLK with SysTick compare 3000 and the /8 counter source (1 ms tick). Fractional wait succeeded in the user's hardware case, but no precision measurement was made. Neither issue was closed.
