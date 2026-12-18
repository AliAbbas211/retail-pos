import { PAYMENT_METHODS } from './customers/types';

/** Request shapes, shared by the HTTP routes and by sync push so both check an operation the same way. */
export const discountSchema = {
  type: 'object',
  required: ['type', 'value'],
  properties: { type: { type: 'string', enum: ['percent', 'fixed'] }, value: { type: 'number' } },
};

export const paymentSchema = {
  type: 'object',
  required: ['method', 'amount'],
  properties: { method: { type: 'string', enum: [...PAYMENT_METHODS] }, amount: { type: 'number' } },
};

export const returnBody = {
  type: 'object',
  required: ['clientId', 'items'],
  properties: {
    clientId: { type: 'string' },
    items: {
      type: 'array',
      items: {
        type: 'object',
        required: ['lineNo', 'quantity'],
        properties: { lineNo: { type: 'number' }, quantity: { type: 'number' }, restock: { type: 'boolean' } },
      },
    },
    refundMethod: { type: 'string', enum: [...PAYMENT_METHODS] },
    reason: { type: 'string' },
  },
};

export const cashEntryBody = {
  type: 'object',
  required: ['clientId', 'kind', 'amount'],
  properties: {
    clientId: { type: 'string' },
    kind: { type: 'string' },
    amount: { type: 'number' },
    method: { type: 'string' },
    category: { type: 'string' },
    note: { type: 'string' },
  },
};

export const saleBody = {
  type: 'object',
  required: ['clientId', 'items', 'payments'],
  properties: {
    clientId: { type: 'string' },
    customerId: { type: 'string' },
    items: {
      type: 'array',
      items: {
        type: 'object',
        required: ['productId', 'quantity'],
        properties: { productId: { type: 'string' }, quantity: { type: 'number' }, discount: discountSchema },
      },
    },
    billDiscount: discountSchema,
    redeemPoints: { type: 'number' },
    payments: { type: 'array', items: paymentSchema },
    creditAmount: { type: 'number' },
    soldAt: { type: 'string' },
  },
};

export const customerPaymentBody = {
  type: 'object',
  required: ['amount', 'method'],
  properties: { amount: { type: 'number' }, method: { type: 'string', enum: [...PAYMENT_METHODS] }, clientId: { type: 'string' } },
};

export const customerRegisterBody = {
  type: 'object',
  required: ['branchId', 'name', 'phone', 'password'],
  properties: { branchId: { type: 'string' }, name: { type: 'string' }, phone: { type: 'string' }, password: { type: 'string' } },
};

export const customerLoginBody = {
  type: 'object',
  required: ['phone', 'password'],
  properties: { phone: { type: 'string' }, password: { type: 'string' } },
};

export const pushTokenBody = {
  type: 'object',
  required: ['token', 'platform'],
  properties: { token: { type: 'string', minLength: 1 }, platform: { type: 'string', enum: ['ios', 'android', 'web'] } },
};

export const orderBody = {
  type: 'object',
  required: ['clientId', 'items'],
  properties: {
    clientId: { type: 'string' },
    items: {
      type: 'array',
      items: { type: 'object', required: ['productId', 'quantity'], properties: { productId: { type: 'string' }, quantity: { type: 'number' } } },
    },
    note: { type: 'string' },
  },
};

/** Staff marks a READY order picked up/delivered: the payment that was actually collected for it
 * (same payment shape as an in-store bill), so the order turns into a real stock-deducting sale. */
export const orderCompleteBody = {
  type: 'object',
  required: ['payments'],
  properties: {
    payments: { type: 'array', items: paymentSchema },
    creditAmount: { type: 'number' },
  },
};
