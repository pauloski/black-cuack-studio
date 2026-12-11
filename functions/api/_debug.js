/* TEMPORAL — diagnóstico de bindings en Preview. BORRAR antes de entregar.
   ?mark=1 escribe, VÍA EL BINDING, una clave marcadora (solo timestamp, sin
   datos sensibles) para localizar el namespace físico real que usa el runtime. */
export async function onRequestGet(context) {
  const { env, request } = context;
  const url = new URL(request.url);
  const out = {
    hasCookieSecret: !!env.COOKIE_SECRET,
    hasEditions: !!env.EDITIONS, hasRateLimit: !!env.RATE_LIMIT, hasBucket: !!env.BUCKET,
    edition2026: null, editionsKeys: null, marked: false, error: null,
  };
  try {
    if (env.EDITIONS) {
      if (url.searchParams.get('mark') === '1') {
        await env.EDITIONS.put('__from_runtime', JSON.stringify({ at: Date.now() }));
        out.marked = true;
      }
      const ed = await env.EDITIONS.get('2026', 'json');
      out.edition2026 = ed ? { title: ed.title, active: ed.active } : 'NULL';
      const list = await env.EDITIONS.list();
      out.editionsKeys = list.keys.map((k) => k.name);
    }
  } catch (e) {
    out.error = String((e && e.message) || e);
  }
  return new Response(JSON.stringify(out, null, 2), {
    status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}
