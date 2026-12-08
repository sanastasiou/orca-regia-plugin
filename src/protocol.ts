// Il contratto tra il worker (src/worker.ts) e il pannello (panel/regia.js), dichiarato una volta.

export type AgenteScheda = {
  tipo: string
  stato: string
  titolo: string
  /** Il nome della conversazione, cioè della scheda del terminale. */
  scheda: string
  cosaFa: string
  da: number | null
  worker: boolean
  terminale: string | null
}

export type Scheda = {
  progetto: string
  nome: string
  percorso: string
  /** Il server abbinato su cui sta la scheda, per come lo si chiede (`--environment`). Senza: questo computer. */
  server?: string
  tipo: 'worktree' | 'cartella'
  ramo: string
  stato: string
  bot: string | null
  terminali: number
  ultimaAttivita: number | null
  pr: { numero: number | null; titolo: string; stato: string; controlli: string } | null
  agenti: AgenteScheda[]
}

/** Una domanda di un item con le sue risposte rapide, come le scrive il bot (`--ask`, `--option`, `--recommended`, `--multi`). */
export type Quesito = {
  chiede: string
  /** Le risposte rapide, nell'ordine del bot: l'etichetta e la nota che la accompagna (vuota se non c'è). */
  opzioni: { etichetta: string; dettaglio: string }[]
  /** L'indice dell'opzione consigliata. Null: nessuna. */
  consigliata: number | null
  /** Se ne può scegliere più d'una. */
  multi: boolean
}

/** Una scelta mandata con un clic al bot scelto nel menu «Send choices to»: quale opzione, e quando; `server`: l'item è di quel server abbinato. */
export type SceltaInviata = { o: number; quando: number; server?: string }

/**
 * Il server abbinato su cui vive un bot. `via`: come lo si chiede (`--environment`); null: Orca lo nomina in un modo che
 * non entra in un comando. `vecchio`: il server è acceso nel menu ma non risponde, e quello che si vede è l'ultimo letto.
 */
export type ServerDiBot = { nome: string; via: string | null; vecchio?: boolean }
/** Un server abbinato che Orca nomina, per il pannello: `letto`: acceso nel menu «Paired servers»; `ok`: ha risposto all'ultimo giro. */
export type ServerNelQuadro = { via: string; nome: string; letto: boolean; ok: boolean }
/** La scelta del menu «Paired servers», com'è nello storage del plugin: `*` (tutti) o un server. Senza: spento. */
export type ServerScelto = { via: string; nome: string }

/** Cosa chiede il pannello al worker quando si preme un'opzione: solo la voce, l'evento della domanda e due numeri. */
export type RichiestaScelta = { item: string; evento: string; q: number; o: number }

/**
 * Com'è andata: `inviata` (anche quando era già partita prima: allora `gia`), `cambiata` (la domanda non è
 * più quella, o l'item non aspetta più una risposta: niente è partito), `spento` (nel menu «Send choices
 * to» non c'è un bot: niente parte, il pannello copia e apre la chat), `errore` (niente è partito, o
 * non si sa: `motivo` lo dice).
 */
/** Il bot scelto nel menu «Send choices to», com'è salvato nello storage del plugin: il suo id, e il nome per dirlo se sparisce. */
export type BotScelte = { id: string; nome: string }

export type EsitoScelta =
  | { stato: 'inviata'; o: number; quando: number; gia?: boolean }
  | { stato: 'cambiata'; motivo: string }
  | { stato: 'spento' }
  | { stato: 'errore'; motivo: string }

export type OffertaBot = {
  /** Il nome del bot proposto, solo da `--name` o dal grassetto vicino a «propos…»; vuoto altrimenti. */
  nome: string
}

export type Domanda = {
  /** L'evento della domanda: una domanda nuova è un evento nuovo. */
  evento: string
  contesto: string
  /** La prima domanda, in una riga (per avvisi e schede). Vuota: c'è solo il contesto. */
  chiede: string
  /** Tutte le domande, ognuna con le sue opzioni: al massimo 5, con al massimo 8 opzioni ciascuna, come in Orca. */
  domande: Quesito[]
}

