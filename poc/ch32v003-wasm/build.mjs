import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { performance } from 'node:perf_hooks';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const src = path.join(here, 'src');
const sourcePath = process.argv[2]
    ? path.resolve(here, process.argv[2])
    : path.join(src, 'main.c');
const out = process.argv[3]
    ? path.resolve(here, process.argv[3])
    : path.join(here, 'build');
const wasmDir = path.join(root, '.poc/wasm-toolchain');
const nativeDir = path.join(root, '.poc/ch32rv-toolchain/ch32rv-toolchain/bin');
const require = createRequire(import.meta.url);
const commonFlags = [
    '-march=rv32ec_zicsr', '-mabi=ilp32e', '-Oz', '-ffreestanding', '-fno-builtin',
    '-fno-stack-protector', '-ffunction-sections', '-fdata-sections',
    '-msmall-data-limit=0'
];
const timings = {};
const wasmNames = {
    cc1: 'cc1.wasm',
    'riscv-as': 'riscv-as.wasm',
    'riscv-ld': 'riscv-ld.wasm',
    'riscv-objcopy': 'riscv-objcopy.wasm',
    'riscv-size': 'riscv-size.wasm'
};

await mkdir(out, {recursive: true});

function native(exe, args, label) {
    const result = spawnSync(path.join(nativeDir, exe), args, {encoding: 'utf8', cwd: here});
    const log = [result.stdout, result.stderr].filter(Boolean).join('');
    if (result.error || result.status !== 0) {
        throw new Error(`${label} failed (${result.status}): ${result.error || log}`);
    }
    return log;
}

async function wasmModule(name) {
    console.log(`Wasm module init: ${name}`);
    const factory = require(path.join(wasmDir, `${name}.js`));
    const logs = [];
    const started = performance.now();
    const module = await factory({
        noInitialRun: true,
        locateFile: file => path.join(wasmDir, wasmNames[name] || file),
        print: line => logs.push(line),
        printErr: line => logs.push(line)
    });
    timings[`wasm-init-${name}`] = +(performance.now() - started).toFixed(1);
    module._logs = logs;
    return module;
}

function wasmRun(module, args, label) {
    console.log(`Wasm stage: ${label}`);
    module._logs.length = 0;
    let status;
    let thrown;
    try {
        status = module.callMain(args);
    } catch (error) {
        thrown = error;
    }
    if (thrown || (typeof status === 'number' && status !== 0)) {
        const diagnostics = module._logs.filter(line => /error:|warning:|fatal:|undefined reference|In function/i.test(line)).slice(-24).join('\n');
        const description = thrown instanceof Error ? thrown.message : JSON.stringify(thrown, Object.getOwnPropertyNames(thrown || {}));
        const cause = typeof status === 'number' ? ` (exit ${status})` : '';
        throw new Error(`${label} failed${cause}: ${diagnostics || description}`);
    }
    return module._logs.join('\n');
}

function writeModuleFile(module, filename, bytes) {
    try {
        module.FS.writeFile(filename, bytes);
    } catch (error) {
        throw new Error(`writing ${filename} to tool filesystem failed: ${error?.message || error}`);
    }
}

function hash(data) {
    return createRequire(import.meta.url)('node:crypto').createHash('sha256').update(data).digest('hex');
}

async function saveModuleOutput(module, from, to) {
    const bytes = module.FS.readFile(from);
    await writeFile(to, bytes);
    return bytes;
}

const nativeStart = performance.now();
native('clang.exe', [
    '--target=riscv32-unknown-elf', ...commonFlags,
    '-c', sourcePath, '-o', path.join(out, 'native-main.o')
], 'native C compile');
native('clang.exe', [
    '--target=riscv32-unknown-elf', '-march=rv32ec_zicsr', '-mabi=ilp32e',
    '-c', path.join(src, 'startup.s'), '-o', path.join(out, 'native-startup.o')
], 'native startup assemble');
native('clang.exe', [
    '--target=riscv32-unknown-elf', '-march=rv32ec_zicsr', '-mabi=ilp32e',
    '-nostdlib', '-nostartfiles', `-Wl,-T,${path.join(here, 'linker.ld')}`,
    '-Wl,--gc-sections', '-Wl,--no-relax', `-Wl,-Map,${path.join(out, 'native.map')}`,
    path.join(out, 'native-startup.o'), path.join(out, 'native-main.o'),
    '-o', path.join(out, 'native.elf')
], 'native link');
native('llvm-objcopy.exe', ['-O', 'binary', path.join(out, 'native.elf'), path.join(out, 'native.bin')], 'native objcopy');
timings.nativeMs = +(performance.now() - nativeStart).toFixed(1);

