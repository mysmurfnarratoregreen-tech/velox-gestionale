const express = require("express");
const { Pool } = require("pg");
const crypto = require("crypto");

const app = express();
const PORT = process.env.PORT || 10000;
const ADMIN_KEY = process.env.ADMIN_KEY;
const DATABASE_URL = process.env.DATABASE_URL;

if (!DATABASE_URL) throw new Error("DATABASE_URL non configurata");
if (!ADMIN_KEY) throw new Error("ADMIN_KEY non configurata");

const pool = new Pool({
  connectionString: DATABASE_URL,
  ssl: process.env.NODE_ENV === "production" ? { rejectUnauthorized: false } : false
});

app.use(express.json({ limit: "30kb" }));
app.use(express.static("public", { extensions: ["html"] }));

async function initDb() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS steward_responses (
      id BIGSERIAL PRIMARY KEY,
      token_hash TEXT NOT NULL UNIQUE,
      event_id TEXT,
      event_name TEXT NOT NULL,
      venue TEXT,
      address TEXT,
      event_date TEXT,
      event_time TEXT,
      steward_id TEXT,
      steward_name TEXT NOT NULL,
      answer TEXT NOT NULL CHECK (answer IN ('SI','NO')),
      answered_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS short_links (
      code TEXT PRIMARY KEY,
      payload JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
  await pool.query(`
    CREATE TABLE IF NOT EXISTS group_invites (
      code TEXT PRIMARY KEY,
      payload JSONB NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `);
}


app.post("/api/short-links", async (req, res) => {
  try {
    const payload = req.body || {};
    if (!payload.token || !payload.eventName || !payload.stewardName) {
      return res.status(400).json({ error: "Dati del collegamento incompleti" });
    }
    const code = crypto.randomBytes(4).toString("base64url");
    await pool.query("INSERT INTO short_links (code, payload) VALUES ($1, $2)", [code, payload]);
    return res.status(201).json({ url: `${req.protocol}://${req.get("host")}/r/${code}`, code });
  } catch (err) {
    console.error("Errore creazione link breve:", err);
    return res.status(500).json({ error: "Impossibile creare il link breve" });
  }
});

app.post("/api/group-links", async (req, res) => {
  try {
    const p = req.body || {};
    if (!p.eventName || !Array.isArray(p.stewards) || !p.stewards.length) return res.status(400).json({ error: "Evento o elenco steward non valido" });
    const roster = p.stewards.filter(s => s && s.id && s.name && String(s.phone || "").replace(/\D/g, "").length >= 4)
      .map(s => ({ id: String(s.id).slice(0,120), name: String(s.name).slice(0,200),
        phoneSuffix: crypto.createHash("sha256").update(String(s.phone).replace(/\D/g, "").slice(-4)).digest("hex") }));
    if (!roster.length || roster.length !== p.stewards.length) return res.status(400).json({ error: "Ogni steward deve avere nome e telefono valido" });
    const code = crypto.randomBytes(12).toString("base64url");
    const payload = { eventId: String(p.eventId || "").slice(0,120), eventName: String(p.eventName).slice(0,250),
      venue: String(p.venue || "").slice(0,250), address: String(p.address || "").slice(0,500),
      date: String(p.date || "").slice(0,80), time: String(p.time || "").slice(0,80), stewards: roster };
    await pool.query("INSERT INTO group_invites (code, payload) VALUES ($1, $2)", [code, payload]);
    res.status(201).json({ url: `${req.protocol}://${req.get("host")}/r/${code}` });
  } catch (err) { console.error("Errore creazione convocazione multipla:", err); res.status(500).json({ error: "Impossibile creare il link unico" }); }
});

app.post("/api/group-responses", async (req, res) => {
  try {
    const p = req.body || {};
    if (!p.code || !p.stewardId || !/^\d{4}$/.test(String(p.last4 || "")) || !["SI","NO"].includes(p.answer)) return res.status(400).json({ error: "Completa nome, ultime 4 cifre e risposta" });
    const invite = await pool.query("SELECT payload FROM group_invites WHERE code = $1", [p.code]);
    if (!invite.rowCount) return res.status(404).json({ error: "Convocazione non trovata" });
    const data = invite.rows[0].payload;
    const steward = (data.stewards || []).find(s => s.id === String(p.stewardId));
    if (!steward) return res.status(403).json({ error: "Nominativo non presente tra i convocati" });
    const suffixHash = crypto.createHash("sha256").update(String(p.last4)).digest("hex");
    const expected = Buffer.from(steward.phoneSuffix, "hex"), supplied = Buffer.from(suffixHash, "hex");
    if (expected.length !== supplied.length || !crypto.timingSafeEqual(expected, supplied)) return res.status(403).json({ error: "Le ultime 4 cifre del telefono non corrispondono" });
    const tokenHash = crypto.createHash("sha256").update(`${p.code}:${steward.id}`).digest("hex");
    const result = await pool.query(`INSERT INTO steward_responses
      (token_hash,event_id,event_name,venue,address,event_date,event_time,steward_id,steward_name,answer)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) ON CONFLICT (token_hash) DO NOTHING RETURNING id`,
      [tokenHash,data.eventId||null,data.eventName,data.venue,data.address,data.date,data.time,steward.id,steward.name,p.answer]);
    if (!result.rowCount) return res.status(409).json({ error: "Hai già inviato una risposta per questo evento" });
    res.status(201).json({ ok: true });
  } catch (err) { console.error("Errore risposta convocazione multipla:", err); res.status(500).json({ error: "Errore durante il salvataggio della risposta" }); }
});

app.get("/r/:code", async (req, res) => {
  try {
    const group = await pool.query("SELECT payload FROM group_invites WHERE code = $1", [req.params.code]);
    let payload;
    if (group.rowCount) {
      const p = group.rows[0].payload;
      payload = { group:true, code:req.params.code, eventId:p.eventId, eventName:p.eventName, venue:p.venue,
        address:p.address, date:p.date, time:p.time, stewards:(p.stewards||[]).map(s=>({id:s.id,name:s.name})) };
    } else {
      const result = await pool.query("SELECT payload FROM short_links WHERE code = $1", [req.params.code]);
      if (!result.rowCount) return res.status(404).send("Collegamento VELOX non trovato o non valido.");
      payload = result.rows[0].payload;
    }
    const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
    return res.redirect(302, `/#risposta=${encodeURIComponent(encoded)}`);
  } catch (err) { console.error("Errore apertura link breve:", err); res.status(500).send("Errore durante l'apertura del collegamento VELOX."); }
});

app.get("/health", (_req, res) => res.json({ ok: true, service: "VELOX" }));

app.post("/api/responses", async (req, res) => {
  try {
    const p = req.body || {};
    const required = ["token", "eventName", "stewardName", "answer"];
    if (required.some(k => typeof p[k] !== "string" || !p[k].trim())) {
      return res.status(400).json({ error: "Dati della risposta incompleti" });
    }
    if (!["SI", "NO"].includes(p.answer)) {
      return res.status(400).json({ error: "Risposta non valida" });
    }
    if (p.token.length < 12 || p.token.length > 200) {
      return res.status(400).json({ error: "Token non valido" });
    }

    const tokenHash = crypto.createHash("sha256").update(p.token).digest("hex");
    const result = await pool.query(
      `INSERT INTO steward_responses
       (token_hash,event_id,event_name,venue,address,event_date,event_time,steward_id,steward_name,answer)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
       ON CONFLICT (token_hash) DO NOTHING
       RETURNING id`,
      [tokenHash, p.eventId || null, p.eventName.slice(0,250),
       (p.venue || "").slice(0,250), (p.address || "").slice(0,500),
       (p.date || "").slice(0,80), (p.time || "").slice(0,80),
       p.stewardId || null, p.stewardName.slice(0,200), p.answer]
    );

    if (!result.rowCount) return res.status(409).json({ error: "Questo link ha già registrato una risposta" });
    return res.status(201).json({ ok: true, message: "Risposta ricevuta da VELOX" });
  } catch (err) {
    console.error("Errore salvataggio risposta:", err);
    return res.status(500).json({ error: "Errore durante il salvataggio" });
  }
});

app.get("/api/responses", async (req, res) => {
  const supplied = req.get("X-Admin-Key") || "";
  const a = Buffer.from(supplied);
  const b = Buffer.from(ADMIN_KEY);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(401).json({ error: "Chiave amministratore non valida" });
  }
  try {
    const result = await pool.query(
      `SELECT event_id, event_name, venue, event_date, event_time, steward_id, steward_name, answer, answered_at
       FROM steward_responses ORDER BY answered_at DESC LIMIT 500`
    );
    res.json(result.rows);
  } catch (err) {
    console.error("Errore lettura risposte:", err);
    res.status(500).json({ error: "Errore durante il recupero delle risposte" });
  }
});

initDb().then(() => {
  app.listen(PORT, "0.0.0.0", () => console.log(`VELOX online sulla porta ${PORT}`));
}).catch(err => {
  console.error("Impossibile inizializzare il database:", err);
  process.exit(1);
});
