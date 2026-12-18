import fastifyJwt from '@fastify/jwt';
import { can, permissionsFor, type OrderStatus, type Permission } from '@retail-pos/core';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { AuthError, AuthService } from './auth/service';
import type { UserView } from './auth/types';
import { CustomerError, CustomerService } from './customers/service';
import { PAYMENT_METHODS } from './customers/types';
import { ProductError, ProductService } from './products/service';
import { ReportError, ReportsService } from './reports/service';
import { CashbookError, CashbookService } from './cashbook/service';
import type { CashClosingInput, CashEntryInput } from './cashbook/types';
import { PurchaseError, PurchasingService } from './purchasing/service';
import type { PurchaseInput, PurchaseReturnInput } from './purchasing/types';
import type { StockReason } from './products/types';
import { ReturnError, ReturnsService } from './sales/returns';
import { SaleError, SalesService, viewSale } from './sales/service';
import type { ReturnInput, SaleInput } from './sales/types';
import { SettingsError, SettingsService } from './settings/service';
import { cashEntryBody, customerLoginBody, customerPaymentBody, customerRegisterBody, orderBody, orderCompleteBody, pushTokenBody, returnBody, saleBody } from './schemas';
import type { UnitOfWork } from './store';
import { SyncError, SyncService } from './sync/service';
import { productForCustomer, productForRole } from './products/privacy';
import { CustomerAuthError, CustomerAuthService } from './customer-auth/service';
import type { CustomerAccountView } from './customer-auth/types';
import { OrderError, OrderService } from './orders/service';
import type { OrderInput } from './orders/types';
import { PushService, type PushSender } from './push/service';
import type { PushPlatform } from './push/types';
import { corsOriginFor } from './cors';

export interface AppDeps {
  uow: UnitOfWork;
  jwtSecret: string;
  /** Clock, injectable for tests. */
  now?: () => Date;
  /** Proves the database is reachable; used by GET /health. Throws when it is not. */
  healthCheck?: () => Promise<void>;
  /** Request logging; on in production, off in tests. */
  logger?: boolean;
  /** Extra browser origins (besides the API's own) allowed to call this API, e.g. a separately-hosted admin panel. */
  allowedOrigins?: string[];
  /** Actually delivers push notifications; a no-op in tests (and when omitted) so they don't try real network calls. */
  pushSender?: PushSender;
}

declare module 'fastify' {
  interface FastifyRequest {
    staff: UserView;
    customer: CustomerAccountView;
  }
}

const UNITS = ['PIECE', 'KG', 'GRAM', 'LITRE', 'METRE', 'DOZEN', 'PACK', 'CARTON'];
const STATUSES = ['OK', 'LOW', 'OUT'];
const ORDER_STATUSES = ['PENDING', 'ACCEPTED', 'REJECTED', 'READY', 'COMPLETED', 'CANCELLED'];
/** Every status the generic PATCH /status route may set EXCEPT COMPLETED -- that one needs a
 * payment, so it only goes through POST /staff/orders/:id/complete below. */
const ORDER_STATUSES_VIA_STATUS_ROUTE = ORDER_STATUSES.filter((s) => s !== 'COMPLETED');
const REASONS: StockReason[] = ['SALE', 'DAMAGE', 'ADJUSTMENT', 'RETURN_TO_SUPPLIER'];
const ROLE_VALUES = ['OWNER', 'MANAGER', 'CASHIER'];
const TOKEN_HOURS = 12;

const productBody = {
  type: 'object',
  required: ['name', 'unit', 'costPrice', 'salePrice'],
  properties: {
    name: { type: 'string' },
    barcode: { type: 'string' },
    unit: { type: 'string', enum: UNITS },
    costPrice: { type: 'number' },
    salePrice: { type: 'number' },
    openingStock: { type: 'number' },
    reorderLevel: { type: 'number' },
    purchaseLimit: {
      type: 'object',
      required: ['quantity', 'period'],
      properties: { quantity: { type: 'number' }, period: { type: 'string' } },
    },
  },
};

