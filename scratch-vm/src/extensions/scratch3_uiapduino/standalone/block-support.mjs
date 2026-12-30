// Extension blocks marked as directly compilable in the Scratch palette.
// Standard Scratch blocks are validated by the frontend and don't get an
// extension-specific checkmark here.
export const standaloneExtensionOpcodes = Object.freeze(new Set([
    'pinMode', 'digitalWrite', 'digitalRead', 'analogRead', 'analogA0', 'analogA1', 'analogA2', 'analogA3', 'analogWrite',
    'servo', 'servoConfig', 'distance', 'distanceConfig',
    'neoBegin', 'neoBrightness', 'neoSetColor', 'neoSetRgb', 'neoSetRange', 'neoDim', 'neoSetHsv', 'neoSeen', 'neoBatch', 'neoGetColor', 'neoFill',
    'neoShow', 'neoClear', 'neoRainbow', 'neoShift'
]));

export const standaloneExtensionConstraints = Object.freeze({
    pinMode: 'fixed D0..D12; mode 0=input, 1=output, 2=input pull-up; D8 is reserved by NeoPixel use',
    digitalWrite: 'fixed D0..D12; numeric VALUE, zero is LOW and nonzero is HIGH; D8 is reserved by NeoPixel use',
    digitalRead: 'boolean expression reading the current digital input on a fixed D0..D12 pin',
    analogRead: 'numeric expression reading fixed ADC channel A0..A3 (10-bit 0..1023)',
    servo: 'hardware timer pulse output on D2, D5, A1/D0, A2/D6, or A3/D12; numeric angle clamped to 0..180',
    servoConfig: 'integer literal frequency 1..500 Hz and pulse endpoints shorter than the period; reversed endpoints reverse direction',
    distance: 'HC-SR04 numeric distance in integer cm; nearest cm with half-up rounding; timeout returns 0',
    distanceConfig: 'fixed distinct D0..D12 Echo/Trig pins; default Echo D3, Trig D4; D8 is reserved for NeoPixel',
    analogA0: 'numeric expression reading ADC channel A0 (10-bit 0..1023)',
    analogA1: 'numeric expression reading ADC channel A1 (10-bit 0..1023)',
    analogA2: 'numeric expression reading ADC channel A2 (10-bit 0..1023)',
    analogA3: 'numeric expression reading ADC channel A3 (10-bit 0..1023)',
    analogWrite: 'fixed PWM pin D0/D2/D5/D6/D12; VALUE clamps to 0..255',
    neoBegin: 'COUNT is a literal from 1 to 64; BRIGHTNESS is a literal clamped to 0..100',
    neoBrightness: 'numeric expression, rounded and clamped to 0..100',
    neoSetColor: 'numeric INDEX is Scratch 1-based; out of configured range is a no-op after COLOR is validated; COLOR is literal or neoGetColor',
    neoSetRgb: 'numeric INDEX/R/G/B expressions; INDEX is Scratch 1-based, RGB rounds and clamps to 0..255',
    neoSetRange: 'numeric INDEX/COUNT expressions; INDEX is Scratch 1-based; COUNT rounds and clamps below zero to zero; range clamps to configured LED count; COLOR is literal or neoGetColor',
    neoSetHsv: 'numeric INDEX/H/S/V expressions; INDEX is Scratch 1-based; H wraps 0..100; S/V clamp 0..100; integer input only; RGB output differs from runtime floating-point result by at most one channel value',
    neoSeen: 'fixed R/G/B menu selections only; selects one of six output channel orders without changing logical RGB values; default GRB',
    neoBatch: 'C-block; suppresses automatic SHOW while nested body executes and flushes once at outermost exit; explicit neoShow still transmits',
    neoGetColor: 'color-valued reporter; returns logical RGB buffer as abstract color; out-of-range INDEX returns black; usable only by neoSetColor/neoSetRange/neoFill',
    neoDim: 'numeric PERCENT expression, rounded and clamped to 0..100; destructively scales stored RGB with Math.round',
    neoFill: 'COLOR is literal or neoGetColor reporter',
    neoShow: 'no arguments',
    neoClear: 'no arguments',
    neoRainbow: 'numeric OFFSET wraps every 100 units',
    neoShift: 'numeric STEP is rounded and wraps by configured LED count'
});
