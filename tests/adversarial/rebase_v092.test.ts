// Adversarial regression tests for the v0.9.2 rebase (agent4). Probes the conflict-resolution seam at
// src/worker.ts:286 (componi merge of foto+fotoServer / ciGate / giroMs), the normaMotore context maths on
// usage_ledger's 524288 window, and the stale/aggiornato edge cases. Never edits src/ or panel/.
import { assert, test } from 'orca/testing'
import { componi, ms, normaMotore } from '../../src/norma'
import { NEUTRE } from '../../src/opzioni'

const NOW = Date.UTC(2026, 5, 10, 12, 0, 0)
const HOME = '/home/demo'
const V = () => import('../../panel/viste.js')
const FINISTRA = 524_288
// A Motore state file whose one agent works in a bot's home so componi derives a bot (casa) for foto matching.
const statoDi = (etaMs: number, contesto: number, finestra: number) => ({
  aggiornato: etaMs < 0 ? undefined : new Date(NOW - etaMs).toISOString(),
  conteggi: {}, coda: [], incroci: [],
  progetti: [{ nome: 'usage_ledger', schede: [], agenti: [{ nome: 'contabile', stato: 'al lavoro', dettaglio: '',
    fermoDaSecondi: 30, modello: 'opus-5-5', sforzo: 'high', contesto, finestra, cacheScadeTraSecondi: 100,
    tipo: 'interattiva', cartella: `${HOME}/.orca/bots/atlas`, terminaleOrca: 'term_a', domanda: '', tocca: [],
    subAgentiAttivi: [], subAgentiConclusi: 0 }] }]
})
const CI: any = { version: 1, updatedAt: NOW, repos: ['s.anastasiou/forge'], prs: [], deploys: [], rcaJobs: [], summary: {} }

test('worker.ts:286 merge seam keeps fotoServer AND ciGate AND giroMs together (none silently dropped)', async () => {
  const motore = normaMotore(statoDi(2000, 320_000, FINISTRA), [{ nome: 'atlas', casa: 'atlas' }], HOME)
  // foto array as the worker builds it: a local photo merged with what would be `...fotoServer`.
  const q = componi({ adesso: NOW, cli: { parte: null, quando: null, errore: 'no CLI' }, motore: { parte: motore, errore: null },
    motoreSpento: false, api: { workspaces: null }, botInArrivo: [], casa: HOME, opzioni: NEUTRE, giroMs: 30_000, ciGate: CI,
    foto: [{ id: 'x', nome: 'atlas', casa: 'atlas', avatar: 'upload:k1', sua: { impronta: 'hash1', intera: true }, remoto: false }] })
  assert.equal(q.giroMs, 30_000, 'giroMs survived the merge')
  assert.equal(q.ciGate?.repos[0], 's.anastasiou/forge', 'ciGate survived the merge')
  const atlas = q.bot.find((b) => (b.casa ?? b.nome).toLowerCase() === 'atlas')
  assert.ok(atlas?.fotoSua?.impronta === 'hash1', 'paired-server/local photo flowed onto the bot')
  assert.equal(q.fonti.motore.ok, true, 'motore part still live in the same quadro')
})

test('normaMotore on usage_ledger edges never renders NaN% / Infinity% and stays bounded', async () => {
  const viste = await V()
  const pctOf = (contesto: number, finestra: number) =>
    normaMotore(statoDi(2000, contesto, finestra), [], HOME).progetti[0].agenti[0].contestoPct
  assert.equal(pctOf(0, FINISTRA), null, 'contesto 0 -> null, not 0%')
  assert.equal(pctOf(-42, FINISTRA), null, 'negative contesto -> null')
  assert.equal(pctOf(320_000, 0), null, 'finestra 0 -> null, no divide-by-zero Infinity')
  assert.equal(pctOf(600_000, FINISTRA), 114, '>100% stays a finite rounded number (600000/524288)')
  // Rendered rows for the degenerate cases carry no NaN/Infinity text and no lit bar; the >100% bar is clamped.
  const rows = await Promise.all([[0, FINISTRA], [-42, FINISTRA], [320_000, 0], [600_000, FINISTRA]]
    .map(([c, f]) => { const a = normaMotore(statoDi(2000, c, f), [], HOME).progetti[0].agenti[0]; return viste.statistiche(a, NOW) }))
  for (const r of rows.slice(0, 3)) { assert.ok(!/NaN|Infinity|null%/.test(r), `no NaN/Infinity: ${r}`); assert.ok(r.includes('vuota'), 'degenerate row is the empty-context row') }
  assert.ok(rows[3].includes('<b class="num">114%</b>') && !/NaN|Infinity/.test(rows[3]), 'over-100 renders 114%, bounded')
  assert.ok(rows[3].includes('width="100"') && !rows[3].includes('width="114"'), 'bar clamped to 100, never overflows')
})

