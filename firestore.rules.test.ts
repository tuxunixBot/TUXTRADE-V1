import type { ChallengeConfig, ChallengeRecord } from './src/types/trading';

/**
 * Security Rules Verification Suite (Phase 0 / Phase 5 Spec)
 * Validates the 12 Dirty Dozen adversarial payloads against firestore.rules expectations.
 */
export interface DirtyPayloadCase {
  id: number;
  name: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  path: string;
  authUid: string | null;
  emailVerified: boolean;
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_CASES: DirtyPayloadCase[] = [
  {
    id: 1,
    name: 'Unauthenticated challenge read',
    operation: 'get',
    path: '/users/u1/challenges/c1',
    authUid: null,
    emailVerified: false,
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Cross-user vault read',
    operation: 'get',
    path: '/users/u1/vault/v1',
    authUid: 'u2',
    emailVerified: true,
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Spoofed ownerId on challenge create',
    operation: 'create',
    path: '/users/u1/challenges/c1',
    authUid: 'u1',
    emailVerified: true,
    payload: { id: 'c1', ownerId: 'u2', name: 'Spoofed' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'Unverified email write',
    operation: 'create',
    path: '/users/u1/challenges/c1',
    authUid: 'u1',
    emailVerified: false,
    payload: { id: 'c1', ownerId: 'u1', name: 'Unverified' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Orphaned vault write without parent user doc',
    operation: 'create',
    path: '/users/u1/vault/v1',
    authUid: 'u1',
    emailVerified: true,
    payload: { id: 'v1', ownerId: 'u1', name: 'Orphan' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Shadow admin field injection on user create',
    operation: 'create',
    path: '/users/u1',
    authUid: 'u1',
    emailVerified: true,
    payload: { uid: 'u1', displayName: 'Attacker', activeChallengeId: '', isAdmin: true },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Path ID poisoning with invalid characters',
    operation: 'create',
    path: '/users/u1/challenges/bad$id',
    authUid: 'u1',
    emailVerified: true,
    payload: { id: 'bad$id', ownerId: 'u1', name: 'Poison' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'Client-spoofed createdAt timestamp',
    operation: 'create',
    path: '/users/u1/records/r1',
    authUid: 'u1',
    emailVerified: true,
    payload: { id: 'r1', ownerId: 'u1', createdAt: '2026-01-01T00:00:00Z' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Terminal FAILED challenge resurrection attempt',
    operation: 'update',
    path: '/users/u1/challenges/c1',
    authUid: 'u1',
    emailVerified: true,
    payload: { status: 'ACTIVE' } satisfies Partial<ChallengeConfig>,
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Immutable ChallengeRecord tamper attempt',
    operation: 'update',
    path: '/users/u1/records/r1',
    authUid: 'u1',
    emailVerified: true,
    payload: { outcome: 'MASTER_PASSED' } satisfies Partial<ChallengeRecord>,
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Value poisoning oversized name on vault update',
    operation: 'update',
    path: '/users/u1/vault/v1',
    authUid: 'u1',
    emailVerified: true,
    payload: { name: 'A'.repeat(500) },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Blanket collection listing on /users',
    operation: 'list',
    path: '/users',
    authUid: 'u1',
    emailVerified: true,
    expected: 'PERMISSION_DENIED',
  },
];
