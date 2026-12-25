import assert from "node:assert/strict";

export function rgb(css: string): number[] {
  assert.match(css, /^rgba?\(/u);
  return css.slice(css.indexOf("(") + 1, -1).split(",").map(Number);
}

export function composite([r, g, b, alpha = 1]: number[], background: number[]): number[] {
  return [r, g, b].map((channel, index) => channel * alpha + background[index] * (1 - alpha));
}

function luminance(color: number[]): number {
  return color.map((component) => component / 255)
    .map((channel, index) => (channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4)
      * [0.2126, 0.7152, 0.0722][index])
    .reduce((sum, channel) => sum + channel, 0);
}

export function contrast(first: number[], second: number[]): number {
  const [darker, lighter] = [luminance(first), luminance(second)].sort((a, b) => a - b);
  return (lighter + 0.05) / (darker + 0.05);
}
