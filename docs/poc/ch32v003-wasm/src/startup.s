    .section .init,"ax",@progbits
    .globl  _start
_start:
    la      sp, _stack_top

    /* Copy initialized data from Flash to SRAM. */
    la      t0, _sidata
    la      t1, _sdata
    la      t2, _edata
.Lcopy_data:
    bgeu    t1, t2, .Lclear_bss
    lw      a0, 0(t0)
    sw      a0, 0(t1)
    addi    t0, t0, 4
    addi    t1, t1, 4
    j       .Lcopy_data

    /* Clear zero-initialized SRAM. */
.Lclear_bss:
    la      t1, _sbss
    la      t2, _ebss
.Lbss_loop:
    bgeu    t1, t2, .Lcall_main
    sw      zero, 0(t1)
    addi    t1, t1, 4
    j       .Lbss_loop

.Lcall_main:
    call    main
.Lhang:
    j       .Lhang
