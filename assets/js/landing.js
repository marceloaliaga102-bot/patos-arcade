import { CONFIG, hasBackend } from "./config.js";
import { getClient } from "./supabase.js";
import { getSession, setSession, makeGuest, makeUser, clearSession, cleanName } from "./auth.js";
import { logVisit } from "./db.js";

const $ = (sel) => document.querySelector(sel);

const ui = {
  backendPill: $("#backend-pill"),
  authView: $("#auth-view"),
  continueView: $("#continue-view"),
  continueName: $("#continue-name"),
  continueSub: $("#continue-sub"),
  continueAvatar: $("#continue-avatar"),
  continueKind: $("#continue-kind"),
  error: $("#auth-error"),
  tabs: document.querySelectorAll(".tab"),
  forms: {
    guest: $("#form-guest"),
    login: $("#form-login"),
    signup: $("#form-signup"),
  },
};

const ADJ = ["Pato", "Veloz", "Bravo", "Furtivo", "Salvaje", "Trueno", "Dorado", "Sombrío"];
const NOUN = ["Asesino", "Cazador", "Francotirador", "Novato", "Implacable", "Nocturno", "Salvaje"];

function randomName() {
  const a = ADJ[Math.floor(Math.random() * ADJ.length)];
  const n = NOUN[Math.floor(Math.random() * NOUN.length)];
  return `${a}${n}${Math.floor(Math.random() * 90 + 10)}`;
}

function setError(message) {
  ui.error.textContent = message || "";
}

function busy(form, isBusy) {
  const btn = form.querySelector("button[type=submit]");
  if (!btn) return;
  btn.disabled = isBusy;
  if (isBusy) {
    btn.dataset.label = btn.textContent;
    btn.textContent = "Un momento…";
  } else if (btn.dataset.label) {
    btn.textContent = btn.dataset.label;
  }
}

/* --- modo local: cuentas de prueba en este navegador ---------------------- */

