// @vitest-environment node
import { addUser, as, denied, freshDb, type Db } from './harness'

/**
 * The shared workspace, proved against real Postgres policies rather than assumed: two authorised accounts see and
 * edit one set of data, an account that is not on the allowlist is shut out, and nobody can let themselves in.
 */
const WS = '11111111-1111-1111-1111-111111111111'
const D1 = 'bbbbbbbb-0000-0000-0000-000000000001'
const D2 = 'bbbbbbbb-0000-0000-0000-000000000002'

let db: Db, A: string, B: string, OUT: string, UNCONFIRMED: string

beforeAll(async () => {
  db = await freshDb()
  A = await addUser(db, 11, 'first@example.test')
  B = await addUser(db, 12, 'second@example.test')
  OUT = await addUser(db, 13, 'stranger@example.test')
  UNCONFIRMED = await addUser(db, 14, 'unconfirmed@example.test')
  await db.query('update auth.users set email_confirmed_at = null where id = $1', [UNCONFIRMED])
  // The migration ships no real addresses (the repository is public), so the test seeds its own allowlist —
  // which is also the exact statement used to authorise an account for real, run in the SQL editor.
  for (const e of ['first@example.test', 'second@example.test', 'unconfirmed@example.test']) {
    await db.query(`insert into public.workspace_allowlist (email, workspace_id, role) values ($1, $2, 'owner')`, [e, WS])
  }
}, 60_000)

describe('shared workspace', () => {
  it('an allowlisted account joins, and one that is not on the list does not', async () => {
    expect(await as(db, A, (q) => q<{ join_workspace: { joined: boolean; workspace: string; role: string } }>('select public.join_workspace()')))
      .toEqual([{ join_workspace: { joined: true, workspace: WS, role: 'owner' } }])
    expect(await as(db, B, (q) => q('select public.join_workspace()'))).toHaveLength(1)

    // Not on the list: the call succeeds but grants nothing, so there is no hint about who is authorised.
    const out = await as(db, OUT, (q) => q<{ join_workspace: { joined: boolean; workspace: string | null } }>('select public.join_workspace()'))
    expect(out[0].join_workspace.joined).toBe(false)
    expect(out[0].join_workspace.workspace).toBeNull()
  })

  it('refuses an allowlisted address whose email is not confirmed', async () => {
    expect(await denied(as(db, UNCONFIRMED, (q) => q('select public.join_workspace()')))).toMatch(/confirm your email/i)
  })

  it('both members see and edit the same documents', async () => {
    await as(db, A, (q) => q(`insert into public.docs (id, data, updated_at_ms) values ('${D1}', '{"title":"Shared plan"}', 1)`))
    await as(db, B, (q) => q(`insert into public.docs (id, data, updated_at_ms) values ('${D2}', '{"title":"From the other laptop"}', 1)`))

    // This is the whole point: one workspace, one set of data, whichever account signed in.
    expect(await as(db, A, (q) => q('select id from public.docs'))).toHaveLength(2)
    expect(await as(db, B, (q) => q('select id from public.docs'))).toHaveLength(2)

    await as(db, B, (q) => q(`update public.docs set data = '{"title":"Edited by the second account"}' where id = '${D1}'`))
    expect(await as(db, A, (q) => q<{ t: string }>(`select data->>'title' as t from public.docs where id = '${D1}'`)))
      .toEqual([{ t: 'Edited by the second account' }])
  })

  it('an account outside the workspace still sees nothing, and anonymous visitors see nothing', async () => {
    expect(await as(db, OUT, (q) => q('select id from public.docs'))).toHaveLength(0)
    await as(db, OUT, (q) => q(`update public.docs set data = '{"title":"hacked"}' where id = '${D1}'`))
    await as(db, OUT, (q) => q(`delete from public.docs where id = '${D2}'`))
    expect(await as(db, A, (q) => q('select id from public.docs'))).toHaveLength(2)
    expect(await as(db, null, (q) => q('select id from public.docs'))).toHaveLength(0)
  })

  it('nobody can add themselves to the allowlist or to the members table from the browser', async () => {
    expect(await denied(as(db, OUT, (q) => q(`insert into public.workspace_allowlist (email, workspace_id) values ('stranger@example.test', '${WS}')`)))).toBeTruthy()
    expect(await denied(as(db, OUT, (q) => q(`insert into public.workspace_members (workspace_id, user_id, role) values ('${WS}', '${OUT}', 'owner')`)))).toBeTruthy()
    // Not even a member may hand out membership directly; that only happens through join_workspace().
    expect(await denied(as(db, A, (q) => q(`insert into public.workspace_members (workspace_id, user_id, role) values ('${WS}', '${OUT}', 'owner')`)))).toBeTruthy()
  })

  it('members get every feature, so joining is enough to use the app', async () => {
    for (const f of ['documents', 'tasks', 'media', 'vault']) {
      expect(await as(db, A, (q) => q<{ has_feature: boolean }>('select public.has_feature($1)', [f]))).toEqual([{ has_feature: true }])
    }
    expect(await as(db, OUT, (q) => q<{ has_feature: boolean }>('select public.has_feature($1)', ['documents']))).toEqual([{ has_feature: false }])
  })
})
