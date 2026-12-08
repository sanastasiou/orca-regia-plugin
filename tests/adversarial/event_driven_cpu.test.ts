// Adversarial tests for the event-driven CPU redesign of the worker: the CLI concurrency cap
// (INSIEME_COI_SERVER), the quiet cache for zero-bot paired servers (mem.serverVuoti over
// RIPROVA_SERVER_VUOTO_MS), event-driven wakes from the local SQLite WAL files (a wake reads ONLY the
// dirty scope, soloLocale, even from rest), remote bots never skipped by a quiet local database
// (pausaRiconcilio), and panel visibility / rest (GIRO_A_RIPOSO_MS). Tests only: src/ is untouched.
import { afterEach, assert, mockHost, mountWorker, test } from 'orca/testing'
import { demoCli, demoHomes, HOME } from '../../demo/demo.mjs'
import { cartellaDatiOrca, FILE_DB_ITEM, FILE_DB_LAVORI, FILE_DB_ORCH, INSIEME_COI_SERVER, leggiCliAGiri, memoriaCli, RIPROVA_SERVER_VUOTO_MS, type Dipendenze, type Posto } from '../../src/fonti'
import { avvia, deactivate, GIRO_A_RIPOSO_MS, GIRO_CLI_MS } from '../../src/worker'

const NOW = Date.UTC(2026, 5, 10, 12, 0, 0)
const POSTO: Posto = { sistema: 'linux', ambiente: {}, risorse: '/opt/orca-app/resources' }
const DATI = cartellaDatiOrca(HOME, POSTO)
const DEMO = demoCli(NOW) as Record<string, any>
const LOCALI = DEMO['bot list'].bots as any[]
const SENZA = (a: string[]): string => a.filter((x) => x !== '--json').join(' ')
const ENVI = (a: string[]): string => { const i = a.indexOf('--environment'); return i >= 0 ? a[i + 1] : '' }
const CHIAVE = (a: string[]): string => { const i = a.indexOf('--environment'); return a.filter((x, n) => x !== '--json' && !(i >= 0 && (n === i || n === i + 1))).join(' ') }
const ok = (r: unknown): string => JSON.stringify({ ok: true, result: r })
const VUOTO: Record<string, unknown> = { 'worktree ps --limit 300': { worktrees: [], hostScope: { hostIds: ['local'], omittedHostSelectors: [] } }, 'automations list': { automations: [] }, 'orchestration inbox --limit 40 --full': { messages: [] }, 'orchestration worker-list': { workers: [] } }
const risposta = (k: string): unknown => (k in VUOTO ? VUOTO[k] : DEMO[k])

const stub = (lancia: Dipendenze['lancia'], adesso: () => number): Dipendenze => ({
  casa: HOME,
  posto: POSTO,
  vivo: () => true,
  adesso,
  lancia,
  lanciaCon: async () => ok({ messageId: 'm' }),
  leggiFile: async () => { throw new Error('ENOENT') },
  elenca: async () => { throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }) },
  stato: async () => { throw new Error('ENOENT') },
  vero: async (p) => p,
  leggiByte: async () => { throw new Error('ENOENT') },
  dopo: () => ({ annulla: () => {} }),
  osserva: () => ({ chiudi: () => {} })
})

// ---------- invariant 1 — the concurrency cap ----------

