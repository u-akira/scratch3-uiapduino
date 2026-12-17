# Restored firmware: V1.4 reset-to-bootloader

The previous recovery image did not include UIAPduino V1.4's reset-to-bootloader setup sequence. As a result, after using **Scratch制御に戻す**, pressing reset restarted the normal firmware instead of returning to the `1209:B803` bootloader.

The normal firmware setup now runs UIAP's documented sequence before starting WebHID:

```cpp
if (FLASH->STATR & (1 << 14)) NVIC_SystemReset();
SystemReset_StartMode(Start_Mode_BOOT);
pinMode(PD4, OUTPUT);
```

This is the V1.4 reset-button method from [UIAP's seamless switch documentation](https://www.uiap.jp/uiapduino/pro-micro/ch32v003/v1dot4#seamless-switch). It keeps normal Scratch/WebHID operation and arms the next reset to enter the bootloader. The already verified standalone runtime uses the equivalent reset-to-bootloader mechanism.

## Rebuilt recovery image

- Source: `sketches/ScratchUiapduino/ScratchUiapduino.ino`
- Target: UIAPduino CH32V003 V1.4, `UIAP_HID:ch32v:CH32V003`, Keyboard+Mouse+WebHID, size optimization with LTO
- Flash: 12,124 / 16,384 bytes
- RAM: 744 / 2,048 bytes
- Padded raw BIN: 12,288 bytes
- SHA-256: `93f6131634ca11e810be102ce39bafc424994dba4c90fe6a9ebc8f47ad18b729`

The extension's embedded recovery image and its pinned digest have been updated to this build. No firmware was written to a device during this change. The reset-to-B803 behavior after restoring this rebuilt image still needs hardware confirmation.

## Rebuild

```powershell
arduino-cli compile --fqbn UIAP_HID:ch32v:CH32V003:pnum=V14,usb=kbdweb,opt=oslto,pwm=default,xserial=none --output-dir .tmp-v14-seamless sketches/ScratchUiapduino
Copy-Item .tmp-v14-seamless/ScratchUiapduino.ino.bin sketches/ScratchUiapduino.ino.bin
cd xcratch
npm run embed-bin
npm run build:module
npm run verify:module
```

After the updated extension is served and loaded, use **Scratch制御に戻す** once to install this recovery image. Then press reset: it should enumerate as `1209:B803`, allowing another standalone image to be flashed. The final reset-to-B803 cycle must be verified on the V1.4 board before treating it as hardware-confirmed.
