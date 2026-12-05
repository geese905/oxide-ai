import express from "express";
import dotenv from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";


const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Load .env relative to this project, not whichever folder PowerShell happens to be in.
const envResult = dotenv.config({ path: path.join(__dirname, ".env") });
if (envResult.error && envResult.error.code !== "ENOENT") {
  console.error("Could not read the .env file:", envResult.error.message);
}

const { attachMessaging } = await import("./messaging-server.js");
const { attachMultiplayer } = await import("./multiplayer-server.js");

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const MODEL = process.env.GROQ_MODEL?.trim() || "openai/gpt-oss-120b";
const GROQ_BASE = "https://api.groq.com/openai/v1";

app.disable("x-powered-by");
app.use(express.json({ limit: "1mb" }));
app.use(express.static(path.join(__dirname, "public"), { extensions: ["html"] }));
// Basic per-IP throttle for API routes.
const requests = new Map();
app.use("/api/", (req, res, next) => {
  const key = req.ip || req.socket.remoteAddress || "unknown";
  const now = Date.now();
  const entry = requests.get(key) || { count: 0, start: now };
  if (now - entry.start > 60_000) { entry.count = 0; entry.start = now; }
  entry.count += 1;
  requests.set(key, entry);
  if (entry.count > 30) return res.status(429).json({ error: "Too many requests. Wait one minute and try again." });
  next();
});

const messagingReady = attachMessaging(app);
const multiplayerReady = attachMultiplayer(app);

// Check that the key is not just present, but accepted by Groq.
app.get("/api/status", async (_req, res) => {
  const apiKey = process.env.GROQ_API_KEY?.trim();
  if (!apiKey) return res.json({ configured: false, connected: false, model: MODEL, message: "API key missing. Add GROQ_API_KEY to the .env file beside server.js, then restart OXIDE." });
  try {
    const check = await fetch(`${GROQ_BASE}/models`, {
      headers: { Authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(10000)
    });
    if (check.ok) return res.json({ configured: true, connected: true, model: MODEL, message: "Connected to Groq" });
    const payload = await check.json().catch(() => ({}));
    const message = payload?.error?.message || `Groq rejected the API key (HTTP ${check.status}).`;
    return res.status(200).json({ configured: true, connected: false, model: MODEL, message });
  } catch (error) {
    const message = error.name === "TimeoutError" ? "Connection to Groq timed out. Check your internet connection." : "Could not reach Groq. Check your internet connection or firewall.";
    return res.status(200).json({ configured: true, connected: false, model: MODEL, message });
  }
});

app.post("/api/chat", async (req, res) => {
  try {
    const apiKey = process.env.GROQ_API_KEY?.trim();
    if (!apiKey) return res.status(503).json({ error: "Groq API key is missing. Put GROQ_API_KEY=gsk_... in the .env file beside server.js, save it, and restart the server." });

    const { messages, model, instructions } = req.body || {};
    if (!Array.isArray(messages) || messages.length === 0) return res.status(400).json({ error: "Please send at least one message." });

    const safeMessages = [];
    if (typeof instructions === "string" && instructions.trim()) safeMessages.push({ role: "system", content: instructions.slice(0, 4000) });
    for (const item of messages.slice(-40)) {
      if (!item || !["user", "assistant"].includes(item.role) || typeof item.content !== "string") continue;
      safeMessages.push({ role: item.role, content: item.content.slice(0, 12000) });
    }
    if (!safeMessages.some(message => message.role === "user")) return res.status(400).json({ error: "The conversation needs a user message." });

    const chosenModel = typeof model === "string" && /^[\w./:-]{2,100}$/.test(model) ? model : MODEL;
    const upstream = await fetch(`${GROQ_BASE}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: chosenModel, messages: safeMessages, temperature: 0.7, max_completion_tokens: 2048 }),
      signal: AbortSignal.timeout(60000)
    });
    const data = await upstream.json().catch(() => ({}));
    if (!upstream.ok) {
      const message = data?.error?.message || `Groq returned HTTP ${upstream.status}.`;
      return res.status(upstream.status).json({ error: message });
    }
    const answer = data?.choices?.[0]?.message?.content;
    if (typeof answer !== "string" || !answer.trim()) return res.status(502).json({ error: "Groq returned an empty response. Try again." });
    res.json({ reply: answer, model: data.model || chosenModel });
  } catch (error) {
    console.error("Chat request failed:", error.message);
    const timeout = error.name === "TimeoutError" || error.name === "AbortError";
    res.status(timeout ? 504 : 502).json({ error: timeout ? "Groq took too long to respond. Try again." : "The server could not reach Groq. Check the server connection and try again." });
  }
});

// Keep API failures in a predictable JSON shape for the website UI.
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  console.error("Request failed:", error.message);
  const status = Number.isInteger(error.status) && error.status >= 400 && error.status < 600 ? error.status : 500;
  res.status(status).json({ error: status === 500 ? "The server hit an unexpected error. Please try again." : error.message });
});

app.get("/health", (_req, res) => res.json({ ok: true }));
Promise.all([messagingReady, multiplayerReady]).then(() => {
  app.listen(PORT, "0.0.0.0", () => {
    console.log(`OXIDE is running on http://localhost:${PORT}`);
    if (!process.env.GROQ_API_KEY?.trim()) console.log("GROQ_API_KEY is missing. Create .env beside server.js and restart OXIDE.");
    if (!process.env.DATABASE_URL) console.log("Messaging is waiting for DATABASE_URL.");
  });
}).catch(error => { console.error("OXIDE could not start:", error.message); process.exit(1); });
