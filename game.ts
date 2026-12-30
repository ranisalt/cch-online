import black from "./black.json"
import white from "./white.json"

type Prompt = (typeof black)[number]
type Card = (typeof white)[number]
type PublishedRound = {
  round: number
  judge?: string
  entries: {
    name: string
    prompt: string
    answers: string[]
    votes?: number
    winner: boolean
  }[]
}
export type Mode = "vote" | "judge"
export type Action = { type: string; cards?: string[]; choice?: number }

export class Player {
  readonly token = crypto.randomUUID()
  hand: Card[] = []
  prompt?: Prompt
  answer: Card[] = []
  vote?: number
  points = 0
  online = true

  constructor(readonly name: string) {}
}

function shuffle<T>(items: T[]) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[items[i], items[j]] = [items[j], items[i]]
  }
  return items
}

export function count(prompt: Prompt) {
  return prompt.pick ?? (prompt.blanks || 1)
}

export class Room {
  players: Player[] = []
  phase: "lobby" | "play" | "vote" | "result" | "end" = "lobby"
  round = 0
  judge?: Player
  entries: Player[] = []
  winners: Player[] = []
  private history: PublishedRound[] = []
  private standings: { name: string; points: number }[] = []
  private prompts: Prompt[] = []
  private deck: Card[] = []

  constructor(readonly code: string, readonly mode: Mode) {}

  join(name: string) {
    if (this.phase !== "lobby") throw Error("A partida já começou.")
    if (this.players.length >= 12) throw Error("A sala está cheia.")
    if (!name || name.length > 20) throw Error("Use um apelido de até 20 caracteres.")
    if (this.players.some(p => p.name.toLowerCase() === name.toLowerCase()))
      throw Error("Esse apelido já está em uso.")
    const player = new Player(name)
    this.players.push(player)
    return player
  }

  leave(player: Player) {
    this.players = this.players.filter(p => p !== player)
    if (this.phase === "lobby" || this.phase === "end") return
    if (this.players.length < 3) {
      this.reset()
    } else if (this.phase !== "result") {
      this.beginRound()
    }
  }

  private reset() {
    this.phase = "lobby"
    this.round = 0
    this.history = []
    this.standings = []
    this.prompts = []
    this.deck = []
    this.entries = []
    this.winners = []
    this.judge = undefined
    for (const p of this.players) {
      p.points = 0
      p.prompt = undefined
      p.hand = []
      p.answer = []
      p.vote = undefined
    }
  }

  private beginRound() {
    this.round++
    this.phase = "play"
    this.entries = []
    this.winners = []
    if (this.mode === "judge") {
      this.judge = this.players[(this.round - 1) % this.players.length]
    }
    const needed = this.judge ? 1 : this.players.length
    if (this.prompts.length < needed) this.prompts = shuffle([...black])
    const common = this.judge && this.prompts.pop()
    for (const p of this.players) {
      p.vote = undefined
      p.hand = p.hand.filter(c => !p.answer.includes(c))
      p.answer = []
      p.prompt = common ?? this.prompts.pop()!
    }
    for (const p of this.players) {
      while (p.hand.length < 10) {
        if (!this.deck.length) {
          const held = new Set(this.players.flatMap(p => p.hand))
          this.deck = shuffle(white.filter(c => !held.has(c)))
        }
        p.hand.push(this.deck.pop()!)
      }
    }
  }

  act(p: Player, action: Action) {
    const { type, cards, choice } = action
    if (!this.players.includes(p)) throw Error("Você saiu da sala.")
    if (type === "start" || type === "next" || type === "restart") {
      const expected = { start: "lobby", next: "result", restart: "end" }[type]
      if (this.phase !== expected || p !== this.players[0]) throw Error("Aguarde quem criou a sala.")
      if (type === "restart") this.reset()
      if (this.players.length < 3 || this.players.some(p => !p.online)) {
        if (type === "restart") return
        throw Error("Aguarde pelo menos 3 pessoas e todos se conectarem.")
      }
      this.beginRound()
      return
    }
    if (type === "play" && this.phase === "play" && p !== this.judge && !p.answer.length) {
      if (!Array.isArray(cards) || cards.length !== count(p.prompt!) || new Set(cards).size !== cards.length)
        throw Error("Confira a quantidade de cartas.")
      p.answer = cards.map(id => {
        const card = p.hand.find(c => c.id === id)
        if (!card) throw Error("Escolha uma carta da sua mão.")
        return card
      })
      const participants = this.players.filter(player => player !== this.judge)
      if (participants.every(player => player.answer.length)) {
        this.entries = shuffle(participants)
        this.history.push({
          round: this.round,
          judge: this.judge?.name,
          entries: this.entries.map(player => ({
            name: player.name, prompt: player.prompt!.text,
            answers: player.answer.map(card => card.text), winner: false,
          })),
        })
        this.phase = "vote"
      }
      return
    }
    if (type === "vote" && this.phase === "vote" && p.vote === undefined && (!this.judge || p === this.judge)) {
      if (typeof choice !== "number" || !Number.isInteger(choice) || !this.entries[choice] || this.entries[choice] === p)
        throw Error("Escolha uma resposta de outra pessoa.")
      p.vote = choice
      if (this.judge || this.players.every(player => player.vote !== undefined)) {
        const scores = this.entries.map((_, i) => this.players.filter(player => player.vote === i).length)
        const high = Math.max(...scores)
        this.winners = this.entries.filter((_, i) => scores[i] === high)
        this.history.at(-1)!.entries.forEach((entry, i) => {
          entry.votes = scores[i]
          entry.winner = entry.votes === high
        })
        for (const winner of this.winners) winner.points++
        this.phase = this.winners.some(w => w.points >= 5) ? "end" : "result"
        if (this.phase === "end") {
          this.standings = this.players.map(p => ({ name: p.name, points: p.points }))
            .sort((a, b) => b.points - a.points)
        }
      }
      return
    }
    throw Error("Essa ação não está disponível agora.")
  }

  view(me: Player) {
    const reveal = this.phase === "result" || this.phase === "end"
    return {
      code: this.code, mode: this.mode, phase: this.phase, round: this.round,
      history: this.phase === "end" ? this.history : undefined,
      standings: this.phase === "end" ? this.standings : undefined,
      name: me.name, host: me === this.players[0], judge: this.judge?.name,
      players: this.players.map(p => ({
        name: p.name, points: p.points, online: p.online,
        ready: this.phase === "play" ? !!p.answer.length : this.phase === "vote" && p.vote !== undefined,
      })),
      prompt: me.prompt?.text, count: me.prompt && count(me.prompt),
      hand: this.phase === "play" && me !== this.judge ? me.hand : [],
      played: me.answer.map(c => c.id), voted: me.vote,
      entries: this.entries.map((p, i) => ({
        prompt: p.prompt!.text, answers: p.answer.map(c => c.text), mine: p === me,
        name: reveal ? p.name : undefined,
        votes: reveal ? this.history.at(-1)!.entries[i].votes : undefined,
        champion: this.phase === "end" && p.points >= 5,
        winner: this.winners.includes(p),
      })),
    }
  }
}