const cSource = await readFile(sourcePath);
const startup = await readFile(path.join(src, 'startup.s'));
const linker = await readFile(path.join(here, 'linker.ld'));
const cc1 = await wasmModule('cc1');
writeModuleFile(cc1, '/main.c', cSource);
let started = performance.now();
wasmRun(cc1, [...commonFlags, '-o', '/main.s', '/main.c'], 'Wasm C compile');
timings.wasmCompileMs = +(performance.now() - started).toFixed(1);
const assembly = cc1.FS.readFile('/main.s');

const assembler = await wasmModule('riscv-as');
writeModuleFile(assembler, '/all.s', Buffer.concat([assembly, Buffer.from('\n'), startup]));
wasmRun(assembler, ['-march=rv32ec_zicsr', '-mabi=ilp32e', '-o', '/app.o', '/all.s'], 'Wasm assemble');

const linkerTool = await wasmModule('riscv-ld');
writeModuleFile(linkerTool, '/app.o', assembler.FS.readFile('/app.o'));
writeModuleFile(linkerTool, '/linker.ld', linker);
started = performance.now();
wasmRun(linkerTool, [
    '-m', 'elf32lriscv', '--gc-sections', '--no-relax', '-T', '/linker.ld',
    '-Map', '/main.map', '/app.o', '-o', '/wasm.elf'
], 'Wasm link');
timings.wasmLinkMs = +(performance.now() - started).toFixed(1);

const objcopy = await wasmModule('riscv-objcopy');
writeModuleFile(objcopy, '/wasm.elf', linkerTool.FS.readFile('/wasm.elf'));
wasmRun(objcopy, ['-O', 'binary', '/wasm.elf', '/wasm.bin'], 'Wasm objcopy');
const sizeTool = await wasmModule('riscv-size');
writeModuleFile(sizeTool, '/wasm.elf', linkerTool.FS.readFile('/wasm.elf'));
const wasmSizeLog = wasmRun(sizeTool, ['-A', '/wasm.elf'], 'Wasm size');

const wasmElf = await saveModuleOutput(linkerTool, '/wasm.elf', path.join(out, 'wasm.elf'));
const wasmBin = await saveModuleOutput(objcopy, '/wasm.bin', path.join(out, 'wasm.bin'));
const nativeElf = await readFile(path.join(out, 'native.elf'));
const nativeBin = await readFile(path.join(out, 'native.bin'));
const readelf = path.join(nativeDir, 'llvm-readelf.exe');
const sectionInfo = spawnSync(readelf, ['-h', '-A', '-l', '-S', path.join(out, 'wasm.elf')], {encoding: 'utf8'});
if (sectionInfo.status !== 0) throw new Error(`ELF inspection failed: ${sectionInfo.stderr}`);
await writeFile(path.join(out, 'wasm-readelf.txt'), sectionInfo.stdout);
const nativeSections = spawnSync(readelf, ['-h', '-A', '-l', '-S', path.join(out, 'native.elf')], {encoding: 'utf8'});
if (nativeSections.status !== 0) throw new Error(`Native ELF inspection failed: ${nativeSections.stderr}`);
await writeFile(path.join(out, 'native-readelf.txt'), nativeSections.stdout);
const nativeSize = native('llvm-size.exe', ['-A', path.join(out, 'native.elf')], 'native size');
await writeFile(path.join(out, 'native-size.txt'), nativeSize);
await writeFile(path.join(out, 'wasm-size.txt'), wasmSizeLog);

const moduleNames = ['cc1', 'riscv-as', 'riscv-ld', 'riscv-objcopy', 'riscv-size'];
let wasmAssets = 0;
for (const name of moduleNames) {
    for (const ext of ['.js', '.wasm']) {
        wasmAssets += (await readFile(path.join(wasmDir, `${name}${ext}`))).length;
    }
}
const summary = {
    target: 'CH32V003 / rv32ec_zicsr / ilp32e',
    flags: commonFlags,
    timingsMs: timings,
    assets: {
        releaseArchiveBytes: 64374131,
        browserModulesJsAndWasmBytes: wasmAssets,
        browserModules: moduleNames
    },
    outputs: {
        native: {elfBytes: nativeElf.length, binBytes: nativeBin.length, elfSha256: hash(nativeElf), binSha256: hash(nativeBin)},
        wasm: {elfBytes: wasmElf.length, binBytes: wasmBin.length, elfSha256: hash(wasmElf), binSha256: hash(wasmBin)},
        elfBytesEqual: nativeElf.equals(wasmElf),
        binBytesEqual: nativeBin.equals(wasmBin)
    },
    wasmSize: wasmSizeLog,
    nativeSize
};
await writeFile(path.join(out, 'summary.json'), JSON.stringify(summary, null, 2));
console.log(JSON.stringify(summary, null, 2));
