// The plugin on a setup it has never seen: invented bots and projects (demo/demo.mjs), and nothing
// configured. These tests are about the generic parts: who holds the queue, how titles are read, the
// optional state file, the settings, and what the worker reads and launches.
import { afterEach, assert, mockHost, mountWorker, test } from 'orca/testing'
import { readFileSync } from 'node:fs'
import { BOTS, HOME, demoCli, demoHomes, demoSandbox, demoState } from '../demo/demo.mjs'
import { argomentiDi, cliDiLinux, cliDiWindows, COMANDI, envPerLaCli, eseguibileBuono, eseguibiliCli, leggiCliAGiri, leggiMascotta, leggiSandbox, mascotteOrca, memoriaCli, ORCA_APP, RIPROVA_BOT_MS, RIPROVA_SERVER_MS, type Dipendenze, type Posto } from './fonti'
import { componi, componiCoda, leggiTitolo, normaCli, normaMotore, normaSandbox, offertaCreaBot, orchestratoreTra, ordinaProgetti, proveFinite, serverDi, testoAvviso, voceBarra } from './norma'
import { impostazioniDa, NEUTRE, NOME, type Opzioni } from './opzioni'
import { avvia, deactivate, GIRO_A_RIPOSO_MS, GIRO_CLI_MS } from './worker'

const NOW = Date.UTC(2026, 5, 10, 12, 0, 0)
const con = (o: Partial<Opzioni>): Opzioni => ({ ...NEUTRE, ...o })

function parte() {
  const c = demoCli(NOW) as Record<string, any>
  const perBot: Record<string, any> = {}
  for (const b of Object.values(BOTS)) perBot[b.id] = { item: c[`bot item list --bot ${b.id}`], lavori: c[`bot work list --bot ${b.id}`], chat: c[`bot chats --bot ${b.id}`] }
  return normaCli({ bots: c['bot list'].bots, perBot, schede: c['worktree ps --limit 300'].worktrees, automazioni: c['automations list'].automations, posta: c['orchestration inbox --limit 40 --full'].messages }, HOME)
}
const quadro = (o: Partial<Opzioni> = {}, altro: Record<string, unknown> = {}) =>
  componi({ adesso: NOW, cli: { parte: parte(), quando: NOW, errore: null }, motore: { parte: null, errore: null }, motoreSpento: true, api: { workspaces: null }, botInArrivo: [], casa: HOME, opzioni: con(o), ...altro })

test('with nothing configured the queue is every bot\'s open items, grouped by bot', () => {
  const q = quadro()
  assert.equal(q.coda.diTutti, true)
  assert.equal(q.coda.bot, '')
  assert.equal(q.coda.presente, true)
  // Every open item of every bot is there, and each one says whose it is.
  const aperti = q.bot.reduce((n, b) => n + b.item.length, 0)
  assert.equal(q.coda.voci.length, aperti)
  assert.ok(q.coda.voci.every((v) => q.bot.some((b) => b.nome === v.bot)))
  // The lanes are the bots that have items, in the order Orca lists them.
  assert.deepEqual(q.coda.progetti, ['Atlas', 'Echo', 'Pixel', 'Nova', 'Sage', 'Bolt'])
  assert.ok(q.coda.voci.every((v) => v.progetto === v.bot))
  // Two bots can number their items alike: the key carries the bot too.
  assert.equal(new Set(q.coda.voci.map((v) => v.uid)).size, q.coda.voci.length)
  assert.ok(q.coda.voci.every((v) => v.uid.startsWith(q.bot.find((b) => b.nome === v.bot)!.id + ':')))
  // What waits on the person is counted across all bots.
  assert.equal(q.coda.aspettano, q.attese.filter((a) => a.origine === 'item').length)
})

