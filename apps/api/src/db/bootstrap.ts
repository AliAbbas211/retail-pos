import { randomUUID } from 'node:crypto';
import type pg from 'pg';
import { AuthService } from '../auth/service';
import type { UnitOfWork } from '../store';

export class BootstrapError extends Error {
  constructor(public readonly code: 'ALREADY_SET_UP' | 'VALIDATION_FAILED') {
    super(code);
    this.name = 'BootstrapError';
  }
}

export interface FirstOwnerInput {
  branchName: string;
  name: string;
  identifier: string;
  password: string;
}

/**
 * One-time setup of a new database: creates the shop (branch) and its owner.
 * Refuses when any user already exists. Further staff are added by the owner through the app.
 */
export async function createFirstOwner(
  pool: pg.Pool,
  uow: UnitOfWork,
  input: FirstOwnerInput,
): Promise<{ branchId: string; userId: string }> {
  if (input.branchName.trim().length === 0) throw new BootstrapError('VALIDATION_FAILED');

  const { rows } = await pool.query<{ n: number }>('SELECT count(*)::int AS n FROM users');
  if (rows[0]!.n > 0) throw new BootstrapError('ALREADY_SET_UP');

  const branchId = randomUUID();
  await pool.query('INSERT INTO branches (id, name) VALUES ($1, $2)', [branchId, input.branchName.trim()]);
  try {
    const owner = await new AuthService(uow, () => new Date()).createUser(branchId, {
      name: input.name,
      identifier: input.identifier,
      password: input.password,
      role: 'OWNER',
    });
    return { branchId, userId: owner.id };
  } catch (err) {
    // Do not leave an empty shop behind when the owner details were rejected.
    await pool.query('DELETE FROM branches WHERE id = $1', [branchId]);
    throw err;
  }
}
