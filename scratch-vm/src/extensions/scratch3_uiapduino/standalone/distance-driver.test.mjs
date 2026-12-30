import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import test from 'node:test';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {checkedArithmeticC} from './expression.mjs';
import {generateDistanceDriverC} from './distance-driver.mjs';
import {generateC} from './c-generator.mjs';

function hostCompiler() {
    if (process.platform !== 'win32') return {command: process.env.CC || 'cc'};
    const vswhere = path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft Visual Studio', 'Installer', 'vswhere.exe');
    const vs = spawnSync(vswhere, ['-latest', '-products', '*', '-property', 'installationPath'], {encoding: 'utf8', windowsHide: true});
    return vs.status === 0 && vs.stdout.trim() ? {command: 'cmd.exe', vcvars: path.join(vs.stdout.trim(), 'VC', 'Auxiliary', 'Build', 'vcvars64.bat')} : undefined;
}

test('HC-SR04 uses the generated up-counter math, bounded edge waits, 60 ms trigger interval and recovery in host C', t => {
    const compiler = hostCompiler();
    if (!compiler) return t.skip('Host C compiler is unavailable.');
    const generated = generateDistanceDriverC();
    assert.match(generated, /uiap_distance_elapsed\(u32 start\) \{ return STK_CNTR-start; \}/);
    const waitC = generateC({version: 2, variables: [], scripts: [{event: 'greenFlag', body: [{type: 'wait', seconds: 0.001, sourceBlockId: 'wait'}]}]});
    const waitFunction = waitC.match(/static void uiap_wait_milliseconds\(u32 milliseconds\)\n\{[\s\S]*?\n\}/)?.[0];
    assert.ok(waitFunction, 'Expected the normal generated millisecond wait implementation.');
    const directory = mkdtempSync(path.join(tmpdir(), 'uiap-distance-'));
    try {
        const sourcePath = path.join(directory, 'distance.c');
        const executablePath = path.join(directory, process.platform === 'win32' ? 'distance.exe' : 'distance');
        const source = [
            '#include <stdlib.h>', '#include <stdint.h>', '#include <string.h>',
            'typedef unsigned int u32; typedef unsigned char u8;',
            'static volatile u32 mock_counter=0u,mock_ctlr=0u,mock_cmpr=0u,mock_sr=0u; static u32 mock_total=0u;',
            'static void mock_tick(void) { if(mock_ctlr&1u) { ++mock_counter; ++mock_total; if(mock_counter>=mock_cmpr) { mock_sr|=1u; if(mock_ctlr&8u)mock_counter=0u; } } }',
            'static u32 *mock_counter_lvalue(void) { mock_tick(); return (u32 *)&mock_counter; } static u32 *mock_sr_lvalue(void) { mock_tick(); return (u32 *)&mock_sr; }',
            '#define STK_CNTR (*mock_counter_lvalue())', '#define STK_CTLR mock_ctlr', '#define STK_CMPR mock_cmpr', '#define STK_SR (*mock_sr_lvalue())',
            'static void uiap_gpio_mode(u32 pin,u32 mode) { (void)pin; (void)mode; }',
            'static u32 mock_echo_mode=0u,mock_echo_width=300u,mock_triggered=0u,mock_trig_high=0u,mock_trigger_rise=0u,mock_trigger_fall=0u,mock_trigger_count=0u,mock_first_trigger_total=0u,mock_last_trigger_total=0u,mock_pulse_width=0u;',
            'static u32 uiap_gpio_read(u32 pin) { if(pin!=3u) return 0u; if(mock_echo_mode==2u) return 1u; if(mock_echo_mode==3u) return mock_triggered?1u:0u; if(mock_echo_mode==1u||!mock_triggered) return 0u; { u32 age=mock_counter-mock_trigger_fall; return age>=9u&&age<9u+mock_echo_width; } }',
            'static void uiap_gpio_write(u32 pin,u32 value) { if(pin!=4u) return; if(value) { mock_trig_high=1u; mock_trigger_rise=mock_counter; } else if(mock_trig_high) { mock_trig_high=0u; mock_trigger_fall=mock_counter; mock_pulse_width=mock_trigger_fall-mock_trigger_rise; mock_triggered=1u; ++mock_trigger_count; if(mock_trigger_count==1u)mock_first_trigger_total=mock_total; mock_last_trigger_total=mock_total; } else { mock_triggered=0u; } }',
            checkedArithmeticC().replace('static void uiap_runtime_fault(void) { for (;;) { } }', 'static void uiap_runtime_fault(void) { exit(86); }'),
            generateDistanceDriverC(),
            waitFunction,
            'int main(void) { u32 elapsed=0u,result,oldTriggers;',
            'mock_ctlr=0x9u;mock_cmpr=0xFFFFFFFFu;mock_counter=0xFFFFFFFCu; if(uiap_distance_elapsed(0xFFFFFFFCu)!=1u)return 1;',
            'mock_counter=0xFFFFFFFEu; if(uiap_distance_elapsed(0xFFFFFFFCu)!=4u)return 2; mock_counter=2u; if(uiap_distance_elapsed(0xFFFFFFFCu)!=7u)return 15; mock_ctlr=0u;',
            'mock_echo_mode=0u;mock_echo_width=3u*5800u;result=uiap_distance_read(); if(result<99u||result>101u)return 3; if(mock_pulse_width<29u||mock_pulse_width>31u)return 4; if(mock_cmpr!=0xFFFFFFFFu||mock_ctlr!=0u)return 5;',
            'oldTriggers=mock_trigger_count;mock_echo_mode=1u; if(uiap_distance_read()!=0u||mock_trigger_count!=oldTriggers+1u)return 6;',
            'mock_echo_mode=2u;oldTriggers=mock_trigger_count; if(uiap_distance_read()!=0u||mock_trigger_count!=oldTriggers)return 7;',
            'mock_echo_mode=3u;oldTriggers=mock_trigger_count; if(uiap_distance_read()!=0u||mock_trigger_count!=oldTriggers+1u)return 8;',
            'mock_echo_mode=0u;mock_echo_width=3u*5800u; if(uiap_distance_read()<99u)return 9; if(mock_last_trigger_total-mock_first_trigger_total<180000u)return 10;',
            'if(uiap_distance_cm_from_us(28u)!=0u||uiap_distance_cm_from_us(29u)!=1u||uiap_distance_cm_from_us(86u)!=1u||uiap_distance_cm_from_us(87u)!=2u)return 11;',
            'uiap_wait_milliseconds(1u); if(mock_ctlr!=0u)return 12; mock_echo_mode=0u; if(uiap_distance_read()<99u)return 13; if(mock_trigger_count<5u)return 14; return 0; }'
        ].join('\n');
        writeFileSync(sourcePath, source);
        if (process.platform === 'win32') {
            const batch = path.join(directory, 'build.cmd');
            writeFileSync(batch, `@echo off\r\ncall "${compiler.vcvars}" >nul\r\nif errorlevel 1 exit /b 1\r\ncl /nologo /TC /O2 "${sourcePath}" /Fe:"${executablePath}"\r\nexit /b %errorlevel%\r\n`);
            const build = spawnSync(compiler.command, ['/d', '/c', batch], {encoding: 'utf8', windowsHide: true});
            assert.equal(build.status, 0, `Host distance C build failed:\n${build.stdout}\n${build.stderr}`);
        } else {
            const build = spawnSync(compiler.command, ['-std=c99', '-O2', sourcePath, '-o', executablePath], {encoding: 'utf8'});
            assert.equal(build.status, 0, `Host distance C build failed:\n${build.stdout}\n${build.stderr}`);
        }
        const run = spawnSync(executablePath, [], {encoding: 'utf8', windowsHide: true});
        assert.equal(run.status, 0, `HC-SR04 register/time simulation failed with ${run.status}.`);
        t.diagnostic('up-counter direction/wrap, Trig width, no-echo/pre-HIGH/post-HIGH failures, recovery, 60 ms interval, rounding, and wait reuse passed');
    } finally {
        rmSync(directory, {recursive: true, force: true});
    }
});
