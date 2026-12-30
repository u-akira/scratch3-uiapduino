# Documentation map

## Current references

- [Standalone block support](standalone-block-support.md) is the current opcode and limitation reference.
- [Standalone compiler design](standalone-compiler-design.md) describes the active frontend, IR, generator, runtime and Xcratch integration.
- [Phase 3 implementation record](standalone-compiler-phase3-plan.md) contains the current board mapping, WCH source references and Wasm resource table.
- [Phase 2 hardware checks](standalone-compiler-phase2-hardware-test.md) and [Phase 3 hardware checks](standalone-compiler-phase3-hardware-test.md) are the pending board validation procedures.
- [Phase 4 implementation plan](standalone-compiler-phase4-plan.md) records servo, HC-SR04, integer-distance and timer-conflict rules. [Phase 4 hardware checks](standalone-compiler-phase4-hardware-test.md) gives Scratch blocks, wiring and safety notes; physical checks remain pending.
- [Compiler milestones](standalone-compiler-milestones.md) and [compiler tasks](standalone-compiler-tasks.md) summarize the current phase state.
- [Standalone operation UI](standalone-operation-ui.md) documents the local browser workflow.
- The feature specifications cover [flash blocks](scratch3-uiapduino-flash-block-spec.md), [NeoPixel blocks](scratch3-uiapduino-neopixel-blocks-spec.md), [keyboard blocks](scratch3-uiapduino-keyboard-blocks-spec.md), [firmware management](firmware-management-blocks.md), and [WebHID peripheral connection](scratch3-webhid-peripheral-connection-flow-spec.md).
- [V1.4 firmware recovery](restore-firmware-seamless-v14.md) records the board recovery route.

## Generated Pages runtime assets

`uiapduino.mjs`, its source map, `wasm-toolchain/`, `poc/ch32v003-wasm/`, and `ScratchUiapduino.ino.bin` are runtime/build assets served from the Pages `docs/` root. They are not documentation. The Xcratch build scripts publish these files for the browser compiler; the application currently loads the worker from `poc/ch32v003-wasm/worker.js`.

The source build and local demo live in the repository-root `poc/ch32v003-wasm/`. Its `build.mjs` is still used by Phase 3 fixture verification. Keep both source tooling and the generated Pages assets unless the app and build pipeline are intentionally migrated together.

## Historical records

Previous phase plans, task snapshots, and the early Wasm investigation are under [`archive/`](archive/README.md). They preserve history and are not the current support reference.
