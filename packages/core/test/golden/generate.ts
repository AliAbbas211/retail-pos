import {
  applyDiscount,
  calculateEarnedPoints,
  calculateReturn,
  calculateOrder,
  calculatePurchase,
  calculatePurchaseReturn,
  canTransition,
  closeCashDay,
  salesByDay,
  stockValue,
  topProducts,
  summarizeCashDay,
  emptyPurchaseReturnHistory,
  calculateSale,
  can,
  emptyReturnHistory,
  dayBounds,
  DEFAULT_LOYALTY_CONFIG,
  discountExceedsCashierLimit,
  maxRedeemablePoints,
  percentOf,
  periodBounds,
  periodEntitlement,
  PERMISSIONS,
  permissionsFor,
  pointsToReverseOnReturn,
  pointsToValue,
  reconcilePeriodPoints,
  remainingAllowance,
  remainingReturnable,
  stockOnHand,
  stockStatus,
  unitProfit,
  validateOrderLimits,
  validateProductInput,
  type Discount,
  type LoyaltyConfig,
  type OrderStatus,
  type ReturnHistory,
  type ReturnRequestLine,
  type ReturnableSale,
  type Role,
  type SaleInput, parseCursor, safeCursor, validateBatch, validateOp } from '../../src';

/**
 * Reference answers for the PHP port. The TypeScript core is the reference: every case here is run through it,
 * and the PHP backend must give exactly the same answers (apps/api-php/tests/CoreGoldenTest.php).
 * `null` means "the reference refused this input" (it threw); PHP must refuse it too.
 */
const attempt = <T>(fn: () => T): T | null => {
  try {
    return fn();
  } catch {
    return null;
  }
};

/** Small seeded random generator so the file is identical on every run. */
function rng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const AMOUNTS = [0, 1, 5, 49, 99, 100, 101, 999, 1_000, 1_234, 15_000, 99_999, 100_000, 1_516_000, 2_500_000, 12_345_678];
const PERCENTS = [0, 0.01, 0.5, 1, 2.5, 5, 7.25, 8, 10, 12.5, 15, 33.33, 33.333, 50, 99.99, 100, 100.01, -1, 0.285, 1.005, 2.675];

