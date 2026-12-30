export function generateDistanceDriverC() {
    return [
        'static u32 uiap_distance_echo=3u,uiap_distance_trig=4u;',
        'static void uiap_distance_config(u32 echo,u32 trig) { if(echo>12u||trig>12u||echo==trig||echo==8u||trig==8u) { uiap_runtime_fault(); return; } uiap_distance_echo=echo; uiap_distance_trig=trig; }',
        'static u32 uiap_distance_elapsed(u32 start) { return STK_CNTR-start; }',
        'static u32 uiap_distance_wait(u32 pin,u32 level,u32 limit,u32 *elapsed) { u32 start=STK_CNTR; while(uiap_gpio_read(pin)!=level) { if(uiap_distance_elapsed(start)>=limit) { *elapsed=limit; return 0u; } } *elapsed=uiap_distance_elapsed(start); return 1u; }',
        'static void uiap_distance_delay(u32 ticks) { u32 start=STK_CNTR; while(uiap_distance_elapsed(start)<ticks) { } }',
        'static u32 uiap_distance_cm_from_us(u32 us) { u32 rem=0u; return uiap_udiv(us+29u,58u,&rem); }',
        'static u32 uiap_distance_read(void) {',
        '    u32 elapsed=0u,start,triggerStart,width,rem,us,cm; uiap_gpio_mode(uiap_distance_trig,1u); uiap_gpio_mode(uiap_distance_echo,0u); uiap_gpio_write(uiap_distance_trig,0u);',
        '    STK_CTLR=0u; STK_CNTR=0u; STK_CMPR=0xFFFFFFFFu; STK_SR=0u; STK_CTLR=0x9u;',
        '    if(!uiap_distance_wait(uiap_distance_echo,0u,60000u,&elapsed)) { STK_CTLR=0u; STK_SR=0u; return 0u; }',
        '    start=STK_CNTR; while(uiap_distance_elapsed(start)<6u) { } uiap_gpio_write(uiap_distance_trig,1u); start=STK_CNTR; while(uiap_distance_elapsed(start)<30u) { } uiap_gpio_write(uiap_distance_trig,0u); triggerStart=STK_CNTR;',
        '    if(!uiap_distance_wait(uiap_distance_echo,1u,180000u,&elapsed)) cm=0u;',
        '    else if(!uiap_distance_wait(uiap_distance_echo,0u,1200000u,&width)) cm=0u;',
        '    else { us=uiap_udiv(width,3u,&rem); cm=uiap_distance_cm_from_us(us); }',
        '    elapsed=uiap_distance_elapsed(triggerStart); if(elapsed<180000u) uiap_distance_delay(180000u-elapsed); STK_CTLR=0u; STK_SR=0u; return cm;',
        '}'
    ].join('\n');
}