const STATUS_BY_CODE: Record<string, number> = {
  VALIDATION_FAILED: 400,
  QUANTITY_INVALID: 400,
  BARCODE_TAKEN: 409,
  IDENTIFIER_TAKEN: 409,
  NOT_FOUND: 404,
  INVALID_CREDENTIALS: 401,
  ACCOUNT_LOCKED: 423,
  PRODUCT_NOT_FOUND: 404,
  CUSTOMER_NOT_FOUND: 404,
  CUSTOMER_REQUIRED: 400,
  PAYMENT_INVALID: 400,
  PHONE_TAKEN: 409,
  DISCOUNT_LIMIT_EXCEEDED: 403,
  PURCHASE_LIMIT_EXCEEDED: 422,
  PAYMENT_MISMATCH: 422,
  CREDIT_LIMIT_EXCEEDED: 422,
  PAYMENT_EXCEEDS_BALANCE: 422,
  RETURN_EXCEEDS_SOLD: 422,
  RETURN_EXCEEDS_BOUGHT: 422,
  INSUFFICIENT_STOCK: 422,
  NAME_TAKEN: 409,
  SUPPLIER_NOT_FOUND: 404,
  DAY_ALREADY_CLOSED: 409,
  CURSOR_INVALID: 400,
  TRANSITION_INVALID: 409,
};

const cashClosingBody = {
  type: 'object',
  required: ['clientId', 'countedCash'],
  properties: { clientId: { type: 'string' }, date: { type: 'string' }, countedCash: { type: 'number' }, note: { type: 'string' } },
};

const purchaseReturnBody = {
  type: 'object',
  required: ['clientId', 'items'],
  properties: {
    clientId: { type: 'string' },
    items: {
      type: 'array',
      items: { type: 'object', required: ['lineNo', 'quantity'], properties: { lineNo: { type: 'number' }, quantity: { type: 'number' } } },
    },
    refundReceived: { type: 'number' },
    refundMethod: { type: 'string', enum: [...PAYMENT_METHODS] },
    reason: { type: 'string' },
  },
};

const purchaseBody = {
  type: 'object',
  required: ['clientId', 'supplierId', 'items'],
  properties: {
    clientId: { type: 'string' },
    supplierId: { type: 'string' },
    supplierInvoiceNo: { type: 'string' },
    items: {
      type: 'array',
      items: {
        type: 'object',
        required: ['productId', 'quantity', 'unitCost'],
        properties: { productId: { type: 'string' }, quantity: { type: 'number' }, unitCost: { type: 'number' }, newSalePrice: { type: 'number' } },
      },
    },
    discount: { type: 'number' },
    paid: { type: 'number' },
    paymentMethod: { type: 'string' },
    note: { type: 'string' },
  },
};