test('missing or invalid aggiornato / motoreSpento drives a clean stopped state', async () => {
  const viste = await V()
  assert.equal(ms(undefined), null, 'missing timestamp -> null')
  assert.equal(ms('not-a-date'), null, 'invalid ISO -> null, not NaN')
  const vivo = componi({ adesso: NOW, cli: { parte: null, quando: null, errore: 'no CLI' }, motore: { parte: normaMotore(statoDi(2000, 320_000, FINISTRA), [], HOME), errore: null },
    motoreSpento: false, api: { workspaces: null }, botInArrivo: [], casa: HOME, opzioni: NEUTRE })
  const fermo = componi({ adesso: NOW, cli: { parte: null, quando: null, errore: 'no CLI' },
    motore: { parte: normaMotore({ ...statoDi(2000, 320_000, FINISTRA), aggiornato: 'zzz' }, [], HOME), errore: null },
    motoreSpento: false, api: { workspaces: null }, botInArrivo: [], casa: HOME, opzioni: NEUTRE })
  assert.equal(vivo.fonti.motore.ok, true)
  assert.equal(fermo.fonti.motore.ok, false, 'invalid aggiornato -> motore not live')
  assert.ok(viste.motoreFermo(fermo, NOW).includes('motore-fermo'), 'stopped banner fires cleanly')
  const spento = componi({ adesso: NOW, cli: { parte: null, quando: null, errore: 'no CLI' }, motore: { parte: null, errore: null },
    motoreSpento: true, api: { workspaces: null }, botInArrivo: [], casa: HOME, opzioni: NEUTRE })
  assert.equal(viste.motoreFermo(spento, NOW), '', 'with no stateFile the stopped banner never shows')
})

test('dynamic CI-gate lead + giroMs-derived Not-updating threshold coexist (paired-server era)', async () => {
  const viste = await V()
  const q: any = componi({ adesso: NOW, cli: { parte: null, quando: null, errore: 'no CLI' }, motore: { parte: null, errore: null },
    motoreSpento: true, api: { workspaces: null }, botInArrivo: [], casa: HOME, opzioni: NEUTRE, giroMs: 60_000,
    ciGate: { ...CI, deploys: [{ repo: 's.anastasiou/forge', shortRepo: 'forge', branch: 'main', pipelineNumber: 41, pipelineUrl: '',
      commitSha: 'abc123', lead: 'MK3-Inference-Lead', leadId: 'mk3-inference-lead', leadUuid: 'ada99051-99c0-4454-a9fc-d2deb45eaa0a',
      status: 'failure', goalDone: false, rca: { state: 'verified', round: 2, maxRounds: 3, deliveredToLead: false } }] } })
  assert.equal(q.giroMs, 60_000)
  assert.equal(q.ciGate?.deploys[0].leadUuid, 'ada99051-99c0-4454-a9fc-d2deb45eaa0a', 'dynamic lead identity preserved')
  // soglia = max(90, ceil(giroMs/1000)*3) = 180s: 150s fresh ok, 181s -> "Not updating".
  assert.equal(viste.fonti({ ...q, quando: NOW }, NOW + 150_000).includes('Not updating'), false, '150s < soglia honors giroMs 60s')
  assert.ok(viste.fonti({ ...q, quando: NOW }, NOW + 181_000).includes('Not updating'), 'past soglia flags Not updating')
})
