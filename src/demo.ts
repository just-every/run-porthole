import { runtimeBindings, type Bindings } from './auth.server'
import { seedTelemetry } from './demo/telemetry'
import { seedWorkspace } from './demo/workspace'

export async function seedDemo(bindings: Bindings, { ownerEmail, now }: { ownerEmail: string; now: Date }): Promise<void> {
  const env = runtimeBindings(bindings)
  await env.DB.batch([
    env.DB.prepare("UPDATE oa_operators SET display_name = 'Marcus Reed' WHERE email = ? AND role = 'owner' AND display_name = 'Owner'").bind(ownerEmail),
    env.DB.prepare("INSERT INTO oa_first_run (singleton, completed_by, completed_at) SELECT 1, id, ? FROM oa_operators WHERE email = ? AND role = 'owner' ON CONFLICT(singleton) DO NOTHING").bind(now.getTime(), ownerEmail),
  ])
  const owner = await env.DB.prepare(`SELECT o.id, m.revision, f.completed_at FROM oa_operators o
    JOIN porthole_members m ON m.operator_id=o.id JOIN oa_first_run f ON f.completed_by=o.id
    WHERE o.email=? AND o.role='owner' AND o.status='active'`).bind(ownerEmail)
    .first<{ id: string; revision: number; completed_at: number }>()
  if (!owner) throw new Error('Demo owner is unavailable')
  await seedWorkspace(env.DB, owner, owner.completed_at)
  await seedTelemetry(env, owner.id, owner.completed_at)
}
