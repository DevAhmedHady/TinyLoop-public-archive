/** Line-ending and BOM handling (plan §5.3 item 9). */
export const BOM = '﻿';

export interface TextShape {
  bom: boolean;
  eol: '\r\n' | '\n';
}

export function detectShape(text: string): TextShape {
  const bom = text.startsWith(BOM);
  const crlf = (text.match(/\r\n/g) ?? []).length;
  const lf = (text.match(/\n/g) ?? []).length - crlf;
  return { bom, eol: crlf > lf ? '\r\n' : '\n' };
}

/** Strip the BOM and convert every line ending to LF. */
export function normalize(text: string): string {
  return (text.startsWith(BOM) ? text.slice(1) : text).replace(/\r\n/g, '\n');
}

/** Convert LF text back to the given shape. */
export function restore(lfText: string, shape: TextShape): string {
  const body = shape.eol === '\r\n' ? lfText.replace(/\r?\n/g, '\r\n') : lfText;
  return (shape.bom ? BOM : '') + body;
}
