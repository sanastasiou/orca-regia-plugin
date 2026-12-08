// Il worker del plugin. Tiene il quadro aggiornato in tempo reale: giri di lettura che non si
// sovrappongono, fatti partire dal tempo e dai file che cambiano (un evento di Orca non ne aggiunge); a ogni giro
// avvisa il pannello, aggiorna la voce nella barra di stato e avvisa quando qualcosa di nuovo aspetta una risposta.
//
// In lettura, con tre eccezioni volute: portare Orca su una scheda o un terminale (workspace:write),
// mostrare un avviso (notifications:show) e, solo se nel menu «Send choices to» della Queue c'è un bot,
// mandargli con la CLI di Orca la scelta premuta su un'opzione della coda (`regia.scelta`). Non scrive ad
// agenti o terminali e non risponde agli item.
//
// I server Orca abbinati si leggono solo se nel menu «Paired servers» del pannello se ne sceglie uno, o tutti. Quello
// che riguarda un bot di un server (la domanda riletta, la scelta mandata, la scheda aperta) va a quel server, o niente.
import type { OrcaWorkerApi } from 'orca/worker'
import { CASE_BOT, cartellaDatiOrca, comandiARotazione, dipendenzeVere, eseguibileBuono, espandi, FILE_DB_ITEM, FILE_DB_LAVORI, FILE_DB_ORCH, FILE_DI_CASA, ID_BOT, INSIEME_COI_SERVER, leggiCiGate, leggiCliAGiri, leggiFoto, leggiFotoDeiServer, leggiItem, leggiMotore, leggiRegistro, leggiSandbox, leggiSchedeDi, mandaScelta, memoriaCli, memoriaDeposito, SANDBOX, FORSE, type Dipendenze, type Presa, type SporcoLocale } from './fonti'
import { attesaNuove, botScelteDa, chatDiGruppo, chiaveScelta, DI_CHI_CHIEDE, componi, corto, destinoScelte, fotoDi, messaggioScelta, NOME_SERVER, normaCli, normaDomanda, normaMotore, normaSandbox, orchestratoreTra, proveFinite, quesitiDi, richiestaScelta, schedaPer, schedeApribili, cartellaDi, scelteVive, serverLetto, serverSceltoDa, testoAvviso, voceBarra, type FotoBot, type ParteCli } from './norma'
import { EDIZIONE } from './edizione'
import { impostazioniDa, NOME, type Impostazioni } from './opzioni'
import type { Bersaglio, BotScelte, EsitoScelta, Prova, Quadro, SceltaInviata, ServerDiBot, ServerScelto } from './protocol'

/** L'id della voce nella barra di stato e quello del comando, come nel manifest. */
const VOCE = EDIZIONE.voce ?? 'status'
const COMANDO = EDIZIONE.comando ?? 'show'
/** Le impostazioni del manifest, per chiave. */
const CHIAVI: readonly string[] = EDIZIONE.chiavi ?? ['queueBot', 'titleFormat', 'laneOrder', 'animations', 'refreshSeconds', 'notifications', 'expectedBots', 'stateFile', 'orcaCli']
const PRIMO_GIRO_MS = 1500
/**
 * La pausa dalla fine di un giro sulla CLI al successivo. In ogni giro ci sono sempre la coda dell'orchestratore, gli stati
 * degli agenti e la posta; il resto (item, lavori e chat degli altri bot, automazioni) va a rotazione, e
 * l'impostazione «refreshSeconds» dice in quanto tempo la rotazione fa il giro completo.
 */
export const GIRO_CLI_MS = 30_000
/**
 * Senza un pannello aperto il worker va a riposo: il giro sulla CLI parte una volta ogni cinque minuti, e gli
 * eventi di Orca non ne fanno partire altri (i database locali lo risvegliano comunque). La barra di stato e gli
 * avvisi restano vivi, solo più lenti. Il pannello si sente da quello che chiede: a ogni giro il worker lo avvisa
 * (`regia.cambiato`) e lui rilegge il quadro.
 */
export const GIRO_A_RIPOSO_MS = 300_000
/** Se dall'inizio del giro prima, e ancora da così, nessun pannello ha chiesto niente, non ce n'è uno aperto. */
const PANNELLO_VIVO_MS = 75_000
/** Dopo un evento di Orca o un file che cambia si aspetta un attimo, per prenderne più d'uno insieme. */
const DOPO_EVENTO_MS = 400
/** Dopo una scrittura vera su un database SQLite locale di Orca: un attimo in più, per prenderne più d'una insieme. */
const DOPO_EVENTO_DB_MS = 900
/** Mai due risvegli da database più vicini di così; un giro in corso li aspetta comunque alla fine. */
const MINIMO_TRA_EVENTI_DB_MS = 3_000
/** Mai due giri più vicini di così, nemmeno sotto una raffica di eventi. */
const MINIMO_TRA_GIRI_MS = 1000

/** Dove restano le scelte già mandate, nello storage del plugin: un pannello riaperto o un worker ripartito non le rimanda. */
const CHIAVE_INVIATE = 'scelte.inviate'
/**
 * Il bot scelto nel menu «Send choices to» della Queue, nello storage del plugin (`storage:own`): non è
 * un'impostazione del manifest, così la 0.8.5 non aggiunge contributi e l'aggiornamento non chiede di
 * nuovo l'approvazione. Lo scrive solo il worker, su richiesta del pannello (`regia.botScelte`).
 */
const CHIAVE_BOT = 'scelte.bot'
/**
 * La scelta del menu «Paired servers», nello storage del plugin: nessun server (il default), tutti, o uno. Non è
 * un'impostazione del manifest, per lo stesso motivo del menu «Send choices to».
 */
const CHIAVE_SERVER = 'server.scelto'
/** Come finisce, col registro condiviso, il motivo di un invio che forse è arrivato. */
const FORSE_E_BASTA = 'Check the chat: the choice may have reached it. The Regia will not send it again for this question: if it is not there, answer there.'

let ferma: (() => void) | null = null

