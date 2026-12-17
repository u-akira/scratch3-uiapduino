# 単独動作コンパイラ実装タスク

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