test('INSIEME_COI_SERVER is 2 and bounds peak concurrent CLI calls on local + 4 paired servers (1 when concorrenza: 1)', async () => {
  assert.equal(INSIEME_COI_SERVER, 2, 'the cap is two CLI processes at once, as the CPU redesign promised')
  const serverBots = ['colossus-mkiii', 'colossus-mk2', 'skynet-mkvi', 'trading-server'].flatMap((v, n) => [1, 2].map((j) => ({ id: `b0000000-0000-4000-8000-0000000000${n}${j}`, name: `${v}-bot${j}`, agent: 'claude', server: { name: v, on: v } })))
  const botIds = new Set(serverBots.map((b) => b.id))
  const cli = new Map<string, unknown>()
  for (const v of botIds) { cli.set(`bot item list --bot ${v}`, { counts: {}, items: [] }); cli.set(`bot work list --bot ${v}`, { items: [], workspaces: [] }); cli.set(`bot chats --bot ${v}`, { chats: [] }) }
  const lanciaCon = async (_e: string, a: string[]): Promise<string> => {
    const k = CHIAVE(a)
    if (k === 'bot list') return ok({ bots: [...LOCALI.map((b: any) => ({ ...b })), ...serverBots.map((b) => ({ ...b }))] })
    const r = cli.get(k) ?? risposta(k)
    if (r === undefined) throw new Error('unexpected command: ' + k)
    return ok(r)
  }
  const piccoDi = async (concorrenza?: number): Promise<[number, number]> => {
    let dentro = 0, picco = 0, n = 0
    const dip = stub(async (_e, a) => { dentro++; picco = Math.max(picco, dentro); await new Promise((r) => setTimeout(r, 1)); dentro--; n++; return lanciaCon(_e, a) }, () => NOW)
    await leggiCliAGiri(dip, '', memoriaCli(), { tutto: true, server: '*', tuttiGliItem: true, quanti: 99, ...(concorrenza !== undefined ? { concorrenza } : {}) })
    assert.ok(n >= 40, `a real local+4-server round ran (${n} CLI calls)`)
    return [picco, n]
  }
  const [picco2] = await piccoDi()
  assert.equal(picco2, 2, 'exactly two dip.lancia calls ever run at once: the cap holds and is used')
  const [picco1] = await piccoDi(1)
  assert.equal(picco1, 1, 'concorrenza: 1 (the resting worker) is strictly sequential')
  const [piccoChiesto] = await piccoDi(7)
  assert.equal(piccoChiesto, 2, 'a higher request never overrides the cap')
})

// ---------- invariant 2 — zero-bot paired servers are cached quiet ----------

const QUIETI = ['colossus-mkiii', 'colossus-mk2', 'skynet-mkvi']

test('paired servers answering 0 bots are cached in mem.serverVuoti and skipped within RIPROVA_SERVER_VUOTO_MS; tutto re-probes; a timed-out bot list is never cached', async () => {
  assert.equal(RIPROVA_SERVER_VUOTO_MS, 300_000)
  const MUTO = 'lab-mute'
  const selettori = [...QUIETI, MUTO].map((v) => ({ hostId: `runtime:${v}-id`, selector: `--environment ${v}` }))
  let ora = NOW
  const lanci: string[][] = []
  const dip = stub(async (_e, a) => {
    lanci.push(a)
    const v = ENVI(a), k = CHIAVE(a)
    if (v) {
      if (v === MUTO) throw Object.assign(new Error('timed out'), { killed: true, signal: 'SIGTERM' })
      if (k === 'bot list') return ok({ bots: [] })
      const r = risposta(k)
      if (r === undefined) throw new Error('unexpected server command: ' + k)
      return ok(r)
    }
    if (k === 'bot list') return ok({ bots: LOCALI.map((b: any) => ({ ...b })) })
    if (k === 'worktree ps --limit 300') return ok({ worktrees: [], hostScope: { hostIds: ['local'], omittedHostSelectors: selettori } })
    const r = risposta(k)
    if (r === undefined) throw new Error('unexpected command: ' + k)
    return ok(r)
  }, () => ora)
  const mem = memoriaCli()
  const giro = (o: Record<string, unknown> = {}) => leggiCliAGiri(dip, '', mem, { server: '*', tuttiGliItem: true, quanti: 99, ...o })
  await giro({ tutto: true })
  assert.deepEqual([...new Set(QUIETI.map((v) => lanci.filter((a) => ENVI(a) === v && CHIAVE(a) === 'bot list').length))], [1], 'each zero-bot server was probed with a direct bot list')
  assert.deepEqual(Object.keys(mem.serverVuoti).sort(), [...QUIETI].sort(), 'the three zero-bot servers are cached quiet')
  assert.equal(MUTO in mem.serverVuoti, false, 'a server whose bot list timed out is NOT in serverVuoti')
  lanci.length = 0
  ora += 10_000
  await giro()
  assert.deepEqual([...new Set(lanci.map(ENVI))], [''], 'a quiet non-tutto round touches zero-bot servers at all: no bot list, worktree ps, inbox or worker-list')
  lanci.length = 0
  ora += 10_000
  await giro({ tutto: true })
  for (const v of QUIETI) assert.ok(lanci.some((a) => ENVI(a) === v && CHIAVE(a) === 'bot list'), `refresh (tutto) re-probes ${v} even while the cache is fresh`)
  lanci.length = 0
  ora += RIPROVA_SERVER_VUOTO_MS + 1_000
  await giro()
  for (const v of QUIETI) assert.ok(lanci.some((a) => ENVI(a) === v && CHIAVE(a) === 'bot list'), `${v} is probed again once RIPROVA_SERVER_VUOTO_MS has passed`)
})