export function buildApp(deps: AppDeps): FastifyInstance {
  const app = Fastify({ logger: deps.logger ?? false });
  const allowedOrigins = deps.allowedOrigins ?? [];
  const now = deps.now ?? (() => new Date());

  // Bearer-token auth means wide-open CORS isn't a CSRF risk, but a browser still needs this header
  // to read the response across origins. See src/cors.ts for what's allowed and why.
  app.addHook('onRequest', (req, reply, done) => {
    const origin = corsOriginFor({
      requestOrigin: req.headers.origin,
      requestHost: req.headers.host,
      allowedOrigins,
    });
    if (origin) {
      reply.header('Access-Control-Allow-Origin', origin);
      reply.header('Vary', 'Origin');
    }
    if (req.method === 'OPTIONS') {
      reply.header('Access-Control-Allow-Headers', 'Authorization, Content-Type');
      reply.header('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      reply.code(204).send();
      return;
    }
    done();
  });
  const products = new ProductService(deps.uow);
  const auth = new AuthService(deps.uow, now);
  const customers = new CustomerService(deps.uow, now);
  const settings = new SettingsService(deps.uow);
  const sales = new SalesService(deps.uow, now);
  const returns = new ReturnsService(deps.uow, now);
  const purchasing = new PurchasingService(deps.uow, now);
  const cashbook = new CashbookService(deps.uow, now);
  const reports = new ReportsService(deps.uow, now);
  const push = new PushService(deps.uow, deps.pushSender ?? { send: async () => undefined });
  const orders = new OrderService(deps.uow, now, sales, push);
  const customerAuth = new CustomerAuthService(deps.uow, now);
  const sync = new SyncService({ uow: deps.uow, products, customers, sales, returns, cashbook, settings, now });

  app.get('/health', async (_req, reply) => {
    try {
      await deps.healthCheck?.();
      return { status: 'ok' };
    } catch (err) {
      app.log.error(err);
      return reply.code(503).send({ status: 'down' });
    }
  });

  void app.register(fastifyJwt, { secret: deps.jwtSecret, sign: { expiresIn: `${TOKEN_HOURS}h` } });

  app.setErrorHandler((err: unknown, _req, reply) => {
    if (err instanceof ProductError || err instanceof AuthError || err instanceof SaleError || err instanceof ReturnError || err instanceof PurchaseError || err instanceof CashbookError || err instanceof ReportError || err instanceof CustomerError || err instanceof SettingsError || err instanceof SyncError || err instanceof OrderError || err instanceof CustomerAuthError) {
      return reply.code(STATUS_BY_CODE[err.code] ?? 400).send({ error: err.code, details: err.details });
    }
    if ((err as { validation?: unknown }).validation) {
      return reply.code(400).send({ error: 'BAD_REQUEST', message: (err as Error).message });
    }
    app.log.error(err);
    return reply.code(500).send({ error: 'INTERNAL_ERROR' });
  });

  /**
   * Checks the token, loads the user fresh (so deactivation is immediate) and, when a permission is
   * given, that the user's role holds it. The branch always comes from the user, never from the client.
   */
  const guard =
    (permission?: Permission) =>
    async (req: FastifyRequest, reply: FastifyReply): Promise<void> => {
      let id: string;
      try {
        id = ((await req.jwtVerify()) as { sub: string }).sub;
      } catch {
        return reply.code(401).send({ error: 'UNAUTHORIZED' });
      }
      const user = await auth.findActive(id);
      if (!user) return reply.code(401).send({ error: 'UNAUTHORIZED' });
      if (permission && !can(user.role, permission)) return reply.code(403).send({ error: 'FORBIDDEN' });
      req.staff = user;
    };

  /** Same idea as `guard`, but for the customer app's own token — a customer never reaches a staff route or vice versa, since each looks the id up in a different table. */
  const customerGuard = async (req: FastifyRequest, reply: FastifyReply): Promise<void> => {
    let id: string;
    try {
      id = ((await req.jwtVerify()) as { sub: string }).sub;
    } catch {
      return reply.code(401).send({ error: 'UNAUTHORIZED' });
    }
    const customer = await customerAuth.findById(id);
    if (!customer) return reply.code(401).send({ error: 'UNAUTHORIZED' });
    req.customer = customer;
  };

  app.post(
    '/auth/login',
    {
      schema: {
        body: {
          type: 'object',
          required: ['identifier', 'password'],
          properties: { identifier: { type: 'string' }, password: { type: 'string' } },
        },
      },
    },
    async (req) => {
      const body = req.body as { identifier: string; password: string };
      const user = await auth.login(body.identifier, body.password);
      const token = app.jwt.sign({ sub: user.id, branchId: user.branchId, role: user.role });
      return { token, user };
    },
  );

  app.get('/auth/me', { preHandler: guard() }, async (req) => ({
    ...req.staff,
    permissions: permissionsFor(req.staff.role),
  }));

  app.post(
    '/users',
    {
      preHandler: guard('users.manage'),
      schema: {
        body: {
          type: 'object',
          required: ['name', 'identifier', 'password', 'role'],
          properties: {
            name: { type: 'string' },
            identifier: { type: 'string' },
            password: { type: 'string' },
            role: { type: 'string', enum: ROLE_VALUES },
            maxDiscountPercent: { type: 'number' },
          },
        },
      },
    },
    async (req, reply) => reply.code(201).send(await auth.createUser(req.staff.branchId, req.body as never)),
  );

  app.get('/users', { preHandler: guard('users.manage') }, async (req) => auth.listUsers(req.staff.branchId));

  app.patch(
    '/users/:id/active',
    {
      preHandler: guard('users.manage'),
      schema: { body: { type: 'object', required: ['isActive'], properties: { isActive: { type: 'boolean' } } } },
    },
    async (req, reply) => {
      const { id } = req.params as { id: string };
      const { isActive } = req.body as { isActive: boolean };
      if (id === req.staff.id && !isActive) return reply.code(400).send({ error: 'CANNOT_DEACTIVATE_SELF' });
      return auth.setActive(req.staff.branchId, id, isActive);
    },
  );

  app.post('/products', { preHandler: guard('products.manage'), schema: { body: productBody } }, async (req, reply) =>
    reply.code(201).send(await products.createProduct(req.staff.branchId, req.body as never)),
  );

  app.get(
    '/products',
    {
      preHandler: guard('products.view'),
      schema: {
        querystring: {
          type: 'object',
          properties: { search: { type: 'string' }, status: { type: 'string', enum: STATUSES } },
        },
      },
    },
    async (req) => {
      const q = req.query as { search?: string; status?: 'OK' | 'LOW' | 'OUT' };
      const list = await products.listProducts(req.staff.branchId, {
        ...(q.search !== undefined && { search: q.search }),
        ...(q.status !== undefined && { status: q.status }),
      });
      return list.map((p) => productForRole(p, req.staff.role));
    },
  );

  app.get('/products/:id', { preHandler: guard('products.view') }, async (req) =>
    productForRole(await products.getProduct(req.staff.branchId, (req.params as { id: string }).id), req.staff.role),
  );

  app.put(
    '/products/:id/image',
    {
      preHandler: guard('products.manage'),
      bodyLimit: 600 * 1024,
      schema: { body: { type: 'object', required: ['mime', 'data'], properties: { mime: { type: 'string' }, data: { type: 'string' } } } },
    },
    async (req) => {
      const body = req.body as { mime: string; data: string };
      return products.setImage(req.staff.branchId, (req.params as { id: string }).id, body.mime, body.data);
    },
  );

  /** Open to everyone: pictures are not secret, and the customer app shows them too. The `?v=` in the address makes a new picture a new address. */
  app.get('/products/:id/image', async (req, reply) => {
    const image = await products.getImage((req.params as { id: string }).id);
    return reply
      .header('content-type', image.mime)
      .header('cache-control', 'public, max-age=31536000, immutable')
      .header('x-content-type-options', 'nosniff')
      .send(image.data);
  });

  app.patch(
    '/products/:id',
    {
      preHandler: guard('products.manage'),
      schema: { body: { type: 'object', properties: { name: { type: 'string' }, barcode: { type: 'string' } } } },
    },
    async (req) => products.updateDetails(req.staff.branchId, (req.params as { id: string }).id, req.body as { name?: string; barcode?: string }),
  );

  app.patch(
    '/products/:id/prices',
    {
      preHandler: guard('products.manage'),
      schema: { body: { type: 'object', properties: { costPrice: { type: 'number' }, salePrice: { type: 'number' } } } },
    },
    async (req) =>
      products.updatePrices(req.staff.branchId, (req.params as { id: string }).id, req.body as { costPrice?: number; salePrice?: number }, req.staff.id),
  );

  app.put(
    '/products/:id/purchase-limit',
    {
      preHandler: guard('products.manage'),
      schema: {
        body: {
          type: 'object',
          required: ['quantity', 'period'],
          properties: { quantity: { type: 'number' }, period: { type: 'string' } },
        },
      },
    },
    async (req) =>
      products.setPurchaseLimit(req.staff.branchId, (req.params as { id: string }).id, req.body as { quantity: number; period: 'PER_ORDER' | 'PER_DAY' }),
  );

  app.delete('/products/:id/purchase-limit', { preHandler: guard('products.manage') }, async (req) =>
    products.setPurchaseLimit(req.staff.branchId, (req.params as { id: string }).id, null),
  );

  app.get('/products/:id/price-history', { preHandler: guard('products.manage') }, async (req) =>
    products.priceHistory(req.staff.branchId, (req.params as { id: string }).id),
  );

  app.post(
    '/products/:id/stock-in',
    {
      preHandler: guard('stock.adjust'),
      schema: { body: { type: 'object', required: ['quantity'], properties: { quantity: { type: 'number' } } } },
    },
    async (req) =>
      products.receiveStock(req.staff.branchId, (req.params as { id: string }).id, (req.body as { quantity: number }).quantity),
  );

  app.post(
    '/products/:id/stock-out',
    {
      preHandler: guard('stock.adjust'),
      schema: {
        body: {
          type: 'object',
          required: ['quantity', 'reason'],
          properties: { quantity: { type: 'number' }, reason: { type: 'string', enum: REASONS } },
        },
      },
    },
    async (req) => {
      const body = req.body as { quantity: number; reason: StockReason };
      return products.removeStock(req.staff.branchId, (req.params as { id: string }).id, body.quantity, body.reason);
    },
  );

  app.get('/products/:id/stock-history', { preHandler: guard('products.view') }, async (req) =>
    products.stockHistory(req.staff.branchId, (req.params as { id: string }).id),
  );

  app.post('/customers', {
    preHandler: guard('sales.create'),
    schema: {
      body: {
        type: 'object',
        required: ['name', 'phone'],
        properties: { name: { type: 'string' }, phone: { type: 'string' }, creditLimit: { type: 'number' } },
      },
    },
  }, async (req, reply) => reply.code(201).send(await customers.createCustomer(req.staff.branchId, req.body as never)));

  app.get('/customers', { preHandler: guard('sales.create') }, async (req) =>
    customers.listCustomers(req.staff.branchId, { ...((req.query as { search?: string }).search !== undefined && { search: (req.query as { search: string }).search }) }),
  );

  app.get('/customers/:id', { preHandler: guard('sales.create') }, async (req) =>
    customers.getCustomer(req.staff.branchId, (req.params as { id: string }).id),
  );

  app.get('/customers/:id/ledger', { preHandler: guard('sales.create') }, async (req) =>
    customers.ledger(req.staff.branchId, (req.params as { id: string }).id),
  );

  app.post('/customers/:id/payments', {
    preHandler: guard('sales.create'),
    schema: { body: customerPaymentBody },
  }, async (req) => {
    const body = req.body as { amount: number; method: (typeof PAYMENT_METHODS)[number]; clientId?: string };
    return customers.receivePayment(req.staff.branchId, (req.params as { id: string }).id, body.amount, body.method, body.clientId);
  });

  app.post('/sales', { preHandler: guard('sales.create'), schema: { body: saleBody } }, async (req, reply) => {
    const { sale, created } = await sales.createSale(req.staff, req.body as SaleInput);
    return reply.code(created ? 201 : 200).send(viewSale(sale, req.staff.role));
  });

  app.get('/sales', { preHandler: guard('sales.create') }, async (req) => {
    const q = req.query as { limit?: string; search?: string };
    const limit = q.limit === undefined ? 50 : /^[0-9]+$/.test(q.limit) ? Number(q.limit) : 0;
    if (limit < 1 || limit > 200) throw new SaleError('VALIDATION_FAILED', ['LIMIT_INVALID']);
    return (await sales.listSales(req.staff.branchId, { limit, ...(q.search !== undefined && { search: q.search }) })).map((s) => viewSale(s, req.staff.role));
  });

  app.get('/sales/:id', { preHandler: guard('sales.create') }, async (req) =>
    viewSale(await sales.getSale(req.staff.branchId, (req.params as { id: string }).id), req.staff.role),
  );

  app.post('/sales/:id/returns', { preHandler: guard('sales.refund'), schema: { body: returnBody } }, async (req, reply) => {
    const { ret, created } = await returns.createReturn(req.staff, (req.params as { id: string }).id, req.body as ReturnInput);
    return reply.code(created ? 201 : 200).send(ret);
  });

  app.get('/sales/:id/returns', { preHandler: guard('sales.refund') }, async (req) =>
    returns.listReturns(req.staff.branchId, (req.params as { id: string }).id),
  );

  app.post('/suppliers', {
    preHandler: guard('purchases.manage'),
    schema: { body: { type: 'object', required: ['name'], properties: { name: { type: 'string' }, phone: { type: 'string' }, address: { type: 'string' } } } },
  }, async (req, reply) => reply.code(201).send(await purchasing.createSupplier(req.staff.branchId, req.body as never)));

  app.get('/suppliers', { preHandler: guard('purchases.manage') }, async (req) =>
    purchasing.listSuppliers(req.staff.branchId, { ...((req.query as { search?: string }).search !== undefined && { search: (req.query as { search: string }).search }) }),
  );

  app.get('/suppliers/:id', { preHandler: guard('purchases.manage') }, async (req) =>
    purchasing.getSupplier(req.staff.branchId, (req.params as { id: string }).id),
  );

  app.get('/suppliers/:id/ledger', { preHandler: guard('purchases.manage') }, async (req) =>
    purchasing.ledger(req.staff.branchId, (req.params as { id: string }).id),
  );

  app.post('/suppliers/:id/payments', {
    preHandler: guard('purchases.manage'),
    schema: {
      body: {
        type: 'object',
        required: ['amount', 'method'],
        properties: { amount: { type: 'number' }, method: { type: 'string' }, note: { type: 'string' } },
      },
    },
  }, async (req) => purchasing.paySupplier(req.staff.branchId, (req.params as { id: string }).id, req.body as never));

  app.post('/purchases', { preHandler: guard('purchases.manage'), schema: { body: purchaseBody } }, async (req, reply) => {
    const { purchase, created } = await purchasing.createPurchase(req.staff, req.body as PurchaseInput);
    return reply.code(created ? 201 : 200).send(purchase);
  });

  app.get('/purchases', { preHandler: guard('purchases.manage') }, async (req) =>
    purchasing.listPurchases(req.staff.branchId, { ...((req.query as { supplierId?: string }).supplierId !== undefined && { supplierId: (req.query as { supplierId: string }).supplierId }) }),
  );

  app.get('/purchases/:id', { preHandler: guard('purchases.manage') }, async (req) =>
    purchasing.getPurchase(req.staff.branchId, (req.params as { id: string }).id),
  );

  app.post('/purchases/:id/returns', { preHandler: guard('purchases.manage'), schema: { body: purchaseReturnBody } }, async (req, reply) => {
    const { ret, created } = await purchasing.createPurchaseReturn(req.staff, (req.params as { id: string }).id, req.body as PurchaseReturnInput);
    return reply.code(created ? 201 : 200).send(ret);
  });

  app.get('/purchases/:id/returns', { preHandler: guard('purchases.manage') }, async (req) =>
    purchasing.listPurchaseReturns(req.staff.branchId, (req.params as { id: string }).id),
  );

  app.post('/cashbook/entries', { preHandler: guard('cashbook.manage'), schema: { body: cashEntryBody } }, async (req, reply) => {
    const { entry, created } = await cashbook.addEntry(req.staff, req.body as CashEntryInput);
    return reply.code(created ? 201 : 200).send(entry);
  });

  app.get('/cashbook/entries', { preHandler: guard('cashbook.manage') }, async (req) =>
    cashbook.listEntries(req.staff.branchId, (req.query as { date?: string }).date),
  );

  app.get('/cashbook/summary', { preHandler: guard('cashbook.manage') }, async (req) =>
    cashbook.daySummary(req.staff.branchId, (req.query as { date?: string }).date),
  );

  app.post('/cashbook/closings', { preHandler: guard('cashbook.manage'), schema: { body: cashClosingBody } }, async (req, reply) => {
    const { closing, created } = await cashbook.closeDay(req.staff, req.body as CashClosingInput);
    return reply.code(created ? 201 : 200).send(closing);
  });

  app.get('/cashbook/closings', { preHandler: guard('cashbook.manage') }, async (req) => cashbook.listClosings(req.staff.branchId));

  const queryOf = (req: { query: unknown }): Record<string, string | undefined> => req.query as Record<string, string | undefined>;
  const rangeOf = (q: Record<string, string | undefined>) => ({ ...(q.from !== undefined && { from: q.from }), ...(q.to !== undefined && { to: q.to }) });

  app.get('/reports/sales', { preHandler: guard('reports.view') }, async (req) => reports.salesReport(req.staff.branchId, rangeOf(queryOf(req))));

  app.get('/reports/top-products', { preHandler: guard('reports.view') }, async (req) => {
    const q = queryOf(req);
    return reports.topProducts(req.staff.branchId, { ...rangeOf(q), ...(q.by !== undefined && { by: q.by }), ...(q.limit !== undefined && { limit: Number(q.limit) }) });
  });

  app.get('/reports/stock-value', { preHandler: guard('reports.view') }, async (req) => reports.stockValue(req.staff.branchId));
  app.get('/reports/udhaar', { preHandler: guard('reports.view') }, async (req) => reports.udhaar(req.staff.branchId));
  app.get('/reports/payables', { preHandler: guard('reports.view') }, async (req) => reports.payables(req.staff.branchId));
  app.get('/reports/activity-log', { preHandler: guard('reports.view') }, async (req) => reports.activityLog(req.staff.branchId, rangeOf(queryOf(req))));

  app.post(
    '/sync/push',
    { preHandler: guard('sales.create'), bodyLimit: 5 * 1024 * 1024, schema: { body: { type: 'object', required: ['ops'], properties: { ops: { type: 'array' } } } } },
    async (req) => sync.push(req.staff, (req.body as { ops: unknown[] }).ops),
  );

  app.get(
    '/sync/pull',
    { preHandler: guard('sales.create'), schema: { querystring: { type: 'object', properties: { since: { type: 'string' } } } } },
    async (req) => sync.pull(req.staff.branchId, (req.query as { since?: string }).since, req.staff.role),
  );

  app.get('/settings/loyalty', { preHandler: guard() }, async (req) => settings.getLoyalty(req.staff.branchId));

  app.put('/settings/loyalty', {
    preHandler: guard('settings.manage'),
    schema: {
      body: {
        type: 'object',
        required: ['enabled', 'mode', 'minBillAmount', 'unitAmount', 'pointsPerUnit', 'redeemValuePerPoint'],
        properties: {
          enabled: { type: 'boolean' },
          mode: { type: 'string' },
          minBillAmount: { type: 'number' },
          unitAmount: { type: 'number' },
          pointsPerUnit: { type: 'number' },
          redeemValuePerPoint: { type: 'number' },
        },
      },
    },
  }, async (req) => settings.setLoyalty(req.staff.branchId, req.body as never));

  // ---------------------------------------------------------------- customer app: self-service login
  app.post('/customer-auth/register', { schema: { body: customerRegisterBody } }, async (req, reply) => {
    const body = req.body as { branchId: string; name: string; phone: string; password: string };
    const account = await customerAuth.register(body.branchId, body);
    const token = app.jwt.sign({ sub: account.id });
    return reply.code(201).send({ token, account });
  });

  app.post('/customer-auth/login', { schema: { body: customerLoginBody } }, async (req) => {
    const body = req.body as { phone: string; password: string };
    const account = await customerAuth.login(body.phone, body.password);
    const token = app.jwt.sign({ sub: account.id });
    return { token, account };
  });

  app.get('/customer-auth/me', { preHandler: customerGuard }, async (req) => req.customer);

  /** The customer app calls this once it has an Expo push token (after login / on app start), so
   * staff accepting/readying/completing/rejecting this customer's orders can reach their phone. */
  app.post('/customer/push-token', { preHandler: customerGuard, schema: { body: pushTokenBody } }, async (req, reply) => {
    const body = req.body as { token: string; platform: PushPlatform };
    await push.registerToken(req.customer.branchId, req.customer.customerId, body.token, body.platform, now);
    return reply.code(204).send();
  });

  // ---------------------------------------------------------------- customer app: catalog (read-only, no cost/profit, no exact stock count)
  app.get(
    '/catalog',
    {
      preHandler: customerGuard,
      schema: { querystring: { type: 'object', properties: { search: { type: 'string' }, status: { type: 'string', enum: STATUSES } } } },
    },
    async (req) => {
      const q = req.query as { search?: string; status?: 'OK' | 'LOW' | 'OUT' };
      const list = await products.listProducts(req.customer.branchId, {
        ...(q.search !== undefined && { search: q.search }),
        ...(q.status !== undefined && { status: q.status }),
      });
      return list.map(productForCustomer);
    },
  );

  app.get('/catalog/:id', { preHandler: customerGuard }, async (req) =>
    productForCustomer(await products.getProduct(req.customer.branchId, (req.params as { id: string }).id)),
  );

  // ---------------------------------------------------------------- customer app: placing & tracking orders
  app.post('/orders', { preHandler: customerGuard, schema: { body: orderBody } }, async (req, reply) => {
    const { order, created } = await orders.placeOrder(req.customer.branchId, req.customer.customerId, req.body as OrderInput);
    return reply.code(created ? 201 : 200).send(order);
  });

  app.get('/orders', { preHandler: customerGuard }, async (req) => orders.listMyOrders(req.customer.branchId, req.customer.customerId));

  app.get('/orders/:id', { preHandler: customerGuard }, async (req) =>
    orders.getOrder(req.customer.branchId, (req.params as { id: string }).id, req.customer.customerId),
  );

  /** A customer may only cancel — never accept/ready/complete their own order; ownership is checked by scoping getOrder first. */
  app.post('/orders/:id/cancel', { preHandler: customerGuard }, async (req) => {
    const id = (req.params as { id: string }).id;
    await orders.getOrder(req.customer.branchId, id, req.customer.customerId);
    return orders.setStatus(req.customer.branchId, id, 'CANCELLED');
  });

  // ---------------------------------------------------------------- staff: working the online-order queue
  app.get(
    '/staff/orders',
    { preHandler: guard('orders.manage'), schema: { querystring: { type: 'object', properties: { status: { type: 'string', enum: ORDER_STATUSES } } } } },
    async (req) => orders.listOrders(req.staff.branchId, (req.query as { status?: OrderStatus }).status),
  );

  app.get('/staff/orders/:id', { preHandler: guard('orders.manage') }, async (req) =>
    orders.getOrder(req.staff.branchId, (req.params as { id: string }).id),
  );

  app.patch(
    '/staff/orders/:id/status',
    {
      preHandler: guard('orders.manage'),
      schema: { body: { type: 'object', required: ['status'], properties: { status: { type: 'string', enum: ORDER_STATUSES_VIA_STATUS_ROUTE } } } },
    },
    async (req) => orders.setStatus(req.staff.branchId, (req.params as { id: string }).id, (req.body as { status: OrderStatus }).status),
  );

  /** Marks a READY order handed over/paid-for: deducts stock and generates a real receipt, in one
   * transaction with the status change -- see OrderService.complete(). */
  app.post(
    '/staff/orders/:id/complete',
    { preHandler: guard('orders.manage'), schema: { body: orderCompleteBody } },
    async (req) => {
      const body = req.body as { payments: SaleInput['payments']; creditAmount?: number };
      return orders.complete(req.staff.branchId, req.staff, (req.params as { id: string }).id, body);
    },
  );

  return app;
}
