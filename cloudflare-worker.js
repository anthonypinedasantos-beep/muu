const GROUP_ID = 34356929;
const MAX_PLAYERS = 3;
const MEMBER_PAGES = 9;
const MEMBER_CACHE_TTL = 10 * 60 * 1000;
const BATCH_SIZE = 15;
const MAX_BATCHES = 12;
const CONCURRENCY = 5;
let memberCache = { expiresAt: 0, ids: [] };

function getCorsHeaders(request) {
  const origin = request.headers.get("Origin") || "";
  const allowedOrigins = new Set([
    "https://rbxcondos.xyz",
    "https://www.rbxcondos.xyz",
    "http://rbxcondos.xyz",
    "http://www.rbxcondos.xyz"
  ]);
  return {
    ...(allowedOrigins.has(origin) ? { "access-control-allow-origin": origin } : {}),
    "access-control-allow-methods": "GET, POST, OPTIONS",
    "access-control-allow-headers": "content-type",
    "vary": "Origin"
  };
}
const json = (request, data, status = 200) => new Response(JSON.stringify(data), {
  status,
  headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...getCorsHeaders(request) }
});
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function robloxGet(url, retries = 3) {
  for (let attempt = 0; attempt < retries; attempt++) {
    try {
      const response = await fetch(url, {
        headers: { accept: "application/json", "user-agent": "RBXCONDOS/1.0" },
        signal: AbortSignal.timeout(12000)
      });
      if (response.status === 429) {
        const wait = Number(response.headers.get("retry-after")) || 2;
        await sleep(Math.min(wait * 1000, 8000));
        continue;
      }
      if (!response.ok) {
        const details = (await response.text()).slice(0, 300);
        throw new Error("Roblox API respondió " + response.status + " en " + new URL(url).pathname + (details ? ": " + details : ""));
      }
      return await response.json();
    } catch (error) {
      if (attempt === retries - 1) throw error;
      await sleep(500 * (attempt + 1));
    }
  }
  return null;
}

function shuffle(items) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

async function fetchGroupMembers() {
  if (memberCache.ids.length && Date.now() < memberCache.expiresAt) return shuffle(memberCache.ids);
  const ids = [];
  let cursor = null;
  for (let page = 0; page < MEMBER_PAGES; page++) {
    const url = new URL("https://groups.roblox.com/v1/groups/" + GROUP_ID + "/users");
    url.searchParams.set("sortOrder", "Desc");
    url.searchParams.set("limit", "100");
    if (cursor) url.searchParams.set("cursor", cursor);
    const data = await robloxGet(url.toString());
    if (!data) break;
    for (const item of data.data || []) {
      const id = item?.user?.userId;
      if (id) ids.push(Number(id));
    }
    cursor = data.nextPageCursor;
    if (!cursor) break;
  }
  if (ids.length) memberCache = { ids: [...new Set(ids)], expiresAt: Date.now() + MEMBER_CACHE_TTL };
  return shuffle(memberCache.ids);
}

