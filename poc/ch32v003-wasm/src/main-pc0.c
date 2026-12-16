/* Blink UIAPduino's onboard user LED on PC0 / D2. */
typedef unsigned int u32;

#define REG32(address) (*(volatile u32 *)(address))
#define RCC_APB2PCEN REG32(0x40021018u)
#define GPIOC_CFGLR  REG32(0x40011000u)
#define GPIOC_OUTDR  REG32(0x4001100Cu)

static void delay(void)
{
    for (volatile u32 i = 0; i < 600000u; ++i) {
        __asm__ volatile ("nop");
    }
}

int main(void)
{
    /* PC0 / D2 is the active-high built-in LED on UIAPduino Pro Micro. */
    RCC_APB2PCEN |= (1u << 4);
    GPIOC_CFGLR = (GPIOC_CFGLR & ~0xFu) | 0x1u;

    for (;;) {
        GPIOC_OUTDR ^= 1u;
        delay();
    }
}
