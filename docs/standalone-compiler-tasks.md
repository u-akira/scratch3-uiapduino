# 単独動作コンパイラ実装タスク

> 2026-12-26時点の現行状況を末尾に記録。以前の初期実装表は履歴として残す。

| 項目 | 状態 | 証拠・残作業 |
|---|---|---|
| 実opcode・入力と既存フラッシャAPIの確認 | 完了 | `scratch3_uiapduino/index.js`, `rv003usbFlasher.js` |
| Scratchブロック → IR | 実装済み | frontend、未対応block ID/target/opcode/reasonを出力 |
| IR → CH32V003 C | 実装済み | D2/PC0、高低、wait、repeat、forever |
| ユニットテスト | 完了 | Nodeテスト13/13成功。IR/C/runtime adapterとBlob Worker orchestration mockを含む |
| Wasm WorkerとBIN検査 | 実装済み | RV32EC/ILP32E、machine、entry、flags、範囲、Flash/RAM |
| Xcratch起点の操作UI | 実装済み | パレット専用BUTTONを2つ追加。旧 `standaloneBuild` commandは互換用no-op |
| ブラウザ内ビルド | 実装済み・実画面未確認 | Scratch runtime → IR → C → Blob Worker → Wasm ELF/BIN。制限外・未対応ブロックは停止 |
| WebHID書き込み・復元 | 実装済み・実画面未確認 | 明示確認、B803検出、既存フラッシャ、復元BINのサイズ/SHA照合。今回の実機書き込みなし |
| Scratch JSON→C→ELF/BIN | 完了 | `generate-from-project.mjs`と固定Scratch JSON。LLVM/Wasm双方で生成 |
| Chrome Worker実行確認 | 完了 | Chrome WorkerでBIN生成。公開Xcratchの実プロジェクトから212-byte BIN生成まで確認 |
| Xcratch外部拡張単体Rollup | 完了 | `node ./node_modules/rollup/dist/bin/rollup -c ./scripts/rollup.config.mjs` 成功。VM本体ビルドなし。missing VM importsを拡張ローカル互換層へ置換 |
| 公開Xcratchでの外部拡張操作 | 未確認 | module metadata/buildは確認済み。Blob WorkerのCSP、実runtime、WebHIDフローを実画面で確認する必要あり |
| ライセンス済み資材の公開 | 保留 | 上流ライセンス・再配布条件確認が必要 |
| V1.4リセットボタンでシームレス書き込み | 既存generatorで実機確認済み | PD4 LOW、BOOT_MODE設定とリセット handoff。待機定数1000でScratchの1秒待ちを約1秒に調整済み |
| NeoPixel | 未実装 | 実物がないため実機検証しない |

## 現行状況（2026-12-26）

Phase 1、Phase 1.1、Phase 2のコードとローカル検証が完了。以下のNeoPixel 7 opcodeを追加済み。

- `uiapduino_neoSetRgb`
- `uiapduino_neoSetRange`
- `uiapduino_neoDim`
- `uiapduino_neoSetHsv`
- `uiapduino_neoSeen`
- `uiapduino_neoBatch`
- `uiapduino_neoGetColor`

Node.jsテストは71/71成功（スキップなし）。ホストC実行で論理色バッファ、6色順×明るさ100/50/0%、減衰、範囲境界、色コピー、バッチ送信回数、整数HSV変換を確認。統合WasmはRV32EC/ILP32E、entry `0x00000000`、ELF flags `0x9`、BIN 2,408 bytes、静的RAM 404 bytes。512-byte stack予約込み916 bytes。NeoPixel未使用時はBIN 348 bytes、`.bss` 0 bytes。いずれもFlash 16 KiB/RAM 2 KiB以内で、未解決シンボルなし。

数値入力は空文字、非数値、NaN/Infinity、符号付き32-bit範囲外を拒否する。textブロックとinline textは数値shadowと同じ完全一致パーサーを使う。範囲外INDEXのno-opでも色入力の検証を省略しない。

Xcratchは`npm ci`、`npm run build:module`、`npm run verify:module`成功。Phase 2の色・HSV・色順・バッチ・色取得は実機未確認。再確認手順は[`standalone-compiler-phase2-hardware-test.md`](standalone-compiler-phase2-hardware-test.md)。

## 現行状況（2026-12-28）

Phase 3を実装。対応opcode、制限とピン競合は[`standalone-block-support.md`](standalone-block-support.md)、設計根拠とWasm資源表は[`standalone-compiler-phase3-plan.md`](standalone-compiler-phase3-plan.md)、実機手順は[`standalone-compiler-phase3-hardware-test.md`](standalone-compiler-phase3-hardware-test.md)。

Windows Node suiteは87/87成功。ホストC演算テストを含む。9個の機能別Wasm fixture（GPIO、入力、ADC、PWM、GPIO+NeoPixel、ADC+NeoPixel、ADC+PWM、統合、空）はすべてリンクし、RV32EC/ILP32E、entry 0、Flash 16KiB/RAM 2KiB以内。Xcratchの最終module build/verify成功。UbuntuテストはWSLアクセス拒否で未実施。Phase 3の基板上のGPIO/ADC/PWM、NeoPixel共存、復帰は未検証。