export function generate(): Record<string, unknown> {
  const r = rng(20261031);
  const pick = <T>(xs: readonly T[]): T => xs[Math.floor(r() * xs.length)]!;
  const between = (lo: number, hi: number): number => lo + Math.floor(r() * (hi - lo + 1));

  const percentOfCases = AMOUNTS.flatMap((amount) => PERCENTS.map((percent) => ({ amount, percent, out: attempt(() => percentOf(amount, percent)) })));
  percentOfCases.push({ amount: -5, percent: 10, out: attempt(() => percentOf(-5, 10)) });
  percentOfCases.push({ amount: 10.5, percent: 10, out: attempt(() => percentOf(10.5, 10)) });

  const discounts: Array<Discount | undefined> = [
    undefined,
    { type: 'percent', value: 0 },
    { type: 'percent', value: 10 },
    { type: 'percent', value: 12.5 },
    { type: 'percent', value: 100 },
    { type: 'percent', value: 101 },
    { type: 'percent', value: -5 },
    { type: 'fixed', value: 0 },
    { type: 'fixed', value: 500 },
    { type: 'fixed', value: 5_000 },
    { type: 'fixed', value: 99_999_999 },
    { type: 'fixed', value: -1 },
    { type: 'fixed', value: 10.5 },
  ];
  const discountCases = AMOUNTS.flatMap((amount) => discounts.map((discount) => ({ amount, discount: discount ?? null, out: attempt(() => applyDiscount(amount, discount)) })));

  const cashierLimitCases = AMOUNTS.flatMap((base) =>
    discounts.flatMap((discount) => [0, 5, 10, 12.5].map((max) => ({ discount: discount ?? null, base, max, out: attempt(() => discountExceedsCashierLimit(discount, base, max)) }))),
  );

  const configs: LoyaltyConfig[] = [
    DEFAULT_LOYALTY_CONFIG,
    { ...DEFAULT_LOYALTY_CONFIG, mode: 'MONTHLY' },
    { ...DEFAULT_LOYALTY_CONFIG, enabled: false },
    { enabled: true, mode: 'PER_BILL', minBillAmount: 500_000, unitAmount: 5_000, pointsPerUnit: 2, redeemValuePerPoint: 50 },
    { enabled: true, mode: 'MONTHLY', minBillAmount: 2_000_000, unitAmount: 20_000, pointsPerUnit: 3, redeemValuePerPoint: 25 },
    // Points that are worth nothing when spent (an owner may set this): redeeming must not divide by zero.
    { enabled: true, mode: 'PER_BILL', minBillAmount: 1_000_000, unitAmount: 10_000, pointsPerUnit: 1, redeemValuePerPoint: 0 },
  ];

  const spends = [0, 1, 99_999, 100_000, 999_999, 1_000_000, 1_000_001, 1_234_567, 5_000_000, 19_999_999, 20_000_000];
  const earnedCases = configs.flatMap((config) =>
    spends.flatMap((payable) =>
      [undefined, { spendBefore: 0, pointsEarnedInPeriod: 0 }, { spendBefore: 600_000, pointsEarnedInPeriod: 0 }, { spendBefore: 1_500_000, pointsEarnedInPeriod: 15 }, { spendBefore: 1_500_000, pointsEarnedInPeriod: 5_000 }].map((period) => ({
        config,
        payable,
        period: period ?? null,
        out: attempt(() => calculateEarnedPoints(payable, config, period)),
      })),
    ),
  );
  earnedCases.push({ config: DEFAULT_LOYALTY_CONFIG, payable: -1, period: null, out: attempt(() => calculateEarnedPoints(-1, DEFAULT_LOYALTY_CONFIG)) });

  const entitlementCases = configs.flatMap((config) => spends.map((spend) => ({ config, spend, out: attempt(() => periodEntitlement(spend, config)) })));
  const reconcileCases = configs.flatMap((config) => spends.flatMap((spend) => [0, 10, 5_000].map((earned) => ({ config, spend, earned, out: attempt(() => reconcilePeriodPoints(spend, earned, config)) }))));

  const redeemCases = configs.flatMap((config) =>
    [-1, 0, 5, 100, 5_000].flatMap((balance) => [-1, 0, 50, 10_000, 1_000_000].map((bill) => ({ config, balance, bill, out: attempt(() => maxRedeemablePoints(balance, bill, config)) }))),
  );
  const valueCases = configs.flatMap((config) => [0, 1, 7, 250, 3.5, -2].map((points) => ({ config, points, out: attempt(() => pointsToValue(points, config)) })));

  const reverseCases = [0, 1, 7, 100].flatMap((earnedPoints) =>
    [0, 1, 999, 100_000, 1_516_000].flatMap((billNet) =>
      [0, 1, 500, 100_000, 2_000_000].map((refundedAmount) => ({ earnedPoints, billNet, refundedAmount, out: attempt(() => pointsToReverseOnReturn({ earnedPoints, billNet, refundedAmount })) })),
    ),
  );

  // Shop days and months around midnight in Pakistan time (UTC+5), month ends and a leap day.
  const instants = [
    '2026-10-31T18:59:59.999Z',
    '2026-10-31T19:00:00.000Z',
    '2026-10-31T21:30:00.000Z',
    '2026-12-31T19:00:00.000Z',
    '2026-01-01T00:00:00.000Z',
    '2028-02-28T19:00:00.000Z',
    '2028-02-29T10:00:00.000Z',
    '2027-03-01T18:59:59.000Z',
    '2026-06-15T12:34:56.789Z',
  ];
  const timeCases = instants.flatMap((iso) =>
    [300, 0, -300, 330].map((offset) => {
      const d = new Date(iso);
      const day = dayBounds(d, offset);
      const month = periodBounds(d, offset);
      return {
        at: iso,
        offset,
        day: { start: day.start.toISOString(), endExclusive: day.endExclusive.toISOString() },
        month: { start: month.start.toISOString(), endExclusive: month.endExclusive.toISOString() },
      };
    }),
  );

  // Whole bills: hand-picked edges first, then 400 random ones.
  const sales: Array<{ input: SaleInput; out: unknown }> = [];
  const addSale = (input: SaleInput) => sales.push({ input, out: attempt(() => calculateSale(input)) });
  const item = (over: Partial<SaleInput['items'][number]> = {}): SaleInput['items'][number] => ({ productId: 'p1', name: 'Tapal Danedar 100gm', unitPrice: 15_000, costPrice: 13_800, quantity: 1, ...over });

  addSale({ items: [] });
  addSale({ items: [item()] });
  addSale({ items: [item({ quantity: 0 })] });
  addSale({ items: [item({ quantity: -1 })] });
  addSale({ items: [item({ unitPrice: 10.5 })] });
  addSale({ items: [item({ quantity: 0.333, unitPrice: 32_000, costPrice: 29_000 })] });
  addSale({ items: [item({ quantity: 2.5, unitPrice: 32_000, costPrice: 29_000, discount: { type: 'percent', value: 7.25 } })] });
  addSale({ items: [item({ unitPrice: 100, costPrice: 120 })], billDiscount: { type: 'fixed', value: 99_999 } });
  addSale({ items: [item({ quantity: 80, unitPrice: 15_000 })], loyalty: {} });
  addSale({ items: [item({ quantity: 80, unitPrice: 15_000 })], loyalty: { balance: 500, redeemPoints: 300 } });
  addSale({ items: [item({ quantity: 80, unitPrice: 15_000 })], loyalty: { balance: 500, redeemPoints: 300, config: { ...DEFAULT_LOYALTY_CONFIG, mode: 'MONTHLY' }, period: { spendBefore: 400_000, pointsEarnedInPeriod: 0 } } });

  const validDiscounts = discounts.filter((d): d is Discount => d !== undefined && attempt(() => applyDiscount(1_000, d)) !== null);
  const anyDiscount = (): Discount => (r() < 0.04 ? pick(discounts.filter((d): d is Discount => d !== undefined)) : pick(validDiscounts));

  for (let n = 0; n < 400; n++) {
    const count = between(1, 4);
    const items = Array.from({ length: count }, (_, i) => {
      const unitPrice = between(0, 400) * 100 + pick([0, 0, 50, 25, 5]);
      return item({
        productId: `p${i}`,
        name: `Item ${i}`,
        unitPrice,
        costPrice: Math.round(unitPrice * pick([0.6, 0.8, 0.92, 1, 1.1])),
        quantity: pick([1, 1, 2, 3, 5, 12, 0.25, 0.5, 0.333, 1.5, 2.75, 10, 48]),
        ...(r() < 0.4 && { discount: anyDiscount() }),
      });
    });
    const config = pick(configs);
    const wantsLoyalty = r() < 0.6;
    addSale({
      items,
      ...(r() < 0.3 && { billDiscount: anyDiscount() }),
      ...(wantsLoyalty && {
        loyalty: {
          config,
          balance: pick([0, 10, 250, 5_000]),
          redeemPoints: pick([0, 0, 5, 100, 10_000]),
          ...(config.mode === 'MONTHLY' && { period: { spendBefore: pick([0, 300_000, 1_900_000, 3_000_000]), pointsEarnedInPeriod: pick([0, 0, 20, 400]) } }),
        },
      }),
    });
  }


  // Returns: random bills, each handed back in up to four steps. Every step's input (bill, what already came back,
  // request) and answer is recorded, including requests the reference refuses.
  const returnCases: Array<{ sale: ReturnableSale; history: ReturnHistory; request: ReturnRequestLine[]; out: unknown }> = [];
  for (let n = 0; n < 300; n++) {
    const lines = Array.from({ length: between(1, 4) }, () => {
      const quantity = pick([1, 1, 2, 3, 4, 10, 0.5, 2.5, 0.333, 7, 1.75]);
      const net = between(1, 400) * 100 + pick([0, 0, 50, 25, 5, 1]);
      return { quantity, net, cost: Math.round(net * pick([0.6, 0.8, 0.92, 1, 1.1])) };
    });
    const afterItem = lines.reduce((a, l) => a + l.net, 0);
    const base = afterItem - pick([0, 0, 0, Math.round(afterItem * 0.1), Math.round(afterItem * 0.037)]);
    const pointValue = pick([50, 100]);
    let loyaltyRedeemed = pick([0, 0, 0, 50, 300, 7]);
    if (loyaltyRedeemed * pointValue > base) loyaltyRedeemed = 0;
    const loyaltyRedeemedAmount = loyaltyRedeemed * pointValue;
    const netTotal = base - loyaltyRedeemedAmount;
    const sale: ReturnableSale = {
      lines,
      netTotal,
      loyaltyRedeemed,
      loyaltyRedeemedAmount,
      creditAmount: pick([0, netTotal, Math.floor(netTotal / 3), Math.floor(netTotal / 2)]),
      loyaltyEarned: pick([0, 0, 100, Math.floor(netTotal / 10_000), 7]),
    };
    let history = emptyReturnHistory(sale);
    for (let step = 0; step < between(1, 4); step++) {
      const left = remainingReturnable(sale, history);
      const request: ReturnRequestLine[] = [];
      left.forEach((remaining, i) => {
        if (remaining <= 0 || r() < 0.35) return;
        const q = pick([remaining, remaining, Math.round((remaining / 2) * 1000) / 1000, Math.min(remaining, 0.001), Math.min(remaining, 1)]);
        if (q > 0) request.push({ lineNo: i + 1, quantity: q });
      });
      if (r() < 0.06 && request.length > 0) request[0] = { ...request[0]!, quantity: request[0]!.quantity + 1 }; // more than is left
      if (r() < 0.03) request.push({ lineNo: 99, quantity: 1 });
      if (r() < 0.03 && request.length > 0) request.push({ ...request[0]! });
      if (r() < 0.03) request.push({ lineNo: 1, quantity: 0 });
      const out = attempt(() => calculateReturn(sale, history, request));
      returnCases.push({ sale, history, request, out });
      if (out === null) break;
      history = out.nextHistory;
    }
  }

  const roles: Role[] = ['OWNER', 'MANAGER', 'CASHIER'];
  const permissionCases = roles.flatMap((role) => [...PERMISSIONS, 'nonsense'].map((permission) => ({ role, permission, out: can(role, permission as never) })));
  const permissionLists = roles.map((role) => ({ role, out: permissionsFor(role) }));

  const stockCases = [
    { movements: [], out: stockOnHand([]) },
    ...[[48, -3, 20, -5], [0.1, 0.2], [2.5, -0.75], [2, -5], [0.1, 0.7, 0.2]].map((m) => ({ movements: m, out: stockOnHand(m.map((quantity) => ({ quantity }))) })),
  ];
  const statusCases = [-2, 0, 0.5, 1, 6, 10, 11, 48].flatMap((onHand) => [undefined, 0, 10].map((level) => ({ onHand, level: level ?? null, out: stockStatus(onHand, level) })));
  const profitCases = [[13_800, 15_000], [2_000, 3_000], [15_000, 14_000], [1_000, 0], [0, 0], [0, 500], [33_333, 44_444]].map(([cost, price]) => ({ cost: cost!, price: price!, out: unitProfit(cost!, price!) }));
  const allowanceCases = [undefined, { quantity: 5, period: 'PER_ORDER' as const }, { quantity: 5, period: 'PER_DAY' as const }, { quantity: 2.5, period: 'PER_DAY' as const }].flatMap((limit) =>
    [0, 1, 4, 5, 6, 2.4, 0.1].map((bought) => {
      const out = remainingAllowance(limit, bought);
      return { limit: limit ?? null, bought, out: Number.isFinite(out) ? out : 'UNLIMITED' };
    }),
  );

  // Online orders: random carts (calculateOrder), the same purchase-limit check as `allowance` but
  // run through validateOrderLimits()'s per-line shape, and every status-transition pair.
  const orderCases: Array<{ items: Array<{ quantity: number; unitPrice: number }>; out: unknown }> = [];
  for (let n = 0; n < 200; n++) {
    const items = Array.from({ length: between(1, 5) }, (_, i) => ({
      productId: `p${i}`,
      name: `Item ${i}`,
      quantity: pick([1, 2, 3, 5, 10, 0.5, 2.5, 0.333, 7.125]),
      unitPrice: between(0, 5000) * 100 + pick([0, 0, 50, 25, 5, 1]),
    }));
    orderCases.push({ items, out: attempt(() => calculateOrder(items)) });
  }
  for (const items of [
    [],
    [{ productId: 'a', name: 'A', quantity: 0, unitPrice: 100 }],
    [{ productId: 'a', name: 'A', quantity: -1, unitPrice: 100 }],
    [{ productId: 'a', name: 'A', quantity: 1, unitPrice: 10.5 }],
    [{ productId: 'a', name: 'A', quantity: 1, unitPrice: -1 }],
  ]) {
    orderCases.push({ items, out: attempt(() => calculateOrder(items)) });
  }

  const orderLimitCases = [undefined, { quantity: 5, period: 'PER_ORDER' as const }, { quantity: 5, period: 'PER_DAY' as const }, { quantity: 2.5, period: 'PER_DAY' as const }].flatMap((limit) =>
    [0, 1, 4, 5, 6, 2.4, 0.1].flatMap((bought) =>
      [0.5, 1, 5, 6].map((quantity) => {
        const items = [{ productId: 'p1', name: 'P', quantity, unitPrice: 100 }];
        const contexts = [{ productId: 'p1', limit: limit ?? undefined, alreadyBoughtToday: bought }];
        return { quantity, limit: limit ?? null, bought, out: validateOrderLimits(items, contexts) };
      }),
    ),
  );

  const ORDER_STATUSES: readonly OrderStatus[] = ['PENDING', 'ACCEPTED', 'REJECTED', 'READY', 'COMPLETED', 'CANCELLED'];
  const orderTransitionCases = ORDER_STATUSES.flatMap((from) => ORDER_STATUSES.map((to) => ({ from, to, out: canTransition(from, to) })));

  const base = { name: 'Tapal Danedar 100gm', unit: 'PACK' as const, costPrice: 13_800, salePrice: 15_000 };
  const productCases = [
    base,
    { ...base, name: '   ' },
    { ...base, barcode: '8961001234567' },
    { ...base, barcode: '12ab' },
    { ...base, barcode: '12345' },
    { ...base, barcode: '123456' },
    { ...base, barcode: '123456789012345' },
    { ...base, costPrice: -1 },
    { ...base, costPrice: 10.5 },
    { ...base, salePrice: -1 },
    { ...base, costPrice: 15_000, salePrice: 14_000 },
    { ...base, openingStock: -1 },
    { ...base, openingStock: 2.5 },
    { ...base, unit: 'KG' as const, openingStock: 2.5 },
    { ...base, unit: 'DOZEN' as const, openingStock: 1.5 },
    { ...base, reorderLevel: -1 },
    { ...base, purchaseLimit: { quantity: 5, period: 'PER_DAY' as const } },
    { ...base, purchaseLimit: { quantity: 0, period: 'PER_DAY' as const } },
    { ...base, purchaseLimit: { quantity: 2.5, period: 'PER_ORDER' as const } },
    { ...base, unit: 'KG' as const, purchaseLimit: { quantity: 2.5, period: 'PER_ORDER' as const } },
    { ...base, purchaseLimit: { quantity: 5, period: 'WEEKLY' as never } },
    { ...base, name: '', costPrice: -5, openingStock: -1 },
  ].map((input) => ({ input, out: validateProductInput(input) }));

  // Purchases: random supplier bills with discounts and part payments, plus input the reference refuses.
  const purchaseCases: Array<{ lines: Array<{ quantity: number; unitCost: number }>; discount: number; paid: number; out: unknown }> = [];
  for (let n = 0; n < 400; n++) {
    const lines = Array.from({ length: between(1, 5) }, () => ({
      quantity: pick([1, 2, 3, 5, 10, 12, 24, 0.5, 2.5, 0.333, 7.125, 100]),
      unitCost: between(0, 5000) * 100 + pick([0, 0, 50, 25, 5, 1, 33]),
    }));
    const subtotal = lines.reduce((a, l) => a + Math.round(l.unitCost * l.quantity), 0);
    const discount = pick([0, 0, 1, 7, 100, 1_000, Math.floor(subtotal * 0.05), Math.floor(subtotal * 0.333), subtotal]);
    const total = subtotal - Math.min(discount, subtotal);
    const paid = pick([0, 0, total, Math.floor(total / 2), Math.floor(total / 3), 1]);
    purchaseCases.push({ lines, discount, paid, out: attempt(() => calculatePurchase(lines, discount, paid)) });
  }
  for (const [lines, discount, paid] of [
    [[], 0, 0],
    [[{ quantity: 0, unitCost: 100 }], 0, 0],
    [[{ quantity: -1, unitCost: 100 }], 0, 0],
    [[{ quantity: 1, unitCost: 10.5 }], 0, 0],
    [[{ quantity: 1, unitCost: -1 }], 0, 0],
    [[{ quantity: 1, unitCost: 100 }], 101, 0],
    [[{ quantity: 1, unitCost: 100 }], -1, 0],
    [[{ quantity: 1, unitCost: 100 }], 10, 91],
    [[{ quantity: 1, unitCost: 100 }], 0, -1],
    [[{ quantity: 1, unitCost: 100 }], 0.5, 0],
    [[{ quantity: 3, unitCost: 1000 }], 1, 0],
    [[{ quantity: 4, unitCost: 1000 }], 2, 0],
  ] as Array<[Array<{ quantity: number; unitCost: number }>, number, number]>) {
    purchaseCases.push({ lines, discount, paid, out: attempt(() => calculatePurchase(lines, discount, paid)) });
  }

  // Purchase returns: random purchases sent back in several steps (each step starts from the earlier history),
  // plus requests the reference refuses.
  const purchaseReturnCases: Array<{ purchase: unknown; history: unknown; request: unknown; out: unknown }> = [];
  for (let n = 0; n < 250; n++) {
    const lines = Array.from({ length: between(1, 4) }, () => ({
      quantity: pick([1, 2, 3, 5, 10, 12, 0.5, 2.5, 0.333, 7.125]),
      unitCost: between(1, 3000) * 100 + pick([0, 0, 50, 25, 1, 33]),
    }));
    const subtotal = lines.reduce((a, l) => a + Math.round(l.unitCost * l.quantity), 0);
    const bought = calculatePurchase(lines, pick([0, 0, 1, 7, Math.floor(subtotal * 0.05), Math.floor(subtotal * 0.333)]), 0);
    const purchase = { lines: bought.lines.map((l) => ({ quantity: l.quantity, net: l.net })) };
    let history = emptyPurchaseReturnHistory(purchase);
    for (let step = 0; step < between(1, 3); step++) {
      const request = purchase.lines
        .map((l, i) => ({ lineNo: i + 1, quantity: pick([l.quantity, l.quantity / 2, 1, 0.001, l.quantity + 0.001, 0]) }))
        .filter((_, i) => pick([true, true, false]) || i === 0);
      const out = attempt(() => calculatePurchaseReturn(purchase, history, request));
      purchaseReturnCases.push({ purchase, history, request, out });
      if (out) history = out.nextHistory;
    }
  }
  {
    const purchase = { lines: [{ quantity: 3, net: 1000 }, { quantity: 1, net: 500 }] };
    const history = emptyPurchaseReturnHistory(purchase);
    for (const request of [
      [],
      [{ lineNo: 0, quantity: 1 }],
      [{ lineNo: 3, quantity: 1 }],
      [{ lineNo: 1.5, quantity: 1 }],
      [{ lineNo: 1, quantity: 1 }, { lineNo: 1, quantity: 1 }],
      [{ lineNo: 1, quantity: 0 }],
      [{ lineNo: 1, quantity: -1 }],
      [{ lineNo: 1, quantity: 3.001 }],
      [{ lineNo: 2, quantity: 1 }, { lineNo: 1, quantity: 3 }],
    ]) {
      purchaseReturnCases.push({ purchase, history, request, out: attempt(() => calculatePurchaseReturn(purchase, history, request)) });
    }
  }

  // Cash book: random days of money moving through the drawer and other payment methods, plus input the reference refuses.
  const methods = ['CASH', 'CARD', 'EASYPAISA', 'JAZZCASH', 'BANK_TRANSFER'] as const;
  const rows = () => Array.from({ length: between(0, 4) }, () => ({ method: pick([...methods]), amount: between(0, 500_000) }));
  const cashDayCases: Array<{ opening: number; day: unknown; out: unknown }> = [];
  for (let n = 0; n < 300; n++) {
    const day = { salePayments: rows(), saleRefunds: rows(), customerPayments: rows(), supplierPayments: rows(), supplierRefunds: rows(), expenses: rows(), cashIn: pick([0, 0, 5_000, between(0, 100_000)]), cashOut: pick([0, 0, 2_000, between(0, 100_000)]) };
    const opening = pick([0, 100_000, between(0, 5_000_000)]);
    cashDayCases.push({ opening, day, out: attempt(() => summarizeCashDay(opening, day)) });
  }
  {
    const base = { salePayments: [], saleRefunds: [], customerPayments: [], supplierPayments: [], supplierRefunds: [], expenses: [], cashIn: 0, cashOut: 0 };
    for (const [opening, day] of [
      [-1, base],
      [1.5, base],
      [0, { ...base, cashIn: -1 }],
      [0, { ...base, cashOut: 0.5 }],
      [0, { ...base, salePayments: [{ method: 'CASH', amount: 0.5 }] }],
      [0, { ...base, saleRefunds: [{ method: 'CASH', amount: -5 }] }],
      [0, { ...base, expenses: [{ method: 'GOLD', amount: 5 }] }],
    ] as Array<[number, never]>) {
      cashDayCases.push({ opening, day, out: attempt(() => summarizeCashDay(opening, day)) });
    }
  }
  const closingCases: Array<{ expected: number; counted: number; out: unknown }> = [];
  for (const expected of [-4_000, 0, 1, 120_000]) {
    for (const counted of [0, 1, 119_500, 120_000, 121_000, -1, 10.5, Number.NaN]) {
      closingCases.push({ expected, counted: Number.isNaN(counted) ? 0 : counted, out: attempt(() => closeCashDay(expected, Number.isNaN(counted) ? 0 : counted)) });
    }
  }

  // Reports
  const reportDayCases: Array<{ from: string; to: string; sales: unknown; returns: unknown; out: unknown }> = [];
  const repSales = [
    { soldAt: '2026-11-01T10:00:00.000Z', netTotal: 30_000, costTotal: 27_600, discounts: 1_000 },
    { soldAt: '2026-11-01T19:30:00.000Z', netTotal: 15_000, costTotal: 13_800, discounts: 0 },
    { soldAt: '2026-11-02T08:00:00.000Z', netTotal: 7, costTotal: 3, discounts: 0 },
    { soldAt: '2026-10-31T10:00:00.000Z', netTotal: 99, costTotal: 1, discounts: 0 },
  ];
  const repReturns = [
    { createdAt: '2026-11-02T10:00:00.000Z', refundTotal: 15_000, restockedCost: 13_800 },
    { createdAt: '2026-11-02T11:00:00.000Z', refundTotal: 500, restockedCost: 0 },
  ];
  for (const [from, to] of [['2026-11-01', '2026-11-01'], ['2026-11-01', '2026-11-03'], ['2026-10-31', '2026-11-02'], ['2026-02-30', '2026-03-01'], ['2026-11-02', '2026-11-01'], ['11-01-2026', '2026-11-01'], ['2026-01-01', '2027-01-02']] as const) {
    reportDayCases.push({ from, to, sales: repSales, returns: repReturns, out: attempt(() => salesByDay(from, to, repSales, repReturns)) });
  }
  reportDayCases.push({ from: '2026-11-01', to: '2026-11-01', sales: [], returns: [], out: attempt(() => salesByDay('2026-11-01', '2026-11-01', [], [])) });
  const oddSales = [{ soldAt: '2026-11-01T10:00:00.000Z', netTotal: 1, costTotal: 0, discounts: 0 }, { soldAt: '2026-11-01T10:00:00.000Z', netTotal: 2, costTotal: 0, discounts: 0 }];
  reportDayCases.push({ from: '2026-11-01', to: '2026-11-01', sales: oddSales, returns: [], out: attempt(() => salesByDay('2026-11-01', '2026-11-01', oddSales, [])) });

  const reportTopCases: Array<{ lines: unknown; returned: unknown; by: string; limit: number; out: unknown }> = [];
  const repLines = [
    { productId: 'tapal', name: 'Tapal', quantity: 4, net: 60_000, cost: 55_200 },
    { productId: 'tapal', name: 'Tapal', quantity: 6, net: 90_000, cost: 82_800 },
    { productId: 'daal', name: 'Daal', quantity: 2.5, net: 80_000, cost: 72_500 },
    { productId: 'ghee', name: 'Ghee', quantity: 1, net: 56_001, cost: 50_000 },
    { productId: 'atta', name: 'Atta', quantity: 0.1, net: 333, cost: 100 },
    { productId: 'atta', name: 'Atta', quantity: 0.2, net: 667, cost: 201 },
    { productId: 'z', name: 'Zeera', quantity: 1, net: 56_001, cost: 50_000 },
    { productId: 'a', name: 'apple', quantity: 1, net: 56_001, cost: 50_000 },
  ];
  const repBack = [[], [{ productId: 'tapal', quantity: 5 }], [{ productId: 'ghee', quantity: 1 }, { productId: 'daal', quantity: 0.5 }], [{ productId: 'atta', quantity: 0.1 }], [{ productId: 'ghee', quantity: 2 }], [{ productId: 'nope', quantity: 1 }]];
  for (const returned of repBack) {
    for (const by of ['quantity', 'revenue', 'profit']) {
      for (const limit of [2, 10]) reportTopCases.push({ lines: repLines, returned, by, limit, out: attempt(() => topProducts(repLines, returned as never, by as never, limit)) });
    }
  }
  reportTopCases.push({ lines: repLines, returned: [], by: 'revenue', limit: 0, out: attempt(() => topProducts(repLines, [], 'revenue', 0)) });
  reportTopCases.push({ lines: repLines, returned: [], by: 'revenue', limit: 1.5, out: attempt(() => topProducts(repLines, [], 'revenue', 1.5)) });

  const reportStockCases: Array<{ items: unknown; out: unknown }> = [];
  const stockSets = [
    [],
    [{ onHand: 48, costPrice: 13_800, salePrice: 15_000 }, { onHand: 2.5, costPrice: 29_000, salePrice: 32_000 }],
    [{ onHand: 0, costPrice: 100, salePrice: 150 }, { onHand: -3, costPrice: 100, salePrice: 150 }, { onHand: 1, costPrice: 100, salePrice: 150 }],
    [{ onHand: 0.5, costPrice: 101, salePrice: 203 }, { onHand: 0.333, costPrice: 999, salePrice: 1_501 }, { onHand: 0.1, costPrice: 7, salePrice: 9 }, { onHand: 0.2, costPrice: 7, salePrice: 9 }],
  ];
  for (const items of stockSets) reportStockCases.push({ items, out: attempt(() => stockValue(items)) });

  const syncCursorCases: Array<{ raw: unknown; out: unknown }> = [undefined, null, '', '0', '120', 7, '-1', '1.5', 'abc', '12x', ' 5', '1e3', -1, 1.5, 2 ** 53, '9007199254740993', {}, [], true, '007'].map((raw) => ({ raw: raw === undefined ? '__undefined__' : raw, out: parseCursor(raw) }));
  const syncSafeCases: Array<{ since: number; maxSeq: number; fresh: number[]; out: number }> = [
    [10, 50, []], [0, 0, []], [50, 50, []], [10, 50, [48, 49, 50]], [10, 50, [50]], [48, 50, [48, 49, 50]], [49, 50, [20]], [0, 5, [1]],
  ].map(([since, maxSeq, fresh]) => ({ since: since as number, maxSeq: maxSeq as number, fresh: fresh as number[], out: safeCursor(since as number, maxSeq as number, fresh as number[]) }));
  const okOp = { type: 'SALE', clientId: 'bill-1', payload: { items: [] } };
  const syncOpCases: Array<{ op: unknown; out: unknown }> = [
    okOp, { ...okOp, type: 'SALE_RETURN' }, { ...okOp, type: 'CUSTOMER_PAYMENT' }, { ...okOp, type: 'CASH_ENTRY' },
    null, 'SALE', 5, { ...okOp, type: 'PURCHASE' }, { ...okOp, type: 'sale' }, { ...okOp, clientId: '' }, { ...okOp, clientId: '   ' },
    { ...okOp, clientId: 5 }, { ...okOp, clientId: 'x'.repeat(101) }, { ...okOp, clientId: 'x'.repeat(100) }, { ...okOp, payload: null }, { ...okOp, payload: 'x' }, { ...okOp, payload: {} },
  ].map((op) => ({ op, out: validateOp(op) }));
  const syncBatchCases: Array<{ size: number | string; out: unknown }> = [0, 1, 100, 101, 'notalist'].map((size) => ({
    size,
    out: validateBatch(typeof size === 'number' ? new Array(size).fill(0) : size),
  }));

  return {
    percentOf: percentOfCases,
    applyDiscount: discountCases,
    cashierLimit: cashierLimitCases,
    earnedPoints: earnedCases,
    periodEntitlement: entitlementCases,
    reconcile: reconcileCases,
    maxRedeemable: redeemCases,
    pointsToValue: valueCases,
    pointsToReverse: reverseCases,
    time: timeCases,
    sales,
    returns: returnCases,
    purchases: purchaseCases,
    purchaseReturns: purchaseReturnCases,
    cashDays: cashDayCases,
    cashClosings: closingCases,
    reportDays: reportDayCases,
    reportTop: reportTopCases,
    reportStock: reportStockCases,
    syncCursor: syncCursorCases,
    syncSafe: syncSafeCases,
    syncOps: syncOpCases,
    syncBatch: syncBatchCases,
    permissions: permissionCases,
    permissionLists,
    stockOnHand: stockCases,
    stockStatus: statusCases,
    unitProfit: profitCases,
    allowance: allowanceCases,
    productValidation: productCases,
    orders: orderCases,
    orderLimits: orderLimitCases,
    orderTransitions: orderTransitionCases,
  };
}
