import { Buffer } from "node:buffer";
import assert from "node:assert/strict";
const id = "00000000-0000-4000-8000-000000000001";
export async function signIn(app, page, options = {}) {
  const profile = {
    id,
    display_name: "Prueba",
    avatar_url: null,
    email: "test@example.invalid",
    role: options.role ?? "user",
    status: options.status ?? "approved",
    created_at: "2026-01-01T00:00:00Z",
  };
  const encode = (value) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const access_token =
    encode({ alg: "none" }) +
    "." +
    encode({ sub: id, exp: Math.floor(Date.now() / 1000) + 3600 }) +
    ".test";
  const session = {
    access_token,
    refresh_token: "fixture",
    expires_in: 3600,
    token_type: "bearer",
    user: { id, email: profile.email },
  };
  const lists = [],
    tracks = [];
  const ready = Promise.withResolvers();
  await page.routeWebSocket(/\.supabase\.co\/realtime\/v1\/websocket/, (ws) => {
    ws.onMessage((message) => {
      const [join_ref, ref, topic, event, payload] = JSON.parse(message);
      if (event !== "phx_join" && event !== "heartbeat") return;
      const postgres_changes = payload.config?.postgres_changes.map((c, i) => ({
        ...c,
        id: i + 1,
      }));
      ws.send(
        JSON.stringify([
          join_ref,
          ref,
          topic,
          "phx_reply",
          { status: "ok", response: { postgres_changes } },
        ]),
      );
      if (topic.startsWith("realtime:account:"))
        ready.resolve(() => {
          profile.status = "revoked";
          ws.send(
            JSON.stringify([
              join_ref,
              null,
              topic,
              "postgres_changes",
              {
                ids: [1],
                data: {
                  schema: "public",
                  table: "profiles",
                  type: "UPDATE",
                  record: profile,
                  old_record: { id },
                  columns: [{ name: "status", type: "text" }],
                  errors: null,
                },
              },
            ]),
          );
        });
    });
  });
  await app.evaluate((_electron, profile) => {
    const fetch = globalThis.fetch;
    globalThis.fetch = (url, options) => {
      const path = new globalThis.URL(url).pathname;
      if (path === "/auth/v1/user")
        return Promise.resolve(globalThis.Response.json({ id: profile.id }));
      if (path === "/rest/v1/profiles")
        return Promise.resolve(globalThis.Response.json([profile]));
      return fetch(url, options);
    };
  }, profile);
  await page.context().route("**/*.supabase.co/**", async (route) => {
    const request = route.request();
    const url = new globalThis.URL(request.url());
    const path = url.pathname;
    const method = request.method();
    let response;
    if (path === "/auth/v1/token") response = session;
    else if (path === "/auth/v1/user") response = session.user;
    else if (path === "/rest/v1/profiles") response = [profile];
    else if (
      path === "/rest/v1/playlists" ||
      path === "/rest/v1/playlist_tracks"
    ) {
      const rows = path.endsWith("/playlists") ? lists : tracks;
      if (method === "POST") {
        const body = request.postDataJSON();
        const inserted = (Array.isArray(body) ? body : [body]).map((row) => ({
          ...row,
          id: String(rows.length + 1),
          share_code: "test-code",
        }));
        rows.push(...inserted);
        response = inserted;
      } else {
        response = rows.filter((row) =>
          Array.from(url.searchParams).every(
            ([key, value]) =>
              !value.startsWith("eq.") || String(row[key]) === value.slice(3),
          ),
        );
        if (method === "PATCH")
          for (const row of response)
            Object.assign(row, request.postDataJSON());
        if (method === "DELETE")
          for (const row of response) rows.splice(rows.indexOf(row), 1);
      }
      if (request.headers().accept?.includes("vnd.pgrst.object"))
        response = response[0];
    } else response = {};
    await route.fulfill({
      json: response,
      headers: { "access-control-allow-origin": "*" },
    });
  });
  await page.getByLabel("Correo electrónico").waitFor();
  assert.ok(
    "error" in
      (await page.evaluate(() => globalThis.runtime.play("abcdefghijk"))),
  );
  await page.getByLabel("Correo electrónico").fill(profile.email);
  await page.getByLabel("Contraseña").fill("fixture-only");
  await page
    .getByRole("button", { name: "Iniciar sesión", exact: true })
    .last()
    .click();
  if (profile.status === "approved")
    await page
      .getByRole("heading", { name: "Hiro Music", exact: true })
      .waitFor();
  return {
    profile,
    lists,
    tracks,
    revoke: async () => {
      const signal = globalThis.AbortSignal.timeout(12000);
      const send = await Promise.race([
        ready.promise,
        new Promise((_, reject) =>
          signal.addEventListener("abort", () => reject(signal.reason)),
        ),
      ]);
      send();
    },
  };
}
