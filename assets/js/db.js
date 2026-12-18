/* Capa de datos. Usa Supabase si hay credenciales; si no, localStorage. */

import { CONFIG, hasBackend } from "./config.js";
import { getClient } from "./supabase.js";
import { getVisitorInfo } from "./ip.js";

const LOCAL_VISITS = "patos.visits";
const LOCAL_SCORES = "patos.scores";

function readLocal(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function writeLocal(key, rows) {
  try {
    localStorage.setItem(key, JSON.stringify(rows.slice(-1500)));
  } catch {
    /* cuota llena: se ignora */
  }
}

const visitKey = () => `patos.logged:${location.pathname}`;

/* --------------------------------------------------------------------------
   Visitas
   -------------------------------------------------------------------------- */

export async function logVisit(session) {
  if (sessionStorage.getItem(visitKey())) return null;

  const info = await getVisitorInfo();
  const row = {
    ...info,
    nickname: session ? session.nickname : null,
    user_id: session && session.userId ? session.userId : null,
    is_guest: !session || session.kind === "guest",
    created_at: new Date().toISOString(),
  };

  sessionStorage.setItem(visitKey(), "1");

  if (hasBackend()) {
    const client = await getClient();
    if (client) {
      const { error } = await client.from("visits").insert(row);
      if (error) console.warn("[patos] visita no registrada:", error.message);
      return row;
    }
  }

  const rows = readLocal(LOCAL_VISITS);
  rows.push({ ...row, id: Date.now() + Math.random() });
  writeLocal(LOCAL_VISITS, rows);
  return row;
}

export async function fetchVisits(limit = 1000) {
  if (hasBackend()) {
    const client = await getClient();
    if (!client) return readLocal(LOCAL_VISITS).slice(-limit).reverse();
    const { data, error } = await client
      .from("visits")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(limit);
    if (error) throw error;
    return data || [];
  }
  return readLocal(LOCAL_VISITS).slice(-limit).reverse();
}

/* --------------------------------------------------------------------------
   Puntajes
   -------------------------------------------------------------------------- */

export async function saveScore(payload) {
  const row = {
    nickname: payload.nickname,
    score: payload.score,
    hits: payload.hits,
    shots: payload.shots,
    accuracy: payload.accuracy,
    level: payload.level,
    user_id: payload.userId || null,
    is_guest: payload.isGuest !== false,
    created_at: new Date().toISOString(),
  };

  if (hasBackend()) {
    const client = await getClient();
    if (client) {
      const { error } = await client.from("scores").insert(row);
      if (error) throw error;
      return row;
    }
  }

  const rows = readLocal(LOCAL_SCORES);
  rows.push({ ...row, id: Date.now() });
  writeLocal(LOCAL_SCORES, rows);
  return row;
}

export async function fetchTopScores(limit = CONFIG.LEADERBOARD_SIZE) {
  if (hasBackend()) {
    const client = await getClient();
    if (!client) return localTop(limit);
    const { data, error } = await client
      .from("scores")
      .select("nickname,score,hits,accuracy,level,is_guest,created_at")
      .order("score", { ascending: false })
      .limit(limit);
    if (error) throw error;
    return data || [];
  }
  return localTop(limit);
}

function localTop(limit) {
  return readLocal(LOCAL_SCORES)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}

export async function fetchPlayerStats(nickname) {
  const rows = await fetchTopScores(500);
  const mine = rows.filter((r) => r.nickname === nickname);
  if (!mine.length) return { best: 0, rounds: 0 };
  return { best: mine[0].score, rounds: mine.length };
}
