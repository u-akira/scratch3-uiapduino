# 単独動作コンパイラ Phase 3 計画・実装記録

対象は UIAPduino Pro Micro CH32V003 V1.4。Phase 1 の IR v2 / Expression IR と Phase 2 の NeoPixel driver を継続利用する。Phase 3は実装・ソフトウェア検証済み。GPIO/入力/ADC/PWMの実機検証は保留で、第三者報告によるNeoPixel単独動作のみ参考記録として追記した。

## 段階

| 段階 | 対応 | 状態 |
|---|---|---|
| 3.1 | registry、GPIO入出力、pinMode 0/1/2、live digitalRead | 実装・ソフトウェア検証済み。複数GPIO/入力の実機検証保留 |
| 3.2 | A0〜A3 ADC、10-bit値、式の順序保証、timeout fault | 実装・ソフトウェア検証済み。ADC実機検証保留 |
| 3.3 | 1kHz PWM、TIM1/TIM2、pinMode復帰、統合・resource検証 | 実装・Wasmリンク検証済み。PWMとNeoPixel共存の実機検証保留 |

## Third-party hardware report

報告を記録した日: 2026-12-30。報告者から検証日時、使用した拡張MJS/コミット、Scratchプロジェクトのブロック構成は提供されていない。従って、この記録は該当コミットの合格証明ではない。

- UIAPduinoをフラッシュモードでUSB接続し、スケッチ（protocol 8）の書き込みに成功した。
- XcratchからNeoPixelを操作できた。
- 「単独動作用に書き込む」操作の初回はデバイスなしと表示された。基板をリセットして再接続した後、書き込み確認ダイアログが表示され、確認後の書き込みに成功した。
- USB給電のみでNeoPixelの単独動作を確認した。
- サーボブロックには未対応を示す×印が表示され、サーボを含む単独動作用プログラムはエラーダイアログで拒否された。

この報告は単独動作書き込みとNeoPixelの動作経路が使われたことを示すが、Phase 3で追加した次の個別機能は検証していない。複数GPIO出力、digitalRead、ADC、PWM、PWM+NeoPixel共存、通常ファームウェアへの復元は引き続き実機検証保留とする。

## 仕様根拠と版

