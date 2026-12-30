# Standalone compiler task status

## Complete in earlier phases

- [x] Keep the one-script target, IR v2 validation, expression order and checked integer runtime.
- [x] Implement NeoPixel and Phase 3 GPIO, input, ADC and PWM drivers with software conflict checks.
- [x] Record the third-party Phase 3 NeoPixel report without promoting it to a Phase 3 GPIO/ADC/PWM hardware pass.
- [x] Move historical plans and scratch notes under ignored `docs/archive/`; keep current support/design records in the docs root.

## Phase 4

- [x] Implement `uiapduino_servo`, `uiapduino_servoConfig`, `uiapduino_distance`, `uiapduino_distanceConfig` in IR v2/frontend/C lowering.
- [x] Add timer and pin conflict validation, preserve numeric distance expression order and loop reevaluation.
- [x] Add host C register-output tests for TIM1/TIM2, servo clamp/configuration and HC-SR04 timeout/recovery/rounding.
- [x] Add eleven Phase 4 Wasm fixture sources and resource inspection runner.
- [x] Document hardware procedure, servo power, common ground and HC-SR04 Echo voltage check.
- [x] Windows Node suite 93/93; host C servo and HC-SR04 tests pass; all eleven Wasm fixture/resource checks pass (results in the Phase 4 plan).
- [x] Xcratch `npm run build:module` and `npm run verify:module` pass on Windows.
- [ ] Run the updated Node suite on Ubuntu CI and record its host-compiler skips.
- [ ] Confirm PR #9 contains only Phase 3 record/cleanup; push Phase 4 on its own branch and open a separate PR.
- [ ] Obtain physical servo and HC-SR04 results; keep hardware status pending until supplied.

Current contracts: [block support](standalone-block-support.md), [design](standalone-compiler-design.md), [Phase 4 plan](standalone-compiler-phase4-plan.md), and [Phase 4 hardware checks](standalone-compiler-phase4-hardware-test.md).
