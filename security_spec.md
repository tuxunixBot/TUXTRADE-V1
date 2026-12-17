# TuxTrade Firestore Security Specification (Phase 0 TDD)

## 1. Data Invariants
1. **Identity Isolation**: Every user document (`/users/{userId}`) and subcollection record (`challenges`, `records`, `vault`, `settings`) is strictly private to `request.auth.uid == userId` with verified email (`request.auth.token.email_verified == true` for writes). No cross-user reads or writes are allowed.
2. **Master Gate**: Every subcollection document (`challenges`, `records`, `vault`, `settings`) requires the parent `/users/{userId}` document to exist (`exists(/databases/$(database)/documents/users/$(userId))`).
3. **Immutable Ownership & Creation Time**: `ownerId` (or `uid` on `/users/{userId}`), `id`, and `createdAt` can never be mutated on update (`incoming().ownerId == existing().ownerId`, `incoming().createdAt == existing().createdAt`).
4. **Temporal Integrity**: `createdAt` on create and `updatedAt` on create/update must equal `request.time` (server timestamps only).
5. **Terminal State Locking**: Once a `Challenge` reaches `status == 'FAILED'`, or `ChallengeRecord` is written, updates to terminal outcomes or immutable records are rejected (`existing().status != 'FAILED'`).
6. **Strict Schema & Bounds (Anti-Shadow / Anti-DoW)**: Every string has explicit `.size()` bounds, IDs match `^[a-zA-Z0-9_\\-]+$`, maps (`strategyParams`, `executionSettings`, `indicators`) validate allowed keys/types/sizes, and `hasAll` + `hasOnly` + `affectedKeys().hasOnly(...)` block arbitrary extra/ghost fields.
7. **No Blanket List / No PII Exposure**: Zero PII (`email`, `phone`, `address`) is stored in Firestore docs, and every `allow list` explicitly checks `resource.data.ownerId == request.auth.uid` (no `allow list` on `/users`).

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Unauthenticated Read/Write**: `get /users/u1/challenges/c1` with `auth == null`.
2. **Cross-User Read**: `get /users/u1/vault/v1` authenticated as `u2`.
3. **Spoofed Owner on Create**: `create /users/u1/challenges/c1` as `u1` with `{ ownerId: "u2", ... }`.
4. **Unverified Email Write**: `create /users/u1/challenges/c1` as `u1` where `email_verified == false`.
5. **Orphan Subcollection Write (No Master User Doc)**: `create /users/u1/vault/v1` before `/users/u1` exists.
6. **Shadow / Ghost Field Injection**: `create /users/u1` with `{ ..., isAdmin: true }` or `role: "admin"`.
7. **Path ID Poisoning**: `create /users/u1/challenges/bad$id_with_1500_chars` (fails `isValidId`).
8. **Client-Spoofed Timestamp**: `create /users/u1/records/r1` with `createdAt: "2026-01-01T00:00:00Z"` instead of `request.time`.
9. **Terminal Challenge Resurrection**: `update /users/u1/challenges/c1` where `existing().status == 'FAILED'` trying to set `status: 'ACTIVE'`.
10. **Challenge Record Mutation**: `update /users/u1/records/r1` (records are immutable after creation).
11. **Oversized String / Value Poisoning**: `update /users/u1/vault/v1` setting `name` to a 500-char string or `netPnlDollars: "NaN"`.
12. **Blanket User Listing**: `list /users` or `list /users/u1/challenges` queried without owner ownership (`resource.data.ownerId == request.auth.uid`).
