export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  BOT_TOKEN?: string;
  APP_NAME: string;
  ENVIRONMENT: string;
}

type TelegramUser = { id: number; first_name?: string; username?: string };
type AuthContext = { user: TelegramUser; storeId: string; role: string | null };

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" } });

const corsHeaders = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET,POST,PATCH,DELETE,OPTIONS",
  "access-control-allow-headers": "content-type, x-telegram-init-data, idempotency-key"
};

function withCors(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [k,v] of Object.entries(corsHeaders)) headers.set(k,v);
  return new Response(response.body, { status: response.status, headers });
}

async function verifyTelegramInitData(initData: string, botToken: string): Promise<TelegramUser | null> {
  if (!initData || !botToken) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  const authDate = Number(params.get("auth_date"));
  if (!hash || !Number.isFinite(authDate) || Math.abs(Date.now()/1000-authDate) > 86400) return null;
  params.delete("hash");
  const dataCheckString = [...params.entries()].sort(([a],[b]) => a.localeCompare(b)).map(([k,v]) => `${k}=${v}`).join("\n");
  const encoder = new TextEncoder();
  const secretKey = await crypto.subtle.importKey("raw", encoder.encode(botToken), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const secret = await crypto.subtle.sign("HMAC", encoder.encode("WebAppData"), secretKey);
  const hmacKey = await crypto.subtle.importKey("raw", secret, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", encoder.encode(dataCheckString), hmacKey);
  const actual = [...new Uint8Array(signature)].map(b => b.toString(16).padStart(2,"0")).join("");
  if (actual.length !== hash.length || !crypto.subtle) return null;
  let diff = 0;
  for (let i=0;i<actual.length;i++) diff |= actual.charCodeAt(i) ^ hash.charCodeAt(i);
  if (diff !== 0) return null;
  try { return JSON.parse(params.get("user") || "null") as TelegramUser | null; } catch { return null; }
}

async function authenticate(request: Request, env: Env, storeId: string): Promise<AuthContext | null> {
  const user = env.BOT_TOKEN ? await verifyTelegramInitData(request.headers.get("x-telegram-init-data") || "", env.BOT_TOKEN) : null;
  if (!user) return null;
  const admin = await env.DB.prepare("SELECT role FROM store_admins WHERE store_id=? AND telegram_id=?")
    .bind(storeId, String(user.id)).first<{role:string}>();
  return { user, storeId, role: admin?.role ?? null };
}

async function handle(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: corsHeaders });
  if (url.pathname === "/api/health") return json({ ok: true, service: "KYRO MARKET API", environment: env.ENVIRONMENT });
  if (url.pathname === "/api/stores") {
    const rows = await env.DB.prepare("SELECT id,slug,name,description,logo_url,currency FROM stores WHERE is_active=1 ORDER BY created_at DESC").all();
    return json({ stores: rows.results });
  }
  const storeSlug = url.pathname.split("/")[3];
  if (!storeSlug) return json({ error: "Store not specified" }, 400);
  const store = await env.DB.prepare("SELECT id,slug,name,currency FROM stores WHERE slug=? AND is_active=1").bind(storeSlug).first<{id:string;slug:string;name:string;currency:string}>();
  if (!store) return json({ error: "Store not found" }, 404);
  const ctx = await authenticate(request, env, store.id);
  const route = url.pathname.replace(`/api/store/${storeSlug}`, "") || "/";
  if (route === "/products" && request.method === "GET") {
    const q = (url.searchParams.get("q") || "").trim().slice(0,100);
    const category = url.searchParams.get("category");
    const page = Math.max(1, Number(url.searchParams.get("page") || 1));
    const limit = Math.min(40, Math.max(1, Number(url.searchParams.get("limit") || 20)));
    const rows = await env.DB.prepare(`SELECT p.id,p.title,p.description,p.price,p.compare_at_price,p.image_url,p.category_id,
      COALESCE((SELECT SUM(v.stock-v.reserved) FROM product_variants v WHERE v.product_id=p.id AND v.store_id=p.store_id),0) AS available
      FROM products p WHERE p.store_id=? AND p.is_active=1 AND (?='' OR p.title LIKE '%'||?||'%')
      AND (? IS NULL OR p.category_id=?) ORDER BY p.created_at DESC LIMIT ? OFFSET ?`)
      .bind(store.id,q,q,category || null,category || null,limit,(page-1)*limit).all();
    return json({ store, products: rows.results, page, limit });
  }
  if (route === "/categories" && request.method === "GET") {
    const rows = await env.DB.prepare("SELECT id,name,slug,parent_id FROM categories WHERE store_id=? ORDER BY sort_order,name").bind(store.id).all();
    return json({ categories: rows.results });
  }
  if (route === "/me" && request.method === "GET") {
    if (!ctx) return json({ error: "Telegram authentication required" }, 401);
    const customerId = `${store.id}_tg_${ctx.user.id}`;
    await env.DB.prepare("INSERT INTO customers(id,store_id,telegram_id,first_name,username) VALUES(?,?,?,?,?) ON CONFLICT(store_id,telegram_id) DO UPDATE SET first_name=excluded.first_name,username=excluded.username")
      .bind(customerId,store.id,String(ctx.user.id),ctx.user.first_name || "",ctx.user.username || null).run();
    const customer = await env.DB.prepare("SELECT id,first_name,username,phone,created_at FROM customers WHERE store_id=? AND telegram_id=?").bind(store.id,String(ctx.user.id)).first();
    return json({ customer, role: ctx.role });
  }
  if (route.startsWith("/admin")) {
    if (!ctx || !ctx.role) return json({ error: "Admin access required" }, 403);
    if (route === "/admin/summary" && request.method === "GET") {
      const [orders, revenue, customers, lowStock] = await Promise.all([
        env.DB.prepare("SELECT COUNT(*) AS count FROM orders WHERE store_id=?").bind(store.id).first(),
        env.DB.prepare("SELECT COALESCE(SUM(total),0) AS total FROM orders WHERE store_id=? AND payment_status='paid'").bind(store.id).first(),
        env.DB.prepare("SELECT COUNT(*) AS count FROM customers WHERE store_id=?").bind(store.id).first(),
        env.DB.prepare("SELECT COUNT(*) AS count FROM product_variants WHERE store_id=? AND stock-reserved<=3").bind(store.id).first()
      ]);
      return json({ orders, revenue, customers, lowStock });
    }
    return json({ error: "Admin route not implemented yet" }, 501);
  }
  return json({ error: "Route not found" }, 404);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    try {
      const url = new URL(request.url);
      if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
      const response = await handle(request, env);
      return withCors(response);
    } catch (error) {
      console.error("KYRO MARKET API error", error);
      return withCors(json({ error: "Internal server error" }, 500));
    }
  }
};