// ---------- invariants 3 and 5 — the worker on WAL wakes, rest and visibility ----------

type W = { dip: Dipendenze; lanci: string[][]; timer: { ms: number; fn: () => void }[]; sguardi: Map<string, (n: string | null) => void>; ora: number }
const mkW = (): W => {
  const homes = demoHomes() as Record<string, unknown>
  const w = {} as W
  const dip: Dipendenze = {
    casa: HOME,
    posto: POSTO,
    vivo: () => true,
    adesso: () => w.ora,
    lancia: async (_e, a) => { w.lanci.push(a); const k = SENZA(a); const r = risposta(k); if (r === undefined) throw new Error('unexpected: ' + k); return ok(r) },
    lanciaCon: async () => ok({ messageId: 'm' }),
    leggiFile: async (p) => { const c = /\/\.orca\/bots\/([^/]+)\/bot\.json$/.exec(p)?.[1]; if (c && homes[c]) return JSON.stringify(homes[c]); throw new Error('ENOENT ' + p) },
    elenca: async (cartella) => (cartella.endsWith('/.orca/bots') ? Object.keys(homes) : (() => { throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' }) })()),
    stato: async () => { throw new Error('ENOENT') },
    vero: async (p) => p,
    leggiByte: async () => { throw new Error('ENOENT') },
    dopo: (ms, fn) => { w.timer.push({ ms, fn }); return { annulla: () => {} } },
    osserva: (cartella, cambia) => { w.sguardi.set(cartella, cambia); return { chiudi: () => {} } }
  }
  Object.assign(w, { dip, lanci: [], timer: [], sguardi: new Map(), ora: NOW })
  return w
}
let attivo: { deactivate(): Promise<void> | void } | undefined
afterEach(async () => { await attivo?.deactivate(); attivo = undefined })

async function monta(w: W): Promise<{ request: (...a: any[]) => Promise<any> }> {
  const host = mockHost({ results: { 'workspace.list': { workspaces: [], truncated: false }, 'terminal.focus': { focused: true }, 'workspace.open': { opened: true }, 'commands.run': { ran: true }, 'notifications.show': { delivered: true }, 'statusBar.update': { ok: true } } })
  const worker = await mountWorker({ default: (orca: any) => avvia(orca, w.dip), deactivate }, { host, events: ['agent.status.changed', 'workspace.changed', 'workspace.created', 'workspace.removed'], commands: ['show'] })
  attivo = worker
  return worker
}
const flush = async (): Promise<void> => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)) }
const sparaUltimo = async (w: W): Promise<void> => { const t = w.timer[w.timer.length - 1]; assert(t, 'a round was scheduled'); t.fn(); await flush() }
const ultimaMs = (w: W): number => w.timer[w.timer.length - 1].ms

