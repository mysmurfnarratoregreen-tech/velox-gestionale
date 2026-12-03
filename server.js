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
}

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
