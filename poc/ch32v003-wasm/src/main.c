/* Minimal CH32V003 GPIO blink; no Arduino runtime or external libraries. */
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
    /* CH32V003 GPIOC clock enable and PC6 push-pull output, 10 MHz mode. */
    RCC_APB2PCEN |= (1u << 4);
    GPIOC_CFGLR = (GPIOC_CFGLR & ~(0xFu << 24)) | (0x1u << 24);

    for (;;) {
        GPIOC_OUTDR ^= (1u << 6);
        delay();
    }
}
