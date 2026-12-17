const MAX_FLASH_BYTES = 16 * 1024;
const MAX_RAM_BYTES = 2 * 1024;
const BOOTLOADER_VENDOR_ID = 0x1209;
const BOOTLOADER_PRODUCT_ID = 0xb803;

export const RESTORE_FIRMWARE_SHA256 = '93f6131634ca11e810be102ce39bafc424994dba4c90fe6a9ebc8f47ad18b729';

export function inspectNativeElf(elf) {
    if (!(elf instanceof Uint8Array) || elf.byteLength < 52 ||
        elf[0] !== 0x7f || elf[1] !== 0x45 || elf[2] !== 0x4c || elf[3] !== 0x46 ||
        elf[4] !== 1 || elf[5] !== 1) {
        throw new Error('ELFヘッダー（32-bit little-endian）を確認できません。');
    }
    const view = new DataView(elf.buffer, elf.byteOffset, elf.byteLength);
    const machine = view.getUint16(18, true);
    const entry = view.getUint32(24, true);
    const flags = view.getUint32(36, true);
    const phoff = view.getUint32(28, true);
    const phentsize = view.getUint16(42, true);
    const phnum = view.getUint16(44, true);
    if (!phnum || phentsize < 32 || phoff + phentsize * phnum > elf.byteLength) {
        throw new Error('ELFプログラムヘッダーが不正です。');
    }
    const loads = [];
    for (let i = 0; i < phnum; i++) {
        const offset = phoff + i * phentsize;
        if (view.getUint32(offset, true) !== 1) continue;
        loads.push({
            address: view.getUint32(offset + 8, true),
            physicalAddress: view.getUint32(offset + 12, true),
            fileBytes: view.getUint32(offset + 16, true),
            memoryBytes: view.getUint32(offset + 20, true)
        });
    }
    if (!loads.length) throw new Error('ELFにロード可能なセグメントがありません。');
    return {machine, entry, flags, loads};
}

export function validateBuildArtifact(result) {
    if (!result || !(result.bin instanceof Uint8Array) || !(result.elf instanceof Uint8Array)) {
        throw new Error('ELFまたはBINが生成されていません。');
    }
    const report = result.report;
    const elf = inspectNativeElf(result.elf);
    if (!report || elf.machine !== 0xf3 || elf.entry !== 0 || elf.flags !== 9 ||
        report.machine !== '0xf3' || report.entry !== '0x0' || report.elfFlags !== '0x9') {
        throw new Error('ELFの機種、entry、命令セット属性を確認できません。');
    }
    const flashLoads = elf.loads.filter(segment => segment.physicalAddress < 0x4000);
    const loadEnd = Math.max(...flashLoads.map(segment => segment.physicalAddress + segment.fileBytes));
    const reportedLoadEnd = Number.parseInt(report.loadEnd, 16);
    const loadsFit = elf.loads.every(segment => (
        (segment.physicalAddress < 0x4000 && segment.physicalAddress + segment.fileBytes <= MAX_FLASH_BYTES) ||
        (segment.physicalAddress >= 0x08000000 && segment.physicalAddress + segment.fileBytes <= 0x08004000) ||
        (segment.physicalAddress >= 0x20000000 && segment.physicalAddress + segment.memoryBytes <= 0x20000800)
    ));
    if (!flashLoads.length || !loadsFit || Math.min(...flashLoads.map(segment => segment.physicalAddress)) !== 0 ||
        !Array.isArray(report.loadSegments) || report.loadSegments.length !== elf.loads.length || report.addressesFit !== true ||
        report.loadSegments.some((segment, index) => (
            segment.address !== elf.loads[index].address ||
            segment.physicalAddress !== elf.loads[index].physicalAddress ||
            segment.fileBytes !== elf.loads[index].fileBytes ||
            segment.memoryBytes !== elf.loads[index].memoryBytes
        )) ||
        report.loadStart !== '0x0' || !Number.isFinite(loadEnd) || !Number.isFinite(reportedLoadEnd) || loadEnd > MAX_FLASH_BYTES ||
        report.loadEnd !== `0x${loadEnd.toString(16)}`) {
        throw new Error('ELFのロード先アドレスを確認できません。');
    }
    if (report.underFlashLimit !== true || !Number.isFinite(report.flashBytes) || report.flashBytes < 0 || report.flashBytes > MAX_FLASH_BYTES ||
        result.bin.byteLength === 0 || result.bin.byteLength > MAX_FLASH_BYTES) {
        throw new Error('BINまたはFlash使用量がCH32V003の16KB制限を超えています。');
    }
    if (report.underRamLimit !== true || !Number.isFinite(report.ramTotalBytes) || report.ramTotalBytes < 0 || report.ramTotalBytes > MAX_RAM_BYTES) {
        throw new Error('RAM使用量がCH32V003の2KB制限を超えています。');
    }
    if (!Number.isFinite(report.binBytes) || report.binBytes !== result.bin.byteLength) throw new Error('レポートとBINのサイズが一致しません。');
    return result;
}

