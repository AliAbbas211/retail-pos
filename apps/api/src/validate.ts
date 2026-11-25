/**
 * Checks a value against a small JSON-Schema-like object (type, required, properties, enum, items), the same
 * subset the HTTP routes use. Returns null when fine, else a short message. Used by sync push, whose payloads
 * do not pass through the HTTP schema check.
 */
export function checkSchema(value: unknown, schema: Record<string, any>, path = 'payload'): string | null {
  const type = schema.type as string | undefined;
  if (type === 'object') {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return `${path} must be an object`;
    const obj = value as Record<string, unknown>;
    for (const key of (schema.required ?? []) as string[]) {
      if (!(key in obj) || obj[key] === undefined) return `${path} must have required property '${key}'`;
    }
    for (const [key, sub] of Object.entries((schema.properties ?? {}) as Record<string, Record<string, any>>)) {
      if (key in obj && obj[key] !== undefined) {
        const err = checkSchema(obj[key], sub, `${path}.${key}`);
        if (err) return err;
      }
    }
    return null;
  }
  if (type === 'array') {
    if (!Array.isArray(value)) return `${path} must be an array`;
    for (let i = 0; i < value.length; i++) {
      if (schema.items) {
        const err = checkSchema(value[i], schema.items, `${path}[${i}]`);
        if (err) return err;
      }
    }
    return null;
  }
  const ok =
    type === 'string' ? typeof value === 'string'
    : type === 'number' ? typeof value === 'number' && Number.isFinite(value)
    : type === 'boolean' ? typeof value === 'boolean'
    : true;
  if (!ok) return `${path} must be ${type}`;
  if (schema.enum && !(schema.enum as unknown[]).includes(value)) return `${path} must be one of ${(schema.enum as unknown[]).join(', ')}`;
  return null;
}
