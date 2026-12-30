import { expect, test } from "bun:test"
import black from "./black.json"
import white from "./white.json"
import { Room, count } from "./game"
import { serve } from "./server"

test("baralho completo, IDs únicos e lacunas correspondentes ao texto", () => {
  expect(black).toHaveLength(90)
  expect(white).toHaveLength(460)
  const cards = [...black, ...white]
  expect(new Set(cards.map(c => c.id)).size).toBe(cards.length)
  for (const c of cards) expect(c.blanks).toBe(c.text.match(/___/g)?.length ?? 0)
  expect(black.filter(c => count(c) === 3)).toHaveLength(2)
  expect(black.filter(c => count(c) === 2)).toHaveLength(12)
})

test("voto popular, privacidade, empate e vitória aos cinco", () => {
  const room = new Room("TESTE", "vote")
  const [a, b, c] = ["A", "B", "C"].map(n => room.join(n))
  const published = []
  expect(() => room.act(b, { type: "start" })).toThrow()
  for (let round = 1; round <= 5; round++) {
    room.act(a, { type: round === 1 ? "start" : "next" })
    expect(new Set(room.players.map(p => p.prompt)).size).toBe(3)
    expect(new Set(room.players.flatMap(p => p.hand)).size).toBe(30)
    expect(() => room.act(a, { type: "play", cards: b.hand.slice(0, count(a.prompt!)).map(c => c.id) })).toThrow()
    for (const p of room.players) {
      room.act(p, { type: "play", cards: p.hand.slice(0, count(p.prompt!)).map(c => c.id) })
    }
    expect(room.view(a).entries.every(e => e.name === undefined)).toBe(true)
    expect(room.view(a).history).toBeUndefined()
    published.push(room.entries.map(p => ({
      name: p.name, prompt: p.prompt!.text, answers: p.answer.map(card => card.text),
    })))
    const vote = (p: typeof a, target: typeof a) => room.act(p, { type: "vote", choice: room.entries.indexOf(target) })
    expect(() => vote(a, a)).toThrow()
    vote(a, b)
    expect(() => vote(a, c)).toThrow()
    vote(b, round === 1 ? c : a)
    vote(c, a)
    expect(a.points).toBe(round)
    expect(b.points).toBe(1)
    expect(c.points).toBe(1)
  }
  expect(room.phase).toBe("end")
  room.leave(a)
  const { history, standings } = room.view(b)
  expect(standings).toEqual([{ name: "A", points: 5 }, { name: "B", points: 1 }, { name: "C", points: 1 }])
  expect(history!.map(r => r.entries.map(({ name, prompt, answers }) => ({ name, prompt, answers })))).toEqual(published)
  expect(history![0].entries.every(e => e.winner && e.votes === 1)).toBe(true)
  expect(history![4].entries.filter(e => e.winner).map(e => e.name)).toEqual(["A"])
  const result = room.view(b).entries
  expect(result.find(e => e.champion)?.name).toBe("A")
  expect(result.find(e => e.name === "B")?.votes).toBe(1)
  expect(() => room.act(c, { type: "restart" })).toThrow()
  room.act(b, { type: "restart" })
  expect(room.phase).toBe("lobby")
  expect(room.view(b).host).toBe(true)
  room.join("D")
  room.act(b, { type: "start" })
  expect(room.round).toBe(1)
})

