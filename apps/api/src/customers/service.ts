import { randomUUID } from 'node:crypto';
import { UniqueViolationError, type Repos, type UnitOfWork } from '../store';
import {
  PAYMENT_METHODS,
  type CustomerRecord,
  type CustomerView,
  type LedgerEntryRecord,
  type PaymentMethod,
} from './types';

export type CustomerErrorCode =
  | 'VALIDATION_FAILED'
  | 'PHONE_TAKEN'
  | 'NOT_FOUND'
  | 'PAYMENT_INVALID'
  | 'PAYMENT_EXCEEDS_BALANCE';

export class CustomerError extends Error {
  constructor(
    public readonly code: CustomerErrorCode,
    public readonly details: string[] = [],
  ) {
    super(code);
    this.name = 'CustomerError';
  }
}

export interface NewCustomer {
  name: string;
  phone: string;
  creditLimit?: number;
}

const sum = (xs: number[]): number => xs.reduce((a, b) => a + b, 0);

export class CustomerService {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly now: () => Date,
  ) {}

  async createCustomer(branchId: string, input: NewCustomer): Promise<CustomerView> {
    const errors: string[] = [];
    if (input.name.trim().length === 0) errors.push('NAME_REQUIRED');
    if (input.phone.trim().length === 0) errors.push('PHONE_REQUIRED');
    if (input.creditLimit !== undefined && !(Number.isInteger(input.creditLimit) && input.creditLimit >= 0)) {
      errors.push('CREDIT_LIMIT_INVALID');
    }
    if (errors.length > 0) throw new CustomerError('VALIDATION_FAILED', errors);

    const phone = input.phone.trim();
    try {
      return await this.uow.run(async (r) => {
        if (await r.customers.findCustomerByPhone(branchId, phone)) throw new CustomerError('PHONE_TAKEN');
        const record: CustomerRecord = {
          id: randomUUID(),
          branchId,
          name: input.name.trim(),
          phone,
          ...(input.creditLimit !== undefined && { creditLimit: input.creditLimit }),
          createdAt: this.now().toISOString(),
        };
        await r.customers.insertCustomer(record);
        return this.view(r, record);
      });
    } catch (err) {
      if (err instanceof UniqueViolationError) throw new CustomerError('PHONE_TAKEN');
      throw err;
    }
  }

  async getCustomer(branchId: string, id: string): Promise<CustomerView> {
    return this.uow.run(async (r) => this.view(r, await this.mustFind(r, branchId, id)));
  }

  async listCustomers(branchId: string, filter: { search?: string }): Promise<CustomerView[]> {
    return this.uow.run(async (r) => {
      const search = filter.search?.trim().toLowerCase();
      const matches = (await r.customers.listCustomers(branchId)).filter(
        (c) => !search || c.name.toLowerCase().includes(search) || c.phone.includes(search),
      );
      const views = await Promise.all(matches.map((c) => this.view(r, c)));
      return views.sort((a, b) => a.name.localeCompare(b.name));
    });
  }

  /** Ledger oldest first, each row with the running balance after it. */
  async ledger(branchId: string, id: string): Promise<Array<LedgerEntryRecord & { balance: number }>> {
    return this.uow.run(async (r) => {
      await this.mustFind(r, branchId, id);
      let running = 0;
      return (await r.customers.listLedger(branchId, id)).map((e) => {
        running += e.amount;
        return { ...e, balance: running };
      });
    });
  }

  /** "Paisay lo": the customer pays back some or all of what they owe. */
  async receivePayment(branchId: string, id: string, amount: number, method: PaymentMethod, clientId?: string): Promise<CustomerView> {
    return (await this.takePayment(branchId, id, amount, method, clientId)).customer;
  }

  /**
   * Same as receivePayment, and says whether the payment was new. With a `clientId` (the phone's own id) the same payment
   * sent twice is taken once: the second time nothing is written and `created` is false.
   */
  async takePayment(
    branchId: string,
    id: string,
    amount: number,
    method: PaymentMethod,
    clientId?: string,
  ): Promise<{ customer: CustomerView; created: boolean }> {
    if (!Number.isInteger(amount) || amount <= 0 || !PAYMENT_METHODS.includes(method)) {
      throw new CustomerError('PAYMENT_INVALID');
    }
    if (clientId !== undefined && (clientId.trim().length === 0 || clientId.length > 100)) {
      throw new CustomerError('VALIDATION_FAILED', ['CLIENT_ID_INVALID']);
    }
    const attempt = () =>
      this.uow.run(async (r) => {
        // Lock the customer so two payments at once cannot both be taken from the same balance.
        const customer = await r.customers.findCustomerForUpdate(branchId, id);
        if (!customer) throw new CustomerError('NOT_FOUND');
        if (clientId !== undefined) {
          const seen = await r.customers.findLedgerByClientId(branchId, clientId);
          if (seen) return { customer: await this.view(r, customer), created: false };
        }
        const balance = sum((await r.customers.listLedger(branchId, id)).map((e) => e.amount));
        if (amount > balance) throw new CustomerError('PAYMENT_EXCEEDS_BALANCE');

        await r.customers.insertLedger({
          id: randomUUID(),
          branchId,
          customerId: id,
          type: 'PAYMENT',
          amount: -amount,
          method,
          ...(clientId !== undefined && { clientId }),
          createdAt: this.now().toISOString(),
        });
        return { customer: await this.view(r, customer), created: true };
      });
    try {
      return await attempt();
    } catch (err) {
      // Two copies of the same payment arrived at the same moment: the database let only one in, the other is a repeat.
      if (err instanceof UniqueViolationError && clientId !== undefined) return attempt();
      throw err;
    }
  }

  /** Customers by id (all of them when `ids` is not given), with udhaar balance and points. */
  async viewsOf(branchId: string, ids?: string[]): Promise<CustomerView[]> {
    return this.uow.run(async (r) => {
      const wanted = ids && new Set(ids);
      const customers = (await r.customers.listCustomers(branchId)).filter((c) => !wanted || wanted.has(c.id));
      return Promise.all(customers.map((c) => this.view(r, c)));
    });
  }

  private async mustFind(r: Repos, branchId: string, id: string): Promise<CustomerRecord> {
    const c = await r.customers.findCustomer(branchId, id);
    if (!c) throw new CustomerError('NOT_FOUND');
    return c;
  }

  private async view(r: Repos, c: CustomerRecord): Promise<CustomerView> {
    const [ledger, loyalty] = await Promise.all([r.customers.listLedger(c.branchId, c.id), r.customers.listLoyalty(c.branchId, c.id)]);
    return { ...c, udhaarBalance: sum(ledger.map((e) => e.amount)), points: sum(loyalty.map((t) => t.points)) };
  }
}
