# CH32V003 browser-Wasm compile PoC

> **Current status (2026-12-15):** The Flash alias correction was validated on hardware with the 256-byte diagnostic image; both onboard LEDs blinked and the original firmware was restored. The new Scratch JSON → C → ELF/BIN path is in `generate-from-project.mjs`, `standalone/`, and the browser worker. The older PC6/PC0 image descriptions and `flash-test.html` instructions below are historical; they refer to images linked at `0x08000000` and must not be flashed again. Use the corrected linker at `0x00000000` and the fresh Scratch BIN if a future authorized test is planned.

This isolated PoC compiles a bare-metal CH32V003 GPIO program to ELF and raw BIN without modifying the Xcratch extension or production firmware. Historical hardware trials used earlier test images and then restored the stock firmware. The corrected diagnostic build described below has not been flashed.

> **Addressing correction (2026-12-15):** Earlier images linked at `0x08000000` did not blink. `linker.ld` now links for the executable Flash alias `0x00000000`; the raw BIN is still programmed at physical Flash address `0x08000000`. The corrected 256-byte PC0 diagnostic BIN was flashed, and the user confirmed both onboard LEDs blinked. The original UIAPduino firmware was restored afterward.

## Reproduce (Windows, PowerShell)

The compiler assets are deliberately kept out of git under `.poc/` (ignored by `.gitignore`). Download the `NoNamedCat/riscv-wasm-toolchain` v0.1.0 Windows release and extract it to `.poc/wasm-toolchain/`. Download the `ch32-riscv-ug/ch32rv-toolchain` v23.1.7-1 Windows release and extract its `ch32rv-toolchain` directory to `.poc/ch32rv-toolchain/ch32rv-toolchain/`. The archive SHA-256 values used for this run were:

* Wasm toolchain: `65C815904B29C7AC3FE942ECD1716748895F660B0087277857A21376E8ACB5C7` (64,374,131 bytes)
* Native reference toolchain: `FCB4BDD746A208A8DAC86E9C1D8BBA5F779BAC7C3FD06569E448C007E52953B9` (124,909,279 bytes)

Then run from the repository root:

```powershell
node poc/ch32v003-wasm/build.mjs
node poc/ch32v003-wasm/serve.mjs
```

Open `http://127.0.0.1:8765/poc/ch32v003-wasm/` in a modern browser. The static page downloads the C source, startup assembly, linker script, and compiler modules from the same origin; compile runs in a Web Worker. It displays diagnostics, ELF/BIN sizes, Flash/RAM use and exposes a raw BIN download. Stop the server with Ctrl+C.

## ローカル資材を使って公開Xcratchで試す

ローカルのコンパイラ資材を公開サイトへ置かずに、公開Xcratch画面から拡張moduleを読み込めます。Node.jsと`.poc/wasm-toolchain/`の資材を準備した状態で、リポジトリのルートから次を実行します。

```powershell
cmd.exe /c npm.cmd run build:module
node xcratch/scripts/publish-docs.mjs
node poc/ch32v003-wasm/serve.mjs
```

サーバーは`127.0.0.1:8765`だけで待ち受け、module、ビルダー、必要なソース、復元BIN、ローカルWasm資材だけを配信します。XcratchのURL欄、または事前読込queryへ次を指定します。

```text
http://127.0.0.1:8765/uiapduino.mjs
```

事前読込URLの例：

```text
https://xcratch.github.io/editor/?extension=http%3A%2F%2F127.0.0.1%3A8765%2Fuiapduino.mjs
```

コンパイラはビルダー画面で「BINを生成」を押したときにlocalhostから取得します。公開Xcratchがloopbackへの接続を遮断する、ブラウザがローカルネットワーク権限を求める、または組織のCSPが読込を制限する場合は、その画面のエラーを記録して停止してください。権限ダイアログが出た場合はブラウザ上で許可しないと検証できません。ローカル検証に限定し、公開CDNへ資材をアップロードしないでください。実機への書き込み操作は行わないでください。

`node poc/ch32v003-wasm/generate-from-project.mjs` converts the checked-in representative Scratch 3 project JSON into `src/main-scratch-blink.c`. The browser PoC page uses that generated source by default. `node poc/ch32v003-wasm/build.mjs src/main-scratch-blink.c build-scratch-ir` compares the local native and Wasm compiler outputs. The optional `xcratch/scripts/publish-wasm-assets.mjs` copies only the five required `.js`/`.wasm` compiler modules (about 39.1 MB total), not the 163 MB sysroot, to the static site. It now refuses to publish unless `UIAPDUINO_WASM_REDISTRIBUTION_CONFIRMED=1` is set after third-party redistribution terms are confirmed. The upstream toolchain repository currently has no top-level license file.

