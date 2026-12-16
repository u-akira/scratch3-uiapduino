/* Generated from Scratch IR v1. D2 maps to CH32V003 PC0. */
typedef unsigned int u32;
#define REG32(address) (*(volatile u32 *)(address))
#define RCC_APB2PCEN REG32(0x40021018u)
#define GPIOC_CFGLR REG32(0x40011000u)
#define GPIOC_BSHR REG32(0x40011010u)
#define GPIOC_BCR REG32(0x40011014u)
#define STK_CTLR REG32(0xE000F000u)
#define STK_SR REG32(0xE000F004u)
#define STK_CNTR REG32(0xE000F008u)
#define STK_CMPR REG32(0xE000F010u)
#define FLASH_KEYR REG32(0x40022004u)
#define FLASH_STATR REG32(0x4002200Cu)
#define FLASH_CTLR REG32(0x40022010u)
#define FLASH_BOOT_MODEKEYR REG32(0x40022028u)
#define PFIC_CFGR REG32(0xE000E048u)
#define GPIOD_CFGLR REG32(0x40011400u)
#define GPIOD_BCR REG32(0x40011414u)

static void uiap_wait_milliseconds(u32 milliseconds);

static void uiap_hold_usb_dm_low(void)
{
    RCC_APB2PCEN |= (1u << 5);
    GPIOD_BCR = (1u << 4);
    GPIOD_CFGLR = (GPIOD_CFGLR & ~(0xFu << 16)) | (1u << 16);
}

static void uiap_system_reset(void)
{
    PFIC_CFGR = 0xBEEF0080u;
    for (;;) { }
}

static void uiap_enable_reset_to_bootloader(void)
{
    if (FLASH_STATR & (1u << 14)) {
        uiap_hold_usb_dm_low();
        uiap_wait_milliseconds(10u);
        uiap_system_reset();
    }
    FLASH_KEYR = 0x45670123u;
    FLASH_KEYR = 0xCDEF89ABu;
    FLASH_BOOT_MODEKEYR = 0x45670123u;
    FLASH_BOOT_MODEKEYR = 0xCDEF89ABu;
    FLASH_STATR &= ~(1u << 14);
    FLASH_STATR |= (1u << 14);
    FLASH_CTLR |= (1u << 7);
    uiap_hold_usb_dm_low();
}

static void uiap_init(void)
{
    RCC_APB2PCEN |= (1u << 4);
    GPIOC_BCR = 1u;
    GPIOC_CFGLR = (GPIOC_CFGLR & ~0xFu) | 0x1u;
}

static void uiap_d2_write(u32 value)
{
    if (value) GPIOC_BSHR = 1u;
    else GPIOC_BCR = 1u;
}

static void uiap_wait_milliseconds(u32 milliseconds);

static void uiap_wait_seconds(u32 seconds)
{
    while (seconds--) uiap_wait_milliseconds(1000u);
}

static void uiap_wait_milliseconds(u32 milliseconds)
{
    if (!milliseconds) return;
    STK_CTLR = 0u;
    STK_CNTR = 0u;
    STK_CMPR = 1000u; /* Reset default: 24 MHz HSI / 3 HCLK / 8 = 1 MHz; 1 ms */
    STK_SR = 0u;
    STK_CTLR = 0x9u; /* auto-reload and enable; clock is HCLK/8 */
    while (milliseconds--) {
        while ((STK_SR & 1u) == 0u) { }
        STK_SR = 0u;
    }
    STK_CTLR = 0u;
}

int main(void)
{
    uiap_enable_reset_to_bootloader();
    uiap_init();
    for (;;) {
        uiap_d2_write(1u);
        uiap_wait_seconds(1u);
        uiap_d2_write(0u);
        uiap_wait_seconds(1u);
    }
    return 0;
}
