// UIAPduino Pro Micro CH32V003 V1.4 / Arduino Core CH32 V1.2.12.
// Keep package pin numbers, physical pins and peripheral restrictions together.
const digitalPins = [
    ['PA', 1], ['PA', 2], ['PC', 0], ['PC', 1], ['PC', 2], ['PC', 3],
    ['PC', 4], ['PC', 5], ['PC', 6], ['PC', 7], ['PD', 0], ['PD', 1],
    ['PD', 2], ['PD', 3], ['PD', 4], ['PD', 5], ['PD', 6], ['PD', 7]
];
const analogPins = [1, 0, 6, 12, 13, 15, 16, 14];

export const boardPins = Object.freeze(digitalPins.map(([port, bit], pin) => Object.freeze({
    pin,
    port,
    bit,
    label: `${port}${bit}`,
    adcChannel: analogPins.indexOf(pin),
    reserved: pin >= 13 ? (pin === 17 ? 'RESET' : 'USB or recovery path') : null,
    pwm: pin === 0 || pin === 5 || pin === 6 || pin === 12 ? 'TIM1' : (pin === 2 ? 'TIM2' : null),
    neopixel: pin === 8
})));

// The servo menu labels A1/A2/A3 are the board silkscreen names for D0/D6/D12.
const servoChannels = Object.freeze({
    0: Object.freeze({timer: 'TIM1', channel: 2}),
    2: Object.freeze({timer: 'TIM2', channel: 3}),
    5: Object.freeze({timer: 'TIM1', channel: 3}),
    6: Object.freeze({timer: 'TIM1', channel: 4}),
    12: Object.freeze({timer: 'TIM1', channel: 1})
});

export function getDigitalPin(pin, {neoPixel = false} = {}) {
    if (!Number.isInteger(pin) || pin < 0 || pin >= boardPins.length) return undefined;
    const info = boardPins[pin];
    if (info.reserved || (neoPixel && info.neopixel)) return undefined;
    return info;
}

export function getAnalogChannel(channel) {
    if (!Number.isInteger(channel) || channel < 0 || channel > 3) return undefined;
    return boardPins[analogPins[channel]];
}

export function getPwmPin(pin) {
    const info = getDigitalPin(pin);
    return info?.pwm ? info : undefined;
}

export function getServoPin(pin) {
    const info = getDigitalPin(pin);
    const output = servoChannels[pin];
    return info && output ? Object.freeze({...info, ...output}) : undefined;
}