`build.mjs` produces comparable local-native and Wasm-generated results under `build/`, including ELF, raw BIN, section maps/readelf output, hashes, and `summary.json`. Both compiler paths use `-march=rv32ec -mabi=ilp32e -Oz -ffreestanding`; both link at executable Flash alias `0x00000000`, with a 16 KiB Flash / 2 KiB SRAM map and 512-byte stack reserve. The startup copies `.data`, clears `.bss`, sets the stack, then calls `main`. The raw BIN is flashed to physical address `0x08000000`.

## Measured result (2026-12-14)

| Path | ELF | raw BIN | Flash `.text` | SRAM `.data + .bss` | BIN SHA-256 |
|---|---:|---:|---:|---:|---|
| Native LLVM reference | 5,020 B | 160 B | 160 B | 0 B | `b428fc8658a9c59c6c9f8d17d89731817556ffea9f0626f48b12e551054d1853` |
| Browser toolchain under Node | 5,028 B | 164 B | 164 B | 0 B | `9241b3ca85b7eb4beb9ea4021c82dc65395253295dce38ca8e3d732aec9a05a9` |

Both ELF files report RISC-V machine `0xf3`, flags `0x9` (RVC and RVE), and attributes `rv32e2p0_c2p0_zca1p0`. The ELF entry/load address is `0x00000000`; stack top is `0x20000800`. The raw BIN is written by the WebHID flasher to physical Flash `0x08000000`. The BINs differ because GCC and LLVM generate different instruction sequences; they are not expected to be byte-identical. The ELF/BIN structure and target metadata were inspected with LLVM readelf/size and the Wasm `riscv-size` utility.

The browser page was also run in Brave: the Wasm compile, link, BIN extraction and target checks succeeded in about 1.28 s including module startup on the tested machine. The five compiler `.js` + `.wasm` modules total 39,093,927 bytes (~39.1 MB); the compressed release archive is 64,374,131 bytes (~64.4 MB). This is a large first-load/offline-cache cost. Browser compilation errors are returned as readable diagnostics in the page.

## Scope and limitations

The original PC6 GPIO program and earlier PC0 variants did not visibly blink because their linked Flash addresses were wrong. After changing the alias and startup sequence, a PC0 diagnostic image was flashed through the existing WebHID flasher and verified on a UIAPduino board: both onboard LEDs blinked, and the board returned to the stock firmware after recovery. The generated program uses a busy loop rather than a calibrated timer; exact 1-second timing is not guaranteed.

The successful GPIO build permits a next NeoPixel driver PoC. The current PoC does not yet compile NeoPixelmin: that library is supplied by the Arduino CH32 core, was not present in this workspace, and is an Arduino C++ class rather than a freestanding C driver. First obtain and inspect the exact v1.2.12 source/license, then either compile it with the release's C++ compiler/runtime support or, preferably, extract the minimal SPI1 waveform routine into a separately licensed freestanding driver and compare its timing/interrupt behavior. Do not flash this BIN until a separate recovery/bootloader review and hardware test are authorized.

## Hardware recovery and flashing

`flash-test.html` is a separate manual WebHID test page and invokes the existing `rv003usbFlasher.js`; it never flashes automatically. The page verifies both local images before enabling the explicit buttons. The test image must be 164 bytes with SHA-256 `9241b3ca85b7eb4beb9ea4021c82dc65395253295dce38ca8e3d732aec9a05a9`. The recovery image is `../../sketches/ScratchUiapduino.ino.bin`, 12,204 bytes, SHA-256 `16e3f82d30db48e26d0f4108158a44c8bc9141c84c390204c5021100ba35375b`.

Start the local server as above, open `http://127.0.0.1:8765/poc/ch32v003-wasm/flash-test.html`, and check that both images report matching hashes. For the hardware preflight only, press and hold the board button while connecting USB, then release it immediately. The WebHID chooser must list the bootloader as VID:PID `1209:B803`; cancel the chooser and stop before clicking either flash button until the test is approved. If B803 does not appear, cancel and stop. After the GPIO test is approved and completed, use the same button procedure to re-enter B803, then explicitly click the restore button. Verify the board returns as `1209:D004` and the standard UIAPduino extension reconnects. Neither operation has been performed as part of this PoC.

## Built-in LED follow-up variant

The UIAPduino Pro Micro CH32V003 board schematics label the user LED as PC0 / D2 (active high); PC6 / D8 is MOSI. The first 164-byte GPIO image toggles PC6, so the user LED is not an indicator for that test. A second variant that toggles PC0 is available as `src/main-pc0.c`. Build it with `node poc/ch32v003-wasm/build.mjs src/main-pc0.c build-pc0` from the repository root. This uses the same Wasm compiler pipeline and startup/linker as the first PoC. The generated Wasm ELF is 5,020 bytes, BIN is 156 bytes (Flash `.text` 156, RAM 0), ELF flags are `0x9` RVC/RVE, entry/load base `0x08000000`, and BIN SHA-256 is `b769f1470a737aae7188408461e2c8fa8e3cc2890a3b858683f72ea56eef16be`.

The isolated flash page includes this variant as a separate explicit button and verifies its hash before enabling writes. It has not been flashed. This new image requires separate user approval because it is not the previously approved PC6 BIN.