export type Bot = {
  id: string
  /** Il nome com'è in Orca, emoji compresa («👑 Atlas»). Può cambiare: chi è il bot lo dicono l'id e la casa. */
  nome: string
  /** La cartella della sua casa sotto ~/.orca/bots (`atlas`, `echo`). Null: non si sa. Icona e foto vanno con lei. */
  casa: string | null
  /**
   * La foto profilo è quella scelta in Orca (`avatar` nel bot.json), una sola di queste tre; tutte null:
   * l'icona ricavata dal nome. `foto`: l'id di una mascotte (`N1`).
   */
  foto: string | null
  /** Un'emoji scelta come avatar. */
  emoji: string | null
  /**
   * L'immagine caricata in Orca (`upload:…`: l'`avatar.png` nella casa del bot). Qui c'è solo
   * l'impronta (cambia quando cambia l'id in bot.json o il file); l'immagine si chiede con `regia.foto`.
   * `intera`: è una figura su fondo trasparente, va mostrata tutta e non ritagliata.
   */
  fotoSua: { impronta: string; intera: boolean } | null
  inPausa: boolean
  /** Il tipo di agente del bot, in parole («Claude Code»). Vuoto: non si sa. */
  agente: string
  specialita: string
  /** La sessione del bot nella sua casa, se Orca la elenca: dice se sta lavorando adesso. */
  sessione: { stato: string; da: number | null; percorso: string; terminale: string | null } | null
  /**
   * La Home Chat del bot come la dà `bot chats`: il suo id; se è ancora vuota (né una richiesta né una risposta); la sua
   * ultima attività (ms; null se la CLI non la dà); e quando la si è letta (manca: non si sa). Manca del tutto se la CLI
   * non dice quale chat è la Home.
   */
  chatHome?: { id: string; vuota: boolean; ultima: number | null; letta?: number }
  /** Il percorso della casa del bot, anche quando non ha ancora una sessione aperta. */
  casaPercorso?: string
  chat: { ultimaAttivita: number | null; ultimoDetto: string; ultimaRichiesta: string }[]
  item: {
    uid: string
    numero: number
    titolo: string
    stato: string
    domanda: Domanda | null
    /** Un item che parla di una carta «Create bot», che Orca mostra solo nella chat del bot. */
    creaBot?: OffertaBot
    /** Il titolo della chat dell'item, solo per una voce con `creaBot`: un indizio nell'avviso. */
    chatTitolo?: string
    consegne: { titolo: string; stato: string; inizio: number | null; fine: number | null; esito: string }[]
    ultimaAttivita: number | null
    /** Quando è nato l'item. L'ultima attività non dice l'età: un item ritoccato per riordinarlo sembrerebbe nuovo. */
    nato?: number | null
  }[]
  worker: Scheda[]
  /**
   * Gli agenti che questo bot ha avviato e che ci sono ancora: prima chi aspetta, poi chi è in errore,
   * chi lavora, chi ha finito. Vuoto: nessuno (o non si sa: senza CLI restano solo i sub-agenti).
   */
  figli?: Figlio[]
  /** Quanti sub-agenti delle sue sessioni hanno già finito. Null: non si sa. */
  subConclusi?: number | null
  automazioni: Quadro['automazioni']
  /** Riconosciuto solo dal Motore, perché la CLI non risponde: niente item né worker. */
  soloMotore?: boolean
  /** Vive su un server abbinato: quello che lo riguarda si legge e si manda lì, o non si manda. Senza: questo computer. */
  server?: ServerDiBot
}

/**
 * Un agente avviato da un bot: un worker di orchestrazione, un agente in un terminale di un suo spazio di
 * lavoro, o un sub-agente di Claude Code di una sua sessione.
 */
export type Figlio = {
  /** Stabile finché è lo stesso agente: il pannello ci riconosce chi nasce e chi sparisce. */
  chiave: string
  nome: string
  tipo: 'worker' | 'agente' | 'sub'
  /** lavoro, aspetta (una risposta), finito, errore (la consegna è fallita o è stata abbandonata), fermo. */
  stato: 'lavoro' | 'aspetta' | 'finito' | 'errore' | 'fermo'
  /** Il tipo di agente in parole («Claude Code»). Vuoto: non si sa. */
  agente: string
  /** Un sub-agente visto nell'ultimo file di stato, che ora è fermo: c'era allora, adesso non si sa. */
  vecchio?: boolean
  da: number | null
  apri: Bersaglio | null
}