test('a WAL write on the local Orca databases wakes the resting worker scoped to the dirty area only; session noise wakes nothing', async () => {
  assert.equal(GIRO_CLI_MS, 30_000, 'active cadence')
  assert.equal(GIRO_A_RIPOSO_MS, 300_000, 'rest cadence')
  assert.equal(FILE_DB_ITEM.test('agent-session-domain.db-wal'), false)
  assert.equal(FILE_DB_LAVORI.test('agent-session-domain.db-wal'), false)
  assert.equal(FILE_DB_ORCH.test('agent-session-domain.db-wal'), false)
  assert.ok(FILE_DB_ITEM.test('bot-items.sqlite-wal') && FILE_DB_ITEM.test('bot-items.sqlite-journal'), 'the item WAL and journal match the item regex')
  assert.ok(FILE_DB_LAVORI.test('bot-work.sqlite-wal') && FILE_DB_ORCH.test('orchestration.db-wal'))
  const w = mkW()
  await monta(w)
  assert.equal(w.lanci.length, 0, 'the worker never round-trips inside activate')
  await sparaUltimo(w) // the 1500 ms first round; afterwards the worker rests (no panel ever asked)
  assert.ok(w.lanci.some((a) => SENZA(a) === 'bot list'), 'the first round went through the CLI')
  assert.ok(w.sguardi.has(DATI), `the worker watches Orca's data folder ${DATI}`)
  assert.equal(ultimaMs(w), GIRO_A_RIPOSO_MS, 'with no panel the worker is at rest')
  const n1 = w.lanci.length
  w.sguardi.get(DATI)!('agent-session-domain.db-wal')
  await flush()
  assert.equal(w.lanci.length, n1, 'session-domain WAL is noise: 0 CLI spawns')
  w.sguardi.get(DATI)!('bot-items.sqlite-wal')
  assert.ok(ultimaMs(w) < GIRO_CLI_MS, 'a real item WAL write books a wake far shorter than the rest cadence (debounced, not periodic)')
  const primaDelJournal = w.timer.length
  w.sguardi.get(DATI)!('bot-items.sqlite-journal')
  assert.equal(w.timer.length, primaDelJournal, 'the debounce coalesces wal + journal into one wake')
  await sparaUltimo(w)
  const dopoItem = w.lanci.slice(n1)
  assert.equal(dopoItem.length, LOCALI.length, 'the item wake reads exactly one bot item list per local bot')
  assert.ok(dopoItem.every((a) => CHIAVE(a).startsWith('bot item list --bot')), 'only bot item list')
  assert.equal(dopoItem.some((a) => SENZA(a) === 'bot list' || SENZA(a).startsWith('bot work list') || SENZA(a).startsWith('bot chats') || SENZA(a).startsWith('orchestration') || ENVI(a) !== ''), false, "a bot-items wake costs 0 'bot list', 0 remote '--environment', 0 'orchestration' calls")
  w.ora += 5_000
  const n2 = w.lanci.length
  w.sguardi.get(DATI)!('orchestration.db-wal')
  assert.ok(ultimaMs(w) < GIRO_CLI_MS, 'the orchestration WAL also wakes from rest early')
  await sparaUltimo(w)
  const dopoOrch = w.lanci.slice(n2)
  assert.deepEqual([...new Set(dopoOrch.map(SENZA))].sort(), ['orchestration inbox --limit 40 --full', 'orchestration worker-list'], 'an orchestration.db wake costs only the two local orchestration reads')
})