test('nothing in the picture comes from anywhere but the data it was given', () => {
  const testo = JSON.stringify(quadro()) + JSON.stringify(quadro({ codaBot: 'Atlas' }))
  // Every bot named in the picture is one of the invented ones: the code brings no name of its own.
  const nomi = new Set(Object.values(BOTS).map((b) => b.name))
  for (const q of [quadro(), quadro({ codaBot: 'Atlas' })]) assert.ok(q.bot.every((b) => nomi.has(b.nome)) && q.coda.voci.every((v) => nomi.has(v.bot)))
  // No absolute home path of any system.
  assert.equal(/\/(Users|home)\//.test(testo), false)
  // The home folder is shortened, never spelled out.
  assert.equal(testo.includes(HOME), false)
})

test('the queue holder is found by id, by name without emoji or punctuation, or by home folder', () => {
  const bot = parte().bot
  const atlas = BOTS.atlas
  assert.equal(orchestratoreTra(bot, atlas.id)?.nome, 'Atlas')
  assert.equal(orchestratoreTra(bot, atlas.id.toUpperCase())?.nome, 'Atlas')
  assert.equal(orchestratoreTra(bot, 'atlas')?.nome, 'Atlas')
  assert.equal(orchestratoreTra(bot, '  ATLAS ')?.nome, 'Atlas')
  // A renamed bot keeps its queue: the name is compared without emoji or signs.
  const rinominato = bot.map((b) => (b.nome === 'Atlas' ? { ...b, nome: '👑 Atlas!' } : b))
  assert.equal(orchestratoreTra(rinominato, 'Atlas')?.nome, '👑 Atlas!')
  assert.equal(orchestratoreTra(rinominato, '👑 atlas')?.nome, '👑 Atlas!')
  // By home folder, when the name is something else entirely.
  const altroNome = bot.map((b) => (b.nome === 'Atlas' ? { ...b, nome: 'Conductor' } : b))
  assert.equal(orchestratoreTra(altroNome, 'atlas')?.nome, 'Conductor')
  // No choice, no holder: no bot is assumed.
  assert.equal(orchestratoreTra(bot, ''), undefined)
  assert.equal(orchestratoreTra(bot, '   '), undefined)
  assert.equal(orchestratoreTra(bot, 'Nobody'), undefined)
})

test('with a queue holder the queue is its items only, in project lanes', () => {
  const q = quadro({ codaBot: 'Atlas', corsie: ['Orbit API'] })
  assert.equal(q.coda.diTutti, false)
  assert.equal(q.coda.bot, 'Atlas')
  assert.equal(q.coda.voci.length, q.bot.find((b) => b.nome === 'Atlas')!.item.length)
  assert.ok(q.coda.voci.every((v) => v.bot === 'Atlas'))
  // The chosen lane first, the others in alphabetical order, items with no project last.
  assert.deepEqual(q.coda.progetti, ['Orbit API', 'Field Notes', 'Lumen Web', ''])
  // An item of another bot that waits is still a wait (for notifications), outside the queue.
  assert.ok(q.attese.some((a) => a.chi === 'Sage'))
})

test('a queue holder that does not exist gives an empty queue that says so, and never a made-up one', () => {
  const q = quadro({ codaBot: 'Nobody' })
  assert.deepEqual([q.coda.presente, q.coda.voci.length, q.coda.bot], [false, 0, 'Nobody'])
  // An id is not a name to show.
  assert.equal(quadro({ codaBot: 'ffffffff-ffff-4fff-8fff-ffffffffffff' }).coda.bot, 'the chosen bot')
})

test('titles: the documented format is read, any other title is left as it is', () => {
  const t = leggiTitolo('🔴 Orbit API · Rotate the password · ⏰ 24/12 17:00', NOW, con({}))
  assert.deepEqual([t.priorita, t.conPallino, t.progetto, t.testo, t.conOra], [0, true, 'Orbit API', 'Rotate the password', true])
  const d = new Date(t.scadenza!)
  assert.deepEqual([d.getDate(), d.getMonth() + 1, d.getHours(), d.getMinutes()], [24, 12, 17, 0])
  // English words around the date are understood too.
  assert.ok(leggiTitolo('🟠 Docs · Write the guide · ⏰ by 24/12', NOW, con({})).scadenza)
  assert.ok(leggiTitolo('Invoice overdue since 02/06', NOW, con({})).scadenza)
  // The four dots.
  assert.deepEqual(['🔴', '🟠', '🟡', '⚪'].map((p) => leggiTitolo(`${p} X · y`, NOW, con({})).priorita), [0, 1, 2, 3])
  // A plain title: no priority, no project, the text untouched. No project name is known in advance.
  for (const titolo of ['Write the onboarding checklist', 'Website: new landing page', 'Fix bug #214 · urgent']) {
    const p = leggiTitolo(titolo, NOW, con({}))
    assert.deepEqual([p.priorita, p.conPallino, p.progetto, p.testo], [3, false, '', titolo], titolo)
  }
  // «Project: what» counts only for a project the person listed in the settings.
  assert.equal(leggiTitolo('Website: new landing page', NOW, con({ corsie: ['Website'] })).progetto, 'Website')
})

test('titles are never parsed when the setting is off', () => {
  const titolo = '🔴 Orbit API · Rotate the password · ⏰ 24/12 17:00'
  assert.deepEqual(leggiTitolo(titolo, NOW, con({ leggiTitoli: false })), { priorita: 3, conPallino: false, progetto: '', testo: titolo, scadenza: null, conOra: false })
  const q = quadro({ codaBot: 'Atlas', leggiTitoli: false })
  assert.deepEqual(q.coda.progetti, [''])
  assert.ok(q.coda.voci.every((v) => v.priorita === 3 && !v.scadenza && v.testo === v.titolo))
})

test('lanes are ordered by the setting, then alphabetically; the code has no list of its own', () => {
  assert.deepEqual(ordinaProgetti(['Zeta', '', 'alpha', 'Beta'], []), ['alpha', 'Beta', 'Zeta', ''])
  assert.deepEqual(ordinaProgetti(['Zeta', '', 'alpha', 'Beta'], ['Zeta']), ['Zeta', 'alpha', 'Beta', ''])
})

test('the status bar and the notifications carry the plugin\'s name and no one else\'s', () => {
  const tutti = voceBarra(quadro())
  assert.ok(tutti.text.startsWith(NOME + ' · '))
  assert.ok(tutti.tooltip.startsWith('Decide now\n'), tutti.tooltip)
  assert.ok(tutti.tooltip.length <= 256)
  assert.ok(voceBarra(quadro({ codaBot: 'Atlas' })).tooltip.startsWith('Decide now · Atlas\n'))
  const vuoto = voceBarra(componi({ adesso: NOW, cli: { parte: { ...parte(), bot: [] }, quando: NOW, errore: null }, motore: { parte: null, errore: null }, motoreSpento: true, api: { workspaces: null }, botInArrivo: [], opzioni: NEUTRE }))
  assert.deepEqual([vuoto.text, vuoto.tone], [NOME, 'neutral'])
  assert.ok(vuoto.tooltip.startsWith('Nothing to decide in the queue.'))
  assert.equal(testoAvviso(quadro().attese.slice(0, 1)).title, `${NOME}: something new is waiting on you`)
})

test('settings: the defaults assume nothing, and odd values fall back to them', () => {
  const d = impostazioniDa({})
  assert.deepEqual(d, { codaBot: '', leggiTitoli: true, corsie: [], alias: {}, secondi: 20, avvisi: true, botAttesi: [], fileStato: '', orca: '', animazioni: true })
  assert.deepEqual(impostazioniDa(null), d)
  const s = impostazioniDa({ queueBot: '  Atlas ', titleFormat: false, laneOrder: 'Web, API ,Web,, ', animations: 'off', refreshSeconds: 5, notifications: false, expectedBots: 'Quill', stateFile: ' ~/state.json ', orcaCli: '/opt/orca' })
  assert.deepEqual(s, { codaBot: 'Atlas', leggiTitoli: false, corsie: ['Web', 'API'], alias: {}, secondi: 10, avvisi: false, botAttesi: ['Quill'], fileStato: '~/state.json', orca: '/opt/orca', animazioni: false })
  assert.equal(impostazioniDa({ refreshSeconds: 9999 }).secondi, 300)
  assert.equal(impostazioniDa({ refreshSeconds: 'soon', queueBot: 7, laneOrder: null }).secondi, 20)
  assert.equal(impostazioniDa({ queueBot: 7 }).codaBot, '')
  assert.equal(impostazioniDa({ queueBot: 'x'.repeat(500) }).codaBot.length, 80)
})

// ---------- the worker, on a stand-in Orca and stand-in files ----------

type Finte = { cli: Record<string, unknown>; dip: Dipendenze; lanci: string[][]; letti: string[]; guardati: string[]; timer: { ms: number; fn: () => void }[]; elencati: string[]; byte: string[]; invii: { argomenti: string[]; ingresso: string }[] }
const SB = HOME + '/orca/sandbox'
/** `sandbox`: files under ~/orca/sandbox by relative path (`attive/<id>.json`, `registri/<name>.log`); without it there is no sandbox. */
function finte(file: Record<string, string> = {}, sandbox?: Record<string, string>): Finte {
  const cli = demoCli(NOW) as Record<string, unknown>
  const homes = demoHomes() as Record<string, unknown>
  const lanci: string[][] = [], letti: string[] = [], guardati: string[] = [], timer: { ms: number; fn: () => void }[] = [], elencati: string[] = [], byte: string[] = []
  // The only commands that write (a choice sent to the bot of the «Send choices to» menu): arguments and standard input.
  const invii: { argomenti: string[]; ingresso: string }[] = []
  // `bot item show <n>`: the item as the demo lists it, with its owner, as Orca gives it.
  const item1 = (n: string) => {
    for (const b of Object.values(BOTS)) {
      const i = ((cli[`bot item list --bot ${b.id}`] as any)?.items ?? []).find((x: any) => String(x.number) === n)
      if (i) return { item: { ...i, owner: { botId: b.id, name: b.name } }, events: [] }
    }
    return undefined
  }
  const nelSb = (p: string) => (sandbox && p.startsWith(SB + '/') ? sandbox[p.slice(SB.length + 1)] : undefined)
  const dip: Dipendenze = {
    casa: HOME,
    vivo: () => true,
    adesso: () => NOW,
    lancia: async (_eseguibile, argomenti) => {
      lanci.push(argomenti)
      const chiave = argomenti.filter((a) => a !== '--json').join(' ')
      const uno = /^bot item show (\d+)$/.exec(chiave)
      if (uno && item1(uno[1])) return JSON.stringify({ ok: true, result: item1(uno[1]) })
      if (!(chiave in cli)) throw new Error('no such command in the demo: ' + chiave)
      return JSON.stringify({ ok: true, result: cli[chiave] })
    },
    lanciaCon: async (_eseguibile, argomenti, ingresso) => {
      invii.push({ argomenti, ingresso })
      return JSON.stringify({ ok: true, result: { messageId: 'msg_demo' } })
    },
    leggiFile: async (percorso) => {
      letti.push(percorso)
      const casa = /\/\.orca\/bots\/([^/]+)\/bot\.json$/.exec(percorso)?.[1]
      if (casa && homes[casa]) return JSON.stringify(homes[casa])
      if (percorso in file) return file[percorso]
      throw new Error('ENOENT: ' + percorso)
    },
    // Like readdir: a folder that does not exist is an error (there is no audit sandbox on this machine).
    elenca: async (cartella) => {
      elencati.push(cartella)
      if (cartella.endsWith('/.orca/bots')) return Object.keys(homes)
      if (sandbox && (cartella === SB || cartella.startsWith(SB + '/'))) {
        const sotto = cartella === SB ? '' : cartella.slice(SB.length + 1) + '/'
        return [...new Set(Object.keys(sandbox).filter((k) => k.startsWith(sotto)).map((k) => k.slice(sotto.length).split('/')[0]))]
      }
      if (cartella.includes('/.orca/bots/')) return []
      throw Object.assign(new Error('ENOENT'), { code: 'ENOENT' })
    },
    stato: async (percorso) => {
      const s = nelSb(percorso)
      if (s === undefined) throw new Error('ENOENT')
      return { file: true, byte: new TextEncoder().encode(s).length, modificato: NOW }
    },
    vero: async (percorso) => percorso,
    leggiByte: async (percorso) => {
      byte.push(percorso)
      const s = nelSb(percorso)
      if (s === undefined) throw new Error('ENOENT')
      return new TextEncoder().encode(s)
    },
    dopo: (ms, fn) => {
      timer.push({ ms, fn })
      return { annulla() {} }
    },
    osserva: (cartella) => {
      guardati.push(cartella)
      return { chiudi() {} }
    }
  }
  return { cli, dip, lanci, letti, guardati, timer, elencati, byte, invii }
}

let attivo: { deactivate(): Promise<void> | void } | undefined
afterEach(async () => {
  await attivo?.deactivate()
  attivo = undefined
})
// Orca takes a reply to the panel only if `z.json()` does: one `undefined` anywhere and the whole reply is refused.
// `worker.request` skips that check, so every reply of these tests also goes through the same check of Orca's mock host.
function checked<W extends { request: (...a: any[]) => Promise<any> }>(worker: W): W {
  const direct = worker.request
  worker.request = async (...a: any[]) => {
    const reply = await direct(...a)
    await mockHost({ requests: { reply } }).bridge.call('plugin.request', { name: 'reply' })
    return reply
  }
  return worker
}

async function monta(f: Finte, settings: Record<string, unknown> = {}, storage: Record<string, any> = {}) {
  const host = mockHost({
    results: { 'workspace.list': { workspaces: [], truncated: false }, 'terminal.focus': { focused: true }, 'workspace.open': { opened: true }, 'commands.run': { ran: true }, 'notifications.show': { delivered: true }, 'statusBar.update': { ok: true } },
    settings,
    storage
  })
  const worker = await mountWorker({ default: (orca) => avvia(orca, f.dip), deactivate }, { host, events: ['agent.status.changed', 'workspace.changed', 'workspace.created', 'workspace.removed'], commands: ['show'] })
  attivo = worker
  return { host, worker: checked(worker) }
}

test('the CLI is launched with an environment that has APPDATA on Windows, where the worker has none', () => {
  // Orca starts the worker with a reduced environment: on Windows there is no APPDATA, and the CLI
  // cannot find the runtime of Orca without it, so every command comes back `runtime_unavailable`.
  const win = envPerLaCli({ SystemRoot: 'C:\\Windows' }, 'C:\\Users\\demo', 'win32')
  assert.equal(win.APPDATA, 'C:\\Users\\demo\\AppData\\Roaming')
  assert.equal(win.LOCALAPPDATA, 'C:\\Users\\demo\\AppData\\Local')
  // What the worker already has is left as it is.
  assert.equal(win.SystemRoot, 'C:\\Windows')
  assert.equal(envPerLaCli({ APPDATA: 'D:\\altro' }, 'C:\\Users\\demo', 'win32').APPDATA, 'D:\\altro')
  // Anywhere else nothing changes.
  assert.deepEqual(envPerLaCli({ PATH: '/usr/bin' }, '/home/demo', 'linux'), { PATH: '/usr/bin' })
})

test('on Windows the CLI is looked for by its full path, because the worker runs inside the app folder', () => {
  // Launched by name alone, the CLI looks for its command in the folder it sits in, and the worker
  // runs inside the app folder: from there the command is not there, and every call dies.
  const app = 'C:\\Users\\demo\\AppData\\Local\\Programs\\orca'
  const cli = `${app}\\resources\\bin\\orca.exe`
  assert.deepEqual(cliDiWindows('win32', `${app}\\resources`, `${app}\\Orca.exe`, 'C:\\Users\\demo'), [cli])
  // Without `resourcesPath` the folder comes from the executable that is running.
  assert.deepEqual(cliDiWindows('win32', '', `${app}\\Orca.exe`, 'C:\\Users\\demo'), [cli])
  // With neither, the default install folder is tried.
  assert.deepEqual(cliDiWindows('win32', '', '', 'C:\\Users\\demo'), [cli])
  // Anywhere else nothing is added: the CLI is where `ORCA_APP` says.
  assert.deepEqual(cliDiWindows('linux', '/opt/orca/resources', '/opt/orca/orca', '/home/demo'), [])
})

const MAC: Posto = { sistema: 'darwin', ambiente: {} }
const LINUX: Posto = { sistema: 'linux', ambiente: {} }

test('one list of executables for the reads and for a choice sent: the setting, the app of this system, then PATH', () => {
  assert.deepEqual(eseguibiliCli('', HOME, MAC), [ORCA_APP, 'orca'])
  assert.deepEqual(eseguibiliCli(' ~/bin/orca ', HOME, MAC), [HOME + '/bin/orca', ORCA_APP, 'orca'])
  // The macOS app path is tried on macOS only: on Windows it would be a folder at the root of the disk.
  const app = 'C:\\Users\\demo\\AppData\\Local\\Programs\\orca'
  const win: Posto = { sistema: 'win32', ambiente: {}, risorse: `${app}\\resources`, eseguibile: `${app}\\Orca.exe` }
  assert.deepEqual(eseguibiliCli('', 'C:\\Users\\demo', win), [`${app}\\resources\\bin\\orca.exe`, 'orca'])
  for (const posto of [LINUX, { sistema: 'freebsd', ambiente: {} } as Posto]) assert.equal(eseguibiliCli('', HOME, posto).includes(ORCA_APP), false)
  // The executable that answered the reads is the one a choice is sent with.
  const dip = { ...finte().dip, posto: win }
  const mem = memoriaCli()
  mem.buono = 'orca'
  assert.equal(eseguibileBuono(dip, '', mem), 'orca')
  assert.equal(eseguibileBuono(dip, '', memoriaCli()), `C:\\Users\\demo\\AppData\\Local\\Programs\\orca\\resources\\bin\\orca.exe`)
})

test('on Linux the CLI is looked for in the shim Orca keeps, then in the installed app, then as `orca-ide`', () => {
  const candidates = cliDiLinux('/home/demo', 'linux', { ORCA_USER_DATA_PATH: '/home/demo/.xdg/orca' }, '/opt/Orca/resources', '/usr/lib/orca-ide/app.asar.unpacked/out/main/plugin-host-entry.js')
  assert.equal(candidates[0], '/home/demo/.xdg/orca/linux-orca-cli-shim/orca')
  assert.equal(candidates[1], '/home/demo/.config/orca/linux-orca-cli-shim/orca')
  assert.ok(candidates.includes('/opt/Orca/resources/bin/orca-ide'))
  assert.ok(candidates.includes('/usr/lib/orca-ide/bin/orca-ide'))
  assert.equal(candidates.at(-1), '/home/demo/.local/bin/orca-ide')
  assert.equal(new Set(candidates).size, candidates.length)
  // Orca before 1.4.280 does not give its data folder: the default one is tried, once.
  assert.equal(cliDiLinux('/home/demo', 'linux', { ORCA_USER_DATA_PATH: '   ' }, '', '')[0], '/home/demo/.config/orca/linux-orca-cli-shim/orca')
  assert.equal(cliDiLinux('/home/demo', 'linux', { ORCA_USER_DATA_PATH: '/home/demo/.config/orca' }, '', '').filter((c) => c.endsWith('linux-orca-cli-shim/orca')).length, 1)
  assert.deepEqual(cliDiLinux('/Users/demo', 'darwin', {}, '/Applications/Orca.app/Contents/Resources', ''), [])
  assert.deepEqual(cliDiLinux('C:\\Users\\demo', 'win32', {}, '', ''), [])
})

test('on Linux a bare `orca` is never run, not even last: there it is the GNOME screen reader', async () => {
  for (const posto of [LINUX, { sistema: 'linux', ambiente: { ORCA_USER_DATA_PATH: '/home/demo/.config/orca', PATH: '/usr/bin' }, risorse: '/opt/Orca/resources' } as Posto]) {
    const lista = eseguibiliCli('', '/home/demo', posto)
    assert.equal(lista.at(-1), 'orca-ide')
    assert.equal(lista.includes('orca'), false)
    assert.equal(lista.includes('/home/demo/.local/bin/orca'), false)
    assert.equal(lista.includes('/usr/bin/orca'), false)
  }
  // The setting comes first, whatever it says, with the home folder spelled out.
  assert.equal(eseguibiliCli('~/bin/my-orca', '/home/demo', LINUX)[0], '/home/demo/bin/my-orca')
  // A worker where nothing answers tries every candidate and still never the bare name.
  const f = finte()
  const provati: string[] = []
  f.dip.posto = LINUX
  f.dip.lancia = async (eseguibile) => {
    provati.push(eseguibile)
    throw Object.assign(new Error('spawn ' + eseguibile + ' ENOENT'), { code: 'ENOENT' })
  }
  const { worker } = await monta(f)
  assert.equal((await worker.request('regia.aggiorna')).fonti.cli.ok, false)
  assert.ok(provati.includes('orca-ide') && !provati.includes('orca'), provati.join())
})

/**
 * `bot list` as a hung paired server makes it: the CLI is killed by the deadline (`stato.lenta`, which a test flips; it starts
 * hung). Every command that also asks the paired servers would hang the same way, so none is a way round: what the panel shows
 * meanwhile is the last full list.
 */
function conListaCheNonRisponde(opzioni: { killed?: boolean } = { killed: true }) {
  const f = finte()
  const demo = f.dip.lancia
  const log: { eseguibile: string; comando: string; scadenza?: number }[] = []
  const stato = { lenta: true }
  f.dip.lancia = async (eseguibile, argomenti, scadenzaMs) => {
    const comando = argomenti.filter((a) => a !== '--json').join(' ')
    log.push({ eseguibile, comando, scadenza: scadenzaMs })
    if (comando === 'bot list' && stato.lenta) throw Object.assign(new Error('Command failed'), opzioni.killed ? { killed: true, signal: 'SIGTERM' } : { code: 'ENOENT' })
    return demo(eseguibile, argomenti, scadenzaMs)
  }
  return { f, log, stato }
}
const botsLocali = () => (demoCli(NOW) as any)['bot list'].bots as any[]

test('a `bot list` that hangs does not take the panel down: the last full list shows, the notice says why, and it is asked again in the background a minute later', async () => {
  const { f, log, stato } = conListaCheNonRisponde()
  const mem = memoriaCli()
  let ora = NOW
  f.dip.adesso = () => ora
  // The first round: `bot list` answers, and its list is kept.
  stato.lenta = false
  const cero = await leggiCliAGiri(f.dip, '', mem, { tutto: true })
  assert.equal(cero.parziale, undefined)
  // Then it hangs. The next round asks it once, with its deadline, and is killed.
  stato.lenta = true
  ora += 4000
  const uno = await leggiCliAGiri(f.dip, '', mem, { quanti: 1, scadenzaBotMs: 3000 })
  assert.deepEqual(uno.bots.map((b: any) => b.id).sort(), botsLocali().map((b) => b.id).sort())
  assert.deepEqual(uno.parziale, { secondi: 3, da: NOW })
  assert.deepEqual(log.filter((l) => l.comando === 'bot list').map((l) => l.scadenza).slice(-1), [3000])
  // The bots' own items, work and chats still come: the rest of the round ran.
  assert.ok(log.some((l) => l.comando.startsWith('bot item list --bot ')))
  // The next rounds (every 4 s) do not pay the deadline again, and the notice stays.
  const antes = log.filter((l) => l.comando === 'bot list').length
  ora += 4000
  const due = await leggiCliAGiri(f.dip, '', mem, { quanti: 1, scadenzaBotMs: 3000 })
  assert.equal(log.filter((l) => l.comando === 'bot list').length, antes)
  assert.deepEqual(due.parziale, { secondi: 3, da: NOW })
  // A minute after it was killed the full list is asked for again IN THE BACKGROUND: the round does not wait for it.
  ora += RIPROVA_BOT_MS
  stato.lenta = false
  const tre = await leggiCliAGiri(f.dip, '', mem, { quanti: 1, scadenzaBotMs: 3000 })
  assert.equal(log.filter((l) => l.comando === 'bot list').length, antes + 1)
  assert.deepEqual(tre.parziale, { secondi: 3, da: NOW })
  // It answered: the next round has the full list and no notice, and does not ask a third time.
  await mem.sonda
  ora += 4000
  const quattro = await leggiCliAGiri(f.dip, '', mem, { quanti: 1 })
  assert.equal(quattro.parziale, undefined)
  assert.equal(mem.lista, null)
  assert.equal(log.filter((l) => l.comando === 'bot list').length, antes + 1)
  // A background try that is killed again keeps the old list and the notice, and waits another minute.
  const otra = conListaCheNonRisponde()
  const m2 = memoriaCli()
  let ora2 = NOW
  otra.f.dip.adesso = () => ora2
  otra.stato.lenta = false
  await leggiCliAGiri(otra.f.dip, '', m2, { tutto: true })
  otra.stato.lenta = true
  ora2 += 4000
  await leggiCliAGiri(otra.f.dip, '', m2, { tutto: true })
  ora2 += RIPROVA_BOT_MS
  await leggiCliAGiri(otra.f.dip, '', m2, { quanti: 1 })
  await m2.sonda
  assert.equal(m2.ultima?.nuova, false)
  assert.equal(m2.lista?.quando, ora2)
  assert.deepEqual((await leggiCliAGiri(otra.f.dip, '', m2, { quanti: 1 })).parziale, { secondi: 10, da: NOW })
})

test('the retry of a hung bot list never holds a round: the round returns while the retry is still pending', async () => {
  const { f, stato } = conListaCheNonRisponde()
  const mem = memoriaCli()
  let ora = NOW
  f.dip.adesso = () => ora
  stato.lenta = false
  await leggiCliAGiri(f.dip, '', mem, { tutto: true })
  stato.lenta = true
  ora += 4000
  await leggiCliAGiri(f.dip, '', mem, { tutto: true })
  const real = f.dip.lancia
  // From now on bot list hangs for good (never answers); the rest answers.
  f.dip.lancia = (e, a, s) => (a.includes('list') && a[0] === 'bot' && a.length <= 3 ? new Promise<string>(() => {}) : real(e, a, s))
  ora += RIPROVA_BOT_MS
  const ronda = await Promise.race([leggiCliAGiri(f.dip, '', mem, { quanti: 1 }), new Promise<string>((r) => setTimeout(() => r('held'), 1500))])
  assert.notEqual(ronda, 'held')
  assert.ok(mem.sonda, 'the retry is running in the background')
})

test('a `bot list` killed by its deadline is not tried again with the next executable', async () => {
  const { f, log, stato } = conListaCheNonRisponde()
  const mem = memoriaCli()
  stato.lenta = false
  await leggiCliAGiri(f.dip, '/custom/orca', mem, { tutto: true })
  stato.lenta = true
  log.length = 0
  await leggiCliAGiri(f.dip, '/custom/orca', mem, { tutto: true })
  // One executable answered the deadline: the others would only wait the same time again.
  assert.equal(new Set(log.filter((l) => l.comando === 'bot list').map((l) => l.eseguibile)).size, 1)
  assert.equal(log.find((l) => l.comando === 'bot list')?.eseguibile, '/custom/orca')
  // The rest of the round goes to that same executable.
  assert.equal(log.find((l) => l.comando === 'worktree ps --limit 300')?.eseguibile, '/custom/orca')
  // An executable that is not there (not a deadline) does let the next one try.
  const falta = conListaCheNonRisponde({ killed: false })
  await leggiCliAGiri(falta.f.dip, '/custom/orca', memoriaCli(), { tutto: true }).catch(() => {})
  assert.ok(new Set(falta.log.filter((l) => l.comando === 'bot list').map((l) => l.eseguibile)).size > 1)
})

test('worker: a hung `bot list` after a full one shows the last full list and an amber notice, not the red banner or "data stalled"', async () => {
  const { f, stato } = conListaCheNonRisponde()
  stato.lenta = false
  let ora = NOW - 120_000
  f.dip.adesso = () => ora
  const { worker } = await monta(f)
  assert.equal((await worker.request('regia.aggiorna')).fonti.cli.parziale, undefined)
  // Two minutes later `bot list` hangs: the list from two minutes ago stays, marked.
  stato.lenta = true
  ora = NOW
  const q = await worker.request('regia.aggiorna')
  assert.equal(q.fonti.cli.ok, true)
  assert.deepEqual(q.fonti.cli.parziale, { secondi: 10, da: NOW - 120_000 })
  assert.equal(q.bot.length, 6)
  const V = await import('../panel/viste.js')
  const html = V.fonti(q, NOW)
  assert.ok(html.includes('class="fonte avviso"'), html)
  assert.ok(html.includes('the last full list, read 2 min ago'), html)
  assert.ok(!html.includes('guasto') && !html.includes('not answering'), html)
  assert.ok(!voceBarra(q).text.includes('stalled'))
})

test('worker: a worker that starts while `bot list` hangs has no list to keep: the red banner, until the background ask is answered', async () => {
  const { f, stato } = conListaCheNonRisponde()
  const { worker } = await monta(f)
  const q = await worker.request('regia.aggiorna')
  assert.equal(q.fonti.cli.ok, false)
  assert.equal(q.fonti.cli.parziale, undefined)
  const V = await import('../panel/viste.js')
  assert.ok(V.fonti(q, NOW).includes('not answering'))
  stato.lenta = false
  assert.equal((await worker.request('regia.aggiorna')).fonti.cli.ok, true)
})

test('"data stalled" only when no source is alive: the plugin API alone keeps the status bar from saying it', () => {
  const sinCli = (workspaces: any[] | null) => componi({ adesso: NOW, cli: { parte: null, quando: null, errore: 'no CLI' }, motore: { parte: null, errore: null }, motoreSpento: true, api: { workspaces }, botInArrivo: [], casa: HOME, opzioni: NEUTRE })
  // Nothing alive: stalled, in red.
  const muerto = voceBarra(sinCli(null))
  assert.deepEqual([muerto.text, muerto.tone], [`${NOME} · data stalled`, 'danger'])
  // The CLI is down but Orca's own window answers: a warning that says what is stale, not "stalled".
  const vivo = voceBarra(sinCli([{ id: 'w1', path: HOME + '/code/x', displayName: 'x', status: 'working' }]))
  assert.equal(vivo.tone, 'warning')
  assert.ok(!vivo.text.includes('stalled'), vivo.text)
  assert.ok(vivo.tooltip.includes('Orca window'), vivo.tooltip)
  // A state file that was asked for and does not answer is a failure of its own: red, as before.
  const conFile = voceBarra(componi({ adesso: NOW, cli: { parte: null, quando: null, errore: 'no CLI' }, motore: { parte: null, errore: 'ENOENT' }, api: { workspaces: [{ id: 'w1', path: HOME + '/code/x', displayName: 'x', status: 'working' }] }, botInArrivo: [], casa: HOME, opzioni: NEUTRE }))
  assert.equal(conFile.tone, 'danger')
})

test('after a hung `bot list`, a CLI that is gone is said so within a minute: the kept list does not hide it for ever', async () => {
  const s: { stato: 'viva' | 'ferma' | 'sparita' } = { stato: 'viva' }
  const f = finte()
  const demo = f.dip.lancia
  f.dip.lancia = async (e, a, t) => {
    if (s.stato === 'sparita') throw Object.assign(new Error('spawn ' + e + ' ENOENT'), { code: 'ENOENT' })
    if (s.stato === 'ferma' && a[0] === 'bot' && a[1] === 'list') throw Object.assign(new Error('Command failed'), { killed: true, signal: 'SIGTERM' })
    return demo(e, a, t)
  }
  const mem = memoriaCli()
  let ora = NOW
  f.dip.adesso = () => ora
  const giro = async (dopo: number, tutto = false) => {
    ora += dopo
    try {
      const g = await leggiCliAGiri(f.dip, '', mem, { tutto, quanti: 1 })
      await mem.sonda
      return g.parziale ? 'vecchia' : 'buona'
    } catch {
      await mem.sonda
      return 'errore'
    }
  }
  assert.equal(await giro(0, true), 'buona')
  s.stato = 'ferma'
  assert.equal(await giro(4_000), 'vecchia')
  // Orca is closed. The background ask finds it a minute later, and the round after says it.
  s.stato = 'sparita'
  await giro(RIPROVA_BOT_MS)
  assert.equal(await giro(4_000), 'errore')
  assert.equal(await giro(RIPROVA_BOT_MS), 'errore')
  // It comes back: the next round reads it again.
  s.stato = 'viva'
  assert.equal(await giro(4_000), 'buona')
  // The same for a Refresh that finds the CLI gone: the rounds after it do not go back to the old list.
  s.stato = 'ferma'
  assert.equal(await giro(4_000), 'vecchia')
  s.stato = 'sparita'
  assert.equal(await giro(4_000, true), 'errore')
  assert.equal(await giro(4_000), 'errore')
})

test('a queue holder set by name: at the first round another bot\'s hung items do not leave the queue empty', async () => {
  const f = finte()
  const demo = f.dip.lancia
  let fermato = false
  f.dip.lancia = async (e, a, t) => {
    if (!fermato && a[0] === 'bot' && a[1] === 'item' && a.includes(BOTS.atlas.id)) {
      fermato = true
      throw Object.assign(new Error('Command failed'), { killed: true, signal: 'SIGTERM' })
    }
    return demo(e, a, t)
  }
  const { worker } = await monta(f, { queueBot: 'Pixel' })
  const q = await worker.request('regia.aggiorna')
  assert.ok(fermato)
  assert.deepEqual([q.coda.bot, q.coda.presente], ['Pixel', true])
  assert.ok(q.coda.voci.length > 0, 'the holder\'s items were read')
})

/**
 * The review of the paired-server part, change by change. `muertos(quien)`: the demo CLI, except that a command for which
 * `quien(command)` is true is killed by its deadline (what a paired server that hangs does to `bot list` and to the reads that
 * also ask the paired servers). `quien` may read state the test flips.
 */
function muertos(quien: (comando: string) => boolean) {
  const f = finte()
  const demo = f.dip.lancia
  const log: string[] = []
  f.dip.lancia = async (e, a, s) => {
    const c = a.filter((x) => x !== '--json').join(' ')
    log.push(c)
    if (quien(c)) throw Object.assign(new Error('Command failed'), { killed: true, signal: 'SIGTERM' })
    return demo(e, a, s)
  }
  return { f, log }
}
const cuantos = (log: string[], c: string): number => log.filter((x) => x === c).length
const ECHO = BOTS.echo.id
const PIXEL = BOTS.pixel.id

test('change 1: with no bot homes, one failed `bot list` is retried in the background, and the same worker recovers', async () => {
  const s = { lenta: true }
  const { f, log } = muertos((c) => s.lenta && c === 'bot list')
  f.dip.elenca = async () => {
    throw new Error('ENOENT')
  }
  const mem = memoriaCli()
  let ora = NOW
  f.dip.adesso = () => ora
  await assert.rejects(() => leggiCliAGiri(f.dip, '', mem, { tutto: true }))
  // A minute later the list answers. The round that finds the minute gone starts the retry, whatever it does itself.
  s.lenta = false
  ora += RIPROVA_BOT_MS
  await leggiCliAGiri(f.dip, '', mem, { quanti: 1 }).catch(() => {})
  await mem.sonda
  assert.equal(cuantos(log, 'bot list'), 2)
  // The next round has the list, with no notice: the panel is back without a restart.
  ora += 4000
  const g = await leggiCliAGiri(f.dip, '', mem, { quanti: 1 })
  assert.equal(g.bots.length, 6)
  assert.equal(g.parziale, undefined)
})

test('change 1: the round that takes the list the background ask brought uses the executable that answered it, not the first of the list', async () => {
  // Only `orca` on the PATH is there: the app's own path and the Windows path are not (ENOENT).
  const s = { lenta: true }
  const f = finte()
  const demo = f.dip.lancia
  const usados: string[] = []
  f.dip.posto = MAC
  f.dip.lancia = async (e, a, t) => {
    if (e !== 'orca') throw Object.assign(new Error('spawn ' + e + ' ENOENT'), { code: 'ENOENT' })
    usados.push(a.filter((x) => x !== '--json').join(' '))
    if (s.lenta && a[0] === 'bot' && a[1] === 'list') throw Object.assign(new Error('Command failed'), { killed: true, signal: 'SIGTERM' })
    return demo(e, a, t)
  }
  const mem = memoriaCli()
  let ora = NOW
  f.dip.adesso = () => ora
  await assert.rejects(() => leggiCliAGiri(f.dip, '', mem, { tutto: true }))
  s.lenta = false
  ora += RIPROVA_BOT_MS
  await leggiCliAGiri(f.dip, '', mem, { quanti: 1 }).catch(() => {})
  await mem.sonda
  usados.length = 0
  ora += 4000
  const g = await leggiCliAGiri(f.dip, '', mem, { quanti: 1 })
  assert.equal(g.parziale, undefined)
  assert.ok(g.perBot[BOTS.atlas.id].item?.items?.length > 0, 'the round read the queue with the executable that answers')
  assert.ok(usados.length > 3)
})

test('change 4: a refresh killed right after the background ask answered keeps the list marked, with no clean round in between', async () => {
  const { f, log, stato } = conListaCheNonRisponde()
  const mem = memoriaCli()
  let ora = NOW
  f.dip.adesso = () => ora
  stato.lenta = false
  await leggiCliAGiri(f.dip, '', mem, { tutto: true })
  stato.lenta = true
  ora += 4000
  await leggiCliAGiri(f.dip, '', mem, { tutto: true })
  ora += RIPROVA_BOT_MS
  stato.lenta = false
  await leggiCliAGiri(f.dip, '', mem, { quanti: 1 })
  await mem.sonda
  // The ask was answered, and the person presses Refresh while `bot list` hangs again.
  stato.lenta = true
  ora += 4000
  const antes = log.filter((l) => l.comando === 'bot list').length
  assert.ok((await leggiCliAGiri(f.dip, '', mem, { tutto: true })).parziale)
  assert.equal(log.filter((l) => l.comando === 'bot list').length, antes + 1)
  // The next round has the notice, and does not ask `bot list` in the foreground again.
  ora += 4000
  assert.ok((await leggiCliAGiri(f.dip, '', mem, { quanti: 1 })).parziale)
  assert.equal(log.filter((l) => l.comando === 'bot list').length, antes + 1)
})

test('change 1, kept list: a `bot list` that hangs after it answered shows the last full list, marked as old, paired bots included', async () => {
  const QUILL = 'a0000000-0000-4000-8000-000000000099'
  const s = { lenta: false }
  const { f } = muertos((c) => s.lenta && c === 'bot list')
  const demo = f.dip.lancia
  // A bot of a paired server: in `bot list`, in no home of this computer.
  f.dip.lancia = async (e, a, t) => {
    const r = await demo(e, a, t)
    return a[0] === 'bot' && a[1] === 'list' ? JSON.stringify({ ok: true, result: { bots: [...JSON.parse(r).result.bots, { id: QUILL, name: 'Quill', agent: 'claude', paused: false, specialty: '' }] } }) : r
  }
  const mem = memoriaCli()
  let ora = NOW
  f.dip.adesso = () => ora
  assert.equal((await leggiCliAGiri(f.dip, '', mem, { tutto: true })).bots.length, 7)
  s.lenta = true
  ora += 4000
  const g = await leggiCliAGiri(f.dip, '', mem, { tutto: true })
  assert.ok(g.bots.some((b: any) => b.id === QUILL), 'Quill is still in the list')
  assert.deepEqual(g.parziale, { secondi: 10, da: NOW })
})

test('change 2: a choice sent to a paired server\'s bot is not forgotten while the list is partial, and a second click sends nothing', async () => {
  const QUILL = 'a0000000-0000-4000-8000-000000000099'
  const s = { lenta: false, vacia: false }
  const { f } = muertos((c) => s.lenta && c === 'bot list')
  const demo = f.dip.lancia
  const sage = ((demoCli(NOW) as any)[`bot item list --bot ${BOTS.sage.id}`].items as any[])[0]
  const suyo = { ...sage, uid: 'demo-q1', number: 61, title: 'Pick the cache size' }
  // Quill: a bot of a paired server. Its item asks a question; `s.vacia`: the server answers an empty list for a while.
  f.dip.lancia = async (e, a, t) => {
    const c = a.filter((x) => x !== '--json').join(' ')
    if (c === 'bot list') return JSON.stringify({ ok: true, result: { bots: [...JSON.parse(await demo(e, a, t)).result.bots, { id: QUILL, name: 'Quill', agent: 'claude', paused: false, specialty: '' }] } })
    if (c === `bot item list --bot ${QUILL}`) return JSON.stringify({ ok: true, result: { counts: {}, items: s.vacia ? [] : [suyo] } })
    if (/^bot (work list|chats) --bot a0000000-0000-4000-8000-000000000099$/.test(c)) return JSON.stringify({ ok: true, result: { items: [], workspaces: [], chats: [] } })
    if (c === 'bot item show 61') return JSON.stringify({ ok: true, result: { item: { ...suyo, owner: { botId: QUILL, name: 'Quill' } }, events: [] } })
    return demo(e, a, t)
  }
  const { host, worker } = await monta(f, {}, scelto(BOTS.atlas))
  const clic = { item: `${QUILL}:demo-q1`, evento: 'ev-s6', q: 0, o: 1 }
  const clave = `${QUILL}:demo-q1:ev-s6:0`
  await worker.request('regia.aggiorna')
  assert.equal((await worker.request('regia.scelta', clic)).stato, 'inviata')
  assert.equal(f.invii.length, 1)
  // The paired server hangs, and what still answers from it is an empty queue: the list is partial.
  s.lenta = true
  s.vacia = true
  const parcial = await worker.request('regia.aggiorna')
  assert.ok(parcial.fonti.cli.parziale, 'the list is partial')
  assert.equal(parcial.fonti.cli.errore, null)
  // The choice is still remembered, in the picture and in the plugin's storage.
  assert.ok(clave in ((host.data().storage['scelte.inviate'] ?? {}) as object), 'the sent choice was forgotten')
  // The server answers again, and the same question is back: a second click sends nothing more.
  s.lenta = false
  s.vacia = false
  await worker.request('regia.aggiorna')
  assert.deepEqual(await worker.request('regia.scelta', clic), { stato: 'inviata', o: 1, quando: NOW, gia: true })
  assert.equal(f.invii.length, 1)
})

test('change 3: a slow read of one bot is skipped for that bot only: the same read of the others goes on at the next round', async () => {
  const { f, log } = muertos((c) => c === `bot item list --bot ${ECHO}`)
  const mem = memoriaCli()
  let ora = NOW
  f.dip.adesso = () => ora
  const opz = { tuttiGliItem: false, prioritario: BOTS.atlas.id }
  await leggiCliAGiri(f.dip, '', mem, { ...opz, tutto: true })
  const eco = cuantos(log, `bot item list --bot ${ECHO}`)
  assert.equal(eco, 1)
  // The next round reads every bot's items: Echo's is skipped (slow, for a minute); nobody else's is.
  ora += 4000
  const g = await leggiCliAGiri(f.dip, '', mem, { ...opz, quanti: 99 })
  assert.equal(cuantos(log, `bot item list --bot ${ECHO}`), eco)
  for (const b of [BOTS.atlas, BOTS.sage]) assert.ok(g.perBot[b.id].item?.items?.length > 0, `${b.name}'s items`)
  // A minute after it was killed, Echo's items are asked again.
  ora += RIPROVA_BOT_MS
  await leggiCliAGiri(f.dip, '', mem, { ...opz, quanti: 99 })
  assert.equal(cuantos(log, `bot item list --bot ${ECHO}`), eco + 1)
})

test('change 3: the queue\'s own reads are never skipped: a bot whose items are slow is asked again at the next round', async () => {
  const { f, log } = muertos((c) => c === `bot item list --bot ${ECHO}`)
  const mem = memoriaCli()
  let ora = NOW
  f.dip.adesso = () => ora
  await leggiCliAGiri(f.dip, '', mem, { tutto: true, tuttiGliItem: true })
  const antes = cuantos(log, `bot item list --bot ${ECHO}`)
  ora += 4000
  const g = await leggiCliAGiri(f.dip, '', mem, { quanti: 1, tuttiGliItem: true })
  assert.equal(cuantos(log, `bot item list --bot ${ECHO}`), antes + 1)
  // And nobody else's queue is emptied by it.
  assert.ok(g.perBot[BOTS.sage.id].item?.items?.length > 0)
  assert.ok(g.perBot[BOTS.atlas.id].item?.items?.length > 0)
})

test('change 3: a read that hangs for every bot costs one deadline in a round, not one per bot', async () => {
  const { f, log } = muertos((c) => c.startsWith('bot work list --bot '))
  const mem = memoriaCli()
  let ora = NOW
  f.dip.adesso = () => ora
  const g = await leggiCliAGiri(f.dip, '', mem, { tutto: true })
  const lavori = () => log.filter((c) => c.startsWith('bot work list --bot '))
  assert.equal(lavori().length, 1)
  // Everything else was read for every bot.
  assert.equal(log.filter((c) => c.startsWith('bot chats --bot ')).length, g.bots.length)
  // The next round: the bot that was killed is skipped for its minute, and the next one is tried: one more deadline, not more.
  ora += 4000
  await leggiCliAGiri(f.dip, '', mem, { quanti: 99 })
  assert.equal(lavori().length, 2)
  assert.notEqual(lavori()[0], lavori()[1])
})

test('change 4: refresh asks `bot list` again every time, however recently it was killed, and the slow per-bot reads with it', async () => {
  const s = { lenta: false }
  const { f, log } = muertos((c) => (s.lenta && c === 'bot list') || c === `bot work list --bot ${PIXEL}`)
  const { worker } = await monta(f)
  const uno = await worker.request('regia.aggiorna')
  assert.equal(uno.fonti.cli.parziale, undefined)
  assert.equal(cuantos(log, `bot work list --bot ${PIXEL}`), 1)
  // The paired server hangs. Refresh, and refresh again at once: `bot list` and Pixel's slow read are asked each time.
  s.lenta = true
  await worker.request('regia.aggiorna')
  await worker.request('regia.aggiorna')
  assert.equal(cuantos(log, 'bot list'), 3)
  assert.equal(cuantos(log, `bot work list --bot ${PIXEL}`), 3)
  // The server is back: the very next refresh shows the full list and no notice.
  s.lenta = false
  const cuatro = await worker.request('regia.aggiorna')
  assert.equal(cuantos(log, 'bot list'), 4)
  assert.equal(cuatro.fonti.cli.ok, true)
  assert.equal(cuatro.fonti.cli.parziale, undefined)
  assert.equal(cuatro.bot.length, 6)
})

test('a sent choice is forgotten only after a real read of its items, and a bot of another computer does not stop that', async () => {
  // A bot of a paired server: `bot list` has it, and this computer cannot read its items.
  const LONTANO = 'a0000000-0000-4000-8000-000000000077'
  const f = finte()
  const demo = f.dip.lancia
  const stato = { chiusa: false, guasta: false }
  f.dip.lancia = async (e, argomenti) => {
    const c = argomenti.filter((a) => a !== '--json').join(' ')
    if (c.includes(LONTANO)) return JSON.stringify({ ok: false, error: { code: 'invalid_argument', message: 'No bot named ' + LONTANO } })
    if (c === `bot item list --bot ${BOTS.atlas.id}`) {
      if (stato.guasta) throw new Error('Command failed: runtime_unavailable')
      if (stato.chiusa) return JSON.stringify({ ok: true, result: { counts: {}, items: [] } })
    }
    const r = await demo(e, argomenti)
    if (c !== 'bot list') return r
    const lista = JSON.parse(r)
    lista.result.bots.push({ id: LONTANO, name: 'Faraway', agent: 'claude', paused: false, specialty: '', server: { name: 'hub', on: 'hub' } })
    return JSON.stringify(lista)
  }
  const sua = `${LONTANO}:demo-1:ev-1:0`
  const { host, worker } = await monta(f, {}, { ...scelto(BOTS.atlas), 'scelte.inviate': { [sua]: { o: 0, quando: 1 } } })
  const salvate = () => Object.keys((host.data().storage['scelte.inviate'] ?? {}) as object)
  const chiave = `${DODICI.item}:ev-12:0`
  await worker.request('regia.aggiorna')
  assert.equal((await worker.request('regia.scelta', DODICI)).stato, 'inviata')
  assert.deepEqual(salvate().sort(), [chiave, sua].sort())
  // A read that goes wrong forgets nothing.
  stato.guasta = true
  await worker.request('regia.aggiorna')
  assert.ok(salvate().includes(chiave))
  // Read for real, and the question is gone: forgotten. The one about the other computer's bot stays.
  stato.guasta = false
  stato.chiusa = true
  await worker.request('regia.aggiorna')
  assert.deepEqual(salvate(), [sua])
})

test('worker, nothing configured: a full picture, no state file looked for, read-only commands only', async () => {
  const f = finte()
  const { host, worker } = await monta(f)
  const q = await worker.request('regia.aggiorna')
  assert.equal(q.fonti.cli.ok, true)
  assert.deepEqual(q.bot.map((b: { nome: string }) => b.nome), ['Atlas', 'Echo', 'Pixel', 'Nova', 'Sage', 'Bolt'])
  assert.equal(q.coda.diTutti, true)
  assert.equal(q.fermo, false)
  // The optional state file is off: not an error, and nothing outside the bot homes is read or watched.
  assert.deepEqual([q.fonti.motore.spento, q.fonti.motore.ok, q.fonti.motore.errore], [true, false, null])
  assert.ok(f.letti.every((p) => /\/\.orca\/bots\/[a-z]+\/bot\.json$/.test(p)), f.letti.join())
  assert.ok(f.guardati.every((c) => c.startsWith(HOME + '/.orca/bots') || c === HOME + '/.config/orca'), f.guardati.join())
  // Only the fixed list of read commands, each with --json, and a bot only by its id.
  const ammessi = Object.values(COMANDI).map((c) => c.filter((a) => a !== '{bot}').join(' '))
  for (const argomenti of f.lanci) {
    assert.equal(argomenti.at(-1), '--json')
    const senzaBot = argomenti.filter((a) => a !== '--json' && !/^[0-9a-f-]{36}$/.test(a)).join(' ')
    assert.ok(ammessi.includes(senzaBot), argomenti.join(' '))
  }
  // Only these host methods: nothing that writes to a terminal, starts an agent or reads automations.
  const ammesse = new Set(['workspace.readContext', 'workspace.list', 'statusBar.update', 'notifications.show', 'storage.get', 'storage.set', 'settings.get'])
  assert.deepEqual(host.calls.map((c: { method: string }) => c.method).filter((m: string) => !ammesse.has(m)), [])
  assert.equal((host.callsOf('statusBar.update').at(-1) as { id: string }).id, 'status')
  assert.deepEqual(worker.refusals, [])
})

test('worker, with settings: the chosen bot holds the queue, animations off reaches the panel', async () => {
  const f = finte()
  const { worker } = await monta(f, { queueBot: '👑 atlas', animations: 'off', expectedBots: 'Quill, Atlas', laneOrder: 'Orbit API' })
  const q = await worker.request('regia.aggiorna')
  assert.deepEqual([q.coda.diTutti, q.coda.bot, q.coda.presente], [false, 'Atlas', true])
  assert.equal(q.coda.progetti[0], 'Orbit API')
  assert.equal(q.fermo, true)
  // A bot that exists is not "not there yet".
  assert.deepEqual(q.botInArrivo, ['Quill'])
})

test('worker: with no panel open the CLI is read once a minute and events add no reads; a panel that opens gets a read at once', async () => {
  const f = finte()
  let ora = NOW
  f.dip.adesso = () => ora
  const { worker } = await monta(f)
  const aTempo = async () => {
    f.timer.at(-1)!.fn()
    await new Promise((r) => setTimeout(r, 40))
  }
  // The first round, with nobody looking: everything is read, then the worker rests for a minute.
  await aTempo()
  const intero = f.lanci.length
  assert.ok(intero > 0)
  assert.equal(f.timer.at(-1)!.ms, GIRO_A_RIPOSO_MS)
  // An agent changes status while resting: nothing is launched, nothing is booked sooner.
  ora += 5000
  await worker.emit('agent.status.changed', { workspaceId: null, paneKey: 'p1', state: 'waiting', receivedAt: ora })
  await new Promise((r) => setTimeout(r, 40))
  assert.equal(f.lanci.length, intero)
  assert.equal(f.timer.at(-1)!.ms, GIRO_A_RIPOSO_MS)
  // A minute after the last read the timed round reads the CLI, and the next one is a minute away again.
  ora += GIRO_A_RIPOSO_MS - 5000
  await aTempo()
  const riposo = f.lanci.length - intero
  assert.ok(riposo > 0 && riposo < intero, String(riposo))
  assert.equal(f.timer.at(-1)!.ms, GIRO_A_RIPOSO_MS)
  // The panel opens: it gets the picture it asked for, a normal round follows at once, then a round every 4 seconds.
  ora += 10_000
  assert.ok(await worker.request('regia.quadro'))
  assert.ok(f.timer.at(-1)!.ms < GIRO_CLI_MS)
  const prima = f.lanci.length
  await aTempo()
  assert.ok(f.lanci.length - prima > 0 && f.lanci.length - prima < intero, String(f.lanci.length - prima))
  assert.equal(f.timer.at(-1)!.ms, GIRO_CLI_MS)
})

test('worker: the pause runs from the end of a slow round, and an Orca event adds no round of its own', async () => {
  const f = finte()
  let ora = NOW
  f.dip.adesso = () => ora
  const lancia = f.dip.lancia
  // Every command takes a second: a round takes far longer than the four-second pause.
  f.dip.lancia = async (eseguibile, argomenti, scadenza) => {
    ora += 2000
    return lancia(eseguibile, argomenti, scadenza)
  }
  // The settings can be held back: the moment when a round has started and has not read anything yet.
  let trattieni: Promise<void> | undefined
  const host = mockHost({ results: { 'workspace.list': { workspaces: [], truncated: false }, 'statusBar.update': { ok: true }, 'notifications.show': { delivered: true } } })
  const lento = (orca: any) => avvia({ ...orca, settings: { ...orca.settings, get: async (chiave: string) => (await trattieni, orca.settings.get(chiave)) } }, f.dip)
  const worker = await mountWorker({ default: lento, deactivate }, { host, events: ['agent.status.changed', 'workspace.changed', 'workspace.created', 'workspace.removed'], commands: ['show'] })
  attivo = worker
  const evento = () => worker.emit('agent.status.changed', { workspaceId: null, paneKey: 'p1', state: 'working', receivedAt: ora })
  // A panel is open. The first round took many seconds, and the next one is still a whole pause away.
  await worker.request('regia.quadro')
  assert.ok(ora - NOW > GIRO_CLI_MS, String(ora - NOW))
  assert.equal(f.timer.at(-1)!.ms, GIRO_CLI_MS)
  // The panel reads the new picture, as it does after every round. Right after the round an event books nothing.
  await worker.request('regia.quadro')
  const prenotati = f.timer.length
  await evento()
  assert.equal(f.timer.length, prenotati)
  // The timed round starts, and an event arrives before it has read anything: no round right behind it.
  ora += GIRO_CLI_MS
  let sblocca = () => {}
  trattieni = new Promise((r) => (sblocca = r))
  f.timer.at(-1)!.fn()
  await evento()
  sblocca()
  await new Promise((r) => setTimeout(r, 40))
  assert.equal(f.timer.length, prenotati + 1)
  assert.equal(f.timer.at(-1)!.ms, GIRO_CLI_MS)
})

test('worker, with a state file: only that file is read, and only its folder is watched', async () => {
  const stato = HOME + '/notes/state.json'
  const f = finte({ [stato]: JSON.stringify({ aggiornato: new Date(NOW - 2000).toISOString(), progetti: [], incroci: [], conteggi: {} }) })
  const { worker } = await monta(f, { stateFile: '~/notes/state.json' })
  const q = await worker.request('regia.aggiorna')
  assert.deepEqual([q.fonti.motore.spento, q.fonti.motore.ok], [false, true])
  assert.ok(f.letti.includes(stato))
  assert.ok(f.guardati.includes(HOME + '/notes'))
  assert.ok(f.letti.every((p) => p === stato || /\/\.orca\/bots\/[a-z]+\/bot\.json$/.test(p)), f.letti.join())
})

test('Windows mascot paths include Orca resources and macOS retains its app path', () => {
  const windows = mascotteOrca('win32', {
    LOCALAPPDATA: 'C:\\Users\\demo\\AppData\\Local',
    ProgramFiles: 'C:\\Program Files',
    'ProgramFiles(x86)': 'C:\\Program Files (x86)'
  }, '', '')
  assert.deepEqual(windows, [
    'C:\\Users\\demo\\AppData\\Local\\Programs\\orca\\resources\\app.asar.unpacked\\out\\renderer\\assets',
    'C:\\Program Files\\orca\\resources\\app.asar.unpacked\\out\\renderer\\assets',
    'C:\\Program Files (x86)\\orca\\resources\\app.asar.unpacked\\out\\renderer\\assets'
  ])
  assert.deepEqual(mascotteOrca('win32', { LOCALAPPDATA: 'D:\\Local' }, '', ''), [
    'D:\\Local\\Programs\\orca\\resources\\app.asar.unpacked\\out\\renderer\\assets'
  ])
  assert.deepEqual(mascotteOrca('win32', {}, '', ''), [])
  assert.deepEqual(mascotteOrca('darwin', {}), ['/Applications/Orca.app/Contents/Resources/app.asar.unpacked/out/renderer/assets'])
})

test('on Windows the mascots are read from the Orca that runs the plugin first, wherever it is installed', () => {
  // Orca gives a worker no `ProgramFiles`: an install there is found only through the app that runs it.
  const app = 'D:\\Apps\\Orca'
  const assets = `${app}\\resources\\app.asar.unpacked\\out\\renderer\\assets`
  assert.deepEqual(mascotteOrca('win32', {}, `${app}\\resources`, `${app}\\Orca.exe`), [assets])
  assert.deepEqual(mascotteOrca('win32', {}, '', `${app}\\Orca.exe`), [assets])
  const prima = mascotteOrca('win32', { LOCALAPPDATA: 'D:\\Local' }, `${app}\\resources`, '')
  assert.deepEqual(prima, [assets, 'D:\\Local\\Programs\\orca\\resources\\app.asar.unpacked\\out\\renderer\\assets'])
})

test('a bot\'s mascot is read from the Orca app on this machine, and only a plain, safe SVG is accepted', async () => {
  const cartella = '/Applications/Fake.app/assets'
  const svg = (dentro: string) => new TextEncoder().encode(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 8 8">${dentro}</svg>`)
  const con = (nomi: Record<string, Uint8Array>, collegamento = false, assets = cartella): Dipendenze => ({
    ...finte().dip,
    elenca: async (c) => (c === assets ? Object.keys(nomi) : []),
    stato: async (p) => {
      const b = nomi[p.slice(assets.length + 1)]
      if (!b) throw new Error('ENOENT')
      return { file: !collegamento, byte: b.length, modificato: 5 }
    },
    leggiByte: async (p) => nomi[p.slice(assets.length + 1)]
  })
  const buono = svg('<path d="M0 0h8v8z"/>')
  const windowsAssets = mascotteOrca('win32', { LOCALAPPDATA: 'C:\\Users\\demo\\AppData\\Local' })[0]
  const windowsMascot = await leggiMascotta(con({ 'N1-AbCdEf12.svg': buono }, false, windowsAssets), 'N1', null, [windowsAssets])
  assert.equal(windowsMascot?.url.startsWith('data:image/svg+xml;base64,'), true)
  const letta = await leggiMascotta(con({ 'N1-AbCdEf12.svg': buono, 'N1-cut-AbCdEf12.webp': buono }), 'N1', null, [cartella])
  assert.equal(letta?.url.startsWith('data:image/svg+xml;base64,'), true)
  assert.equal(letta?.impronta, `mascot:N1-AbCdEf12.svg:${buono.length}:5`)
  // The same file is not read twice.
  assert.equal(await leggiMascotta(con({ 'N1-AbCdEf12.svg': buono }), 'N1', letta, [cartella]), letta)
  // Not there, another id, an id that is not an id, a link, a script, an outside resource: no picture.
  assert.equal(await leggiMascotta(con({ 'B1-AbCdEf12.svg': buono }), 'N1', null, [cartella]), null)
  assert.equal(await leggiMascotta(con({ 'N1-AbCdEf12.svg': buono }), '../N1', null, [cartella]), null)
  assert.equal(await leggiMascotta(con({ 'N1-AbCdEf12.svg': buono }, true), 'N1', null, [cartella]), null)
  for (const cattivo of ['<script>1</script>', '<image href="' + 'https:' + '//example.org/x.png"/>', '<rect onload="x()"/>', '<foreignObject/>']) {
    assert.equal(await leggiMascotta(con({ 'N1-AbCdEf12.svg': svg(cattivo) }), 'N1', null, [cartella]), null, cattivo)
  }
  assert.equal(await leggiMascotta(con({}), 'N1', null, ['/no/such/folder']), null)
})

// ---------- client and server: this machine shows, a paired Orca server holds the bots ----------

/** A stand-in CLI for a laptop paired with the server `hub`: the bots live there, one workspace lives here. */
function conServer(opzioni: { muto?: boolean } = {}): Finte & { eseguibili: string[]; stato: { muto: boolean } } {
  const f = finte()
  const cli = demoCli(NOW) as Record<string, any>
  const eseguibili: string[] = []
  const stato = { muto: Boolean(opzioni.muto) }
  const rifiuto = (messaggio: string, code = 'invalid_argument') => JSON.stringify({ ok: false, error: { code, message: messaggio } })
  f.dip.posto = { sistema: 'linux', ambiente: {}, risorse: '/opt/orca-app/resources' }
  f.dip.lancia = async (eseguibile, argomenti) => {
    eseguibili.push(eseguibile)
    f.lanci.push(argomenti)
    const i = argomenti.indexOf('--environment')
    const server = i >= 0 ? argomenti[i + 1] : ''
    const chiave = argomenti.filter((a, n) => a !== '--json' && (i < 0 || (n !== i && n !== i + 1))).join(' ')
    if (server) {
      if (server !== 'hub') return rifiuto('Unknown Orca server in --environment ' + server)
      if (stato.muto) throw Object.assign(new Error('Command failed: timed out'), { killed: true, signal: 'SIGTERM' })
      if (chiave === 'orchestration worker-list') return JSON.stringify({ ok: true, result: { workers: [] } })
      return chiave in cli ? JSON.stringify({ ok: true, result: cli[chiave] }) : rifiuto('unknown command')
    }
    // This machine's Orca: it lists the server's bots, and says which server it left out of `worktree ps`.
    if (chiave === 'bot list') return JSON.stringify({ ok: true, result: { bots: cli[chiave].bots.map((b: any) => ({ ...b, server: { name: 'hub', on: 'hub' } })), unreachable: [] } })
    if (chiave === 'worktree ps --limit 300')
      return JSON.stringify({ ok: true, result: { worktrees: [{ workspaceKind: 'git', repo: 'Scratch', displayName: 'main', path: HOME + '/scratch', branch: 'refs/heads/main', status: 'inactive', agents: [] }], hostScope: { hostIds: ['local'], omittedHostSelectors: [{ hostId: 'runtime:hub-id', selector: '--environment hub' }] } } })
    if (chiave === 'automations list') return JSON.stringify({ ok: true, result: { automations: [] } })
    if (chiave === 'orchestration inbox --limit 40 --full') return JSON.stringify({ ok: true, result: { messages: [] } })
    if (chiave === 'orchestration worker-list') return JSON.stringify({ ok: true, result: { workers: [] } })
    return rifiuto('No bot named ' + argomenti[argomenti.indexOf('--bot') + 1])
  }
  return { ...f, eseguibili, stato }
}
const alServer = (f: Finte): string[][] => f.lanci.filter((a) => a.includes('--environment'))
const senzaJson = (a: string[]): string => a.filter((x) => x !== '--json').join(' ')
/** The pick of the «Paired servers» menu, as the plugin keeps it in its own storage. */
const letti = (via: string) => ({ 'server.scelto': { via, nome: via === '*' ? '' : via } })

test('paired servers are off until picked in the panel: nothing is asked of a server, and the menu knows which there are', async () => {
  const f = conServer()
  const { host, worker } = await monta(f)
  const q = await worker.request('regia.aggiorna')
  assert.deepEqual(alServer(f), [])
  assert.equal(q.serverScelto, undefined)
  assert.deepEqual(q.fonti.cli.server, [{ via: 'hub', nome: 'hub', letto: false, ok: false }])
  // The bots of the server are listed, and nothing is asked about them: not on this computer either.
  assert.equal(q.bot.length, 6)
  assert.ok(q.bot.every((b: any) => b.server.via === 'hub' && b.item.length === 0))
  assert.deepEqual([...new Set(f.lanci.map(senzaJson))].sort(), ['automations list', 'bot list', 'orchestration inbox --limit 40 --full', 'orchestration worker-list', 'worktree ps --limit 300'])
  // A server that is not read is not a server that is silent.
  const V = await import('../panel/viste.js')
  assert.ok(!V.fonti(q, NOW).includes('not answering'))
  const menu = V.panoramica(q, NOW, {})
  assert.ok(menu.includes('data-server-scelto') && menu.includes('<option value="" selected>Paired servers: off</option>') && menu.includes('<option value="hub">Paired servers: hub</option>'), menu.slice(-600))
  assert.ok(menu.includes('Off: only this computer is read'))
  // No setting of the manifest turns it on.
  assert.equal(Object.keys(host.data().storage).includes('server.scelto'), false)
})

test('on Orca without paired servers there is no menu and nothing new in the picture', async () => {
  const f = finte()
  const { worker } = await monta(f)
  const q = await worker.request('regia.aggiorna')
  assert.equal('server' in q.fonti.cli, false)
  assert.equal('serverScelto' in q, false)
  const V = await import('../panel/viste.js')
  assert.ok(!V.panoramica(q, NOW, {}).includes('data-server-scelto'))
})

test('worker, a paired server picked in the menu: its bots, workspaces, messages and automations are read from it and joined with this machine', async () => {
  const f = conServer()
  const { host, worker } = await monta(f)
  await worker.request('regia.aggiorna')
  // Only a server Orca names can be picked; anything else is refused and nothing changes.
  for (const chiesta of [{ server: 'lab' }, { server: '--pairing-code' }, { server: 7 }, {}]) assert.ok((await worker.request('regia.server', chiesta)).errore, JSON.stringify(chiesta))
  assert.equal('server.scelto' in host.data().storage, false)
  assert.deepEqual(await worker.request('regia.server', { server: 'hub' }), { serverScelto: { via: 'hub', nome: 'hub' } })
  assert.deepEqual(host.data().storage['server.scelto'], { via: 'hub', nome: 'hub' })
  const q = await worker.request('regia.aggiorna')
  assert.equal(q.fonti.cli.ok, true)
  assert.deepEqual(q.fonti.cli.server, [{ via: 'hub', nome: 'hub', letto: true, ok: true }])
  assert.deepEqual(q.serverScelto, { via: 'hub', nome: 'hub' })
  // The bots come whole: items, chats and the agents they started, all asked of the server by bot id.
  const solo = await (async () => {
    const g = finte()
    const m = await monta(g)
    const r = await m.worker.request('regia.aggiorna')
    await m.worker.deactivate()
    return r
  })()
  attivo = worker
  assert.deepEqual(q.bot.map((b: any) => [b.nome, b.item.length, b.worker.length, b.chat.length]), solo.bot.map((b: any) => [b.nome, b.item.length, b.worker.length, b.chat.length]))
  assert.equal(q.coda.voci.length, solo.coda.voci.length)
  assert.ok(q.coda.voci.every((v: any) => v.server.via === 'hub'))
  assert.equal(q.messaggi.length, solo.messaggi.length)
  assert.equal(q.automazioni.length, solo.automazioni.length)
  // The workspaces of both places, each one knowing where it lives.
  assert.equal(q.schede.length, solo.schede.length + 1)
  assert.deepEqual(q.schede.filter((s: any) => !s.server).map((s: any) => s.progetto), ['Scratch'])
  assert.ok(q.schede.filter((s: any) => s.server).every((s: any) => s.server === 'hub'))
  assert.ok(alServer(f).length > 0 && alServer(f).every((a) => a[a.indexOf('--environment') + 1] === 'hub' && a.at(-1) === '--json'))
  // Nothing about a bot of the server was asked of this computer.
  assert.deepEqual(f.lanci.filter((a) => !a.includes('--environment') && a.includes('--bot')), [])
  // Still only the fixed list of read commands, with the server's name as the only addition.
  const ammessi = Object.values(COMANDI).map((c) => c.filter((a) => a !== '{bot}').join(' '))
  for (const a of f.lanci) assert.ok(ammessi.includes(a.filter((x, n) => x !== '--json' && x !== '--environment' && a[n - 1] !== '--environment' && !/^[0-9a-f-]{36}$/.test(x)).join(' ')), a.join(' '))
  assert.deepEqual(f.invii, [])
  // On Linux the CLI is the first of the list of this system: nothing called plain `orca` was run.
  assert.deepEqual([...new Set(f.eseguibili)], [eseguibiliCli('', HOME, f.dip.posto)[0]])
  // Turned off again: this computer only, and what the server had leaves the picture.
  assert.deepEqual(await worker.request('regia.server', { server: '' }), { serverScelto: null })
  const prima = alServer(f).length
  const spento = await worker.request('regia.aggiorna')
  assert.equal(alServer(f).length, prima)
  assert.deepEqual([spento.serverScelto, spento.schede.length, spento.coda.voci.length], [undefined, 1, 0])
})

test('every paired server: the pick is kept, and a server paired later is read too', async () => {
  const f = conServer()
  const { worker } = await monta(f, {}, letti('*'))
  const q = await worker.request('regia.aggiorna')
  assert.deepEqual(q.fonti.cli.server, [{ via: 'hub', nome: 'hub', letto: true, ok: true }])
  assert.deepEqual(q.serverScelto, { via: '*', nome: '' })
  const V = await import('../panel/viste.js')
  assert.ok(V.panoramica(q, NOW, {}).includes('<option value="*" selected>Paired servers: every one</option>'))
})

test('a silent paired server is said, this computer still shows, and it is not asked again for a minute', async () => {
  const f = conServer()
  let ora = NOW
  f.dip.adesso = () => ora
  const mem = memoriaCli()
  const giro = (opzioni: Record<string, unknown> = {}) => leggiCliAGiri(f.dip, '', mem, { tuttiGliItem: true, quanti: 99, server: 'hub', ...opzioni })
  const prima = await giro({ tutto: true })
  assert.deepEqual(prima.server!.map((s) => [s.via, s.ok, s.intero]), [['hub', true, true]])
  const quanti = alServer(f).length
  // It stops answering: one group of commands finds it silent, the rest of the round does not try.
  f.stato.muto = true
  ora += 4000
  const muta = await giro()
  const persi = alServer(f).length - quanti
  assert.ok(persi >= 1 && persi <= 6, String(persi))
  assert.deepEqual(muta.server!.map((s) => [s.ok, s.intero]), [[false, false]])
  // What it had stays as it was last read, and this computer's own workspace is there.
  assert.equal(muta.schede.length, prima.schede.length)
  assert.deepEqual(muta.perBot, prima.perBot)
  // For a minute nothing at all is asked of it.
  for (const dopo of [4000, 20_000, 30_000]) {
    ora += dopo
    const g = await giro()
    assert.deepEqual(g.server!.map((s) => s.ok), [false])
  }
  assert.equal(alServer(f).length, quanti + persi)
  // A minute after it did not answer it is asked again; still silent, another minute.
  ora += RIPROVA_SERVER_MS
  await giro()
  const poi = alServer(f).length
  assert.ok(poi > quanti + persi)
  ora += 4000
  await giro()
  assert.equal(alServer(f).length, poi)
  // Refresh asks it anyway; it is back, and it is read at every round again.
  f.stato.muto = false
  ora += 4000
  const tornata = await giro({ tutto: true })
  assert.deepEqual(tornata.server!.map((s) => [s.ok, s.intero]), [[true, true]])
  ora += 4000
  await giro()
  assert.ok(alServer(f).length > poi + 5)
})

test('worker, a paired server that does not answer is named in the header', async () => {
  const f = conServer({ muto: true })
  const { worker } = await monta(f, {}, letti('hub'))
  const q = await worker.request('regia.aggiorna')
  assert.equal(q.fonti.cli.ok, true)
  assert.deepEqual(q.fonti.cli.server, [{ via: 'hub', nome: 'hub', letto: true, ok: false }])
  assert.deepEqual(q.schede.map((s: any) => s.progetto), ['Scratch'])
  assert.ok(alServer(f).length <= 6, String(alServer(f).length))
  const V = await import('../panel/viste.js')
  assert.ok(V.fonti(q, NOW).includes('Server hub is not answering'))
})

const QUILL = 'a0000000-0000-4000-8000-000000000099'
/**
 * This computer's demo bots, and one bot of the paired server `hub`, Quill, whose item asks a question. `nomi` changes
 * its name or the way Orca names its server; `stato.muto` makes the server stop answering.
 */
function dueComputer(nomi: { bot?: string; server?: { name: string; on: string } } = {}) {
  const f = finte()
  const demo = f.dip.lancia
  const cli = demoCli(NOW) as Record<string, any>
  const server = nomi.server ?? { name: 'hub', on: 'hub' }
  const nome = nomi.bot ?? 'Quill'
  const sage = (cli[`bot item list --bot ${BOTS.sage.id}`].items as any[])[0]
  const suo = { ...sage, uid: 'demo-q1', number: 61, title: 'Pick the cache size' }
  // `senzaBot`: il server non ha bot. `aspetta`: la sua chat aspetta una risposta. `muto`: i comandi al server restano appesi. `assente`: come Orca 1.4.281 con un server che non risponde in
  // tempo, `bot list` risponde senza i suoi bot e lo nomina in `unreachable`. `evento`: la domanda di Quill è un'altra.
  const stato = { muto: false, assente: false, chiusa: false, evento: '', senzaBot: false, aspetta: false }
  const casa = '/home/demo-server/.orca/bots/' + nome.toLowerCase()
  const scheda = { workspaceKind: 'folder', repo: 'Bots', displayName: nome, bot: nome, path: casa, status: 'working', agents: [{ agentType: 'claude', state: 'working', address: 'term_on_server' }] }
  f.dip.lancia = async (eseguibile, argomenti) => {
    const i = argomenti.indexOf('--environment')
    const dove = i >= 0 ? argomenti[i + 1] : ''
    const c = argomenti.filter((a, n) => a !== '--json' && (i < 0 || (n !== i && n !== i + 1))).join(' ')
    if (!dove) {
      if (c === 'bot list') {
        const suoi = stato.assente || stato.senzaBot ? [] : [{ id: QUILL, name: nome, agent: 'claude', paused: false, specialty: '', server }]
        return JSON.stringify({ ok: true, result: { bots: [...cli[c].bots, ...suoi], unreachable: stato.assente ? [{ name: server.name }] : [] } })
      }
      if (c === 'worktree ps --limit 300') {
        f.lanci.push(argomenti)
        return JSON.stringify({ ok: true, result: { ...cli[c], hostScope: { hostIds: ['local'], omittedHostSelectors: [{ hostId: 'runtime:hub-id', selector: '--environment ' + server.on }] } } })
      }
      return demo(eseguibile, argomenti)
    }
    f.lanci.push(argomenti)
    if (dove !== server.on) throw new Error('Unknown Orca server ' + dove)
    if (stato.muto) throw Object.assign(new Error('Command failed'), { killed: true, signal: 'SIGTERM' })
    const result =
      c === `bot item list --bot ${QUILL}` ? { items: stato.chiusa ? [] : [stato.evento ? { ...suo, question: { ...suo.question, eventId: stato.evento } } : suo] }
      : c === `bot work list --bot ${QUILL}` ? { workspaces: [] }
      : c === `bot chats --bot ${QUILL}` ? { chats: [] }
      : c === 'bot item show 61' ? { item: { ...suo, owner: { botId: QUILL, name: nome } }, events: [] }
      : c === 'worktree ps --limit 300' ? { worktrees: [stato.aspetta ? { ...scheda, agents: [{ ...scheda.agents[0], state: 'waiting' }] } : scheda] }
      : c === 'automations list' ? { automations: [] }
      : c === 'orchestration inbox --limit 40 --full' ? { messages: [] }
      : c === 'orchestration worker-list' ? { workers: [] }
      : null
    if (!result) return JSON.stringify({ ok: false, error: { code: 'invalid_argument', message: 'No such thing on the server' } })
    return JSON.stringify({ ok: true, result })
  }
  const mandate: string[][] = []
  const manda = f.dip.lanciaCon
  f.dip.lanciaCon = async (e, a, ingresso) => {
    mandate.push(a)
    return manda(e, a, ingresso)
  }
  return { ...f, stato, mandate, casa }
}
const CLIC = { item: `${QUILL}:demo-q1`, evento: 'ev-s6', q: 0, o: 1 }
const quill = { id: QUILL, name: 'Quill' }

test('a choice on an item of a server bot is read and sent on that server, once', async () => {
  const f = dueComputer()
  const { host, worker } = await monta(f, {}, { ...scelto(quill), ...letti('hub') })
  const q = await worker.request('regia.aggiorna')
  const voce = q.coda.voci.find((v: any) => v.uid === CLIC.item)
  assert.deepEqual(voce.server, { nome: 'hub', via: 'hub' })
  assert.equal((await worker.request('regia.scelta', CLIC)).stato, 'inviata')
  // The item is read again on the server, and the message goes out there, into the item's chat.
  assert.ok(f.lanci.some((a) => senzaJson(a) === 'bot item show 61 --environment hub'))
  assert.equal(f.mandate.length, 1)
  assert.deepEqual(f.mandate[0].slice(-3), ['--environment', 'hub', '--json'])
  assert.ok(f.mandate[0].includes('--item') && f.mandate[0].includes(`bot:${QUILL}`))
  assert.deepEqual(host.data().storage['scelte.inviate'], { [`${CLIC.item}:ev-s6:0`]: { o: 1, quando: NOW, server: 'hub' } })
  assert.deepEqual(await worker.request('regia.scelta', CLIC), { stato: 'inviata', o: 1, quando: NOW, gia: true })
  assert.equal(f.mandate.length, 1)
})

test('a choice never crosses computers: an item of a server is not sent to a bot here, nor one of here to a bot there', async () => {
  // The menu has a bot of this computer, the item is on the server.
  const f = dueComputer()
  const a = await monta(f, {}, { ...scelto(BOTS.atlas), ...letti('hub') })
  await a.worker.request('regia.aggiorna')
  const uno = await a.worker.request('regia.scelta', CLIC)
  assert.equal(uno.stato, 'errore')
  assert.match(uno.motivo, /on the paired server “hub” and “Atlas” is on this computer.*Nothing was sent\./)
  assert.deepEqual([f.mandate.length, f.lanci.filter((x) => x.includes('show')).length], [0, 0])
  await a.worker.deactivate()
  // The menu has the server's bot, the item is on this computer.
  const g = dueComputer()
  const b = await monta(g, {}, { ...scelto(quill), ...letti('hub') })
  await b.worker.request('regia.aggiorna')
  const due = await b.worker.request('regia.scelta', DODICI)
  assert.equal(due.stato, 'errore')
  assert.match(due.motivo, /on this computer and “Quill” is on the paired server “hub”/)
  assert.deepEqual([g.mandate.length, g.lanci.filter((x) => x.includes('show')).length], [0, 0])
  // A bot of this computer still gets this computer's items, with no server in the command.
  await b.worker.request('regia.botScelte', { bot: BOTS.atlas.id })
  assert.equal((await b.worker.request('regia.scelta', DODICI)).stato, 'inviata')
  assert.ok(!g.mandate[0].includes('--environment'))
})

test('a choice sent to a server is not forgotten while that server is silent or switched off', async () => {
  const f = dueComputer()
  let ora = NOW
  f.dip.adesso = () => ora
  const { host, worker } = await monta(f, {}, { ...scelto(quill), ...letti('hub') })
  const chiave = `${CLIC.item}:ev-s6:0`
  await worker.request('regia.aggiorna')
  assert.equal((await worker.request('regia.scelta', CLIC)).stato, 'inviata')
  // Switched off: its items leave the queue, the memory of the choice stays.
  await worker.request('regia.server', { server: '' })
  ora += 5000
  const spento = await worker.request('regia.aggiorna')
  assert.equal(spento.coda.voci.some((v: any) => v.uid === CLIC.item), false)
  assert.ok(chiave in (host.data().storage['scelte.inviate'] as object))
  // A click that was already on screen sends nothing.
  assert.notEqual((await worker.request('regia.scelta', CLIC)).stato, 'inviata')
  // Switched on again while it is silent: nothing is forgotten either.
  f.stato.muto = true
  await worker.request('regia.server', { server: 'hub' })
  ora += 5000
  await worker.request('regia.aggiorna')
  assert.ok(chiave in (host.data().storage['scelte.inviate'] as object))
  // It answers again, with the same question: a click sends nothing more.
  f.stato.muto = false
  ora += 5000
  await worker.request('regia.aggiorna')
  assert.deepEqual(await worker.request('regia.scelta', CLIC), { stato: 'inviata', o: 1, quando: NOW, gia: true })
  assert.equal(f.mandate.length, 1)
  // It answers, but this computer's `bot list` leaves its bots out for a while: its bots stay, and the memory too.
  f.stato.assente = true
  ora += 5000
  const assente = await worker.request('regia.aggiorna')
  assert.equal(assente.coda.voci.some((v: any) => v.uid === CLIC.item), true)
  assert.ok(chiave in (host.data().storage['scelte.inviate'] as object))
  // The worker restarts while it is left out: there is nothing to keep on screen, and the memory stays then too.
  const salvato = structuredClone(host.data().storage)
  await worker.deactivate()
  const g = dueComputer()
  g.dip.adesso = () => ora
  g.stato.assente = true
  const poi = await monta(g, {}, salvato)
  const senza = await poi.worker.request('regia.aggiorna')
  assert.equal(senza.coda.voci.some((v: any) => v.uid === CLIC.item), false)
  assert.ok(chiave in (poi.host.data().storage['scelte.inviate'] as object))
  // Once the server was read whole and the question is gone, the choice is forgotten.
  g.stato.assente = false
  g.stato.chiusa = true
  ora += 70_000
  await poi.worker.request('regia.aggiorna')
  assert.equal(chiave in (poi.host.data().storage['scelte.inviate'] as object), false)
})

/** A round by time, as the panel gets them, not the Refresh button: the last timer booked fires. */
async function giroATempo(f: Finte, worker: { request: (r: any) => Promise<any> }): Promise<any> {
  f.timer.at(-1)!.fn()
  await new Promise((r) => setTimeout(r, 40))
  return worker.request('regia.quadro')
}

test('a server that stops answering keeps its bots and their queue on screen, marked, and is read again as soon as Orca finds it', async () => {
  const f = dueComputer()
  let ora = NOW
  f.dip.adesso = () => ora
  const { host, worker } = await monta(f, {}, { ...scelto(quill), ...letti('hub') })
  const V = await import('../panel/viste.js')
  const suo = (q: any) => q.bot.find((b: any) => b.id === QUILL)
  const voce = (q: any) => q.coda.voci.some((v: any) => v.uid === CLIC.item)
  const viste = (q: any): string => V.coda(q, ora, {}) + V.panoramica(q, ora, {})
  const sano = await worker.request('regia.aggiorna')
  assert.deepEqual([sano.bot.length, suo(sano).item.length, voce(sano)], [7, 1, true])
  assert.ok(!viste(sano).includes('not updated'))
  for (const volta of [1, 2]) {
    // Orca leaves the server's bots out of `bot list`, and its commands hang.
    f.stato.muto = f.stato.assente = true
    for (const dopo of [5000, 5000]) {
      ora += dopo
      const q = await giroATempo(f, worker)
      assert.deepEqual([q.bot.length, suo(q)?.item.length, voce(q)], [7, 1, true], `silent, ${volta}`)
      assert.equal(suo(q).sessione.percorso, f.casa)
      assert.deepEqual(q.fonti.cli.server, [{ via: 'hub', nome: 'hub', letto: true, ok: false }])
      assert.ok(V.fonti(q, ora).includes('Server hub is not answering'))
      assert.ok(V.coda(q, ora, {}).includes('not updated') && V.panoramica(q, ora, {}).includes('not updated'))
    }
    // A click on what is kept reads the item on the server first: it does not answer, and nothing is sent.
    assert.equal((await worker.request('regia.scelta', CLIC)).stato, 'errore')
    assert.equal(f.mandate.length, 0)
    // Back within the minute: asked at once, read, and no longer marked.
    f.stato.muto = f.stato.assente = false
    const prima = alServer(f).length
    ora += 5000
    const tornato = await giroATempo(f, worker)
    assert.ok(alServer(f).length > prima, `asked again at once, ${volta}`)
    assert.deepEqual([suo(tornato).item.length, voce(tornato), tornato.fonti.cli.server[0].ok], [1, true, true])
    assert.ok(!viste(tornato).includes('not updated'))
  }
  // The question was there all along: nothing new to say.
  assert.equal(host.callsOf('notifications.show').length, 0)
  // A server that Orca still lists but whose commands hang is left alone for its minute, as before.
  f.stato.muto = true
  ora += 5000
  await giroATempo(f, worker)
  const persi = alServer(f).length
  ora += 5000
  assert.ok(viste(await giroATempo(f, worker)).includes('not updated'))
  assert.equal(alServer(f).length, persi)
})

test('the same question of a server does not notify again when the server is switched off and on from the menu', async () => {
  const f = dueComputer()
  let ora = NOW
  f.dip.adesso = () => ora
  const a = await monta(f, {}, letti('hub'))
  const avvisi = (m: typeof a) => m.host.callsOf('notifications.show').length
  // The first run takes note of what is there.
  await a.worker.request('regia.aggiorna')
  assert.equal(avvisi(a), 0)
  for (const server of ['', 'hub', '', 'hub']) {
    await a.worker.request('regia.server', { server })
    ora += 5000
    await a.worker.request('regia.aggiorna')
  }
  assert.equal(avvisi(a), 0, 'switched off and on')
})

test('a worker that restarts while a server is silent does not notify its questions again when it is back, only new ones', async () => {
  const f = dueComputer()
  let ora = NOW
  f.dip.adesso = () => ora
  const a = await monta(f, {}, letti('hub'))
  const avvisi = (m: typeof a) => m.host.callsOf('notifications.show').length
  await a.worker.request('regia.aggiorna')
  // The worker restarts while the server does not answer: there is nothing to keep, and the question comes back later.
  const salvato = structuredClone(a.host.data().storage)
  await a.worker.deactivate()
  const g = dueComputer()
  g.dip.adesso = () => ora
  g.stato.muto = g.stato.assente = true
  const b = await monta(g, {}, salvato)
  for (const dopo of [5000, 5000]) {
    ora += dopo
    await b.worker.request('regia.aggiorna')
  }
  g.stato.muto = g.stato.assente = false
  ora += 70_000
  const q = await b.worker.request('regia.aggiorna')
  assert.ok(q.coda.voci.some((v: any) => v.uid === CLIC.item))
  assert.equal(avvisi(b), 0, 'back after a restart')
  // A new question of the same bot does notify, once.
  g.stato.evento = 'ev-new'
  for (const dopo of [5000, 5000]) {
    ora += dopo
    await b.worker.request('regia.aggiorna')
  }
  assert.equal(avvisi(b), 1)
  // Answered while the server is read whole, then asked again: new again.
  g.stato.chiusa = true
  ora += 5000
  await b.worker.request('regia.aggiorna')
  g.stato.chiusa = false
  ora += 5000
  await b.worker.request('regia.aggiorna')
  assert.equal(avvisi(b), 2)
})

test('a chat of a server that waits again notifies again, also on a server with no bot', async () => {
  const f = dueComputer()
  let ora = NOW
  f.dip.adesso = () => ora
  f.stato.senzaBot = true
  const a = await monta(f, {}, letti('hub'))
  const avvisi = () => a.host.callsOf('notifications.show').length
  const giro = async (dopo = 5000) => {
    ora += dopo
    return a.worker.request('regia.aggiorna')
  }
  await giro()
  f.stato.aspetta = true
  await giro()
  assert.equal(avvisi(), 1)
  // The server goes silent while the chat waits, then answers: the same wait, nothing to say.
  f.stato.muto = true
  await giro()
  f.stato.muto = false
  await giro(70_000)
  assert.equal(avvisi(), 1)
  // Answered, then waiting again: new.
  f.stato.aspetta = false
  await giro()
  f.stato.aspetta = true
  await giro()
  assert.equal(avvisi(), 2)
})

test('a click on something of a server opens it on that server, or opens nothing', async () => {
  const f = dueComputer()
  // The same path on this computer and on the server, and the server's own tab.
  const workspaces = [{ id: 'qui', kind: 'folder', name: 'x', path: f.casa, branch: null, hostId: 'local' }, { id: 'sul-server', kind: 'folder', name: 'x', path: f.casa, branch: null, hostId: 'runtime:hub-id' }]
  const monta2 = async (elenco: unknown[], storage: Record<string, unknown>) => {
    const host = mockHost({ results: { 'workspace.list': { workspaces: elenco, truncated: false }, 'terminal.focus': { focused: false }, 'workspace.open': { opened: true }, 'commands.run': { ran: true }, 'notifications.show': { delivered: true }, 'statusBar.update': { ok: true } }, settings: {}, storage })
    const worker = await mountWorker({ default: (orca: any) => avvia(orca, f.dip), deactivate }, { host, events: ['agent.status.changed', 'workspace.changed', 'workspace.created', 'workspace.removed'], commands: ['show'] })
    attivo = worker
    return { host, worker: checked(worker) }
  }
  const a = await monta2(workspaces, letti('hub'))
  const q = await a.worker.request('regia.aggiorna')
  const lui = q.bot.find((b: any) => b.nome === 'Quill')
  const V = await import('../panel/viste.js')
  const bersaglio = V.chatDi(lui)
  assert.deepEqual(bersaglio, { percorso: f.casa, terminale: null, server: 'hub' })
  assert.ok(V.panoramica(q, NOW, {}).includes('&quot;server&quot;:&quot;hub&quot;'))
  assert.deepEqual(await a.worker.request('regia.apri', bersaglio), { aperto: true, come: 'scheda' })
  assert.deepEqual(a.host.callsOf('workspace.open').at(-1), { workspaceId: 'sul-server' })
  // A target of this computer with the same path opens this computer's tab.
  assert.equal((await a.worker.request('regia.apri', { percorso: f.casa, terminale: null })).aperto, true)
  assert.deepEqual(a.host.callsOf('workspace.open').at(-1), { workspaceId: 'qui' })
  await a.worker.deactivate()
  // Only this computer's tab is there: the server's target opens nothing, and a local one never opens the server's.
  const b = await monta2([workspaces[0]], letti('hub'))
  await b.worker.request('regia.aggiorna')
  assert.equal((await b.worker.request('regia.apri', bersaglio)).aperto, false)
  assert.equal(b.host.callsOf('workspace.open').length, 0)
  await b.worker.deactivate()
  const c = await monta2([workspaces[1]], letti('hub'))
  await c.worker.request('regia.aggiorna')
  assert.equal((await c.worker.request('regia.apri', { percorso: f.casa, terminale: null })).aperto, false)
  assert.equal(c.host.callsOf('workspace.open').length, 0)
  await c.worker.deactivate()
  // Servers off, or a name that cannot be a server: nothing is opened.
  const d = await monta2(workspaces, {})
  await d.worker.request('regia.aggiorna')
  for (const x of [bersaglio, { ...bersaglio, server: '--help' }]) assert.equal((await d.worker.request('regia.apri', x)).aperto, false)
  assert.equal(d.host.callsOf('workspace.open').length, 0)
})

/** The server `hub` of `dueComputer` gives these rows to `worktree ps` (`casa`: its row for Quill's home); every command launched is kept. */
function conRighe(f: ReturnType<typeof dueComputer>, righe: (casa: any) => any[]): string[][] {
  const base = f.dip.lancia
  const lanciati: string[][] = []
  f.dip.lancia = async (eseguibile, argomenti, scadenzaMs) => {
    lanciati.push(argomenti)
    const out = await base(eseguibile, argomenti, scadenzaMs)
    if (!argomenti.includes('--environment') || !argomenti.includes('ps')) return out
    const d = JSON.parse(out)
    d.result.worktrees = righe(d.result.worktrees[0])
    return JSON.stringify(d)
  }
  return lanciati
}
/** A worker reading the server `hub`, where `apri(id)` answers `workspace.open` and every id asked is kept. */
async function montaApri(apri: (id: string) => unknown, f: ReturnType<typeof dueComputer>, workspaces: any[] = []) {
  const aperti: string[] = []
  const host = mockHost({
    results: { 'workspace.list': { workspaces, truncated: false }, 'terminal.focus': { focused: false }, 'workspace.open': (p: any) => (aperti.push(p.workspaceId), apri(p.workspaceId)), 'commands.run': { ran: true }, 'notifications.show': { delivered: true }, 'statusBar.update': { ok: true } },
    settings: {},
    storage: letti('hub')
  })
  const worker = await mountWorker({ default: (orca: any) => avvia(orca, f.dip), deactivate }, { host, events: ['agent.status.changed', 'workspace.changed', 'workspace.created', 'workspace.removed'], commands: ['show'] })
  attivo = worker
  return { worker, aperti }
}
const CASA_QUILL = 'folder:demo-quill-home'
const aperta = () => ({ opened: true })
const nonLaTrova = (id: string) => {
  if (id.includes('::')) throw Object.assign(new Error('No workspace matches that selector'), { code: 'selector_not_found' })
  return { opened: true }
}

test('a server bot\'s chat opens by the id of its row in that server\'s `worktree ps`, also when Orca\'s workspace list leaves the server out', async () => {
  const f = dueComputer()
  const lanciati = conRighe(f, (casa) => [{ ...casa, worktreeId: CASA_QUILL, agents: [] }])
  const { worker, aperti } = await montaApri(aperta, f, [{ id: 'demo-local', kind: 'worktree', name: 'main', path: f.casa, branch: 'main', hostId: 'local' }])
  const q = await worker.request('regia.aggiorna')
  const dopoIlGiro = lanciati.length
  const lui = q.bot.find((b: any) => b.nome === 'Quill')
  // No session open in its home: the chat is still its home.
  assert.equal(lui.sessione, null)
  const V = await import('../panel/viste.js')
  const chat = V.chatDi(lui)
  assert.deepEqual(chat, { percorso: f.casa, terminale: null, server: 'hub' })
  assert.deepEqual(await worker.request('regia.apri', chat), { aperto: true, come: 'scheda' })
  assert.deepEqual(aperti, [CASA_QUILL])
  // The round already read it: the click launches nothing.
  assert.equal(lanciati.length, dopoIlGiro)
  // The same path on this computer opens this computer's workspace, never the server's.
  assert.deepEqual(await worker.request('regia.apri', { percorso: f.casa, terminale: null }), { aperto: true, come: 'scheda' })
  assert.deepEqual(aperti, [CASA_QUILL, 'demo-local'])
})

test('Orca\'s ids and parent folders stay in the worker: the panel gets neither', async () => {
  const f = dueComputer()
  const wt = '/home/demo-server/orca/workspaces/orbit-api/retry-budget'
  conRighe(f, (casa) => [{ ...casa, worktreeId: CASA_QUILL }, { workspaceKind: 'git', worktreeId: 'demo-repo::' + wt, repo: 'orbit-api', displayName: 'retry-budget', path: wt, bot: 'Quill', status: 'working', workspaceLineage: { parentWorkspaceKey: CASA_QUILL }, agents: [] }])
  const { worker } = await montaApri(aperta, f)
  const testo = JSON.stringify(await worker.request('regia.aggiorna'))
  assert.ok(testo.includes('retry-budget'))
  assert.ok(!testo.includes(CASA_QUILL) && !testo.includes('demo-repo::') && !testo.includes('"padre"'))
})

test('a click right after the worker woke reads only that server\'s `worktree ps`, not a whole round', async () => {
  const f = dueComputer()
  const lanciati = conRighe(f, (casa) => [{ ...casa, worktreeId: CASA_QUILL, agents: [] }])
  const { worker, aperti } = await montaApri(aperta, f)
  // Before any round: nothing read yet.
  assert.deepEqual(await worker.request('regia.apri', { percorso: f.casa, terminale: null, server: 'hub' }), { aperto: true, come: 'scheda' })
  assert.deepEqual(aperti, [CASA_QUILL])
  assert.equal(lanciati.length, 1)
  assert.ok(lanciati[0].includes('ps') && lanciati[0].join(' ').includes('--environment hub'))
})

test('a server read by a round whose rows carry no ids is not asked again on every click', async () => {
  const f = dueComputer()
  const lanciati = conRighe(f, (casa) => [{ ...casa, agents: [] }])
  const { worker, aperti } = await montaApri(aperta, f)
  await worker.request('regia.aggiorna')
  const dopoIlGiro = lanciati.length
  for (let i = 0; i < 3; i++) assert.deepEqual(await worker.request('regia.apri', { percorso: f.casa, terminale: null, server: 'hub' }), { aperto: false, motivo: 'Cannot find this tab in Orca.' })
  assert.equal(lanciati.length, dopoIlGiro)
  assert.deepEqual(aperti, [])
})

test('a click on a silent server asks it once, then leaves it alone for a minute like the rounds do', async () => {
  const f = dueComputer()
  let ora = NOW
  f.dip.adesso = () => ora
  const lanciati = conRighe(f, (casa) => [{ ...casa, worktreeId: CASA_QUILL, agents: [] }])
  const { worker, aperti } = await montaApri(aperta, f)
  const clic = { percorso: f.casa, terminale: null, server: 'hub' }
  f.stato.muto = true
  assert.equal((await worker.request('regia.apri', clic)).aperto, false)
  // One deadline, not one per executable.
  assert.equal(lanciati.length, 1)
  assert.equal((await worker.request('regia.apri', clic)).aperto, false)
  assert.equal(lanciati.length, 1)
  f.stato.muto = false
  ora += RIPROVA_SERVER_MS
  assert.deepEqual(await worker.request('regia.apri', clic), { aperto: true, come: 'scheda' })
  assert.equal(lanciati.length, 2)
  assert.deepEqual(aperti, [CASA_QUILL])
})

test('a git worktree of a server that Orca does not open opens its bot\'s home, else its parent only if that is one of the server\'s folders', async () => {
  const f = dueComputer()
  const radice = '/home/demo-server/orca/workspaces/'
  const git = (nome: string, bot: string | null, padre: string) => ({ workspaceKind: 'git', worktreeId: `demo-repo::${radice}${nome}`, repo: 'orbit-api', displayName: nome, path: radice + nome, bot, status: 'working', workspaceLineage: { parentWorkspaceKey: padre }, agents: [] })
  conRighe(f, (casa) => [
    { ...casa, worktreeId: CASA_QUILL },
    { workspaceKind: 'folder', worktreeId: 'folder:demo-notes', repo: 'field-notes', displayName: 'notes', path: '/home/demo-server/notes', bot: null, status: 'idle', agents: [] },
    git('retry-budget', 'Quill', 'folder:demo-notes'),
    git('lone', null, 'folder:demo-notes'),
    git('stray', null, 'folder:demo-local-only')
  ])
  const { worker, aperti } = await montaApri(nonLaTrova, f, [{ id: 'folder:demo-local-only', kind: 'folder', name: 'local', path: '/Users/demo/local', hostId: 'local' }])
  await worker.request('regia.aggiorna')
  // Its bot's home comes first, even when the parent is another folder of the server.
  const r1 = await worker.request('regia.apri', { percorso: radice + 'retry-budget', terminale: null, server: 'hub' })
  assert.equal(r1.aperto, true)
  assert.match(r1.motivo, /^Opened Quill in Orca/)
  assert.deepEqual(aperti.splice(0), [`demo-repo::${radice}retry-budget`, CASA_QUILL])
  // No bot: its parent, because it is a folder of that server.
  const r2 = await worker.request('regia.apri', { percorso: radice + 'lone', terminale: null, server: 'hub' })
  assert.equal(r2.aperto, true)
  assert.deepEqual(aperti.splice(0), [`demo-repo::${radice}lone`, 'folder:demo-notes'])
  // A parent that is not a folder of that server is never opened, even if this computer has it.
  const r3 = await worker.request('regia.apri', { percorso: radice + 'stray', terminale: null, server: 'hub' })
  assert.equal(r3.aperto, false)
  assert.match(r3.motivo, /git worktree of the paired server “hub”/)
  assert.deepEqual(aperti.splice(0), [`demo-repo::${radice}stray`])
})

test('only `selector_not_found` gets the paired-server explanation: any other error of Orca is said as it is', async () => {
  const f = dueComputer()
  const wt = '/home/demo-server/orca/workspaces/retry-budget'
  conRighe(f, (casa) => [{ ...casa, worktreeId: CASA_QUILL }, { workspaceKind: 'git', worktreeId: 'demo-repo::' + wt, repo: 'orbit-api', displayName: 'retry-budget', path: wt, bot: 'Quill', status: 'working', agents: [] }])
  const { worker, aperti } = await montaApri(() => {
    throw Object.assign(new Error('Orca has no window open'), { code: 'unavailable' })
  }, f)
  await worker.request('regia.aggiorna')
  assert.deepEqual(await worker.request('regia.apri', { percorso: wt, terminale: null, server: 'hub' }), { aperto: false, motivo: 'Orca has no window open' })
  assert.deepEqual(aperti, ['demo-repo::' + wt])
})

test('a path of a server that is gone never opens a folder of the server at this computer\'s home', async () => {
  const f = dueComputer()
  conRighe(f, (casa) => [{ ...casa, worktreeId: CASA_QUILL }, { workspaceKind: 'folder', worktreeId: 'folder:demo-at-home', repo: 'home', displayName: 'home', path: HOME, bot: null, status: 'idle', agents: [] }])
  const { worker, aperti } = await montaApri(aperta, f)
  await worker.request('regia.aggiorna')
  assert.deepEqual(await worker.request('regia.apri', { percorso: HOME + '/gone/away', terminale: null, server: 'hub' }), { aperto: false, motivo: 'Cannot find this tab in Orca.' })
  assert.deepEqual(aperti, [])
  // The folder itself still opens.
  assert.deepEqual(await worker.request('regia.apri', { percorso: HOME, terminale: null, server: 'hub' }), { aperto: true, come: 'scheda' })
})

test('a click on a bot\'s agent: the bot\'s chat when it has a session, its home without one only when the agent has no terminal of its own', async () => {
  const V = await import('../panel/viste.js')
  const agente = { cartella: '/srv/demo/orbit-api', terminale: 'term_demo_quill', server: 'hub' }
  const senza = { nome: 'Quill', sessione: null, casaPercorso: '/srv/demo/bots/quill', server: { via: 'hub' } }
  const con = { ...senza, sessione: { stato: 'al lavoro', da: null, percorso: '/srv/demo/bots/quill', terminale: null } }
  assert.deepEqual(V.versoAgente(agente, senza), { percorso: '/srv/demo/orbit-api', terminale: 'term_demo_quill', server: 'hub' })
  assert.deepEqual(V.versoAgente({ ...agente, terminale: null }, senza), { percorso: '/srv/demo/bots/quill', terminale: null, server: 'hub' })
  assert.deepEqual(V.versoAgente(agente, con), { percorso: '/srv/demo/bots/quill', terminale: null, server: 'hub' })
  assert.deepEqual(V.versoAgente(agente, null), { percorso: '/srv/demo/orbit-api', terminale: 'term_demo_quill', server: 'hub' })
})

test('when workspace.list omits paired-server tabs, a click opens the remote worktreeId from worktree ps', async () => {
  const f = dueComputer()
  const baseLancia = f.dip.lancia
  f.dip.lancia = async (eseguibile, argomenti) => {
    const out = await baseLancia(eseguibile, argomenti)
    if (argomenti.includes('--environment') && argomenti.includes('ps')) {
      const parsed = JSON.parse(out)
      for (const w of parsed.result?.worktrees ?? []) w.worktreeId = 'folder:remote-quill'
      return JSON.stringify(parsed)
    }
    return out
  }
  // workspace.list only carries this computer's local workspace (same path), never the server's.
  const onlyLocal = [{ id: 'qui', kind: 'folder', name: 'x', path: f.casa, branch: null, hostId: 'local' }]
  const host = mockHost({
    results: {
      'workspace.list': { workspaces: onlyLocal, truncated: false },
      'terminal.focus': { focused: false },
      'workspace.open': { opened: true },
      'commands.run': { ran: true },
      'notifications.show': { delivered: true },
      'statusBar.update': { ok: true }
    },
    settings: {},
    storage: letti('hub')
  })
  const worker = await mountWorker({ default: (orca: any) => avvia(orca, f.dip), deactivate }, { host, events: ['agent.status.changed', 'workspace.changed', 'workspace.created', 'workspace.removed'], commands: ['show'] })
  attivo = worker
  const q = await worker.request('regia.aggiorna')
  const lui = q.bot.find((b: any) => b.nome === 'Quill')
  const V = await import('../panel/viste.js')
  const bersaglio = V.chatDi(lui)
  assert.deepEqual(bersaglio, { percorso: f.casa, terminale: null, server: 'hub' })
  // Remote click falls back to the trusted worktreeId from `worktree ps --environment hub`, never 'qui'.
  assert.deepEqual(await worker.request('regia.apri', bersaglio), { aperto: true, come: 'scheda' })
  assert.deepEqual(host.callsOf('workspace.open').at(-1), { workspaceId: 'folder:remote-quill' })
  // Local click still opens this computer's own tab, never the remote one.
  assert.deepEqual(await worker.request('regia.apri', { percorso: f.casa, terminale: null }), { aperto: true, come: 'scheda' })
  assert.deepEqual(host.callsOf('workspace.open').at(-1), { workspaceId: 'qui' })
  await worker.deactivate()
})

test('a server is asked by the name Orca gives, accents and spaces included; a name that is not one is never used', async () => {
  const f = dueComputer({ server: { name: 'Büro Mac', on: 'Büro Mac' } })
  const g = await leggiCliAGiri(f.dip, '', memoriaCli(), { tutto: true, server: '*' })
  assert.equal(g.perBot[QUILL].item.items.length, 1)
  assert.ok(f.lanci.some((a) => senzaJson(a) === `bot item list --bot ${QUILL} --environment Büro Mac`))
  for (const on of ['--pairing-code', "a'b", 'a"b', 'a\\b', 'local', ' hub', 'hub ', 'a\nb', '']) {
    assert.equal(serverDi({ server: { name: 'x', on } })!.via, null, JSON.stringify(on))
    assert.throws(() => argomentiDi('schede', undefined, on || ' '))
    const h = dueComputer({ server: { name: 'x', on } })
    const letto = await leggiCliAGiri(h.dip, '', memoriaCli(), { tutto: true, server: '*' })
    // Its bot is listed with nothing about it: it is not read from this computer by mistake.
    assert.ok(letto.bots.some((b: any) => b.id === QUILL))
    assert.equal(letto.perBot[QUILL], undefined, JSON.stringify(on))
    assert.equal(h.lanci.some((a) => a.includes(QUILL)), false, JSON.stringify(on))
  }
  assert.equal(serverDi({ name: 'here' }), null)
})

test('a bot of a server with the same name as one here keeps its own workspaces, face and queue', async () => {
  const f = dueComputer({ bot: 'Atlas' })
  const { worker } = await monta(f, {}, letti('hub'))
  const q = await worker.request('regia.aggiorna')
  const qui = q.bot.find((b: any) => b.id === BOTS.atlas.id), la = q.bot.find((b: any) => b.id === QUILL)
  assert.deepEqual([qui.nome, la.nome], ['Atlas', 'Atlas (hub)'])
  assert.equal(la.sessione.percorso, f.casa)
  assert.notEqual(qui.sessione.percorso, f.casa)
  // The face of the local bot.json stays with the local bot.
  assert.deepEqual([la.foto, la.emoji, la.fotoSua], [null, null, null])
  // Two avatars in the Office, and each queue entry knows whose it is.
  assert.equal(q.progetti.flatMap((p: any) => p.agenti).filter((a: any) => a.bot && a.nome.startsWith('Atlas')).length, 2)
  assert.deepEqual(q.coda.voci.filter((v: any) => v.bot === 'Atlas (hub)').map((v: any) => v.uid), [CLIC.item])
})

// ---------- the panel never trusts a text it shows ----------

// ---------- the optional state file, when it stops being written ----------

const MIN = 60_000
/** The picture with a state file set, last written `age` milliseconds ago. */
const conStato = (age: number, altro: Record<string, unknown> = {}) => {
  const p = parte()
  return quadro({}, { motore: { parte: normaMotore(demoState(NOW, age), p.bot, HOME), errore: null }, motoreSpento: false, ...altro })
}
const tutteLeViste = async (q: any, ora = NOW): Promise<string> => {
  const V = await import('../panel/viste.js')
  return [V.fonti(q, ora), V.piede(q), V.tabellone(q, { aperto: 'lavoro' }), V.panoramica(q, ora, {}), V.coda(q, ora, {}), V.flussi(q, ora, {}), V.ufficio(q, ora, {}), V.ufficio(q, ora, { lista: true }), V.incroci(q)].join('\n')
}
const ALLARMI = ['State file stopped', 'state file stopped', 'not updated', 'motore-fermo', 'non-agg', 'stato-vecchio', 'vecchia', 'Engine']

test('no state file set: nothing ever says that one stopped, in the panel or in the status bar', async () => {
  const V = await import('../panel/viste.js')
  const senzaCli = { cli: { parte: null, quando: null, errore: 'orca is not answering' } }
  // The default setup, then with a queue holder, then with the Orca CLI down, then hours later.
  for (const [nome, q, ora] of [['default', quadro(), NOW], ['queue holder', quadro({ codaBot: 'Atlas' }), NOW], ['CLI down', quadro({}, senzaCli), NOW], ['hours later', quadro(), NOW + 300 * MIN]] as const) {
    assert.equal(q.fonti.motore.spento, true, nome)
    assert.equal(q.fonti.motore.ultimi, undefined, nome)
    assert.equal(V.motoreFermo(q, ora), '', nome)
    const html = await tutteLeViste(q, ora)
    const barra = voceBarra(q)
    for (const allarme of ALLARMI) assert.equal(html.includes(allarme) || barra.text.includes(allarme) || barra.tooltip.includes(allarme), false, `${nome}: ${allarme}`)
    assert.equal(q.progetti.flatMap((p) => p.agenti).some((a) => a.vecchio !== undefined || a.statoVecchio), false, nome)
  }
  // With everything answering the header is silent, and the status bar is not red.
  assert.equal(V.fonti(quadro(), NOW), '')
  assert.notEqual(voceBarra(quadro()).tone, 'danger')
  assert.equal(voceBarra(quadro({}, senzaCli)).tooltip, 'The Orca CLI is not answering: the data may be stale.')
})

test('a state file that is set and fresh: its data shows, and nothing is marked', async () => {
  const q = conStato(2000)
  assert.deepEqual([q.fonti.motore.spento, q.fonti.motore.ok, q.fonti.motore.ultimi, q.fonti.ufficioDa], [false, true, undefined, 'motore'])
  const html = await tutteLeViste(q)
  for (const allarme of ALLARMI) assert.equal(html.includes(allarme) || voceBarra(q).text.includes(allarme), false, allarme)
  assert.ok(html.includes('<b class="num">41%</b>') && html.includes('opus-5-5'))
  // One minute is still fresh; a second more is not.
  assert.equal(conStato(MIN).fonti.motore.ok, true)
  assert.equal(conStato(MIN + 1000).fonti.motore.ok, false)
})

test('a state file that is set and stopped: a red band and a red status bar say so, and its last data stays, marked', async () => {
  const V = await import('../panel/viste.js')
  const q = conStato(12 * MIN)
  assert.deepEqual([q.fonti.motore.spento, q.fonti.motore.ok, q.fonti.motore.ultimi, q.fonti.ufficioDa], [false, false, true, 'cli'])
  const ora = V.oraDi(NOW - 12 * MIN)
  const fascia = V.motoreFermo(q, NOW)
  for (const pezzo of ['<div class="motore-fermo">', '<b>State file stopped</b>', `for 12 min · last data ${ora}`, 'marked “not updated”', 'States come from the Orca CLI', '“State file” setting']) assert.ok(fascia.includes(pezzo), pezzo)
  // The band is in the header, so it is on top of every view.
  assert.ok(V.fonti(q, NOW).startsWith(fascia))
  // States are the fresh ones of the CLI; model, context and sub-agents are the last ones, with their time.
  const agenti = q.progetti.flatMap((p) => p.agenti)
  const rate = agenti.find((a) => a.terminale === 'term_demo_rate')!
  assert.deepEqual([rate.stato, rate.modello, rate.contestoPct, rate.subAttivi, rate.vecchio, rate.statoVecchio], ['al lavoro', 'opus-5-5', 41, 2, NOW - 12 * MIN, undefined])
  // An agent the state file never knew has no such mark: its data is simply missing.
  assert.equal(agenti.find((a) => a.terminale === 'term_demo_sync')!.vecchio, undefined)
  const lista = V.ufficio(q, NOW, { lista: true })
  assert.equal((lista.match(/<span class="stat vecchia">/g) ?? []).length, 3)
  assert.ok(lista.includes(`not updated since ${ora}</span>`) && lista.includes('<b class="num">41%</b>'))
  // Overlaps are from then: they are not shown as if they held now.
  assert.deepEqual([q.fonti.incrociDisponibili, q.incroci.length], [false, 0])
  // The status bar: red, whatever is in the queue, inside the 256 characters Orca accepts.
  const barra = voceBarra(q)
  assert.deepEqual([barra.text.startsWith(`${NOME} · state file stopped`), barra.tone], [true, 'danger'])
  assert.ok(barra.tooltip.startsWith(`State file stopped since ${ora}: sub-agents, context and overlaps are not updated.`))
  assert.ok(barra.tooltip.length <= 256)
  // Set, but the file cannot be read at all: the band says so, with no time and nothing marked.
  const mai = quadro({}, { motore: { parte: null, errore: 'ENOENT' }, motoreSpento: false })
  const senza = V.motoreFermo(mai, NOW)
  assert.ok(senza.includes('it cannot be read') && senza.includes('are missing'))
  for (const brutto of ['undefined', 'NaN', 'null', 'style=']) assert.equal(fascia.includes(brutto) || senza.includes(brutto), false, brutto)
})

test('worker: the stopped state file reaches the status bar only when a state file is set', async () => {
  const stato = HOME + '/notes/state.json'
  const vecchio = JSON.stringify(demoState(NOW, 12 * MIN))
  // Set: the worker says it, in red.
  const con = finte({ [stato]: vecchio })
  const a = await monta(con, { stateFile: '~/notes/state.json' })
  const q = await a.worker.request('regia.aggiorna')
  assert.deepEqual([q.fonti.motore.spento, q.fonti.motore.ok, q.fonti.motore.ultimi], [false, false, true])
  const voce = a.host.callsOf('statusBar.update').at(-1) as { text: string; tone: string }
  assert.deepEqual([voce.text.includes('state file stopped'), voce.tone], [true, 'danger'])
  await a.worker.deactivate()
  // Not set: the same file is on disk and is never read, and nothing is said.
  const senza = finte({ [stato]: vecchio })
  const b = await monta(senza)
  const p = await b.worker.request('regia.aggiorna')
  assert.deepEqual([p.fonti.motore.spento, p.fonti.motore.ultimi], [true, undefined])
  assert.equal(senza.letti.includes(stato), false)
  for (const c of b.host.callsOf('statusBar.update') as { text: string; tooltip?: string; tone: string }[]) {
    assert.equal(c.text.includes('stopped') || String(c.tooltip ?? '').includes('stopped') || c.tone === 'danger', false, c.text)
  }
})

test('hostile text in any field of the picture comes out escaped in every view', async () => {
  const V = await import('../panel/viste.js')
  const veleno = '"><img src=x onerror=alert(1)><script>alert(2)</script>\'`'
  // Every string of the picture becomes hostile, except the ones the views use as keys (states, kinds, ids of fixed sets).
  const chiavi = new Set(['stato', 'tipo', 'origine', 'ufficioDa', 'ruolo', 'uid', 'id', 'chiave', 'impronta'])
  const avvelena = (x: unknown, nome = ''): unknown => {
    if (typeof x === 'string') return chiavi.has(nome) ? x : x + veleno
    if (Array.isArray(x)) return x.map((y) => avvelena(y, nome))
    if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, v]) => [k, avvelena(v, k)]))
    return x
  }
  const scelte = (q: any) => ({ ...q, invioScelte: { bot: 'Atlas' } })
  for (const base of [quadro(), quadro({ codaBot: 'Atlas' }), quadro({ codaBot: 'Nobody' }), conStato(12 * MIN), quadro({}, { sandbox: sandboxDemo() }), scelte(quadro({ codaBot: 'Atlas' })), { ...quadro(), invioScelte: { manca: 'Nobody' } }]) {
    const q = avvelena(base) as any
    // The lanes are keyed by project name: keep the keys consistent after poisoning.
    const html = [V.fonti(q, NOW), V.piede(q), V.tabellone(q, {}), V.tabellone(q, { aperto: 'lavoro' }), V.panoramica(q, NOW, {}), V.coda(q, NOW, { aperte: q.coda.voci.map((v: any) => v.uid) }), V.coda(q, NOW, { esiti: Object.fromEntries(q.coda.voci.filter((v: any) => v.domanda?.domande?.[0]?.opzioni?.length).flatMap((v: any) => [[`${v.uid}:${v.domanda.evento}:0`, { o: 0, stato: 'errore', motivo: veleno }]])) }), V.flussi(q, NOW, { tutti: true }), V.ufficio(q, NOW, {}), V.ufficio(q, NOW, { lista: true }), V.ufficio(q, NOW, { scelto: 'term_demo_rate' }), V.incroci(q), JSON.stringify(V.schede(q)), ...(q.sandbox ? q.sandbox.prove.map((p: any) => V.schedaProva(q, NOW, { prova: p.id, registro: { stato: 'pronto', nome: p.registro, testo: p.comando } })) : [])].join('\n')
    assert.ok(html.length > 5000)
    for (const vivo of ['<img src=x', '<script>alert', 'onerror=alert(1)>']) assert.equal(html.includes(vivo), false, vivo)
    // It is there, escaped: the test would mean nothing if the text were simply dropped.
    assert.ok(html.includes('&lt;img src=x onerror=alert(1)&gt;'))
  }
})