export type Agente = {
  nome: string
  bot: boolean
  stato: string
  dettaglio: string
  daSecondi: number | null
  da?: number | null
  /** Il tipo di agente in parole («Claude Code», «Grok», «Codex»). Vuoto: non si sa. */
  agente: string
  /** Il nome della scheda del terminale in Orca, quando la CLI lo dà. */
  scheda: string
  /** Sessione in background, fuori da un terminale interattivo. */
  inSfondo: boolean
  /** Vuoto: manca. */
  modello: string
  /** Lo sforzo (effort) come lo dichiara l'agente: low, medium, high, xhigh, max. Vuoto: manca. */
  sforzo: string
  /** Token nel contesto e ampiezza della finestra. Null: manca. */
  contesto: number | null
  finestra: number | null
  contestoPct: number | null
  /** Quando scade la cache del prompt (ms). Nel passato: è fredda. Null: manca. */
  cacheScade: number | null
  ruolo: string
  inOrca: boolean
  terminale: string | null
  cartella: string
  domanda: string
  tocca: string[]
  subAttivi: number
  /** Sub-agenti che hanno finito. Null: manca. */
  subConclusi: number | null
  /**
   * Il file di stato è fermo: modello, sforzo, contesto, cache e sub-agenti sono gli ultimi che portava, a
   * quest'ora (ms). Restano a schermo, segnati come non aggiornati. Assente: i dati sono freschi.
   */
  vecchio?: number
  /** Anche lo stato è l'ultimo del file di stato: nessun'altra fonte vede questo agente (non ha un terminale di Orca). */
  statoVecchio?: boolean
  /** La chat è stata letta da quel server abbinato. Senza: questo computer. */
  server?: string
  /** Di una sessione di un bot, come la chiama il file di stato: è così che si riconosce la Home. L'avatar dell'Office non la porta. */
  chat?: string
  /**
   * Solo sull'avatar di un bot: le sue altre sessioni che hanno il dato del contesto. `contesto`, `finestra` e
   * `contestoPct` dell'avatar sono invece quelli della sua Home, o mancano se non si sa quale sia.
   */
  altreChat?: AltraChat[]
}

/** Una sessione di un bot che non è la sua Home (o che non si sa se lo sia), per leggerne la finestra a parte. */
export type AltraChat = Pick<Agente, 'stato' | 'daSecondi' | 'da' | 'contesto' | 'finestra' | 'contestoPct' | 'terminale' | 'cartella' | 'vecchio' | 'server'> & {
  /** Il nome della sessione nel file di stato. Vuoto: non ne ha. */
  titolo: string
}

export type Progetto = { nome: string; schede: string[]; agenti: Agente[] }

export type Messaggio = {
  id: string
  tipo: string
  da: { nome: string; ruolo: string }
  a: { nome: string; ruolo: string }
  oggetto: string
  primaRiga: string
  quando: number | null
}

/** Dove porta un clic: una cartella di lavoro e, se c'è, il terminale dell'agente. */
export type Bersaglio = { percorso: string | null; terminale: string | null; server?: string }

export type Attesa = {
  /** Stabile finché la stessa cosa aspetta: serve a non ripetere l'avviso. */
  chiave: string
  origine: 'item' | 'agente'
  chi: string
  dove: string
  titolo: string
  domanda: Domanda | null
  da: number | null
  apri: Bersaglio | null
}

