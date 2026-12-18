import { useEffect, useRef } from 'react';
import JsBarcode from 'jsbarcode';
import { formatRs, type Paisa } from '@retail-pos/core';

export interface LabelSpec {
  id: string;
  name: string;
  barcode: string;
  price: Paisa;
  /** How many copies of this one item's label to print. */
  qty: number;
}

/** Flattens "N copies of this item" into one entry per physical sticker, in order, so the sheet
 * can just .map() over the result -- the qty math stays out of the render code. */
export function expandLabels(specs: LabelSpec[]): LabelSpec[] {
  const out: LabelSpec[] = [];
  for (const spec of specs) {
    const copies = Number.isFinite(spec.qty) && spec.qty > 0 ? Math.floor(spec.qty) : 0;
    for (let i = 0; i < copies; i++) out.push(spec);
  }
  return out;
}

/** One sticker: barcode (rendered by JsBarcode onto a canvas), item name, and its sale price --
 * what a price-gun/label-roll printer puts on a shelf tag. */
export function BarcodeTag({ name, barcode, price }: { name: string; barcode: string; price: Paisa }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    if (!canvasRef.current) return;
    try {
      JsBarcode(canvasRef.current, barcode, { format: 'CODE128', width: 1.6, height: 36, fontSize: 12, margin: 4 });
    } catch {
      // A barcode value JsBarcode can't encode (rare, e.g. unusual characters) -- leave the canvas
      // blank rather than crashing the whole label sheet.
    }
  }, [barcode]);

  return (
    <div className="label-tag">
      <span className="label-tag-name">{name}</span>
      <canvas ref={canvasRef} />
      <span className="label-tag-price">{formatRs(price)}</span>
    </div>
  );
}
