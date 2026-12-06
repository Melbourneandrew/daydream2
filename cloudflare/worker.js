class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const json = (data, status = 200) =>
  Response.json(data, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
const concept = (x) =>
  typeof x === "string" && x.trim().length > 0 && x.trim().length <= 240;
const sql = (db, query, ...args) =>
  args.length ? db.prepare(query).bind(...args) : db.prepare(query);
async function generate(env, req, system, user) {
  const { success } = await env.RATE.limit({
    key: req.headers.get("cf-connecting-ip") || "unknown",
  });
  if (!success) throw new ApiError(429, "Please wait before generating again");
  const { meta } = await sql(
    env.DB,
    "INSERT INTO ai_usage VALUES(date('now'),1) ON CONFLICT(day) DO UPDATE SET calls=calls+1 WHERE calls < ?",
    Number(env.DAILY_CALLS),
  ).run();
  if (!meta.changes) throw new ApiError(429, "Daily generation budget reached");
  const result = await env.AI.run(
    env.MODEL,
    {
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      max_tokens: 64,
      chat_template_kwargs: { enable_thinking: false },
      temperature: 0.9,
    },
    { gateway: { id: env.GATEWAY, skipCache: true, collectLog: false } },
  );
  const lines = String(
    result.choices?.[0]?.message?.content || result.response || "",
  )
    .trim()
    .split(/\n+/)
    .map((x) =>
      x
        .replace(/^\s*(?:\d+[.)]\s*|[-*]\s*)/, "")
        .replace(/^["* ]+|["* ]+$/g, "")
        .trim(),
    )
    .filter(concept);
  if (!lines.length) throw new ApiError(502, "Generation unavailable");
  return lines;
}
async function combine(env, req, a, b) {
  const lines = await generate(
    env,
    req,
    "Invent one imaginative concept combining both given concepts. Respond only with a single title, 3 to 10 words, on one line.",
    JSON.stringify([a, b]),
  );
  return lines[0];
}
async function body(req) {
  if (!req.headers.get("content-type")?.startsWith("application/json"))
    throw new ApiError(415, "Expected JSON");
  const reader = req.body?.getReader();
  if (!reader) throw new ApiError(400, "Missing body");
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 4096) {
      await reader.cancel();
      throw new ApiError(413, "Body too large");
    }
    chunks.push(value);
  }
  try {
    return JSON.parse(await new Blob(chunks).text());
  } catch {
    throw new ApiError(400, "Invalid JSON");
  }
}
async function api(req, env, url) {
  const path = url.pathname,
    method = req.method,
    db = env.DB;
  if (
    method === "GET" &&
    ["/health", "/v1", "/v1/", "/v1/health"].includes(path)
  ) {
    await sql(db, "SELECT id FROM dreams LIMIT 1").first();
    return json({
      status: "healthy",
      database: "connected",
      message: "All systems operational",
    });
  }
  if (method === "GET" && path === "/v1/dream/list") {
    const offset = Number(url.searchParams.get("offset") ?? 0),
      limit = Number(url.searchParams.get("limit") ?? 20);
    if (
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      !Number.isInteger(limit) ||
      limit < 1 ||
      limit > 100
    )
      throw new ApiError(422, "Invalid pagination");
    const dreams = (
      await sql(
        db,
        "SELECT id,created_at FROM dreams ORDER BY created_at DESC,id LIMIT ? OFFSET ?",
        limit,
        offset,
      ).all()
    ).results;
    if (dreams.length) {
      const initial = (
        await sql(
          db,
          "SELECT dream_id,content FROM concepts WHERE parent1_id IS NULL AND parent2_id IS NULL AND dream_id IN (" +
            dreams.map(() => "?").join(",") +
            ") ORDER BY created_at,rowid",
          ...dreams.map((x) => x.id),
        ).all()
      ).results;
      for (const dream of dreams)
        dream.label =
          initial
            .filter((c) => c.dream_id === dream.id)
            .map((c) => c.content.trim().split(/\s+/)[0] || "Unknown")
            .join(" ") || "Unlabeled";
    }
    const count = await sql(db, "SELECT COUNT(*) AS n FROM dreams").first("n");
    return json({
      dreams,
      total_count: count,
      has_more: offset + limit < count,
    });
  }
  if (
    req.headers.get("sec-fetch-site") === "cross-site" ||
    (req.headers.has("origin") && req.headers.get("origin") !== url.origin)
  )
    throw new ApiError(403, "Cross-origin request");
  if (method === "GET" && path === "/v1/dream/new") {
    const lines = await generate(
      env,
      req,
      "Return exactly two unrelated imaginative concepts of 3 to 10 words each. One per line. No introduction, labels or explanations.",
      "Invent two new concepts.",
    );
    if (lines.length < 2)
      throw new ApiError(502, "Could not generate two concepts");
    return json({
      concepts: lines.slice(0, 2).map((content) => ({ content })),
    });
  }
  const ins = (id, content, p1, p2, dream) =>
    sql(
      db,
      "INSERT INTO concepts(id,content,parent1_id,parent2_id,dream_id) VALUES(?,?,?,?,?)",
      id,
      content,
      p1,
      p2,
      dream,
    );
  if (method === "POST" && path === "/v1/dream/start") {
    const input = await body(req);
    if (!concept(input?.concept_1) || !concept(input?.concept_2))
      throw new ApiError(
        422,
        "Provide two concepts of up to 240 characters each",
      );
    const a = input.concept_1.trim(),
      b = input.concept_2.trim(),
      merged = await combine(env, req, a, b);
    const [id, p, q, r] = Array.from({ length: 4 }, () => crypto.randomUUID());
    await db.batch([
      sql(db, "INSERT INTO dreams(id) VALUES(?)", id),
      ins(p, a, null, null, id),
      ins(q, b, null, null, id),
      ins(r, merged, p, q, id),
    ]);
    return json({ success: true, dream_id: id });
  }
  const match = path.match(/^\/v1\/dream\/([a-f\d-]{36})(\/continue)?$/i);
  if (
    match &&
    ((method === "GET" && !match[2]) || (method === "POST" && match[2]))
  ) {
    const id = match[1],
      dream = await sql(db, "SELECT * FROM dreams WHERE id=?", id).first();
    if (!dream) throw new ApiError(404, "Dream not found");
    if (!match[2])
      return json({
        dream,
        concepts: (
          await sql(
            db,
            "SELECT * FROM concepts WHERE dream_id=? ORDER BY created_at,rowid",
            id,
          ).all()
        ).results,
      });
    const pair = (
      await sql(
        db,
        "SELECT id,content FROM concepts WHERE dream_id=? ORDER BY random() LIMIT 2",
        id,
      ).all()
    ).results;
    if (pair.length < 2) throw new ApiError(400, "Insufficient concepts");
    const merged = await combine(
      env,
      req,
      pair[0].content.slice(0, 240),
      pair[1].content.slice(0, 240),
    );
    await ins(crypto.randomUUID(), merged, pair[0].id, pair[1].id, id).run();
    return json({ success: true });
  }
  throw new ApiError(404, "Unknown endpoint");
}
export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!/^\/v1(?:\/|$)/.test(url.pathname) && url.pathname !== "/health")
      return env.ASSETS.fetch(req);
    try {
      return await api(req, env, url);
    } catch (e) {
      if (!(e instanceof ApiError)) console.error("API failure", e.name);
      return json(
        {
          detail:
            e instanceof ApiError
              ? e.message
              : "Service temporarily unavailable",
        },
        e instanceof ApiError ? e.status : 503,
      );
    }
  },
};