/** Un task nella coda dell'orchestratore: un suo item, e solo suo. */
export type VoceCoda = {
  uid: string
  numero: number
  titolo: string
  stato: string
  domanda: Domanda | null
  /** Da quando è in questo stato (ultima attività dell'item). */
  da: number | null
  /** Chi ci lavora, quando si capisce: il worker con una consegna in corso o il progetto del titolo. */
  chi: string
  /**
   * Dal titolo, quando è scritto così: `<pallino> <Progetto> · <cosa> · ⏰ <gg/mm hh:mm>`.
   * 0 🔴 oggi o scaduto, 1 🟠 entro 3 giorni, 2 🟡 questa settimana, 3 ⚪ quando capita. Una scadenza di oggi
   * o già passata porta a 0 anche se il pallino è rimasto indietro.
   */
  priorita: 0 | 1 | 2 | 3
  /** Falso: un titolo vecchio, senza pallino. Vale P3 e si vede in grigio. */
  conPallino: boolean
  /** Il progetto, cioè la corsia. Vuoto: dal titolo non si ricava. */
  progetto: string
  /** Il titolo senza pallino, progetto e scadenza. */
  testo: string
  /** La scadenza (ms); senza ora, la fine di quel giorno. Null: non c'è. */
  scadenza: number | null
  conOra: boolean
  /** Quando è nato l'item: da qui l'età. */
  nato: number | null
  /** È di oggi: P0, oppure scade oggi o è già scaduto. */
  oggi: boolean
  /** Il bot che ha questo item: è nella sua chat che si risponde. */
  bot: string
  /** Un item che parla di una carta «Create bot», che Orca mostra solo nella chat del bot. */
  creaBot?: OffertaBot
  /** Il titolo della chat dell'item, solo per una voce con `creaBot`: un indizio nell'avviso. */
  chatTitolo?: string
  /** Il server abbinato di quel bot, e quindi dell'item. Senza: questo computer. */
  server?: ServerDiBot
}

export type Coda = {
  /** Il bot che tiene la coda, scelto nelle impostazioni. Vuoto: la coda è di tutti i bot. */
  bot: string
  /** Nessun bot scelto: in coda ci sono gli item aperti di tutti i bot, e le corsie sono i bot. */
  diTutti: boolean
  /** Falso se quel bot non c'è, o se la CLI non risponde e dei suoi item non si sa niente. */
  presente: boolean
  /** Già in ordine: per priorità; a parità prima chi aspetta una risposta, poi in corso, poi previsti; poi per scadenza. */
  voci: VoceCoda[]
  /** Quanti aspettano una decisione, in tutto. */
  aspettano: number
  /** «Decidi adesso»: gli uid di al massimo cinque item che aspettano una risposta, per priorità e poi per scadenza. */
  decidi: string[]
  /** Quanti item aperti sono di oggi (P0, in scadenza oggi o scaduti). */
  oggi: number
  inCorso: number
  /** Le corsie che hanno almeno un item, nell'ordine voluto. Vuoto: gli item senza progetto, in fondo. */
  progetti: string[]
}

export type Fonti = {
  /**
   * `parziale`: la CLI risponde, ma `bot list` no: i bot sono quelli dell'ultima lista intera, arrivata a `da`, e i server collegati possono essere cambiati.
   * `server`: i server abbinati che Orca nomina, quali si leggono e se rispondono. Senza server abbinati non c'è.
   */
  cli: { ok: boolean; quando: number | null; errore: string | null; parziale?: { secondi: number; da: number }; server?: ServerNelQuadro[] }
  /**
   * `spento`: il file di stato facoltativo non è stato chiesto. Non è un guasto, e non si legge niente.
   * `ok`: il file è stato aggiornato da meno di un minuto. `ultimi`: è fermo, e nel quadro ci sono i suoi
   * ultimi dati, segnati come non aggiornati.
   */
  motore: { ok: boolean; aggiornato: number | null; errore: string | null; spento: boolean; ultimi?: boolean }
  ufficioDa: 'motore' | 'cli' | 'api' | 'niente'
  incrociDisponibili: boolean
}

/**
 * Una prova nella sandbox degli audit (~/orca/sandbox): un agente sta eseguendo codice di terzi. Viene dal
 * file di stato che `sandbox.sh` tiene in `attive/<id>.json` mentre la prova gira (formato: LEGGIMI.md della
 * sandbox). Sola lettura. Un campo che nel file manca o è null qui è vuoto o null: non viene inventato.
 */
