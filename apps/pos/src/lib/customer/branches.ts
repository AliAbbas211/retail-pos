/** A shop/branch the registration screen can offer the customer, instead of a raw UUID field. */
export interface BranchOption {
  id: string;
  name: string;
}

/** Public, no-auth: GET /branches, for the registration screen's shop picker. */
export async function fetchBranches(apiUrl: string, fetchImpl: typeof fetch = fetch): Promise<BranchOption[]> {
  const res = await fetchImpl(`${apiUrl.replace(/\/+$/, '')}/branches`);
  if (!res.ok) throw new Error('BRANCHES_FETCH_FAILED');
  const data = await res.json();
  if (!Array.isArray(data)) throw new Error('BRANCHES_FETCH_FAILED');
  return data as BranchOption[];
}
