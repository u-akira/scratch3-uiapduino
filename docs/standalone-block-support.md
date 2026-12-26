# Standalone compiler block support

Status: Phase 1, Phase 1.1, and Phase 2 local tests and Wasm builds pass. The user confirmed the three Phase 1 hardware cases listed below. Phase 2 NeoPixel behavior has not been tested on hardware.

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

## UIAPduino extension blocks

| Opcode | Support | Limits / runtime behavior |
|---|---|---|
| `uiapduino_pinMode` | Restricted | D2 output only. |
| `uiapduino_digitalWrite` | Yes | D2 only. Numeric VALUE zero writes LOW; nonzero writes HIGH. |
| `uiapduino_neoBegin` | Restricted | COUNT must be a literal 1..64. BRIGHTNESS must be a literal; rounded and clamped to 0..100. |
| `uiapduino_neoBrightness` | Yes | Dynamic numeric value; rounded and clamped to 0..100. |
| `uiapduino_neoSetColor` | Yes | COLOR must be a literal. INDEX is Scratch 1-based, rounded, then checked against configured LED count. Out of range is a no-op. |
| `uiapduino_neoFill` | Yes | Literal color only. |
| `uiapduino_neoShow` / `uiapduino_neoClear` | Yes | No arguments. |
| `uiapduino_neoRainbow` | Yes | Dynamic integer OFFSET wraps by 100 before mapping to the driver's 1536-step phase. |
| `uiapduino_neoShift` | Yes | Dynamic integer STEP; existing driver wraps by configured LED count. |

NeoPixel SPI waveform generation remains in `neopixel-driver.mjs`. Brightness scaling happens before transmission and the send loop only emits the encoded buffer.

## Runtime faults and memory

Arithmetic overflow, invalid integer division, negative/out-of-range dynamic repeat and dynamic wait call `uiap_runtime_fault`, which halts in a tight loop. The startup reset-to-bootloader configuration is set before the Scratch program begins. No interrupt or boot register is changed by the fault handler; the V1.4 physical reset/recovery route remains available by design. This reset behavior was not physically tested for this Phase 1 candidate.

Combined local Wasm validation fixture: `.text` 1,872 bytes, `.data` 4 bytes, `.bss` 392 bytes, 512-byte stack reservation, BIN 1,876 bytes. NeoPixel-free representative: `.text` 392 bytes, `.data` 0, `.bss` 0 after linker garbage collection.
## Phase 2 NeoPixel support (supersedes the earlier extension table)

| Opcode | Support | Limits / behavior |
|---|---|---|
| `uiapduino_neoBegin` | Restricted | LED count remains a literal 1..64; brightness is a literal 0..100. Clears logical RGB and sends a black frame on start. Color-order selection is retained across begin, matching the normal runtime. |
| `uiapduino_neoBrightness` | Yes | Numeric integer expressions; clamps to 0..100 and changes only the transmit scale. The logical RGB buffer is unchanged. |
| `uiapduino_neoSetColor` | Yes | One-based index accepts numeric expressions. Literal color or `neoGetColor` reporter. Configured-range misses are no-ops. |
| `uiapduino_neoSetRgb` | Yes | Dynamic index and RGB numeric expressions. RGB rounds literal values and clamps all channels to 0..255; index is one-based and out-of-range is a no-op. |
| `uiapduino_neoSetHsv` | Yes | Dynamic index/H/S/V numeric expressions. Integer H wraps modulo 100; S and V clamp to 0..100. RGB output is within one channel value of normal runtime results across integer H/S/V input values. |
| `uiapduino_neoSetRange` | Yes | Dynamic one-based INDEX and COUNT. Negative count is a no-op; range clamps to the configured LED count without adding INDEX+COUNT. Literal color or `neoGetColor` reporter. |
| `uiapduino_neoDim` | Yes | Dynamic numeric integer percent, clamped to 0..100. Destructively scales the stored RGB bytes with nearest-integer rounding; differs from non-destructive brightness. |
| `uiapduino_neoSeen` | Restricted | Two fixed distinct R/G/B menu values select one of six channel permutations. Dynamic text is diagnosed. Logical RGB bytes are kept in original order and only the pre-send buffer is permuted. Default remains GRB. |
| `uiapduino_neoBatch` | Yes | C-shaped block. Suppresses automatic frames inside nested batches and sends once when the outer batch ends. Explicit `neoShow` still transmits immediately. A `neoBegin` nested anywhere inside a batch is rejected. |
| `uiapduino_neoGetColor` | Restricted | Returns an abstract `color` value from the logical RGB buffer. Out-of-range returns black. Accepted only by `neoSetColor`, `neoSetRange`, and `neoFill`; no color variables, string operations, or numeric conversions. |
| `uiapduino_neoFill` | Yes | Literal color or `neoGetColor` reporter. |
| `uiapduino_neoShow` / `uiapduino_neoClear` | Yes | Explicit show always sends; clear updates the logical RGB buffer and uses normal auto-show/batch behavior. |
| `uiapduino_neoRainbow` / `uiapduino_neoShift` | Yes | Existing offset and signed shift semantics retained. Both participate in batch auto-show suppression. |

Expression IR remains abstract: general numeric inputs lower to the existing checked signed 32-bit backend, and color is an IR-only value type lowered to a packed 24-bit RGB value. General numeric expressions therefore remain integer-only. The HSV host comparison covered all 1,020,100 integer H/S/V combinations (H 0..99, S/V 0..100) with maximum channel delta 1 versus the regular runtime formula.

The NeoPixel sender keeps its existing 24 MHz clock, 6 MHz SPI, PC6 output, 16-bit sends, encoding table, and interrupt handling. HSV conversion, color ordering, and brightness scaling happen before IRQ masking. The SPI byte emission loop is unchanged.

Phase 2 local integrated Wasm fixture: `.text` 2,408 bytes, `.data` 0, `.bss` 404 bytes, BIN 2,408 bytes. With the 512-byte stack reservation RAM is 916 bytes. A no-NeoPixel program is `.text` 348 bytes, `.data` 0, `.bss` 0, showing link-time removal of the driver and buffers. No Phase 2 block has been written to hardware yet.
