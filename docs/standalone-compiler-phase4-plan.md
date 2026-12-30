# Standalone compiler Phase 4 plan and implementation record

Target: UIAPduino Pro Micro CH32V003 V1.4. Phase 4 adds `uiapduino_servo`, `uiapduino_servoConfig`, `uiapduino_distance`, and `uiapduino_distanceConfig` on top of IR v2.

## Design decisions (before implementation)

### Servo

- Keep the normal firmware defaults: 50 Hz, 500–2270 µs, angle clamped to 0–180, and reversed MIN/MAX reverses direction.
- Preserve menu-to-board mapping: D2→D2/PC0/TIM2_CH3; D5→D5/PC3/TIM1_CH3; A1→D0/PA1/TIM1_CH2; A2→D6/PC4/TIM1_CH4; A3→D12/PD2/TIM1_CH1. A labels are board silkscreen labels, not Arduino `A<n>` aliases.
- Use timer compare outputs with a prescaler selected per configured frequency to fit the 16-bit period. At the default 50 Hz the timer tick is 1/3 µs (PSC=7 at 24 MHz), instead of the normal firmware's 8-bit PWM quantization (about 78 µs/step, about 23 steps across 500–2270 µs). At 1 Hz the tick is about 15.3 µs. The standalone pulse is finer at the default setting and can differ at intermediate angles; endpoints and direction match.
- Default frequency and MIN/MAX remain active until a `servoConfig` statement executes. Config values are integer literals, validated at compile time; the runtime statement updates MIN/MAX in statement order. A changed frequency remains a timer-wide resource, not a per-pin property.
- Support 1–500 Hz. Validate the timer conversion and require `1 <= CCR <= ARR` for both pulse endpoints and every active channel after a frequency change; this leaves both PWM HIGH and LOW phases present. The same timer may serve multiple servo pins only at one frequency. TIM1/TIM2 sharing with 1 kHz PWM at a different frequency is rejected conservatively.

### HC-SR04 distance

- Keep Echo D3 and Trig D4 defaults. `distanceConfig` uses fixed integer D pins and rejects equal, reserved, NeoPixel-conflicting, or otherwise unsupported pins.
- Return nearest integer centimeters from echo width: `(microseconds + 29) / 58`, ties rounded upward. This differs from the normal firmware's one-decimal `round(us / 58, 1)`; error from quantization is at most 0.5 cm. Failed/no echo returns 0.
- Generate a 10 µs Trig pulse and bound wait-for-rise (60 ms) and wait-for-fall (400 ms). A timed-out reporter returns 0 and a later read starts cleanly.
- Before each trigger, wait at most 20 ms for Echo to be LOW. This prevents a previous HIGH or stuck Echo from being treated as a new response. Enforce at least 60 ms between trigger starts. A measurement that already exceeded 60 ms does not add another delay.
- Reuse the CH32V003 SysTick 32-bit upcounter temporarily in HCLK/8 mode (3 MHz at the standalone 24 MHz HCLK), then leave it stopped. Existing millisecond waits reinitialize SysTick each call, so no shared timer channel or PWM frequency changes are introduced. Preserve the existing NeoPixel 6 MHz SPI setup and waveform.
- SysTick elapsed-time sampling is software polling and includes a small GPIO-read loop overhead. A fast distance reporter may block for up to about 60 ms to enforce the next trigger interval. Absolute sensor accuracy still needs board testing.

## Resource map and fail-closed rules

| Resource | Assignment | Policy |
|---|---|---|
| TIM1 | D0/PA1 CH2, D5/PC3 CH3, D6/PC4 CH4, D12/PD2 CH1 | One frequency per timer across PWM and servo; default mapping only |
| TIM2 | D2/PC0 CH3 | One frequency per timer across PWM and servo; default mapping only |
| ADC pads | A0=D1/PA2, A1=D0/PA1, A2=D6/PC4, A3=D12/PD2 | ADC/servo/GPIO/PWM use of the same physical pad is rejected |
| HC-SR04 | default Trig D4/PC2, Echo D3/PC1 | GPIO use of either pad conflicts; same Trig/Echo rejected |
| NeoPixel | D8/PC6 | No GPIO, ADC, PWM, servo, Trig or Echo use of this pad |
| Reserved | D13+ including USB, reset, recovery path | Rejected; PD4 recovery behavior is not changed |

P4 collects these uses through the existing recursive IR visitor in both frontend and generator validation. IR v1 keeps the old GPIO/NeoPixel-only policy and rejects all new nodes/reporters. Resource checks intentionally reserve default D3/D4 as well as any configured Echo/Trig pins whenever distance is used; custom configuration does not release the defaults. Servo pins cannot also be used by `pinMode`, digital I/O, ADC, PWM, or distance sensor I/O. Multiple `servoConfig` frequencies are conservatively rejected even when their statements appear sequentially. D8 is rejected for either distance pin.

## Evidence and pinned sources

