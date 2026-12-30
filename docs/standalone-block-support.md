# Standalone compiler block support

Status: Phase 1 through Phase 3 software tests and Wasm builds pass. The user confirmed the three Phase 1 hardware cases listed below. A third party reported standalone NeoPixel operation but did not provide the tested MJS commit or Scratch block layout. Phase 3 GPIO, digital input, ADC, PWM, PWM/NeoPixel coexistence, and firmware restore remain hardware-unverified.

## Scratch standard blocks

| Opcode | Support | Limits |
|---|---|---|
| `data_variable` | Yes | Scalar variables only. Variable ID determines identity. Stage variables are shared; sprite variables are local. Lists and broadcast variables are rejected. The current runtime value is captured as the startup value. |
| `data_setvariableto` | Yes | Numeric Phase 1 values only. Assignment uses checked signed 32-bit lowering. |
| `data_changevariableby` | Yes | Numeric Phase 1 values only. Addition overflow stops the program. |
| `operator_add` / `operator_subtract` | Yes | Checked signed 32-bit result; overflow stops the program. |
| `operator_multiply` | Yes | Software checked multiplication; overflow stops the program. |
| `operator_divide` | Restricted | Integer result only. Zero divisor, `INT32_MIN / -1`, and non-integral result stop the program. `5 / 2` is rejected at runtime rather than truncated. |
| `operator_mod` | Yes | Integer operands; follows Scratch floored-division remainder sign behavior. Zero divisor stops the program. |
| `operator_equals` / `operator_lt` / `operator_gt` | Yes | Numeric operands only. String comparison is unsupported. |
| `operator_and` / `operator_or` / `operator_not` | Yes | Boolean IR operands. Unsupported coercions are diagnosed. |
| `control_if` / `control_if_else` | Yes | Supported expression conditions. |
| `control_repeat` | Yes | Numeric integer count, 0..1,000,000. Dynamic count is evaluated once at loop entry. Out-of-range dynamic values stop the program. |
| `control_repeat_until` | Yes | Condition checked before each body iteration. |
| `control_wait` | Yes | Numeric literal seconds may be fractional and are rounded to milliseconds. Dynamic wait is integer seconds only, 0..4,294,967. |
| `control_wait_until` | Yes | Condition rechecked every 33 ms. |

General numeric expressions use Phase 1 signed 32-bit integer behavior. A Scratch `text` shadow is accepted in a numeric input only when its full trimmed content is a decimal numeric token; ordinary text, fractional literals, and non-finite values are rejected. Fractional literal seconds remain supported in `control_wait`. The expression IR uses abstract `number` and `boolean` types and does not encode C or target ABI types.

## Phase 1.1 regression notes

- Connected input blocks take precedence over their shadow defaults. A missing connected block reference is an error; a shadow is used only when the primary input is unconnected.
- `digitalWrite` matches the regular runtime: numeric zero writes LOW and any nonzero signed 32-bit value writes HIGH, whether supplied as a literal, variable, or expression.
- Checked multiplication now detects overflow in either operand order, including `INT32_MIN * -1`. Host execution tests also cover add, subtract, negate, exact division, and Scratch-style modulo boundaries.
- IR v2 accepts structured expressions only and validates statement fields before C generation. The legacy IR v1 path remains separately supported.
- Runtime arithmetic faults stop in a tight loop. The existing V1.4 reset-to-bootloader path remains configured before user code, but hardware recovery from each fault has not been exercised.
- Local Wasm fixture results: NeoPixel-free GPIO output `.text` 432 bytes, `.data` 4 bytes, `.bss` 0, BIN 436 bytes; NeoPixel output `.text` 1,224 bytes, `.data` 4 bytes, `.bss` 392, BIN 1,228 bytes. The 512-byte stack reserve gives 516 and 908 bytes of RAM respectively. Both are within 16 KiB Flash and 2 KiB RAM.

### User-confirmed hardware cases

1. Variable-driven GPIO blinking succeeded.
2. `repeat_until`, variable updates, comparisons, and fractional-second wait succeeded.
3. Variable-driven NeoPixel brightness changes succeeded.

These checks confirm only the listed programs. They do not confirm arithmetic overflow behavior, fault recovery, every supported reporter/input shape, or all dynamic NeoPixel arguments.

### Issue status

