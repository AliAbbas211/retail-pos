import { describe, expect, it, vi } from 'vitest';
import { fetchBranches } from '../src/lib/customer/branches';

function jsonResponse(body: unknown, status = 200): Response {
  return { ok: status >= 200 && status < 300, status, json: () => Promise.resolve(body) } as Response;
}

describe('fetchBranches', () => {
  it('returns the branch list from a successful response', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse([{ id: 'b1', name: 'Main' }]));
    await expect(fetchBranches('https://api.test', fetchImpl)).resolves.toEqual([{ id: 'b1', name: 'Main' }]);
    expect(fetchImpl).toHaveBeenCalledWith('https://api.test/branches');
  });

  it('strips a trailing slash from the base URL before appending the path', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse([]));
    await fetchBranches('https://api.test/', fetchImpl);
    expect(fetchImpl).toHaveBeenCalledWith('https://api.test/branches');
  });

  it('throws when the response is not ok', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({ error: 'INTERNAL_ERROR' }, 500));
    await expect(fetchBranches('https://api.test', fetchImpl)).rejects.toThrow('BRANCHES_FETCH_FAILED');
  });

  it('throws when the response body is not an array', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(jsonResponse({ oops: true }));
    await expect(fetchBranches('https://api.test', fetchImpl)).rejects.toThrow('BRANCHES_FETCH_FAILED');
  });
});
