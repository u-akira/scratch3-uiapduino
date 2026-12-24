const workerConfig = self.UIAPDUINO_WORKER_CONFIG || {};
const assetBaseUrl = new URL(workerConfig.assetBaseUrl || './', self.location.href);
const toolchainUrl = new URL(
    workerConfig.toolchainUrl || new URLSearchParams(self.location.search).get('toolchain') || '../../.poc/wasm-toolchain/',
    assetBaseUrl
);
const wasmFilename = {
    cc1: 'cc1.wasm',
    'riscv-as': 'riscv-as.wasm',
    'riscv-ld': 'riscv-ld.wasm',
    'riscv-objcopy': 'riscv-objcopy.wasm',
    'riscv-size': 'riscv-size.wasm'
};

function log(message) {
    self.postMessage({type: 'log', message});
}

async function loadTool(name) {
    importScripts(new URL(`${name}.js`, toolchainUrl).href);
    const factory = self.createModule;
    const output = {stdout: [], stderr: []};
    const started = performance.now();
    const module = await factory({
        noInitialRun: true,
        locateFile: () => new URL(wasmFilename[name], toolchainUrl).href,
        print: line => output.stdout.push(line),
        printErr: line => output.stderr.push(line)
    });
    return {module, output, initMs: performance.now() - started};
}

function write(module, name, data) {
    module.FS.writeFile(name, data);
}

function toolDiagnostics(output) {
    const lines = [...output.stderr, ...output.stdout].flatMap(line => line.split(/\r?\n/));
    const diagnostic = /error:|warning:|fatal:|undefined reference|In function|^\s*\d+\s*\||^\s*\|\s*\^/i;
    return lines.filter(line => diagnostic.test(line)).slice(-24).join('\n');
}

function run(tool, args, label) {
    tool.output.stdout.length = 0;
    tool.output.stderr.length = 0;
    let status;
    let thrown;
    try {
        status = tool.module.callMain(args);
    } catch (error) {
        thrown = error;
    }
    if (thrown || (typeof status === 'number' && status !== 0)) {
        const diagnostics = toolDiagnostics(tool.output);
        const description = thrown instanceof Error ? thrown.message : JSON.stringify(thrown, Object.getOwnPropertyNames(thrown || {}));
        const cause = typeof status === 'number' ? ` (exit ${status})` : '';
        throw new Error(`${label}${cause}${diagnostics ? `\n${diagnostics}` : thrown ? `\n${description}` : ''}`);
    }
}

function parseSize(text) {
    const values = {};
    for (const line of text.split(/\r?\n/)) {
        const match = line.match(/^\.(text|data|bss)\s+(\d+)\s+/);
        if (match) values[match[1]] = Number(match[2]);
    }
    if (values.text === undefined) throw new Error(`Could not parse section sizes:\n${text}`);
    return {
        flashBytes: values.text + (values.data || 0),
        ramBytes: (values.data || 0) + (values.bss || 0),
        stackBytes: 512,
        sections: values,
        text
    };
}

function inspectElf(elf) {
    const view = new DataView(elf.buffer, elf.byteOffset, elf.byteLength);
    const entry = view.getUint32(24, true);
    const flags = view.getUint32(36, true);
    const phoff = view.getUint32(28, true);
    const phentsize = view.getUint16(42, true);
    const phnum = view.getUint16(44, true);
    const loads = [];
    for (let index = 0; index < phnum; index++) {
        const base = phoff + index * phentsize;
        if (view.getUint32(base, true) !== 1) continue;
        loads.push({
            address: view.getUint32(base + 8, true),
            physicalAddress: view.getUint32(base + 12, true),
            fileBytes: view.getUint32(base + 16, true),
            memoryBytes: view.getUint32(base + 20, true)
        });
    }
    return {machine: view.getUint16(18, true), entry, flags, loads};
}