test("histórico do juiz inclui apenas respostas publicadas e preserva a escolha de cada juiz", () => {
  const room = new Room("TESTE", "judge")
  const [a,b,c] = ["A","B","C"].map(name => room.join(name))
  for (let i = 0; i < 7; i++) {
    room.act(a, { type: i ? "next" : "start" })
    for (const p of room.players) {
      if (p === room.judge) continue
      room.act(p, { type: "play", cards: p.hand.slice(0, count(p.prompt!)).map(card => card.id) })
    }
    const choice = room.entries.indexOf(room.judge === c ? b : c)
    room.act(room.judge!, { type: "vote", choice })
  }
  const history = room.view(a).history!
  expect(history.map(r => r.judge)).toEqual(["A","B","C","A","B","C","A"])
  expect(history.every(r => r.entries.length === 2 && r.entries.every(e => e.name !== r.judge))).toBe(true)
  expect(history.map(r => r.entries.find(e => e.winner)?.name)).toEqual(["C","C","B","C","C","B","C"])
  expect(() => room.act(b, { type: "restart" })).toThrow()
  room.act(a, { type: "restart" })
  expect(room.view(a)).toMatchObject({ code: "TESTE", mode: "judge", round: 1, phase: "play", judge: "A" })
  expect(room.players).toEqual([a, b, c])
  for (const p of room.players) {
    expect(p.points).toBe(0)
    expect(p.hand).toHaveLength(10)
    expect(p.answer).toHaveLength(0)
    expect(p.vote).toBeUndefined()
  }
  expect(() => room.act(a, { type: "restart" })).toThrow()
  c.points = 4
  for (const p of [b, c]) {
    room.act(p, { type: "play", cards: p.hand.slice(0, count(p.prompt!)).map(card => card.id) })
  }
  room.act(a, { type: "vote", choice: room.entries.indexOf(c) })
  expect(room.view(a).history).toHaveLength(1)
})

test("juiz alterna, só ele vota e a ordem das cartas é preservada", () => {
  const room = new Room("TESTE", "judge")
  const [a, b, c] = ["A", "B", "C"].map(n => room.join(n))
  room.act(a, { type: "start" })
  expect(room.judge).toBe(a)
  expect(a.prompt).toBe(b.prompt)
  expect(() => room.act(a, { type: "play", cards: [a.hand[0].id] })).toThrow()
  for (const p of [b, c]) {
    p.prompt = black[89]
    const cards = [p.hand[3], p.hand[0], p.hand[7]]
    expect(() => room.act(p, { type: "play", cards: Array(3).fill(cards[0].id) })).toThrow()
    room.act(p, { type: "play", cards: cards.map(c => c.id) })
    expect(p.answer).toEqual(cards)
  }
  expect(() => room.act(b, { type: "vote", choice: room.entries.indexOf(c) })).toThrow()
  room.act(a, { type: "vote", choice: room.entries.indexOf(b) })
  expect(b.points).toBe(1)
  room.act(a, { type: "next" })
  expect(room.judge).toBe(b)
  room.leave(a)
  expect(room.phase).toBe("lobby")
  expect(room.view(b).host).toBe(true)
})

test("três conexões entram por código e recuperam a mão após reconexão", async () => {
  const server = serve(0)
  const connections: WebSocket[] = []
  function client(message: object) {
    const ws = new WebSocket("ws://localhost:" + server.port + "/ws")
    connections.push(ws)
    let token = ""
    ws.onopen = () => ws.send(JSON.stringify(message))
    function waitFor(phase: string) {
      return new Promise<any>((resolve, reject) => {
        ws.onmessage = event => {
          const msg = JSON.parse(event.data)
          if (msg.error) reject(Error(msg.error))
          if (msg.token) token = msg.token
          if (msg.state?.phase === phase) resolve({ ...msg.state, token })
        }
      })
    }
    return { ws, waitFor }
  }
  try {
    const a = client({ type: "create", name: "A", mode: "vote" })
    const { code } = await a.waitFor("lobby")
    const b = client({ type: "join", name: "B", code })
    await b.waitFor("lobby")
    const c = client({ type: "join", name: "C", code })
    await c.waitFor("lobby")
    const playing = b.waitFor("play")
    a.ws.send(JSON.stringify({ type: "start" }))
    const { hand, token } = await playing
    expect(hand).toHaveLength(10)
    b.ws.close()
    const back = client({ type: "resume", code, token })
    expect((await back.waitFor("play")).hand).toEqual(hand)
  } finally {
    for (const ws of connections) ws.close()
    await server.stop(true)
  }
})