Board references: [UIAPduino V1.4 product page](https://www.uiap.jp/en/uiapduino/pro-micro/ch32v003/v1dot4), [V1.4 schematic PDF](https://www.uiap.jp/doc/UIAPduino-Pro-Micro-CH32V003-V1dot4-sch.pdf), [Zephyr board pin reference (LED0 = PC0)](https://nrfconnectdocs.nordicsemi.com/ncs/latest/zephyr/boards/uiap/uiapduino_pro_micro_ch32v003/doc/index.html).

## Slow built-in LED diagnostic variant

The normal PC0 test did not produce a visibly changing onboard LED according to the user. To make the transition easier to see, `src/main-pc0-slow.c` uses the same PC0/D2 active-high output but counts to 12,000,000 between transitions. Build with `node poc/ch32v003-wasm/build.mjs src/main-pc0-slow.c build-pc0-slow`. The Wasm ELF is 5,020 bytes and BIN is 156 bytes (Flash `.text` 156, RAM 0, RVC/RVE flags `0x9`, entry `0x08000000`). Its BIN SHA-256 is `3a93de8e05b7ae34fa34611162e6e4b5587cbee6cd72b7e2aba15a3a0468adc1`. The loop duration has not been calibrated on hardware; it is designed to be visibly slower than the 600,000-count variant.

`flash-test.html` now verifies this additional image and has a separate explicit button. It has not been flashed. It is a different BIN and needs separate approval before writing.

## UIAPduino V1.3 reset-button seamless boot switch

The standalone C generator now applies the UIAPduino V1.3 reset-button handoff from the [official board instructions](https://www.uiap.jp/uiapduino/pro-micro/ch32v003/v1dot3#seamless-switch): set FLASH `BOOT_MODE` bit 14 on app startup, detect it after the hardware reset, then request the PFIC system reset so rv003usb enters its HID bootloader. It configures PD3 LOW as the V1.3 example does. The browser builder text explains that first installation still uses the existing boot-mode procedure; after a seamless-capable BIN is installed, leave USB attached and press the reset button before using WebHID to write again. Low-profile boards without SW1 cannot use this reset-button route.

The source-level GPIO blink candidate was rebuilt with the browser Wasm toolchain:

| Item | Result |
|---|---:|
| BIN | 336 bytes |
| SHA-256 | `305b116dd915ff1391650c71c214e207b584db95727b45471bb52a60025fc67f` |
| ELF | 5,328 bytes |
| `.text` / RAM + stack | 336 bytes / 512 of 2,048 bytes |
| Entry | `0x00000000` |

Output: `build-scratch-seamless/wasm.bin`. The ELF was compiled and inspected, but this BIN has **not** been written to hardware. Therefore, reset-button entry to B803 and return to the standalone app remain unverified on the real board.

### V1.4 board correction (2026-12-16)

The user confirmed the test board is V1.4. Its official seamless-switch example uses PD4, and the UIAP rv003usb `custom/main` USB configuration identifies PD4 as USB D-. The prior 336-byte and 376-byte candidates drove PD3 and did not enumerate as B803 after reset. The C generator now drives PD4 low in both the normal start and BOOT_MODE-set reset path. The V1.4 candidate is `build-scratch-seamless-v14/wasm.bin`, 380 bytes, SHA-256 `95012f0ae10d9089361651018660d556b078a76b508883c9c243660e0d488db8`, ELF entry `0x00000000`, `.text` 380 bytes, static RAM 0 plus 512-byte stack reserve. Wasm build and disassembly confirmed the PD4 bit and GPIOD CFGLR nibble. Hardware behavior of this candidate is not yet confirmed.

V1.4 hardware result (user report): the 380-byte PD4 candidate was flashed and seamless reset-button entry to B803 succeeded. The exact onboard bootloader build remains unidentified. The candidate still uses a 10 ms PD4-low interval before PFIC reset and the Scratch GPIO blink example uses two 1-second waits. Any future timing change needs to distinguish these independent delays.

### V1.4 timing correction (2026-12-16)

The user measured about 3 seconds for a Scratch `wait 1 second` on the successful V1.4/PD4 seamless-switch image. CH32V003 RM V1.9 gives RCC_CFGR0 reset value 0x00000020: HPRE=2 divides the 24 MHz HSI system clock by 3, so reset HCLK is 8 MHz. SysTick configured for HCLK/8 therefore receives 1 MHz. The previous STK_CMPR=3000 made each software millisecond approximately 3 ms. The C generator now uses STK_CMPR=1000; the same 10-unit USB disconnect wait becomes approximately 10 ms. The rebuilt Wasm image is 376 bytes, SHA-256 `77f60495fa692a72a2d84e13bb529258092a40cc27f399f76250d0a4de710ebd`, ELF entry 0, static RAM 0 plus 512-byte stack reserve. Disassembly confirms 1000 is stored to STK_CMPR. This timing-corrected image has not yet been measured on hardware.
