import { createFileRoute } from '@tanstack/react-router';
import { createServerFn } from '@tanstack/react-start';
import { getRequest } from '@tanstack/react-start/server';
import type { Bindings } from '../auth.server';
import { demoOwnerSession } from '../demo';
import { VaultScreen } from '../latchkey/ui/vault';

const isDemoVault = createServerFn().handler(async () => Boolean(await demoOwnerSession(getRequest(), (await import('cloudflare:workers')).env as Bindings)));

export const Route = createFileRoute('/app/vault')({
 head: () => ({ meta: [{ title: 'Vault · Latchkey' }] }),
 loader: () => isDemoVault(),
 component: () => <VaultScreen demo={Route.useLoaderData()}/>,
});
