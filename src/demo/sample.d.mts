export interface SampleCredentials {
 profile: unknown
 password: string
}

export type SampleSession = <T>(role: 'owner' | 'member' | 'custodian', work: (session: {
 origin: string
 cookie: string
 fetcher: (url: string, init: RequestInit & { headers: Record<string, string> }) => Promise<Response>
}) => Promise<T>) => Promise<T>

export function seedSample(withSession: SampleSession, db: D1Database, now: Date): Promise<SampleCredentials>
