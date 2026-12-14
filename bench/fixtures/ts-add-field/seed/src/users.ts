import type { User } from './types.ts';

let nextId = 1;

export function createUser(name: string): User {
  return { id: nextId++, name };
}