- UIAPduino extension settings and opcode behavior: `scratch-vm/src/extensions/scratch3_uiapduino/index.js` in this repository at the Phase 4 base commit.
- Normal firmware pulse measurement and timeout behavior: `sketches/ScratchUiapduino/ScratchUiapduino.ino` at the Phase 4 base commit.
- UIAPduino board variant and pin registry: `sketches/ScratchUiapduino/sketch.yaml` pins UIAP_HID:ch32v 1.2.12. Its CH32V003F4 variant follows the WCH Core map in [`PeripheralPins.c`](https://github.com/openwch/arduino_core_ch32/blob/main/variants/CH32V00x/CH32V003F4/PeripheralPins.c): TIM2 default PC0=CH3; TIM1 default PD2=CH1, PA1=CH2, PC3=CH3, PC4=CH4; ADC channels 0..3 are PA2, PA1, PC4, PD2. The checked upstream URL is the current `main` snapshot, because the UIAP_HID package is not vendored in this repository.
- MCU timer register behavior: WCH [CH32V003 Reference Manual download entry](https://www.wch.cn/downloads/CH32V003RM_PDF.html), timer PWM output section 10.3.5 and general-purpose timer section 11.3.5. PWM mode uses OCxM=110, OCxPE and ARPE, then an update event before counter enable. The output code follows this register sequence and uses the variant's default remap.
- WCH SDK register definitions: [`ch32v00x.h`](https://github.com/openwch/ch32v003/blob/main/EVT/EXAM/SRC/Peripheral/inc/ch32v00x.h) defines STK_CTLR_STE=0x1, STK_CTLR_STCLK=0x4 (zero selects HCLK/8), and STK_CTLR_STRE=0x8; its STK type exposes CTLR, SR, CNT, and CMP at the documented offsets. This source URL is the upstream `main` snapshot because the WCH EVT is not vendored here.
- Clock and peripheral availability: the [WCH CH32V003 product page](https://www.wch.cn/products/CH32V003.html) lists one 16-bit advanced TIM1, one 16-bit general TIM2, and SysTick. Standalone main sets HCLK/PCLK2 to 24 MHz and keeps that setting.
- SysTick register semantics follow the WCH [CH32V003 Reference Manual, section 6.5.4](https://ch405-labs.com/content/files/2024/09/CH32V003RM.PDF#page=48): STRE=1 reloads the upcounter from zero at its comparison value; STCLK=0 selects HCLK/8; STK_CNT is 32-bit. The `0x9` control value sets STRE and STE while retaining HCLK/8. Unsigned `current-start` elapsed arithmetic handles 32-bit wrap for the bounded waits.
- HC-SR04 timing follows the [module datasheet](https://cdn.sparkfun.com/datasheets/Sensors/Proximity/HCSR04.pdf#page=2): 10 µs Trig and a recommended cycle over 60 ms. The existing normal-firmware `measureEchoUs()` and millisecond driver in `c-generator.mjs` were cross-checked; the sensor path stops SysTick and later waits reinitialize it.

## Validation state

The four opcodes, typed distance expression, direct timer drivers, recursive conflicts and 11 fixture sources have been implemented. All 96 Node tests pass. Host C review tests exercise the actual generated SysTick elapsed expression and GPIO transitions without replacing the elapsed helper, and check servo register conversion across 1–500 Hz and active-channel reconfiguration. All 11 fixtures linked with the real Wasm toolchain as RV32EC/ILP32E, entry `0x00000000`, no unresolved compiler helper symbols, Flash below 16 KiB, and RAM below 2 KiB including the 512-byte stack reserve. The Wasm checker also confirms link-time removal of unused servo/distance drivers. Xcratch module build and verify passed on Windows. Ubuntu CI is intentionally not triggered while this PR is based on PR #9. Physical servo pulse and HC-SR04 behavior remains unverified.

### Wasm fixture measurements

`RAM data+bss` is the static RAM reported by the linker; the 512-byte stack reserve is shown separately. SHA-256 is for the generated BIN.

| Fixture | BIN bytes | RAM data+bss | Stack reserve | SHA-256 |
|---|---:|---:|---:|---|
| Servo alone | 1,236 | 12 | 512 | `07d386d7d19b9e85a7c5534fde5cfe2e49f5041295b31d4bcee2011c670a89ec` |
| Servo + variable | 1,516 | 24 | 512 | `5d60a6ac8ad6c832c37df09d7038d77dbf6c5858a551087c7371ae40faa30c40` |
| Servo + ADC | 1,496 | 16 | 512 | `dbe8959cafe4cc8a1422145d2ab79ad11de9d7b4bbe4f629a5502e0c0a6335be` |
| Servo + PWM | 1,452 | 16 | 512 | `52913db7ab3f20634f25f4774d766f835b4fef8169a8193ad4741c2911c136e8` |
| Servo + NeoPixel | 1,908 | 404 | 512 | `1d78cf3cc158dcb9528e48b36cdf5547f9b8d4f1b16678963676fc2f22493f29` |
| Distance alone | 856 | 0 | 512 | `57d23b59139942a01a74e841b1de099df0c5572258a9c5cef41ad855f055d6ce` |
| Distance + condition | 948 | 0 | 512 | `5b471b2ab8601e425ecc12d8ee9d6a1b16b602f1fe32a61d2264166160cb1ad3` |
| Distance + NeoPixel | 2,208 | 416 | 512 | `46821b17755e81e734e2c553a6806893de473835666fb048a4e24d7d148b287e` |
| Distance + servo | 1,760 | 12 | 512 | `bbd829ab9b99ba0b3599947df14b632d7b5c300efc182464b9619f20e63bf547` |
| Integrated | 3,456 | 448 | 512 | `c4d4d2701db298810cd9d563c2f9de302e87734f0176600e4957b6b4ad9c4376` |
| Servo/distance unused | 352 | 0 | 512 | `a601ed6704c930740f0c3965878a1377d3f23b28323a9a8558e43b609be2a43c` |

## Open hardware checks

- Confirm output pulse width/period on all five menu pins and confirm timer behavior with simultaneous channels.
- Confirm servo current supply and common ground when using an external supply.
- Verify HC-SR04 Echo voltage is safe for the actual UIAPduino V1.4 supply/IO setting before connection.
- Verify distance range, timeout recovery, and millisecond wait behavior on hardware.
