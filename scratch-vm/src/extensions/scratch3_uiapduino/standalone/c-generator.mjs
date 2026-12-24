const indent = level => '    '.repeat(level);
import {generateNeoPixelDriverC} from './neopixel-driver.mjs';

export function generateC(ir) {
    if (!ir || ir.version !== 1 || !Array.isArray(ir.scripts) || ir.scripts.length !== 1) {
        throw new Error('単独動作のC生成は、緑の旗スクリプト1本のIRを必要とします。');
    }
    const script = ir.scripts[0];
    if (script.event !== 'greenFlag') throw new Error('未対応の開始イベントです。');
    const lines = [
        '/* Generated from Scratch IR v1. D2 maps to CH32V003 PC0. */',
        'typedef unsigned int u32;',
        'typedef unsigned char u8;',
        'typedef unsigned short u16;',
        '#define REG32(address) (*(volatile u32 *)(address))',
        '#define REG16(address) (*(volatile u16 *)(address))',
        '#define RCC_CFGR0 REG32(0x40021004u)',
        '#define RCC_APB2PCEN REG32(0x40021018u)',
        '#define GPIOC_CFGLR REG32(0x40011000u)',
        '#define GPIOC_BSHR REG32(0x40011010u)',
        '#define GPIOC_BCR REG32(0x40011014u)',
        '#define SPI1_CTLR1 REG16(0x40013000u)',
        '#define SPI1_STATR REG16(0x40013008u)',
        '#define SPI1_DATAR REG16(0x4001300Cu)',
        '#define STK_CTLR REG32(0xE000F000u)',
        '#define STK_SR REG32(0xE000F004u)',
        '#define STK_CNTR REG32(0xE000F008u)',
        '#define STK_CMPR REG32(0xE000F010u)',
        '#define FLASH_KEYR REG32(0x40022004u)',
        '#define FLASH_STATR REG32(0x4002200Cu)',
        '#define FLASH_CTLR REG32(0x40022010u)',
        '#define FLASH_BOOT_MODEKEYR REG32(0x40022028u)',
        '#define PFIC_CFGR REG32(0xE000E048u)',
        '#define GPIOD_CFGLR REG32(0x40011400u)',
        '#define GPIOD_BCR REG32(0x40011414u)',
        '',
        'static void uiap_wait_milliseconds(u32 milliseconds);',
        ...generateNeoPixelDriverC().split('\n'),
        '',
        'static void uiap_hold_usb_dm_low(void)',
        '{',
        '    RCC_APB2PCEN |= (1u << 5);',
        '    GPIOD_BCR = (1u << 4);',
        '    GPIOD_CFGLR = (GPIOD_CFGLR & ~(0xFu << 16)) | (1u << 16);',
        '}',
        '',
        'static void uiap_system_reset(void)',
        '{',
        '    PFIC_CFGR = 0xBEEF0080u;',
        '    for (;;) { }',
        '}',
        '',
        'static void uiap_enable_reset_to_bootloader(void)',
        '{',
        '    if (FLASH_STATR & (1u << 14)) {',
        '        uiap_hold_usb_dm_low();',
        '        uiap_wait_milliseconds(10u);',
        '        uiap_system_reset();',
        '    }',
        '    FLASH_KEYR = 0x45670123u;',
        '    FLASH_KEYR = 0xCDEF89ABu;',
        '    FLASH_BOOT_MODEKEYR = 0x45670123u;',
        '    FLASH_BOOT_MODEKEYR = 0xCDEF89ABu;',
        '    FLASH_STATR &= ~(1u << 14);',
        '    FLASH_STATR |= (1u << 14);',
        '    FLASH_CTLR |= (1u << 7);',
        '    uiap_hold_usb_dm_low();',
        '}',
        '',
        'static void uiap_init(void)',
        '{',
        '    RCC_APB2PCEN |= (1u << 4);',
        '    GPIOC_BCR = 1u;',
        '    GPIOC_CFGLR = (GPIOC_CFGLR & ~0xFu) | 0x1u;',
        '}',
        '',
        'static void uiap_d2_write(u32 value)',
        '{',
        '    if (value) GPIOC_BSHR = 1u;',
        '    else GPIOC_BCR = 1u;',
        '}',
        '',
        'static void uiap_wait_milliseconds(u32 milliseconds);',
        '',
        'static void uiap_wait_seconds(u32 seconds)',
        '{',
        '    while (seconds--) uiap_wait_milliseconds(1000u);',
        '}',
        '',
        'static void uiap_wait_milliseconds(u32 milliseconds)',
        '{',
        '    if (!milliseconds) return;',
        '    STK_CTLR = 0u;',
        '    STK_CNTR = 0u;',
        '    STK_CMPR = 3000u; /* 24 MHz HCLK / 8 = 3 MHz; 1 ms */',
        '    STK_SR = 0u;',
        '    STK_CTLR = 0x9u; /* auto-reload and enable; clock is HCLK/8 */',
        '    while (milliseconds--) {',
        '        while ((STK_SR & 1u) == 0u) { }',
        '        STK_SR = 0u;',
        '    }',
        '    STK_CTLR = 0u;',
        '}',
        '',
        'int main(void)',
        '{',
        '    RCC_CFGR0 &= ~(0xFu << 4); /* HSI 24 MHz, HCLK/PCLK2 24 MHz for 6 MHz NeoPixel SPI */',
        '    uiap_enable_reset_to_bootloader();',
        '    uiap_init();'
    ];
    const emit = (nodes, level) => {
        for (const node of nodes || []) {
            if (node.type === 'pinMode') {
                if (node.pin !== 2 || node.mode !== 1) throw new Error('C生成ではD2の出力モード（1）だけ対応します。');
                continue; // uiap_init configures D2 once.
            }
            if (node.type === 'neoBegin' && Number.isInteger(node.count) && node.count >= 1 && node.count <= 64 && Number.isInteger(node.brightness) && node.brightness >= 0 && node.brightness <= 100) {
                lines.push(`${indent(level)}neo_begin(${node.count}u, ${node.brightness}u);`);
            } else if (node.type === 'neoBrightness' && Number.isInteger(node.brightness) && node.brightness >= 0 && node.brightness <= 100) {
                lines.push(`${indent(level)}neo_set_brightness(${node.brightness}u); neo_show();`);
            } else if (node.type === 'neoSetColor' && Number.isInteger(node.index) && node.index >= 0 && node.index < 64 && Array.isArray(node.rgb) && node.rgb.length === 3 && node.rgb.every(v => Number.isInteger(v) && v >= 0 && v <= 255)) {
                lines.push(`${indent(level)}neo_set_pixel(${node.index}u, ${node.rgb[0]}u, ${node.rgb[1]}u, ${node.rgb[2]}u); neo_show();`);
            } else if (node.type === 'neoFill' && Array.isArray(node.rgb) && node.rgb.length === 3 && node.rgb.every(v => Number.isInteger(v) && v >= 0 && v <= 255)) {
                lines.push(`${indent(level)}neo_fill(${node.rgb[0]}u, ${node.rgb[1]}u, ${node.rgb[2]}u);`);
            } else if (node.type === 'neoShow') {
                lines.push(`${indent(level)}neo_show();`);
            } else if (node.type === 'neoClear') {
                lines.push(`${indent(level)}neo_clear();`);
            } else if (node.type === 'neoRainbow' && Number.isInteger(node.offset)) {
                lines.push(`${indent(level)}neo_rainbow(${node.offset >>> 0}u);`);
            } else if (node.type === 'neoShift' && Number.isInteger(node.step) && node.step >= -2147483648 && node.step <= 2147483647) {
                lines.push(`${indent(level)}neo_shift(${node.step});`);
            } else if (node.type === 'digitalWrite' && node.pin === 2 && (node.value === 0 || node.value === 1)) {
                lines.push(`${indent(level)}uiap_d2_write(${node.value}u);`);
            } else if (node.type === 'wait' && Number.isFinite(node.seconds) && node.seconds >= 0) {
                const totalMs = Math.round(node.seconds * 1000);
                const wholeSeconds = Math.floor(totalMs / 1000);
                const remainderMs = totalMs % 1000;
                if (wholeSeconds) lines.push(`${indent(level)}uiap_wait_seconds(${wholeSeconds}u);`);
                if (remainderMs) lines.push(`${indent(level)}uiap_wait_milliseconds(${remainderMs}u);`);
            } else if (node.type === 'repeat' && Number.isInteger(node.count) && node.count >= 0) {
                const id = `repeat_${safeId(node.sourceBlockId)}`;
                lines.push(`${indent(level)}for (u32 ${id} = 0; ${id} < ${node.count}u; ++${id}) {`);
                emit(node.body, level + 1);
                lines.push(`${indent(level)}}`);
            } else if (node.type === 'if' && typeof node.condition === 'string') {
                lines.push(`${indent(level)}if (${node.condition}) {`);
                emit(node.body, level + 1);
                if (node.elseBody) {
                    lines.push(`${indent(level)}} else {`);
                    emit(node.elseBody, level + 1);
                }
                lines.push(`${indent(level)}}`);
            } else if (node.type === 'forever') {
                lines.push(`${indent(level)}for (;;) {`);
                emit(node.body, level + 1);
                lines.push(`${indent(level)}}`);
            } else {
                throw new Error(`未対応IRノード: ${node.type}`);
            }
        }
    };
    emit(script.body, 1);
    lines.push('    return 0;', '}', '');
    return lines.join('\n');
}

function safeId(value) {
    return String(value || 'loop').replace(/[^A-Za-z0-9_]/g, '_');
}