export function avvia(orca: OrcaWorkerApi, dip: Dipendenze = dipendenzeVere()): void {
  let quadro: Quadro | null = null
  let inCorso: Promise<Quadro> | null = null
  let timer: { annulla: () => void } | null = null
  let scadenza = Infinity
  let ultimoGiro = -Infinity
  let ultimoCli = -Infinity
  // L'ultima richiesta di un pannello, e se il worker è a riposo perché nessun pannello è aperto.
  let ultimoPannello = -Infinity
  let riposo = false
  // Se il pannello è davvero visibile, detto da lui (`regia.visibile`): null = non l'ha mai detto (pannello vecchio),
  // true = visibile, false = nascosto di suo → riposo subito, senza aspettare che il tempo passi.
  let pannelloVisibile: boolean | null = null
  let viva = true
  // Quando è finita l'ultima lettura guidata da una scrittura sui database locali: tiene lontani i risvegli di fila.
  let ultimoEventoDb = -Infinity
  // Che cosa è cambiato in locale dai database guardati (`bot`, `item`, `lavori`, `orch`) e dagli eventi di Orca (`schede`).
  const sporcoLocale: SporcoLocale = { bot: false, item: false, lavori: false, orch: false, schede: false }
  // Cosa deve fare il prossimo giro: i file locali (Motore, case dei bot) si rileggono sempre, la CLI solo
  // se `cli`, e tutta insieme se `tutto` (il primo giro, e quando si preme «refresh»).
  // `ancora`: qualcosa è cambiato mentre un giro girava, quindi ne serve un altro appena finisce.
  // `soloLocale`: il risveglio viene diretto da un database di qui: si legge solo lo sporco, i server abbinati non si toccano.
  const daFare = { cli: true, tutto: true, ancora: false, soloLocale: false }
  let inCorsoTutto = false
  const memoria = memoriaCli()
  // Ultimi dati buoni della CLI: restano a schermo, con la loro età, se la CLI smette di rispondere.
  let cli: { parte: ParteCli | null; quando: number | null; errore: string | null } = { parte: null, quando: null, errore: null }
  // I bot di cui nell'ultimo giro sulla CLI si sono letti davvero gli item.
  let itemLetti = new Set<string>()
  let schedeApi: { id: string; path: string; host: string | null }[] = []
  const daApi = (w: any): { id: string; path: string; host: string | null } => ({ id: String(w.id), path: String(w.path), host: typeof w.hostId === 'string' ? w.hostId : null })
  let workspaces: any[] | null = null
  // Le foto profilo dei bot: restano le ultime lette se una lettura fallisce.
  let foto: FotoBot[] = []
  // Quelle dei bot che vivono su un server abbinato, da quello che l'Orca di qui si tiene da parte.
  let fotoServer: FotoBot[] = []
  const deposito = memoriaDeposito()
  // La sandbox degli audit: le prove vive e quelle appena finite. Null: su questa macchina non c'è.
  let sandbox: { prove: Prova[] } | null = null
  let ciGate: import('./protocol').CiGateStato | null = null
  let barra = ''
  let chiaviAttese: string | null = null
  // Le scelte già mandate (per chiaveScelta) e quelle che stanno partendo adesso: la stessa scelta
  // non parte due volte, nemmeno con due clic di fila o due pannelli aperti. `inviate` è null finché lo storage
  // non si è letto: quello mandato intanto sta in `daSalvare`, e nello storage non si scrive.
  let inviate: Record<string, SceltaInviata> | null = null
  let daSalvare: Record<string, SceltaInviata> = {}
  // Il bot scelto nel menu «Send choices to»: undefined finché non si è letto lo storage, null se non c'è.
  let botScelte: BotScelte | null | undefined
  // La scelta del menu «Paired servers»: undefined finché non si è letto lo storage, null se è spento.
  let serverScelto: ServerScelto | null | undefined
  const inVolo = new Map<string, Promise<EsitoScelta>>()
  // Il registro delle scelte condiviso con altri processi che le mandano, se c'è.
  const registro = dip.registro?.(dip.casa)
  // Se le scelte dello storage ci sono già entrate, e le domande (o le scelte) che erano aperte all'ultimo giro
  // coi dati nuovi: quando una non lo è più, il registro la dimentica.
  let migrata = false
  let apertePrima: string[] = []
  // Le cartelle tenute d'occhio, per percorso.
  const occhi = new Map<string, { chiudi: () => void }>()
  // Cosa fare quando in una cartella tenuta d'occhio cambia qualcosa, per percorso.
  const cambi = new Map<string, (nome: string | null) => void>()

  /** Le impostazioni di adesso. Una che non si legge prende il suo valore neutro: nessun bot, nessun file. */
  const leggiImpostazioni = async (): Promise<Impostazioni> => {
    const grezze: Record<string, unknown> = {}
    for (const chiave of CHIAVI) {
      try {
        grezze[chiave] = await orca.settings.get(chiave)
      } catch {
        // Resta il valore neutro.
      }
    }
    return (EDIZIONE.impostazioni ?? impostazioniDa)(grezze)
  }
  const messaggio = (e: unknown): string => String((e as Error)?.message ?? e).slice(0, 160)

  /**
   * I file che cambiano fanno partire un giro, senza aspettare il tempo: il file di stato facoltativo
   * (solo se le impostazioni ne indicano uno), la cartella delle case dei bot (un bot nuovo) e, in ogni casa, bot.json, avatar.png e pfp.*. Si guarda
   * e basta; a ogni giro l'elenco si riallinea (case nuove, file di stato cambiato o tolto, sguardi persi).
   * Se uno sguardo perde un cambio c'è la rete di sicurezza: ogni giro a tempo (30 secondi dopo il precedente, cinque minuti a riposo) rilegge il
   * bot.json di ogni bot e riguarda misura e data della sua immagine, sguardi o no.
   */
  function guarda(percorsoStato: string): void {
    const radice = espandi(CASE_BOT, dip.casa)
    // Senza un file di stato nelle impostazioni non si guarda niente fuori dalle case dei bot.
    const stato = percorsoStato ? espandi(percorsoStato, dip.casa) : ''
    const taglio = stato.lastIndexOf('/')
    const voluti = new Map<string, (nome: string | null) => void>()
    if (taglio > 0) voluti.set(stato.slice(0, taglio), (nome) => (nome === null || nome === stato.slice(taglio + 1)) && chiedi(false))
    // Nella cartella delle case cambia qualcosa quando nasce o sparisce un bot: serve anche la CLI.
    voluti.set(radice, () => {
      sporcoLocale.bot = true
      chiedi(true)
    })
    // I database SQLite dell'app di Orca, nella sua cartella dati: una scrittura vera (wal o giornale) sveglia il
    // worker anche a riposo, ma solo per l'ambito scritto. Tutto il resto (sessioni, log) passa senza costare niente.
    const datiOrca = cartellaDatiOrca(dip.casa, dip.posto)
    voluti.set(datiOrca, (nome) => {
      if (!nome) return
      if (FILE_DB_ITEM.test(nome)) sporcoLocale.item = true
      else if (FILE_DB_LAVORI.test(nome)) sporcoLocale.lavori = true
      else if (FILE_DB_ORCH.test(nome)) sporcoLocale.orch = true
      else return
      daEventoDb()
    })
    // In una casa conta la faccia del bot. Orca riscrive bot.json e avatar.png con «scrivi e rinomina»:
    // lo sguardo sulla cartella regge (uno sul file no, resterebbe sul file vecchio), ma dopo ogni cambio
    // si ricollega lo stesso, così non resta mai appeso a qualcosa che non c'è più.
    for (const f of foto) {
      const percorso = `${radice}/${f.casa}`
      voluti.set(percorso, (nome) => {
        if (nome !== null && !FILE_DI_CASA.test(nome)) return
        ricollega(percorso)
        chiedi(false)
      })
    }
    // I file di stato della sandbox cambiano ogni secondo mentre una prova gira: si rileggono solo i file,
    // senza la CLI. La cartella si guarda solo dove la sandbox c'è.
    if (sandbox) voluti.set(`${espandi(SANDBOX, dip.casa)}/attive`, (nome) => (nome === null || nome.endsWith('.json')) && chiedi(false))
    for (const [percorso, occhio] of occhi) {
      if (voluti.has(percorso)) continue
      occhio.chiudi()
      occhi.delete(percorso)
      cambi.delete(percorso)
    }
    for (const [percorso, cambia] of voluti) {
      cambi.set(percorso, cambia)
      if (!occhi.has(percorso)) collega(percorso)
    }
  }
  /** Mette lo sguardo su una cartella. Quello che cambia va a chi è in `cambi` adesso, non a chi c'era. */
  function collega(percorso: string): void {
    try {
      const occhio = dip.osserva(percorso, (nome) => viva && occhi.get(percorso) === occhio && cambi.get(percorso)?.(nome), () => occhi.get(percorso) === occhio && occhi.delete(percorso))
      occhi.set(percorso, occhio)
    } catch {
      // La cartella non c'è (ancora): si riprova al prossimo giro.
    }
  }
  /** Chiude lo sguardo su una cartella e lo riapre subito; se non si riapre, ci riprova il prossimo giro. */
  function ricollega(percorso: string): void {
    const vecchio = occhi.get(percorso)
    occhi.delete(percorso)
    vecchio?.chiudi()
    collega(percorso)
  }

  async function giro(): Promise<Quadro> {
    const adesso = dip.adesso()
    const conCli = daFare.cli, tutto = daFare.tutto
    const soloLocale = daFare.soloLocale && !tutto
    daFare.cli = daFare.tutto = daFare.ancora = daFare.soloLocale = false
    // Fotogramma dello sporco: alla fine del giro si considera pagato solo quello partito prima di lui.
    const sporcoGiro: SporcoLocale = { ...sporcoLocale }
    inCorsoTutto = conCli && tutto
    ultimoGiro = adesso
    const imp = await leggiImpostazioni()
    await dichiara().catch((e) => orca.log('scelte: ' + messaggio(e)))

    const server = await caricaServer()

    // Gli sguardi sui database locali di Orca sono accesi: il giro a tempo è una rete di sicurezza, non la fonte dei dati.
    const osservaDb = occhi.has(cartellaDatiOrca(dip.casa, dip.posto))

    if (conCli) {
      ultimoCli = adesso
      try {
        // La rotazione fa il giro completo nel tempo dell'impostazione: tra 10 e 300 secondi.
        const quanti = riposo
          ? 1
          : Math.min(4, Math.max(1, Math.ceil((comandiARotazione(memoria.grezza?.bots.length ?? 0, 1 + (memoria.grezza?.server?.filter((s) => s.letto).length ?? 0)) * 4_000) / (imp.secondi * 1000))))
        // La coda si legge a ogni giro: gli item del bot scelto, o di tutti quando non ne è scelto nessuno.
        const orchestratore = quadro?.coda.presente && !quadro.coda.diTutti ? quadro.bot.find((b) => b.nome === quadro?.coda.bot)?.id : undefined
        const grezza = await leggiCliAGiri(dip, imp.orca, memoria, { tutto, quanti, prioritario: orchestratore ?? imp.codaBot, tuttiGliItem: !imp.codaBot, server: server?.via, osservaDb, sporco: sporcoGiro, soloLocale, concorrenza: riposo ? 1 : INSIEME_COI_SERVER, conciliaMs: GIRO_A_RIPOSO_MS })
        itemLetti = new Set(grezza.letti)
        cli = { parte: normaCli(grezza, dip.casa), quando: adesso, errore: null }
        // Lettura riuscita: lo sporco fotografato all'inizio del giro è pagato. Quello arrivato mentre il giro
        // leggeva non è in `sporcoGiro` e resta per il prossimo. Un risveglio da database segna la sua fine.
        if (soloLocale) ultimoEventoDb = dip.adesso()
        for (const campo of Object.keys(sporcoGiro) as (keyof SporcoLocale)[]) if (sporcoGiro[campo]) sporcoLocale[campo] = false
      } catch (e) {
        cli = { ...cli, errore: messaggio(e) }
      } finally {
        // La pausa si misura dalla FINE del giro: un giro più lungo di GIRO_CLI_MS non riparte subito.
        ultimoCli = dip.adesso()
      }
    }

    // La rete di sicurezza delle foto: a ogni giro, quindi anche in quelli a tempo (30 secondi dopo il precedente, cinque minuti a riposo), si rilegge il bot.json
    // di ogni bot (è lui che comanda) e si riguardano misura e data della sua immagine.
    try {
      foto = await leggiFoto(dip, undefined, foto)
    } catch {
      // Le case dei bot non si leggono: restano le foto di prima, o le icone disegnate.
    }
    // Un bot di un server abbinato qui non ha una casa: la sua foto è nell'elenco che l'Orca di questo computer si tiene
    // per la barra laterale. Si legge solo se `bot list` ne dà almeno uno; senza, fuori dalle case dei bot non si apre niente.
    try {
      const remoti = (cli.parte?.bot ?? []).filter((b) => b.server).map((b) => b.id)
      fotoServer = remoti.length ? await leggiFotoDeiServer(dip, remoti, fotoServer, deposito) : []
    } catch {
      // Il deposito di Orca non c'è o non si legge: restano le foto di prima, o le icone disegnate.
    }

    // La sandbox: i file di stato delle prove in corso, in sola lettura. Una prova che c'era e non c'è più
    // è finita: resta un quarto d'ora, per poterne aprire il registro.
    try {
      const letti = await leggiSandbox(dip)
      if (letti) {
        const vive = normaSandbox(letti, dip.vivo, dip.casa)
        sandbox = { prove: [...vive, ...proveFinite(sandbox?.prove ?? [], vive, adesso)] }
      } else sandbox = null
    } catch {
      // Una lettura andata storta non fa «finire» le prove: resta quello che si sapeva.
    }

    if (conCli) {
      try {
        ciGate = await leggiCiGate(dip)
      } catch {
        // Mantieni l'ultimo stato buono in caso di errore temporaneo.
      }
    }

    // Le fonti in più, in sola lettura. Quello che danno va in `componi` col resto.
    const inPiu = (await EDIZIONE.leggi?.(dip)) ?? {}

    // Il file di stato è facoltativo: senza un percorso nelle impostazioni la fonte è spenta, e non si
    // cerca, non si legge e non si tiene d'occhio nessun file.
    const percorsoStato = imp.fileStato
    let motore: { parte: ReturnType<typeof normaMotore> | null; errore: string | null } = { parte: null, errore: null }
    if (percorsoStato) try {
      const stato = await leggiMotore(dip, percorsoStato)
      // Una sessione del Motore è di un bot se lavora nella sua casa: la casa viene dalla CLI o dal bot.json.
      // Il file di stato parla di questo computer: le case dei bot dei server non c'entrano.
      const bots = (cli.parte?.bot ?? []).filter((b) => !b.server).map((b) => ({ nome: b.nome, casa: b.casa ?? fotoDi(foto, b)?.casa ?? null }))
      motore = { parte: normaMotore(stato, bots, dip.casa), errore: null }
    } catch (e) {
      motore = { parte: null, errore: messaggio(e) }
    }
    guarda(percorsoStato)

    // L'API dei plugin: le schede servono per aprire con un clic e come ultimo ripiego dell'ufficio.
    // Si richiedono insieme alla CLI, non a ogni file che cambia.
    if (conCli || !workspaces) {
      try {
        workspaces = (await orca.host.call('workspace.list', { includeStatus: true })).workspaces as any[]
        schedeApi = workspaces.map(daApi)
      } catch {
        workspaces = null
      }
    }

    const automazioni = cli.parte ? null : ((await EDIZIONE.automazioni?.(orca)) ?? null)

    const fine = dip.adesso()
    const nuovo = componi({ ...inPiu, adesso: fine, giroMs: traGiriCli(), cli, motore, motoreSpento: !percorsoStato, api: { workspaces, automazioni }, botInArrivo: imp.botAttesi, foto: [...foto, ...fotoServer], casa: dip.casa, opzioni: imp, fermo: !imp.animazioni, sandbox, ciGate })
    if (!EDIZIONE.scelteAllaCoda) nuovo.invioScelte = destinoScelte(nuovo.bot, await caricaBotScelte())
    if (server) nuovo.serverScelto = server
    nuovo.scelte = await scelteDel(nuovo, conCli && !cli.errore && !cli.parte?.parziale && codaLetta(nuovo, imp), fine)
    quadro = nuovo
    if (!viva) return nuovo

    // La barra di stato si tocca solo quando cambia; il pannello viene avvisato a ogni giro, così sa
    // sempre quanto sono freschi i dati.
    const voce = voceBarra(nuovo)
    if (JSON.stringify(voce) !== barra) {
      try {
        await orca.host.call('statusBar.update', { id: VOCE, ...voce })
        barra = JSON.stringify(voce)
      } catch (e) {
        orca.log('barra di stato: ' + messaggio(e))
      }
    }
    await avvisa(nuovo, imp.avvisi)
    orca.panels.post('regia.cambiato', { quando: nuovo.quando })
    return nuovo
  }

  /** I server abbinati ascoltati nell'ultimo giro sulla CLI. */
  const ascoltati = (): { ok: Set<string>; interi: Set<string> } => {
    const server = cli.parte?.server ?? []
    return { ok: new Set(server.filter((s) => s.ok).map((s) => s.via)), interi: new Set(server.filter((s) => s.intero).map((s) => s.via)) }
  }

  async function avvisa(q: Quadro, attivi: boolean): Promise<void> {
    // Le stesse attese del giro prima, e gli stessi server ascoltati: niente di nuovo da dire, e niente da scrivere.
    const server = ascoltati()
    const chiavi = [...q.attese.map((a) => a.chiave), ...server.ok, '', ...server.interi].join('\n')
    if (chiavi === chiaviAttese) return
    try {
      const salvate = await orca.storage.get('avvisate')
      const prima = Array.isArray(salvate) ? (salvate as string[]) : null
      const { nuove, viste } = attesaNuove(prima, q, server)
      if (prima === null || viste.join('\n') !== prima.join('\n')) await orca.storage.set('avvisate', viste)
      if (nuove.length && attivi) await orca.host.call('notifications.show', testoAvviso(nuove))
      chiaviAttese = chiavi
    } catch (e) {
      orca.log('avviso: ' + messaggio(e))
    }
  }

  /** Chi riceve le scelte. */
  async function botDelleScelte(q: Quadro): Promise<BotScelte | null> {
    if (!EDIZIONE.scelteAllaCoda) return caricaBotScelte()
    const b = q.coda.presente ? q.bot.find((x) => x.nome === q.coda.bot) : undefined
    return { id: String(b?.id ?? '').toLowerCase(), nome: q.coda.bot }
  }

  async function caricaBotScelte(): Promise<BotScelte | null> {
    if (botScelte !== undefined) return botScelte
    try {
      botScelte = botScelteDa(await orca.storage.get(CHIAVE_BOT))
    } catch {
      botScelte = null
    }
    return botScelte
  }

  /**
   * Il menu «Send choices to» del pannello: `bot` è l'id di uno dei bot di Orca, `DI_CHI_CHIEDE` per il bot
   * che ha l'item, o vuoto per nessuno. Si salva nello storage del plugin e vale da subito; non manda niente.
   * Un id che non è di un bot si rifiuta.
   */
  async function sceglieBot(chiesta: unknown): Promise<{ invioScelte: Quadro['invioScelte'] } | { errore: string }> {
    const id = chiesta && typeof chiesta === 'object' && typeof (chiesta as any).bot === 'string' ? String((chiesta as any).bot).toLowerCase() : null
    if (id === null) return { errore: 'The panel sent an invalid choice of bot: nothing changed.' }
    const q = quadro ?? (await aggiorna())
    const suo = id === DI_CHI_CHIEDE
    const b = id && !suo ? q.bot.find((x) => x.id.toLowerCase() === id && !x.soloMotore && ID_BOT.test(x.id)) : null
    if (id && !suo && !b) return { errore: 'That is not one of Orca\'s bots: nothing changed.' }
    const nuovo: BotScelte | null = suo ? { id: DI_CHI_CHIEDE, nome: '' } : b ? { id: b.id.toLowerCase(), nome: corto(b.nome, 80) } : null
    try {
      await orca.storage.set(CHIAVE_BOT, nuovo)
    } catch (e) {
      return { errore: 'Cannot save the choice of bot: ' + messaggio(e) }
    }
    botScelte = nuovo
    q.invioScelte = destinoScelte(q.bot, nuovo)
    orca.log(suo ? 'choices now go to the bot that asked' : nuovo ? `choices now go to ${nuovo.nome}` : 'choices are no longer sent')
    orca.panels.post('regia.cambiato', { quando: q.quando })
    return { invioScelte: q.invioScelte }
  }

  /** La scelta del menu «Paired servers», letta una volta. Dove il menu non c'è, è sempre spenta. */
  async function caricaServer(): Promise<ServerScelto | null> {
    if (EDIZIONE.senzaServer) return null
    if (serverScelto !== undefined) return serverScelto
    try {
      serverScelto = serverSceltoDa(await orca.storage.get(CHIAVE_SERVER))
    } catch {
      serverScelto = null
    }
    return serverScelto
  }

  /**
   * Il menu «Paired servers» del pannello: `server` è vuoto (spento), `*` (tutti) o il nome di uno dei server che Orca
   * nomina. Si salva nello storage del plugin e vale dal giro che parte subito; non manda niente a nessun bot.
   */
  async function sceglieServer(chiesta: unknown): Promise<{ serverScelto: ServerScelto | null } | { errore: string }> {
    const via = chiesta && typeof chiesta === 'object' && typeof (chiesta as any).server === 'string' ? String((chiesta as any).server) : null
    if (via === null) return { errore: 'The panel sent an invalid choice of server: nothing changed.' }
    const q = quadro ?? (await aggiorna())
    const noto = via === '*' ? { via, nome: '' } : q.fonti.cli.server?.find((s) => s.via === via)
    if (via && !noto) return { errore: 'That is not one of Orca\'s paired servers: nothing changed.' }
    const nuovo: ServerScelto | null = via && noto ? { via: noto.via, nome: noto.nome } : null
    try {
      await orca.storage.set(CHIAVE_SERVER, nuovo)
    } catch (e) {
      return { errore: 'Cannot save the choice of server: ' + messaggio(e) }
    }
    serverScelto = nuovo
    if (nuovo) q.serverScelto = nuovo
    else delete q.serverScelto
    orca.log(nuovo ? `paired servers read: ${nuovo.via === '*' ? 'every one' : nuovo.nome}` : 'paired servers are no longer read')
    // Un giro intero subito: i server appena accesi arrivano, quelli spenti escono.
    void tutto().catch((e) => orca.log('giro: ' + messaggio(e)))
    return { serverScelto: nuovo }
  }

  /**
   * Le scelte già mandate. Uno storage che non si legge non vale come vuoto: si rilegge la volta dopo, e intanto
   * non ci si scrive sopra, così quello che ricordava resta.
   */
  async function caricaInviate(): Promise<Record<string, SceltaInviata>> {
    if (inviate) return inviate
    let salvate: unknown
    try {
      salvate = await orca.storage.get(CHIAVE_INVIATE)
    } catch (e) {
      orca.log('scelte: ' + messaggio(e))
      return daSalvare
    }
    // Un'altra chiamata può averlo letto intanto: vale quella, con quello che ha aggiunto.
    if (inviate) return inviate
    inviate = { ...(salvate && typeof salvate === 'object' && !Array.isArray(salvate) ? (salvate as Record<string, SceltaInviata>) : {}), ...daSalvare }
    if (Object.keys(daSalvare).length) {
      daSalvare = {}
      await salvaInviate(inviate)
    }
    return inviate
  }

  async function salvaInviate(scelte: Record<string, SceltaInviata>): Promise<void> {
    try {
      await orca.storage.set(CHIAVE_INVIATE, scelte)
    } catch (e) {
      orca.log('scelte: ' + messaggio(e))
    }
  }

  /**
   * Il registro condiviso vale solo se sa anche le scelte mandate prima che ci fosse: prima ci entrano quelle dello
   * storage, poi si dice la presenza. Se non si leggono o non si scrivono la presenza non si dice (chi si fida di
   * quella non manda niente) e al giro dopo si riprova.
   */
  async function dichiara(): Promise<void> {
    if (!registro) return
    if (!migrata) {
      const salvate = ((await orca.storage.get(CHIAVE_INVIATE)) ?? {}) as Record<string, SceltaInviata>
      for (const [chiave, s] of Object.entries(salvate)) {
        if (!Number.isInteger(s?.o) || typeof s?.quando !== 'number') continue
        await registro.ricorda(chiave, s)
        apertePrima.push(chiave)
      }
      migrata = true
    }
    await registro.presenza()
  }

  /** Le scelte partite secondo il registro condiviso (da qui o da un altro processo). */
  async function condivise(): Promise<Record<string, SceltaInviata>> {
    try {
      return (await registro?.leggi()) ?? {}
    } catch (e) {
      // Se non si legge non si può nemmeno prendere una chiave: l'invio si ferma lì.
      orca.log('scelte: ' + messaggio(e))
      return {}
    }
  }

  /** I bot che `bot list` dà come di un altro computer (un server abbinato): da qui i loro item non si leggono. */
  const altrove = (): Set<string> => new Set((memoria.grezza?.bots ?? []).filter((b: any) => b?.server).map((b: any) => String(b.id)))

  /**
   * La coda di questo giro si è letta davvero: gli item di chi la tiene (di tutti i bot, quando la coda è di tutti)
   * sono arrivati adesso. Solo allora quello che non c'è più si può dimenticare: una lettura andata storta, che
   * lascia la coda vuota o vecchia, non cancella la memoria delle scelte inviate.
   */
  function codaLetta(q: Quadro, imp: Impostazioni): boolean {
    if (!q.coda.presente) return false
    // Chi tiene la coda si sceglie con la stessa regola con cui la si compone.
    const chi = orchestratoreTra(q.bot, imp.codaBot, imp)
    // Un bot di un altro computer non deve fare da ostacolo per quelli di questo: le sue scelte restano per conto loro.
    const diLa = altrove()
    const suoi = q.coda.diTutti ? q.bot.filter((b) => !b.soloMotore && (!diLa.has(b.id) || itemLetti.has(b.id))) : chi ? [chi] : []
    return suoi.length > 0 && suoi.every((b) => itemLetti.has(b.id))
  }

  /**
   * Le scelte inviate che valgono in questo quadro. Con la coda appena letta (`letta`) si dimenticano quelle di
   * voci uscite dalla coda o di domande cambiate; senza, si tengono tutte: anche quando `bot list` non ha risposto,
   * perché allora la coda può mancare di interi bot. Quelle sugli item di un bot di un altro computer restano finché
   * i suoi item non si leggono davvero, e quella di un item di un server abbinato finché quel server non è letto per
   * intero: spento nel menu, o muto, le sue voci mancano dalla coda ma la domanda può essere ancora lì.
   */
  async function scelteDel(q: Quadro, letta: boolean, inizio: number): Promise<Record<string, SceltaInviata>> {
    await caricaInviate()
    // Da qui a quando si scrive non si aspetta niente: quello che si toglie è tolto da quello che c'è adesso.
    const tutte = inviate ?? daSalvare
    const vive = scelteVive(tutte, q)
    const { interi } = ascoltati()
    for (const [chiave, s] of Object.entries(tutte)) if (!vive[chiave] && s?.server && !interi.has(s.server)) vive[chiave] = s
    // Con la coda di tutti i bot la chiave di una scelta comincia con l'id del bot dell'item.
    const nonLetti = [...altrove()].filter((id) => !itemLetti.has(id))
    for (const [chiave, s] of Object.entries(tutte)) if (!vive[chiave] && nonLetti.some((id) => chiave.startsWith(id + ':'))) vive[chiave] = s
    if (letta && inviate && Object.keys(vive).length !== Object.keys(tutte).length) {
      inviate = vive
      await salvaInviate(vive)
    }
    if (letta) await dimenticaChiuse(q, inizio)
    // Nel quadro entrano anche quelle partite altrove; nello storage restano solo le proprie.
    return { ...scelteVive(await condivise(), q), ...vive }
  }

  /**
   * Come quelle nello storage, nel registro si dimentica la scelta di una domanda che non è più aperta (l'item è
   * stato preso in carico, o chiede altro): se torna, si può mandare di nuovo. Solo con la coda letta davvero, solo
   * se qui era aperta all'ultima lettura (una coda mai vista non toglie niente), e solo quello che c'era già quando
   * il giro è cominciato (`inizio`).
   */
  async function dimenticaChiuse(q: Quadro, inizio: number): Promise<void> {
    if (!registro) return
    const aperte = q.coda.voci.filter((v) => v.stato === 'needs_you' && v.domanda?.evento).map((v) => `${v.uid}:${v.domanda?.evento}:`)
    const chiuse = apertePrima.filter((x) => !aperte.some((a) => x.startsWith(a)))
    try {
      const rimaste = chiuse.length ? await registro.dimentica((chiave, quando) => quando < inizio && chiuse.some((c) => chiave.startsWith(c))) : []
      apertePrima = [...aperte, ...rimaste]
    } catch (e) {
      // Si riprova al giro dopo, con lo stesso elenco.
      orca.log('scelte: ' + messaggio(e))
    }
  }

  /**
   * Un'opzione premuta nella coda: con un bot nel menu «Send choices to» la scelta va a quel bot, una
   * volta sola; senza, non parte niente (`spento`: il pannello copia la risposta e apre la chat). Dal
   * pannello arrivano solo uid, evento e due numeri; domanda e opzione si rileggono da Orca un attimo
   * prima di mandare, e se non sono più quelle non parte niente.
   */
  async function scegli(chiesta: unknown): Promise<EsitoScelta> {
    const r = richiestaScelta(chiesta)
    if (!r) return { stato: 'errore', motivo: 'The panel sent an invalid choice: nothing was sent.' }
    if (!EDIZIONE.scelteAllaCoda && !(await caricaBotScelte())) return { stato: 'spento' }
    const imp = await leggiImpostazioni()
    const q = quadro ?? (await aggiorna())
    const scelto = await botDelleScelte(q)
    if (!scelto) return { stato: 'spento' }
    const voce = q.coda.voci.find((v) => v.uid === r.item)
    const quesito = voce?.domanda?.evento === r.evento ? voce.domanda.domande[r.q] : undefined
    if (!voce || voce.stato !== 'needs_you' || !quesito?.opzioni[r.o]) return { stato: 'cambiata', motivo: 'This question is no longer open here: nothing was sent.' }
    const chiave = chiaveScelta(voce.uid, r.evento, r.q, quesito.multi ? r.o : undefined)
    const gia = (await caricaInviate())[chiave] ?? (await condivise())[chiave]
    if (gia) return { stato: 'inviata', o: gia.o, quando: gia.quando, gia: true }
    const volo = inVolo.get(chiave)
    if (volo) return volo
    const invio = invia(q, imp, scelto, voce, r.q, r.o, chiave).finally(() => inVolo.delete(chiave))
    inVolo.set(chiave, invio)
    return invio
  }

  /** Il computer di un bot per un comando: '' questo, il nome del suo server se lo si sta leggendo, null se non ci si arriva. */
  const computerDi = (server: ServerDiBot | undefined, letti: ServerScelto | null): string | null =>
    !server ? '' : server.via && serverLetto(letti?.via, server.via) ? server.via : null
  const dettoComputer = (server: ServerDiBot | undefined): string => (server ? `the paired server “${server.nome}”` : 'this computer')

  async function invia(q: Quadro, imp: Impostazioni, scelto: BotScelte, voce: Quadro['coda']['voci'][number], qi: number, oi: number, chiave: string): Promise<EsitoScelta> {
    // Chi riceve: il bot del menu, per id, o con «the bot that asked» quello della voce. Chi ha l'item: il bot della voce.
    const suo = q.bot.find((b) => b.nome === voce.bot && (b.server?.via ?? '') === (voce.server?.via ?? ''))
    const alSuo = scelto.id === DI_CHI_CHIEDE
    // Con la coda di un bot solo le voci non dicono di chi sono: sono del bot della coda, su questo computer.
    const chiHa = voce.bot ? suo : q.bot.find((b) => b.nome === q.coda.bot && !b.server)
    if (alSuo && (!chiHa || chiHa.soloMotore || !ID_BOT.test(chiHa.id))) return { stato: 'errore', motivo: `Cannot find “${voce.bot || q.coda.bot || 'the bot that asked'}” among Orca's bots: nothing was sent.` }
    const destino = alSuo ? chiHa : q.bot.find((b) => b.id.toLowerCase() === scelto.id && !b.soloMotore)
    if (!destino || !ID_BOT.test(destino.id)) return { stato: 'errore', motivo: EDIZIONE.scelteAllaCoda ? `Cannot find ${scelto.nome} among Orca's bots: nothing was sent.` : `“${scelto.nome || 'The chosen bot'}” (Send choices to) is no longer one of Orca's bots: nothing was sent.` }
    // La scelta va al computer dell'item, o non parte: il numero di un item vale solo sul computer che lo ha, e un
    // bot di un altro computer lo scriverebbe sul suo.
    const letti = await caricaServer()
    const delItem = computerDi(voce.server, letti), delBot = computerDi(destino.server, letti)
    if (delItem === null) return { stato: 'errore', motivo: `This item is on ${dettoComputer(voce.server)}, which Regia is not reading (Paired servers): nothing was sent.` }
    if (delBot === null) return { stato: 'errore', motivo: `“${destino.nome}” is on ${dettoComputer(destino.server)}, which Regia is not reading (Paired servers): nothing was sent.` }
    if (delItem !== delBot) return { stato: 'errore', motivo: `This item is on ${dettoComputer(voce.server)} and “${destino.nome}” is on ${dettoComputer(destino.server)}: a choice only goes to a bot on the item's computer. Nothing was sent.` }
    const eseguibile = eseguibileBuono(dip, imp.orca, memoria)
    let item: any
    try {
      item = await leggiItem(dip, eseguibile, voce.numero, delItem)
    } catch (e) {
      return { stato: 'errore', motivo: 'Cannot read the item from Orca: ' + messaggio(e) + '. Nothing was sent.' }
    }
    // La domanda dev'essere ancora quella che si è vista: stesso item dello stesso bot, che aspetta ancora
    // una risposta, stesso evento, e la stessa opzione allo stesso posto.
    const proprietario = String(item?.owner?.botId ?? suo?.id ?? '')
    const stessa =
      item &&
      (!suo || proprietario === suo.id) &&
      (item.uid === undefined || String(item.uid) === voce.uid || `${proprietario}:${item.uid}` === voce.uid) &&
      item.status === 'needs_you' &&
      String(item.question?.eventId ?? '') === voce.domanda?.evento &&
      normaDomanda(item.question, dip.casa)?.domande[qi]?.opzioni[oi]?.etichetta === voce.domanda?.domande[qi]?.opzioni[oi]?.etichetta
    const quando = dip.adesso()
    // L'item è del bot che riceve: il messaggio va nella chat dell'item, tranne quando quella chat è di un gruppo
    // di bot, che accetta posta solo dai suoi membri: allora nella chat Home del bot. Di un altro bot: nella sua
    // chat Home, col nome di chi ha l'item. Dove le scelte vanno sempre a chi tiene la coda il comando verso la
    // Home (`sceltaChat`) non c'è: un item in un gruppo resta nella sua chat, e se Orca lo rifiuta lo si dice.
    const suoItem = proprietario === destino.id
    const nellItem = suoItem && (Boolean(EDIZIONE.scelteAllaCoda) || !chatDiGruppo(item?.chat))
    const m = stessa ? messaggioScelta({ numero: voce.numero, titolo: String(item.title ?? voce.titolo), quesiti: quesitiDi(item.question), q: qi, o: oi, quando, diAltro: suoItem ? undefined : voce.bot || undefined }) : null
    if (!m) {
      chiedi(true)
      return { stato: 'cambiata', motivo: 'In Orca this question has changed or is closed: nothing was sent.' }
    }
    // La chiave si prende un attimo prima di mandare: chi l'ha già presa, anche in un altro processo, la manda lui.
    let presa: Presa | undefined
    try {
      presa = await registro?.prendi(chiave, { o: oi, quando })
    } catch (e) {
      return { stato: 'errore', motivo: 'Cannot write the shared choice register: ' + messaggio(e) + '. Nothing was sent.' }
    }
    if (presa && !presa.libera) return presa.gia ? { stato: 'inviata', o: presa.gia.o, quando: presa.gia.quando, gia: true } : { stato: 'errore', motivo: presa.motivo ?? 'Nothing was sent.' }
    const motivo = await mandaScelta(dip, eseguibile, { bot: destino.id, numero: voce.numero, nellItem, server: delBot, ...m })
    const forse = Boolean(motivo?.endsWith(FORSE))
    if (presa?.libera) await (!motivo ? presa.partita() : forse ? presa.forse() : presa.lascia()).catch((e) => orca.log('scelte: ' + messaggio(e)))
    // Col registro condiviso una scelta che forse è partita non si rimanda: lo si dice subito, senza invitare a riprovare.
    if (motivo) return { stato: 'errore', motivo: presa && forse ? motivo.replace(FORSE, FORSE_E_BASTA) : motivo }
    const fatta: SceltaInviata = { o: oi, quando, ...(delItem ? { server: delItem } : {}) }
    await caricaInviate()
    if (inviate) {
      inviate = { ...inviate, [chiave]: fatta }
      await salvaInviate(inviate)
    } else daSalvare = { ...daSalvare, [chiave]: fatta }
    orca.log(`choice sent to ${destino.nome}: item ${voce.numero}, question ${qi + 1}, option ${oi + 1}`)
    if (quadro) quadro.scelte = { ...(quadro.scelte ?? {}), [chiave]: fatta }
    // Il bot aggiornerà l'item: la coda si rilegge presto, e la carta esce quando l'ha fatto.
    chiedi(true)
    return { stato: 'inviata', o: oi, quando }
  }

  /** Un giro alla volta: chi chiede mentre uno è in corso aspetta quello. */
  function aggiorna(): Promise<Quadro> {
    if (!inCorso) {
      timer?.annulla()
      scadenza = Infinity
      inCorso = giro().finally(() => {
        inCorso = null
        // Il pannello dice lui se è visibile (`regia.visibile`): nascosto, si va a riposo subito. Un pannello che
        // non l'ha mai detto (vecchio) si sente da quello che chiede: se nessuno ha chiesto niente da prima che
        // questo giro cominciasse, si va a riposo comunque (un giro lento non conta come pannello chiuso).
        riposo = pannelloVisibile === false || ultimoPannello < ultimoGiro - PANNELLO_VIVO_MS
        // Qualcuno ha chiesto un giro mentre questo girava: parte appena si può (il risveglio da database prima
        // di tutto). Altrimenti il prossimo è quello a tempo sulla CLI.
        if (daFare.cli || daFare.ancora) programma(daFare.soloLocale ? DOPO_EVENTO_DB_MS : DOPO_EVENTO_MS)
        else programma(traGiriCli() - (dip.adesso() - ultimoCli), true)
      })
    }
    return inCorso
  }

  /** Prenota il prossimo giro tra `traMs` (mai prima del minimo tra due giri). Una prenotazione più vicina vince. */
  function programma(traMs: number, conCli = false): void {
    if (!viva) return
    const attesa = Math.max(traMs, MINIMO_TRA_GIRI_MS - (dip.adesso() - ultimoGiro), 0)
    const quando = dip.adesso() + attesa
    // Il giro a tempo porta con sé la CLI solo se è lui a scattare: lo dice chi lo prenota.
    if (timer && quando >= scadenza) return
    timer?.annulla()
    scadenza = quando
    timer = dip.dopo(attesa, () => {
      timer = null
      scadenza = Infinity
      if (conCli || dip.adesso() - ultimoCli >= traGiriCli()) daFare.cli = true
      void aggiorna().catch((e) => orca.log('giro: ' + messaggio(e)))
    })
  }

  /** Quanto si aspetta dalla fine di un giro sulla CLI: 30 secondi con un pannello aperto, cinque minuti a riposo. */
  const traGiriCli = (): number => (riposo ? GIRO_A_RIPOSO_MS : GIRO_CLI_MS)

  /**
   * Un pannello ha chiesto qualcosa: è aperto. Se il worker era a riposo, un giro subito. Un giro normale, non uno
   * intero: coda, stati e posta arrivano in pochi secondi, il resto torna con la rotazione. Quello intero resta a «refresh».
   */
  function visto(): void {
    ultimoPannello = dip.adesso()
    if (!riposo) return
    riposo = false
    chiedi(true)
  }

  /** Qualcosa è cambiato (un evento di Orca, un file): un giro presto, con la CLI se serve. Mai due insieme. */
  function chiedi(conCli: boolean): void {
    // Una richiesta piena di CLI vince su un risveglio locale-only: il giro che parte leggerà il solito tutto.
    if (conCli) daFare.soloLocale = false
    // A riposo quello che vuole la CLI aspetta il giro del minuto.
    if (conCli && riposo) return
    if (conCli) daFare.cli = true
    // Il giro in corso potrebbe aver già letto: quando finisce ne parte un altro.
    daFare.ancora = true
    if (!inCorso) programma(DOPO_EVENTO_MS)
  }

  /**
   * Un evento di Orca. Il giro a tempo parte comunque entro GIRO_CLI_MS dalla fine del precedente (cinque minuti a
   * riposo): un evento non ne aggiunge, o con tanti agenti al lavoro i giri tornerebbero uno dietro l'altro.
   * Mentre un giro gira non si chiede niente, nemmeno prima che abbia cominciato a leggere. Le schede sporche
   * restano segnate comunque: il prossimo giro (a tempo o da database) le legge.
   */
  function daEvento(): void {
    sporcoLocale.schede = true
    if (inCorso || dip.adesso() - ultimoCli < GIRO_CLI_MS) return
    chiedi(true)
  }

  /**
   * Una scrittura vera su un database SQLite di questo computer (`bot-items.sqlite`, `bot-work.sqlite`,
   * `orchestration.db`): è il risveglio che conta, e arriva anche a riposo.
   */
  function daEventoDb(): void {
    // Real local SQLite WAL write: wakes even from rest, debounced and scoped ONLY to dirty local DB commands!
    daFare.cli = true
    if (!daFare.tutto) daFare.soloLocale = true
    daFare.ancora = true
    if (!inCorso) {
      const attesa = Math.max(DOPO_EVENTO_DB_MS, MINIMO_TRA_EVENTI_DB_MS - (dip.adesso() - ultimoEventoDb))
      programma(attesa)
    }
  }

  /** «Aggiorna» dal pannello: rilegge tutto adesso, e risponde col quadro nuovo. */
  async function tutto(): Promise<Quadro> {
    // Due richieste insieme fanno un giro solo; un giro parziale in corso si lascia finire, poi parte quello intero.
    while (inCorso) {
      if (inCorsoTutto) return inCorso
      await inCorso.catch(() => {})
    }
    daFare.cli = daFare.tutto = true
    return aggiorna()
  }

  async function apri(b: Bersaglio): Promise<{ aperto: boolean; come?: 'terminale' | 'scheda'; motivo?: string }> {
    const nonTrovato = { aperto: false, motivo: 'Cannot find this tab in Orca.' }
    const terminale = typeof b?.terminale === 'string' && /^[\w:.-]{1,120}$/.test(b.terminale) ? b.terminale : null
    // Il server abbinato su cui sta la cosa da aprire; vuoto: questo computer.
    const server = typeof b?.server === 'string' ? b.server : ''
    if (server && !NOME_SERVER.test(server)) return nonTrovato
    if (server && !serverLetto((await caricaServer())?.via, server)) return { aperto: false, motivo: `That is on the paired server “${server}”, which Regia is not reading (Paired servers).` }
    const percorso = typeof b?.percorso === 'string' && b.percorso.length < 1024 ? (server ? b.percorso : espandi(b.percorso, dip.casa)) : null
    if (terminale) {
      try {
        if ((await orca.host.call('terminal.focus', { terminalId: terminale })).focused) return { aperto: true, come: 'terminale' }
      } catch {
        // Il terminale non c'è più o Orca non lo riconosce: si ripiega sulla scheda.
      }
    }
    if (percorso) {
      if (!schedeApi.length) {
        try {
          schedeApi = ((await orca.host.call('workspace.list')).workspaces as any[]).map(daApi)
        } catch {
          schedeApi = []
        }
      }
      // Lo stesso percorso può esserci qui e su un server: vale solo una scheda del computer giusto.
      const diUnServer = (s: { host: string | null }): boolean => Boolean(s.host?.startsWith('runtime:'))
      let adatte = schedeApi.filter((s) => !diUnServer(s))
      if (server) {
        const host = cli.parte?.server?.find((s) => s.via === server)?.host || `runtime:${server}`
        adatte = schedeApi.filter((s) => s.host === host)
      } else if (!schedaPer(adatte, percorso, dip.casa) && quadro?.fonti.ufficioDa === 'api') {
        // Senza la CLI le voci vengono dall'elenco di Orca, che ha anche le schede dei server: quella è l'unica adatta.
        adatte = schedeApi
      }
      // `workspace.list` spesso elenca solo questo computer: l'id che `workspace.open` apre (`folder:<id>` per una cartella,
      // `<repo>::<percorso>` per un worktree git) di una scheda di un server abbinato sta nella riga di `worktree ps` di quel server.
      const diQuelPosto = (memoria.grezza?.schede ?? []).filter((w: any) => (w?._server ?? '') === server)
      let righe = schedeApribili(diQuelPosto)
      let scheda = schedaPer(adatte, percorso, dip.casa) ?? schedaPer(righe, percorso, dip.casa)
      // A freddo (dopo un riposo del worker, nessuna riga di quel server) si legge solo `worktree ps` di quel server, non un
      // giro intero. Un server che non ha risposto da meno di un minuto non si richiede; uno già letto, anche senza id, aspetta il giro.
      if (!scheda && server && !diQuelPosto.length) {
        const lette = await leggiSchedeDi(dip, (await leggiImpostazioni()).orca, memoria, server)
        if (lette) {
          righe = schedeApribili(lette)
          scheda = schedaPer(righe, percorso, dip.casa)
        }
      }
      if (scheda) {
        try {
          await orca.host.call('workspace.open', { workspaceId: scheda.id })
          return { aperto: true, come: 'scheda' }
        } catch (e) {
          // Orca rifiuta un worktree git di un server abbinato con `selector_not_found`: si apre la casa del suo bot, o la
          // cartella genitore se è una di quel server. Ogni altro errore si dice com'è.
          const id = scheda.id
          const riga = server && (e as { code?: unknown })?.code === 'selector_not_found' ? (righe.find((r) => r.id === id) ?? schedaPer(righe, percorso, dip.casa)) : undefined
          if (riga && !riga.cartella) {
            const cartella = cartellaDi(riga, righe)
            if (cartella) {
              try {
                await orca.host.call('workspace.open', { workspaceId: cartella.id })
                return { aperto: true, come: 'scheda', motivo: `Opened ${cartella.nome || riga.bot || server} in Orca: Orca cannot open a git worktree of a paired server yet.` }
              } catch {
                // Resta il motivo di sotto.
              }
            }
            return { aperto: false, motivo: `Orca cannot open a git worktree of the paired server “${server}” yet.` }
          }
          return { aperto: false, motivo: messaggio(e) }
        }
      }
    }
    return nonTrovato
  }

  orca.panels.handle('regia.quadro', async (chiesta?: { passivo?: boolean }) => {
    // Una lettura passiva (pannello inattivo) non segna il pannello come visto: non lo risveglia dal riposo.
    if (!chiesta?.passivo && pannelloVisibile !== false) visto()
    return quadro ?? (await aggiorna())
  })
  orca.panels.handle('regia.visibile', (chiesta?: { visibile?: boolean }) => {
    const vis = Boolean(chiesta?.visibile)
    pannelloVisibile = vis
    if (vis) {
      visto()
    } else {
      riposo = true
      // If a short active timer was booked, replace it with the calm rest interval immediately.
      if (!inCorso && !daFare.soloLocale && timer) {
        timer.annulla()
        timer = null
        scadenza = Infinity
        programma(traGiriCli() - (dip.adesso() - ultimoCli), true)
      }
    }
    return { ok: true as const }
  })
  orca.panels.handle('regia.aggiorna', () => {
    visto()
    return tutto()
  })
  orca.panels.handle('regia.apri', (bersaglio) => apri(bersaglio))
  // Un'opzione premuta nella coda: la scelta va al bot dell'impostazione, se c'è. Solo da un clic nel pannello, mai da un giro.
  orca.panels.handle('regia.scelta', (chiesta) => scegli(chiesta))
  // Il menu «Send choices to» della Queue: quale bot riceve le scelte. Non manda niente.
  if (!EDIZIONE.scelteAllaCoda) orca.panels.handle('regia.botScelte', (chiesta) => sceglieBot(chiesta))
  // Il menu «Paired servers»: quali server abbinati leggere. Non manda niente.
  if (!EDIZIONE.senzaServer) orca.panels.handle('regia.server', (chiesta) => sceglieServer(chiesta))
  // L'immagine caricata di un bot. Il pannello dà solo l'id di un bot del quadro: si cerca tra le
  // foto già lette (dalle case dei bot, e per quelli dei server dall'app di Orca), e da qui non parte nessuna lettura di file.
  orca.panels.handle('regia.foto', async (chiesta) => {
    const id = typeof chiesta?.bot === 'string' ? chiesta.bot : ''
    const bot = id ? quadro?.bot.find((b) => b.id === id) : undefined
    const sua = bot ? fotoDi([...foto, ...fotoServer], bot)?.sua : null
    return sua ? { impronta: sua.impronta, url: sua.url } : null
  })

  // Il registro di una prova della sandbox. Il pannello dà solo l'id di una prova del quadro: il nome del
  // file è quello letto dal suo file di stato, e si cerca soltanto nella cartella dei registri.
  orca.panels.handle('regia.registro', async (chiesta) => {
    const id = typeof chiesta?.prova === 'string' ? chiesta.prova : ''
    const prova = id ? sandbox?.prove.find((p) => p.id === id) : undefined
    if (!prova) return { stato: 'sconosciuta' as const, nome: '', testo: '' }
    const testo = prova.registro ? await leggiRegistro(dip, prova.registro) : null
    return testo === null ? { stato: 'manca' as const, nome: prova.registro, testo: '' } : { stato: 'pronto' as const, nome: prova.registro, testo }
  })

  // Il comando della palette e il clic sulla voce di stato: fanno comparire la barra destra, dove
  // sta il pannello. Un plugin non può aprire direttamente il proprio pannello.
  orca.commands.register(COMANDO, async () => {
    try {
      await orca.host.call('commands.run', { action: 'sidebar.right.toggle' })
      return `${EDIZIONE.plugin ?? NOME} is in the right sidebar.`
    } catch (e) {
      return 'Cannot open the sidebar: ' + messaggio(e)
    }
  })

  for (const evento of ['agent.status.changed', 'workspace.changed', 'workspace.created', 'workspace.removed'] as const) {
    orca.events.on(evento, () => daEvento())
  }
  orca.settings.onDidChange?.(() => chiedi(true))

  ferma = () => {
    viva = false
    timer?.annulla()
    for (const occhio of occhi.values()) occhio.chiudi()
    occhi.clear()
    cambi.clear()
  }
  // Il primo giro parte poco dopo l'avvio, non dentro activate.
  programma(PRIMO_GIRO_MS)
}

export default function activate(orca: OrcaWorkerApi): void {
  avvia(orca)
}

export function deactivate(): void {
  ferma?.()
  ferma = null
}
