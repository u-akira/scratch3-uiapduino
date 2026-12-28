export function generateAdcWaitHelperC() {
    return [
        'static u32 uiap_adc_wait(volatile u32 *reg,u32 mask,u32 expected_set,u32 polls)',
        '{',
        '    while(polls>0u) { if (((*reg&mask)!=0u)==(expected_set!=0u)) return 1u; --polls; } return 0u;',
        '}'
    ].join('\n');
}

export function generateAdcRegisterHelpersC() {
    return [
        'static u32 uiap_adc_configure_clock(u32 cfgr0)',
        '{ return (cfgr0&~0xF800u)|0x4000u; /* ADCPRE PCLK2/4 */ }',
        'static u32 uiap_adc_configure_trigger(u32 ctlr2)',
        '{ return (ctlr2&~(7u<<17))|0x000E0000u; /* ADC_ExternalTrigConv_None */ }',
        'static u32 uiap_adc_start_conversion(u32 ctlr2)',
        '{ return ctlr2|0x00500000u; /* EXTTRIG | SWSTART */ }'
    ].join('\n');
}

export function generateAdcDriverC() {
    return [
        '#define ADC1_STATR REG32(0x40012400u)',
        '#define ADC1_CTLR2 REG32(0x40012408u)',
        '#define ADC1_SAMPTR2 REG32(0x40012410u)',
        '#define ADC1_RSQR3 REG32(0x40012434u)',
        '#define ADC1_RDATAR REG32(0x4001244Cu)',
        generateAdcWaitHelperC(),
        generateAdcRegisterHelpersC(),
        'static void uiap_adc_init(void)',
        '{',
        '    static u8 ready=0u; u32 timeout;',
        '    if(ready) return;',
        '    RCC_APB2PCEN |= (1u<<9);',
        '    RCC_CFGR0=uiap_adc_configure_clock(RCC_CFGR0); /* ADCCLK = PCLK2 / 4 = 6 MHz */',
        '    ADC1_CTLR2=uiap_adc_configure_trigger(ADC1_CTLR2);',
        '    ADC1_CTLR2|=1u; /* power on */',
        '    ADC1_CTLR2|=1u<<3; timeout=100000u; if(!uiap_adc_wait(&ADC1_CTLR2,1u<<3,0u,timeout)) uiap_runtime_fault();',
        '    ADC1_CTLR2|=1u<<2; timeout=100000u; if(!uiap_adc_wait(&ADC1_CTLR2,1u<<2,0u,timeout)) uiap_runtime_fault();',
        '    ADC1_CTLR2|=1u<<20; ready=1u;',
        '}',
        'static u32 uiap_adc_read(u32 channel)',
        '{',
        '    u32 timeout; if(channel>3u) uiap_runtime_fault(); uiap_adc_init();',
        '    if(channel==0u) { RCC_APB2PCEN|=1u<<2; GPIOA_CFGLR&=~(15u<<8); } else if(channel==1u) { RCC_APB2PCEN|=1u<<2; GPIOA_CFGLR&=~(15u<<4); } else if(channel==2u) { RCC_APB2PCEN|=1u<<4; GPIOC_CFGLR&=~(15u<<16); } else { RCC_APB2PCEN|=1u<<5; GPIOD_CFGLR&=~(15u<<8); }',
        '    ADC1_SAMPTR2=(ADC1_SAMPTR2&~(7u<<(channel*3u)))|(7u<<(channel*3u)); ADC1_RSQR3=(ADC1_RSQR3&~31u)|channel; ADC1_CTLR2=uiap_adc_start_conversion(ADC1_CTLR2);',
        '    timeout=100000u; if(!uiap_adc_wait(&ADC1_STATR,1u<<1,1u,timeout)) uiap_runtime_fault();',
        '    return ADC1_RDATAR&1023u;',
        '}'
    ].join('\n');
}
