# UIAPduino NeoPixel 単独動作とブラウザ内コンパイルの技術調査

> **最新状況（2026-12-15）:** 本文前半の調査時点・旧PoCアドレスに関する記述は、末尾の「Xcratch統合PoCの追記」で更新されている。CH32V003の実行Flash aliasは`0x00000000`、raw BINの物理書き込み先は`0x08000000`。旧aliasで作ったBINは再使用しない。修正版PC0診断BINは実機点滅確認済みで、標準ファームウェアへ復元済み。Scratch JSON→C→Wasm→BINとChrome Worker smokeも成功している。新しいScratch生成BINは実機未書き込み。

調査日: 2026-12-14  
対象: `scratch3-uiapduino` 作業ツリー、公開されている関連リポジトリとツールチェーン

## 結論

**技術的には実現可能性が高い。** CH32V003 の RV32EC / ILP32E 対応を明示した GCC 15.2 の Wasm ツールチェーンが公開されている。コンパイラはブラウザ内で ELF を作成し、`objcopy` で BIN にできる。ただし、コンパイラ一式は MCU 固有の startup、レジスタ定義、リンカスクリプト、NeoPixel ドライバを含まない。これらを用意してから、実際に生成した ELF の ISA 属性・リンク配置・容量を検証する必要がある。

現行 WebHID フラッシャは、`1209:B803` の rv003usb ブートローダが動作していれば、入力された BIN を Code Flash の `0x08000000` から書き込む構造である。CH32V003 の rv003usb はアプリ領域と別の System memory にあるため、アプリを書き換える処理はブートローダを上書きしない設計と整合する。**既存基板での独自 BIN 書込みと復帰手順は未検証**であり、PoC の実機書込みは行っていない。

今回、開発用 GCC / Clang / `arduino-cli` は実行環境で見つからなかった。Wasm リリース資材もローカルに存在しない。このため ELF/BIN を実際に生成して比較する PoC 1・2 は未実施であり、ビルドサイズ、ブラウザ実行時間、配布サイズを実測値として報告できない。既存コードは変更せず、本報告書のみ追加した。

## 1. 現行アーキテクチャ

```text
Xcratch Scratch blocks
  └─ scratch-vm extension (index.js)
      └─ uiapduinoProcessor.js: WebHID Feature Report commands
          └─ UIAPduino sketch: command dispatch and peripheral control
              └─ CH32V003 + NeoPixelmin (SPI1 MOSI, D8/PC6)

Firmware update:
Xcratch flash block -> rv003usbFlasher.js -> WebHID 1209:B803
  -> rv003usb bootloader -> CH32V003 Code Flash (0x08000000..0x08003fff)
```

