# UIAPduino firmware management blocks

The UIAPduino extension adds two stack-shaped command blocks:

- `単独動作用に書き込む`
- `Scratch制御に戻す`

Executing either command opens an in-page dialog. The command itself does not compile, access WebHID, or write firmware. The project is inspected read-only when the dialog opens. For a standalone build, press `コンパイル`, review the target, memory use, and SHA-256, then press `確認して書き込む` to open the browser's B803 device picker. Before the final action, put the V1.4 board in bootloader mode with its reset button. Only `1209:B803` is accepted.

For restore, the embedded `ScratchUiapduino.ino.bin` is checked against its expected 12,204-byte size and pinned SHA-256 `16e3f82d30db48e26d0f4108158a44c8bc9141c84c390204c5021100ba35375b` before enabling `確認して復元する`. The BIN is raw, so it has no ELF header to inspect; the digest pins the previously verified firmware bytes.

Canceling the dialog or the device picker does not flash. During compile or flash, operation controls are disabled. A flash failure is shown in the dialog and is not automatically retried. The underlying existing rv003usb flasher retains its bounded protocol-level report retries and verification behavior.

The modal is a standalone DOM element created by the extension module; it does not use Xcratch React components or modify Scratch VM/GUI. The integration tests use a fake DOM and mocked flasher. No real device write or browser E2E was run for this change.
