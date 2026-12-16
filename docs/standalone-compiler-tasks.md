# 単独動作コンパイラ実装タスク

| 項目 | 状態 | 証拠・残作業 |
|---|---|---|
| 実opcode・入力と既存フラッシャAPIの確認 | 完了 | `scratch3_uiapduino/index.js`, `rv003usbFlasher.js` |
| Scratchブロック → IR | 実装済み | frontend、未対応block ID/target/opcode/reasonを出力 |
| IR → CH32V003 C | 実装済み | D2/PC0、高低、wait、repeat、forever |
| ユニットテスト | 完了 | IR/C/Blocks adapter/extension-compat: 13/13。`math_positive_number`とBOOT切替C生成を含む |
| Wasm WorkerとBIN検査 | 実装済み | RV32EC/ILP32E、machine、entry、flags、範囲、Flash/RAM |
| Xcratch起点のbuild UI | 実装済み | `standaloneBuild` blockから独立画面へCと診断を渡す |
| BIN確認・ダウンロード | 実装済み | サイズ、SHA-256、メモリ量、C表示 |
| WebHID書き込み・復元 | 実装済み | 既存フラッシャでGPIO BIN書込み・復元の実機実績あり。シームレスBINは未書込み |
| Scratch JSON→C→ELF/BIN | 完了 | `generate-from-project.mjs`と固定Scratch JSON。LLVM/Wasm双方で生成 |
| Chrome Worker実行確認 | 完了 | Chrome WorkerでBIN生成。公開Xcratchの実プロジェクトから212-byte BIN生成まで確認 |
| Xcratch外部拡張単体Rollup | 完了 | `node ./node_modules/rollup/dist/bin/rollup -c ./scripts/rollup.config.mjs` 成功。VM本体ビルドなし。missing VM importsを拡張ローカル互換層へ置換 |
| Xcratch実画面での外部拡張起動・ビルド画面 | 未確認 | module出力は確認済み。loader本体はcheckoutに含まれず、公開Xcratch画面でpopup/postMessageまで未確認 |
| ライセンス済み資材の公開 | 保留 | 上流ライセンス・再配布条件確認が必要 |
| V1.3リセットボタンでシームレス書き込み | 実装済み、実機未確認 | 起動時BOOT_MODE設定、リセット時PFIC system reset、PD3 LOW。初回は従来のブートモード導入が必要 |
| NeoPixel | 未実装 | 実物がないため実機検証しない |
