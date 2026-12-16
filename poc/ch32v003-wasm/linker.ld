OUTPUT_ARCH(riscv)
ENTRY(_start)

MEMORY
{
    /* CH32V003 maps user Flash at 0x00000000 after reset. The flasher still
       writes this raw image to the physical Flash address 0x08000000. */
    FLASH (rx)  : ORIGIN = 0x00000000, LENGTH = 16K
    RAM   (rwx) : ORIGIN = 0x20000000, LENGTH = 2K
}

SECTIONS
{
    .text : ALIGN(4)
    {
        KEEP(*(.init))
        *(.text .text.*)
        *(.rodata .rodata.*)
        *(.srodata .srodata.*)
        . = ALIGN(4);
    } > FLASH

    .data : ALIGN(4)
    {
        _sdata = .;
        *(.data .data.*)
        *(.sdata .sdata.*)
        . = ALIGN(4);
        _edata = .;
    } > RAM AT > FLASH
    _sidata = LOADADDR(.data);

    .bss (NOLOAD) : ALIGN(4)
    {
        _sbss = .;
        *(.bss .bss.*)
        *(.sbss .sbss.*)
        *(COMMON)
        . = ALIGN(4);
        _ebss = .;
    } > RAM

    _stack_top = ORIGIN(RAM) + LENGTH(RAM);
    _stack_reserve = 512;
    _stack_limit = _stack_top - _stack_reserve;

    /DISCARD/ :
    {
        *(.comment)
        *(.note .note.*)
        *(.eh_frame .eh_frame.*)
    }
}

ASSERT(_ebss <= _stack_limit, "SRAM overflow: .bss overlaps the reserved stack")
ASSERT(SIZEOF(.text) + SIZEOF(.data) <= LENGTH(FLASH), "Flash overflow")