export async function validateRestoreArtifact(bin, sha256, expectedSize) {
    if (!(bin instanceof Uint8Array) || bin.byteLength === 0) {
        throw new Error('復元用BINが読み込めません。');
    }
    if (bin.byteLength !== expectedSize) throw new Error(`復元用BINのサイズが一致しません。${bin.byteLength}/${expectedSize} bytes`);
    const actual = await sha256(bin);
    if (actual !== RESTORE_FIRMWARE_SHA256) {
        throw new Error(`復元用BINのSHA-256が一致しません。取得値: ${actual}`);
    }
    return {bin: Uint8Array.from(bin), sha256: actual};
}

function button(document, label, action, className = '') {
    const element = document.createElement('button');
    element.type = 'button';
    element.textContent = label;
    element.dataset.action = action;
    element.className = className;
    element.style.cssText = 'padding:10px 16px;font-size:16px;cursor:pointer;';
    return element;
}

export default class FirmwareOperationDialog {
    constructor({document, inspectProject, compile, loadRestoreImage, sha256, requestDevice, prepareFlash, flash, afterRestore, onBusyChange}) {
        if (!document?.body) throw new Error('Xcratch画面のDOMを利用できません。');
        this.document = document;
        this.inspectProject = inspectProject;
        this.compileProject = compile;
        this.loadRestoreImage = loadRestoreImage;
        this.sha256 = sha256;
        this.requestDevice = requestDevice;
        this.prepareFlash = prepareFlash;
        this.flash = flash;
        this.afterRestore = afterRestore;
        this.onBusyChange = onBusyChange;
        this.root = null;
        this.busy = false;
        this.mode = null;
        this.artifact = null;
        this.removers = [];
        this._buildControls();
    }

    _buildControls() {
        const d = this.document;
        this.root = d.createElement('div');
        this.root.dataset.uiapduinoFirmwareDialog = 'true';
        this.root.style.cssText = 'position:fixed;inset:0;z-index:2147483000;background:rgba(0,0,0,.55);display:none;align-items:center;justify-content:center;padding:16px;';
        this.panel = d.createElement('section');
        this.panel.setAttribute('role', 'dialog');
        this.panel.setAttribute('aria-modal', 'true');
        this.panel.setAttribute('aria-labelledby', 'uiapduino-firmware-title');
        this.panel.style.cssText = 'box-sizing:border-box;width:min(620px,100%);max-height:90vh;overflow:auto;background:white;color:#222;border-radius:12px;padding:22px;font:16px/1.5 system-ui,sans-serif;box-shadow:0 8px 36px rgba(0,0,0,.35);';
        this.title = d.createElement('h2');
        this.title.id = 'uiapduino-firmware-title';
        this.title.style.cssText = 'margin:0 0 12px;font-size:24px;';
        this.summary = d.createElement('p');
        this.summary.style.cssText = 'margin:8px 0;';
        this.instructions = d.createElement('p');
        this.instructions.style.cssText = 'padding:12px;background:#fff2c2;border-radius:6px;margin:12px 0;';
        this.status = d.createElement('p');
        this.status.setAttribute('role', 'status');
        this.status.setAttribute('aria-live', 'polite');
        this.status.style.cssText = 'font-weight:600;margin:12px 0;';
        this.details = d.createElement('pre');
        this.details.style.cssText = 'white-space:pre-wrap;overflow-wrap:anywhere;background:#f3f4f6;padding:12px;border-radius:6px;font:13px/1.45 ui-monospace,monospace;';
        this.error = d.createElement('p');
        this.error.setAttribute('role', 'alert');
        this.error.style.cssText = 'white-space:pre-wrap;color:#a11;font-weight:600;';
        this.actions = d.createElement('div');
        this.actions.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;flex-wrap:wrap;margin-top:16px;';
        this.cancelButton = button(d, '閉じる', 'cancel');
        this.compileButton = button(d, 'コンパイル', 'compile');
        this.finalButton = button(d, '書き込む', 'final', 'uiapduino-final-action');
        this.finalButton.disabled = true;
        this.actions.append(this.cancelButton, this.compileButton, this.finalButton);
        this.panel.append(this.title, this.summary, this.instructions, this.status, this.details, this.error, this.actions);
        this.root.append(this.panel);
        d.body.append(this.root);
        this._listen(this.cancelButton, 'click', () => this.close());
        this._listen(this.compileButton, 'click', () => this._compile());
        this._listen(this.finalButton, 'click', () => this._finalAction());
        this._listen(d, 'keydown', event => {
            if (event.key === 'Escape' && this.root.style.display !== 'none' && !this.busy) this.close();
        });
    }