async function compile(source) {
    const started = performance.now();
    const loadTimes = {};
    const c = await loadTool('cc1');
    loadTimes.cc1 = c.initMs;
    write(c.module, '/main.c', new TextEncoder().encode(source));
    log('C → RISC-V assembly');
    run(c, [
        '-march=rv32ec_zicsr', '-mabi=ilp32e', '-Oz', '-ffreestanding', '-fno-builtin',
        '-fno-stack-protector', '-ffunction-sections', '-fdata-sections',
        '-msmall-data-limit=0', '-o', '/main.s', '/main.c'
    ], 'C compile failed');
    const asm = c.module.FS.readFile('/main.s');
    const startupResponse = await fetch(new URL('./src/startup.s', assetBaseUrl));
    const linkerResponse = await fetch(new URL('./linker.ld', assetBaseUrl));
    if (!startupResponse.ok || !linkerResponse.ok) throw new Error('Could not fetch startup or linker script.');
    const startup = new TextEncoder().encode(await startupResponse.text());
    const linker = new TextEncoder().encode(await linkerResponse.text());

    const assembler = await loadTool('riscv-as');
    loadTimes.assembler = assembler.initMs;
    write(assembler.module, '/all.s', new Uint8Array([...asm, 10, ...startup]));
    log('RISC-V assembly → object');
    run(assembler, ['-march=rv32ec_zicsr', '-mabi=ilp32e', '-o', '/app.o', '/all.s'], 'Assembler failed');

    const ld = await loadTool('riscv-ld');
    loadTimes.linker = ld.initMs;
    write(ld.module, '/app.o', assembler.module.FS.readFile('/app.o'));
    write(ld.module, '/linker.ld', linker);
    log('Linking CH32V003 ELF');
    run(ld, ['-m', 'elf32lriscv', '--gc-sections', '--no-relax', '-T', '/linker.ld', '/app.o', '-o', '/app.elf'], 'Link failed');

    const objcopy = await loadTool('riscv-objcopy');
    loadTimes.objcopy = objcopy.initMs;
    write(objcopy.module, '/app.elf', ld.module.FS.readFile('/app.elf'));
    log('ELF → raw BIN');
    run(objcopy, ['-O', 'binary', '/app.elf', '/app.bin'], 'objcopy failed');
    const elf = ld.module.FS.readFile('/app.elf');
    const bin = objcopy.module.FS.readFile('/app.bin');

    const sizeTool = await loadTool('riscv-size');
    loadTimes.size = sizeTool.initMs;
    write(sizeTool.module, '/app.elf', elf);
    run(sizeTool, ['-A', '/app.elf'], 'size failed');
    const size = parseSize(sizeTool.output.stdout.join('\n'));
    const elfInfo = inspectElf(elf);
    const loadEnd = Math.max(...elfInfo.loads.map(segment => segment.physicalAddress + segment.fileBytes));
    const loadStart = Math.min(...elfInfo.loads.map(segment => segment.physicalAddress));
    const addressesFit = elfInfo.loads.every(segment => (
        (segment.physicalAddress >= 0x00000000 && segment.physicalAddress + segment.fileBytes <= 0x00004000) ||
        (segment.physicalAddress >= 0x08000000 && segment.physicalAddress + segment.fileBytes <= 0x08004000) ||
        (segment.physicalAddress >= 0x20000000 && segment.physicalAddress + segment.memoryBytes <= 0x20000800)
    ));
    const report = {
        ...size,
        elfBytes: elf.length,
        binBytes: bin.length,
        elfFlags: `0x${elfInfo.flags.toString(16)}`,
        machine: `0x${elfInfo.machine.toString(16)}`,
        entry: `0x${elfInfo.entry.toString(16)}`,
        loadStart: `0x${loadStart.toString(16)}`,
        loadEnd: `0x${loadEnd.toString(16)}`,
        loadSegments: elfInfo.loads,
        addressesFit,
        underFlashLimit: size.flashBytes <= 16384,
        ramTotalBytes: size.ramBytes + size.stackBytes,
        underRamLimit: size.ramBytes + size.stackBytes <= 2048,
        totalMs: +(performance.now() - started).toFixed(1),
        toolInitMs: Object.fromEntries(Object.entries(loadTimes).map(([key, value]) => [key, +value.toFixed(1)]))
    };
    if (elfInfo.machine !== 0xf3 || elfInfo.entry !== 0 || elfInfo.flags !== 9 || !addressesFit || !report.underFlashLimit || !report.underRamLimit) {
        throw new Error(`Target validation failed: ${JSON.stringify(report, null, 2)}`);
    }
    return {report, elf, bin};
}

self.onmessage = async event => {
    if (event.data?.type !== 'compile') return;
    try {
        const result = await compile(event.data.source);
        self.postMessage({type: 'result', report: result.report, bin: result.bin, elf: result.elf}, [result.bin.buffer, result.elf.buffer]);
    } catch (error) {
        self.postMessage({type: 'error', message: error?.message || String(error)});
    }
};