export type Prova = {
  /** `<AAAAMMGG-hhmmss>-<nome>-<pid>`, uguale al nome del file. */
  id: string
  nome: string
  /** `finita`: il file non c'è più. La prova resta qualche minuto nel quadro, per poterne aprire il registro. */
  stato: 'avvio' | 'in_corso' | 'chiusura' | 'finita'
  /** Il programma dell'agente che l'ha lanciata (`claude`, `codex`…). Vuoto: non si sa. */
  agente: string
  /** Il bot che l'ha lanciata (`--chi`, o la sua casa). Vuoto: non si sa. */
  bot: string
  /** Gli identificativi di Orca: legano la prova alla scheda dell'agente. */
  terminale: string | null
  worktree: string | null
  workspace: string | null
  scheda: string | null
  cartella: string
  comando: string
  inizio: number | null
  /** Falso: rete chiusa. Vero: aperta solo verso `dominio`. */
  rete: boolean
  dominio: string
  tempoMax: number | null
  cpuMax: number | null
  memMaxMb: number | null
  /** Tentativi bloccati finora (rete, file, servizi). */
  bloccati: number
  memoriaMb: number | null
  processi: number | null
  /** Secondi dall'inizio. Null all'avvio: il file non lo porta ancora. */
  secondi: number | null
  /** Solo il nome del file di registro: il worker lo cerca nella cartella dei registri, e solo lì. */
  registro: string
  /** Quando il worker l'ha vista finire (ms). */
  finita?: number
}

export type CiGateRca = {
  ledgerKey?: string
  jobKey?: string
  kind?: string
  state: string
  round?: number
  maxRounds?: number
  hunterModel?: string | null
  reviewerModel?: string | null
  verdict?: string | null
  confidence?: string | null
  failingStep?: string | null
  pipelineNumber?: number | null
  pipelineUrl?: string | null
  prHeadSha?: string | null
  summary?: string | null
  fixBrief?: string | null
  deliveredToLead?: boolean
  deliveryState?: string | null
  deliveryNote?: string | null
}

export type CiGateRcaJob = CiGateRca & {
  jobKey: string
  kind: 'pre_merge_ci' | 'post_merge_deploy' | string
  repo: string
  shortRepo: string
  targetLabel: string
  prNumber?: number | null
  commitSha?: string | null
  lead: string
  leadId: string
  leadUuid?: string | null
}

export type CiGatePr = {
  repo: string
  shortRepo: string
  number: number
  title: string
  url: string
  lead: string
  leadId: string
  leadUuid?: string | null
  headSha: string
  stage: string
  review: {
    passed: boolean
    tier: string
    required: string[]
    approved: string[]
    changesRequested: string[]
    freshChangesRequested?: string[]
    staleChangesRequested?: string[]
    feedbackDelivery?: { delivered?: boolean; queued?: boolean; note?: string } | null
  }
  mq: {
    state: string
    status?: string
    labels?: string[]
    pipelineNumber?: number | null
    pipelineStatus?: string | null
    pipelineUrl?: string | null
  }
  rca?: CiGateRca | null
}

export type CiGateDeploy = {
  repo: string
  shortRepo: string
  branch: string
  pipelineNumber: number
  pipelineUrl: string
  commitSha: string
  lead: string
  leadId: string
  leadUuid?: string | null
  status: string
  goalDone?: boolean
  failingStep?: string | null
  rca?: CiGateRca | null
}

export type CiGateStato = {
  version: number
  updatedAt: number
  repos: string[]
  prs: CiGatePr[]
  deploys: CiGateDeploy[]
  rcaJobs?: CiGateRcaJob[]
  summary: {
    openPrs: number
    reviewPending: number
    changesRequested: number
    awaitingRereview?: number
    reviewApproved: number
    inQueue: number
    preMergeRunning: number
    preMergeFailing: number
    deployGreen: number
    deployRunning: number
    deployFailing: number
    rcaActive: number
    rcaVerified: number
  }
}

