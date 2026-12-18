import { RaceRoom, type Env } from "./room";

export { RaceRoom };

const ROOM_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const BASE_PREFIX = "/redline";

function generateRoomCode(length = 4): string {
  const bytes = new Uint8Array(length);
  crypto.getRandomValues(bytes);
  let code = "";
  for (let i = 0; i < length; i++) {
    code += ROOM_ALPHABET[bytes[i] % ROOM_ALPHABET.length];
  }
  return code;
}

function normalizeCode(raw: string): string | null {
  const cleaned = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (cleaned.length < 3 || cleaned.length > 8) return null;
  return cleaned;
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    // Redirect root or bare /redline to /redline/
    if (url.pathname === "/" || url.pathname === BASE_PREFIX) {
      const target = new URL(`${BASE_PREFIX}/${url.search}`, url.origin);
      return Response.redirect(target.toString(), 302);
    }

    const strippedPath = url.pathname.startsWith(`${BASE_PREFIX}/`)
      ? url.pathname.slice(BASE_PREFIX.length)
      : url.pathname;

    if (strippedPath === "/api/rooms" && request.method === "POST") {
      return Response.json({ code: generateRoomCode(4) });
    }

    const wsMatch = strippedPath.match(/^\/api\/rooms\/([^/]+)\/ws$/);
    if (wsMatch) {
      const code = normalizeCode(wsMatch[1]);
      if (!code) {
        return new Response("Invalid room code", { status: 400 });
      }
      const stub = env.RACE_ROOM.getByName(code);
      const forwardUrl = new URL(request.url);
      forwardUrl.searchParams.set("code", code);
      return stub.fetch(new Request(forwardUrl.toString(), request));
    }

    const infoMatch = strippedPath.match(/^\/api\/rooms\/([^/]+)$/);
    if (infoMatch && request.method === "GET") {
      const code = normalizeCode(infoMatch[1]);
      if (!code) {
        return Response.json({ error: "Invalid room code" }, { status: 400 });
      }
      const stub = env.RACE_ROOM.getByName(code);
      const summary = await stub.getSummary();
      return Response.json(summary);
    }

    if (strippedPath.startsWith("/api/")) {
      return Response.json({ error: "Not found" }, { status: 404 });
    }

    if (env.ASSETS) {
      const assetUrl = new URL(request.url);
      assetUrl.pathname = strippedPath;
      return env.ASSETS.fetch(new Request(assetUrl.toString(), request));
    }

    return new Response("Not found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
