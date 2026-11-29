import { VaultClient } from '../latchkey/client.mjs';
import { encode, random } from '../latchkey/crypto/envelope.mjs';
import { TypedItems } from '../latchkey/items/client.mjs';
import { createItem } from '../latchkey/items/types.mjs';
import { createAttachment } from '../latchkey/items/attachments.mjs';
import { ProjectClient } from '../latchkey/projects/client.mjs';
import { LifecycleClient } from '../latchkey/lifecycle/client.mjs';
import { OrganizationClient } from '../latchkey/collections/client.mjs';
import { RecoveryClient } from '../latchkey/recovery/client.mjs';
import { seedActivity, seedIncomingShare } from './activity.mjs';

const day = 86400000;
const date = (now, days) => new Date(now.getTime() + days * day).toISOString().slice(0, 10);
const samplePassword = () => `Demo-${encode(random()).slice(0, 20)}`;

async function enroll({ origin, cookie, fetcher }, work) {
 const client = new VaultClient(origin, { cookie, fetcher });
 const password = samplePassword();
 try {
  const { profile } = await client.register(password);
  await client.unlock(profile, password);
  await work(client);
  return { profile, password };
 } finally {
  client.lock();
 }
}

export function seedSample(withSession, db, now) {
 return withSession('owner', session => enroll(session, async owner => {
  const sample = await populate(owner, now);
  await withSession('member', memberSession => enroll(memberSession, async member => {
   await seedIncomingShare(owner, member, now);
   await withSession('custodian', custodianSession => enroll(custodianSession, custodian => new RecoveryClient(owner).setScopes(
    custodian.profile.account, [{ account: member.profile.account, generation: member.profile.generation, domain: 'company-account' }], { confirmed: true },
   )));
   await seedActivity(owner, member, sample, db, now);
  }));
 }));
}

async function populate(client, now) {
 const { vault } = await client.createVault();
 await client.put(vault, { schema: 'latchkey/vault-meta/v1', title: 'Harbor & Pine Workshop' });
 const items = new TypedItems(client, { now: () => now.getTime() });
 const store = 'https://store.harborandpine.example';
 const storefront = createItem('login', {
  title: 'Storefront admin', labels: ['Retail'], tags: ['launch'], favorite: true,
  values: { username: 'shop-ops@harborandpine.example', password: samplePassword() },
  urls: [{ match: 'exact-host', url: store }],
 });
 const { object: storeLogin } = await items.save(vault, storefront);
 await items.save(vault, { ...storefront, fields: storefront.fields.map(field => field.id === 'password' ? { ...field, value: samplePassword() } : field) }, storeLogin);
 const { object: catalogue } = await items.save(vault, createItem('api-credential', {
  title: 'Catalogue preview API', labels: ['Engineering'], tags: ['launch'],
  values: { username: 'catalogue-preview', token: `demo-${encode(random())}`, endpoint: 'https://catalogue.harborandpine.example/api' },
 }));
 const { object: dispatch } = await items.save(vault, createItem('login', {
  title: 'Dispatch console', labels: ['Operations'], tags: ['shipping'],
  values: { username: 'dispatch@harborandpine.example', password: 'dispatch2024' },
  fields: [{ id: 'passwordChangedAt', label: 'Password changed at', type: 'date', secret: false, value: date(now, -180) }],
 }));
 await items.save(vault, createItem('wifi', {
  title: 'Workshop guest Wi-Fi', labels: ['Workshop'],
  values: { ssid: 'Harbor & Pine Guest', security: 'WPA3', password: samplePassword() },
 }));
 const checklist = 'Release checklist\n1. Review the spring range on staging.\n2. Confirm dispatch windows before publishing.\n3. Ask the shop lead to check the first order in the morning.\n';
 const { object: handover } = await items.save(vault, createItem('document', {
  title: 'Storefront launch checklist', labels: ['Retail'], tags: ['launch'],
  values: { description: 'Handover for the shop lead and dispatch team.', expiry: date(now, 21) },
  attachments: [await createAttachment('storefront-launch.txt', new TextEncoder().encode(checklist), 'text/plain')],
 }));
 const { object: weekend } = await items.save(vault, createItem('secure-note', {
  title: 'Weekend dispatch handover', labels: ['Operations'], tags: ['shipping'],
  values: { note: 'Check the Saturday pickup window before printing labels. The dispatch lead owns any hold requests.' },
 }));
 const { object: archived } = await items.save(vault, createItem('secure-note', {
  title: 'Winter dispatch handover', labels: ['Operations'], tags: ['shipping'],
  values: { note: 'Archived after the spring pickup schedule replaced the holiday schedule.' },
 }));
 await new LifecycleClient(client).change(vault, archived, 'archived', { confirmed: true });
 const organize = new OrganizationClient(client);
 await organize.collection(vault, { name: 'Storefront launch', items: [storeLogin, catalogue, handover] });
 await organize.collection(vault, { name: 'Dispatch desk', items: [dispatch, weekend] });
 await organize.saveFilter(vault, { name: 'Starred launch items', criteria: { tag: 'launch', favorite: true } });
 await items.saveTemplate(vault, { name: 'Vendor portal', fields: [
  { id: 'vendor', label: 'Vendor', type: 'text', secret: false, required: true },
  { id: 'support', label: 'Support address', type: 'email', secret: false },
 ] });

 const projects = new ProjectClient(client);
 const { project } = await projects.create({ name: 'Spring storefront launch', vault });
 const staging = await projects.createEnvironment(project, { name: 'Staging' });
 const production = await projects.createEnvironment(project, { name: 'Production' });
 await projects.set(staging.environment, 'CATALOGUE_PREVIEW_TOKEN', `demo-${encode(random())}`);
 await projects.set(production.environment, 'CATALOGUE_ENDPOINT', 'https://catalogue.harborandpine.example/api');
 return { vault, catalogue, handover };
}