export type Quadro = {
  quando: number
  /** Intervallo tra giri CLI (ms), usato dal pannello per la soglia di dato fermo senza magic number. */
  giroMs?: number
  /** Le animazioni sono spente nelle impostazioni: il pannello si comporta come con «riduci movimento». */
  fermo: boolean
  /**
   * La sandbox degli audit: le prove in corso e quelle appena finite. Manca del tutto dove la sandbox non
   * c'è (un'altra macchina, la versione per lo store): lì il pannello non mostra niente che la riguardi.
   */
  sandbox?: { prove: Prova[] }
  /** Stato live del closed-loop CI gate (Review gate -> gitea-mq -> Deploy + Hunter<->Reviewer RCA). */
  ciGate?: CiGateStato
  /**
   * Le scelte già mandate dalla coda al bot scelto nel menu «Send choices to» e che valgono ancora (la voce
   * aspetta ancora una risposta, con la stessa domanda), per `chiaveScelta`: il pannello le mostra come
   * inviate e non le rimanda.
   */
  scelte?: Record<string, SceltaInviata>
  /**
   * Dove va una scelta premuta nella coda: il bot scelto nel menu «Send choices to» della Queue (salvato
   * nello storage del plugin). `bot` e `id`: c'è, e il clic gli manda la scelta. `manca`: il bot scelto non
   * è più tra i bot di Orca (il suo nome com'era). `suo`: al bot che ha l'item, ogni volta il suo. Null
   * (nessun bot scelto, il default): il clic non manda niente, copia la risposta e apre la chat.
   */
  invioScelte?: { bot: string; id: string } | { manca: string } | { suo: true } | null
  /** La scelta del menu «Paired servers». Senza: spento, e si legge solo questo computer. */
  serverScelto?: ServerScelto
  fonti: Fonti
  conteggi: { agenti: number; lavoro: number; aspettano: number; errori: number; incroci: number }
  /** Tutto quello che aspetta una risposta, anche fuori dalla coda: serve agli avvisi. */
  attese: Attesa[]
  /** La coda: è lei che conta nella scheda «Coda» e nella barra di stato. */
  coda: Coda
  bot: Bot[]
  botInArrivo: string[]
  automazioni: {
    id: string
    nome: string
    botId: string | null
    regola: string | null
    attiva: boolean
    prossima: number | null
    ultima: number | null
    controlloPrima: boolean
  }[]
  messaggi: Messaggio[]
  schede: Scheda[]
  progetti: Progetto[]
  incroci: { tipo: string; percorso: string; agenti: string[] }[]
  zone: { percorso: string; agenti: { agente: string; progetto: string; stato: string }[] }[]
}

declare module 'orca' {
  interface PluginRequests {
    /** L'ultimo quadro; il primo giro parte se non ce n'è ancora uno. Con `passivo` la lettura non segna il pannello come visto (non lo risveglia dal riposo). */
    'regia.quadro': { input?: { passivo?: boolean }; output: Quadro }
    /** Rilegge adesso tutte le fonti (senza sovrapporsi a un giro in corso). */
    'regia.aggiorna': { output: Quadro }
    /** Porta Orca su una scheda o su un terminale. Non scrive niente. */
    'regia.apri': { input: Bersaglio; output: { aperto: boolean; come?: 'terminale' | 'scheda'; motivo?: string } }
    /** L'immagine caricata di un bot (per id), tra quelle già lette dalle case dei bot. Null: non ne ha. */
    'regia.foto': { input: { bot: string }; output: { impronta: string; url: string } | null }
    /**
     * Il registro di una prova della sandbox, per id di una prova del quadro: il nome del file non arriva mai
     * dal pannello. `manca`: non è ancora stato scritto (la prova gira) o non c'è; `sconosciuta`: quell'id non è nel quadro.
     */
    'regia.registro': { input: { prova: string }; output: { stato: 'pronto' | 'manca' | 'sconosciuta'; nome: string; testo: string } }
    /** Il pannello dice se è davvero visibile: nascosto, il worker parte a riposo subito; la risposta non serve a nessuno. */
    'regia.visibile': { input: { visibile: boolean }; output: { ok: true } }
  }
  interface PluginPanelEvents {
    /** Il quadro è cambiato: il pannello lo richiede con regia.quadro. */
    'regia.cambiato': { quando: number }
  }
}
