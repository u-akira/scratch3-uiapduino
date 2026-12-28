import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs';
import test from 'node:test';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {generateC} from './c-generator.mjs';
import {generatePwmDriverC} from './pwm-driver.mjs';

test('GPIO and PWM generated register helpers execute expected host register effects', t => {
    if (process.platform !== 'win32') return t.skip('MSVC host compiler harness is Windows-only.');
    const vswhere = path.join(process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', 'Microsoft Visual Studio', 'Installer', 'vswhere.exe');
    const vs = spawnSync(vswhere, ['-latest', '-products', '*', '-property', 'installationPath'], {encoding: 'utf8', windowsHide: true});
    if (vs.status !== 0 || !vs.stdout.trim()) return t.skip('Visual Studio host compiler is unavailable.');
    const vcvars = path.join(vs.stdout.trim(), 'VC', 'Auxiliary', 'Build', 'vcvars64.bat');
    const generated = generateC({version: 2, variables: [], scripts: [{event: 'greenFlag', body: []}]});
    const gpioStart = generated.indexOf('static void uiap_gpio_mode');
    const gpioEnd = generated.indexOf('static void uiap_wait_milliseconds(u32 milliseconds);', gpioStart);
    assert.ok(gpioStart >= 0 && gpioEnd > gpioStart);
    const gpio = generated.slice(gpioStart, gpioEnd)
        .replace('cfg=(volatile u32*)0x40010800u;', 'cfg=&GPIOA_CFGLR;')
        .replace('cfg=(volatile u32*)0x40011000u;', 'cfg=&GPIOC_CFGLR;')
        .replace('cfg=(volatile u32*)0x40011400u;', 'cfg=&GPIOD_CFGLR;');
    const pwm = generatePwmDriverC();
    const directory = mkdtempSync(path.join(tmpdir(), 'uiap-gpio-pwm-'));
    try {
        const sourcePath = path.join(directory, 'gpio_pwm.c');
        const executablePath = path.join(directory, 'gpio_pwm.exe');
        const batchPath = path.join(directory, 'build.cmd');
        const source = [
            '#include <stdio.h>', '#include <stdlib.h>', '#include <string.h>',
            'typedef unsigned int u32; typedef unsigned char u8;',
            'static u32 regs[64];',
            'static u32 *reg_ptr(u32 a) { switch(a) {',
            'case 0x40021018u:return &regs[0]; case 0x4002101Cu:return &regs[1];',
            'case 0x40010800u:return &regs[2]; case 0x40010808u:return &regs[3]; case 0x40010810u:return &regs[4]; case 0x40010814u:return &regs[5];',
            'case 0x40011000u:return &regs[6]; case 0x40011008u:return &regs[7]; case 0x40011010u:return &regs[8]; case 0x40011014u:return &regs[9];',
            'case 0x40011400u:return &regs[10]; case 0x40011408u:return &regs[11]; case 0x40011410u:return &regs[12]; case 0x40011414u:return &regs[13];',
            'case 0x40012C00u:return &regs[14]; case 0x40012C0Cu:return &regs[15]; case 0x40012C14u:return &regs[16]; case 0x40012C18u:return &regs[17]; case 0x40012C1Cu:return &regs[18]; case 0x40012C20u:return &regs[19]; case 0x40012C28u:return &regs[20]; case 0x40012C2Cu:return &regs[21]; case 0x40012C34u:return &regs[22]; case 0x40012C38u:return &regs[23]; case 0x40012C3Cu:return &regs[24]; case 0x40012C40u:return &regs[25]; case 0x40012C44u:return &regs[26];',
            'case 0x40000000u:return &regs[27]; case 0x40000014u:return &regs[28]; case 0x4000001Cu:return &regs[29]; case 0x40000020u:return &regs[30]; case 0x40000028u:return &regs[31]; case 0x4000002Cu:return &regs[32]; case 0x4000003Cu:return &regs[33]; default:return &regs[63]; } }',
            '#define REG32(a) (*reg_ptr(a))',
            '#define RCC_APB2PCEN REG32(0x40021018u)',
            '#define GPIOA_CFGLR REG32(0x40010800u)\n#define GPIOA_INDR REG32(0x40010808u)\n#define GPIOA_BSHR REG32(0x40010810u)\n#define GPIOA_BCR REG32(0x40010814u)',
            '#define GPIOC_CFGLR REG32(0x40011000u)\n#define GPIOC_INDR REG32(0x40011008u)\n#define GPIOC_BSHR REG32(0x40011010u)\n#define GPIOC_BCR REG32(0x40011014u)',
            '#define GPIOD_CFGLR REG32(0x40011400u)\n#define GPIOD_INDR REG32(0x40011408u)\n#define GPIOD_BSHR REG32(0x40011410u)\n#define GPIOD_BCR REG32(0x40011414u)',
            'static void uiap_runtime_fault(void) { exit(86); }',
            gpio,
            pwm,
            'int main(int argc,char **argv) { if(argc>1) { uiap_pwm_write(14u,1); return 90; }',
            'uiap_gpio_mode(3u,1u); if((GPIOC_CFGLR&(15u<<4))!=(1u<<4) || GPIOC_BCR!=2u) return 1;',
            'uiap_gpio_mode(4u,2u); if((GPIOC_CFGLR&(15u<<8))!=(8u<<8) || GPIOC_BSHR!=4u) return 2;',
            'GPIOA_INDR=1u<<1; GPIOC_INDR=1u<<4; GPIOD_INDR=1u; if(uiap_gpio_read(0u)!=1u || uiap_gpio_read(6u)!=1u || uiap_gpio_read(10u)!=1u) return 3;',
            'uiap_gpio_write(10u,1u); if(GPIOD_BSHR!=1u) return 4;',
            'uiap_pwm_write(5u,128); if(TIM1_CH3CVR!=501u || (TIM1_CCER&(1u<<8))==0u) return 5;',
            'uiap_pwm_write(6u,255); if(TIM1_CH4CVR!=1000u || ((TIM1_CHCTLR2>>12)&7u)!=6u) return 6;',
            'uiap_pwm_write(2u,64); if(TIM2_CH3CVR!=250u || (TIM2_CCER&(1u<<8))==0u) return 7;',
            'uiap_pwm_stop(5u); if((TIM1_CCER&(1u<<8))!=0u || (TIM1_CTLR1&1u)==0u) return 8;',
            'uiap_pwm_write(5u,1); if(TIM1_CH3CVR!=3u || (TIM1_CCER&(1u<<8))==0u) return 9;',
            'puts("GPIO/PWM register behavior passed"); return 0; }'
        ].join('\n');
        writeFileSync(sourcePath, source);
        writeFileSync(batchPath, `@echo off\r\ncall "${vcvars}" >nul\r\nif errorlevel 1 exit /b 1\r\ncl /nologo /TC /O2 "${sourcePath}" /Fe:"${executablePath}"\r\nexit /b %errorlevel%\r\n`);
        const build = spawnSync('cmd.exe', ['/d', '/c', batchPath], {encoding: 'utf8', windowsHide: true});
        assert.equal(build.status, 0, `host GPIO/PWM C compile failed:\n${build.stdout}\n${build.stderr}`);
        const run = spawnSync(executablePath, [], {encoding: 'utf8', windowsHide: true});
        assert.equal(run.status, 0, `GPIO/PWM behavior failed: ${run.stderr}`);
        assert.match(run.stdout, /passed/);
        const invalid = spawnSync(executablePath, ['invalid'], {encoding: 'utf8', windowsHide: true});
        assert.equal(invalid.status, 86, 'invalid PWM pin must take the runtime fault path');
        t.diagnostic(run.stdout.trim());
    } finally {
        rmSync(directory, {recursive: true, force: true});
    }
});
