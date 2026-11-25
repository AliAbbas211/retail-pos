import { randomUUID } from 'node:crypto';
import { hashPassword, verifyPassword } from '../auth/service';
import type { CustomerRecord } from '../customers/types';
import { UniqueViolationError, type UnitOfWork } from '../store';
import type { CustomerAccountRecord, CustomerAccountView } from './types';

export type CustomerAuthErrorCode = 'VALIDATION_FAILED' | 'PHONE_TAKEN' | 'INVALID_CREDENTIALS' | 'NOT_FOUND';

export class CustomerAuthError extends Error {
  constructor(
    public readonly code: CustomerAuthErrorCode,
    public readonly details: string[] = [],
  ) {
    super(code);
    this.name = 'CustomerAuthError';
  }
}

const MIN_PASSWORD_LENGTH = 8;
const normalizePhone = (phone: string): string => phone.trim();

function toView(a: CustomerAccountRecord): CustomerAccountView {
  const { passwordHash: _h, ...view } = a;
  return view;
}

export interface NewCustomerAccount {
  name: string;
  phone: string;
  password: string;
}

/**
 * Self-service signup/login for the customer ordering app. Deliberately separate from staff
 * auth (different record, different JWT role) but links to the same `CustomerRecord` the
 * in-store cashier flow uses, so credit limit, loyalty points and order history are one person.
 */
export class CustomerAuthService {
  constructor(
    private readonly uow: UnitOfWork,
    private readonly now: () => Date,
  ) {}

  async register(branchId: string, input: NewCustomerAccount): Promise<CustomerAccountView> {
    const errors: string[] = [];
    if (input.name.trim().length === 0) errors.push('NAME_REQUIRED');
    if (normalizePhone(input.phone).length === 0) errors.push('PHONE_REQUIRED');
    if (input.password.length < MIN_PASSWORD_LENGTH) errors.push('WEAK_PASSWORD');
    if (errors.length > 0) throw new CustomerAuthError('VALIDATION_FAILED', errors);

    const phone = normalizePhone(input.phone);
    const passwordHash = await hashPassword(input.password); // slow on purpose, so done outside the database transaction

    try {
      return await this.uow.run(async (r) => {
        if (await r.customerAccounts.findByPhone(phone)) throw new CustomerAuthError('PHONE_TAKEN');

        // Reuse the branch's existing walk-in customer with this phone (credit/loyalty history already theirs)
        // instead of creating a second, disconnected customer row.
        let customer = await r.customers.findCustomerByPhone(branchId, phone);
        if (!customer) {
          customer = { id: randomUUID(), branchId, name: input.name.trim(), phone, createdAt: this.now().toISOString() } satisfies CustomerRecord;
          await r.customers.insertCustomer(customer);
        }

        const account: CustomerAccountRecord = {
          id: randomUUID(),
          branchId,
          customerId: customer.id,
          phone,
          passwordHash,
          createdAt: this.now().toISOString(),
        };
        await r.customerAccounts.insert(account);
        return toView(account);
      });
    } catch (err) {
      if (err instanceof UniqueViolationError) throw new CustomerAuthError('PHONE_TAKEN');
      throw err;
    }
  }

  async login(phone: string, password: string): Promise<CustomerAccountView> {
    const account = await this.uow.run((r) => r.customerAccounts.findByPhone(normalizePhone(phone)));
    if (!account) {
      // Still spend the hashing time so an attacker cannot tell which phone numbers are registered.
      await verifyPassword(password, 'scrypt$00$00');
      throw new CustomerAuthError('INVALID_CREDENTIALS');
    }
    if (!(await verifyPassword(password, account.passwordHash))) throw new CustomerAuthError('INVALID_CREDENTIALS');
    return toView(account);
  }

  /** Used by the token check on every request. */
  async findById(id: string): Promise<CustomerAccountView | undefined> {
    const account = await this.uow.run((r) => r.customerAccounts.findById(id));
    return account && toView(account);
  }
}
