# UIAPduino standalone compiler milestones

Status as of 2026-12-26. This file records implementation and verification status; hardware claims are limited to user-confirmed cases below.

| Milestone | Status | Evidence / limits |
|---|---|---|
| M0: feasibility and toolchain | Complete | Browser Wasm toolchain builds RV32EC / ILP32E ELF and raw BIN. Toolchain redistribution terms remain unresolved. |
| M1: standalone GPIO runtime | Complete | CH32V003 Flash alias `0x00000000`; physical write address `0x08000000`; GPIO D2/PC0 standalone behavior verified on hardware. |
| M2: Scratch blocks to C | Complete for initial subset | Green flag, GPIO output, literal waits, repeat and forever supported. Unsupported blocks are reported; variables, conditionals and general expressions remain future work. |
| M3: browser build and local Xcratch extension | Implemented; deployment limits remain | Xcratch extension module builds separately from Scratch VM. Local browser integration was tested. Public Xcratch loader/popup compatibility and legal redistribution of Wasm assets still need review. |
| M4: WebHID flash and recovery | Complete for existing workflow | Flash/write verification and restore of stock firmware were confirmed on hardware. No automatic flash on page load. |
| M5: UIAPduino V1.4 seamless switch | Hardware verified | User confirmed that a 380-byte candidate using PD4 successfully entered B803 after reset. V1.3 PD3 images did not. Exact bootloader binary/build remains unidentified. |
| M6: Scratch wait timing | Current configuration checked; fractional wait user-tested | Current generated code uses 24 MHz HCLK and the HCLK/8 SysTick source at 3 MHz; compare 3000 yields the intended 1 ms tick. The user's Phase 1.1 repeat-until test exercised fractional waits. An older candidate using compare 1000 is historical and is not the current generator configuration. |
| M7: NeoPixel generation and runtime | Implemented and locally verified; Phase 2 hardware check pending | Phase 1 NeoPixel behavior was user-tested. Phase 2 adds RGB, range, dim, HSV, color order, batch, and color reporter. Node/host-C/Wasm checks pass; Phase 2 has not been written to hardware. |
| M8: Phase 2 NeoPixel block coverage | Complete locally; not hardware verified | Seven opcodes are registered and implemented. Node tests, host C behavior, Wasm link, and module verification pass. Details and hardware procedures are in `standalone-compiler-phase2-plan.md` and `standalone-compiler-phase2-hardware-test.md`. |
| M9: Phase 3 GPIO, input, ADC, PWM | Complete locally; board verification pending | Central pin registry, runtime drivers, typed IR/frontend support, 87 Windows Node tests, Xcratch module build/verify, and nine RV32EC/ILP32E Wasm fixture links. Ubuntu is unavailable because WSL access is denied. Details: `standalone-compiler-phase3-plan.md`; hardware steps: `standalone-compiler-phase3-hardware-test.md`. |

## Historical V1.4 seamless-switch candidate

- Wasm BIN: `poc/ch32v003-wasm/build-scratch-seamless-v14-timing/wasm.bin` (historical timing candidate; not the current Phase 2 fixture)
- Size: 376 bytes
- SHA-256: `77f60495fa692a72a2d84e13bb529258092a40cc27f399f76250d0a4de710ebd`
- ELF entry: `0x00000000`; `.text`: 376 bytes; static RAM: 0 bytes; reserved stack: 512 bytes
- Built with RV32EC / ILP32E. Its disassembly has STK compare 1000 and PD4 D− handling. Current compiler output uses compare 3000 as documented in M6.
- User reported the roughly 1 second LED interval after flashing. This exact hash has not been reported back as flashed; the hardware timing observation is user-reported and the binary build/hash is locally verified.

## Remaining milestones / decisions

1. Confirm the exact 376-byte timing-corrected candidate hash was the one flashed for the 1-second observation.
2. Verify the Phase 2 NeoPixel behaviors on the board using the procedure in `standalone-compiler-phase2-hardware-test.md`.
3. Confirm Wasm toolchain and generated assets can be redistributed under their upstream licenses, or define a compliant local/offline delivery route.
4. Validate Xcratch public-loader behavior and extension data handoff without modifying Scratch VM/Xcratch core.
5. Confirm all Phase 2 color order, batch, startup black frame, HSV, and color-copy behavior on hardware.
6. Confirm Phase 3 input, ADC calibration/range, each PWM output, PWM+NeoPixel coexistence, and PD4 recovery on hardware.
7. Define safe recovery UX for workshops, including reset-to-B803 and stock firmware restore.

## Suggested next sequence

1. Verify the actual flashed timing-corrected image hash.
2. Have ChatGPT review this milestone file and `docs/standalone-compiler-design.md`, with special attention to reset clock assumptions, bootloader V1.4 compatibility, and compiler redistribution terms.
3. Close license and deployment decisions before public asset distribution.
4. Add NeoPixel support after obtaining hardware; preserve GPIO build and restore workflow.
5. Expand Scratch block support incrementally, retaining fail-closed reporting for unsupported blocks.
