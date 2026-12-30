import type { ServerWebSocket } from "bun"
import { Room, type Player } from "./game"

type Session = { room: Room; player: Player }
type Connection = ServerWebSocket<{ session?: Session }>
const rooms = new Map<string, Room>()
const sockets = new Map<Player, Connection>()

function broadcast(room: Room) {
  for (const player of room.players) {
    sockets.get(player)?.send(JSON.stringify({ state: room.view(player) }))
  }
}

function remove({ room, player }: Session) {
  sockets.delete(player)
  room.leave(player)
  if (room.players.length) broadcast(room)
  else rooms.delete(room.code)
}

function createCode() {
  const letters = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
  let code: string
  do {
    code = Array.from(crypto.getRandomValues(new Uint8Array(5)), n => letters[n % letters.length]).join("")
  } while (rooms.has(code))
  return code
}

export function serve(port: number) {
  const publicUrl = Bun.env.PUBLIC_URL?.trim() || undefined
  if (publicUrl && !["http:", "https:"].includes(new URL(publicUrl).protocol)) {
    throw Error("PUBLIC_URL precisa ser uma URL HTTP ou HTTPS.")
  }
  return Bun.serve({
    port,
    routes: {
      "/": () => new Response(Bun.file(import.meta.dir + "/index.html")),
      "/app.js": () => new Response(Bun.file(import.meta.dir + "/app.js")),
      "/uqr.js": () => new Response(Bun.file(import.meta.dir + "/node_modules/uqr/dist/index.mjs"), {
        headers: { "Content-Type": "text/javascript" },
      }),
      "/style.css": () => new Response(Bun.file(import.meta.dir + "/style.css")),
    },
    fetch(req, server) {
      const url = new URL(req.url)
      if (url.pathname === "/ws") {
        const origin = req.headers.get("origin")
        if (origin && new URL(origin).host !== req.headers.get("host")) return new Response(null, { status: 403 })
        if (server.upgrade(req, { data: {} })) return
      }
      return new Response(null, { status: 404 })
    },
    websocket: {
      data: {} as { session?: Session },
      maxPayloadLength: 2048,
      message(ws, raw) {
        try {
          const msg = JSON.parse(String(raw))
          if (msg.type === "ping") return
          const current = ws.data.session
          if (current) {
            if (msg.type === "leave") {
              ws.data.session = undefined
              remove(current)
              ws.send(JSON.stringify({ left: true }))
              return
            }
            current.room.act(current.player, msg)
            broadcast(current.room)
            return
          }
          let room: Room
          if (msg.type === "create" && ["vote", "judge"].includes(msg.mode)) {
            room = new Room(createCode(), msg.mode)
          } else {
            const found = rooms.get(msg.code)
            if (!found) throw Error("Sala não encontrada. Confira o código.")
            room = found
          }
          let player: Player
          if (msg.type === "resume") {
            const found = room.players.find(p => p.token === msg.token)
            if (!found) throw Error("Sua vaga expirou.")
            player = found
            const previous = sockets.get(player)
            if (previous) {
              previous.data.session = undefined
              previous.close(4001)
            }
            player.online = true
          } else if (["create", "join"].includes(msg.type) && typeof msg.name === "string") {
            player = room.join(msg.name.trim())
            rooms.set(room.code, room)
          } else throw Error("Pedido inválido.")
          ws.data.session = { room, player }
          sockets.set(player, ws)
          ws.send(JSON.stringify({ token: player.token, code: room.code, publicUrl }))
          broadcast(room)
        } catch (error) {
          ws.send(JSON.stringify({ error: error instanceof Error ? error.message : "Pedido inválido.",
            expired: !ws.data.session }))
        }
      },
      close(ws) {
        const session = ws.data.session
        if (!session) return
        const { player, room } = session
        sockets.delete(player)
        player.online = false
        broadcast(room)
        setTimeout(() => {
          if (!player.online && room.players.includes(player)) remove(session)
        }, 45000).unref()
      },
    },
  })
}

if (import.meta.main) {
  const server = serve(Number(Bun.env.PORT ?? 3000))
  console.log("Cartas Contra a Humanidade em", server.url.href)
}
