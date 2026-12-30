# Standalone compiler Phase 4 plan and implementation record

Target: UIAPduino Pro Micro CH32V003 V1.4. Phase 4 adds `uiapduino_servo`, `uiapduino_servoConfig`, `uiapduino_distance`, and `uiapduino_distanceConfig` on top of IR v2.

## Design decisions (before implementation)

### Servo

- Keep the normal firmware defaults: 50 Hz, 500–2270 µs, angle clamped to 0–180, and reversed MIN/MAX reverses direction.
- Preserve menu-to-board mapping: D2→D2/PC0/TIM2_CH3; D5→D5/PC3/TIM1_CH3; A1→D0/PA1/TIM1_CH2; A2→D6/PC4/TIM1_CH4; A3→D12/PD2/TIM1_CH1. A labels are board silkscreen labels, not Arduino `A<n>` aliases.
- Use timer compare outputs with a prescaler selected per configured frequency to fit the 16-bit period. At the default 50 Hz the timer tick is 1/3 µs (PSC=7 at 24 MHz), instead of the normal firmware's 8-bit PWM quantization (about 78 µs/step, about 23 steps across 500–2270 µs). At 1 Hz the tick is about 15.3 µs. The standalone pulse is finer at the default setting and can differ at intermediate angles; endpoints and direction match.
- Default frequency and MIN/MAX remain active until a `servoConfig` statement executes. Config values are integer literals, validated at compile time; the runtime statement updates MIN/MAX in statement order. A changed frequency remains a timer-wide resource, not a per-pin property.
- Support 1–500 Hz and pulse endpoints in 1..period−1 µs. Reject malformed ranges and any pulse width that does not fit its configured period. The same timer may serve multiple servo pins only at one frequency. TIM1/TIM2 sharing with 1 kHz PWM at a different frequency is rejected conservatively.

### HC-SR04 distance

- Keep Echo D3 and Trig D4 defaults. `distanceConfig` uses fixed integer D pins and rejects equal, reserved, NeoPixel-conflicting, or otherwise unsupported pins.
- Return nearest integer centimeters from echo width: `(microseconds + 29) / 58`, ties rounded upward. This differs from the normal firmware's one-decimal `round(us / 58, 1)`; error from quantization is at most 0.5 cm. Failed/no echo returns 0.
- Generate a 10 µs Trig pulse and bound both wait-for-rise and wait-for-fall. A timed-out reporter returns 0 and a later read starts cleanly.
- Reuse the CH32V003 SysTick downcounter temporarily in HCLK/8 mode (3 MHz at the standalone 24 MHz HCLK), then leave it stopped. Existing millisecond waits reinitialize SysTick each call, so no shared timer channel or PWM frequency changes are introduced. Preserve the existing NeoPixel 6 MHz SPI setup and waveform.
- SysTick elapsed-time sampling is software polling and includes a small GPIO-read loop overhead. The integer range contract is exact, while absolute sensor accuracy still needs board testing.

## Resource map and fail-closed rules

| Resource | Assignment | Policy |
|---|---|---|
| TIM1 | D0/PA1 CH2, D5/PC3 CH3, D6/PC4 CH4, D12/PD2 CH1 | One frequency per timer across PWM and servo; default mapping only |
| TIM2 | D2/PC0 CH3 | One frequency per timer across PWM and servo; default mapping only |
| ADC pads | A0=D1/PA2, A1=D0/PA1, A2=D6/PC4, A3=D12/PD2 | ADC/servo/GPIO/PWM use of the same physical pad is rejected |
| HC-SR04 | default Trig D4/PC2, Echo D3/PC1 | GPIO use of either pad conflicts; same Trig/Echo rejected |
| NeoPixel | D8/PC6 | No GPIO, ADC, PWM, servo, Trig or Echo use of this pad |
| Reserved | D13+ including USB, reset, recovery path | Rejected; PD4 recovery behavior is not changed |

P4 will collect these uses through the existing recursive IR visitor in both frontend and generator validation. IR v1 keeps the old GPIO/NeoPixel-only policy and rejects all new nodes/reporters.

## Evidence and pinned sources

