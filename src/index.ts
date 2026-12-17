import { calculatePromoDiscount } from "./pricing";
export interface Env { DB:D1Database; ASSETS:Fetcher; BOT_TOKEN?:string; WEBHOOK_SECRET?:string; PUBLIC_APP_URL?:string; APP_NAME:string; ENVIRONMENT:string }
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
async function rateLimit(env:Env,key:string,limit:number,seconds:number):Promise<boolean>{
 const now=Math.floor(Date.now()/1000),windowStart=Math.floor(now/seconds)*seconds;
 await env.DB.prepare("INSERT INTO rate_limit_buckets(bucket_key,window_start,request_count) VALUES(?,?,1) ON CONFLICT(bucket_key) DO UPDATE SET request_count=CASE WHEN window_start=excluded.window_start THEN request_count+1 ELSE 1 END,window_start=excluded.window_start").bind(key,windowStart).run();
 const row=await env.DB.prepare("SELECT request_count FROM rate_limit_buckets WHERE bucket_key=?").bind(key).first<{request_count:number}>();
 return Number(row?.request_count||0)<=limit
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
 if(path==="/api/telegram/setup"&&req.method==="POST"){
  if(!env.BOT_TOKEN||!env.WEBHOOK_SECRET||!env.PUBLIC_APP_URL||req.headers.get("x-setup-secret")!==env.WEBHOOK_SECRET)return json({error:"Telegram setup is not configured or unauthorized"},403);
  const webhook=await fetch("https://api.telegram.org/bot"+env.BOT_TOKEN+"/setWebhook",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({url:env.PUBLIC_APP_URL.replace(/\/$/,"")+"/api/telegram/webhook",secret_token:env.WEBHOOK_SECRET,allowed_updates:["message"]})});
  const result=await webhook.json() as any;if(!webhook.ok||!result.ok)return json({error:"Telegram webhook setup failed",description:result.description||"Telegram API error"},502);
  await fetch("https://api.telegram.org/bot"+env.BOT_TOKEN+"/setChatMenuButton",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({menu_button:{type:"web_app",text:"Открыть магазин",web_app:{url:env.PUBLIC_APP_URL}}})});
  await fetch("https://api.telegram.org/bot"+env.BOT_TOKEN+"/setMyCommands",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({commands:[{command:"start",description:"Открыть KYRO MARKET"}]})});
  return json({ok:true,webhook_configured:true})
 }
 if(path==="/api/telegram/webhook"&&req.method==="POST"){
  if(!env.BOT_TOKEN||!env.WEBHOOK_SECRET||req.headers.get("x-telegram-bot-api-secret-token")!==env.WEBHOOK_SECRET)return json({error:"Unauthorized"},403);
  const update=await body(req),msg=update?.message,chatId=msg?.chat?.id,userId=msg?.from?.id,command=text(msg?.text,500);
  if(!chatId||!userId||msg?.chat?.type!=="private")return json({ok:true});
  const slugArg=command.startsWith("/start ")?text(command.slice(7).split(/\s+/)[0],80):"kyro";
  const target=await env.DB.prepare("SELECT slug FROM stores WHERE slug=? AND is_active=1").bind(slugArg).first<{slug:string}>();
  const slug=target?.slug||"kyro";
  let claimedOwner=false;
  if(command==="/start"||command.startsWith("/start ")){
   const claim=await env.DB.prepare("INSERT INTO store_admins(store_id,telegram_id,role) SELECT ?,?,? WHERE NOT EXISTS (SELECT 1 FROM store_admins)").bind("store_kyro_demo",String(userId),"owner").run();
   claimedOwner=claim.meta.changes>0;
  }
  const admin=await env.DB.prepare("SELECT role FROM store_admins WHERE store_id=(SELECT id FROM stores WHERE slug=? LIMIT 1) AND telegram_id=?").bind(slug,String(userId)).first<{role:string}>();
  const appUrl=env.PUBLIC_APP_URL+"?store="+encodeURIComponent(slug);
  const reply=claimedOwner
   ?"Добро пожаловать в KYRO MARKET. Ваш аккаунт назначен владельцем демонстрационного магазина. В панели управления доступны товары, категории, остатки, заказы, клиенты, промокоды и настройки. Новые заказы будут приходить сюда сообщением."
   :admin
    ?"Добро пожаловать обратно в KYRO MARKET. Открывайте панель управления, чтобы работать с товарами, заказами и клиентами."
    :"Добро пожаловать в KYRO MARKET. Здесь можно открыть каталог, выбрать товары, оформить заказ и отслеживать его статус в профиле. Если вы владелец магазина, создайте собственный магазин в профиле и управляйте им через панель.";
  if(command==="/start"||command.startsWith("/start ")){try{await fetch("https://api.telegram.org/bot"+env.BOT_TOKEN+"/setMyCommands",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({commands:[{command:"start",description:"Открыть KYRO MARKET"}]})})}catch(e){console.error("Telegram command sync failed",e)}}
  const response=await fetch("https://api.telegram.org/bot"+env.BOT_TOKEN+"/sendMessage",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({chat_id:chatId,text:reply,reply_markup:{inline_keyboard:[[{text:"Открыть магазин",web_app:{url:appUrl}}]]}})});  if(!response.ok)console.error("Telegram sendMessage failed",response.status);
  return json({ok:true})
 }

 if(path==="/api/my-stores"&&req.method==="GET"){
  const user=env.BOT_TOKEN?await telegramUser(req.headers.get("x-telegram-init-data")||"",env.BOT_TOKEN):null;if(!user)return json({error:"Откройте KYRO MARKET через Telegram"},401);
  const r=await env.DB.prepare("SELECT s.id,s.slug,s.name,s.description,s.currency,sa.role FROM stores s JOIN store_admins sa ON sa.store_id=s.id WHERE sa.telegram_id=? AND s.is_active=1 ORDER BY s.created_at DESC").bind(String(user.id)).all();return json({stores:r.results})
 }
 if(path==="/api/stores"&&req.method==="POST"){
  const user=env.BOT_TOKEN?await telegramUser(req.headers.get("x-telegram-init-data")||"",env.BOT_TOKEN):null;if(!user)return json({error:"Откройте KYRO MARKET через Telegram"},401);
  if(!await rateLimit(env,"create-store:"+user.id,3,3600))return json({error:"Лимит создания магазинов исчерпан. Попробуйте позже."},429);
  const b=await body(req),name=text(b?.name,120),description=text(b?.description,1000),currency=(text(b?.currency,3)||"RUB").toUpperCase();
  let slug=text(b?.slug,50).toLowerCase().replace(/[^a-z0-9-]/g,"-").replace(/-+/g,"-").replace(/^-|-$/g,"");
  if(!slug&&name)slug=name.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"").slice(0,38);
  if(!slug)slug="store-"+crypto.randomUUID().slice(0,8);
  if(!name||slug.length<3||slug.length>50||! /^[a-z0-9][a-z0-9-]+$/.test(slug)||!/^[A-Z]{3}$/.test(currency||"RUB"))return json({error:"Проверьте название, ссылку магазина и валюту"},400);
  const owned=await env.DB.prepare("SELECT COUNT(*) count FROM store_admins WHERE telegram_id=? AND role='owner'").bind(String(user.id)).first<{count:number}>();if(Number(owned?.count||0)>=10)return json({error:"Можно создать не более 10 магазинов"},409);
  const id=crypto.randomUUID();
  try{await env.DB.batch([
   env.DB.prepare("INSERT INTO stores(id,slug,name,description,currency) VALUES(?,?,?,?,?)").bind(id,slug,name,description,currency),
   env.DB.prepare("INSERT INTO store_admins(store_id,telegram_id,role) VALUES(?,?,'owner')").bind(id,String(user.id)),
   env.DB.prepare("INSERT INTO store_settings(store_id,settings_json) VALUES(?,?)").bind(id,JSON.stringify({}))
  ])}catch(e){if(e instanceof Error&&e.message.toLowerCase().includes("unique"))return json({error:"Такая ссылка магазина уже занята"},409);throw e}
  return json({ok:true,store:{id,slug,name,currency,role:"owner"}},201)
 }
 if(path==="/api/stores"&&req.method==="GET"){const r=await env.DB.prepare("SELECT id,slug,name,description,logo_url,currency FROM stores WHERE is_active=1 ORDER BY created_at DESC").all();return json({stores:r.results})}
 const m=path.match(/^\/api\/store\/([^/]+)(.*)$/);if(!m)return json({error:"Route not found"},404);
 const slug=decodeURIComponent(m[1]),route=m[2]||"/";
 const s=await env.DB.prepare("SELECT id,slug,name,currency FROM stores WHERE slug=? AND is_active=1").bind(slug).first<Store>();if(!s)return json({error:"Store not found"},404);
 if(route==="/products"&&req.method==="GET"){
  const q=(u.searchParams.get("q")||"").trim().slice(0,100),cat=u.searchParams.get("category"),page=Math.max(1,Number(u.searchParams.get("page")||1)),limit=Math.min(40,Math.max(1,Number(u.searchParams.get("limit")||20)));
  const r=await env.DB.prepare(`SELECT p.id,p.title,p.description,p.price,p.compare_at_price,p.image_url,p.category_id,
   (SELECT v.id FROM product_variants v WHERE v.product_id=p.id AND v.store_id=p.store_id ORDER BY (v.stock-v.reserved)>0 DESC,v.rowid LIMIT 1) variant_id,
   COALESCE((SELECT SUM(v.stock-v.reserved) FROM product_variants v WHERE v.product_id=p.id AND v.store_id=p.store_id),0) available
   FROM products p WHERE p.store_id=? AND p.is_active=1 AND (?='' OR p.title LIKE '%'||?||'%') AND (? IS NULL OR p.category_id=?) ORDER BY p.created_at DESC LIMIT ? OFFSET ?`)
   .bind(s.id,q,q,cat||null,cat||null,limit,(page-1)*limit).all();return json({store:s,products:r.results,page,limit})
 }
 const productDetail=route.match(/^\/products\/([^/]+)$/);
 if(productDetail&&req.method==="GET"){
  const id=decodeURIComponent(productDetail[1]),product=await env.DB.prepare("SELECT id,title,description,price,compare_at_price,image_url,category_id FROM products WHERE id=? AND store_id=? AND is_active=1").bind(id,s.id).first();
  if(!product)return json({error:"Product not found"},404);
  const [variants,images,reviews,rating]=await Promise.all([
   env.DB.prepare("SELECT id,title,attributes_json,stock-reserved AS available FROM product_variants WHERE product_id=? AND store_id=?").bind(id,s.id).all(),
   env.DB.prepare("SELECT image_url,sort_order FROM product_images WHERE product_id=? AND store_id=? ORDER BY sort_order").bind(id,s.id).all(),
   env.DB.prepare("SELECT r.rating,r.review_text,r.is_approved,r.created_at,c.first_name FROM product_reviews r JOIN customers c ON c.id=r.customer_id AND c.store_id=r.store_id WHERE r.product_id=? AND r.store_id=? AND r.is_approved=1 ORDER BY r.created_at DESC LIMIT 30").bind(id,s.id).all(),
   env.DB.prepare("SELECT ROUND(AVG(rating),1) average,COUNT(*) count FROM product_reviews WHERE product_id=? AND store_id=? AND is_approved=1").bind(id,s.id).first()
  ]);
  return json({product,variants:variants.results,images:images.results,reviews:reviews.results,rating})
 }
 if(route==="/categories"&&req.method==="GET"){const r=await env.DB.prepare("SELECT id,name,slug,parent_id FROM categories WHERE store_id=? ORDER BY sort_order,name").bind(s.id).all();return json({categories:r.results})}
 const a=await auth(req,env,s.id);
 if(a){
  let rule:[number,number]|null=null;
  if(route==="/checkout")rule=[5,60];
  else if(route.startsWith("/cart"))rule=[30,60];
  else if(route.startsWith("/favorites"))rule=[30,60];
  else if(route.startsWith("/admin"))rule=[60,60];
  else if(route.endsWith("/reviews"))rule=[3,86400];
  if(rule&&!await rateLimit(env,s.id+":"+a.user.id+":"+(route.endsWith("/reviews")?route:route.split("/").slice(0,2).join("/")),rule[0],rule[1]))return json({error:"Слишком много запросов. Попробуйте позже."},429);
 }
 const reviewMatch=route.match(/^\/products\/([^/]+)\/reviews$/);
 if(reviewMatch&&req.method==="POST"){
  if(!a)return json({error:"Откройте магазин через Telegram"},401);
  const cid=await customer(env,s.id,a),pid=decodeURIComponent(reviewMatch[1]),b=await body(req),rating=Number(b?.rating),review=text(b?.review_text,2000);
  if(!Number.isInteger(rating)||rating<1||rating>5)return json({error:"Оценка должна быть от 1 до 5"},400);
  const bought=await env.DB.prepare("SELECT 1 ok FROM orders o JOIN order_items i ON i.order_id=o.id AND i.store_id=o.store_id WHERE o.store_id=? AND o.customer_id=? AND o.status='completed' AND i.product_id=? LIMIT 1").bind(s.id,cid,pid).first();
  if(!bought)return json({error:"Оставить отзыв можно после завершённого заказа"},403);
  const r=await env.DB.prepare("INSERT OR IGNORE INTO product_reviews(id,store_id,product_id,customer_id,rating,review_text) VALUES(?,?,?,?,?,?)").bind(crypto.randomUUID(),s.id,pid,cid,rating,review).run();
  return r.meta.changes?json({ok:true,moderation:"pending"}):json({error:"Вы уже оставили отзыв"},409)
 }

 if(route==="/me"&&req.method==="GET"){if(!a)return json({error:"Откройте магазин через Telegram"},401);const cid=await customer(env,s.id,a);const c=await env.DB.prepare("SELECT id,first_name,username,phone,created_at FROM customers WHERE id=? AND store_id=?").bind(cid,s.id).first();return json({customer:c,role:a.role})}
 if(route.startsWith("/admin")){
  if(!a?.role)return json({error:"Admin access required"},403);
  if(route==="/admin/summary"&&req.method==="GET"){const [orders,revenue,customers,lowStock]=await Promise.all([
   env.DB.prepare("SELECT COUNT(*) count FROM orders WHERE store_id=?").bind(s.id).first(),
   env.DB.prepare("SELECT COALESCE(SUM(total),0) total FROM orders WHERE store_id=? AND payment_status='paid'").bind(s.id).first(),
   env.DB.prepare("SELECT COUNT(*) count FROM customers WHERE store_id=?").bind(s.id).first(),
   env.DB.prepare("SELECT COUNT(*) count FROM product_variants WHERE store_id=? AND stock-reserved<=3").bind(s.id).first()]);return json({orders,revenue,customers,lowStock})}
  if(route==="/admin/orders"&&req.method==="GET"){const r=await env.DB.prepare("SELECT id,status,payment_status,fulfillment_method,payment_method,customer_name,phone,delivery_address,subtotal,discount,delivery_fee,total,created_at FROM orders WHERE store_id=? ORDER BY created_at DESC LIMIT 100").bind(s.id).all();return json({orders:r.results})}
  const sm=route.match(/^\/admin\/orders\/([^/]+)\/status$/);
  if(sm&&req.method==="PATCH"){const b=await body(req),next=text(b?.status,24);if(!["confirmed","processing","shipped","completed","cancelled"].includes(next))return json({error:"Invalid order status"},400);
   const id=decodeURIComponent(sm[1]),current=await env.DB.prepare("SELECT status FROM orders WHERE id=? AND store_id=?").bind(id,s.id).first<{status:string}>();
   if(!current)return json({error:"Order not found"},404);
   const transitions:Record<string,string[]>={new:["confirmed","cancelled"],confirmed:["processing","cancelled"],processing:["shipped","completed","cancelled"],shipped:["completed","cancelled"]};
   if(!transitions[current.status]?.includes(next))return json({error:"Недопустимый переход статуса заказа"},409);
   const r=await env.DB.prepare("UPDATE orders SET status=? WHERE id=? AND store_id=? AND status=?").bind(next,id,s.id,current.status).run();
   if(!r.meta.changes)return json({error:"Order status changed; refresh and retry"},409);
   const eventKey="order_status:"+id+":"+next,payload=JSON.stringify({type:"order_status",order_id:id,status:next});
   await env.DB.prepare("INSERT OR IGNORE INTO notification_outbox(id,store_id,event_key,recipient_telegram_id,payload_json) SELECT lower(hex(randomblob(16))),?,?,telegram_id,? FROM store_admins WHERE store_id=? UNION ALL SELECT lower(hex(randomblob(16))),?,?,c.telegram_id,? FROM orders o JOIN customers c ON c.id=o.customer_id AND c.store_id=o.store_id WHERE o.id=? AND o.store_id=?")
   .bind(s.id,eventKey,payload,s.id,s.id,eventKey,payload,id,s.id).run();return json({ok:true,order_id:id,status:next})}
  if(route==="/admin/promos"&&req.method==="GET"){const r=await env.DB.prepare("SELECT id,code,discount_type,discount_value,min_order_amount,max_uses,used_count,expires_at,is_active FROM promo_codes WHERE store_id=? ORDER BY code").bind(s.id).all();return json({promos:r.results})}
  if(route==="/admin/promos"&&req.method==="POST"){
   const b=await body(req),code=text(b?.code,40).toUpperCase().replace(/[^A-Z0-9_-]/g,""),type=text(b?.discount_type,10),value=Number(b?.discount_value),minimum=Number(b?.min_order_amount||0),max=b?.max_uses===""||b?.max_uses==null?null:Number(b.max_uses),expiresInput=text(b?.expires_at,40);
   if(code.length<3||!["percent","fixed"].includes(type)||!Number.isInteger(value)||value<1||(type==="percent"&&value>100)||!Number.isInteger(minimum)||minimum<0||(max!==null&&(!Number.isInteger(max)||max<1))||(expiresInput&&!Number.isFinite(Date.parse(expiresInput))))return json({error:"Проверьте параметры промокода"},400);
   const expires=expiresInput?new Date(expiresInput).toISOString().slice(0,19).replace("T"," "):null,id=crypto.randomUUID();await env.DB.prepare("INSERT INTO promo_codes(id,store_id,code,discount_type,discount_value,min_order_amount,max_uses,expires_at) VALUES(?,?,?,?,?,?,?,?)").bind(id,s.id,code,type,value,minimum,max,expires).run();return json({ok:true,id,code},201)
  }
  const promoMatch=route.match(/^\/admin\/promos\/([^/]+)$/);
  if(promoMatch&&req.method==="PATCH"){const b=await body(req),active=b?.is_active===true?1:0,r=await env.DB.prepare("UPDATE promo_codes SET is_active=? WHERE id=? AND store_id=?").bind(active,decodeURIComponent(promoMatch[1]),s.id).run();return r.meta.changes?json({ok:true}):json({error:"Promo code not found"},404)}
  if(promoMatch&&req.method==="DELETE"){const r=await env.DB.prepare("UPDATE promo_codes SET is_active=0 WHERE id=? AND store_id=?").bind(decodeURIComponent(promoMatch[1]),s.id).run();return r.meta.changes?json({ok:true}):json({error:"Promo code not found"},404)}
  if(route==="/admin/reviews"&&req.method==="GET"){const r=await env.DB.prepare("SELECT r.id,r.product_id,p.title product_title,r.rating,r.review_text,r.created_at,c.first_name FROM product_reviews r JOIN products p ON p.id=r.product_id AND p.store_id=r.store_id JOIN customers c ON c.id=r.customer_id AND c.store_id=r.store_id WHERE r.store_id=? ORDER BY r.is_approved,r.created_at DESC LIMIT 200").bind(s.id).all();return json({reviews:r.results})}
  const reviewAdminMatch=route.match(/^\/admin\/reviews\/([^/]+)$/);
  if(reviewAdminMatch&&req.method==="PATCH"){const b=await body(req),approved=Boolean(b?.approved),r=await env.DB.prepare("UPDATE product_reviews SET is_approved=? WHERE id=? AND store_id=?").bind(approved?1:0,decodeURIComponent(reviewAdminMatch[1]),s.id).run();return r.meta.changes?json({ok:true}):json({error:"Review not found"},404)}
  if(route==="/admin/products"&&req.method==="GET"){
   const r=await env.DB.prepare(`SELECT p.id,p.title,p.slug,p.description,p.price,p.compare_at_price,p.image_url,p.category_id,p.is_active,p.created_at,
    MIN(v.id) variant_id,COALESCE(SUM(v.stock),0) stock,COALESCE(SUM(v.reserved),0) reserved,COUNT(v.id) variants
    FROM products p LEFT JOIN product_variants v ON v.product_id=p.id AND v.store_id=p.store_id
    WHERE p.store_id=? GROUP BY p.id ORDER BY p.created_at DESC LIMIT 200`).bind(s.id).all();return json({products:r.results})
  }
  if(route==="/admin/products"&&req.method==="POST"){
   const b=await body(req),title=text(b?.title,160),description=text(b?.description,4000),price=Number(b?.price),stock=Number(b?.stock??0),compare=b?.compare_at_price===""||b?.compare_at_price==null?null:Number(b.compare_at_price),categoryId=text(b?.category_id,100),variantTitle=text(b?.variant_title,120)||"Стандартный",sku=text(b?.sku,100);
   let image=text(b?.image_url,1000);if(image){try{if(new URL(image).protocol!=="https:")throw 0}catch{return json({error:"Image URL must use HTTPS"},400)}}
   if(!title||!Number.isSafeInteger(price)||price<0||!Number.isInteger(stock)||stock<0||stock>1000000||(compare!==null&&(!Number.isSafeInteger(compare)||compare<price)))return json({error:"Проверьте название, цену и остаток"},400);
   if(categoryId&&!await env.DB.prepare("SELECT id FROM categories WHERE id=? AND store_id=?").bind(categoryId,s.id).first())return json({error:"Category not found"},404);
   const pid=crypto.randomUUID(),vid=crypto.randomUUID(),slug=(text(b?.slug,100)||title.toLowerCase().replace(/[^a-z0-9а-яё]+/gi,"-").replace(/^-|-$/g,"")||"product").slice(0,100)+"-"+pid.slice(0,6);
   await env.DB.batch([
    env.DB.prepare("INSERT INTO products(id,store_id,category_id,title,slug,description,price,compare_at_price,image_url) VALUES(?,?,?,?,?,?,?,?,?)").bind(pid,s.id,categoryId||null,title,slug,description,price,compare,image||null),
    env.DB.prepare("INSERT INTO product_variants(id,store_id,product_id,sku,title,stock,reserved) VALUES(?,?,?,?,?,?,0)").bind(vid,s.id,pid,sku||null,variantTitle,stock),
    env.DB.prepare("INSERT INTO stock_movements(id,store_id,variant_id,delta,reason) VALUES(?,?,?,?,?)").bind(crypto.randomUUID(),s.id,vid,stock,"initial_stock")
   ]);return json({ok:true,product_id:pid,variant_id:vid},201)
  }
  const productImagesMatch=route.match(/^\/admin\/products\/([^/]+)\/images$/);
  if(productImagesMatch&&req.method==="POST"){const pid=decodeURIComponent(productImagesMatch[1]),b=await body(req),image=text(b?.image_url,1000);try{if(new URL(image).protocol!=="https:")throw 0}catch{return json({error:"Image URL must use HTTPS"},400)}const exists=await env.DB.prepare("SELECT id FROM products WHERE id=? AND store_id=?").bind(pid,s.id).first();if(!exists)return json({error:"Product not found"},404);const id=crypto.randomUUID();await env.DB.prepare("INSERT INTO product_images(id,store_id,product_id,image_url,sort_order) VALUES(?,?,?,?,?)").bind(id,s.id,pid,image,Number(b?.sort_order)||0).run();return json({ok:true,id},201)}
  const productMatch=route.match(/^\/admin\/products\/([^/]+)$/);
  if(productMatch&&req.method==="PATCH"){
   const id=decodeURIComponent(productMatch[1]),b=await body(req),title=text(b?.title,160),description=text(b?.description,4000),price=Number(b?.price),compare=b?.compare_at_price===""||b?.compare_at_price==null?null:Number(b.compare_at_price),categoryId=text(b?.category_id,100);
   let image=text(b?.image_url,1000);if(image){try{if(new URL(image).protocol!=="https:")throw 0}catch{return json({error:"Image URL must use HTTPS"},400)}}
   if(!title||!Number.isSafeInteger(price)||price<0||(compare!==null&&(!Number.isSafeInteger(compare)||compare<price)))return json({error:"Invalid product data"},400);
   if(categoryId&&!await env.DB.prepare("SELECT id FROM categories WHERE id=? AND store_id=?").bind(categoryId,s.id).first())return json({error:"Category not found"},404);
   const r=await env.DB.prepare("UPDATE products SET category_id=?,title=?,description=?,price=?,compare_at_price=?,image_url=?,updated_at=CURRENT_TIMESTAMP WHERE id=? AND store_id=?")
    .bind(categoryId||null,title,description,price,compare,image||null,id,s.id).run();return r.meta.changes?json({ok:true}):json({error:"Product not found"},404)
  }
  if(productMatch&&req.method==="DELETE"){const r=await env.DB.prepare("UPDATE products SET is_active=0,updated_at=CURRENT_TIMESTAMP WHERE id=? AND store_id=?").bind(decodeURIComponent(productMatch[1]),s.id).run();return r.meta.changes?json({ok:true}):json({error:"Product not found"},404)}
  const stockMatch=route.match(/^\/admin\/products\/([^/]+)\/stock$/);
  if(stockMatch&&req.method==="PATCH"){
   const pid=decodeURIComponent(stockMatch[1]),b=await body(req),vid=text(b?.variant_id,100),stock=Number(b?.stock);
   if(!vid||!Number.isInteger(stock)||stock<0||stock>1000000)return json({error:"Invalid stock value"},400);
   const oldStock=await env.DB.prepare("SELECT stock,reserved FROM product_variants WHERE id=? AND product_id=? AND store_id=?").bind(vid,pid,s.id).first<{stock:number;reserved:number}>();
   if(!oldStock)return json({error:"Variant not found"},404);if(stock<oldStock.reserved)return json({error:"Остаток не может быть меньше уже зарезервированного количества"},409);
   await env.DB.batch([
    env.DB.prepare("UPDATE product_variants SET stock=? WHERE id=? AND product_id=? AND store_id=?").bind(stock,vid,pid,s.id),
    env.DB.prepare("INSERT INTO stock_movements(id,store_id,variant_id,delta,reason) VALUES(?,?,?,?,?)").bind(crypto.randomUUID(),s.id,vid,stock-oldStock.stock,"manual_adjustment")
   ]);return json({ok:true,stock,reserved:oldStock.reserved,available:stock-oldStock.reserved})
  }
  if(route==="/admin/categories"&&req.method==="GET"){const r=await env.DB.prepare("SELECT id,name,slug,parent_id,sort_order FROM categories WHERE store_id=? ORDER BY sort_order,name").bind(s.id).all();return json({categories:r.results})}
  if(route==="/admin/categories"&&req.method==="POST"){
   const b=await body(req),name=text(b?.name,100),slug=text(b?.slug,100).toLowerCase().replace(/[^a-z0-9-]+/g,"-")||"category-"+crypto.randomUUID().slice(0,6);if(!name)return json({error:"Category name required"},400);
   const id=crypto.randomUUID();await env.DB.prepare("INSERT INTO categories(id,store_id,name,slug,sort_order) VALUES(?,?,?,?,?)").bind(id,s.id,name,slug,Number(b?.sort_order)||0).run();return json({ok:true,id},201)
  }
  const categoryMatch=route.match(/^\/admin\/categories\/([^/]+)$/);
  if(categoryMatch&&req.method==="PATCH"){const b=await body(req),name=text(b?.name,100),slug=text(b?.slug,100).toLowerCase().replace(/[^a-z0-9-]+/g,"-"),id=decodeURIComponent(categoryMatch[1]);if(!name||!slug)return json({error:"Invalid category"},400);const r=await env.DB.prepare("UPDATE categories SET name=?,slug=?,sort_order=? WHERE id=? AND store_id=?").bind(name,slug,Number(b?.sort_order)||0,id,s.id).run();return r.meta.changes?json({ok:true}):json({error:"Category not found"},404)}
  if(categoryMatch&&req.method==="DELETE"){const r=await env.DB.prepare("DELETE FROM categories WHERE id=? AND store_id=?").bind(decodeURIComponent(categoryMatch[1]),s.id).run();return r.meta.changes?json({ok:true}):json({error:"Category not found"},404)}
  if(route==="/admin/customers"&&req.method==="GET"){const r=await env.DB.prepare("SELECT id,telegram_id,first_name,username,phone,created_at FROM customers WHERE store_id=? ORDER BY created_at DESC LIMIT 200").bind(s.id).all();return json({customers:r.results})}
  if(route==="/admin/settings"&&req.method==="GET"){const r=await env.DB.prepare("SELECT settings_json FROM store_settings WHERE store_id=?").bind(s.id).first<{settings_json:string}>();let settings:Record<string,unknown>={};try{settings=JSON.parse(r?.settings_json||"{}")}catch{}const {telegram_webhook_configured:_configured,telegram_webhook_url:_url,telegram_webhook_configured_at:_at,...publicSettings}=settings;return json({settings:publicSettings})}
  if(route==="/admin/settings"&&req.method==="PATCH"){const b=await body(req);if(!b)return json({error:"Invalid settings"},400);const allowed={store_description:text(b.store_description,1000),contact_phone:text(b.contact_phone,40),delivery_note:text(b.delivery_note,1000)};const current=await env.DB.prepare("SELECT settings_json FROM store_settings WHERE store_id=?").bind(s.id).first<{settings_json:string}>();let existing:Record<string,unknown>={};try{existing=JSON.parse(current?.settings_json||"{}")}catch{}const merged={...existing,...allowed};await env.DB.prepare("INSERT INTO store_settings(store_id,settings_json,updated_at) VALUES(?,?,CURRENT_TIMESTAMP) ON CONFLICT(store_id) DO UPDATE SET settings_json=excluded.settings_json,updated_at=CURRENT_TIMESTAMP").bind(s.id,JSON.stringify(merged)).run();return json({ok:true,settings:allowed})}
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
   const b=await body(req),key=text(req.headers.get("idempotency-key")||b?.idempotency_key,100),name=text(b?.customer_name,120),phone=text(b?.phone,40),fulfill=text(b?.fulfillment_method,20),pay=text(b?.payment_method,30),address=text(b?.delivery_address,500),promoCode=text(b?.promo_code,40).toUpperCase();
   if(!key||!name||!phone||!["pickup","delivery"].includes(fulfill)||!["cash_on_delivery","bank_transfer"].includes(pay)||(fulfill==="delivery"&&!address))return json({error:"Заполните имя, телефон, способ получения и оплаты"},400);
   const prior=await env.DB.prepare("SELECT id,status,total FROM orders WHERE store_id=? AND customer_id=? AND idempotency_key=?").bind(s.id,cid,key).first();if(prior)return json({ok:true,order:prior,replayed:true});
   const cart=await cartData(env,s,cid);if(!cart.items.length)return json({error:"Корзина пуста"},400);
   let promoId:string|null=null,discount=0;
   if(promoCode){const promo=await env.DB.prepare("SELECT id,discount_type,discount_value,min_order_amount FROM promo_codes WHERE store_id=? AND code=? AND is_active=1 AND (expires_at IS NULL OR expires_at>CURRENT_TIMESTAMP) AND (max_uses IS NULL OR used_count<max_uses)").bind(s.id,promoCode).first<{id:string;discount_type:string;discount_value:number;min_order_amount:number}>();if(!promo)return json({error:"Промокод недействителен или уже исчерпан"},400);if(cart.subtotal<promo.min_order_amount)return json({error:"Минимальная сумма заказа для промокода не достигнута"},400);promoId=promo.id;discount=calculatePromoDiscount(cart.subtotal,promo.discount_type as "percent"|"fixed",promo.discount_value)}
   const total=cart.subtotal-discount,oid=crypto.randomUUID(),stmts:D1PreparedStatement[]=[];
   stmts.push(env.DB.prepare("INSERT INTO orders(id,store_id,customer_id,idempotency_key,status,payment_status,fulfillment_method,payment_method,customer_name,phone,delivery_address,subtotal,discount,delivery_fee,total,promo_code_id) VALUES(?,?,?,?,'new','pending',?,?,?,?,?,?,?,?,?,?)")
    .bind(oid,s.id,cid,key,fulfill,pay,name,phone,fulfill==="delivery"?address:null,cart.subtotal,discount,0,total,promoId));
   for(const i of cart.items as any[])stmts.push(env.DB.prepare("INSERT INTO order_items(id,store_id,order_id,product_id,variant_id,title_snapshot,variant_snapshot,unit_price,quantity) VALUES(?,?,?,?,?,?,?,?,?)")
    .bind(crypto.randomUUID(),s.id,oid,i.product_id,i.variant_id,i.title,i.variant_title,i.price,i.quantity));
   stmts.push(env.DB.prepare("INSERT INTO order_events(id,store_id,order_id,old_status,new_status,actor_telegram_id) VALUES(?,?,?,NULL,'new',?)").bind(crypto.randomUUID(),s.id,oid,String(a.user.id)));
   stmts.push(env.DB.prepare("DELETE FROM cart_items WHERE store_id=? AND cart_id IN (SELECT id FROM carts WHERE store_id=? AND customer_id=?)").bind(s.id,s.id,cid));
   stmts.push(env.DB.prepare("INSERT INTO notification_outbox(id,store_id,event_key,recipient_telegram_id,payload_json) SELECT lower(hex(randomblob(16))),?,?,telegram_id,? FROM store_admins WHERE store_id=?").bind(s.id,"new_order:"+oid,JSON.stringify({type:"new_order",order_id:oid,total,discount,customer_name:name,phone,fulfillment_method:fulfill,delivery_address:address}),s.id));
   stmts.push(env.DB.prepare("INSERT OR IGNORE INTO notification_outbox(id,store_id,event_key,recipient_telegram_id,payload_json) SELECT lower(hex(randomblob(16))),?,?,telegram_id,? FROM customers WHERE id=? AND store_id=?").bind(s.id,"order_created:"+oid,JSON.stringify({type:"order_created",order_id:oid,total,discount}),cid,s.id));
   try{await env.DB.batch(stmts)}catch(e){const replay=await env.DB.prepare("SELECT id,status,total FROM orders WHERE store_id=? AND customer_id=? AND idempotency_key=?").bind(s.id,cid,key).first();if(replay)return json({ok:true,order:replay,replayed:true});throw e}return json({ok:true,order:{id:oid,status:"new",payment_status:"pending",subtotal:cart.subtotal,discount,total,currency:s.currency}})
  }
  if(route==="/orders"&&req.method==="GET"){const r=await env.DB.prepare("SELECT id,status,payment_status,fulfillment_method,total,created_at FROM orders WHERE store_id=? AND customer_id=? ORDER BY created_at DESC LIMIT 50").bind(s.id,cid).all();return json({orders:r.results})}
  const om=route.match(/^\/orders\/([^/]+)$/);if(om&&req.method==="GET"){const id=decodeURIComponent(om[1]),o=await env.DB.prepare("SELECT id,status,payment_status,fulfillment_method,payment_method,customer_name,phone,delivery_address,subtotal,discount,delivery_fee,total,created_at FROM orders WHERE id=? AND store_id=? AND customer_id=?").bind(id,s.id,cid).first();if(!o)return json({error:"Order not found"},404);const items=await env.DB.prepare("SELECT title_snapshot,variant_snapshot,unit_price,quantity FROM order_items WHERE order_id=? AND store_id=?").bind(id,s.id).all();return json({order:o,items:items.results})}
 }
 return json({error:"Route not found"},404)
}
async function deliverNotifications(env:Env):Promise<void>{
 await env.DB.prepare("DELETE FROM rate_limit_buckets WHERE window_start<?").bind(Math.floor(Date.now()/1000)-86400).run();
 if(!env.BOT_TOKEN)return;
 const rows=await env.DB.prepare("SELECT id,recipient_telegram_id,payload_json,attempts FROM notification_outbox WHERE status='pending' AND (next_attempt_at IS NULL OR next_attempt_at<=CURRENT_TIMESTAMP) AND attempts<5 ORDER BY created_at LIMIT 25").all();
 for(const row of (rows.results||[]) as any[]){
  let message="Обновление заказа";
  try{
   const p=JSON.parse(row.payload_json||"{}");
   if(p.type==="new_order")message="Новый заказ #"+String(p.order_id).slice(0,8)+"\nКлиент: "+String(p.customer_name||"Покупатель")+"\nТелефон: "+String(p.phone||"не указан")+"\nПолучение: "+(p.fulfillment_method==="delivery"?"Доставка":"Самовывоз")+(p.delivery_address?"\nАдрес: "+String(p.delivery_address):"")+"\nСумма: "+new Intl.NumberFormat("ru-RU").format(Number(p.total)||0)+" ₽";
   else if(p.type==="order_created")message="Ваш заказ #"+String(p.order_id).slice(0,8)+" принят. Сумма: "+new Intl.NumberFormat("ru-RU").format(Number(p.total)||0)+" ₽";
   else if(p.type==="order_status")message="Заказ #"+String(p.order_id).slice(0,8)+"\nНовый статус: "+String(p.status||"обновлён");
  }catch{}
  try{
   const response=await fetch("https://api.telegram.org/bot"+env.BOT_TOKEN+"/sendMessage",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({chat_id:row.recipient_telegram_id,text:message,disable_web_page_preview:true})});
   const result=await response.json() as any;
   if(response.ok&&result.ok){await env.DB.prepare("UPDATE notification_outbox SET status='sent',last_error=NULL WHERE id=? AND status='pending'").bind(row.id).run()}
   else{
    const err=String(result.description||"Telegram API error").slice(0,300);
    await env.DB.prepare("UPDATE notification_outbox SET attempts=attempts+1,last_error=?,status=CASE WHEN attempts+1>=5 THEN 'failed' ELSE 'pending' END,next_attempt_at=datetime('now','+'||MIN(60,(1 << MIN(attempts+1,5)))||' minutes') WHERE id=? AND status='pending'").bind(err,row.id).run();
   }
  }catch(e){
   const err=(e instanceof Error?e.message:"Network error").slice(0,300);
   await env.DB.prepare("UPDATE notification_outbox SET attempts=attempts+1,last_error=?,status=CASE WHEN attempts+1>=5 THEN 'failed' ELSE 'pending' END,next_attempt_at=datetime('now','+'||MIN(60,(1 << MIN(attempts+1,5)))||' minutes') WHERE id=? AND status='pending'").bind(err,row.id).run();
  }
 }
}
async function ensureTelegramWebhook(env:Env):Promise<void>{
 if(!env.BOT_TOKEN||!env.WEBHOOK_SECRET||!env.PUBLIC_APP_URL)return;
 const storeId="store_kyro_demo",webhookUrl=env.PUBLIC_APP_URL.replace(/\/$/,"")+"/api/telegram/webhook";
 try{
  const row=await env.DB.prepare("SELECT settings_json FROM store_settings WHERE store_id=?").bind(storeId).first<{settings_json:string}>();
  let settings:Record<string,unknown>={};
  try{settings=JSON.parse(row?.settings_json||"{}")}catch{}
  const call=async(method:string,payload:unknown)=>{
   const response=await fetch("https://api.telegram.org/bot"+env.BOT_TOKEN+"/"+method,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(payload)});
   const result=await response.json() as {ok?:boolean;description?:string};
   if(!response.ok||!result.ok)throw new Error(method+": "+(result.description||"Telegram API error"));
  };
  if(settings.telegram_commands_version!=="2"){
   await call("setMyCommands",{commands:[{command:"start",description:"Открыть KYRO MARKET"}]});
   settings={...settings,telegram_commands_version:"2"};
   await env.DB.prepare("INSERT INTO store_settings(store_id,settings_json) VALUES(?,?) ON CONFLICT(store_id) DO UPDATE SET settings_json=excluded.settings_json,updated_at=CURRENT_TIMESTAMP").bind(storeId,JSON.stringify(settings)).run();
  }
  if(settings.telegram_webhook_configured===true&&settings.telegram_webhook_url===webhookUrl)return;
  await call("setWebhook",{url:webhookUrl,secret_token:env.WEBHOOK_SECRET,allowed_updates:["message"]});
  await call("setChatMenuButton",{menu_button:{type:"web_app",text:"Открыть магазин",web_app:{url:env.PUBLIC_APP_URL}}});
  await call("setMyCommands",{commands:[{command:"start",description:"Открыть KYRO MARKET"}]});
  const next={...settings,telegram_webhook_configured:true,telegram_webhook_url:webhookUrl,telegram_webhook_configured_at:new Date().toISOString()};
  await env.DB.prepare("INSERT INTO store_settings(store_id,settings_json) VALUES(?,?) ON CONFLICT(store_id) DO UPDATE SET settings_json=excluded.settings_json,updated_at=CURRENT_TIMESTAMP").bind(storeId,JSON.stringify(next)).run();
  console.log("Telegram webhook configured");
 }catch(error){console.error("Telegram webhook auto-setup failed",error)}
}
export default {
 async fetch(req:Request,env:Env):Promise<Response>{
  try{const u=new URL(req.url);if(!u.pathname.startsWith("/api/"))return env.ASSETS.fetch(req);return await handle(req,env)}
  catch(e){console.error("KYRO MARKET API error",e);if(e instanceof Error&&e.message.includes("INSUFFICIENT_STOCK"))return json({error:"Один из товаров уже закончился. Обновите корзину."},409);if(e instanceof Error&&e.message.includes("PRICE_CHANGED"))return json({error:"Цена товара изменилась. Обновите корзину и проверьте сумму."},409);if(e instanceof Error&&e.message.includes("PRODUCT_UNAVAILABLE"))return json({error:"Товар больше недоступен."},409);if(e instanceof Error&&e.message.includes("PROMO_UNAVAILABLE"))return json({error:"Промокод уже недействителен. Проверьте заказ."},409);return json({error:"Internal server error"},500)}
 },
 scheduled(_controller:ScheduledController,env:Env,ctx:ExecutionContext){ctx.waitUntil(Promise.all([deliverNotifications(env),ensureTelegramWebhook(env)]))}
};
