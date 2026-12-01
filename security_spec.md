# Security Specification — SunMedX Connect Firestore Rules

## 1. Data Invariants
1. **User Profiles (`/users/{userId}`)**: Users can only read/write their own profile (`request.auth.uid == userId`), must have `email_verified == true`, cannot self-assign `role: 'admin'`, and cannot escalate `role` on update.
2. **Admin Grants (`/admins/{adminUid}`)**: Only verified admins (`gml87518@gmail.com` or existing `/admins/{uid}` docs) can read or mutate admin grants.
3. **Tenants (`/tenants/{tenantId}`)**: Only admins can register, update, or delete tenants; tenant owners can only read/list their own tenant workspace (`resource.data.ownerUid == request.auth.uid`). Raw API keys are never persisted in Firestore (only `keyPreview` and SHA-256 `keyHash`).
4. **Templates (`/templates/{templateId}`)**: Templates must reference an existing parent tenant owned by the caller (unless admin), enforce `ownerUid == request.auth.uid`, and lock `tenantId`, `ownerUid`, and `createdAt` as immutable.
5. **Connect Logs (`/connect_logs/{messageId}`)**: Logs contain recipient PII (`to`) so reads/lists are restricted to admins or `resource.data.ownerUid == request.auth.uid`. Terminal statuses (`delivered`, `failed`) are locked against non-admin mutations.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unverified Admin Email Spoof**: Auth token with `email: "gml87518@gmail.com"` and `email_verified: false` reading `/tenants/t1` -> **PERMISSION_DENIED**.
2. **Self-Assigned Admin Role on Signup**: Creating `/users/u1` with `role: "admin"` by non-admin user -> **PERMISSION_DENIED**.
3. **Privilege Escalation on Profile Update**: Updating `/users/u1` with `role: "admin"` -> **PERMISSION_DENIED**.
4. **Shadow Field Injection on Tenant Create**: Creating `/tenants/t1` with extra field `isSuperAdmin: true` -> **PERMISSION_DENIED**.
5. **ID Poisoning on Template Create**: Creating `/templates/../../badId` or 500-char doc ID -> **PERMISSION_DENIED**.
6. **Orphaned Template Create**: Creating `/templates/tmpl_1` referencing nonexistent `tenantId: "fake_tenant"` -> **PERMISSION_DENIED**.
7. **Cross-Tenant Template Ownership Spoof**: Creating `/templates/tmpl_1` with `ownerUid: "victim_uid"` while signed in as `attacker_uid` -> **PERMISSION_DENIED**.
8. **Blanket List Scrape on Logs**: Calling `list` on `/connect_logs` without `where("ownerUid", "==", uid)` as non-admin -> **PERMISSION_DENIED**.
9. **Cross-User PII Read on Logs**: Reading `/connect_logs/msg_1` where `ownerUid != request.auth.uid` -> **PERMISSION_DENIED**.
10. **Terminal State Overwrite on Logs**: Updating `/connect_logs/msg_1` when `status == "delivered"` -> **PERMISSION_DENIED**.
11. **Oversized Array Injection on Template**: Creating `/templates/tmpl_1` with 25 items in `variables` array (`> 20`) -> **PERMISSION_DENIED**.
12. **Client-Forged Timestamp**: Creating `/tenants/t1` with `createdAt` != `request.time` -> **PERMISSION_DENIED**.