| 対象 | 現行実装と参照位置 |
|---|---|
| NeoPixel ブロック定義 | `scratch-vm/src/extensions/scratch3_uiapduino/index.js:951-1036` に NeoPixel の opcode 定義、`1838` 付近にブロック配列、`3912-4159` に実装。API は初期化、明るさ、色、RGB/HSV、範囲、全灯、消灯、ずらし、減光、虹、表示、バッチ表示、色レポーターを含む。 |
| WebHID コマンド | `scratch-vm/src/extensions/scratch3_uiapduino/uiapduinoProcessor.js:305-331` に `NEO_BEGIN=0x60`、`NEO_SET=0x61`、`NEO_FILL=0x62`、`NEO_SHOW=0x63`、`NEO_BRIGHTNESS=0x64`。通常の I/O は同ファイル内のコマンドキューから Feature Report で要求し Input Report で応答を受ける。USB Low Speed は IN/OUT パケット最大 8 byte。関連する HID 通信仕様は [uiap-hid-web README](https://github.com/tarosay/uiap-hid-web)。 |
| 通信の役割 | PC 接続中は Scratch 側が状態・色計算を持ち、変更を USB コマンドで基板に伝える。基板に Scratch VM はない。単独版では同じブロックを別バックエンドに通し、ループ/待機/色計算を MCU 上の C に生成する必要がある。 |
| NeoPixel 物理制御 | `sketches/ScratchUiapduino/ScratchUiapduino.ino:298-309, 633-727`。`NeoPixelmin` が SPI1 MOSI で WS2812 波形を作る。DIN は D8/PC6 固定、DMA は利用しない。SCK/MISO/NSS は NeoPixel 出力には使わない。ライブラリは `arduino_core_ch32` v1.2.12 の `NeoPixelmin.h`。 |
| NeoPixel タイミング | `NEOPIXELMIN_ATOMIC` により `show()` 中に割込みを禁止する。ソフトウェア USB の ISR が WS2812 の 50 µs リセット条件を越えて信号を壊すため。64 LED 最大、RGB バッファ 192 byte。`docs/scratch3-uiapduino-neopixel-blocks-spec.md:433-450`。 |
| スケッチビルド | `sketches/ScratchUiapduino/sketch.yaml:23-31` が `UIAP_HID:ch32v:CH32V003`、ボード設定、Arduino core v1.2.12 を指定。ルート `build-scratch3-uiapduino.ps1` が既存 `.bin` を作り、`xcratch/scripts/embed-bin.mjs` で拡張へ埋め込む構成。これは Arduino/core 環境のビルドであり、裸の C 向け startup/linker をそのまま提供するものではない。 |
| 既存ファーム容量 | NeoPixel仕様書 `docs/scratch3-uiapduino-neopixel-blocks-spec.md:601-614` と `README.md:1224-1246` の測定表: Flash 12,040 / 16,384 byte (73%)、RAM 744 / 2,048 byte (36%)。作業ツリーの同梱 BIN は 12,204 byte (`sketches/ScratchUiapduino.ino.bin`)。容量表は Arduino-core ビルドの記録であり、新規 Wasm 生成物の値ではない。 |
| フラッシャ | `scratch-vm/src/extensions/scratch3_uiapduino/rv003usbFlasher.js:66-70, 371-425`。VID/PID `1209:B803`、Flash base `0x08000000`、容量 16,384 byte、64-byte単位。BIN を64 byte境界へ `0xff` padding し、容量超過を拒否、対象範囲の差分検証後に必要な chunk を書き、再照合する。汎用 ELF/HEX ではなく、**Code Flash base からの raw BIN**入力。
| 通信用ファームとブートローダ | `index.js:2511-2547, 2581-2620` はアプリ側 `D004` を切断し、別 HID デバイス `B803` を探してフラッシュする。CH32V003 の rv003usb は `B803` の書込みモードとして現れ、書込み後は `D004` 通信スケッチに戻る。ブートローダ領域は CH32V003 の System memory (0x1FFFF000 領域、1,920 byte)で Code Flash と分離される。[CH32V003 RM](https://ch32-riscv-ug.github.io/CH32V003/datasheet_en/CH32V003RM.PDF)、[rv003usb bootloader の領域/モード資料](https://github.com/ch32-riscv-ug/wch-protocols/blob/main/protocols/custom-bootloader.ja.md)。 |

### NeoPixel ドライバの再利用

既存 Arduino-core 版 `NeoPixelmin` の SPI1 設定とビット送出は技術的に再利用候補だが、Wasm の C ドライバとしてそのままリンクできるとは確認できていない。Arduino クラス依存部分を薄い `neopixel_ch32v003.c` / `.h` に置き換え、CH32V003 の SPI1 と SysTick/短い待機を直接扱う移植が堅実。初期版は既存の D8/PC6、GRB順、明るさ、`show()` の割込み禁止を合わせる。

Scratch PC 実行と単独実行は同じ NeoPixel ブロック定義を共有し、実行先だけを切替える。リアルタイムモードでは既存の WebHID コマンドバックエンド、単独モードでは IR 実行を C に変換するバックエンドを使用する。ハードウェアの出力順序と色変換を共通仕様にする。

## 2. Wasm ツールチェーン調査

### 候補比較

| 候補 | CH32V003 / ISA・ABI | 起動・配置 | ブラウザ適性と評価 |
|---|---|---|---|
| [NoNamedCat/riscv-wasm-toolchain](https://github.com/NoNamedCat/riscv-wasm-toolchain) | README の multilib 表に `rv32ec` / `ilp32e` を明記。GCC 15.2 / Binutils 2.44 / newlib 4.5.0。対象の ISA/ABI に最も合う。 | README の「Extending to a board」で、デバイスヘッダ、startup、チップ別 linker script、デバイスライブラリは利用アプリ側が用意すると明記。GCC/as/ld/objcopy で C→ELF→BIN が可能。 | 第一候補。C のみなら cc1、as、ld、objcopy と必要な sysroot が必要。配布は Emscripten モジュールと sysroot。HTTP取得後 Cache API/IndexedDB に保存する説明あり。ブラウザではコンパイルごとにファイルを仮想FSへロードする。配布総容量、コンパイル所要時間、完全オフライン挙動はREADMEに数値なし。GitHub 上に独立 LICENSE が見当たらず、同梱再配布条件を確定する前に権利表示とGCC/Binutils/newlib/Emscriptenの条件確認が必要。 |
| [ch32-riscv-ug/ch32rv-toolchain](https://github.com/ch32-riscv-ug/ch32rv-toolchain) | リリース対象に `rv32ec/ilp32e` と `rv32ec_xwchc/ilp32e` を列挙し CH32V003 対応を明記。[README](https://github.com/ch32-riscv-ug/ch32rv-toolchain#readme)。 | 自前 startup と linker script が必要。README は `-nostdlib -nostartfiles -T your.ld` の例を掲載。ch32fun は GCC 専用フラグ・構文のためそのままのドロップイン代替ではない。 | ネイティブローカル比較用に有力。ブラウザ用 Wasm 配布ではない。複数OS用 clang/lld アーカイブ。LLVM Apache-2.0 with LLVM Exceptions、picolibc BSD系、GDB GPL等を同梱。 |
| [cnlohr/ch32fun](https://github.com/cnlohr/ch32fun) / ch32v003fun | CH32V003 を主対象にする GCC ベースの開発基盤。実際の ISA/ABI は各ビルド設定の `-march`/`-mabi` と ELF flags で確認すべきで、プロジェクト名だけでは適合証明にしない。 | 起動・HAL・リンカ・例を含むのでネイティブ基準ビルドの候補。現行 NeoPixelmin は Arduino core 向けなので依存を解消する必要あり。 | ローカル reference build に適する。ブラウザで動く Wasm 版でないため、参加者PCには配布しない。ch32fun ライセンスは個別サブディレクトリの LICENSE を含め実装時に監査。 |

### 対応済みと未確認の分離

- **確認できたこと:** Wasm GCC ツールチェーンの宣言上、RV32EC / ILP32E multilib がある。GCC の各工程で裸の RISC-V ELF / Intel HEX を生成する構成、ELF→BIN の `objcopy` 工程が説明されている。[README ISA表・工程](https://github.com/NoNamedCat/riscv-wasm-toolchain#supported-isas)
- **未確認:** 公開リリースをこの作業環境で取得して実行したこと、生成 ELF の `e_flags` に RVE/RVC が付くこと、WCH固有 `XW` の有無、CH32V003向け startup/linker と実機起動、生成BINを既存フラッシャで書くこと。
- **ABI注意:** `rv32ec` / `ilp32e` と `rv32ec_xwchc` は別のコード生成設定。CH32V003上の実際のコア/既存Arduino ELFと比較してフラグを確定する。RV32IMAC/ILP32等で代用しない。
- **startup/linkerに必要な具体作業:** reset entry と `.data` の Flash→RAM copy、`.bss` zero、stack top、必要なら trap/vector、クロック初期化方針。linker script は Code Flash `0x08000000` から 16KB、SRAM `0x20000000` から 2KB を定義し、`.text/.rodata`、`.data` load address、`.bss`、stack、heap の重なりを link-time assert する。rv003usb の System memory はこのアプリ linker の出力先に含めない。
- **容量:** 16KB Flash/2KB SRAM を前提とする。コンパイラ本体はブラウザRAM/ストレージに保持し、マイコンFlashへ格納しない。ユーザーCは動的割当てや大規模 libc を避け、コンパイル後の ELF map と `size` で上限を検査する。
- **オフライン/サイズ/速度:** キャッシュすれば2回目以降のオフライン実行を設計可能だが、初回ネットワーク取得は必要。サービスワーカーまたは明示的なCache API保存、バージョン固定、改ざん検証、オフライン時のキャッシュ不足UIが必要。公開READMEはWasm配布サイズ、ブラウザでの実コンパイル秒数を提示していないため、PoCの計測項目にする。README記載の20–45分は開発者がツールチェーン自体をビルドする時間で、作品のブラウザコンパイル時間ではない。

## 3. WebHID書込み・ブート・復帰の安全性

| 確認点 | 判定 |
|---|---|
| 任意BINか | フラッシャ関数の入力は `Uint8Array` の raw BINで、形式チェックはサイズ中心。最大16KB、64 byte padding、base `0x08000000` 固定。ELF/Intel HEX は直接入力できない。任意バイナリを焼けるが、実行可能性の保証はない。 |
| ブートローダ保護 | CH32V003 rv003usb の領域は Code Flash とは別の 1,920 byte System memory。フラッシャは Code Flash baseから16KB範囲にのみ書くので、アドレス構造上は rv003usb を維持する。実基板での保護動作は未検証。 |
| 単独版書込み後に書込みモードへ戻れるか | 現行の拡張説明では、書込みモードには「基板のボタンを押しながらUSBを接続」して手動で入る。フラッシュ済みアプリが WebHID を持つ必要はなく、電源再投入時にブート選択操作で B803 を出せる設計。ただし現行単独スケッチはその操作を未実装/検証しておらず、対象 UIAPduino のボタンと復旧手順の実機確認が必須。ローカル仕様は `docs/scratch3-uiapduino-flash-block-spec.md:61-84`。 |
| USB機能のないアプリから復帰 | WebHID通信は不要。USB再接続時にハードウェアボタン操作でブートローダに入れればよい。アプリ自身からのソフトウェア切替は便利だが、NeoPixel専用ファームではハードウェア手順を復旧経路として残す。 |
| 器具なしで復帰 | 既存仕様のボタン+USBケーブル操作が利用できれば追加書込み器具は不要。ただし初回に rv003usb が書かれていることが前提。ブランク品/ブート領域破損時の初期導入は別の SWIO/WCH-Link 等が要る可能性がある。 |
| 書込み失敗時 | B803 の bootloader が応答する限り同じ手順で再度書ける。電源断や通信断時の再接続後再書込みが最優先復旧。失敗中の電源断を避ける表示、CRC/SHA検証、firmwareサイズ・ターゲット・ベクタ検査、書込後照合が必要。現行フラッシャはチャンク単位の読戻し比較とリトライを行うが、アプリ適合性の検査はしていない。 |
| 子ども向け操作 | 通常モードから「単独プログラムを書込む」→成功後にUSBを外す、戻すときは「ボタンを押しながら挿す」→既存拡張で通信スケッチを再書込む、をガイドする。ボタン位置や押し時間をUIAPduino実機で確認し、イラストと段階表示を作る。 |

**安全上の保留点:** ブートモードへの入退出は仕様記述と上流のboot area構成から推定できるが、現物UIAPduinoでの試験はしていない。本調査ではボードに書込みを行っていない。最初の書込みPoCは、バックアップできる既知良品・復帰操作を確認した評価機に限定する。現行フラッシャへ未検証BINを渡す試験はしない。

## 4. Scratch構造からC生成する設計

| 方式 | 利点 | 弱点 | 判断 |
|---|---|---|---|
| Scratch VMの内部ブロックを直接読む | 実行中のBlock ID、入力、接続を取得しやすい。変数名等の解決にもVM情報を活用できる。 | VM内部形式やランタイムAPIに密結合。Xcratch拡張からプロジェクト全体の静的コンパイル境界を作りづらく、実行中変更への対応が複雑。 | PoCで情報取得に限り利用可。変換の中核にしない。 |
| ScratchプロジェクトJSON (`.sb3` のproject.json) を読む | 保存物のブロック接続、opcode、field、mutation、変数を静的解析できる。VM起動と切り離せる。 | 拡張ブロックのopcode・mutation解釈を拡張と同期する必要がある。値の型変換やScratch実行意味論を独自実装する必要。 | 将来のファイル入力としてサポート可能。直接C出力にはしない。 |
| 中間表現(IR)へ変換後にC生成 | Scratch AST/XML/JSONやVM構造を変換層で隔離でき、静的検査・対象機能エラー・別ターゲットを実装しやすい。ホスト実行にも将来IRを使える。 | 最初にopcode→IRの意味対応が必要。 | **推奨。** XcratchのブロックモデルからIRを作り、検査してC emitterへ渡す。コンパイラは C→ELF/BIN のみを担当。 |

PoCのIR例:

```text
Program
  InitNeoPixel(count=12, pin=D8, order=GRB)
  Loop
    SetAll(rgb=(255,0,0)); Show; WaitMs(500)
    SetAll(rgb=(0,0,255)); Show; WaitMs(500)
```

IR層で unsupported opcode をエラー一覧にし、ブロック名・スプライト名・位置を示して、**1件でも未対応ブロックがあればコンパイルと書込みを止める**。Scratchの「ずっと」「繰り返す」「もし」「変数」「演算」「自作ブロック」は、ループ、分岐、固定幅整数/浮動小数点ポリシー、関数/インライン化に下ろす。コスチューム、音、画面、ネットワーク等のScratch VM依存ブロックは明示エラー。

既存 NeoPixel ブロックの同一opcodeを維持する。PC実行時は既存 processor、単独ビルド時は同じブロック仕様に対応したIR builderを使う。拡張ID `uiapduino`、URL、現行opcodeの意味は維持し、単独書込み操作は別ブロック/画面として追加する。

## 5. PoC実施状況・再現方法

### PoC 1・2: 現状はコンパイル未実施

環境確認では `riscv*-gcc`、`clang`、`llvm-objcopy`、`arduino-cli` を発見できず、ツールチェーンのWasｍ配布物も作業ツリーにありませんでした。ネットワーク取得済みの資材に依存して成功と装うことはせず、次の理由によりコンパイル測定は保留です。

1. まず GCCネイティブ版 (ch32fun または同等の GCC 15.2 multilib) で評価用 C と CH32V003用 startup/linker をビルドする。
2. `readelf -h -A` または `llvm-readelf -h -A` で ELF32 little-endian / RISC-V / RVE / RVC / ABIを確認。`size` と linker map で Flash/RAMを確認。
3. `objcopy -O binary` で raw BIN化。BIN先頭がアプリの実行起点と合うこと、長さ≤16384、ELF LOAD segmentが Code Flash/SRAM領域だけに収まることを自動検査する。
4. Wasm版の同一ソース・同一 startup/linkerをコンパイルし、ELF flags、セクション配置、実行コードを比較する。オプション差以外の差がないことを確認する。
5. Wasmファイル/JS/sysroot総配布量、冷キャッシュ/温キャッシュコンパイル時間を主要ブラウザで測定。Cache API保存後のオフライン新規リロードで再コンパイルできるかも確認する。
6. ここまで通過後、評価用基板でブート復帰手順を確かめてから、実機書込みを別途承認・実施する。

コンパイル入力の最小例（未ビルド、擬似API。NeoPixel実ドライバとstartup/linker未接続）:

```c
int main(void) {
    neopixel_init(12, 8); /* D8 / PC6 */
    for (;;) {
        neopixel_fill(255, 0, 0);
        neopixel_show();
        delay_ms(500);
        neopixel_fill(0, 0, 255);
        neopixel_show();
        delay_ms(500);
    }
}
```

### PoC 3: Xcratch連携設計のみ

既存ブロック/拡張の変更は行っていない。IR例、未対応ブロックのfail-closed方針、バックエンド分離を上記設計とした。小さな独立デモを追加する場合は、最初は `.sb3` の固定NeoPixel例をIR化し、C文字列を表示・ダウンロードするだけの静的ページが適切。WebHID書込みボタンはビルド検証と実機復帰試験後に有効化する。

## 6. 推奨アーキテクチャと実装順

1. **ネイティブ基準を確立:** CH32V003のrv003usb運用前提を変えず、裸Cのreset/startup、リンカスクリプト、NeoPixelドライバを最小構成で用意。GCCのISA/ABI/ELF flagsとサイズ測定を再現可能にする。
2. **NeoPixelの移植分離:** SPI1/D8、GRB、固定LED数上限、割込み禁止区間、delayを小さなMCU HALに閉じ込め、Arduino依存をなくす。最初は固定LED数の赤青点滅。
3. **Wasm toolchain検証:** RV32EC/ILP32Eの Wasm リリースを取得して、PoC 1とバイト/セクション比較。各モジュールを HTTPS 配信・キャッシュし、規定版/ハッシュを固定。オフラインでも利用できる配布方法を確認する。
4. **IR builderと静的検査:** NeoPixel最小opcodeだけを実装し、未対応ブロックを全部報告して書込み禁止。Scratchプロジェクトを変えずリアルタイム拡張が従来動作することを保つ。
5. **生成物検査:** 対象MCU、ELF attributes、load addresses、Flash/RAM上限、BIN長、書込みアドレスを確認。コンパイラ出力をフラッシャに直接渡さず、検証済み成果物だけを通す。
6. **モード切替UI:** 通常モードとの相互変換、物理ボタンとUSB接続の表示ガイド、進行表示、失敗時の再試行を実装。アプリにWebHIDを要求せず、既存bootloaderへの手動復帰を提供。
7. **評価機でPoC書込み:** 既知の通信ファームを再書込み可能であることを先に確認。承認された評価機でのみ単独BINを焼き、NeoPixel動作、USB抜線動作、B803復帰、通信ファーム再書込みを確認。
8. **ブロック範囲拡大:** GPIO、PWM、ADC/センサー、変数、分岐、繰り返し、ユーザー定義ブロックをIR命令として増やす。Scratch VM依存機能は明示的な非対応理由を維持。

## 7. 未解決事項

- UIAPduino個体でのboot button挙動、電源投入タイミング、初回rv003usb導入方法の実機確認。
- Wasm toolchain の最新Release assetサイズ、ライセンス表記/再配布責務、ブラウザへの完全配布条件。README記載ページには容量やコンパイル時間の測定値がない。
- Wasm実行環境（Chrome/Edge、CSP、Wasmメモリ上限、モバイル非対象方針）とオフラインキャッシュ寿命。
- CH32V003の正確な startup、クロック、割込み、stack/heap設定。Arduino coreの `NeoPixelmin`を直接再利用するか、SPIコードだけ抽出/移植するか。
- Wasm GCCの実際のELF `e_flags`、RVE ABI、対象ボードの既知正常ELFとの互換性。
- LED電源/信号レベル/接地と安全なLED数上限。既存実装の64 LEDはRAM制限値であり、外部電源や配線の電流制限を保証しない。
- 変数型とScratch演算の意味をどこまでCで一致させるか。浮動小数点を使うとFlash/RAM増加がある。
- 生成ファームの中断耐性、校正された画像署名/ハッシュ、フラッシャに入れる前のELF/BIN検査。

## 8. 変更・検証の記録

- 変更: 本ファイルのみ。
- 既存拡張、ファームウェア、公開ID/URL、デバイスへのFlash: 変更・実施なし。
- 検証: 既存ソース、仕様書、設定、同梱BINサイズ、公開ツールチェーンREADMEを調査。ローカル開発コンパイラは不在。
- 実機結果: 未検証。

## 参考資料

- [scratch3-uiapduino](https://github.com/tarosay/scratch3-uiapduino) — Xcratch/フラッシャ/NeoPixel仕様
- [uiap-hid-web](https://github.com/tarosay/uiap-hid-web) — WebHID/既存のブラウザ内コンパイラ構成例（別方式。Ruby/TinyVMおよびEEPROMを含む機能があるため、このPoCの方式には採用しない）
- [riscv-wasm-toolchain README](https://github.com/NoNamedCat/riscv-wasm-toolchain) — ISA表、Wasm工程、board integration
- [ch32rv-toolchain README](https://github.com/ch32-riscv-ug/ch32rv-toolchain) — clang RV32EC対応、CLI、ライセンス
- [CH32V003 Reference Manual](https://ch32-riscv-ug.github.io/CH32V003/datasheet_en/CH32V003RM.PDF) — Flash/SRAM/system memory
- [rv003usb boot area資料](https://github.com/ch32-riscv-ug/wch-protocols/blob/main/protocols/custom-bootloader.ja.md) — ブート領域とモード切替

## 9. Follow-up: CH32V003 Wasm compile PoC (2026-12-14)

The earlier statement that PoC 1/2 had not run records the initial investigation. This follow-up adds an isolated GPIO blink PoC and actually generated ELF and raw BIN using both a local native reference toolchain and the browser-capable Wasm toolchain. Existing Xcratch code and production firmware were not changed; no board was flashed.

See [the PoC README](../poc/ch32v003-wasm/README.md) for prerequisites and repeatable commands. Sources are [main.c](../poc/ch32v003-wasm/src/main.c), [startup.s](../poc/ch32v003-wasm/src/startup.s), and [linker.ld](../poc/ch32v003-wasm/linker.ld). Run `node poc/ch32v003-wasm/build.mjs` to rebuild both outputs. Run `node poc/ch32v003-wasm/serve.mjs` and open `http://127.0.0.1:8765/poc/ch32v003-wasm/` for the standalone browser compiler page; it uses a Web Worker and shows diagnostics, Flash/RAM use, and ELF/BIN downloads.

| Result | Native reference | Wasm toolchain |
|---|---:|---:|
| ELF / raw BIN | 5,020 / 160 bytes | 5,028 / 164 bytes |
| Flash `.text` | 160 bytes | 164 bytes |
| SRAM `.data + .bss` | 0 bytes | 0 bytes |
| BIN SHA-256 | `b428fc8658a9c59c6c9f8d17d89731817556ffea9f0626f48b12e551054d1853` | `9241b3ca85b7eb4beb9ea4021c82dc65395253295dce38ca8e3d732aec9a05a9` |

Both ELF files report RISC-V machine `0xf3`, flags `0x9` (RVC + RVE), and ISA attributes `rv32e2p0_c2p0_zca1p0`. Load address starts at `0x08000000`; stack top is `0x20000800`. The Wasm ELF load range is `0x08000000..0x080000a4`, within 16 KiB Flash. The BIN files differ because the native and Wasm pipelines use different code generators. The page was compiled in Brave successfully in about 1.28 seconds including module startup on the tested machine. Its five compiler `.js` + `.wasm` assets total 39,093,927 bytes; the release archive is 64,374,131 bytes.

This confirms that a browser-executed Wasm toolchain can emit an RV32EC/ILP32E ELF and a layout-checked raw BIN. It does not confirm that startup, clock setup, or GPIO behavior runs on physical hardware, or that the BIN is compatible with the UIAPduino bootloader. The GPIO-success follow-up did not add NeoPixel support: `NeoPixelmin.h` was not present in the workspace, and the exact v1.2.12 source/license and its Arduino C++ dependencies were not verified. Obtain and inspect that source first, then isolate the minimum SPI1/PC6 waveform implementation and compile it under the same target constraints.

Next-step decision: **browser-native BIN generation PoC succeeded; hardware flashing should wait for separate NeoPixel-driver, startup, and recovery-path validation.**

## 10. 実機検証に向けた事前確認 (2026-12-15、書き込み未実施)

### PoC BINの静的確認

対象は `poc/ch32v003-wasm/build/wasm.bin`。サイズ164 byte、SHA-256 `9241b3ca85b7eb4beb9ea4021c82dc65395253295dce38ca8e3d732aec9a05a9`。対応ELFは `build/wasm.elf` で entry `0x08000000`、`.text` は `0x08000000` から164 byte、RISC-V flags `0x9` (RVC/RVE)、ISA属性 `rv32e2p0_c2p0_zca1p0`。LOAD segment以外に初期化データはなく、`.data`/`.bss` は0 byte。Flash容量16 KiBとSRAM 2 KiB内である。

`startup.s` の `_start` がFlash先頭に配置され、spを `0x20000800` に設定し、.dataコピー/.bssクリア後に `main` を呼ぶ。`.data`/`.bss` が空のため実際の初期化ループは即時通過する。`main.c` はHSI既定24 MHzを前提にクロックを変更せず、RCC APB2のGPIOCクロックbit4を有効化し、GPIOC CFGLRのPC6 nibbleを `0001` (10 MHz push-pull出力) に設定、GPIOC OUTDR bit6を反転する。busy-loop遅延は時間校正されておらず、約500 msとは主張できない。割込み/タイマを有効化しないため割込みベクタテーブルは置いていない。したがって本BINは「割込みなしで reset後にmainを実行するGPIO試験」専用で、割込みを必要とするNeoPixel制御の起動コードとしては未完成である。

命令列を `llvm-objdump -d poc/ch32v003-wasm/build/wasm.elf` で確認した。最初の命令はspを設定するPC相対アドレス計算で、entryとBIN先頭が一致する。リンクスクリプトはFlashを `0x08000000..0x08003fff`、RAMを `0x20000000..0x200007ff` と定義する。これらは静的検査であり、実機のreset遷移、HSI条件、GPIO電圧/周期を観測した結果ではない。

### フラッシャと復旧イメージ

既存 `scratch-vm/src/extensions/scratch3_uiapduino/rv003usbFlasher.js` は任意 `Uint8Array` を受け取るが、既存Scratch UIのflash block自体は拡張に埋め込まれた既定スケッチを選ぶ設計である。フラッシャはアプリFlash base `0x08000000`、上限16,384 byte、64-byte page単位。入力を64 byte境界まで `0xff` paddingし、対象pageを読み出して差があればそのpageを消去・書込み・再検証する。PoC BINは192 byte、先頭3 pageだけを対象にする。システムメモリのrv003usbはこのCode Flash範囲外に置かれ、フラッシャ処理はwhole-chip eraseを呼ばない。末尾以後を一括消去する処理でもない。フラッシャは正常終了時にbootloaderのrun-app機能も呼ぶ。

復旧用BINはリポジトリの `sketches/ScratchUiapduino.ino.bin` (12,204 byte)、SHA-256 `16e3f82d30db48e26d0f4108158a44c8bc9141c84c390204c5021100ba35375b`。拡張同梱 `scratch-vm/src/extensions/scratch3_uiapduino/sketchBin.js` の `SKETCH_BIN_SIZE=12204`、`SKETCH_BIN_SHA256` と一致した。PoC書込み後はユーザFlash先頭192 byte相当が変わるため、元に戻す際はこの復旧BIN全体を再フラッシュする。復旧手順は追加プログラマを使わず、基板ボタンを押したままUSB接続しすぐ離す既存手順で `1209:B803` の書き込みモードを再度起動し、復旧BINを64-byteページで書き戻すこと。通常モードは `1209:D004` として戻る想定。復帰動作そのものは実機で未確認。

### 検証用ページと書き込み前チェック

[`flash-test.html`](../poc/ch32v003-wasm/flash-test.html) は既存 `rv003usbFlasher.js` を呼び出す独立ページ。PoC BINと復旧BINをfetchし、サイズ/SHA-256をブラウザで照合してからボタンを有効にする。ページ表示やBIN検査では書き込まない。対象ボタンのクリックだけが書き込みを開始し、WebHID選択は `1209:B803` に限定される。`node poc/ch32v003-wasm/serve.mjs` で配信し、`http://127.0.0.1:8765/poc/ch32v003-wasm/flash-test.html` を開く。

承認前に実機で行う範囲: (1) 検証専用機であることを目視確認、(2) 電源/USB接続と基板ボタンを確認、(3) ボタンを押しながらUSB接続してすぐ離す、(4) WebHIDデバイス選択に `1209:B803` が出ることだけを確認する。ここで停止し、ブラウザ選択をキャンセルしてからユーザーが対象BINのSHA-256と復旧BINを確認する。`1209:B803` が出ない場合、別PID/デバイスを選ばず中止する。

### 次の操作と判定

現状は事前準備が整い、書き込み承認待ち。承認後にだけPoC書込みボタンを押し、PC6をオシロスコープ/ロジックアナライザまたはLED回路で確認する。次にUSBを抜いた電源単独の点滅、電源再投入後の点滅を確認する。復旧はUSBを抜き、ボタンを押したまま再接続してB803を再確認し、復旧BINを書き込み、`1209:D004` の再列挙と既存拡張との接続を確認する。各段階の結果は未確認であり、この報告書追記時点では実機書き込みを停止している。

現行UIAPduino基板のボタンでROM書き込みモードへ再進入できることはリポジトリの手順に記載がある。ただし、オプションバイト/ブートモード状態を変えた個体、ボタン故障、USB配線損傷などの異常時に器具なしで復旧できる保証はない。このPoCフラッシャ自身はオプション設定や全消去コマンドを実行しない。実機復帰不能が判明した場合の代替はWCH-Link等の外部デバッガになる。

#### 実機確認ログ (2026-12-15)

ユーザー報告: 検証用ページで両BINのサイズ/SHA-256検査が一致。PoC BIN書込みでは `step 7, 192/192 bytes`、書込み・照合成功、bootloaderからアプリ起動要求の表示を確認。その後「LEDは点いた」と報告あり。LEDが周期点滅しているか、PC6/D8接続LEDか、USBを抜いた電源単独状態かは未確認。従って起動の兆候は得られたが、GPIOトグルの動作、単独動作、電源再投入、および復旧はまだ合格判定できない。

ユーザー追記: 観察したLEDは「点灯したまま」。これはPC6のトグル確認としては未合格。PC6/D8はUIAPduino既存配線でWS2812 DINにも使われるため、WS2812/NeoPixelは不正なビット列を受けても最後にラッチした色を保持し得る。LEDの種類と配線を特定し、PC6/D8をロジックアナライザ/オシロスコープで測るか、NeoPixelを外して電流制限抵抗付きの通常LEDで確認する必要がある。PoC命令列はOUTDR bit6をXORしておよそ600,000回のbusy loopを挟むため、リセットが繰り返されていなければ目視可能な周期変化が期待される。USB切断動作・電源再投入・復旧はこの観察だけからは判定しない。

#### 内蔵LED配線の訂正と次の候補BIN (2026-12-15)

UIAPduino Pro Micro CH32V003 V1.3/V1.4の基板資料ではユーザー用LEDは PC0 / D2 (active high)、PC6 / D8 は MOSI と示される ([V1.4 schematic](https://www.uiap.jp/doc/UIAPduino-Pro-Micro-CH32V003-V1dot4-sch.pdf), [board pin reference](https://nrfconnectdocs.nordicsemi.com/ncs/latest/zephyr/boards/uiap/uiapduino_pro_micro_ch32v003/doc/index.html))。従って前のPC6トグルBINで基板のLEDが点灯したことはGPIO動作確認にならない。電源表示LED (LED1) もユーザーLEDとは別である。

確認用に [`src/main-pc0.c`](../poc/ch32v003-wasm/src/main-pc0.c) を作成し、同一startup/linker・Wasm toolchainで第二BINを生成した。出力は `build-pc0/wasm.elf` 5,020 byte、`build-pc0/wasm.bin` 156 byte、Flash `.text` 156 byte、RAM 0 byte、ELF flags `0x9`。SHA-256は `b769f1470a737aae7188408461e2c8fa8e3cc2890a3b858683f72ea56eef16be`。逆アセンブルで GPIOC CFGLR の PC0 nibble=1 と GPIOC OUTDR bit0 のXORを確認した。これは正しい内蔵ユーザーLED候補を対象にするが、実機書き込み・点滅は未確認。

[`flash-test.html`](../poc/ch32v003-wasm/flash-test.html) にPC0版専用の別ボタンを追加し、サイズ/hash検査対象にも含めた。この156-byte BINは先の164-byte PC6 BINと異なるため、書き込みには新BINを対象とする改めての承認が必要。次はページを再読み込みし三つのイメージ照合を確認後、`1209:B803` を再確認し、ユーザーの承認を得た場合だけPC0版を明示書込みする。

ユーザー確認ではPC0版を書き込んだ後も青/オレンジの内蔵表示が定常点灯に見えた。遅延ループが視認しにくい可能性を排除するため、カウントを12,000,000にした [`main-pc0-slow.c`](../poc/ch32v003-wasm/src/main-pc0-slow.c) を作成し、同じWasm toolchain/配置で生成。156-byte BIN SHA-256 `3a93de8e05b7ae34fa34611162e6e4b5587cbee6cd72b7e2aba15a3a0468adc1`、ELF 5,020 byte、Flash 156 byte、RAM 0 byte、flags `0x9`。逆アセンブルはPC0 OUTDR bit0反転と比較値の増加を示す。ページに別ボタンとhash checkを追加した。この遅い版も実機未書込み。新しいhashのため、書込み前に別途承認を得る。

ユーザーによるPC0 slow版の実機結果: 書き込み/照合 `step 7, 192/192 bytes` は成功したが、青色/オレンジ色LEDはいずれも定常点灯に見え、PC0/D2の点滅は確認できなかった。よってGPIO/内蔵LED実機検証は未合格。別基板のB803を選んだ可能性、基板リビジョン/LED識別、実行/リセット状態、信号線を目視だけで観測する限界を切り分けるまで、追加BINの書き込みは保留する。

#### LED識別の補足

対象機が1台だけ接続され、PC0 slow版でも点滅を目視できないとの報告。UIAPduino V1.4公式資料は基板上に青色LED1 (Power)、オレンジLED2 (USB signal)、オレンジLED3 (built-in LED) の3個を区別している。従って「青とオレンジが点灯」だけではPC0/D2のLED3を観測したとは断定できず、これまでの「オレンジ色ユーザーLED」とする記述はLED2とLED3を区別できていなかった。LED1/LED2/LED3の物理位置と、点灯を見たLEDがどれかを確認する必要がある。公式資料は [UIAPduino V1.4製品ページ](https://www.uiap.jp/en/uiapduino/pro-micro/ch32v003/v1dot4) のAnti Dazzling表で色と機能を説明し、V1.4回路図はPC0/D2/BUILTIN-LEDネットを示す。テスターがないためGPIO電圧を独立測定できず、PC0点滅の実機確認は未完了。

ユーザーによる復旧試験: 復旧BINを書き込み、`step 7, 12224/12224 bytes`、書込み/照合成功、アプリ起動要求を確認。復旧BINの最後の未完了64-byte pageまで含むパディング後サイズ12,224 byte (191 pages) と整合する。ユーザー報告ではLED消灯。これは復旧失敗の証拠ではない。`sketches/ScratchUiapduino/ScratchUiapduino.ino` の `setup()` (line 1036) はWebHID/Keyboard/Mouseを初期化するが、PC0/D2の内蔵LEDを点灯させる処理を含まないため、このファームでLEDが消灯状態なのは自然である。`1209:D004`再列挙およびXcratch接続は未報告で未確認。

復旧後のLED判定補足: Scratch用ファームウェアは起動時にPC0/D2を点灯せず、pinMode/digitalWriteコマンド受信時だけ利用するため、標準Xcratch経由で明示的にD2を出力→ON/OFFして比較する。確認手順は、`1209:D004`通常デバイスとして再接続後、既存ブロック「ピン [2] を [出力] にする」、続いて「ピン [2] を [オン]/[オフ] にする」を交互に実行する。これでLEDと既存通信ファームの実機確認ができる。現在はユーザーにD004再接続結果を確認中。


### 12. 実機GPIO点滅不良の静的原因調査 (2026-12-15)

#### 結論

最有力原因はFlash aliasとリンクアドレスの不一致。旧PoCはコードを0x08000000基準でリンクしたが、CH32V003はユーザーFlashを0x00000000にもaliasする。rv003usbはユーザーコードを選択しsystem resetする。reset後にalias側PC=0から旧startupのPC相対命令を実行すると、スタックポインタが0x18000800となる。実SRAM範囲0x20000000–0x200007ffの外である。PC0の旧mainはGPIOをHIGHへ切り替えたあと、遅延カウンタをstackへ保存するため、そこで停止すれば「LEDが点灯したまま」に見える観測と整合する。

静的根拠は非常に強いが、修正BINの実機実行は未実施。これが実機停止の原因と最終確定するには、修正版の実行結果が必要。

#### 起動アドレスの比較

| 項目 | 旧PoC | CH32V003/既存ファーム |
|---|---|---|
| ELF entry / LOAD | 0x08000000 | reset実行側はFlash alias 0x00000000 |
| 旧startup最初の命令 | linked PC 0x08000000でauipc sp,0x18001; addi sp,-0x800 | alias PC=0で実行するとSP=0x18000800 |
| 既存BIN先頭 | ― | vector jumpと値は0x0000xxxx域（例0x1192） |
| ch32fun linker | ― | CH32V00xのFLASH ORIGIN=0x00000000 |
| WebHID書込先 | raw BIN | physical Flash 0x08000000から64-byte page処理 |

CH32V003 Reference Manualは0x00000000をFlash/system memory alias、0x08000000をCode Flashとしている。rv003usb upstream bootloader.c 99–103行はSTATRを0にしsystem resetする。ch32fun/ch32fun.ld 3–5行はCH32V00xのFLASH originを0にする。既存復元BINにも0x00001192等のalias内vector値がある。raw BINをphysical 0x08000000へ書くことは正しいが、ELFの実行アドレスは0x00000000基準にする必要がある。

WCH startup_ch32v00x.S 14–17行はvector tableを開始し、117–172行でgp/sp、.data/.bss、mtvec、SystemInitを初期化する。PoC startupは最小で、vector table、mtvec、gp、clock初期化がない。割込みを使わない単純GPIO動作の必須条件とは限らないが、NeoPixelなど割込み利用前には整える。

#### GPIOレジスタ照合

CH32V003 Reference Manualと照合。PoCのレジスタ指定は正しい。

| 処理 | address / bit | 設定 | 意味 |
|---|---|---|---|
| RCC_APB2PCENR | 0x40021018 bit4 | OR 0x10 | GPIOC clock enable |
| GPIOC_CFGLR PC0 | 0x40011000 bits[3:0] | nibble 0x1 | MODE=01 (10MHz output), CNF=00 (push-pull) |
| GPIOC_CFGLR PC6 | 0x40011000 bits[27:24] | nibble 0x1 | PC6 push-pull output |
| GPIOC_OUTDR | 0x4001100c bit0/bit6 | XOR 1/0x40 | PC0/PC6 toggle |
| GPIOC_BSHR/BCR | 0x40011010/0x40011014 bit0 | write 1 | atomic set/reset for diagnostic |

既存ScratchUiapduino.ino 1133–1144行はpinMode/digitalWriteを処理する。ユーザーは復元後にXcratchのピン2ブロックで内蔵LEDを点滅させた。GPIO address/bit、D2/PC0の対応誤りは旧BIN不動の原因として低確率。

#### 逆アセンブルと遅延

隔離済みllvm-objdump/llvm-readelfでELFを確認した。旧Wasm PC6 ELFはmachine 0xf3、flags 0x9 (RVC/RVE)、ISA属性rv32e2p0_c2p0_zca1p0、entry/load 0x08000000。機械語にRCC 0x40021018 bit4 set、GPIOC CFGLR更新、OUTDR bit6 XOR、無限ループがある。PC0版もPC0 nibble設定とOUTDR bit0反転を生成する。到達可能範囲に不正命令なし。unimpは無限ループの後にあり到達不能。

高速版volatileカウンタ600,000回、低速版12,000,000回は逆アセンブル上に残り、最適化で削られていない。1 iterationがおよそ6命令なら、24MHzで最低約0.15秒/3秒、48MHzで約0.075秒/1.5秒。クロック未測定・待ち時間未考慮の概算だが、速すぎて見えない可能性は低い。BIN paddingは末尾に最大63 byteの0xffを付けるため、先頭実行には影響しない。native/wasm双方の旧BINが同じ問題を持ち、原因はcodegen差でなく共通linker origin。

原因候補順位:
1. Flash aliasとlink originの不一致: 非常に高い。旧SPは0x18000800でSRAM外。
2. stack異常による遅延開始後の停止: 非常に高い二次症状。PC0をHIGHにした後でstack counterを使う順。
3. vector/mtvec未初期化: 低〜中。例外後の症状を悪化させ得るが、IRQなしのGPIOでは主因でない可能性が高い。
4. clock/遅延校正: 低。周期誤差にはなるが、秒単位の点滅が見えない理由になりにくい。
5. GPIO bit/polarity: 低。仕様と一致し、XcratchからPC0を点滅確認済み。
6. RV32EC/ILP32E: 非常に低。ELF flags・機械語ともターゲット相当。
7. padding/flasher/run-app: 低。物理Flashへ書いて照合し、復元BINも起動した。ただし照合はアプリ動作の証明ではない。

#### PoC修正と診断BIN

PoCだけを修正:
- poc/ch32v003-wasm/linker.ld: FLASH originを0x00000000へ変更。raw BINの物理書込先は引き続き0x08000000。
- poc/ch32v003-wasm/worker.js: ELF LOAD検証でalias 0とphysical window 0x08000000を許可。
- poc/ch32v003-wasm/index.html: 実行aliasと物理書込先を区別して表示。
- poc/ch32v003-wasm/src/main-pc0-diagnostic.c: PC0/D2をBSHR/BCRで制御し、約1–2秒点灯、短点滅3回、約0.5–1秒消灯の反復。delay時間は未校正。

再生成コマンド:

    node poc/ch32v003-wasm/build.mjs src/main-pc0-diagnostic.c build-alias-pc0-diagnostic

| | Native Clang | Wasm GCC |
|---|---:|---:|
| ELF / raw BIN | 5192 / 248 B | 5156 / 248 B |
| Flash .text | 248 B | 248 B |
| RAM .data + .bss | 0 B | 0 B |
| BIN SHA-256 | 5eca9d2b20a916327fb62a28e3c59b586d1dff4337d13e01fd4c381895680bfc | 1129cc4b64929063d069d9ea6bcc872bb655e91a149a67cf5d0d6ab787cdbaae |

Wasm ELF entry/loadは0x00000000、endは0x000000f8、flags 0x9、ISA rv32e2p0_c2p0_zca1p0。新startupの最初の命令列はauipc sp,0x20001; addi sp,sp,-0x800で、alias PCからSP=0x20000800を作る。旧SP不整合は静的に解消した。Flash 248B/16KiB、.data/.bss 0B。動作はまだ実機未確認。

新BINは未書込。フラッシャは0xff padding後256B、64-byte page 4枚を処理する。flash-test.htmlは修正版diagnostic BIN（248 bytes、SHA-256 1129cc4b64929063d069d9ea6bcc872bb655e91a149a67cf5d0d6ab787cdbaae）と復元BINを照合する構成に更新済み。両方のサイズ/hashが一致し、確認チェックを入れた後だけ診断/復元ボタンが有効になる。旧GPIO/PC0画像を使う操作はページから削除・無効化した。新BINを実機へ書く場合はhashと復旧手順を提示し、BINごとに改めて明示承認を得る。

復旧BINはsketches/ScratchUiapduino.ino.bin、12,204 bytes、SHA-256 16e3f82d30db48e26d0f4108158a44c8bc9141c84c390204c5021100ba35375b。復旧とXcratch D2点滅はユーザーが実機確認済み。承認後の診断は新BINのみを使い、パターン、USBを外した電源単独、電源再投入後を確認する。失敗時は復旧して停止する。テスターがないため電圧/波形の独立測定はできず、LEDパターンとUSB再列挙が観測限界。GPIO合格後、vector/clockを整備してからNeoPixelへ進む。

参考:
- [CH32V003 Reference Manual: memory map](https://ch405-labs.com/content/files/2024/09/CH32V003RM.PDF)
- [CH32V003 Reference Manual: GPIO](https://ch32-riscv-ug.github.io/CH32V003/datasheet_en/CH32V003RM.PDF)
- [ch32fun linker script](https://github.com/cnlohr/ch32fun/blob/master/ch32fun/ch32fun.ld)
- [rv003usb bootloader source](https://github.com/cnlohr/rv003usb/blob/master/bootloader/bootloader.c)
- [WCH CH32V003 startup source](https://github.com/openwch/ch32v003/blob/main/EVT/EXAM/SRC/Startup/startup_ch32v00x.S)



#### 修正版診断BINの実機結果 (2026-12-15)

ユーザー報告: 修正版PC0/D2診断BINを書き込み、フラッシャ表示は step 7, 256/256 bytes。書込みと照合に成功し、ブートローダからアプリ起動要求。その後、内蔵LEDの点滅を確認した。これはFlash alias向けリンク修正後のWasm生成BINが実機で起動し、GPIO診断パターンを実行したことを示す。最初の点灯だけでなく点滅まで観測できたため、旧BINの起動不良はリンクアドレスとスタック配置不一致が原因だったという仮説を強く支持する。その後、ユーザーがPCなし電源動作と電源再投入後の点滅も確認した（次段落）。

ユーザー追加報告: PCから外し、USB充電器/モバイルバッテリー相当の電源だけで点滅を確認。いったん電源を切って再接続した後も点滅した。よって、修正版Wasm生成BINのPCなし単独実行と、電源再投入後の再起動を実機確認済み。実行結果はstep 7の書込・照合完了に加え、実際のLEDパターン観測による確認である。修正前のBINは点灯後停止、Flash alias基準へ直したBINは点滅したため、Flash alias/リンクorigin不一致が旧不動の主因だったという仮説は実機結果でも強く支持される。

この診断BINはD2/PC0を試す専用ファームで、通常のXcratch WebHID通信機能を含まない。XcratchのPC接続へ戻す場合は、既知の手順でブートモードへ入り、復元BINを書き戻す。NeoPixel単独動作はまだ未検証であり、次段階はNeoPixelminの実装/ライセンスとGPIO/SPI波形設計を確認し、LED実機を用意して同じalias修正済みstartup/linkerでPoCを行うこと。
# Xcratch統合PoCの追記（2026-12-15）

## 実装内容

単独動作機能を既存リアルタイム経路と分離して追加した。既存のopcode `pinMode` / `digitalWrite` と、既存`rv003usbFlasher`を再利用する。新しい `standaloneBuild` command blockは実行時の各ターゲットのScratch block辞書を読み取り、同一originの独立したビルダー画面を開く。通常の接続・「スケッチを書き込む」処理、公開extension ID `uiapduino`、`uiapduino.mjs` URLは変えていない。

frontendはblock graphをIRへ変換し、すべての未対応・不正ブロックについて表示名、opcode、block ID、target名、理由を出す。エラーがあるプロジェクトはコンパイルと書き込みを無効にする。IR v1は緑旗の単一スクリプト、D2/PC0出力、HIGH/LOW、数値リテラル待機、repeat/foreverに限定。変数、式、比較、条件、複数スクリプトは未対応として通知する。

CランタイムはGPIOC clock enable、PC0の10MHz push-pull設定、BSHR/BCRによるHIGH/LOW、busy-loop待機を含む。待機値はクロック校正しておらず、1秒精度は未保証。linkerはFlash alias `0x00000000`、physical flash writeは既存flasherの`0x08000000`を維持。スタック用512 bytesを予約し、.bssとの重なりをlink時に拒否する。WorkerはELF machine `0xf3`、entry `0x0`、flags `0x9`、ロード範囲、Flash/RAM/stack制限を検査する。

独立ビルダー画面はCソース、未対応一覧、build log、Flash/RAM、ELF/BINサイズ、SHA-256を表示し、BINダウンロードを提供する。WebHID書き込みは明示ボタンと確認ダイアログの後だけ実行し、既存 flasher を使用する。復元操作も別ボタンで、復元BIN SHA-256を照合してから書く。**今回の作業では実機書き込みをしていない。** NeoPixelブロックの変換/ドライバも未実装。

## GPIO blink Scratch JSONのビルド結果

再現コマンド:

```powershell
node --test scratch-vm/src/extensions/scratch3_uiapduino/standalone/test.mjs
node poc/ch32v003-wasm/generate-from-project.mjs
node poc/ch32v003-wasm/build.mjs src/main-scratch-blink.c build-scratch-ir
node poc/ch32v003-wasm/run-browser-smoke.mjs
```

`poc/ch32v003-wasm/scratch-gpio-blink.json`はD2を出力にして、foreverの中でHIGH、1秒wait、LOW、1秒waitするScratch 3風プロジェクトJSON。生成Cは`src/main-scratch-blink.c`。ネイティブLLVM経路のELF/BINは5,192/184 bytes（`.text` 184, `.data`/`.bss` 0）、BIN SHA-256 `829aeb4bf82497e32e20db9e3b60d8dabc8fd1a2c2c03d281668f96f35c58037`。Wasm経路のELF/BINは5,172/188 bytes（`.text` 188, `.data`/`.bss` 0）、BIN SHA-256 `c0aae3ac13775083e0cfb68a2c4c59afb151c94a1940fdd8e70a57ee83e6700e`。Wasm ELF entry `0x00000000`, machine `0xf3`, flags `0x9` (RVC/RVE), link/load `0x00000000`; raw BINは物理アドレス`0x08000000`へ書く想定。RAMはstatic 0 + stack reserve 512 = 512/2048 bytes。ネイティブ/WasmのBIN差はコンパイラのコード生成差である。

ローカルbrowser smokeはChrome headlessの実Web Workerで成功、結果 `totalMs=1127.7`, `.text=188`, BIN=188, entry 0, Flash/RAM制限内。39,093,927 bytesのWasm JS/Wasm資材を`.poc/wasm-toolchain`から同一originで読み込んだ。XcratchのRollup統合ビルド自体は未確認: 作業ツリーに固定Scratch VMの全ソースがなく（特に`src/util`とextension-support実装が欠落）、`npm ci --offline`はキャッシュ不足のため完了せず、依存導入後もVM/GUi全体ソースなしではビルドできなかった。したがって実Xcratch画面での新block表示、project-to-runtime block取得、popup起動は未確認。

### Xcratch外部拡張ビルドの再確認（2026-12-16）

前段の「Rollup統合ビルド未確認」はScratch VM内部importが残っていた時点の結果であり、その後の変更で解消した。`index.js`から`extension-support/argument-type`、`block-type`、`util/cast`を直接importせず、外部拡張内の`extension-compat.mjs`に使用するenum文字列とCast 3関数を置いた。Scratch VMのenum定義と一致する値を確認し、Castの数値・文字列・RGB変換を単体テストした。

`xcratch/scripts/sync-block.mjs`で拡張ソースを同期し、`node ./node_modules/rollup/dist/bin/rollup -c ./scripts/rollup.config.mjs`を実行。VM本体をRollup入力に含めず、`xcratch/dist/uiapduino.mjs`（812,058 bytes）を約2.9秒で生成できた。module import、named exports `entry` / `blockClass`、extension ID/固定URL、既存digitalWriteとstandaloneBuildブロックのmetadataをstub runtimeで検証した。`standalone/test.mjs`と`extension-compat.test.mjs`は10/10 pass。

プロジェクト取得は新規にScratch JSON全体を要求せず、拡張constructorに渡るruntimeから各targetの`blocks.getScripts()`と`getBlock()`を使うアダプタを追加した。未対応入力JSON fixture用にplain object mapも残した。`vm.toJSON()`やwindow globalの探索は使わない。Scratch VMの`Blocks`型はこれらのアクセサを提供するが、外部拡張のホスト間で契約されたproject-export APIとは限らないため、Xcratch実画面でのruntime shape確認は未完了。

Wasm資材の再配布ライセンスが未解決なので`postbuild`から約39.1 MBの資材コピーを外し、通常のmodule buildでWasm資材は公開しない。任意の資材公開スクリプトは`UIAPDUINO_WASM_REDISTRIBUTION_CONFIRMED=1`を設定しない限り停止する。

この再確認時点のChrome Worker smokeも成功（1,239.8 ms、Flash 188 bytes、entry 0、machine 0xf3、flags 0x9）。これはWasm compile-workerの回帰確認であり、Xcratch editorからの操作確認やScratch生成BINの実機書き込みを意味しない。実際のXcratch app loader sourceはこの作業ツリーに含まれず、外部拡張のsandbox mode、popup許可、実runtime accessorは実画面で未検証である。

## テスト状況と残る制約

- frontend / C generator Node test: 7/7 passed（D2 blink、未対応block報告、D2以外拒否、直接field/メニュー値、空プロジェクト拒否、repeat生成、不正IR拒否）。
- Scratch JSON → C → native ELF/BIN と Wasm ELF/BIN: 成功。ELF headers/load address/section sizesをreadelf/sizeで確認。
- Browser Wasm Worker: 成功。UIのXcratch統合を通じたブラウザ操作は未確認。
- 実機: 以前の修正済みPC0診断BINは実機で点滅し、復元済み。今回の新Scratch生成188-byte BINは実機未書き込み。
- NeoPixel: 未実装、実機検証なし。
- 配布ライセンス: upstream `NoNamedCat/riscv-wasm-toolchain` repositoryにtop-level license fileがない。`publish-wasm-assets.mjs`は5ツールの約39.1 MB資材をdocsへコピーできるが、第三者コードの再配布条件/ソース提供を確定する前に生成資材を公開しないこと。

## Scratch生成BINの実機確認と待機時間修正（2026-12-16）

公開Xcratchで実際に編集したGPIO blinkプロジェクトを拡張へ渡し、Scratch → IR → C → browser Wasm → BINを実行。`math_positive_number` shadowを数値として扱う修正後、BIN生成・ダウンロード・UIAPduinoへの書き込みに成功した（書き込みはユーザー操作）。USB電源のみでD2/PC0 LEDが点滅し、Scratch生成コードの単独起動とGPIO制御を実機確認した。NeoPixelは未検証。

実測ではScratchの1秒待ちが点灯から消灯まで10秒以上になった。旧C generatorは1秒を8,000,000回のvolatile busy loopにしていたが、クロックや命令実行時間を校正していなかった。旧Scratch blink Wasm BINは188 bytes、`.text` 188 bytes、RAM static 0 bytes（stack reserve 512 bytes）。

修正版はQingKe V2 SysTickのpolling方式を採用。CH32V003のreset clockであるHSI/HCLK 24 MHzを前提にHCLK/8（3 MHz）を選び、STK compareを3,000 tick（約1 ms）に設定、CNTIFをpollしwrite-zeroでclearする。割り込みやstartup vectorは使わない。WCH QingKe V2 manualではSTK_CTLR `0xE000F000`、STK_SR `0xE000F004`、STK_CNTR `0xE000F008`、STK_CMPR `0xE000F010`、HCLK/8 source、auto-reloadおよびCNTIFのwrite-zero-clearを規定する（[manual](https://hubtronics.in/docs/ch32v003f4u6.pdf#page=17)）。

新しいblink sourceをWasmで再コンパイル: ELF 5,204 bytes、BIN 212 bytes、`.text` 212 bytes、static RAM 0 + stack reserve 512/2048 bytes、entry `0x00000000`、ELF flags `0x9` (RVC/RVE)、BIN SHA-256 `fe53bb38755d5e04716df1af65bdf2815a59bd815658ea08e8d679220355af58`。ユーザーがこのBINを実機へ書き込み、LED点滅を確認したが、点灯から消灯まで約3秒で、目標1秒には未達。timer校正と実機再測定が残る。generator unit tests 13/13 passed、外部拡張Rollup buildとmodule verification passed。

## UIAPduino V1.3 seamless reset-to-boot switch（2026-12-16）

UIAPduino V1.3公式資料の「リセットボタンで」の手順を、単独用C generatorへ移植した。起動時にFLASH `BOOT_MODE` bit 14を設定し、ハードウェアリセット後に同bitを検出した場合はPFIC system resetを要求してrv003usb bootloaderへ遷移する。WCH flash key sequenceを使用し、公式例と同様にPD3をpush-pull LOWへ設定する。参照: [UIAPduino V1.3 seamless switch](https://www.uiap.jp/uiapduino/pro-micro/ch32v003/v1dot3#seamless-switch)、[WCH flash boot-mode helper](https://github.com/maxgerhardt/ch32v003-vanilla-gcc/blob/main/ch32v00x_flash.c)、[CH32V003 PFIC reset register](https://ch32v003.shakir.sd/lessons/l06-systick)。

GPIO blink + seamless switch sourceのWasm生成物はELF 5,328 bytes、BIN 336 bytes、`.text` 336 bytes、static RAM 0 + stack reserve 512/2048 bytes、entry `0x00000000`、flags `0x9`、BIN SHA-256 `305b116dd915ff1391650c71c214e207b584db95727b45471bb52a60025fc67f`。Node tests 13/13 passed、拡張Rollupとmodule verificationが成功。実機への書込みは行っていないため、reset押下でB803に遷移する動作は未検証。初回導入は従来のブートモード操作を使い、対応BIN導入後はUSBを挿したままリセットボタンで再書き込みモードに入る設計。V1.3 Low-Profile Editionなど物理reset buttonのない基板は対象外。


### Seamless-switch re-enumeration follow-up (2026-12-16)

After approval, the user flashed the 336-byte candidate. Pressing reset stopped LED blinking briefly, then blinking resumed; the WebHID chooser did not show B803. This confirms a reset/restart was observable, but does not prove whether the bootloader ran briefly or the application restarted directly. Static inspection found the BOOT_MODE-set branch requested PFIC reset before driving PD3 (USB D- on UIAPduino V1.3) low. The generator now configures PD3 as output-low and waits 10 ms before reset in that branch, following the USB re-enumeration condition described in [rv003usb issue 52](https://github.com/cnlohr/rv003usb/issues/52) and UIAPduino's [V1.3 seamless-switch instructions](https://www.uiap.jp/uiapduino/pro-micro/ch32v003/v1dot3#seamless-switch).

The new candidate `poc/ch32v003-wasm/build-scratch-seamless-dmfix/wasm.bin` is 376 bytes, SHA-256 `2643013bed17a21a2dc91ba0d136097a7309cbbd79375747db1d65d9aedea691`, ELF entry `0x00000000`, RVC/RVE flags `0x9`, `.text` 376 bytes, static RAM 0 bytes with 512-byte reserved stack. It has not been written to hardware; the diagnosis remains a hypothesis until this candidate is tested.

### Bootloader gate found after second reset-switch attempt (2026-12-16)

The user confirmed the 376-byte / SHA-256 `2643013...` image was written, but WebHID still did not find the device. Static inspection of UIAP's public `YuukiUmeta-UIAP/rv003usb` `custom/main` bootloader source changes the leading hypothesis: `bootloader/bootloader.c` has `SOFT_REBOOT_TO_BOOTLOADER` commented out by default (around line 1253), then checks reset-cause state before remaining in bootloader (around lines 1535-1553 and 1577-1579). Its documented app-to-bootloader sequence also clears/sets reset-cause state via `RCC->RSTSCKR |= 0x1000000` before PFIC reset (around lines 1235-1253). The current standalone runtime does not perform that RCC write. The exact bootloader binary/config installed on this user's V1.3 board is not available locally, so this is a strong source-based hypothesis, not proof of the physical board's binary.

The 10 ms PD3-low adjustment did not make B803 appear. Do not flash another image until the reset-cause path and the exact V1.3 bootloader behavior are resolved. Sources: [UIAP rv003usb bootloader](https://github.com/YuukiUmeta-UIAP/rv003usb/blob/custom/main/bootloader/bootloader.c), [UIAPduino V1.3 instructions](https://www.uiap.jp/uiapduino/pro-micro/ch32v003/v1dot3#seamless-switch).
