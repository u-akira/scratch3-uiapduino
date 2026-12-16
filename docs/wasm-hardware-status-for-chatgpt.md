# UIAPduino Wasm単独動作検証：最新結果（相談用）

## 目的
Xcratchで作ったプログラムを、ブラウザ内のWasmツールチェーンでCH32V003用ネイティブBINへ変換し、UIAPduino内蔵FlashからPCなしで実行する。最終目標はNeoPixel制御。VMや外付けEEPROM/SDは使わない。

## 確認できたこと

### コンパイル
- riscv-wasm-toolchainでELF/raw BINを生成できる。初期のBraveブラウザ実行では約1.28秒、JS/Wasm資材約39.1 MB（圧縮release約64.4 MB）。
- Wasm ELFはRISC-V machine 0xf3、flags 0x9（RVC/RVE）、ISA属性rv32e2p0_c2p0_zca1p0。
- 初期GPIO BINは164 bytesだったが、実機点滅しなかった。

### 原因調査と修正
- CH32V003はユーザーFlashを物理アドレス0x08000000に持ち、起動時に0x00000000へaliasする。
- 旧PoCは0x08000000基準でリンクしていた。reset aliasのPC=0から起動すると、startupが設定するSPが0x18000800となり、実SRAM 0x20000000–0x200007ffの外を指す。
- 遅延ループは機械語に存在し、GPIOレジスタ設定も仕様に一致。旧BINはGPIOを切り替えた後にstack上の遅延カウンタを使うため、停止してLEDが点灯状態に見えた可能性が高い。
- PoCリンカを実行alias 0x00000000基準に修正。raw BINの物理書込先は従来どおり0x08000000。CH32V003向けch32funリンカもFLASH origin=0x00000000。
- Flash aliasとstackの説明を含む静的解析をdocs/neopixel-standalone-wasm-feasibility.mdに記録。

### 修正版GPIO診断BINの実機結果
- D2/PC0内蔵LEDのパターン：しばらく点灯、短点滅3回、消灯を反復。
- Wasm BINサイズ248 bytes、SHA-256 1129cc4b64929063d069d9ea6bcc872bb655e91a149a67cf5d0d6ab787cdbaae。
- ELF entry/loadは0x00000000、Flash .text 248 bytes、RAM .data/.bss 0 bytes。Wasm ELF逆アセンブルでSP=0x20000800となることを確認。
- WebHIDフラッシャはstep 7, 256/256 bytesと表示。書込み・照合に成功し、bootloaderからアプリ起動を要求。
- ユーザーが実機でLEDパターン点滅を確認。
- さらにPCから切断し、電源だけでも点滅を確認。電源を切って再接続した後も点滅した。
- これによりWasmツールチェーン生成のネイティブBIN起動、GPIO動作、PCなし単独動作、電源再投入後の再起動を確認済み。修正前のBINが点滅せず、alias修正版が動いたため、リンクorigin/Flash alias不一致が旧不動の主因だったという見立てを強く支持する。
- テスターはないため電圧や波形を独立測定していない。NeoPixelは未接続・未検証。

## 書込み・復旧状態
- 現在のボードはPC0診断専用ファームウェアで起動中。通常のXcratch WebHID通信機能は含まないため、Xcratchで使うには復元BINを書き戻す必要がある。
- 復元BIN: sketches/ScratchUiapduino.ino.bin、12204 bytes、SHA-256 16e3f82d30db48e26d0f4108158a44c8bc9141c84c390204c5021100ba35375b。
- 復元BINの書込みと照合、復元後のXcratch D2ブロック点滅は実機確認済み。書込みはWebHID検証ページから明示操作する。新たな書込みをする場合は対象BIN/hashと復旧手順を照合する。
- flash-test.htmlは旧誤リンク画像の操作を削除し、修正版診断BINと復元BINだけをhash照合するよう更新済み。書込みページを開いただけでは書き込まれない。現在の診断BINも既に実機に書込み済みなので、再書込みは不要。

## 主要ファイル
- 調査報告: docs/neopixel-standalone-wasm-feasibility.md
- PoC README: poc/ch32v003-wasm/README.md
- Wasm診断ソース: poc/ch32v003-wasm/src/main-pc0-diagnostic.c
- linker: poc/ch32v003-wasm/linker.ld
- 診断BIN: poc/ch32v003-wasm/build-alias-pc0-diagnostic/wasm.bin
- 診断ELF: poc/ch32v003-wasm/build-alias-pc0-diagnostic/wasm.elf
- 再ビルド（リポジトリroot, PowerShell）:
  node poc/ch32v003-wasm/build.mjs src/main-pc0-diagnostic.c build-alias-pc0-diagnostic
- 通常のブラウザPoC配信:
  node poc/ch32v003-wasm/serve.mjs
  http://127.0.0.1:8765/poc/ch32v003-wasm/

## 未解決・次の段階
- NeoPixel実機テストは未実施（NeoPixelが手元にない）。
- NeoPixelminの正確なソース、バージョン、ライセンス、Arduino C++依存を確認し、最小のSPI waveformドライバを切り出す必要がある。
- NeoPixel向けにはCH32V003起動初期化、クロック、割込み方針、タイミングを検証する。
- Browser compile pageの新alias linkerでの実ブラウザ再実行は未確認。WasmツールチェーンをNodeから実行して生成した修正版BINは実機確認済み。
- Scratch blocksからC/IRへ変換する部分、未対応ブロック検出、コンパイラ資材のoffline配布は未実装。

## 相談したいこと
上記の実機合格を前提に、NeoPixelへ進むための実装手順、NeoPixelmin再利用と最小SPIドライバ抽出の選択、次の安全なPoC合格基準をレビューしてください。