async function hash(text) {
  const data = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function localAccounts() {
  try {
    return JSON.parse(localStorage.getItem("patos.localAccounts") || "[]");
  } catch {
    return [];
  }
}

/* --- pestañas ------------------------------------------------------------ */

function selectTab(name) {
  ui.tabs.forEach((tab) => {
    tab.setAttribute("aria-selected", String(tab.dataset.tab === name));
  });
  Object.entries(ui.forms).forEach(([key, form]) => {
    form.hidden = key !== name;
  });
  setError("");
}

ui.tabs.forEach((tab) => {
  tab.addEventListener("click", () => selectTab(tab.dataset.tab));
});

/* --- sesión existente ---------------------------------------------------- */

function renderSession() {
  const session = getSession();
  if (!session) {
    ui.authView.hidden = false;
    ui.continueView.hidden = true;
    return;
  }
  ui.authView.hidden = true;
  ui.continueView.hidden = false;
  ui.continueName.textContent = session.nickname;
  ui.continueSub.textContent = session.kind === "guest" ? "Invitado · sin cuenta" : session.email || "Cuenta";
  ui.continueAvatar.textContent = session.nickname.slice(0, 1).toUpperCase();
  ui.continueKind.textContent = session.kind === "guest" ? "invitado" : "cuenta";
}

$("#switch-player").addEventListener("click", () => {
  clearSession();
  renderSession();
  selectTab("guest");
});

/* --- invitado ------------------------------------------------------------ */

ui.forms.guest.addEventListener("submit", (event) => {
  event.preventDefault();
  const name = cleanName($("#guest-name").value);
  makeGuest(name);
  location.href = "./juego.html";
});

$("#quick-play").addEventListener("click", (event) => {
  event.preventDefault();
  if (!getSession()) makeGuest(randomName());
  location.href = "./juego.html";
});

/* --- cuenta -------------------------------------------------------------- */

ui.forms.login.addEventListener("submit", async (event) => {
  event.preventDefault();
  setError("");

  const email = $("#login-email").value.trim();
  const password = $("#login-pass").value;

  if (!email || !password) {
    setError("Escribe tu correo y contraseña.");
    return;
  }

  if (!hasBackend()) {
    const account = localAccounts().find((a) => a.email === email.toLowerCase());
    if (!account || account.hash !== (await hash(password))) {
      setError("Esa cuenta no existe en este navegador. Créala primero.");
      return;
    }
    makeUser({ nickname: account.nickname, email: account.email, userId: null });
    location.href = "./juego.html";
    return;
  }

  busy(ui.forms.login, true);
  try {
    const client = await getClient();
    if (!client) throw new Error("No se pudo conectar con la base de datos.");
    const { data, error } = await client.auth.signInWithPassword({ email, password });
    if (error) throw error;
    const meta = data.user && data.user.user_metadata ? data.user.user_metadata : {};
    makeUser({
      nickname: meta.nickname || email.split("@")[0],
      email,
      userId: data.user.id,
    });
    location.href = "./juego.html";
  } catch (err) {
    setError(traducirError(err));
  } finally {
    busy(ui.forms.login, false);
  }
});

ui.forms.signup.addEventListener("submit", async (event) => {
  event.preventDefault();
  setError("");

  const nickname = cleanName($("#signup-name").value);
  const email = $("#signup-email").value.trim();
  const password = $("#signup-pass").value;

  if (!nickname || !email || password.length < 6) {
    setError("Completa los tres campos. La contraseña necesita 6 caracteres o más.");
    return;
  }

  if (!hasBackend()) {
    const accounts = localAccounts();
    if (accounts.some((a) => a.email === email.toLowerCase())) {
      setError("Ya existe una cuenta con ese correo en este navegador.");
      return;
    }
    accounts.push({ email: email.toLowerCase(), nickname, hash: await hash(password) });
    localStorage.setItem("patos.localAccounts", JSON.stringify(accounts));
    makeUser({ nickname, email, userId: null });
    location.href = "./juego.html";
    return;
  }

  busy(ui.forms.signup, true);
  try {
    const client = await getClient();
    if (!client) throw new Error("No se pudo conectar con la base de datos.");
    const { data, error } = await client.auth.signUp({
      email,
      password,
      options: { data: { nickname } },
    });
    if (error) throw error;

    if (!data.session) {
      setError("Cuenta creada. Revisa tu correo para confirmarla y luego inicia sesión.");
      return;
    }

    makeUser({ nickname, email, userId: data.user.id });
    location.href = "./juego.html";
  } catch (err) {
    setError(traducirError(err));
  } finally {
    busy(ui.forms.signup, false);
  }
});

function traducirError(err) {
  const msg = String((err && err.message) || err || "");
  if (/Invalid login credentials/i.test(msg)) return "Correo o contraseña incorrectos.";
  if (/Email not confirmed/i.test(msg)) return "Confirma tu correo antes de entrar.";
  if (/already registered|User already registered/i.test(msg)) return "Ese correo ya tiene cuenta. Inicia sesión.";
  if (/Password should be at least/i.test(msg)) return "La contraseña es demasiado corta.";
  if (/Unable to validate email/i.test(msg)) return "El correo no parece válido.";
  if (/rate limit|too many/i.test(msg)) return "Demasiados intentos. Espera un minuto.";
  return msg || "Algo falló. Inténtalo otra vez.";
}

/* --- arranque ------------------------------------------------------------ */

async function init() {
  $("#year").textContent = String(new Date().getFullYear());
  renderSession();

  const online = hasBackend();
  ui.backendPill.textContent = online ? "Conectado" : "Modo local";
  ui.backendPill.classList.add(online ? "is-online" : "is-local");

  const topbar = $("#topbar");
  const onScroll = () => topbar.classList.toggle("is-scrolled", window.scrollY > 8);
  window.addEventListener("scroll", onScroll, { passive: true });
  onScroll();

  const dialog = $("#privacy");
  $("#open-privacy").addEventListener("click", (event) => {
    event.preventDefault();
    if (typeof dialog.showModal === "function") dialog.showModal();
  });
  $("#close-privacy").addEventListener("click", () => dialog.close());

  await logVisit(getSession());
}

init();
