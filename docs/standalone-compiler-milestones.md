# Standalone compiler milestones

| Phase | Scope | State |
|---|---|---|
| 1 | IR v2, signed integer expressions, single green-flag program, initial GPIO and Wasm path | Software complete; three user hardware cases confirmed |
| 2 | NeoPixel SPI driver and color operations | Software complete; third-party report says standalone NeoPixel worked, but report commit/project metadata is unknown |
| 3 | GPIO, digital input, ADC and PWM | Implementation, CI and Wasm verification complete; feature-specific hardware checks and normal-firmware restore remain pending |
| 4 | Servo and HC-SR04 | Implementation branch in progress; no hardware verification claimed |
| 5+ | Future peripherals and concurrency | Not in scope |

Phase 3 hardware report and pending cases: [Phase 3 plan](standalone-compiler-phase3-plan.md) and [Phase 3 hardware procedure](standalone-compiler-phase3-hardware-test.md).

Phase 4 resource, output and rounding decisions: [Phase 4 plan](standalone-compiler-phase4-plan.md). Physical test wiring: [Phase 4 hardware procedure](standalone-compiler-phase4-hardware-test.md).
