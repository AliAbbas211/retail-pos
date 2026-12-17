import type { Discount } from '@retail-pos/core';
import type { CartLine, QuoteInput } from '@retail-pos/sync-client';

export interface CartState {
  lines: CartLine[];
  billDiscount?: Discount;
  customerId?: string;
}

export const emptyCart: CartState = { lines: [] };

export type CartAction =
  | { type: 'add'; productId: string; quantity?: number }
  | { type: 'setQuantity'; productId: string; quantity: number }
  | { type: 'remove'; productId: string }
  | { type: 'setPrice'; productId: string; unitPrice: number | undefined }
  | { type: 'setLineDiscount'; productId: string; discount: Discount | undefined }
  | { type: 'setBillDiscount'; discount: Discount | undefined }
  | { type: 'setCustomer'; customerId: string | undefined }
  | { type: 'clear' }
  /** Replace the whole cart in one go -- used to bring a held bill back onto the screen. */
  | { type: 'load'; cart: CartState };

const milli = (q: number) => Math.round(q * 1000);
const valid = (q: number) => Number.isFinite(q) && q > 0;

/** Pure and immutable, so it can drive a React `useReducer` directly. */
export function cartReducer(state: CartState, action: CartAction): CartState {
  switch (action.type) {
    case 'add': {
      const q = action.quantity ?? 1;
      if (!valid(q)) return state;
      const existing = state.lines.find((l) => l.productId === action.productId);
      if (!existing) return { ...state, lines: [...state.lines, { productId: action.productId, quantity: milli(q) / 1000 }] };
      return {
        ...state,
        lines: state.lines.map((l) => (l === existing ? { ...l, quantity: (milli(l.quantity) + milli(q)) / 1000 } : l)),
      };
    }
    case 'setQuantity': {
      if (!state.lines.some((l) => l.productId === action.productId)) return state;
      if (!valid(action.quantity)) return { ...state, lines: state.lines.filter((l) => l.productId !== action.productId) };
      return { ...state, lines: state.lines.map((l) => (l.productId === action.productId ? { ...l, quantity: milli(action.quantity) / 1000 } : l)) };
    }
    case 'remove':
      return { ...state, lines: state.lines.filter((l) => l.productId !== action.productId) };
    case 'setPrice':
      if (!state.lines.some((l) => l.productId === action.productId)) return state;
      return {
        ...state,
        lines: state.lines.map((l) => {
          if (l.productId !== action.productId) return l;
          const { unitPrice: _p, discount: _d, ...rest } = l;
          return action.unitPrice !== undefined ? { ...rest, unitPrice: action.unitPrice } : rest;
        }),
      };
    case 'setLineDiscount':
      return {
        ...state,
        lines: state.lines.map((l) => {
          if (l.productId !== action.productId) return l;
          const { discount: _old, ...rest } = l;
          return action.discount ? { ...rest, discount: action.discount } : rest;
        }),
      };
    case 'setBillDiscount': {
      const { billDiscount: _old, ...rest } = state;
      return action.discount ? { ...rest, billDiscount: action.discount } : rest;
    }
    case 'setCustomer': {
      const { customerId: _old, ...rest } = state;
      return action.customerId ? { ...rest, customerId: action.customerId } : rest;
    }
    case 'clear':
      return emptyCart;
    case 'load':
      return action.cart;
  }
}

/** Number of pieces in the cart (for the badge on the screen). */
export function cartCount(state: CartState): number {
  return state.lines.reduce((a, l) => a + milli(l.quantity), 0) / 1000;
}

export function toQuoteInput(state: CartState): QuoteInput {
  return { items: state.lines, ...(state.billDiscount && { billDiscount: state.billDiscount }) };
}
