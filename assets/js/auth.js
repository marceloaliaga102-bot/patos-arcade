/* Sesión local del jugador: invitado o cuenta. */

const KEY = "patos.session";

export function getSession() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const s = JSON.parse(raw);
    if (!s || !s.nickname) return null;
    return s;
  } catch {
    return null;
  }
}

export function setSession(session) {
  localStorage.setItem(KEY, JSON.stringify({ ...session, since: Date.now() }));
  return session;
}

export function clearSession() {
  localStorage.removeItem(KEY);
}

export function makeGuest(nickname) {
  return setSession({
    kind: "guest",
    nickname: cleanName(nickname),
    userId: null,
    email: null,
  });
}

export function makeUser({ nickname, email, userId }) {
  return setSession({
    kind: "user",
    nickname: cleanName(nickname),
    userId: userId || null,
    email: email || null,
  });
}

export function cleanName(value) {
  const name = String(value || "")
    .replace(/[^\p{L}\p{N} _.\-]/gu, "")
    .trim()
    .slice(0, 18);
  return name || "Anónimo";
}

export function requireSession() {
  const s = getSession();
  if (!s) {
    location.replace("./index.html");
    return null;
  }
  return s;
}

/* Récord personal guardado en este navegador. */
export function getBest() {
  const n = Number(localStorage.getItem("patos.best") || 0);
  return Number.isFinite(n) ? n : 0;
}

export function setBest(score) {
  if (score > getBest()) localStorage.setItem("patos.best", String(score));
}
