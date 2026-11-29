import { SharingClient } from '../latchkey/sharing/client.mjs';
import { createItem } from '../latchkey/items/types.mjs';
import { ReportsClient } from '../latchkey/reports/client.mjs';
import { EvidenceClient } from '../latchkey/evidence/client.mjs';
import { validateProviderPlan } from '../latchkey/providers/registry.mjs';
import { AutomationClient } from '../latchkey/automation/client.mjs';
import { credentialLive } from '../latchkey/automation/common.mjs';
import { machineTool } from '../latchkey/automation/mcp.mjs';
import { keypair } from '../latchkey/crypto/envelope.mjs';

const day = 86400000;

export async function seedIncomingShare(owner, member, now) {
 const { vault } = await member.createVault({ kind: 'company' });
 const { object } = await member.put(vault, createItem('secure-note', {
  title: 'Maya’s counter pickup handover',
  values: { note: 'Hold online pickup orders on the blue shelf. For the launch weekend, check the order number before handing over a package.' },
 }));
 await new SharingClient(member).grant(vault, {
  recipients: [await recipientOf(owner)], objects: [object], rights: ['read'], expiresAt: now.getTime() + 7 * day,
 });
 const sender = await member.identity();
 await owner.pinAccount(sender.account, await sender.fingerprint);
}

export async function seedActivity(owner, member, { vault, catalogue, handover }, db, now) {
 const at = now.getTime();
 const recipient = await recipientOf(member);
 const sharing = new SharingClient(owner);
 await sharing.grant(vault, { recipients: [recipient], objects: [handover], rights: ['read'], expiresAt: at + 7 * day });
 await sharing.setPolicy({ externalEnabled: true, domains: ['harborandpine.example'], defaultDays: 7, maxDays: 30 });
 await sharing.createLink(vault, handover, { recipient: 'reviewer@harborandpine.example', expiresAt: at + 3 * day, maxViews: 3 });

 await owner.call('reviews/create', {
  vault, reviewer: recipient.account, scheduleAt: at, dueAt: at + 7 * day, period: 'Spring storefront access review',
 });

 const expiry = at + 21 * day;
 await owner.put(vault, validateProviderPlan({
  schema: 'latchkey/provider-plan/v1', kind: 'postgres-role', owner: 'Maya Chen', expiry: new Date(expiry).toISOString().slice(0, 10),
  target: 2, complete: true, quota: false, consumers: [{ kind: 'app', reference: 'storefront-catalogue', version: 1 }, { kind: 'ci', reference: 'catalogue-preview', version: 2 }],
 }));
 await owner.call('rules/save', { rule: null, version: 0, definition: {
  title: 'Review the catalogue preview token', kind: 'rotation', vault, targets: [{ object: catalogue, version: 1, dueAt: expiry }],
  severity: 'warning', recipients: [owner.profile.account], startAt: at + day, intervalMs: 90 * day, windowMs: 3600000, maxEffects: 1,
 } });
 const reports = new ReportsClient(owner);
 await reports.saveView(vault, 'Storefront posture and activity', 30);
 await reports.capture(vault, { confirmed: true, network: false });
 await new EvidenceClient(owner).capture(vault, true);
 await seedAgentRequest(owner, vault, catalogue, recipient.account, db);
}

async function recipientOf(client) {
 const { account, fingerprint } = await client.identity();
 return { account, fingerprint: await fingerprint };
}

async function seedAgentRequest(owner, vault, object, account, db) {
 const key = await keypair('sign');
 const expiresAt = Date.now() + 3600000;
 const issued = await new AutomationClient(owner).issueCredential({ vault, publicKey: key.publicKey, scopes: ['access:request'], expiresAt, confirmed: true });
 const credential = await db.prepare('SELECT * FROM lky_mcp_credentials WHERE id=?').bind(issued.credential).first();
 const now = Date.now();
 // The demo populates a pending request through the native writer. No external agent or Business policy is needed.
 await machineTool('mcp/requestaccess', { vault, account, objects: [object], rights: ['read'], expiresAt }, {
  db, now, credential, actor: owner.profile.account, tenant: owner.profile.tenant, device: credential.id,
  fence: `EXISTS(SELECT 1 FROM lky_mcp_credentials c WHERE c.id=? AND c.revoked_at IS NULL AND c.expires_at>? AND ${credentialLive('c')})`,
  fenceArgs: [credential.id, now],
 });
}
