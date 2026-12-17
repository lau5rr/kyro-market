export interface Env { DB:D1Database; ASSETS:Fetcher; BOT_TOKEN?:string; APP_NAME:string; ENVIRONMENT:string }
type TgUser={id:number;first_name?:string;username?:string};
type Auth={user:TgUser;role:string|null};
type Store={id:string;slug:string;name:string;currency:string};
const json=(data:unknown,status=200)=>new Response(JSON.stringify(data),{status,headers:{"content-type":"application/json; charset=utf-8","cache-control":"no-store"}});
const text=(v:unknown,n:number)=>typeof v==="string"?v.trim().slice(0,n):"";
async function telegramUser(data:string,token:string):Promise<TgUser|null>{
 if(!data||!token||data.length>8192)return null;
 const p=new URLSearchParams(data),hash=p.get("hash")||"",date=Number(p.get("auth_date"));
 if(!/^[a-f0-9]{64}$/i.test(hash)||!Number.isFinite(date)||Date.now()/1000-date>86400||date>Date.now()/1000+60)return null;
 p.delete("hash");const check=[...p.entries()].sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>k+"="+v).join("\n");
 const enc=new TextEncoder(),base=await crypto.subtle.importKey("raw",enc.encode("WebAppData"),{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 const secret=await crypto.subtle.sign("HMAC",base,enc.encode(token));
 const key=await crypto.subtle.importKey("raw",secret,{name:"HMAC",hash:"SHA-256"},false,["sign"]);
 const sig=[...new Uint8Array(await crypto.subtle.sign("HMAC",key,enc.encode(check)))].map(x=>x.toString(16).padStart(2,"0")).join("");
 let diff=0;for(let i=0;i<64;i++)diff|=sig.charCodeAt(i)^hash.toLowerCase().charCodeAt(i);if(diff)return null;
 try{const u=JSON.parse(p.get("user")||"null");return u&&Number.isSafeInteger(u.id)?u:null}catch{return null}
}
async function auth(req:Request,env:Env,storeId:string):Promise<Auth|null>{
 const user=env.BOT_TOKEN?await telegramUser(req.headers.get("x-telegram-init-data")||"",env.BOT_TOKEN):null;if(!user)return null;
 const a=await env.DB.prepare("SELECT role FROM store_admins WHERE store_id=? AND telegram_id=?").bind(storeId,String(user.id)).first<{role:string}>();return{user,role:a?.role||null};
}
async function customer(env:Env,storeId:string,a:Auth){
 const id=storeId+"_tg_"+a.user.id;
 await env.DB.prepare("INSERT INTO customers(id,store_id,telegram_id,first_name,username) VALUES(?,?,?,?,?) ON CONFLICT(store_id,telegram_id) DO UPDATE SET first_name=excluded.first_name,username=excluded.username")
 .bind(id,storeId,String(a.user.id),a.user.first_name||"",a.user.username||null).run();return id;
}
async function body(req:Request){try{const n=Number(req.headers.get("content-length")||0);if(n>20000)return null;const v=await req.json() as any;return v&&typeof v==="object"&&!Array.isArray(v)?v:null}catch{return null}}
async function cartData(env:Env,s:Store,cid:string){
 const r=await env.DB.prepare(`SELECT ci.id,ci.product_id,ci.variant_id,ci.quantity,p.title,p.price,p.image_url,v.title AS variant_title,v.attributes_json,v.stock-v.reserved AS available
 FROM carts c JOIN cart_items ci ON ci.cart_id=c.id AND ci.store_id=c.store_id
 JOIN products p ON p.id=ci.product_id AND p.store_id=ci.store_id
 JOIN product_variants v ON v.id=ci.variant_id AND v.store_id=ci.store_id
 WHERE c.store_id=? AND c.customer_id=? AND p.is_active=1 ORDER BY p.title`).bind(s.id,cid).all();
 const items=(r.results||[]) as any[];return{items,subtotal:items.reduce((x,i)=>x+Number(i.price)*Number(i.quantity),0),currency:s.currency};
}
async function handle(req:Request,env:Env):Promise<Response>{
 const u=new URL(req.url),path=u.pathname;
 if(path==="/api/health")return json({ok:true,service:"KYRO MARKET API",environment:env.ENVIRONMENT});
 if(path==="/api/stores"&&req.method==="GET"){const r=await env.DB.prepare("SELECT id,slug,name,description,logo_url,currency FROM stores WHERE is_active=1 ORDER BY created_at DESC").all();return json({stores:r.results})}
 const m=path.match(/^\/api\/store\/([^/]+)(.*)$/);if(!m)return json({error:"Route not found"},404);
 const slug=decodeURIComponent(m[1]),route=m[2]||"/";
 const s=await env.DB.prepare("SELECT id,slug,name,currency FROM stores WHERE slug=? AND is_active=1").bind(slug).first<Store>();if(!s)return json({error:"Store not found"},404);
 if(route==="/products"&&req.method==="GET"){
  const q=(u.searchParams.get("q")||"").trim().slice(0,100),cat=u.searchParams.get("category"),page=Math.max(1,Number(u.searchParams.get("page")||1)),limit=Math.min(40,Math.max(1,Number(u.searchParams.get("limit")||20)));
  const r=await env.DB.prepare(`SELECT p.id,p.title,p.description,p.price,p.compare_at_price,p.image_url,p.category_id,
   (SELECT v.id FROM product_variants v WHERE v.product_id=p.id AND v.store_id=p.store_id ORDER BY v.rowid LIMIT 1) variant_id,
   COALESCE((SELECT SUM(v.stock-v.reserved) FROM product_variants v WHERE v.product_id=p.id AND v.store_id=p.store_id),0) available
   FROM products p WHERE p.store_id=? AND p.is_active=1 AND (?='' OR p.title LIKE '%'||?||'%') AND (? IS NULL OR p.category_id=?) ORDER BY p.created_at DESC LIMIT ? OFFSET ?`)
   .bind(s.id,q,q,cat||null,cat||null,limit,(page-1)*limit).all();return json({store:s,products:r.results,page,limit})
 }
 if(route==="/categories"&&req.method==="GET"){const r=await env.DB.prepare("SELECT id,name,slug,parent_id FROM categories WHERE store_id=? ORDER BY sort_order,name").bind(s.id).all();return json({categories:r.results})}
 const a=await auth(req,env,s.id);
 if(route==="/me"&&req.method==="GET"){if(!a)return json({error:"Откройте магазин через Telegram"},401);const cid=await customer(env,s.id,a);const c=await env.DB.prepare("SELECT id,first_name,username,phone,created_at FROM customers WHERE id=? AND store_id=?").bind(cid,s.id).first();return json({customer:c,role:a.role})}
 if(route.startsWith("/admin")){
  if(!a?.role)return json({error:"Admin access required"},403);
  if(route==="/admin/summary"&&req.method==="GET"){const [orders,revenue,customers,lowStock]=await Promise.all([
   env.DB.prepare("SELECT COUNT(*) count FROM orders WHERE store_id=?").bind(s.id).first(),
   env.DB.prepare("SELECT COALESCE(SUM(total),0) total FROM orders WHERE store_id=? AND payment_status='paid'").bind(s.id).first(),
   env.DB.prepare("SELECT COUNT(*) count FROM customers WHERE store_id=?").bind(s.id).first(),
   env.DB.prepare("SELECT COUNT(*) count FROM product_variants WHERE store_id=? AND stock-reserved<=3").bind(s.id).first()]);return json({orders,revenue,customers,lowStock})}
  if(route==="/admin/orders"&&req.method==="GET"){const r=await env.DB.prepare("SELECT id,status,payment_status,customer_name,phone,total,created_at FROM orders WHERE store_id=? ORDER BY created_at DESC LIMIT 100").bind(s.id).all();return json({orders:r.results})}
  const sm=route.match(/^\/admin\/orders\/([^/]+)\/status$/);
  if(sm&&req.method==="PATCH"){const b=await body(req),next=text(b?.status,24);if(!["confirmed","processing","shipped","completed","cancelled"].includes(next))return json({error:"Invalid order status"},400);
   const id=decodeURIComponent(sm[1]),r=await env.DB.prepare("UPDATE orders SET status=? WHERE id=? AND store_id=? AND status NOT IN ('cancelled','completed')").bind(next,id,s.id).run();
   if(!r.meta.changes)return json({error:"Order not found or already closed"},409);
   await env.DB.prepare("INSERT INTO notification_outbox(id,store_id,event_key,recipient_telegram_id,payload_json) SELECT lower(hex(randomblob(16))),?,?,telegram_id,? FROM store_admins WHERE store_id=?")
   .bind(s.id,"order_status:"+id+":"+next,JSON.stringify({type:"order_status",order_id:id,status:next}),s.id).run();return json({ok:true,order_id:id,status:next})}
  return json({error:"Admin route not found"},404)
 }
 if(route.startsWith("/cart")||route.startsWith("/favorites")||route.startsWith("/orders")||route==="/checkout"){
  if(!a)return json({error:"Откройте магазин через Telegram"},401);const cid=await customer(env,s.id,a);
  if(route==="/cart"&&req.method==="GET")return json(await cartData(env,s,cid));
  if(route==="/cart/items"&&req.method==="POST"){
   const b=await body(req),pid=text(b?.product_id,100),vid=text(b?.variant_id,100),qty=Math.floor(Number(b?.quantity??1));if(!pid||!Number.isInteger(qty)||qty<1||qty>20)return json({error:"Invalid cart item"},400);
   const v=await env.DB.prepare(`SELECT v.id,v.stock-v.reserved available FROM product_variants v JOIN products p ON p.id=v.product_id AND p.store_id=v.store_id WHERE v.store_id=? AND v.product_id=? AND p.is_active=1 AND (?='' OR v.id=?) ORDER BY v.rowid LIMIT 1`).bind(s.id,pid,vid,vid).first<{id:string;available:number}>();if(!v)return json({error:"Product variant not found"},404);
   await env.DB.prepare("INSERT OR IGNORE INTO carts(id,store_id,customer_id) VALUES(?,?,?)").bind(crypto.randomUUID(),s.id,cid).run();
   const c=await env.DB.prepare("SELECT id FROM carts WHERE store_id=? AND customer_id=?").bind(s.id,cid).first<{id:string}>();
   const old=await env.DB.prepare("SELECT quantity FROM cart_items WHERE cart_id=? AND variant_id=? AND store_id=?").bind(c!.id,v.id,s.id).first<{quantity:number}>();
   if(Number(old?.quantity||0)+qty>v.available)return json({error:"Недостаточно товара на складе",available:v.available},409);
   await env.DB.prepare("INSERT INTO cart_items(id,store_id,cart_id,product_id,variant_id,quantity) VALUES(?,?,?,?,?,?) ON CONFLICT(cart_id,variant_id) DO UPDATE SET quantity=cart_items.quantity+excluded.quantity")
    .bind(crypto.randomUUID(),s.id,c!.id,pid,v.id,qty).run();return json({ok:true,cart:await cartData(env,s,cid)})
  }
  const rm=route.match(/^\/cart\/items\/([^/]+)$/);if(rm&&req.method==="DELETE"){await env.DB.prepare("DELETE FROM cart_items WHERE store_id=? AND variant_id=? AND cart_id IN (SELECT id FROM carts WHERE store_id=? AND customer_id=?)").bind(s.id,decodeURIComponent(rm[1]),s.id,cid).run();return json({ok:true,cart:await cartData(env,s,cid)})}
  if(route==="/favorites"&&req.method==="GET"){const r=await env.DB.prepare("SELECT p.id,p.title,p.price,p.image_url FROM favorites f JOIN products p ON p.id=f.product_id AND p.store_id=f.store_id WHERE f.store_id=? AND f.customer_id=? ORDER BY f.created_at DESC").bind(s.id,cid).all();return json({favorites:r.results})}
  if(route==="/favorites"&&req.method==="POST"){const b=await body(req),pid=text(b?.product_id,100);if(!pid)return json({error:"product_id required"},400);const p=await env.DB.prepare("SELECT id FROM products WHERE id=? AND store_id=? AND is_active=1").bind(pid,s.id).first();if(!p)return json({error:"Product not found"},404);await env.DB.prepare("INSERT OR IGNORE INTO favorites(store_id,customer_id,product_id) VALUES(?,?,?)").bind(s.id,cid,pid).run();return json({ok:true})}
  const fm=route.match(/^\/favorites\/([^/]+)$/);if(fm&&req.method==="DELETE"){await env.DB.prepare("DELETE FROM favorites WHERE store_id=? AND customer_id=? AND product_id=?").bind(s.id,cid,decodeURIComponent(fm[1])).run();return json({ok:true})}
  if(route==="/checkout"&&req.method==="POST"){
   const b=await body(req),key=text(req.headers.get("idempotency-key")||b?.idempotency_key,100),name=text(b?.customer_name,120),phone=text(b?.phone,40),fulfill=text(b?.fulfillment_method,20),pay=text(b?.payment_method,30),address=text(b?.delivery_address,500);
   if(!key||!name||!phone||!["pickup","delivery"].includes(fulfill)||!["cash_on_delivery","bank_transfer"].includes(pay)||(fulfill==="delivery"&&!address))return json({error:"Заполните имя, телефон, способ получения и оплаты"},400);
   const prior=await env.DB.prepare("SELECT id,status,total FROM orders WHERE store_id=? AND customer_id=? AND idempotency_key=?").bind(s.id,cid,key).first();if(prior)return json({ok:true,order:prior,replayed:true});
   const cart=await cartData(env,s,cid);if(!cart.items.length)return json({error:"Корзина пуста"},400);
   const oid=crypto.randomUUID(),stmts:D1PreparedStatement[]=[];
   stmts.push(env.DB.prepare("INSERT INTO orders(id,store_id,customer_id,idempotency_key,status,payment_status,fulfillment_method,payment_method,customer_name,phone,delivery_address,subtotal,discount,delivery_fee,total) VALUES(?,?,?,?,'new','pending',?,?,?,?,?,?,0,0,?)")
    .bind(oid,s.id,cid,key,fulfill,pay,name,phone,fulfill==="delivery"?address:null,cart.subtotal,cart.subtotal));
   for(const i of cart.items as any[])stmts.push(env.DB.prepare("INSERT INTO order_items(id,store_id,order_id,product_id,variant_id,title_snapshot,variant_snapshot,unit_price,quantity) SELECT ?,?,?,?,?,?,?,p.price,? FROM products p JOIN product_variants v ON v.product_id=p.id AND v.store_id=p.store_id WHERE p.id=? AND p.store_id=? AND p.is_active=1 AND v.id=?")
    .bind(crypto.randomUUID(),s.id,oid,i.product_id,i.variant_id,i.title,i.variant_title,i.quantity,i.product_id,s.id,i.variant_id));
   stmts.push(env.DB.prepare("INSERT INTO order_events(id,store_id,order_id,old_status,new_status,actor_telegram_id) VALUES(?,?,?,NULL,'new',?)").bind(crypto.randomUUID(),s.id,oid,String(a.user.id)));
   stmts.push(env.DB.prepare("DELETE FROM cart_items WHERE store_id=? AND cart_id IN (SELECT id FROM carts WHERE store_id=? AND customer_id=?)").bind(s.id,s.id,cid));
   stmts.push(env.DB.prepare("INSERT INTO notification_outbox(id,store_id,event_key,recipient_telegram_id,payload_json) SELECT lower(hex(randomblob(16))),?,?,telegram_id,? FROM store_admins WHERE store_id=?").bind(s.id,"new_order:"+oid,JSON.stringify({type:"new_order",order_id:oid,total:cart.subtotal,customer_name:name}),s.id));
   await env.DB.batch(stmts);return json({ok:true,order:{id:oid,status:"new",payment_status:"pending",subtotal:cart.subtotal,total:cart.subtotal,currency:s.currency}})
  }
  if(route==="/orders"&&req.method==="GET"){const r=await env.DB.prepare("SELECT id,status,payment_status,fulfillment_method,total,created_at FROM orders WHERE store_id=? AND customer_id=? ORDER BY created_at DESC LIMIT 50").bind(s.id,cid).all();return json({orders:r.results})}
  const om=route.match(/^\/orders\/([^/]+)$/);if(om&&req.method==="GET"){const id=decodeURIComponent(om[1]),o=await env.DB.prepare("SELECT id,status,payment_status,fulfillment_method,payment_method,customer_name,phone,delivery_address,subtotal,discount,delivery_fee,total,created_at FROM orders WHERE id=? AND store_id=? AND customer_id=?").bind(id,s.id,cid).first();if(!o)return json({error:"Order not found"},404);const items=await env.DB.prepare("SELECT title_snapshot,variant_snapshot,unit_price,quantity FROM order_items WHERE order_id=? AND store_id=?").bind(id,s.id).all();return json({order:o,items:items.results})}
 }
 return json({error:"Route not found"},404)
}
export default {async fetch(req:Request,env:Env):Promise<Response>{try{const u=new URL(req.url);if(!u.pathname.startsWith("/api/"))return env.ASSETS.fetch(req);return await handle(req,env)}catch(e){console.error("KYRO MARKET API error",e);if(e instanceof Error&&e.message.includes("INSUFFICIENT_STOCK"))return json({error:"Один из товаров уже закончился. Обновите корзину."},409);return json({error:"Internal server error"},500)}}};
