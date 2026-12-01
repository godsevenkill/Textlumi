# Security Specification — Role-Free Real-Time Team Chat (Firestore)

## 1. Data Invariants
1. **Default-Deny Catch-All**: All unspecified Firestore paths deny read and write by default.
2. **Room Scoping**: Only the designated shared room (`roomId == 'public-room'`) is accessible; no arbitrary room creation or cross-room scraping is permitted.
3. **Path Variable Hardening**: Every single-document operation validates `isValidId()` (`^[a-zA-Z0-9_\-]+$`, length 1–128) on `roomId`, `memberId`, `messageId`, and `activityId`.
4. **Strict Schema & No Shadow Fields**: Every `create` and `update` enforces `keys().hasAll(...)`, `keys().hasOnly(...)`, exact field types, strict `.size()` bounds on all strings/arrays (e.g., `name <= 28`, `content <= 2000`, `customBannedWords.size() <= 50`), and `affectedKeys().hasOnly(...)` on every update branch.
5. **Temporal & Immutability Integrity**: All `createdAt`, `joinedAt`, `lastSeenAt`, and `updatedAt` timestamps must equal `request.time`. `roomId`, `clientId`, `createdAt`, and `joinedAt` are immutable after creation.
6. **Zero PII**: No emails, phone numbers, addresses, or credentials are stored in Firestore. Only display names, avatar colors, message text, and timestamps exist.
7. **Secure List Queries**: `allow list` rules explicitly enforce `resource.data.roomId == roomId && roomId == 'public-room'` with zero `get()`/`exists()` calls inside `allow list`.

## 2. Adversarial Test Payloads ("Dirty Dozen")
1. **Shadow Field on Message Create**: `{ ..., isAdmin: true }` -> `PERMISSION_DENIED` (`keys().hasOnly` rejects ghost key).
2. **Oversized Message Content**: `{ ..., content: "<2001 chars>" }` -> `PERMISSION_DENIED` (`content.size() <= 2000`).
3. **Spoofed Past/Future Timestamp**: `{ ..., createdAt: Timestamp(2020-01-01) }` -> `PERMISSION_DENIED` (`createdAt == request.time`).
4. **Invalid Room ID Traversal**: Write to `/rooms/other-room/messages/m1` -> `PERMISSION_DENIED` (`roomId == 'public-room'`).
5. **Path ID Poisoning**: Write to `/rooms/public-room/messages/bad$id` -> `PERMISSION_DENIED` (`isValidId` regex fails).
6. **Unbounded Banned Words List**: Update `/rooms/public-room` with `customBannedWords` of 51 items -> `PERMISSION_DENIED` (`size() <= 50`).
7. **Array Type Poisoning**: Update `customBannedWords` with `[123]` -> `PERMISSION_DENIED` (`customBannedWords[0] is string`).
8. **Member ClientId Mismatch**: Create `/rooms/public-room/members/abc` with `clientId: "xyz"` -> `PERMISSION_DENIED` (`clientId == memberId`).
9. **Immutable Room Config Mutation**: Update `/rooms/public-room` attempting to alter `maxUsers` from `40` to `999` -> `PERMISSION_DENIED` (`affectedKeys().hasOnly(['profanityMode', 'customBannedWords', 'updatedAt'])` and `maxUsers == 40`).
10. **Message Edit Tampering**: Update existing `/rooms/public-room/messages/m1` -> `PERMISSION_DENIED` (`allow update: if false`).
11. **Activity Log Tampering**: Update or delete `/rooms/public-room/activities/a1` -> `PERMISSION_DENIED` (`allow update, delete: if false`).
12. **Blanket Unscoped Collection List**: Query `/rooms` -> `PERMISSION_DENIED` (`allow list: if false`).
