import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import test from 'node:test';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {checkedArithmeticC, servoPulseTimerCounts} from './expression.mjs';
import {generateServoDriverC} from './servo-driver.mjs';

function hostCompiler() {
    if (process.platform !== 'win32') return {command: process.env.CC || 'cc', prefix: [], suffix: []};
    const vswhere = path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft Visual Studio', 'Installer', 'vswhere.exe');
    const vs = spawnSync(vswhere, ['-latest', '-products', '*', '-property', 'installationPath'], {encoding: 'utf8', windowsHide: true});
    if (vs.status !== 0 || !vs.stdout.trim()) return undefined;
    return {command: 'cmd.exe', prefix: ['/d', '/c'], vcvars: path.join(vs.stdout.trim(), 'VC', 'Auxiliary', 'Build', 'vcvars64.bat')};
}

test('servo timer driver executes output compare and configuration behavior on a host C compiler', t => {
    const compiler = hostCompiler();
    if (!compiler) return t.skip('Host C compiler is unavailable.');
    const directory = mkdtempSync(path.join(tmpdir(), 'uiap-servo-'));
    try {
        const compareCases = [];
        for (let frequency = 1; frequency <= 500; frequency++) {
            const divisor = Math.ceil(24000000 / (frequency * 65536));
            const period = Math.floor(24000000 / (frequency * divisor));
            const pulseLimit = Math.floor(1000000 / frequency);
            const minPulse = Math.ceil(divisor / 24);
            const maxComparePulse = Math.floor(((period - 1) * divisor) / 24);
            for (const pulse of new Set([1, minPulse - 1, minPulse, minPulse + 1, maxComparePulse - 1, maxComparePulse, maxComparePulse + 1, pulseLimit - 1, pulseLimit, pulseLimit + 1])) {
                if (pulse < 1) continue;
                compareCases.push([frequency, pulse, servoPulseTimerCounts(frequency, pulse) ? 1 : 0]);
            }
        }
        compareCases.push([50, 500, 1], [50, 2270, 1], [441, 2266, 1], [441, 2267, 0]);
        const compareTable = compareCases.map(([frequency, pulse, valid]) => `{${frequency}u,${pulse}u,${valid}u}`).join(',');
        const sourcePath = path.join(directory, 'servo.c');
        const executablePath = path.join(directory, process.platform === 'win32' ? 'servo.exe' : 'servo');
        const source = [
            '#include <stdlib.h>', '#include <string.h>',
            'typedef unsigned int u32; typedef unsigned char u8;',
            'static u32 regs[48]; static u32 *reg_ptr(u32 a){ switch(a){',
            'case 0x40021018u:return &regs[0]; case 0x4002101Cu:return &regs[1];',
            'case 0x40010800u:return &regs[2]; case 0x40011000u:return &regs[3]; case 0x40011400u:return &regs[4];',
            'case 0x40012C00u:return &regs[5]; case 0x40012C14u:return &regs[6]; case 0x40012C18u:return &regs[7]; case 0x40012C1Cu:return &regs[8]; case 0x40012C20u:return &regs[9]; case 0x40012C28u:return &regs[10]; case 0x40012C2Cu:return &regs[11]; case 0x40012C34u:return &regs[12]; case 0x40012C38u:return &regs[13]; case 0x40012C3Cu:return &regs[14]; case 0x40012C40u:return &regs[15]; case 0x40012C44u:return &regs[16];',
            'case 0x40000000u:return &regs[17]; case 0x40000014u:return &regs[18]; case 0x4000001Cu:return &regs[19]; case 0x40000020u:return &regs[20]; case 0x40000028u:return &regs[21]; case 0x4000002Cu:return &regs[22]; case 0x4000003Cu:return &regs[23]; default:return &regs[47]; } }',
            '#define REG32(a) (*reg_ptr(a))',
            '#define RCC_APB2PCEN REG32(0x40021018u)', '#define GPIOA_CFGLR REG32(0x40010800u)', '#define GPIOC_CFGLR REG32(0x40011000u)', '#define GPIOD_CFGLR REG32(0x40011400u)',
            checkedArithmeticC().replace('static void uiap_runtime_fault(void) { for (;;) { } }', 'static void uiap_runtime_fault(void) { exit(86); }'),
            generateServoDriverC(),
            `static const u32 compare_cases[][3]={${compareTable}};`,
            `int main(int argc,char **argv){ if(argc>1){ if(argv[1][0]=='z')uiap_servo_config(0u,500u,2270u);else if(argv[1][0]=='l')uiap_servo_config(1u,1u,500000u);else if(argv[1][0]=='r'){uiap_servo_config(50u,500u,2270u);uiap_servo_write(5u,180);uiap_servo_config(500u,500u,1000u);uiap_servo_write(6u,90);}else uiap_servo_config(1u,999999u,999999u);return 1; } for(u32 i=0u;i<sizeof(compare_cases)/sizeof(compare_cases[0]);i++){u32 d,p,c;u32 valid=uiap_servo_compare(compare_cases[i][0],compare_cases[i][1],&d,&p,&c);if(valid!=compare_cases[i][2])return 30;}`,
            'for(u32 f=1u;f<=500u;f++){u32 d,p,c,lo,hi; if(!uiap_servo_period(f,&d,&p)||p<2u||p>65536u)return 20; lo=(d+23u)/24u; if(!uiap_servo_compare(f,lo,&d,&p,&c)||c<1u||c>p-1u)return 21; if(uiap_servo_compare(f,lo-1u,&d,&p,&c))return 22; hi=((p*d+23u)/24u)-1u; if(hi>=1000000u/f)hi=1000000u/f-1u; if(!uiap_servo_compare(f,hi,&d,&p,&c)||c<1u||c>p-1u)return 23; if(uiap_servo_compare(f,hi+1u,&d,&p,&c))return 24;}',
            'uiap_servo_config(50u,500u,2270u); uiap_servo_write(5u,0); if(TIM1_PSC!=7u||TIM1_ARR!=59999u||TIM1_CH3CVR!=1500u)return 1;',
            'uiap_servo_write(6u,90); if(TIM1_CH4CVR!=4155u)return 2;',
            'uiap_servo_config(100u,400u,2400u); uiap_servo_write(0u,180); if(TIM1_PSC!=3u||TIM1_ARR!=59999u||TIM1_CH3CVR!=3000u||TIM1_CH4CVR!=8310u||TIM1_CH2CVR!=14400u)return 3;',
            'uiap_servo_config(50u,2270u,500u); uiap_servo_write(2u,-10); if(TIM2_PSC!=7u||TIM2_ARR!=59999u||TIM2_CH3CVR!=6810u)return 4;',
            'uiap_servo_write(2u,200); if(TIM2_CH3CVR!=1500u)return 5; return 0; }'
        ].join('\n');
        writeFileSync(sourcePath, source);
        if (process.platform === 'win32') {
            const batch = path.join(directory, 'build.cmd');
            writeFileSync(batch, `@echo off\r\ncall "${compiler.vcvars}" >nul\r\nif errorlevel 1 exit /b 1\r\ncl /nologo /TC /O2 "${sourcePath}" /Fe:"${executablePath}"\r\nexit /b %errorlevel%\r\n`);
            const build = spawnSync(compiler.command, [...compiler.prefix, batch], {encoding: 'utf8', windowsHide: true});
            assert.equal(build.status, 0, `Host servo C build failed:\n${build.stdout}\n${build.stderr}`);
        } else {
            const build = spawnSync(compiler.command, ['-std=c99', '-O2', sourcePath, '-o', executablePath], {encoding: 'utf8'});
            assert.equal(build.status, 0, `Host servo C build failed:\n${build.stdout}\n${build.stderr}`);
        }
        const run = spawnSync(executablePath, [], {encoding: 'utf8', windowsHide: true});
        assert.equal(run.status, 0, `Servo register simulation failed with ${run.status}.`);
        for (const mode of ['zero', 'low', 'high', 'reconfigure']) {
            const invalid = spawnSync(executablePath, [mode], {encoding: 'utf8', windowsHide: true});
            assert.equal(invalid.status, 86, `A ${mode} timer compare boundary must use runtime fault.`);
        }
        t.diagnostic('TIM1/TIM2 pulse, clamp, reverse range, reconfiguration, and all 500 frequency boundary checks passed');
    } finally {
        rmSync(directory, {recursive: true, force: true});
    }
});
