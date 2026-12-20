const crypto = require("crypto");
const { Redis } = require("@upstash/redis");

const N = 30;
const redis = new Redis({
  url: process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL,
  token: process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN,
});
const KEY = "compat:users";

const b64 = (s) => Buffer.from(s).toString("base64url");
const sign = (p) => crypto.createHmac("sha256", process.env.SESSION_SECRET).update(p).digest("base64url");
const parseCookies = (h = "") =>
  Object.fromEntries(h.split(";").map((c) => c.trim().split("=")).filter((p) => p[0]).map(([k, ...v]) => [k, v.join("=")]));
const setCookie = (res, name, val, maxAge) =>
  res.setHeader("Set-Cookie", [...(res.getHeader("Set-Cookie") || []), `${name}=${val}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`]);

function getUser(req) {
  const c = parseCookies(req.headers.cookie).s;
  if (!c) return null;
  const [p, sig] = c.split(".");
  if (!p || !sig || sig !== sign(p)) return null;
  try { return JSON.parse(Buffer.from(p, "base64url").toString()); } catch { return null; }
}
const base = (req) => process.env.BASE_URL || `https://${req.headers.host}`;
const parse = (v) => (typeof v === "string" ? JSON.parse(v) : v);

module.exports = async (req, res) => {
  const action = req.query.action;

  if (action === "login") {
    const state = crypto.randomBytes(16).toString("hex");
    setCookie(res, "st", state, 600);
    const q = new URLSearchParams({
      client_id: process.env.DISCORD_CLIENT_ID,
      response_type: "code",
      redirect_uri: base(req) + "/api/callback",
      scope: "identify",
      state,
    });
    res.writeHead(302, { Location: "https://discord.com/oauth2/authorize?" + q });
    return res.end();
  }

  if (action === "callback") {
    const { code, state } = req.query;
    if (!code || !state || state !== parseCookies(req.headers.cookie).st) return res.status(400).send("Bad login state. Try again.");
    const tok = await fetch("https://discord.com/api/oauth2/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: process.env.DISCORD_CLIENT_ID,
        client_secret: process.env.DISCORD_CLIENT_SECRET,
        grant_type: "authorization_code",
        code,
        redirect_uri: base(req) + "/api/callback",
      }),
    }).then((r) => r.json());
    if (!tok.access_token) return res.status(400).send("Discord login failed.");
    const u = await fetch("https://discord.com/api/users/@me", {
      headers: { Authorization: "Bearer " + tok.access_token },
    }).then((r) => r.json());
    const payload = b64(JSON.stringify({ id: u.id, name: u.global_name || u.username, avatar: u.avatar }));
    setCookie(res, "s", `${payload}.${sign(payload)}`, 60 * 60 * 24 * 30);
    setCookie(res, "st", "", 0);
    res.writeHead(302, { Location: "/" });
    return res.end();
  }

  if (action === "logout") {
    setCookie(res, "s", "", 0);
    res.writeHead(302, { Location: "/" });
    return res.end();
  }

  const user = getUser(req);
  if (!user) return res.status(401).json({ user: null });

  if (action === "me") {
    const raw = await redis.hget(KEY, user.id);
    const rec = raw ? parse(raw) : { answers: Array(N).fill(null) };
    return res.json({ user, answers: rec.answers });
  }

  if (action === "save" && req.method === "POST") {
    const a = req.body && req.body.answers;
    if (!Array.isArray(a) || a.length !== N || !a.every((v) => v === null || [0, 1, 2, 3].includes(v)))
      return res.status(400).json({ error: "bad answers" });
    await redis.hset(KEY, { [user.id]: JSON.stringify({ name: user.name, avatar: user.avatar, id: user.id, answers: a, done: a.every((v) => v !== null) }) });
    return res.json({ ok: true });
  }

  if (action === "results") {
    const all = (await redis.hgetall(KEY)) || {};
    const me = all[user.id] && parse(all[user.id]);
    if (!me || !me.done) return res.status(403).json({ error: "finish the test first" });
    const list = Object.values(all)
      .map(parse)
      .filter((o) => o.done && o.id !== user.id)
      .map((o) => ({
        name: o.name,
        avatar: o.avatar ? `https://cdn.discordapp.com/avatars/${o.id}/${o.avatar}.png?size=64` : null,
        pct: Math.round((o.answers.filter((v, i) => v === me.answers[i]).length / N) * 100),
      }))
      .sort((x, y) => y.pct - x.pct);
    return res.json({ results: list });
  }

  res.status(404).json({ error: "not found" });
};
