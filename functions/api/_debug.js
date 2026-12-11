/* TEMPORAL — diagnóstico de bindings en Preview. BORRAR antes de entregar.
   No expone secretos: solo presencia de bindings y si la clave "2026" existe. */
export async function onRequestGet(context) {
  const { env } = context;
  const out = {
    hasCookieSecret: !!env.COOKIE_SECRET,
    hasEditions: !!env.EDITIONS,
    hasRateLimit: !!env.RATE_LIMIT,
    hasBucket: !!env.BUCKET,
    edition2026: null,
    editionsKeys: null,
    error: null,
  };
  try {
    if (env.EDITIONS) {
      const ed = await env.EDITIONS.get('2026', 'json');
      out.edition2026 = ed ? { title: ed.title, active: ed.active, hasCodeHash: !!ed.codeHash } : 'NULL';
      const list = await env.EDITIONS.list();
      out.editionsKeys = list.keys.map((k) => k.name);
    }
  } catch (e) {
    out.error = String(e && e.message || e);
  }
  return new Response(JSON.stringify(out, null, 2), {
    status: 200,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}
