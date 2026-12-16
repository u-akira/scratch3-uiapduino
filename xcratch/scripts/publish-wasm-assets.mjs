import fs from 'fs-extra';
import path from 'node:path';

if (process.env.UIAPDUINO_WASM_REDISTRIBUTION_CONFIRMED !== '1') {
    throw new Error('Wasm asset publication is disabled until third-party redistribution terms are confirmed. Set UIAPDUINO_WASM_REDISTRIBUTION_CONFIRMED=1 only after legal review.');
}

const projectDir = process.cwd();
const repoDir = path.resolve(projectDir, '..');
const docsDir = path.resolve(repoDir, 'docs');
const toolchainDir = path.resolve(repoDir, '.poc/wasm-toolchain');
const pocDir = path.resolve(repoDir, 'poc/ch32v003-wasm');
const vmDir = path.resolve(repoDir, 'scratch-vm/src/extensions/scratch3_uiapduino');

const toolNames = ['cc1', 'riscv-as', 'riscv-ld', 'riscv-objcopy', 'riscv-size'];
for (const name of toolNames) {
    for (const extension of ['.js', '.wasm']) {
        const source = path.join(toolchainDir, `${name}${extension}`);
        if (!fs.existsSync(source)) throw new Error(`Missing browser Wasm asset: ${source}. See poc/ch32v003-wasm/README.md.`);
    }
}

const compilerOut = path.join(docsDir, 'wasm-toolchain');
fs.ensureDirSync(compilerOut);
for (const name of toolNames) {
    for (const extension of ['.js', '.wasm']) {
        fs.copyFileSync(path.join(toolchainDir, `${name}${extension}`), path.join(compilerOut, `${name}${extension}`));
    }
}

const pocOut = path.join(docsDir, 'poc/ch32v003-wasm');
fs.ensureDirSync(path.join(pocOut, 'src'));
for (const name of ['worker.js', 'linker.ld', 'standalone.html', 'standalone-app.mjs']) {
    fs.copyFileSync(path.join(pocDir, name), path.join(pocOut, name));
}
fs.copyFileSync(path.join(pocDir, 'src/startup.s'), path.join(pocOut, 'src/startup.s'));
fs.copyFileSync(path.join(vmDir, 'rv003usbFlasher.js'), path.join(pocOut, 'rv003usbFlasher.js'));
fs.copyFileSync(path.join(repoDir, 'sketches/ScratchUiapduino.ino.bin'), path.join(docsDir, 'ScratchUiapduino.ino.bin'));
console.log('Published standalone builder, five Wasm tools, rv003usb flasher, and recovery BIN into docs/.');