    _listen(target, type, listener) {
        target.addEventListener(type, listener);
        this.removers.push(() => target.removeEventListener(type, listener));
    }

    open(mode) {
        if (this.busy) return;
        if (!this.root) this._buildControls();
        this.mode = mode;
        this.artifact = null;
        this.root.style.display = 'flex';
        this.error.textContent = '';
        this.details.textContent = '';
        this.finalButton.disabled = true;
        this.compileButton.hidden = mode !== 'build';
        this.finalButton.hidden = mode !== 'restore';
        if (mode === 'build') {
            this.title.textContent = '単独動作用ファームウェアを書き込む';
            this.summary.textContent = '対象：UIAPduino CH32V003 V1.4 / 書き込みデバイス：UIAPduino Bootloader 1209:B803';
            this.instructions.textContent = '通常のScratch制御ファームウェアは上書きされます。書き込む前に基板のリセットボタンを押してB803ブートローダーに切り替えてください。復元時もリセットボタンを押し「Scratch制御に戻す」を使います。';
            this.status.textContent = 'Scratchプロジェクトを読み取り専用で確認します。コンパイルを押すまでビルドは始まりません。';
            this.compileButton.disabled = false;
            try {
                this.inspectProject();
                this.status.textContent = '未対応ブロックはありません。プロジェクトを確認しました。コンパイルを押すとBINを生成します。';
            } catch (error) {
                this.compileButton.disabled = true;
                this.status.textContent = '未対応ブロックがあるため、コンパイルできません。';
                this.error.textContent = error?.blockErrors?.length ?
                    `${error.message}\n${error.blockErrors.map(item => `${item.target} / ${item.opcode} / ${item.blockId}: ${item.reason}`).join('\n')}` :
                    (error?.message || String(error));
            }
        } else {
            this.title.textContent = 'Scratch制御に戻す';
            this.summary.textContent = '対象：UIAPduino CH32V003 V1.4 / 書き込みデバイス：UIAPduino Bootloader 1209:B803';
            this.instructions.textContent = '「確認して復元する」を押す前に基板のリセットボタンを押し、B803ブートローダーにしてください。復元中はUSB接続が一時的に切れます。Scratchプロジェクトは変更されません。';
            this.status.textContent = '復元用ファームウェアを検証しています。';
            this.finalButton.hidden = false;
            this._loadAndVerifyRestore();
        }
    }

    async _compile() {
        if (this.busy || this.mode !== 'build') return;
        this.busy = true;
        this._setBusy(true);
        this.error.textContent = '';
        this.details.textContent = '';
        this.finalButton.disabled = true;
        try {
            this.status.textContent = 'ブロックを確認してコンパイルしています…';
            const result = validateBuildArtifact(await this.compileProject(message => {
                this.status.textContent = `コンパイル中：${message}`;
            }));
            const hash = await this.sha256(result.bin);
            this.artifact = {...result, bin: Uint8Array.from(result.bin), sha256: hash};
            const report = result.report;
            this.details.textContent = [
                '機種：CH32V003 / RV32E',
                `ELF machine：${report.machine} / flags：${report.elfFlags} / entry：${report.entry}`,
                `ELFロード範囲：${report.loadStart} ～ ${report.loadEnd}（実行alias 0x00000000）`,
                '物理Flash書き込み先：0x08000000',
                `BIN：${report.binBytes} bytes / Flash：${report.flashBytes}/${MAX_FLASH_BYTES} bytes`,
                `RAM + stack：${report.ramTotalBytes}/${MAX_RAM_BYTES} bytes`,
                `SHA-256：${hash}`
            ].join('\n');
            this.status.textContent = '検証に成功しました。内容を確認してから書き込めます。';
            this.finalButton.hidden = false;
            this.finalButton.textContent = '確認して書き込む';
            this.finalButton.disabled = false;
        } catch (error) {
            this.artifact = null;
            this.status.textContent = 'コンパイルまたは検証に失敗しました。書き込みはできません。';
            this.error.textContent = error?.blockErrors?.length ?
                `${error.message}\n${error.blockErrors.map(item => `${item.target} / ${item.opcode} / ${item.blockId}: ${item.reason}`).join('\n')}` :
                (error?.message || String(error));
        } finally {
            this.busy = false;
            this._setBusy(false);
        }
    }

