export function generateAdcWaitHelperC() {
    return [
        'static u32 uiap_adc_wait(volatile u32 *reg,u32 mask,u32 expected_set,u32 polls)',
        '{',
        '    while(polls>0u) { if (((*reg&mask)!=0u)==(expected_set!=0u)) return 1u; --polls; } return 0u;',
        '}'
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
        'static void uiap_adc_init(void)',
        '{',
        '    static u8 ready=0u; u32 timeout;',
        '    if(ready) return;',
        '    RCC_APB2PCEN |= (1u<<9);',
        '    RCC_CFGR0=(RCC_CFGR0&~(7u<<11))|(1u<<11); /* ADCCLK = PCLK2 / 4 = 6 MHz */',
        '    ADC1_CTLR2=1u; /* power on */',
        '    ADC1_CTLR2|=1u<<3; timeout=100000u; if(!uiap_adc_wait(&ADC1_CTLR2,1u<<3,0u,timeout)) uiap_runtime_fault();',
        '    ADC1_CTLR2|=1u<<2; timeout=100000u; if(!uiap_adc_wait(&ADC1_CTLR2,1u<<2,0u,timeout)) uiap_runtime_fault();',
        '    ADC1_CTLR2|=1u<<20; ready=1u;',
        '}',
        'static u32 uiap_adc_read(u32 channel)',
        '{',
        '    u32 timeout; if(channel>3u) uiap_runtime_fault(); uiap_adc_init();',
        '    if(channel==0u) { RCC_APB2PCEN|=1u<<2; GPIOA_CFGLR&=~(15u<<8); } else if(channel==1u) { RCC_APB2PCEN|=1u<<2; GPIOA_CFGLR&=~(15u<<4); } else if(channel==2u) { RCC_APB2PCEN|=1u<<4; GPIOC_CFGLR&=~(15u<<16); } else { RCC_APB2PCEN|=1u<<5; GPIOD_CFGLR&=~(15u<<8); }',
        '    ADC1_SAMPTR2=(ADC1_SAMPTR2&~(7u<<(channel*3u)))|(7u<<(channel*3u)); ADC1_RSQR3=(ADC1_RSQR3&~31u)|channel; ADC1_CTLR2|=1u<<22;',
        '    timeout=100000u; if(!uiap_adc_wait(&ADC1_STATR,1u<<1,1u,timeout)) uiap_runtime_fault();',
        '    return ADC1_RDATAR&1023u;',
        '}'
    ].join('\n');
}
