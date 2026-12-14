import type { User } from './types.ts';

export function describeUser(u: User): string {
  return `#${u.id} ${u.name}`;
}