test('panel visibility puts the worker to rest immediately, a passivo quadro never wakes it, and at rest giroMs defeats the Not-updating flag at 400 s', async () => {
  const V = await import('../../panel/viste.js')
  const w = mkW()
  const worker = await monta(w)
  const q1 = await worker.request('regia.aggiorna')
  assert.equal(q1.giroMs, GIRO_CLI_MS, 'with the panel asking, the round carries the active cadence')
  assert.equal(ultimaMs(w), GIRO_CLI_MS, 'and the next round is booked on the active cadence')
  assert.deepEqual(await worker.request('regia.visibile', { visibile: false }), { ok: true })
  assert.equal(ultimaMs(w), GIRO_A_RIPOSO_MS, 'hidden panel: the booked timer is replaced by the rest interval immediately')
  const lanciate = w.lanci.length, prenotate = w.timer.length
  const qp = await worker.request('regia.quadro', { passivo: true })
  assert.equal(qp.giroMs, GIRO_CLI_MS, 'a passivo read returns the cached quadro, not a fresh at-rest one')
  assert.equal(w.lanci.length, lanciate, 'the passivo read spawned no CLI call')
  assert.equal(w.timer.length, prenotate, 'and booked no new timer: the rest timer stays')
  assert.equal(ultimaMs(w), GIRO_A_RIPOSO_MS, 'still resting')
  await sparaUltimo(w)
  const qr = await worker.request('regia.quadro', { passivo: true })
  assert.equal(qr.giroMs, GIRO_A_RIPOSO_MS, 'the woken rest round carries the rest cadence')
  assert.equal(qr.giroMs > q1.giroMs, true)
  assert.equal(V.fonti(qr, qr.quando + 400_000).includes('Not updating'), false, 'at rest, 400 s old data is inside the giroMs-scaled threshold: no Not updating')
  assert.ok(V.fonti({ ...qr, giroMs: GIRO_CLI_MS }, qr.quando + 400_000).includes('Not updating'), 'negative control: at the active cadence the same age does flag Not updating')
})

// ---------- invariant 4 — remote bots are not skipped by local quietness ----------

test('with osservaDb on and quiet local DBs, local bots skip bot item list but a remote paired-server bot is still read', async () => {
  const ARTEMIS = { id: 'b0000000-0000-4000-8000-0000000000aa', name: 'Artemis', agent: 'claude', server: { name: 'trading-server', on: 'trading-server' } }
  const remoti = new Map<string, unknown>([
    [`bot item list --bot ${ARTEMIS.id}`, { counts: {}, items: [{ uid: 'r-1', number: 61, title: 'Pick the cache size', status: 'needs_you', question: null, links: [] }] }],
    [`bot work list --bot ${ARTEMIS.id}`, { items: [], workspaces: [] }],
    [`bot chats --bot ${ARTEMIS.id}`, { chats: [] }]
  ])
  let ora = NOW
  const lanci: string[][] = []
  const dip = stub(async (_e, a) => {
    lanci.push(a)
    const k = CHIAVE(a)
    if (k === 'bot list') return ok({ bots: [...LOCALI.map((b: any) => ({ ...b })), { ...ARTEMIS }] })
    const r = remoti.get(k) ?? risposta(k)
    if (r === undefined) throw new Error('unexpected: ' + k)
    return ok(r)
  }, () => ora)
  const mem = memoriaCli()
  await leggiCliAGiri(dip, '', mem, { tutto: true, server: 'trading-server', tuttiGliItem: true, osservaDb: true, quanti: 99, conciliaMs: RIPROVA_SERVER_VUOTO_MS })
  const n1 = lanci.length
  assert.ok(lanci.some((a) => ENVI(a) === 'trading-server' && CHIAVE(a) === `bot item list --bot ${ARTEMIS.id}`), 'the full round reads the remote bot from its server')
  ora += 60_000
  await leggiCliAGiri(dip, '', mem, { server: 'trading-server', tuttiGliItem: true, osservaDb: true, sporco: {}, quanti: 1, concorrenza: 2, conciliaMs: RIPROVA_SERVER_VUOTO_MS })
  const r2 = lanci.slice(n1)
  assert.equal(r2.some((a) => SENZA(a) === 'bot list'), false, 'the quiet periodic round reuses the remembered bot list')
  assert.equal(r2.some((a) => ENVI(a) === '' && CHIAVE(a).startsWith('bot item list --bot')), false, 'local bots skip bot item list while the local DBs say nothing changed')
  assert.equal(r2.filter((a) => ENVI(a) === 'trading-server' && CHIAVE(a) === `bot item list --bot ${ARTEMIS.id}`).length, 1, 'the remote bot still gets its bot item list --environment trading-server: its DB is not the local one')
})