// ---------- the audit sandbox: shown only where it exists ----------

/** The invented sandbox as the worker reads it: two runs going, and one that ended a few minutes ago. */
const sandboxDemo = () => {
  const s = demoSandbox(NOW)
  const vive = normaSandbox(s.attive, () => true, HOME)
  const finita = normaSandbox([s.finita.file], () => true, HOME)
  return { prove: [...vive, ...proveFinite(finita, vive, NOW - 4 * MIN)] }
}
const SEGNI_SANDBOX = ['lucch', 'recinto', 'in-sbx', 'tab-sbx', 'scheda-prova', 'prova-r', 'data-prova', 'data-blocchi', 'Sandbox', 'sandbox', 'blocked by', 'third-party code']

test('no sandbox on this machine: no room, no lock, no count, no error, in any view', async () => {
  const V = await import('../panel/viste.js')
  for (const [nome, q] of [['default', quadro()], ['queue holder', quadro({ codaBot: 'Atlas' })], ['state file', conStato(2000)], ['state file stopped', conStato(12 * MIN)]] as const) {
    assert.equal('sandbox' in q, false, nome)
    const html = (await tutteLeViste(q)) + V.ufficio(q, NOW, { scelto: 'term_demo_rate' }) + V.schedaProva(q, NOW, { prova: 'x' })
    for (const segno of SEGNI_SANDBOX) assert.equal(html.includes(segno), false, `${nome}: ${segno}`)
  }
  // A sandbox folder with nothing running shows nothing either.
  const vuota = quadro({}, { sandbox: { prove: [] } })
  const html = (await tutteLeViste(vuota)) + V.ufficio(vuota, NOW, { scelto: 'term_demo_rate' })
  for (const segno of SEGNI_SANDBOX) assert.equal(html.includes(segno), false, `empty: ${segno}`)
})

