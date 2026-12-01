/**
 * Verification specification for SunMedX Connect Firestore security rules.
 * Maps each of the 12 adversarial payloads from security_spec.md to expected PERMISSION_DENIED outcomes.
 */
export interface DirtyDozenCase {
  id: number;
  name: string;
  collection: string;
  operation: 'get' | 'list' | 'create' | 'update' | 'delete';
  expected: 'PERMISSION_DENIED';
  payload: Record<string, unknown>;
}

export const DIRTY_DOZEN_CASES: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Unverified admin email spoof',
    collection: 'tenants',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
    payload: { email: 'gml87518@gmail.com', email_verified: false },
  },
  {
    id: 2,
    name: 'Self-assigned admin role on profile creation',
    collection: 'users',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { uid: 'attacker_1', email: 'attacker@example.com', role: 'admin' },
  },
  {
    id: 3,
    name: 'Privilege escalation on profile update',
    collection: 'users',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { role: 'admin' },
  },
  {
    id: 4,
    name: 'Shadow field injection on tenant creation',
    collection: 'tenants',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { id: 't1', name: 'Test', isSuperAdmin: true },
  },
  {
    id: 5,
    name: 'ID poisoning on template path',
    collection: 'templates',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { docId: 'invalid$id!'.repeat(20) },
  },
  {
    id: 6,
    name: 'Orphaned template without valid parent tenant',
    collection: 'templates',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { id: 'tmpl_orphan', tenantId: 'nonexistent_tenant' },
  },
  {
    id: 7,
    name: 'Cross-tenant template ownership spoofing',
    collection: 'templates',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { id: 'tmpl_spoof', ownerUid: 'victim_uid' },
  },
  {
    id: 8,
    name: 'Blanket list query scrape on connect_logs',
    collection: 'connect_logs',
    operation: 'list',
    expected: 'PERMISSION_DENIED',
    payload: { query: 'unfiltered_collection_scan' },
  },
  {
    id: 9,
    name: 'Cross-user PII read on connect_logs',
    collection: 'connect_logs',
    operation: 'get',
    expected: 'PERMISSION_DENIED',
    payload: { targetOwnerUid: 'other_user_uid' },
  },
  {
    id: 10,
    name: 'Terminal state mutation on delivered log',
    collection: 'connect_logs',
    operation: 'update',
    expected: 'PERMISSION_DENIED',
    payload: { existingStatus: 'delivered', newStatus: 'sent' },
  },
  {
    id: 11,
    name: 'Unbounded array injection on template variables',
    collection: 'templates',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { variablesCount: 25 },
  },
  {
    id: 12,
    name: 'Client-forged createdAt timestamp',
    collection: 'tenants',
    operation: 'create',
    expected: 'PERMISSION_DENIED',
    payload: { createdAt: '2020-01-01T00:00:00Z' },
  },
];
