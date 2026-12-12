export type Theme = { brand: string; radius: number };
export const initial: Theme = { brand: '#315cff', radius: 12 };
export const hexColor = /^#[0-9a-f]{6}$/i;

export function validTheme(input: unknown): input is Theme {
  if (!input || typeof input !== 'object') return false;
  const theme = input as Partial<Theme>;
  return typeof theme.brand === 'string' && hexColor.test(theme.brand)
    && typeof theme.radius === 'number' && Number.isInteger(theme.radius) && theme.radius >= 0 && theme.radius <= 28;
}

// WCAG relative luminance in sRGB, then compare solid black and white.
export function textOn(brand: string) {
  const [r, g, b] = [1, 3, 5].map(index => {
    const value = parseInt(brand.slice(index, index + 2), 16) / 255;
    return value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4;
  });
  const luminance = r * .2126 + g * .7152 + b * .0722;
  const black = (luminance + .05) / .05;
  const white = 1.05 / (luminance + .05);
  return white >= black ? { color: '#ffffff', contrast: white } : { color: '#000000', contrast: black };
}

export function exportCss(theme: Theme) {
  return [
    '.cover {',
    '  background-color: ' + theme.brand + ';',
    '  color: ' + textOn(theme.brand).color + ';',
    '  border-radius: ' + theme.radius + 'px;',
    '}', '',
  ].join('\n');
}
