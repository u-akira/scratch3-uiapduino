import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {phase4Fixtures, writePhase4Fixtures} from './phase4-fixtures.mjs';

const standaloneDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(standaloneDir, '../../../../../');
const buildScript = path.join(repoRoot, 'poc/ch32v003-wasm/build.mjs');
const nm = path.join(repoRoot, '.poc/ch32rv-toolchain/ch32rv-toolchain/bin/llvm-nm.exe');
const outRoot = path.join(repoRoot, '.tmp-phase4/builds');
const fixtureDir = await writePhase4Fixtures();

for (const [name, ir] of Object.entries(phase4Fixtures)) {
    const source = path.join(fixtureDir, `${name}.c`);
    const output = path.join(outRoot, name);
    const build = spawnSync(process.execPath, [buildScript, source, output], {encoding: 'utf8', windowsHide: true});
    if (build.status !== 0) throw new Error(`${name} failed to link:\n${build.stdout}\n${build.stderr}`);
    const summary = JSON.parse(await readFile(path.join(output, 'summary.json'), 'utf8'));
    const elf = await readFile(path.join(output, 'wasm-readelf.txt'), 'utf8');
    const size = await readFile(path.join(output, 'wasm-size.txt'), 'utf8');
    const symbols = spawnSync(nm, ['-a', path.join(output, 'wasm.elf')], {encoding: 'utf8', windowsHide: true});
    assert.equal(symbols.status, 0, `${name}: ELF symbol inspection failed: ${symbols.stderr}`);
    assert.match(summary.target, /rv32ec.*ilp32e/);
    assert.match(elf, /Entry point address:\s+0x0\b/);
    assert.match(elf, /Flags:\s+0x9, RVC, RVE/);
    const text = Number(size.match(/\.text\s+(\d+)/)?.[1]);
    const data = Number(size.match(/\.data\s+(\d+)/)?.[1]);
    const bss = Number(size.match(/\.bss\s+(\d+)/)?.[1]);
    assert.ok(Number.isFinite(text + data + bss), `${name}: section sizes missing`);
    assert.ok(text + data <= 16 * 1024, `${name}: Flash exceeds 16 KiB`);
    assert.ok(data + bss + 512 <= 2 * 1024, `${name}: RAM including 512-byte stack reserve exceeds 2 KiB`);
    assert.ok(summary.outputs.wasm.binBytes <= 16 * 1024, `${name}: BIN exceeds 16 KiB`);
    assert.doesNotMatch(symbols.stdout, /\bU\s+(__mulsi3|__divsi3|__udivsi3|__modsi3|__umodsi3)\b/, `${name}: compiler helper remains unresolved`);
    const serialized = JSON.stringify(ir);
    const hasServo = /uiap_servo_(?:freq|mask|pulse)/.test(symbols.stdout);
    const hasDistance = /uiap_distance_/.test(symbols.stdout);
    assert.equal(hasServo, serialized.includes('"type":"servo"') || serialized.includes('"type":"servoConfig"'));
    assert.equal(hasDistance, serialized.includes('distanceRead') || serialized.includes('distanceConfig'));
    console.log(`${name}\tBIN=${summary.outputs.wasm.binBytes}\tRAM=${data + bss}+512\tSHA256=${summary.outputs.wasm.binSha256}`);
}