- UIAPduino extension settings and opcode behavior: `scratch-vm/src/extensions/scratch3_uiapduino/index.js` in this repository at the Phase 4 base commit.
- Normal firmware pulse measurement and timeout behavior: `sketches/ScratchUiapduino/ScratchUiapduino.ino` at the Phase 4 base commit.
- UIAPduino board variant and pin registry: `sketches/ScratchUiapduino/sketch.yaml` pins UIAP_HID:ch32v 1.2.12. Its CH32V003F4 variant follows the WCH Core map in [`PeripheralPins.c`](https://github.com/openwch/arduino_core_ch32/blob/main/variants/CH32V00x/CH32V003F4/PeripheralPins.c): TIM2 default PC0=CH3; TIM1 default PD2=CH1, PA1=CH2, PC3=CH3, PC4=CH4; ADC channels 0..3 are PA2, PA1, PC4, PD2. The checked upstream URL is the current `main` snapshot, because the UIAP_HID package is not vendored in this repository.
- MCU timer register behavior: WCH [CH32V003 Reference Manual, revision 1.9](https://ch32-riscv-ug.github.io/CH32V003/datasheet_en/CH32V003RM.PDF), timer PWM output section 10.3.5 and general-purpose timer section 11.3.5. PWM mode uses OCxM=110, OCxPE and ARPE, then an update event before counter enable. The output code follows this register sequence and uses the variant's default remap.
- Clock and peripheral availability: the [WCH CH32V003 product page](https://www.wch.cn/products/CH32V003.html) lists one 16-bit advanced TIM1, one 16-bit general TIM2, and SysTick. Standalone main sets HCLK/PCLK2 to 24 MHz and keeps that setting.
- SysTick use is cross-checked against the existing one-millisecond driver in `c-generator.mjs` and the normal firmware's `measureEchoUs()` implementation in `ScratchUiapduino.ino`; the sensor measurement temporarily starts the HCLK/8 counter then stops it, and later waits reinitialize it.

## Validation state

The four opcodes, typed distance expression, direct timer drivers, recursive conflicts and 11 fixture sources have been implemented. Windows Node tests passed 93/93. Host C tests passed for expression order/short circuit, servo TIM1/TIM2 output and reconfiguration, HC-SR04 edge timeouts/recovery/rounding, and the existing Phase 3 ADC/GPIO/PWM coverage. All 11 fixtures linked with the real Wasm toolchain as RV32EC/ILP32E, entry `0x00000000`, no unresolved compiler helper symbols, Flash below 16 KiB, and RAM below 2 KiB including the 512-byte stack reserve. Xcratch module build and verify passed on Windows. Ubuntu CI is pending for this Phase 4 branch. Physical servo pulse and HC-SR04 behavior remains unverified.

### Wasm fixture measurements

`RAM data+bss` is the static RAM reported by the linker; the 512-byte stack reserve is shown separately. SHA-256 is for the generated BIN.

| Fixture | BIN bytes | RAM data+bss | Stack reserve | SHA-256 |
|---|---:|---:|---:|---|
| Servo alone | 972 | 12 | 512 | `2f147a980d5b2923ca067d29ec49036df5d9d16d7c1dab357f08f1dbce2e6594` |
| Servo + variable | 1,164 | 24 | 512 | `1cb5e438515a998cde6ba02e7b8e543cb7184123a9737db16a691a8fee2ed786` |
| Servo + ADC | 1,232 | 16 | 512 | `70908bf6bd00481c78e9545ae174064ee2cb060be74824a1201f6af5135a1d53` |
| Servo + PWM | 1,180 | 16 | 512 | `58e98eb4c883fae02c7564e33bb822172ea11edbbce23c92ee3f6941391aa13e` |
| Servo + NeoPixel | 1,648 | 404 | 512 | `63dbc5dea702081625df7dc2d0f2c7f6827a0d7f55d5ac62f6d4c4a3aa09ccf7` |
| Distance alone | 784 | 0 | 512 | `63d9bd31af12f9f23c624746cdb4a4d3cab65f995aaa56814bb741a98b9acb16` |
| Distance + condition | 884 | 0 | 512 | `0cd3758cedec514637e1111a3db9b1d921238c94001d0632c9daa75aec8d51c5` |
| Distance + NeoPixel | 2,144 | 416 | 512 | `eb948c92e91bea952d0323ddc1bd49f15034a4c0b6ba18b31ce16d4f8c6c6ed6` |
| Distance + servo | 1,428 | 12 | 512 | `8b0a8f14e068e5a52fd1d464fa968d93f141aa7e6e1c30844f17fb73eca8c60b` |
| Integrated | 3,080 | 448 | 512 | `c832049952838c3f073a07d299e13c4e50a7c453fcd02853c5bc7190d33c40f3` |
| Servo/distance unused | 352 | 0 | 512 | `a601ed6704c930740f0c3965878a1377d3f23b28323a9a8558e43b609be2a43c` |

## Open hardware checks

- Confirm output pulse width/period on all five menu pins and confirm timer behavior with simultaneous channels.
- Confirm servo current supply and common ground when using an external supply.
- Verify HC-SR04 Echo voltage is safe for the actual UIAPduino V1.4 supply/IO setting before connection.
- Verify distance range, timeout recovery, and millisecond wait behavior on hardware.