    async _loadAndVerifyRestore() {
        this.busy = true;
        this._setBusy(true);
        try {
            const image = await this.loadRestoreImage();
            this.artifact = await validateRestoreArtifact(image.bin, this.sha256, image.expectedSize);
            this.details.textContent = [
                `復元用BIN：${this.artifact.bin.byteLength} bytes`,
                `SHA-256：${this.artifact.sha256}`,
                'このBINはraw形式です。BIN単体にはELFヘッダーがないため、命令セットやロードアドレスはBIN単体からは検証できません。',
                '既知の埋め込みBINの固定SHA-256との一致を確認しました。'
            ].join('\n');
            this.status.textContent = '復元用ファームウェアを検証しました。';
            this.finalButton.textContent = '確認して復元する';
            this.finalButton.disabled = false;
        } catch (error) {
            this.artifact = null;
            this.status.textContent = '復元用BINを検証できません。復元はできません。';
            this.error.textContent = error?.message || String(error);
        } finally {
            this.busy = false;
            this._setBusy(false);
        }
    }

    async _finalAction() {
        if (this.busy || !this.artifact) return;
        const mode = this.mode;
        const snapshot = this.artifact;
        this.busy = true;
        this._setBusy(true);
        this.error.textContent = '';
        try {
            this.status.textContent = 'B803ブートローダーを選んでください。必要ならリセットボタンを押します。';
            // requestDevice is invoked synchronously from this user click, before any await.
            const selection = this.requestDevice();
            const devices = await selection;
            const device = devices?.[0];
            if (!device) {
                this.status.textContent = 'デバイスを選択できませんでした。書き込みは行っていません。リセットボタンを押してB803に切り替え、もう一度操作できます。';
                return;
            }
            if (device.vendorId !== BOOTLOADER_VENDOR_ID || device.productId !== BOOTLOADER_PRODUCT_ID) {
                throw new Error('選択したデバイスはUIAPduino Bootloader (1209:B803)ではありません。');
            }
            const hashNow = await this.sha256(snapshot.bin);
            if (hashNow !== snapshot.sha256) throw new Error('確認済みBINが変更されています。操作を中止しました。');
            await this.prepareFlash(device);
            this.status.textContent = '書き込み・照合中です。USBケーブルを抜かないでください。';
            const ok = await this.flash(snapshot.bin, device, progress => {
                this.status.textContent = `書き込み・照合中：${progress}`;
            });
            if (!ok) throw new Error('書き込みまたは照合に失敗しました。自動再試行はしていません。');
            this.status.textContent = mode === 'build' ?
                '書き込みと照合に成功しました。電源のみで動作します。' :
                '通常ファームウェアの書き込みと照合に成功しました。再接続を確認しています。';
            this.finalButton.hidden = true;
            this.compileButton.hidden = true;
            this.cancelButton.textContent = '閉じる';
            if (mode === 'restore') {
                try {
                    await this.afterRestore();
                    this.status.textContent = '復元に成功しました。XcratchからUIAPduinoへ再接続できます。';
                } catch (error) {
                    this.status.textContent = `復元は成功しましたが、再接続確認に失敗しました：${error.message || error}`;
                }
            }
        } catch (error) {
            this.status.textContent = '処理に失敗しました。自動再試行はしていません。';
            this.error.textContent = error?.message || String(error);
        } finally {
            this.busy = false;
            this._setBusy(false);
        }
    }

    _setBusy(busy) {
        this.onBusyChange?.(busy);
        this.compileButton.disabled = busy;
        this.cancelButton.disabled = busy;
        if (busy) this.finalButton.disabled = true;
        else if (this.artifact) this.finalButton.disabled = false;
    }

    setProgress(message) {
        if (this.root?.style.display !== 'none') this.status.textContent = message;
    }

    close() {
        if (this.busy) return;
        this.artifact = null;
        for (const remove of this.removers.splice(0)) remove();
        this.root?.remove();
        this.root = null;
    }

    dispose() {
        this.close();
    }
}