- UIAPduino V1.4 回路図: [公式 PDF](https://www.uiap.jp/doc/UIAPduino-Pro-Micro-CH32V003-V1dot4-sch.pdf)。図面rev `v20-1.4`、2024-07-21。U2はCH32V003F4U6、SW1はRESET-to-GND。D2/PC0は内蔵LED、D8/PC6はMOSI。PD3/PD4はUSB D+/D-に接続され、PD4 LOWはV1.4復帰経路で使用する。
- CH32V003 datasheet: [WCH CH32V003DS0](https://www.wch-ic.com/downloads/CH32V003DS0_PDF.html)。CH32V003F4U6 alternate function、TIM1/TIM2とADC pin機能の根拠。
- CH32V003 reference manual: [WCH official reference manual](https://www.wch-ic.com/downloads/CH32V003RM_PDF.html)。GPIO CFGLR/INDR/BSHR/BCR、RCC clock gates、ADC regular conversion、sample time、EOC、calibration、timer registers/remapの根拠。
- ADC register cross-check: WCH SDK V1.0.0 sources: [RCC header (2022-08-08)](https://github.com/openwch/ch32v003/blob/main/EVT/EXAM/SRC/Peripheral/inc/ch32v00x_rcc.h), [ADC header (2024-05-20)](https://github.com/openwch/ch32v003/blob/main/EVT/EXAM/SRC/Peripheral/inc/ch32v00x_adc.h), [ADC implementation](https://github.com/openwch/ch32v003/blob/main/EVT/EXAM/SRC/Peripheral/src/ch32v00x_adc.c), and [ADC_DMA `main.c`](https://github.com/openwch/ch32v003/blob/main/EVT/EXAM/ADC/ADC_DMA/User/main.c). These SDK sources identify PCLK2/4 as `0x4000`, `ADC_ExternalTrigConv_None` as `0x000E0000`, software start as EXTTRIG|SWSTART (`0x00500000`), and the example's ADC enable → reset calibration → calibration sequence.
- Arduino platform selection: [`sketches/ScratchUiapduino/sketch.yaml`](../sketches/ScratchUiapduino/sketch.yaml) pins `UIAP_HID:ch32v` version `1.2.12`, V1.4 profile, TIM2 Default, UIAPSerial. The platform package source is external and not vendored in this repository. Pin registry values were cross checked against [CH32 Core V003 variant](https://github.com/openwch/arduino_core_ch32/blob/main/variants/CH32V00x/CH32V003F4/variant_CH32V003F4.cpp) and [PeripheralPins.c](https://github.com/openwch/arduino_core_ch32/blob/main/variants/CH32V00x/CH32V003F4/PeripheralPins.c); the UIAP HID package may carry a fork, so its installed source archive revision should be recorded from the build environment before release.
- UIAP HID core/PWMmin behavior: `sketch.yaml` pins the UIAP HID platform at `1.2.12`; `ScratchUiapduino.ino` includes `<PWMmin.h>`, restricts default PWM to D0/D2/D5/D6/D12, selects TIM1 vs TIM2 by pin, calls `Pwm_write`, and sets 1kHz. `PWMmin` itself is not checked into this repository, so this record does not claim a separately verified PWMmin source hash. The direct driver below is based on the linked CH32V003 timer map and must pass the Wasm and board checks before release.
- Normal-firmware behavior: `ScratchUiapduino.ino` uses `analogRead(pin)` and transmits the result as a 16-bit value; the installed CH32 variant declares `ADC_RESOLUTION 10`, so the expected range is 0..1023. Digital pinMode values are 0 input, 1 output, 2 input pull-up. Digital write treats zero as LOW and nonzero as HIGH. The default PWM command uses 1,000Hz and value 0..255.

## Pin registry

Arduino D numbers follow the V003 variant. GPIO and ADC share physical pins; rows marked ADC are not available for digital/PWM operations in the same compiled program when the channel is read.

| Scratch pin | Port | ADC channel | PWM | Limit |
|---:|---|---:|---|---|
| D0 | PA1 | A1 / ADC1_IN1 | TIM1_CH2 | ADC/GPIO conflict |
| D1 | PA2 | A0 / ADC1_IN0 | — | ADC/GPIO conflict |
| D2 | PC0 | — | TIM2_CH3 | Existing LED behavior retained |
| D3 | PC1 | — | — | GPIO |
| D4 | PC2 | — | — | GPIO |
| D5 | PC3 | — | TIM1_CH3 | GPIO/PWM |
| D6 | PC4 | A2 / ADC1_IN2 | TIM1_CH4 | ADC/GPIO conflict |
| D7 | PC5 | — | — | GPIO |
| D8 | PC6 | — | — | Reserved for NeoPixel while `neoBegin` is used |
| D9 | PC7 | — | — | GPIO |
| D10 | PD0 | — | — | GPIO |
| D11 | PD1 | — | — | SWIO/debug signal; release policy needs an explicit board-use decision |
| D12 | PD2 | A3 / ADC1_IN3 | TIM1_CH1 | ADC/GPIO conflict |
| D13 | PD3 | A4 / ADC1_IN4 | — | Reserved USB D+ |
| D14 | PD4 | A7 / ADC1_IN7 | — | Reserved USB D- and V1.4 recovery route |
| D15 | PD5 | A5 / ADC1_IN5 | TIM2 remap only | Reserved conservatively for UIAPSerial |
| D16 | PD6 | A6 / ADC1_IN6 | TIM2 remap only | Reserved conservatively for UIAPSerial |
| D17 | PD7 | — | TIM2 remap only | Reserved RESET |

For this phase only A0..A3 are accepted by `analogRead`; the other ADC-capable channels are rejected. PWM uses the default TIM2 map, not TIM2 Remap3. D2 remains available as GPIO and PWM. The standalone compiler rejects uncertain pin conflicts instead of switching remaps.

## Register and timing decisions

- GPIOA/GPIOC/GPIOD clocks use RCC APB2 enable bits 2/4/5. Input, pull-up, and 10MHz push-pull output use the CH32V003 four-bit CFGLR modes. Output latch is set LOW before output mode; pull-up is enabled by setting ODR before input-pull mode.
- ADC1 clock is APB2 bit 9. With the standalone 24MHz HCLK/PCLK2, the RCC ADCPRE field update uses mask `0xF800` and value `0x4000` (PCLK2/4), producing a 6MHz ADC clock while preserving other RCC bits. CTLR2 EXTSEL is set to `ADC_ExternalTrigConv_None` (`0x000E0000`) before ADON. Startup then powers on the ADC and performs reset calibration and calibration, each with a bounded wait. Each conversion sets the channel and sample time, writes EXTTRIG|SWSTART (`0x00500000`), waits for EOC with a bounded count, then reads RDATAR. Timeout calls the existing runtime fault loop. Return value is the 10-bit right-aligned sample masked to 0..1023.
- ADC reads are side effects. The Expression IR stays typed and contains no C text. C lowering sequences left then right when an arithmetic/comparison expression contains ADC reads. `and`/`or` keep C short-circuit behavior, so a right-side reporter runs only when Scratch logical evaluation reaches it. Loop and wait conditions emit the expression in their loop condition and therefore read again on every check.
- PWM timer input is 24MHz. PSC=23 and ARR=999 provide 1kHz. TIM1 mapping is D12/PD2 CH1, D0/PA1 CH2, D5/PC3 CH3, D6/PC4 CH4. TIM2 Default mapping is D2/PC0 CH3. Duty is clamped to 0..255 and converted so 0 maps to CCR=0 and 255 maps to CCR=1000 (fully on). Only the requested timer is initialized. `pinMode` disables the channel before changing the pin back to GPIO. Timer init state is fixed static state, not heap allocation.
- Existing 24MHz HCLK, 6MHz NeoPixel SPI, and 1ms SysTick setup remain unchanged. PD4 LOW startup handoff and the existing bootloader reset route remain unchanged.

## Phase 3.3 verification record

Reproducible source fixtures are generated by `node scratch-vm/src/extensions/scratch3_uiapduino/standalone/phase3-fixtures.mjs`; Wasm and native ELF/BIN use `node poc/ch32v003-wasm/build.mjs ../../.tmp-phase3/fixtures/<name>.c ../../.tmp-phase3/<name>`.

| Fixture | BIN | `.text` | `.data` | `.bss` | RAM with 512B stack | SHA-256 |
|---|---:|---:|---:|---:|---:|---|
| GPIO only | 420 | 420 | 0 | 0 | 512 | `f5331189e6dac2d6f578d2eb444393fc19351378eae01043863a731c6dd4006e` |
| Digital input only | 404 | 404 | 0 | 0 | 512 | `fe0c38267fd3ceabbb11c1f28b0217cff0a4ff74bee38eb7cd4ff4793ecee18f` |
| ADC only | 752 | 752 | 0 | 4 | 516 | `8ee6d28eec290783f32eb3f7ba4f7f573d7715d43f3682a866bb068ef06dc977` |
| PWM only | 972 | 972 | 0 | 4 | 516 | `4df60537dc7ddb976dbe4076967d71176bfd802ecdaa3a3c56396c4ed7f53301` |
| GPIO + NeoPixel | 1,040 | 1,040 | 0 | 392 | 904 | `f8eb22057d540b07487d23d0eb463ab62dd43521950419b9bf4944bab6f547cc` |
| ADC + NeoPixel | 2,012 | 2,012 | 0 | 420 | 932 | `3cb8c688af501ef3287a88b1a14a2f01c76b08b35ce7f68f7bf7391f6d41bb90` |
| ADC RGB/HSV direct inputs | 2,076 | 2,076 | 0 | 420 | 932 | `7b7f51c56c44eea98dc9fe16a1cd370c269903ec788201f6ffddee662df05763` |
| ADC multi-expression | 1,692 | 1,692 | 0 | 428 | 940 | `d47a344bc08ea99aabb1c2b6b85a1a70a579f9007035a0c97dd52d9fc843c784` |
| ADC + PWM | 1,120 | 1,120 | 0 | 4 | 516 | `62787b74884f16a33d70b1027de76e18a5881e415766967a9874f36df1b1438f` |
| Integrated | 2,196 | 2,196 | 0 | 424 | 936 | `3f7af7d661712d1a5ea82ba84ec331e22fd6bdfa0e3158aa8a47a972afac1221` |
| Empty | 348 | 348 | 0 | 0 | 512 | `4ed13b53d9b58313a6b013650912d4ed67c353756a50e2fff71315d22a3b4fa7` |

All eleven links completed with both native and browser-Wasm compiler paths. ELF headers reported machine RISC-V, entry `0x00000000`, flags `0x9 (RVC, RVE)`. Successful links have no unresolved compiler helper; notably PWM and standalone ADC fixtures have no compiler helper dependency. Flash use is below 16KiB and static RAM plus the 512-byte stack reserve is below 2KiB. Linker GC removes unused NeoPixel buffers from fixtures that do not use NeoPixel. These are local toolchain results, not board measurements.

## Remaining gates

- The exact CI Node command (`node --test standalone/test.mjs standalone/*.test.mjs`) ran 84/84 successfully on Windows, including ADC wait boundary/timeout, RCC/EXTSEL/SWSTART register simulation, nested read sequencing/short circuit, GPIO/PWM register simulations, and NeoPixel ADC staging host-C execution. Ubuntu CI reports 77 passed and seven platform-specific host-compiler skips. The earlier PR body count of 87 came from a broader `*.mjs` glob that also treated non-test source modules as test files; the workflow explicitly includes `*.test.mjs` only. The original PR CI count was 76 before the review regressions were added.
- Xcratch `npm run build:module` / `npm run verify:module` passed locally and on Ubuntu CI. Windows and Ubuntu CI used the same 84-test command. All eleven ELF headers were RISC-V, entry `0x00000000`, flags `0x9` (RVC/RVE); successful links have no unresolved symbols. Local WSL returned access denied, so Ubuntu coverage came from GitHub Actions.
- Confirm the exact UIAP `1.2.12` package variant source and PWMmin implementation/revision from an installed package archive; neither is vendored here.
- Physical checks for GPIO, input, ADC, PWM, combined NeoPixel behavior, reset/recovery, and restore procedure remain unperformed for this candidate.