async function mapWithConcurrency(items, limit, mapper) {
  const results = new Array(items.length);
  let next = 0;
  async function worker() {
    while (true) {
      const index = next++;
      if (index >= items.length) return;
      try { results[index] = await mapper(items[index]); }
      catch { results[index] = []; }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

async function fetchUserGames(userId) {
  const url = new URL("https://games.roblox.com/v2/users/" + userId + "/games");
  url.searchParams.set("sortOrder", "Desc");
  url.searchParams.set("limit", "50");
  url.searchParams.set("accessFilter", "Public");
  const data = await robloxGet(url.toString());
  return (data?.data || []).filter(game => game?.id && game?.rootPlace?.id);
}

async function fetchGameDetails(ids) {
  const result = new Map();
  for (let i = 0; i < ids.length; i += 50) {
    const url = new URL("https://games.roblox.com/v1/games");
    for (const id of ids.slice(i, i + 50)) url.searchParams.append("universeIds", String(id));
    const data = await robloxGet(url.toString());
    for (const game of data?.data || []) result.set(Number(game.id), game);
  }
  return result;
}

async function fetchGameIcon(universeId) {
  try {
    const url = new URL("https://thumbnails.roblox.com/v1/games/icons");
    url.searchParams.set("universeIds", String(universeId));
    url.searchParams.set("returnPolicy", "PlaceHolder");
    url.searchParams.set("size", "512x512");
    url.searchParams.set("format", "Png");
    url.searchParams.set("isCircular", "false");
    const data = await robloxGet(url.toString());
    const item = data?.data?.[0];
    return item?.state === "Completed" ? item.imageUrl || "" : "";
  } catch { return ""; }
}

async function findGroupGame(maxPlayers = MAX_PLAYERS) {
  const members = await fetchGroupMembers();
  if (!members.length) throw new Error("No se pudieron cargar miembros del grupo de Roblox.");
  const maxMembers = Math.min(members.length, BATCH_SIZE * MAX_BATCHES);
  const checked = new Set();

  for (let offset = 0; offset < maxMembers; offset += BATCH_SIZE) {
    const batch = members.slice(offset, offset + BATCH_SIZE);
    const lists = await mapWithConcurrency(batch, CONCURRENCY, fetchUserGames);
    const candidates = new Map();
    for (const games of lists) {
      for (const game of games) {
        const id = Number(game.id);
        if (id && !checked.has(id)) {
          checked.add(id);
          candidates.set(id, game);
        }
      }
    }
    if (!candidates.size) continue;

    const details = await fetchGameDetails([...candidates.keys()]);
    const eligible = [];
    for (const [id, candidate] of candidates) {
      const info = details.get(id);
      if (info && Number(info.maxPlayers) === maxPlayers) eligible.push({ candidate, info });
    }
    if (!eligible.length) continue;

    const chosen = eligible[Math.floor(Math.random() * eligible.length)];
    const info = chosen.info;
    const placeId = Number(info.rootPlaceId || chosen.candidate.rootPlace?.id);
    if (!placeId) continue;

    return {
      universeId: Number(info.id),
      placeId,
      name: info.name || chosen.candidate.name || "Experiencia de Roblox",
      creator: info.creator?.name || chosen.candidate.creator?.name || "Creador del grupo",
      playing: Number(info.playing || 0),
      visits: Number(info.visits || 0),
      maxPlayers: Number(info.maxPlayers),
      thumbnail: await fetchGameIcon(info.id),
      gameUrl: "https://www.roblox.com/games/" + placeId,
      startUrl: "https://www.roblox.com/games/start?placeId=" + placeId
    };
  }
  return null;
}


const SHOP_PRICE = "2.00";
const SHOP_CURRENCY = "USD";
const SHOP_PRODUCT_ID = "SWORD_FIGHT";

function paypalBase(env) {
  return String(env.PAYPAL_MODE || "sandbox").toLowerCase() === "live"
    ? "https://api-m.paypal.com"
    : "https://api-m.sandbox.paypal.com";
}

async function paypalToken(env) {
  if (!env.PAYPAL_CLIENT_ID || !env.PAYPAL_CLIENT_SECRET) {
    throw new Error("PayPal no está configurado en el servidor.");
  }
  const credentials = btoa(env.PAYPAL_CLIENT_ID + ":" + env.PAYPAL_CLIENT_SECRET);
  const response = await fetch(paypalBase(env) + "/v1/oauth2/token", {
    method: "POST",
    headers: {
      authorization: "Basic " + credentials,
      "content-type": "application/x-www-form-urlencoded"
    },
    body: "grant_type=client_credentials"
  });
  const data = await response.json();
  if (!response.ok || !data.access_token) throw new Error("PayPal no pudo autenticar la tienda.");
  return data.access_token;
}

async function shopRateLimit(request, env) {
  if (!env.RATE_LIMITER) return json(request, { error: "El límite de solicitudes no está configurado." }, 503);
  const ip = request.headers.get("CF-Connecting-IP");
  if (!ip) return json(request, { error: "No se pudo identificar la conexión." }, 403);
  const result = await env.RATE_LIMITER.limit({ key: "shop:" + ip });
  if (!result.success) return json(request, { error: "Demasiadas solicitudes. Espera un minuto." }, 429);
  return null;
}

async function handleShopRequest(request, env, action) {
  if (!env.SHOP_ORDERS || !env.SWORD_FIGHT_KEY) {
    return json(request, { error: "La tienda todavía no está configurada por el administrador." }, 503);
  }
  if (!env.PAYPAL_CLIENT_ID || !env.PAYPAL_CLIENT_SECRET) {
    return json(request, { error: "PayPal todavía no está configurado." }, 503);
  }
  const limited = await shopRateLimit(request, env);
  if (limited) return limited;
  const token = await paypalToken(env);
  const base = paypalBase(env);

  if (action === "create-order") {
    // Select the experience before charging, so a failed Roblox search never charges the buyer.
    const game = await findGroupGame(50);
    if (!game) return json(request, { error: "No se encontró una experiencia pública del grupo con exactamente 50 jugadores máximos por servidor. No se ha realizado ningún cobro." }, 404);

    const paypalResponse = await fetch(base + "/v2/checkout/orders", {
      method: "POST",
      headers: {
        authorization: "Bearer " + token,
        "content-type": "application/json",
        prefer: "return=representation"
      },
      body: JSON.stringify({
        intent: "CAPTURE",
        purchase_units: [{
          reference_id: SHOP_PRODUCT_ID,
          custom_id: "rbxcondos:" + SHOP_PRODUCT_ID,
          description: "RBXCONDOS Sword Fight",
          amount: { currency_code: SHOP_CURRENCY, value: SHOP_PRICE }
        }],
        application_context: {
          brand_name: "RBXCONDOS",
          user_action: "PAY_NOW",
          shipping_preference: "NO_SHIPPING",
          return_url: "https://rbxcondos.xyz/shop/?payment=success",
          cancel_url: "https://rbxcondos.xyz/shop/?payment=cancelled"
        }
      })
    });
    const order = await paypalResponse.json();
    if (!paypalResponse.ok || !order.id) {
      return json(request, { error: "PayPal no pudo crear el pedido. Inténtalo más tarde." }, 502);
    }
    await env.SHOP_ORDERS.put(order.id, JSON.stringify({
      productId: SHOP_PRODUCT_ID,
      amount: SHOP_PRICE,
      currency: SHOP_CURRENCY,
      game,
      createdAt: Date.now(),
      fulfilled: false
    }), { expirationTtl: 86400 });
    return json(request, { id: order.id });
  }

  if (action === "capture-order") {
    let body;
    try { body = await request.json(); } catch { return json(request, { error: "Solicitud no válida." }, 400); }
    const orderId = typeof body?.orderID === "string" ? body.orderID : "";
    if (!/^[A-Z0-9-]{8,64}$/i.test(orderId)) return json(request, { error: "Identificador de pedido no válido." }, 400);
    const savedRaw = await env.SHOP_ORDERS.get(orderId);
    if (!savedRaw) return json(request, { error: "El pedido ha caducado o no existe. No se puede entregar." }, 404);
    const saved = JSON.parse(savedRaw);
    if (saved.fulfilled) return json(request, { error: "Este pedido ya se ha entregado." }, 409);

    const detailsResponse = await fetch(base + "/v2/checkout/orders/" + encodeURIComponent(orderId), {
      headers: { authorization: "Bearer " + token, accept: "application/json" }
    });
    const details = await detailsResponse.json();
    const purchase = details?.purchase_units?.[0];
    if (!detailsResponse.ok || details.status !== "APPROVED" ||
        purchase?.custom_id !== "rbxcondos:" + SHOP_PRODUCT_ID ||
        purchase?.amount?.currency_code !== SHOP_CURRENCY ||
        purchase?.amount?.value !== SHOP_PRICE) {
      return json(request, { error: "PayPal todavía no confirma un pago válido para este producto." }, 402);
    }

    const captureResponse = await fetch(base + "/v2/checkout/orders/" + encodeURIComponent(orderId) + "/capture", {
      method: "POST",
      headers: {
        authorization: "Bearer " + token,
        "content-type": "application/json",
        prefer: "return=representation"
      },
      body: "{}"
    });
    const captured = await captureResponse.json();
    const capture = captured?.purchase_units?.[0]?.payments?.captures?.[0];
    if (!captureResponse.ok || captured.status !== "COMPLETED" ||
        capture?.status !== "COMPLETED" ||
        capture?.amount?.currency_code !== SHOP_CURRENCY ||
        capture?.amount?.value !== SHOP_PRICE) {
      return json(request, { error: "PayPal no ha completado el cobro. No se ha entregado el producto." }, 402);
    }

    saved.fulfilled = true;
    saved.fulfilledAt = Date.now();
    saved.captureId = capture.id || "";
    await env.SHOP_ORDERS.put(orderId, JSON.stringify(saved), { expirationTtl: 86400 });
    return json(request, {
      success: true,
      product: "Sword Fight",
      game: saved.game,
      key: env.SWORD_FIGHT_KEY
    });
  }
  return json(request, { error: "Ruta de tienda no encontrada." }, 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: getCorsHeaders(request) });
    }
    const origin = request.headers.get("Origin") || "";
    const allowedOrigins = new Set(["https://rbxcondos.xyz", "https://www.rbxcondos.xyz"]);
    if (url.pathname === "/shop/config" && request.method === "GET") {
      if (!allowedOrigins.has(origin)) return json(request, { error: "Origen no permitido." }, 403);
      return json(request, {
        clientId: env.PAYPAL_CLIENT_ID || "",
        mode: String(env.PAYPAL_MODE || "sandbox").toLowerCase()
      });
    }
    if (url.pathname === "/shop/create-order" || url.pathname === "/shop/capture-order") {
      if (request.method !== "POST") return json(request, { error: "Método no permitido." }, 405);
      if (!allowedOrigins.has(origin)) return json(request, { error: "Origen no permitido." }, 403);
      try {
        return await handleShopRequest(request, env, url.pathname.endsWith("create-order") ? "create-order" : "capture-order");
      } catch (error) {
        return json(request, { error: error?.message || "No se pudo procesar la compra." }, 502);
      }
    }
    if (request.method !== "POST") return json(request, { error: "Método no permitido." }, 405);
    const origin = request.headers.get("Origin") || "";
    const allowedOrigins = new Set([
      "https://rbxcondos.xyz",
      "https://www.rbxcondos.xyz"
    ]);
    if (!allowedOrigins.has(origin)) return json(request, { error: "Origen no permitido." }, 403);

    // Per-IP rate limit: 5 requests per 60 seconds.
    const clientIp = request.headers.get("CF-Connecting-IP");
    if (!clientIp) return json(request, { error: "No se pudo identificar la conexión." }, 403);
    if (!env.RATE_LIMITER) {
      return json(request, { error: "El límite de solicitudes no está configurado en el servidor." }, 503);
    }
    const rateLimit = await env.RATE_LIMITER.limit({ key: "requestor:" + clientIp });
    if (!rateLimit.success) {
      return new Response(JSON.stringify({ error: "Has realizado demasiadas solicitudes. Espera un minuto antes de volver a intentarlo." }), {
        status: 429,
        headers: {
          "content-type": "application/json; charset=utf-8",
          "cache-control": "no-store",
          "retry-after": "60",
          ...getCorsHeaders(request)
        }
      });
    }

    try {
      if (!env.TURNSTILE_SECRET_KEY) {
        return json(request, { error: "La verificación de seguridad no está configurada en el servidor." }, 503);
      }
      let body;
      try { body = await request.json(); }
      catch { return json(request, { error: "Solicitud no válida." }, 400); }
      const token = typeof body?.turnstileToken === "string" ? body.turnstileToken : "";
      if (!token || token.length > 2048) {
        return json(request, { error: "Completa la verificación de Cloudflare antes de continuar." }, 400);
      }
      const verification = new FormData();
      verification.set("secret", env.TURNSTILE_SECRET_KEY);
      verification.set("response", token);
      const clientIp = request.headers.get("CF-Connecting-IP");
      if (clientIp) verification.set("remoteip", clientIp);
      verification.set("idempotency_key", crypto.randomUUID());
      const verifyResponse = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
        method: "POST",
        body: verification
      });
      if (!verifyResponse.ok) {
        return json(request, { error: "No se pudo comprobar la verificación. Inténtalo de nuevo." }, 502);
      }
      const verificationResult = await verifyResponse.json();
      if (!verificationResult.success) {
        return json(request, { error: "La verificación ha caducado o no es válida. Vuelve a completarla." }, 403);
      }
      const game = await findGroupGame();
      if (!game) return json(request, { error: "No se encontró una experiencia del grupo con exactamente 3 jugadores máximos por servidor. Vuelve a intentarlo." }, 404);
      return json(request, { game });
    } catch (error) {
      return json(request, { error: "No se pudo generar un juego ahora mismo. " + (error?.message || "Inténtalo de nuevo más tarde.") }, 502);
    }
  }
}
