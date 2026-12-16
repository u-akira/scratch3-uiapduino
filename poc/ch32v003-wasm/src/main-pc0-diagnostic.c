/* D2/PC0 startup and stack diagnostic; build only, do not auto-flash. */
typedef unsigned int u32;

#define REG32(address) (*(volatile u32 *)(address))
#define RCC_APB2PCEN REG32(0x40021018u)
#define GPIOC_CFGLR  REG32(0x40011000u)
#define GPIOC_BSHR   REG32(0x40011010u)
#define GPIOC_BCR    REG32(0x40011014u)

static void delay_loops(volatile u32 count)
{
    while (count--) {
        __asm__ volatile ("nop");
    }
}

static void led_on(void)
{
    GPIOC_BSHR = 1u;
}

static void led_off(void)
{
    GPIOC_BCR = 1u;
}

int main(void)
{
    RCC_APB2PCEN |= 1u << 4;                 /* IOPCEN */
    GPIOC_BCR = 1u;                          /* preload PC0 low */
    GPIOC_CFGLR = (GPIOC_CFGLR & ~0xFu) | 1u; /* PC0, 10 MHz push-pull */

    for (;;) {
        led_on();
        delay_loops(8000000u);               /* ~1-2 s, uncalibrated */

        for (u32 pulse = 0; pulse < 3u; ++pulse) {
            led_off();
            delay_loops(800000u);            /* ~0.1-0.2 s */
            led_on();
            delay_loops(800000u);
        }

        led_off();
        delay_loops(4000000u);               /* ~0.5-1 s */
    }
}