test('worker, no sandbox: the folder is looked for once a round and nothing in it is read or watched', async () => {
  const f = finte()
  const { worker } = await monta(f)
  const q = await worker.request('regia.aggiorna')
  assert.equal('sandbox' in q, false)
  assert.deepEqual(f.elencati.filter((c) => c.includes('/orca/sandbox')), [SB])
  assert.ok(!f.guardati.some((c) => c.includes('sandbox')) && !f.byte.some((c) => c.includes('sandbox')))
  assert.deepEqual(await worker.request('regia.registro', { prova: 'anything' }), { stato: 'sconosciuta', nome: '', testo: '' })
})

test('the sandbox, when it runs: a fenced room, a lock on who is inside, the counts, and the run card', async () => {
  const V = await import('../panel/viste.js')
  const sb = sandboxDemo()
  assert.deepEqual(sb.prove.map((p) => [p.nome, p.stato]), [['left-pad-fork', 'in_corso'], ['csv-tool', 'in_corso'], ['md-render', 'finita']])
  const q = quadro({}, { sandbox: sb })
  // The scoreboard: two in the sandbox, three attempts blocked.
  const tab = V.tabellone(q, {})
  assert.ok(tab.includes('class="tab-sbx"') && /<b class="num">2<\/b><span>in sandbox<\/span>/.test(tab) && /<b class="num">3<\/b><span>blocked<\/span>/.test(tab))
  // The Office: the fenced room first, with the agent of the terminal and the bot that ran one from its chat.
  const mappa = V.ufficio(q, NOW, {})
  assert.ok(mappa.includes('class="stanza-m recinto viva"') && mappa.includes('fenced room: running third-party code'))
  assert.equal((mappa.match(/class="lucch-m/g) || []).length, 4) // two runs, each drawn on the narrow and the wide map
  assert.ok(mappa.includes('✓ md-render · 2 blocked'))
  const lista = V.ufficio(q, NOW, { lista: true })
  assert.ok(lista.includes('<fieldset class="stanza recinto">') && lista.includes('left-pad-fork') && lista.includes('csv-tool') && lista.includes('md-render'))
  // Sage's card in the Overview carries the lock and the button to its run.
  const pan = V.panoramica(q, NOW, {})
  const sage = pan.slice(pan.indexOf('data-bot="Sage"'), pan.indexOf('</article>', pan.indexOf('data-bot="Sage"')))
  assert.ok(sage.includes('class="lucch"') && sage.includes('class="in-sbx"'))
  // The run card: live while it runs, the log once it ended.
  const viva = V.schedaProva(q, NOW, { prova: sb.prove[0].id })
  assert.ok(viva.includes('sandbox · live') && viva.includes('npm test') && viva.includes('registry.npmjs.org') && viva.includes('3 blocked') && viva.includes('The log is written when the run ends'))
  const finita = V.schedaProva(q, NOW, { prova: sb.prove[2].id, registro: { stato: 'pronto', nome: 'x.log', testo: demoSandbox(NOW).finita.registro } })
  assert.ok(finita.includes('sandbox · ended') && finita.includes('class="reg"') && finita.includes('<span class="no">   1   curl deny(1)'))
})

test('worker, with a sandbox: only its status files and, on request, a log of a run it knows', async () => {
  const s = demoSandbox(NOW)
  const files: Record<string, string> = { 'attive/notes.txt': 'not a status file', 'attive/half.json.tmp': '{' }
  for (const a of s.attive) files['attive/' + a.nome] = a.testo
  const nomeLog = JSON.parse(s.attive[0].testo).registro.split('/').pop()
  files['registri/' + nomeLog] = '# Sandbox: run log\n'
  const f = finte({}, files)
  const { worker } = await monta(f)
  const q = await worker.request('regia.aggiorna')
  assert.deepEqual(q.sandbox.prove.map((p: { nome: string }) => p.nome), ['left-pad-fork', 'csv-tool'])
  assert.ok(f.guardati.includes(SB + '/attive'))
  assert.ok(f.byte.every((p) => p.startsWith(SB + '/attive/') && p.endsWith('.json')), f.byte.join())
  assert.deepEqual(await worker.request('regia.registro', { prova: q.sandbox.prove[0].id }), { stato: 'pronto', nome: nomeLog, testo: '# Sandbox: run log\n' })
  assert.equal((await worker.request('regia.registro', { prova: q.sandbox.prove[1].id })).stato, 'manca')
  assert.equal((await worker.request('regia.registro', { prova: '../../etc/passwd' })).stato, 'sconosciuta')
  assert.equal((await leggiSandbox(f.dip))!.length, 2)
})

test('CLI marks: Codex and Grok CLI show their own mark; Claude Code and Gemini CLI keep a neutral shape with the name written', async () => {
  const V = await import('../panel/viste.js')
  assert.ok(V.marchio('openai').includes('<span class="segno-m" aria-hidden="true">&gt;_</span>') && V.marchio('openai').includes('aria-label="Codex"'))
  assert.ok(V.marchio('grok').includes('<img src="./marchi/grok-cli.svg"') && V.marchio('grok').includes('aria-label="Grok CLI"'))
  for (const [id, nome] of [['claude', 'Claude'], ['gemini', 'Gemini']]) {
    const m = V.marchio(id)
    assert.ok(m.includes('class="marchio neutro"') && m.includes(`<span class="nome-m">${nome}</span>`) && !m.includes('<img'), id)
  }
})

// ---------- a bot counts once (0.8.4) ----------
// Orca lists every chat a bot has ever had in its home, old and finished ones included. With about ten
// bots the Office showed 65 avatars in the bots' room and counted 74 agents. Here eight invented bots have
// eight chats each, one of them works in two projects that both have a workspace called «main», and the
// same bot comes back twice from `bot list`: each stays one, known by its id.

const idOf = (n: number): string => `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`
function eightByEight() {
  const bots = Array.from({ length: 8 }, (_, i) => ({ id: idOf(i + 1), name: 'Bot' + (i + 1), agent: 'claude', paused: false, specialty: '' }))
  const chat = (n: number, k: number) => ({
    address: `orca_session_id:b${n}-c${k}`,
    state: n === 1 && k === 5 ? 'working' : n === 3 && k === 6 ? 'blocked' : 'done',
    agentType: 'claude',
    conversationName: k === 0 ? 'Bot' + n : `Bot${n}: chat ${k}`,
    stateStartedAt: NOW - (k + 1) * 60_000
  })
  const homes = bots.map((b, i) => ({
    workspaceKind: 'folder-workspace', worktreeId: 'folder:' + b.id, repo: 'Bots', displayName: b.name, path: `${HOME}/.orca/bots/bot${i + 1}`, branch: '', status: 'inactive', bot: b.name, botHome: true,
    agents: [...Array.from({ length: 8 }, (_, k) => chat(i + 1, k)), ...(i === 1 ? [{ address: 'term_wb2', state: 'working', agentType: 'codex', taskTitle: 'Deploy the bot', stateStartedAt: NOW - 5000 }] : [])]
  }))
  const projects = [
    { workspaceKind: 'git', worktreeId: 'repo-alpha::/work/alpha', repo: 'alpha', displayName: 'main', path: HOME + '/work/alpha', bot: 'Bot2', agents: [{ address: 'term_alpha', state: 'working', agentType: 'claude', taskTitle: 'Redo the page', stateStartedAt: NOW - 9000 }] },
    { workspaceKind: 'git', worktreeId: 'repo-beta::/work/beta', repo: 'beta', displayName: 'main', path: HOME + '/work/beta', bot: null, agents: [{ address: 'term_beta', state: 'done', agentType: 'claude', conversationName: 'beta', stateStartedAt: NOW - 90_000 }] }
  ]
  const perBot = Object.fromEntries(bots.map((b) => [b.id, { item: { items: [] }, chat: { chats: [] }, lavori: { workspaces: b.name === 'Bot2' ? [{ id: 'repo-alpha::/work/alpha', name: 'main' }] : [] } }]))
  return { bots, perBot, schede: [...homes, ...projects], automazioni: [], posta: [], operai: [] }
}
const eightQuadro = () => componi({ adesso: NOW, cli: { parte: normaCli(eightByEight(), HOME), quando: NOW, errore: null }, motore: { parte: null, errore: null }, motoreSpento: true, api: { workspaces: null }, botInArrivo: [], casa: HOME, opzioni: NEUTRE })

test('eight bots with eight chats each are eight avatars in the Office, and every count says the same', async () => {
  const V = await import('../panel/viste.js')
  const q = eightQuadro()
  const bots = q.progetti.flatMap((p) => p.agenti.filter((a) => a.bot).map((a) => ({ ...a, room: p.nome })))
  // One avatar per bot, named after the bot (not the chat), in the bots' room.
  assert.deepEqual(bots.map((a) => a.nome).sort(), ['Bot1', 'Bot2', 'Bot3', 'Bot4', 'Bot5', 'Bot6', 'Bot7', 'Bot8'])
  assert.ok(bots.every((a) => a.room === 'Bots'))
  // The state is the one of its most active chat, and a click opens that chat; with all of them idle, the latest.
  const of = (n: string) => bots.find((a) => a.nome === n)!
  assert.deepEqual([of('Bot1').stato, of('Bot3').stato, of('Bot8').stato], ['al lavoro', 'aspetta te', 'fermo'])
  assert.deepEqual([of('Bot1').terminale, of('Bot8').terminale], ['orca_session_id:b1-c5', 'orca_session_id:b8-c0'])
  // A worker with a task in a bot's home stays an agent.
  assert.deepEqual(q.progetti.find((p) => p.nome === 'Bots')!.agenti.filter((a) => !a.bot).map((a) => [a.nome, a.ruolo]), [['Deploy the bot', 'worker']])
  // 8 bots, the worker in a home and the two project agents: 11, on the Office tab, in the scoreboard, at the bottom.
  const tabs = Object.fromEntries(V.schede(q).map(([id, , n]: [string, string, number]) => [id, n]))
  assert.deepEqual([tabs.panoramica, tabs.ufficio, q.conteggi.agenti, q.conteggi.lavoro, q.conteggi.aspettano], [8, 11, 11, 3, 1])
  const c = V.contiTabellone(q)
  assert.deepEqual([c.agenti, c.lavoro, c.aspettano], [11, 3, 1])
  assert.ok(V.ufficio(q, NOW, {}).includes('Office map: 3 rooms, 11 agents.'))
  // No question is lost: the waiting chat of Bot3 is still among what waits on the person.
  assert.deepEqual(q.attese.filter((a) => a.origine === 'agente').map((a) => a.chi), ['Bot3'])
})

test('a bot working in two projects gets only its own workspace, found by id, not every workspace with the same name', () => {
  const q = eightQuadro()
  const bot2 = q.bot.find((b) => b.nome === 'Bot2')!
  assert.deepEqual(bot2.worker.map((s) => s.progetto), ['alpha'])
  assert.deepEqual(bot2.figli?.map((f) => f.nome), ['Redo the page'])
  assert.deepEqual(q.progetti.find((p) => p.nome === 'beta')!.agenti.map((a) => [a.nome, a.bot]), [['beta', false]])
})

test('the same bot twice in `bot list` (same id, once from a paired server) is one bot', () => {
  const g = eightByEight()
  const twice = { ...g, bots: [{ ...g.bots[0], server: { name: 'home-mac', on: 'home-mac' } }, ...g.bots] }
  const bots = normaCli(twice, HOME).bot
  assert.equal(bots.length, 8)
  // The copy from this computer stays, even when the server's copy comes first.
  assert.equal(bots.filter((b) => b.id === idOf(1)).length, 1)
})

test('with a state file: an agent that touched a bot\'s files from a project stays an agent, and many sessions of a bot are one avatar', () => {
  const s = (nome: string, cartella: string, stato: string, tocca: string[] = [], terminale: string | null = null) => ({ nome, stato, dettaglio: '', fermoDaSecondi: 30, modello: 'opus', sforzo: 'high', contesto: 1000, finestra: 1_000_000, cacheScadeTraSecondi: 100, tipo: 'interattiva', cartella, terminaleOrca: terminale, domanda: '', tocca, subAgentiAttivi: stato === 'al lavoro' ? ['Explore: x'] : [], subAgentiConclusi: 1 })
  const state = { aggiornato: new Date(NOW - 2000).toISOString(), conteggi: {}, coda: [], incroci: [], progetti: [
    { nome: 'alpha', schede: ['x'], agenti: [s('alpha-x', '~/work/alpha', 'al lavoro', ['~/.orca/bots/bot2/SOUL.md'], 'term_x')] },
    { nome: 'Bots', schede: ['Bot1'], agenti: [s('Home', '~/.orca/bots/bot1', 'fermo'), s('Chat 2', '~/.orca/bots/bot1', 'al lavoro'), s('Chat 3', '~/.orca/bots/bot1', 'errore')] }
  ] }
  const known = [{ nome: 'Bot1', casa: 'bot1' }, { nome: 'Bot2', casa: 'bot2' }]
  const motore = normaMotore(state, known, HOME)
  assert.deepEqual(motore.progetti.flatMap((p) => p.agenti).map((a) => [a.nome, a.bot]), [['alpha-x', false], ['Bot1', true], ['Bot1', true], ['Bot1', true]])
  const q = componi({ adesso: NOW, cli: { parte: null, quando: null, errore: 'no CLI' }, motore: { parte: motore, errore: null }, api: { workspaces: null }, botInArrivo: [], casa: HOME, opzioni: NEUTRE })
  // Without the CLI the bots come from the state file: Bot1 once, not once per session.
  assert.deepEqual(q.bot.map((b) => b.nome), ['Bot1'])
  // One avatar, working (the working chat counts more than an old one in error), with the sub-agents of all its sessions.
  assert.deepEqual(q.progetti.flatMap((p) => p.agenti.filter((a) => a.bot)).map((a) => [a.nome, a.stato, a.subAttivi, a.subConclusi]), [['Bot1', 'al lavoro', 1, 3]])
  assert.equal(q.conteggi.agenti, 2)
})

// ---------- the queue's options are buttons; a click sends a choice only to a bot the person picked ----------

const ATLAS = BOTS.atlas.id
/** Atlas's item 12, as the queue keys it when every bot's items are shown. */
const DODICI = { item: `${ATLAS}:demo-12`, evento: 'ev-12', q: 0, o: 1 }
/** The «Send choices to» menu set to a bot, as the plugin's storage keeps it. */
const scelto = (b: { id: string; name: string }) => ({ 'scelte.bot': { id: b.id, nome: b.name } })

test('the manifest adds nothing to what 0.8.4 contributed: same capabilities, execution, settings, commands, panels, events', async () => {
  // The bot that receives choices is picked in the panel and kept in the plugin's storage, not in a setting:
  // a new setting would count as more access, and Orca would ask everyone to approve the update again.
  const { readFileSync } = await import('node:fs')
  const m = JSON.parse(readFileSync(new URL('../orca-plugin.json', import.meta.url), 'utf8'))
  assert.equal(m.execution, 'trusted-worker')
  assert.deepEqual(m.capabilities.map((c: { kind: string }) => c.kind).sort(), ['agent:read', 'notifications:show', 'settings:own', 'storage:own', 'workspace:read', 'workspace:write'])
  assert.deepEqual(m.contributes.settings.map((x: { key: string }) => x.key), ['queueBot', 'titleFormat', 'laneOrder', 'animations', 'notifications', 'refreshSeconds', 'expectedBots', 'stateFile', 'orcaCli'])
  assert.deepEqual(Object.keys(m.contributes).sort(), ['commands', 'events', 'panels', 'settings', 'statusBarItems'])
})

test('choices, no bot picked: a click sends nothing; the panel copies the answer and opens the chat', async () => {
  const f = finte()
  const { worker } = await monta(f)
  const q = await worker.request('regia.aggiorna')
  assert.equal(q.invioScelte, null)
  assert.deepEqual(await worker.request('regia.scelta', DODICI), { stato: 'spento' })
  // Nothing was even read: no `bot item show`, and nothing written.
  assert.equal(f.lanci.some((a) => a[2] === 'show'), false)
  assert.equal(f.invii.length, 0)
  // The view: buttons that copy and open the chat of the bot that asked, and say so; the menu says nobody.
  const V = await import('../panel/viste.js')
  const html = V.coda(q, NOW)
  const tasti: string[] = html.match(/<button type="button" class="scelta[^>]*>/g) ?? []
  assert.ok(tasti.length >= 4, String(tasti.length))
  for (const t of tasti) assert.ok(t.includes('data-apri=') && t.includes('Nothing is sent from here: copies your answer and opens'), t)
  assert.ok(html.includes("Nothing is sent from here: a choice copies your answer and opens the bot's chat, where you answer."))
  assert.ok(html.includes('<select data-bot-scelte data-k="bot-scelte"><option value="" selected>Send choices to: nobody: copy and open the chat</option>'))
  assert.equal((html.match(/<option value="a0000000-[^"]*">Send choices to: /g) ?? []).length, 6)
  assert.equal(V.testoRisposta(q.coda.voci.find((v: any) => v.uid === DODICI.item), 0, 1), 'Item 12: One more review round')
})

test('the Send choices to menu: a bot of Orca or nobody, kept in the plugin\'s storage; picking one sends nothing', async () => {
  const f = finte()
  const { host, worker } = await monta(f)
  await worker.request('regia.aggiorna')
  assert.deepEqual(await worker.request('regia.botScelte', { bot: ATLAS }), { invioScelte: { bot: 'Atlas', id: ATLAS } })
  assert.deepEqual(host.data().storage['scelte.bot'], { id: ATLAS, nome: 'Atlas' })
  assert.deepEqual((await worker.request('regia.quadro')).invioScelte, { bot: 'Atlas', id: ATLAS })
  // Something that is not one of Orca's bots changes nothing.
  for (const male of [{ bot: 'a0000000-0000-4000-8000-000000000099' }, { bot: 'Atlas' }, { bot: '--to' }, { bot: 7 }, null, 'x']) {
    assert.ok('errore' in (await worker.request('regia.botScelte', male as any)), JSON.stringify(male))
  }
  assert.deepEqual(host.data().storage['scelte.bot'], { id: ATLAS, nome: 'Atlas' })
  // Nobody: back to copy and open.
  assert.deepEqual(await worker.request('regia.botScelte', { bot: '' }), { invioScelte: null })
  assert.equal(host.data().storage['scelte.bot'], null)
  assert.deepEqual(await worker.request('regia.scelta', DODICI), { stato: 'spento' })
  assert.equal(f.invii.length, 0)
  // The view with a bot picked: that bot selected, the line says where choices go.
  const V = await import('../panel/viste.js')
  const html = V.coda({ ...quadro(), invioScelte: { bot: 'Atlas', id: ATLAS } }, NOW)
  assert.ok(html.includes(`<select data-bot-scelte data-k="bot-scelte" class="scelto"><option value="">Send choices to: nobody: copy and open the chat</option><option value="owner">Send choices to: the bot that asked</option><option value="${ATLAS}" selected>Send choices to: Atlas</option>`))
})

test('choices to the bot that owns the item: one status message in the item\'s chat, sent once', async () => {
  const f = finte()
  const { host, worker } = await monta(f, {}, scelto(BOTS.atlas))
  const q = await worker.request('regia.aggiorna')
  assert.deepEqual(q.invioScelte, { bot: 'Atlas', id: ATLAS })
  const [a, b] = await Promise.all([worker.request('regia.scelta', DODICI), worker.request('regia.scelta', DODICI)])
  assert.deepEqual(a, { stato: 'inviata', o: 1, quando: NOW })
  assert.deepEqual(b, a)
  assert.equal(f.invii.length, 1)
  assert.deepEqual(f.invii[0].argomenti, ['orchestration', 'send', '--from', 'regia', '--to', `bot:${ATLAS}`, '--item', '12', '--type', 'status', '--subject', 'Regia · choice · item 12', '--body-file', '-', '--json'])
  const righe = f.invii[0].ingresso.split('\n')
  for (const r of ['Your owner chose this with one click in the Regia queue: no typed text.', 'Question: Ship the pricing page with the new copy?', 'Choice: B · «One more review round»', "Please record it on item 12 as your owner's answer."]) assert.ok(righe.includes(r), r)
  assert.ok(righe.some((r) => r.startsWith('Item: 12 · ') && r.includes('Approve the pricing page copy')))
  // Another click on the same question sends nothing more; the picture and the plugin's storage remember it.
  assert.deepEqual(await worker.request('regia.scelta', { ...DODICI, o: 0 }), { stato: 'inviata', o: 1, quando: NOW, gia: true })
  assert.equal(f.invii.length, 1)
  assert.deepEqual((await worker.request('regia.quadro')).scelte, { [`${ATLAS}:demo-12:ev-12:0`]: { o: 1, quando: NOW } })
  assert.deepEqual(host.data().storage['scelte.inviate'], { [`${ATLAS}:demo-12:ev-12:0`]: { o: 1, quando: NOW } })
  // The view: buttons that send, and the line that says so.
  const V = await import('../panel/viste.js')
  const html = V.coda({ ...q, scelte: undefined }, NOW)
  for (const t of html.match(/<button type="button" class="scelta[^>]*>/g) ?? []) assert.ok(!t.includes('data-apri=') && t.includes('Sends your choice to Atlas.'), t)
  assert.ok(html.includes('A choice goes to Atlas as your answer, to record on the item. Nothing is sent without your click.'))
})

test('choices to a bot that does not own the item: its Home chat, with the owner named', async () => {
  const f = finte()
  const { worker } = await monta(f, {}, scelto(BOTS.atlas))
  await worker.request('regia.aggiorna')
  const esito = await worker.request('regia.scelta', { item: `${BOTS.sage.id}:demo-6`, evento: 'ev-s6', q: 0, o: 0 })
  assert.equal(esito.stato, 'inviata')
  assert.deepEqual(f.invii[0].argomenti, ['orchestration', 'send', '--from', 'regia', '--to', `bot:${ATLAS}`, '--type', 'status', '--subject', 'Regia · choice · item 6', '--body-file', '-', '--json'])
  assert.ok(f.invii[0].ingresso.split('\n').includes('Item of: Sage'))
})

/** Puts an item of the demo in a chat of a group of bots, as `bot item show` and `bot item list` give it. */
const inUnGruppo = (f: Finte, bot: { id: string }, numero: number) => {
  const i = ((f.cli[`bot item list --bot ${bot.id}`] as any)?.items ?? []).find((x: any) => x.number === numero)
  assert.ok(i, `item ${numero}`)
  i.chat = { id: 'bot-group-member-c0000000-0000-4000-8000-000000000001', kind: 'chat', title: 'OPS' }
}

test('choices to the bot that asked: each choice goes to the bot whose item it is, in the item\'s chat', async () => {
  const f = finte()
  const { host, worker } = await monta(f)
  await worker.request('regia.aggiorna')
  assert.deepEqual(await worker.request('regia.botScelte', { bot: 'owner' }), { invioScelte: { suo: true } })
  assert.deepEqual(host.data().storage['scelte.bot'], { id: 'owner', nome: '' })
  assert.deepEqual((await worker.request('regia.quadro')).invioScelte, { suo: true })
  assert.equal((await worker.request('regia.scelta', DODICI)).stato, 'inviata')
  assert.equal((await worker.request('regia.scelta', { item: `${BOTS.sage.id}:demo-6`, evento: 'ev-s6', q: 0, o: 0 })).stato, 'inviata')
  assert.deepEqual(f.invii.map((x) => x.argomenti), [
    ['orchestration', 'send', '--from', 'regia', '--to', `bot:${ATLAS}`, '--item', '12', '--type', 'status', '--subject', 'Regia · choice · item 12', '--body-file', '-', '--json'],
    ['orchestration', 'send', '--from', 'regia', '--to', `bot:${BOTS.sage.id}`, '--item', '6', '--type', 'status', '--subject', 'Regia · choice · item 6', '--body-file', '-', '--json']
  ])
  // Each bot gets its own item: nobody is told the item is someone else's.
  for (const x of f.invii) assert.ok(!x.ingresso.split('\n').some((r) => r.startsWith('Item of:')), x.ingresso)
  // The view: the entry selected, each button names the bot whose item it is, and the line says so.
  const V = await import('../panel/viste.js')
  const q = { ...(await worker.request('regia.quadro')), scelte: undefined }
  const html = V.coda(q, NOW)
  assert.ok(html.includes('<option value="owner" selected>Send choices to: the bot that asked</option>'))
  assert.ok(html.includes('A choice goes to the bot that asked, as your answer, to record on the item. Nothing is sent without your click.'))
  const tasti: string[] = html.match(/<button type="button" class="scelta[^>]*data-scelta="[^"]*"[^>]*>/g) ?? []
  assert.ok(tasti.length >= 4, String(tasti.length))
  for (const t of tasti) {
    const uid = /data-scelta="([^"]*)"/.exec(t)![1]
    const v = q.coda.voci.find((x: any) => x.uid === uid)
    assert.ok(!t.includes('data-apri=') && t.includes(`Sends your choice to ${v.bot}.`), t)
  }
})

test('choices to the bot that asked, with a paired server read: an item of this computer goes to its bot here, an item of the server to its bot there', async () => {
  const f = dueComputer()
  const { host, worker } = await monta(f, {}, { ...letti('hub'), 'scelte.bot': { id: 'owner', nome: '' } })
  const q = await worker.request('regia.aggiorna')
  assert.deepEqual(q.invioScelte, { suo: true })
  assert.deepEqual(host.data().storage['scelte.bot'], { id: 'owner', nome: '' })
  // The item of Atlas, here, goes to Atlas on this computer; the item of Quill, on hub, goes to Quill on hub.
  assert.deepEqual(await worker.request('regia.scelta', DODICI), { stato: 'inviata', o: 1, quando: NOW })
  assert.deepEqual(await worker.request('regia.scelta', { item: `${QUILL}:demo-q1`, evento: 'ev-s6', q: 0, o: 0 }), { stato: 'inviata', o: 0, quando: NOW })
  assert.deepEqual(f.mandate, [
    ['orchestration', 'send', '--from', 'regia', '--to', `bot:${ATLAS}`, '--item', '12', '--type', 'status', '--subject', 'Regia · choice · item 12', '--body-file', '-', '--json'],
    ['orchestration', 'send', '--from', 'regia', '--to', `bot:${QUILL}`, '--item', '61', '--type', 'status', '--subject', 'Regia · choice · item 61', '--body-file', '-', '--environment', 'hub', '--json']
  ])
  // The view: each item's buttons name the bot whose item it is, here and on the server.
  const V = await import('../panel/viste.js')
  const html = V.coda({ ...q, scelte: undefined }, NOW)
  assert.ok(html.includes('<option value="owner" selected>Send choices to: the bot that asked</option>'))
  assert.ok(html.includes('Sends your choice to Atlas.'))
  assert.ok(html.includes('Sends your choice to Quill.'), html.match(/Sends your choice to [^.]*\./g)?.join(' '))
})

test('choices to an item that lives in a chat of a group of bots: the bot\'s Home chat, since a group takes mail only from its members', async () => {
  // To the bot that asked.
  const f = finte()
  inUnGruppo(f, BOTS.atlas, 12)
  const { worker } = await monta(f, {}, { 'scelte.bot': { id: 'owner', nome: '' } })
  await worker.request('regia.aggiorna')
  assert.equal((await worker.request('regia.scelta', DODICI)).stato, 'inviata')
  assert.deepEqual(f.invii[0].argomenti, ['orchestration', 'send', '--from', 'regia', '--to', `bot:${ATLAS}`, '--type', 'status', '--subject', 'Regia · choice · item 12', '--body-file', '-', '--json'])
  const righe = f.invii[0].ingresso.split('\n')
  assert.ok(righe.includes("Please record it on item 12 as your owner's answer."), f.invii[0].ingresso)
  assert.ok(!righe.some((r) => r.startsWith('Item of:')), f.invii[0].ingresso)
  await attivo?.deactivate()
  attivo = undefined
  // To a bot picked in the menu, for its own item: the same.
  const g = finte()
  inUnGruppo(g, BOTS.atlas, 12)
  const m = await monta(g, {}, scelto(BOTS.atlas))
  await m.worker.request('regia.aggiorna')
  assert.equal((await m.worker.request('regia.scelta', DODICI)).stato, 'inviata')
  assert.ok(!g.invii[0].argomenti.includes('--item'), g.invii[0].argomenti.join(' '))
})

test('choices to a picked bot that is gone: nothing is sent, and the panel says why', async () => {
  const f = finte()
  const { worker } = await monta(f, {}, { 'scelte.bot': { id: 'a0000000-0000-4000-8000-000000000099', nome: 'Quill' } })
  const q = await worker.request('regia.aggiorna')
  assert.deepEqual(q.invioScelte, { manca: 'Quill' })
  const esito = await worker.request('regia.scelta', DODICI)
  assert.equal(esito.stato, 'errore')
  assert.match(esito.motivo, /“Quill” \(Send choices to\) is no longer one of Orca's bots: nothing was sent\./)
  assert.equal(f.invii.length, 0)
  const V = await import('../panel/viste.js')
  const html = V.coda(q, NOW)
  assert.ok(html.includes("“Quill”, chosen in Send choices to, is no longer one of Orca's bots, so nothing is sent: a choice copies your answer and opens the chat."))
  for (const t of html.match(/<button type="button" class="scelta[^>]*>/g) ?? []) assert.ok(t.includes('data-apri='), t)
  // Garbage in the storage counts as nobody.
  for (const male of [{ id: 'Atlas', nome: 'Atlas' }, 'Atlas', 7, { nome: 'x' }]) {
    const g = finte()
    const m = await monta(g, {}, { 'scelte.bot': male })
    assert.equal((await m.worker.request('regia.aggiorna')).invioScelte, null, JSON.stringify(male))
    await attivo?.deactivate()
    attivo = undefined
  }
})

test('choices: a question that changed in Orca, or a request that is not well formed, sends nothing', async () => {
  const f = finte()
  const { worker } = await monta(f, {}, scelto(BOTS.atlas))
  await worker.request('regia.aggiorna')
  for (const chiesta of [{ ...DODICI, evento: 'ev-old' }, { ...DODICI, o: 5 }, { ...DODICI, item: `${ATLAS}:demo-404` }]) assert.equal((await worker.request('regia.scelta', chiesta)).stato, 'cambiata', JSON.stringify(chiesta))
  for (const chiesta of [null, 'x', { ...DODICI, item: '--to' }, { ...DODICI, q: '0' }, { ...DODICI, o: 1.5 }]) assert.equal((await worker.request('regia.scelta', chiesta as any)).stato, 'errore', JSON.stringify(chiesta))
  assert.equal(f.invii.length, 0)
})

test('the state file in the README is one the plugin reads, context window included', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8')
  const esempio = JSON.parse(/### The optional state file[\s\S]*?```json\n([\s\S]*?)\n```/.exec(readme)![1])
  const ora = Date.parse(esempio.aggiornato) + 2000
  const q = quadro({}, { adesso: ora, motore: { parte: normaMotore(esempio, parte().bot, HOME), errore: null }, motoreSpento: false })
  assert.equal(q.fonti.motore.ok, true)
  const a = q.progetti.flatMap((p) => p.agenti)
  assert.deepEqual(a.map((x) => [x.nome, x.stato, x.agente, x.modello, x.sforzo, x.contesto, x.finestra, x.contestoPct, x.daSecondi, x.terminale, x.inOrca]), [['Rate limits: middleware and tests', 'al lavoro', 'Claude Code', 'opus-5-5', 'high', 656000, 1000000, 66, 540, 'term_demo_rate', true]])
  // Every field the table names is one the code reads, and no other is needed.
  const sorgente = readFileSync(new URL('./norma.ts', import.meta.url), 'utf8')
  const tabella = /#### What the file holds([\s\S]*?)An example/.exec(readme)![1]
  const campi = [...tabella.matchAll(/^\| ((?:`\w+`(?:, )?)+) \|/gm)].flatMap((m) => [...m[1].matchAll(/`(\w+)`/g)].map((x) => x[1]))
  assert.ok(campi.includes('contesto') && campi.includes('finestra') && campi.length > 15, campi.join(' '))
  for (const c of campi) assert.ok(new RegExp(`[.?]${c}\\b`).test(sorgente), c)
  for (const c of Object.keys(esempio.progetti[0].agenti[0])) assert.ok(campi.includes(c), c)
})

test('a context window needs both numbers, above zero: otherwise it is missing, and nothing is made up', () => {
  const con = (contesto: unknown, finestra: unknown) => normaMotore({ aggiornato: NOW, progetti: [{ nome: 'x', agenti: [{ nome: 'a', contesto, finestra }] }] }, []).progetti[0].agenti[0]
  assert.deepEqual([con(500_000, 1_000_000), con(1, 3)].map((a) => a.contestoPct), [50, 33])
  for (const [c, f] of [[undefined, undefined], [500, undefined], [undefined, 500], [0, 500], [500, 0], [-1, 500], ['500', 1000], [null, null], [500, 'x']]) assert.equal(con(c, f).contestoPct, null, JSON.stringify([c, f]))
})

/** Atlas on the paired server `hub`, with its home, and these items; `altri`: more bots. */
function conItem(items: any[], altri: any[] = []) {
  const server = { name: 'hub', on: 'hub' }
  const parte = normaCli(
    {
      bots: [{ id: 'bot-atlas', name: 'Atlas', agent: 'claude', server }, ...altri],
      perBot: { 'bot-atlas': { item: { items }, lavori: { workspaces: [] }, chat: { chats: [] } } },
      schede: [{ workspaceKind: 'folder', repo: 'Bots', displayName: 'Atlas', bot: 'Atlas', path: '/home/demo-server/.orca/bots/atlas', _server: 'hub', agents: [{ agentType: 'claude', state: 'waiting', address: 'term_demo_atlas' }] }],
      automazioni: [],
      posta: []
    },
    HOME
  )
  return componi({ adesso: NOW, cli: { parte, quando: NOW, errore: null }, motore: { parte: null, errore: null }, motoreSpento: true, api: { workspaces: null }, botInArrivo: [], casa: HOME, opzioni: con({}) })
}
const itemDemo = (n: number, text: string, extra: Record<string, unknown> = {}) => ({ uid: `demo-cb-${n}`, number: n, title: `Demo item ${n}`, status: 'needs_you', chat: { id: `demo-chat-${n}`, title: `Demo chat ${n}` }, question: { eventId: `ev-cb-${n}`, text }, links: [], lastActivityAt: NOW - 10_000, createdAt: NOW - 60_000, ...extra })
/** The `data-apri` targets of the buttons with that class, decoded. */
const bersagli = (html: string, classe: string) => [...html.matchAll(new RegExp(`<button type="button" class="${classe}" data-apri="([^"]*)"`, 'g'))].map((m) => JSON.parse(m[1].replace(/&quot;/g, '"')))

test('an item that mentions a Create bot card gets a callout whose button opens the bot in Orca like any item, and says so', async () => {
  // A bot with the proposed name already exists: nothing claims it was created.
  const q = conItem([itemDemo(1, 'Proposed **Quill** via a **Create bot** card in this chat: please press **Create bot**.')], [{ id: 'bot-quill', name: 'Quill', agent: 'claude', server: { name: 'hub', on: 'hub' } }])
  const v = q.coda.voci.find((x: any) => x.uid.endsWith(':demo-cb-1'))
  assert.deepEqual(v.creaBot, { nome: 'Quill' })
  assert.equal(v.chatTitolo, 'Demo chat 1')
  assert.ok(!('chatId' in v))
  const V = await import('../panel/viste.js')
  const html = V.coda(q, NOW, {})
  assert.ok(html.includes('This item mentions a Create bot card for Quill. Orca shows that card only in Atlas&#39;s chat on hub, perhaps in “Demo chat 1”.'), html)
  assert.ok(html.includes('Open Atlas in Orca ›'))
  assert.ok(!/already|orca_session_id/i.test(html))
  // The same target as the item's own link: the bot's home on its server, never a chat session.
  const atlas = { percorso: '/home/demo-server/.orca/bots/atlas', terminale: null, server: 'hub' }
  for (const classe of ['cb-apri', 'va collega']) {
    const tutti = bersagli(html, classe)
    assert.ok(tutti.length > 0, classe)
    for (const b of tutti) assert.deepEqual(b, atlas)
  }
})

test('an item without a Create bot card is as before: no chat title, no callout, the usual label', async () => {
  const q = conItem([itemDemo(2, 'Pick the cache size for the staging proxy.')])
  const v = q.coda.voci.find((x: any) => x.uid.endsWith(':demo-cb-2'))
  assert.ok(!('creaBot' in v) && !('chatTitolo' in v) && !('chatId' in v))
  const html = (await import('../panel/viste.js')).coda(q, NOW, {})
  assert.ok(!html.includes('crea-bot') && !html.includes('Demo chat 2'))
  assert.ok(html.includes('answer in Atlas&#39;s chat ›'))
  // And the demo's own items, none of which mentions a card.
  assert.ok(quadro().coda.voci.every((x: any) => !('creaBot' in x) && !('chatTitolo' in x)))
})

test('the callout of a bot whose home is not known says it goes to the bot\'s card, and does', async () => {
  const q = conItem([itemDemo(3, 'Proposed **Quill** via a **Create bot** card in this chat.')])
  // No session and no known home (`casaPercorso`, from #14, would also count as one).
  for (const b of q.bot as any[]) {
    b.sessione = null
    delete b.casaPercorso
  }
  const html = (await import('../panel/viste.js')).coda(q, NOW, {})
  assert.ok(html.includes('class="crea-bot"'))
  assert.ok(html.includes('<button type="button" class="cb-apri" data-vai="bot:Atlas"'), html)
  assert.ok(html.includes('go to Atlas&#39;s card ›') && !html.includes('Open Atlas in Orca'))
})

test('a server bot that shares its name with one here is still never named as its own proposed bot', () => {
  const server = { name: 'hub', on: 'hub' }
  const parte = normaCli({ bots: [{ id: 'bot-atlas-here', name: 'Atlas', agent: 'claude' }, { id: 'bot-atlas', name: 'Atlas', agent: 'claude', server }], perBot: { 'bot-atlas': { item: { items: [itemDemo(4, 'I proposed **Atlas** hands releases to a new bot via a Create bot card.')] }, lavori: { workspaces: [] }, chat: { chats: [] } } }, schede: [], automazioni: [], posta: [] }, HOME)
  const suo = parte.bot.find((b: any) => b.id === 'bot-atlas')!
  assert.notEqual(suo.nome, 'Atlas')
  assert.deepEqual(suo.item[0].creaBot, { nome: '' })
})

test('the proposed bot is named only from --name or from the bold text near "propos…", and never as the item\'s own bot', () => {
  const nome = (text: string, suo = 'Atlas', extra: Record<string, unknown> = {}) => offertaCreaBot({ status: 'needs_you', question: { text }, ...extra }, null, suo)?.nome ?? null
  assert.equal(nome('Run `orca-ide bot create --offer --name Quill-Lead` and press Create bot in the chat.'), 'Quill-Lead')
  assert.equal(nome('Proposed **Quill-Lead** via a **Create bot** card in this chat.'), 'Quill-Lead')
  assert.equal(nome('I proposed **Atlas** hands releases to a new bot via a Create bot card.'), '')
  assert.equal(nome('I proposed Atlas hands releases to a new bot, Quill, via a Create bot card.'), '')
  for (const t of ['Press Create bot in the chat to accept the proposal.', 'A Create bot card in an offer to spin it up.', 'Proposed via a **Create bot** card in this chat.']) assert.equal(nome(t), '', t)
  // Only filler words («a new bot», «called») may sit between «propos…» and the bold name.
  for (const t of ['I proposed a new bot, **Quill**: press Create bot on the card.', 'Proposing a bot called **Quill**; press Create bot.', 'Proposal: **Quill**. Press Create bot on the card.']) assert.equal(nome(t), 'Quill', t)
  // Bold text that merely follows «propos…» is not a name: bots write «open **Edit** on the card» next to the offer.
  for (const t of ['I proposed a new bot; open **Edit** on the card, then press Create bot.', 'Proposal posted in **Home**: press Create bot on the card.', 'Proposed agent **Antigravity** for the new bot; press Create bot on the card.', 'I proposed a **new** bot; press Create bot on the card.']) assert.equal(nome(t), '', t)
  // A real offer message from a bot's chat: no «propos…», no --name, so no name.
  assert.equal(nome('The PC-Orchestrator card is up. Nothing gets created until you press **Create bot**.\n\nBefore you create it, open **Edit** on the card and set:\n- **Agent:** Antigravity\n- **Model:** Gemini 4 Neon'), '')
  // Not a card: no mention, an item that does not wait on you, a question with its own options.
  assert.equal(nome('Pick the cache size.'), null)
  assert.equal(nome('Proposed **Quill** via a Create bot card.', 'Atlas', { status: 'in_progress' }), null)
  assert.equal(offertaCreaBot({ status: 'needs_you', question: { text: 'Create bot card, or assign?' } }, { evento: 'e1', contesto: '', chiede: 'Assign or create?', domande: [{ chiede: 'Assign or create?', opzioni: [{ etichetta: 'Assign', dettaglio: '' }, { etichetta: 'Create bot', dettaglio: '' }], consigliata: 0, multi: false }] }), null)
  // Orca does not send a structured offer: such a field alone is nothing.
  assert.equal(offertaCreaBot({ status: 'needs_you', botCreateOffer: { proposal: { name: 'Quill' } } }, null), null)
})

test('closed-loop CI gate renders below Pull requests with Lead feedback rails and escapes hostile text', async () => {
  const V = await import('../panel/viste.js')
  const baseCli = normaCli(
    {
      bots: [
        { id: 'b-oss', name: 'Quill-Lead', agent: 'antigravity' },
        { id: 'b-mk3', name: 'Forge-Lead', agent: 'antigravity' }
      ],
      perBot: { 'b-oss': { item: { items: [] }, lavori: { workspaces: [] }, chat: { chats: [] } }, 'b-mk3': { item: { items: [] }, lavori: { workspaces: [] }, chat: { chats: [] } } },
      schede: [],
      automazioni: [],
      posta: []
    },
    HOME
  )

  // Negative control: without ciGate, none of the closed-loop CI nodes appear
  const qOff = componi({ adesso: NOW, cli: { parte: baseCli, quando: NOW, errore: null }, motore: { parte: null, errore: null }, motoreSpento: true, api: { workspaces: null }, botInArrivo: [], casa: HOME, opzioni: con({}) })
  const htmlOff = V.panoramica(qOff, NOW)
  assert.equal(htmlOff.includes('Review gate'), false)
  assert.equal(htmlOff.includes('Hunter ↔ Reviewer'), false)

  // Positive control: with ciGate, all 4 stages + Lead feedback rails + detail strip render and escape XSS
  const qOn = componi({
    adesso: NOW,
    cli: { parte: baseCli, quando: NOW, errore: null },
    motore: { parte: null, errore: null },
    motoreSpento: true,
    api: { workspaces: null },
    botInArrivo: [],
    casa: HOME,
    opzioni: con({}),
    ciGate: {
      version: 1,
      updatedAt: NOW,
      repos: ['o/demo-lib', 'o/demo-app'],
      prs: [
        {
          repo: 'o/demo-lib',
          shortRepo: 'demo-lib',
          number: 5,
          title: 'Slice 2 <script>alert(1)</script>',
          url: 'https://example.invalid/o/demo-lib/pulls/5',
          lead: 'Quill-Lead',
          leadId: 'quill-lead',
          headSha: 'abc1234',
          stage: 'changes_requested',
          review: { passed: false, tier: 'M', required: ['gemini', 'qwen'], approved: [], changesRequested: ['bot-gemini', 'bot-qwen'] },
          mq: { state: 'blocked_review' },
          rca: null
        }
      ],
      deploys: [
        {
          repo: 'o/demo-app',
          shortRepo: 'demo-app',
          branch: 'main',
          pipelineNumber: 41,
          pipelineUrl: 'https://example.invalid/repos/1/pipeline/41',
          commitSha: 'deadbeef',
          lead: 'Forge-Lead',
          leadId: 'forge-lead',
          status: 'failure',
          failingStep: 'demo-app / retain',
          rca: {
            state: 'verified',
            round: 1,
            maxRounds: 3,
            summary: 'Missing registry credentials in retention script',
            fixBrief: 'Pass basic auth to DELETE in ci/retention.sh',
            deliveredToLead: false,
            deliveryNote: 'Lead paused; queued'
          }
        }
      ],
      summary: {
        openPrs: 1,
        reviewPending: 0,
        changesRequested: 1,
        reviewApproved: 0,
        inQueue: 0,
        preMergeRunning: 0,
        preMergeFailing: 0,
        deployGreen: 0,
        deployRunning: 0,
        deployFailing: 1,
        rcaActive: 0,
        rcaVerified: 1
      }
    }
  })
  const htmlOn = V.panoramica(qOn, NOW)
  for (const needle of ['Review gate', 'Merge queue', 'Deploy', 'Hunter ↔ Reviewer', 'Review gate → Quill-Lead', 'Hunter ↔ Reviewer → Forge-Lead', 'demo-lib#5', 'demo-app main #41', 'Pass basic auth to DELETE', 'viewBox="-32 0 964 ']) {
    assert.ok(htmlOn.includes(needle), `missing ${needle}`)
  }
  assert.equal(htmlOn.includes('<script>alert(1)</script>'), false)
})

test('closed-loop CI gate shows independent parallel RCA jobs per PR/deploy and does NOT nag Lead for awaiting_rereview', async () => {
  const V = await import('../panel/viste.js')
  const baseCli = normaCli(
    {
      bots: [
        { id: 'b-oss', name: 'Quill-Lead', agent: 'antigravity' },
        { id: 'b-mk3', name: 'Forge-Lead', agent: 'antigravity' }
      ],
      perBot: { 'b-oss': { item: { items: [] }, lavori: { workspaces: [] }, chat: { chats: [] } }, 'b-mk3': { item: { items: [] }, lavori: { workspaces: [] }, chat: { chats: [] } } },
      schede: [],
      automazioni: [],
      posta: []
    },
    HOME
  )
  const q = componi({
    adesso: NOW,
    cli: { parte: baseCli, quando: NOW, errore: null },
    motore: { parte: null, errore: null },
    motoreSpento: true,
    api: { workspaces: null },
    botInArrivo: [],
    casa: HOME,
    opzioni: con({}),
    ciGate: {
      version: 1,
      updatedAt: NOW,
      repos: ['o/demo-lib', 'o/demo-app'],
      prs: [
        {
          repo: 'o/demo-lib',
          shortRepo: 'demo-lib',
          number: 5,
          title: 'Fix already pushed',
          url: 'https://example.invalid/o/demo-lib/pulls/5',
          lead: 'Quill-Lead',
          leadId: 'quill-lead',
          headSha: 'c908f2aa',
          stage: 'awaiting_rereview',
          review: { passed: false, tier: 'M', required: ['gemini', 'qwen'], approved: [], changesRequested: ['bot-gemini'], freshChangesRequested: [], staleChangesRequested: ['bot-gemini'] },
          mq: { state: 'blocked_review' },
          rca: null
        }
      ],
      deploys: [],
      rcaJobs: [
        {
          jobKey: 'pre_merge_ci:o/demo-lib:pr-9:901',
          kind: 'pre_merge_ci',
          repo: 'o/demo-lib',
          shortRepo: 'demo-lib',
          targetLabel: 'demo-lib#9',
          prNumber: 9,
          commitSha: '1111aaaa',
          lead: 'Quill-Lead',
          leadId: 'quill-lead',
          state: 'reviewer_checking',
          round: 2,
          maxRounds: 3,
          hunterModel: 'qwen38-sonnet',
          reviewerModel: 'claude-opus-5-5',
          summary: 'Verifying bounds check'
        },
        {
          jobKey: 'post_merge_deploy:o/demo-app:main:902',
          kind: 'post_merge_deploy',
          repo: 'o/demo-app',
          shortRepo: 'demo-app',
          targetLabel: 'demo-app main #41',
          prNumber: null,
          commitSha: '2222bbbb',
          lead: 'Forge-Lead',
          leadId: 'forge-lead',
          state: 'hunter_working',
          round: 1,
          maxRounds: 3,
          hunterModel: 'qwen38-sonnet',
          reviewerModel: 'claude-opus-5-5',
          summary: 'Inspecting deploy script'
        }
      ],
      summary: {
        openPrs: 1,
        reviewPending: 0,
        changesRequested: 0,
        awaitingRereview: 1,
        reviewApproved: 0,
        inQueue: 0,
        preMergeRunning: 0,
        preMergeFailing: 1,
        deployGreen: 0,
        deployRunning: 0,
        deployFailing: 1,
        rcaActive: 2,
        rcaVerified: 0
      }
    }
  })
  const html = V.panoramica(q, NOW)
  // Negative control: awaiting_rereview MUST NOT draw a nag rail back to Quill-Lead from Review gate!
  assert.equal(html.includes('Review gate → Quill-Lead'), false)
  // Positive controls: awaiting re-review text + both parallel RCA jobs with distinct rounds & models!
  for (const needle of [
    '1 awaiting re-review',
    '2 parallel active',
    'Parallel Hunter ↔ Reviewer Jobs',
    'demo-lib#9',
    'r2/3',
    'demo-app main #41',
    'r1/3',
    'qwen38-sonnet → claude-opus-5-5',
    'Hunter ↔ Reviewer → Quill-Lead',
    'Hunter ↔ Reviewer → Forge-Lead'
  ]) {
    assert.ok(html.includes(needle), `missing ${needle}`)
  }
})

test('closed-loop CI gate handles malformed stage/state, stale daemon age, non-deliverable RCA states without rails, and SSH host validation', async () => {
  const V = await import('../panel/viste.js')
  const { leggiCiGate } = await import('./fonti.js')
  const baseCli = normaCli(
    {
      bots: [{ id: 'b-oss', name: 'Quill-Lead', agent: 'antigravity' }],
      perBot: { 'b-oss': { item: { items: [] }, lavori: { workspaces: [] }, chat: { chats: [] } } },
      schede: [],
      automazioni: [],
      posta: []
    },
    HOME
  )
  // Stale updatedAt (10 min old) + rejected_max_rounds job + missing stage/state fields
  const q = componi({
    adesso: NOW,
    cli: { parte: baseCli, quando: NOW, errore: null },
    motore: { parte: null, errore: null },
    motoreSpento: true,
    api: { workspaces: null },
    botInArrivo: [],
    casa: HOME,
    opzioni: con({}),
    ciGate: {
      version: 1,
      updatedAt: NOW - 10 * 60_000,
      repos: ['o/demo-lib'],
      prs: [
        {
          repo: 'o/demo-lib',
          shortRepo: 'demo-lib',
          number: 7,
          title: 'Partial PR',
          url: '',
          lead: 'Quill-Lead',
          leadId: 'quill-lead',
          headSha: 'aaa111',
          stage: undefined as any,
          review: { passed: false, tier: 'M', required: [], approved: [], changesRequested: [] },
          mq: { state: 'idle' },
          rca: null
        }
      ],
      deploys: [],
      rcaJobs: [
        {
          jobKey: 'pre_merge_ci:o/demo-lib:pr-7:1',
          kind: 'pre_merge_ci',
          repo: 'o/demo-lib',
          shortRepo: 'demo-lib',
          targetLabel: 'demo-lib#7',
          lead: 'Quill-Lead',
          leadId: 'quill-lead',
          state: 'rejected_max_rounds',
          round: 3,
          maxRounds: 3
        }
      ],
      summary: {
        openPrs: 1,
        reviewPending: 0,
        changesRequested: 0,
        reviewApproved: 0,
        inQueue: 0,
        preMergeRunning: 0,
        preMergeFailing: 0,
        deployGreen: 0,
        deployRunning: 0,
        deployFailing: 0,
        rcaActive: 0,
        rcaVerified: 0
      }
    }
  })
  const html = V.panoramica(q, NOW)
  assert.ok(html.includes('cg-stale') && html.includes('daemon quiet?'), 'stale daemon age should show')
  // Negative control: rejected_max_rounds MUST NOT draw a return rail to Quill-Lead!
  assert.equal(html.includes('Hunter ↔ Reviewer → Quill-Lead'), false)

  // SSH leading-dash host injection MUST be rejected and NOT call ssh!
  let sshCalled = false
  const fBad = finte({ [`${HOME}/.config/orca-fleet/ci-gate-source`]: 'ssh://-oProxyCommand=evil/tmp/state.json' })
  fBad.dip.elenca = async (dir) => (dir === `${HOME}/.config/orca-fleet` ? ['ci-gate-source'] : [])
  fBad.dip.lancia = async () => {
    sshCalled = true
    return '{}'
  }
  await assert.rejects(() => leggiCiGate(fBad.dip))
  assert.equal(sshCalled, false)

  // Transient SSH failure throws so worker keeps last good snapshot (instead of blanking!)
  const fErr = finte({ [`${HOME}/.config/orca-fleet/ci-gate-source`]: 'ssh://trading-server/.local/share/orca-fleet/ci-gate-state.json' })
  fErr.dip.elenca = async (dir) => (dir === `${HOME}/.config/orca-fleet` ? ['ci-gate-source'] : [])
  let sshArgs: string[] = []
  fErr.dip.lancia = async (_exe, args) => {
    sshArgs = args
    throw new Error('ssh timeout')
  }
  await assert.rejects(() => leggiCiGate(fErr.dip), /ssh timeout/)
  assert.ok(sshArgs.includes('--'), 'ssh invocation must include -- before host')

  // Consistent RCA tones across diagram pips & detail strip: paused_queued -> fermo, pending_rca -> aspetta
  const qTones = componi({
    adesso: NOW,
    cli: { parte: baseCli, quando: NOW, errore: null },
    motore: { parte: null, errore: null },
    motoreSpento: true,
    api: { workspaces: null },
    botInArrivo: [],
    casa: HOME,
    opzioni: con({}),
    ciGate: {
      version: 1,
      updatedAt: NOW,
      repos: ['o/demo-lib'],
      prs: [],
      deploys: [],
      rcaJobs: [
        {
          jobKey: 'post_merge_deploy:o/demo-lib:main:1',
          kind: 'post_merge_deploy',
          repo: 'o/demo-lib',
          shortRepo: 'demo-lib',
          targetLabel: 'demo-lib main #1',
          lead: 'Quill-Lead',
          leadId: 'quill-lead',
          state: 'paused_queued',
          round: 0,
          maxRounds: 3
        },
        {
          jobKey: 'pre_merge_ci:o/demo-lib:pr-2:2',
          kind: 'pre_merge_ci',
          repo: 'o/demo-lib',
          shortRepo: 'demo-lib',
          targetLabel: 'demo-lib#2',
          lead: 'Quill-Lead',
          leadId: 'quill-lead',
          state: 'pending_rca',
          round: 0,
          maxRounds: 3
        }
      ],
      summary: {
        openPrs: 0,
        reviewPending: 0,
        changesRequested: 0,
        reviewApproved: 0,
        inQueue: 0,
        preMergeRunning: 0,
        preMergeFailing: 0,
        deployGreen: 0,
        deployRunning: 0,
        deployFailing: 1,
        rcaActive: 0,
        rcaVerified: 0
      }
    }
  })
  const htmlTones = V.panoramica(qTones, NOW)
  assert.ok(htmlTones.includes('cg-pill c-fermo">deploy rca · paused queued'), 'paused_queued pill must be muted fermo')
  assert.ok(htmlTones.includes('cg-pill c-aspetta">pre-merge rca · pending rca'), 'pending_rca pill must be aspetta')
  assert.ok(htmlTones.includes('figlio c-fermo'), 'paused_queued diagram pip must also be fermo')
  assert.ok(htmlTones.includes('figlio c-aspetta'), 'pending_rca diagram pip must also be aspetta')

  // Qwen R3 MINOR 1: Verify regia.css uses --c (not --k) on .cg-pill so c-* tone classes actually color pills!
  const cssSrc = await import('node:fs/promises').then((fs) => fs.readFile(new URL('../panel/regia.css', import.meta.url), 'utf8'))
  const pillRule = cssSrc.split('\n').find((ln) => ln.startsWith('.cg-pill ')) || ''
  assert.ok(pillRule.includes('var(--c,'), `regia.css .cg-pill must use var(--c,...) not --k: ${pillRule}`)

  // Opus R3 Minor 8: ambiguous_after_crash / ambiguous_timeout surfaces as errore with inbox warning!
  const qAmb = componi({
    adesso: NOW,
    cli: { parte: baseCli, quando: NOW, errore: null },
    motore: { parte: null, errore: null },
    motoreSpento: true,
    api: { workspaces: null },
    botInArrivo: [],
    casa: HOME,
    opzioni: con({}),
    ciGate: {
      version: 1,
      updatedAt: NOW,
      repos: ['o/demo-lib'],
      prs: [],
      deploys: [],
      rcaJobs: [
        {
          jobKey: 'post_merge_deploy:o/demo-lib:main:9',
          kind: 'post_merge_deploy',
          repo: 'o/demo-lib',
          shortRepo: 'demo-lib',
          targetLabel: 'demo-lib main #9',
          lead: 'Quill-Lead',
          leadId: 'quill-lead',
          state: 'verified',
          round: 1,
          maxRounds: 3,
          deliveredToLead: false,
          deliveryState: 'ambiguous_timeout'
        }
      ],
      summary: {
        openPrs: 0,
        reviewPending: 0,
        changesRequested: 0,
        reviewApproved: 0,
        inQueue: 0,
        preMergeRunning: 0,
        preMergeFailing: 0,
        deployGreen: 0,
        deployRunning: 0,
        deployFailing: 1,
        rcaActive: 0,
        rcaVerified: 1
      }
    }
  })
  const htmlAmb = V.panoramica(qAmb, NOW)
  assert.ok(htmlAmb.includes('cg-pill c-errore">deploy rca · ambiguous delivery'), 'ambiguous delivery pill must be errore')
  assert.ok(htmlAmb.includes('ambiguous delivery — check Lead inbox'), 'ambiguous delivery must prompt operator to check inbox')
  assert.ok(htmlAmb.includes('figlio c-errore'), 'ambiguous delivery diagram pip must also be errore')

  // HTTP source attaches optional Bearer token from ci-gate-token and rejects >2 MiB payloads
  const origFetch = globalThis.fetch
  try {
    let seenAuth = ''
    const sampleState = JSON.stringify({
      version: 1,
      updatedAt: NOW,
      repos: [],
      prs: [],
      deploys: [],
      summary: { openPrs: 0 }
    })
    globalThis.fetch = (async (_url: any, init: any) => {
      seenAuth = String(init?.headers?.Authorization || '')
      return {
        ok: true,
        status: 200,
        headers: { get: () => String(sampleState.length) },
        text: async () => sampleState
      } as any
    }) as any
    const fHttp = finte({
      [`${HOME}/.config/orca-fleet/ci-gate-source`]: 'http://127.0.0.1:8085/state.json',
      [`${HOME}/.config/orca-fleet/ci-gate-token`]: 's3cr3t-tok\n'
    })
    fHttp.dip.elenca = async (dir) => (dir === `${HOME}/.config/orca-fleet` ? ['ci-gate-source', 'ci-gate-token'] : [])
    const stOk = await leggiCiGate(fHttp.dip)
    assert.equal(stOk?.version, 1)
    assert.equal(seenAuth, 'Bearer s3cr3t-tok')

    globalThis.fetch = (async () =>
      ({
        ok: true,
        status: 200,
        headers: { get: () => String(3 * 1024 * 1024) },
        text: async () => sampleState
      }) as any) as any
    await assert.rejects(() => leggiCiGate(fHttp.dip), /too large/)
  } finally {
    globalThis.fetch = origFetch
  }

  // Dynamic rename resolution: bot renamed in Orca (`Inference-Lead`) matches stale `MK3-Inference-Lead` snapshot via UUID/slug!
  const renamedCli = normaCli(
    {
      bots: [
        {
          id: 'ada99051-99c0-4454-a9fc-d2deb45eaa0a',
          name: 'Inference-Lead',
          agent: 'antigravity',
          specialty: '<!-- GENERATED FROM orca-fleet/fleet.yaml --> # MK3-Inference-Lead (`mk3-inference-lead`)'
        }
      ],
      perBot: { 'ada99051-99c0-4454-a9fc-d2deb45eaa0a': { item: { items: [] }, lavori: { workspaces: [] }, chat: { chats: [] } } },
      schede: [],
      automazioni: [],
      posta: []
    },
    HOME
  )
  const qRenamed = componi({
    adesso: NOW,
    cli: { parte: renamedCli, quando: NOW, errore: null },
    motore: { parte: null, errore: null },
    motoreSpento: true,
    api: { workspaces: null },
    botInArrivo: [],
    casa: HOME,
    opzioni: con({}),
    ciGate: {
      version: 1,
      updatedAt: NOW,
      repos: ['s.anastasiou/forge'],
      prs: [],
      deploys: [
        {
          repo: 's.anastasiou/forge',
          shortRepo: 'forge',
          branch: 'main',
          pipelineNumber: 41,
          pipelineUrl: '',
          commitSha: 'abc123',
          lead: 'MK3-Inference-Lead',
          leadId: 'mk3-inference-lead',
          leadUuid: 'ada99051-99c0-4454-a9fc-d2deb45eaa0a',
          status: 'failure',
          goalDone: false,
          rca: { state: 'verified', round: 2, maxRounds: 3, deliveredToLead: false }
        }
      ],
      rcaJobs: [
        {
          jobKey: 'post_merge_deploy:s.anastasiou/forge:main:41',
          kind: 'post_merge_deploy',
          repo: 's.anastasiou/forge',
          shortRepo: 'forge',
          targetLabel: 'forge main #41',
          lead: 'MK3-Inference-Lead',
          leadId: 'mk3-inference-lead',
          leadUuid: 'ada99051-99c0-4454-a9fc-d2deb45eaa0a',
          state: 'verified',
          round: 2,
          maxRounds: 3,
          deliveredToLead: false
        }
      ],
      summary: {
        openPrs: 0,
        reviewPending: 0,
        changesRequested: 0,
        reviewApproved: 0,
        inQueue: 0,
        preMergeRunning: 0,
        preMergeFailing: 0,
        deployGreen: 0,
        deployRunning: 0,
        deployFailing: 1,
        rcaActive: 0,
        rcaVerified: 1
      }
    }
  })
  const htmlRenamed = V.panoramica(qRenamed, NOW)
  assert.ok(htmlRenamed.includes('Hunter ↔ Reviewer → Inference-Lead'), 'return rail must resolve renamed bot via UUID/slug')
  assert.ok(htmlRenamed.includes('→ Inference-Lead'), 'detail strip must show live renamed bot name')
  assert.equal(htmlRenamed.includes('→ MK3-Inference-Lead'), false, 'stale static name must not appear in CI gate rails or rows')
})

test('fonti derives Not updating threshold from giroMs without false alarms during normal 30s polls', async () => {
  const V = await import('../panel/viste.js')
  const q = { ...quadro(), quando: NOW, giroMs: 30_000 }
  assert.equal(V.fonti(q, NOW + 38_000).includes('Not updating'), false, '38s during normal 30s poll cadence must not flash Not updating')
  assert.equal(V.fonti(q, NOW + 85_000).includes('Not updating'), false, '85s (< 3x 30s) must not flash Not updating')
  assert.equal(V.fonti(q, NOW + 95_000).includes('Not updating'), true, '95s (> 3x 30s) must show Not updating banner')
  const qSlow = { ...quadro(), quando: NOW, giroMs: 60_000 }
  assert.equal(V.fonti(qSlow, NOW + 150_000).includes('Not updating'), false, '150s (< 3x 60s) honors dynamic giroMs')
  assert.equal(V.fonti(qSlow, NOW + 185_000).includes('Not updating'), true, '185s (> 3x 60s) triggers banner')
})

// Schema parity with `usage_ledger`'s live stateFile, written by a 524k engine: the 524288-token window must survive parsing.
test('a stateFile on the 524288-token window: exact percentages, amber from 60%, red from 80%, stale after a minute', async () => {
  const V = await import('../panel/viste.js')
  const FINISTRA = 524_288
  assert.equal(V.gettoni(FINISTRA), '524k')
  const s = (nome: string, contesto: number) => ({ nome, stato: 'al lavoro', dettaglio: '', fermoDaSecondi: 30, modello: 'opus-5-5', sforzo: 'high', contesto, finestra: FINISTRA, cacheScadeTraSecondi: 100, tipo: 'interattiva', cartella: `~/lavoro/${nome}`, terminaleOrca: `term_${nome}`, domanda: '', tocca: [], subAgentiAttivi: [], subAgentiConclusi: 0 })
  const statoDi = (etaMs: number) => ({ aggiornato: new Date(NOW - etaMs).toISOString(), conteggi: {}, coda: [], incroci: [], progetti: [{ nome: 'usage_ledger', schede: ['ledger'], agenti: [s('contabile', 320_000), s('revisore', 430_000)] }] })
  // normaMotore keeps the window and rounds its percentages exactly.
  const motore = normaMotore(statoDi(2000), [], HOME)
  const [giallo, rosso] = motore.progetti[0].agenti
  assert.deepEqual([giallo.finestra, giallo.contesto, giallo.contestoPct], [FINISTRA, 320000, 61])
  assert.deepEqual([rosso.finestra, rosso.contesto, rosso.contestoPct], [FINISTRA, 430000, 82])
  // componi: a fresh file is a live engine with no stopped banner...
  const q = componi({ adesso: NOW, cli: { parte: null, quando: null, errore: 'no CLI' }, motore: { parte: motore, errore: null }, motoreSpento: false, api: { workspaces: null }, botInArrivo: [], casa: HOME, opzioni: NEUTRE })
  assert.equal(q.fonti.motore.ok, true)
  assert.equal(V.motoreFermo(q, NOW), '')
  // ...and each agent's Context row renders its exact percentage on its 524k band.
  const reso = (nome: string) => V.statistiche(q.progetti.flatMap((p) => p.agenti).find((a) => a.nome === nome), NOW)
  assert.ok(reso('contabile').includes('<b class="num">61%</b> of 524k') && reso('contabile').includes('barra-v c-aspetta'), reso('contabile'))
  assert.ok(reso('revisore').includes('<b class="num">82%</b> of 524k') && reso('revisore').includes('barra-v c-errore'), reso('revisore'))
  // The panel's bands: amber from exactly 60%, red from exactly 80%, nothing lit below.
  const banda = (pct: number) => V.statistiche({ contesto: Math.round((pct * FINISTRA) / 100), finestra: FINISTRA, contestoPct: pct }, NOW)
  assert.ok(!banda(59).includes('c-aspetta') && !banda(59).includes('c-errore'), '59% stays neutral')
  assert.ok(banda(60).includes('c-aspetta') && !banda(60).includes('c-errore'), '60% is amber, not red')
  assert.ok(banda(79).includes('c-aspetta') && !banda(79).includes('c-errore'), '79% is still amber')
  assert.ok(banda(80).includes('c-errore'), '80% is red')
  // Older than a minute (MOTORE_VECCHIO_MS): the stopped banner fires and the last data stays, marked not-updated.
  const vecchio = componi({ adesso: NOW, cli: { parte: null, quando: null, errore: 'no CLI' }, motore: { parte: normaMotore(statoDi(61_000), [], HOME), errore: null }, motoreSpento: false, api: { workspaces: null }, botInArrivo: [], casa: HOME, opzioni: NEUTRE })
  assert.equal(vecchio.fonti.motore.ok, false)
  assert.equal(vecchio.fonti.motore.spento, false)
  const fascia = V.motoreFermo(vecchio, NOW)
  assert.ok(fascia.includes('motore-fermo') && fascia.includes('State file stopped'), fascia)
  const [gialloFermo] = vecchio.progetti.flatMap((p) => p.agenti)
  assert.equal(gialloFermo.contestoPct, 61)
  assert.ok(V.statistiche(gialloFermo, NOW).includes('vecchia'), 'the stale row is marked not-updated')
  // Exactly a minute is still alive; and with no stateFile at all (motoreSpento) the banner never shows.
  const confine = componi({ adesso: NOW, cli: { parte: null, quando: null, errore: 'no CLI' }, motore: { parte: normaMotore(statoDi(60_000), [], HOME), errore: null }, motoreSpento: false, api: { workspaces: null }, botInArrivo: [], casa: HOME, opzioni: NEUTRE })
  assert.equal(confine.fonti.motore.ok, true)
  assert.equal(V.motoreFermo(quadro({}, { motoreSpento: true }), NOW), '')
})