- Issue [#5](https://github.com/u-akira/scratch3-uiapduino/issues/5) is closed. Frontend and generator checks enforce repeat count 0..1,000,000, including runtime values; local tests cover the boundaries.
- Issue [#6](https://github.com/u-akira/scratch3-uiapduino/issues/6) is closed. The generated clock setup selects 24 MHz HCLK and uses SysTick compare 3000 with the /8 counter source, yielding the intended 1 ms tick. Fractional waits worked in the user's hardware case; a separate precision measurement was not done.

## Runtime faults and memory

Arithmetic overflow, invalid integer division, negative/out-of-range dynamic repeat and dynamic wait call `uiap_runtime_fault`, which halts in a tight loop. The startup reset-to-bootloader configuration is set before the Scratch program begins. No interrupt or boot register is changed by the fault handler; the V1.4 physical reset/recovery route remains available by design. This reset behavior was not physically tested for this Phase 1 candidate.

Combined local Wasm validation fixture: `.text` 1,872 bytes, `.data` 4 bytes, `.bss` 392 bytes, 512-byte stack reservation, BIN 1,876 bytes. NeoPixel-free representative: `.text` 392 bytes, `.data` 0, `.bss` 0 after linker garbage collection.
## UIAPduino extension block support (Phase 2)

| Opcode | Support | Limits / behavior |
|---|---|---|
| `uiapduino_pinMode` | Yes | Fixed integer D0..D12 except D8 when NeoPixel is used. Modes: 0 input, 1 output, 2 input pull-up. Reserved USB/reset/serial pins are rejected. |
| `uiapduino_digitalWrite` | Yes | Fixed integer D0..D12 except D8 when NeoPixel is used. Numeric VALUE zero writes LOW; nonzero writes HIGH. ADC-shared pins cannot also be used as digital GPIO in one program. |
| `uiapduino_digitalRead` | Yes | Boolean expression; reads the live GPIO input register. Supports conditional, logical, wait-until and repeat-until expressions. |
| `uiapduino_analogRead` | Yes | Fixed ADC channel 0..3, meaning A0..A3 rather than D numbers. Returns 10-bit 0..1023. Physical ADC pins cannot also be used as GPIO/PWM in the same program. |
| `uiapduino_analogA0`..`uiapduino_analogA3` | Yes | Live number reporters lowered to the shared ADC driver. ADC reads are side effects and are sequenced in numeric/comparison expressions. |
| `uiapduino_analogWrite` | Restricted | PWM pins D0/D2/D5/D6/D12 only; fixed pin and numeric VALUE expression. 1kHz; VALUE clamps to 0..255. pinMode disables that pin's PWM output. |
| `uiapduino_neoBegin` | Restricted | LED count remains a literal 1..64; brightness is a literal 0..100. Clears logical RGB and sends a black frame on start. Color-order selection is retained across begin, matching the normal runtime. |
| `uiapduino_neoBrightness` | Yes | Numeric integer expressions; clamps to 0..100 and changes only the transmit scale. The logical RGB buffer is unchanged. |
| `uiapduino_neoSetColor` | Yes | One-based index accepts numeric expressions. COLOR is validated as a literal or `neoGetColor` reporter before an out-of-range index becomes a no-op. |
| `uiapduino_neoSetRgb` | Yes | Dynamic index and RGB numeric expressions. RGB rounds literal values and clamps all channels to 0..255; index is one-based and out-of-range is a no-op. |
| `uiapduino_neoSetHsv` | Yes | Dynamic index/H/S/V numeric expressions. Integer H wraps modulo 100; S and V clamp to 0..100. RGB output is within one channel value of normal runtime results across integer H/S/V input values. |
| `uiapduino_neoSetRange` | Yes | Dynamic one-based INDEX and COUNT. Negative count is a no-op; range clamps to the configured LED count without adding INDEX+COUNT. COLOR is a literal or `neoGetColor` reporter. |
| `uiapduino_neoDim` | Yes | Dynamic numeric integer percent, clamped to 0..100. Destructively scales the stored RGB bytes with nearest-integer rounding; differs from non-destructive brightness. |
| `uiapduino_neoSeen` | Restricted | Two fixed distinct R/G/B menu values select one of six channel permutations. Dynamic text is diagnosed. Logical RGB bytes are kept in original order and only the pre-send buffer is permuted. Default remains GRB. |
| `uiapduino_neoBatch` | Yes | C-shaped block. Suppresses automatic frames inside nested batches and sends once when the outer batch ends. Explicit `neoShow` still transmits immediately. A `neoBegin` nested anywhere inside a batch is rejected. |
| `uiapduino_neoGetColor` | Restricted | Returns an abstract `color` value from the logical RGB buffer. Out-of-range returns black. Accepted only by `neoSetColor`, `neoSetRange`, and `neoFill`; no color variables, string operations, or numeric conversions. |
| `uiapduino_neoFill` | Yes | COLOR is a literal or `neoGetColor` reporter. |
| `uiapduino_neoShow` / `uiapduino_neoClear` | Yes | Explicit show always sends; clear updates the logical RGB buffer and uses normal auto-show/batch behavior. |
| `uiapduino_neoRainbow` / `uiapduino_neoShift` | Yes | Existing offset and signed shift semantics retained. Both participate in batch auto-show suppression. |

Expression IR remains abstract: general numeric inputs lower to the existing checked signed 32-bit backend, and color is an IR-only value type lowered to a packed 24-bit RGB value. General numeric expressions therefore remain integer-only. Numeric literal fields, numeric text blocks, and inline Scratch text inputs use the same complete decimal-token parser; empty strings, non-finite values, and values outside signed 32-bit range are rejected. Fixed HEX colors in `text` blocks use a separate color-literal parser. Fractional literal values used by RGB/HSV/percent-style inputs are rounded at that input boundary; fractional arithmetic expressions fail IR validation rather than being silently truncated. The HSV host comparison covered all 1,020,100 integer H/S/V combinations (H 0..99, S/V 0..100) with maximum channel delta 1 versus the regular runtime formula.

The NeoPixel sender keeps its existing 24 MHz clock, 6 MHz SPI, PC6 output, 16-bit sends, encoding table, and interrupt handling. HSV conversion, color ordering, and brightness scaling happen before IRQ masking. The SPI byte emission loop is unchanged.

## Phase 3 GPIO, ADC, PWM

The [Phase 3 plan](standalone-compiler-phase3-plan.md) records the board pin registry, source references, conflict policy, register setup, third-party report and eleven Wasm fixture sizes/hashes. The [hardware procedure](standalone-compiler-phase3-hardware-test.md) covers multiple GPIOs, button inputs, ADC/NeoPixel, PWM, coexistence and restoration. The report covers only a standalone NeoPixel path; the listed Phase 3-specific cases remain unverified.

Pins D13/D14 are reserved for USB and D14 is also required for the V1.4 recovery route. D15/D16 are conservatively reserved for UIAPSerial and D17 for RESET. NeoPixel reserves D8/PC6 whenever `neoBegin` is present. ADC only accepts A0..A3 and conflicts with GPIO/PWM use of the same physical pad. PWM uses TIM1 default channels D0/D5/D6/D12 and TIM2 default D2; remapped timer routes are unsupported. The registry deliberately rejects pins whose safe use cannot be established.

## Phase 4 servo and distance

The [Phase 4 plan](standalone-compiler-phase4-plan.md) records the timer and integer-distance policy. The [hardware procedure](standalone-compiler-phase4-hardware-test.md) includes the Japanese Scratch blocks, wiring, external servo power, shared ground, Echo voltage check and restore procedure. The four opcodes are implemented in IR v2; physical servo and HC-SR04 operation remains unverified.

Servo menu labels map as D2→TIM2_CH3, D5→TIM1_CH3, A1→D0/TIM1_CH2, A2→D6/TIM1_CH4, A3→D12/TIM1_CH1. TIM1/TIM2 each have one period shared across all active channels. PWM is fixed at 1 kHz, so it cannot share a timer with servo. Servo frequency is 1–500 Hz; timer conversion must produce `1 <= CCR <= ARR`, leaving both HIGH and LOW phases. Same-pin `pinMode`, GPIO, ADC, PWM and distance use are rejected. HC-SR04 defaults to Echo D3, Trig D4; both defaults and configured pins remain reserved whenever distance is used, even after custom pin selection. Multiple servo frequencies are conservatively rejected at compile time. D8/PC6 is rejected for Echo/Trig and remains reserved by NeoPixel; D13+ remain reserved.

HC-SR04 uses a 10 µs Trig pulse, waits at most 20 ms for Echo to return LOW before triggering, and bounds Echo rise/fall waits. A completed read enforces at least 60 ms between trigger starts per the module datasheet; quick distance reporter calls therefore block for the remaining interval. SysTick is a 32-bit upcounter in HCLK/8 mode here. Host tests cover unsigned rollover and the generated elapsed calculation. Physical timing is still unverified.

Phase 2 local integrated Wasm fixture: `.text` 2,408 bytes, `.data` 0, `.bss` 404 bytes, BIN 2,408 bytes. With the 512-byte stack reservation RAM is 916 bytes. A no-NeoPixel program is `.text` 348 bytes, `.data` 0, `.bss` 0, showing link-time removal of the driver and buffers. No Phase 2 block has been written to hardware yet.
