import { CONFIG, hasBackend } from "./config.js";
import { getClient } from "./supabase.js";
import { fetchVisits, fetchTopScores } from "./db.js";
import { describeDevice } from "./ip.js";

const $ = (sel) => document.querySelector(sel);

const els = {
  gate: $("#gate"),
  gateForm: $("#gate-form"),
  gateEmail: $("#admin-email"),
  gatePass: $("#admin-pass"),
  gateError: $("#gate-error"),
  gateSubmit: $("#gate-submit"),
  gateHint: $("#gate-hint"),
  panel: $("#panel"),
  backendPill: $("#backend-pill"),
  localNote: $("#local-note"),
  refreshBtn: $("#refresh-btn"),
  exportBtn: $("#export-btn"),
  logoutBtn: $("#logout-btn"),
  search: $("#search"),
  kindFilter: $("#kind-filter"),
  autoBtn: $("#auto-btn"),
  visitsBody: $("#visits-body"),
  tableInfo: $("#table-info"),
  prevBtn: $("#prev-btn"),
  nextBtn: $("#next-btn"),
  scoresBody: $("#scores-body"),
  scoresCount: $("#scores-count"),
  chart: $("#chart"),
  chartTotal: $("#chart-total"),
  statTotal: $("#stat-total"),
  statTotalSub: $("#stat-total-sub"),
  statIps: $("#stat-ips"),
  statToday: $("#stat-today"),
  statAccounts: $("#stat-accounts"),
  statAccountsSub: $("#stat-accounts-sub"),
};

const LOCAL_ADMIN_KEY = "patos.admin.local";
const PAGE_SIZE = 25;

const state = {
  mode: "local",
  client: null,
  visits: [],
  scores: [],
  filtered: [],
  page: 1,
  search: "",
  kind: "all",
  timer: null,
  loading: false,
};

/* --------------------------------------------------------------------------
   Utilidades
   -------------------------------------------------------------------------- */

function esc(value) {
  return String(value ?? "").replace(/[&<>"']/g, (ch) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  })[ch]);
}

function dayKey(date) {
  const d = new Date(date);
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${d.getFullYear()}-${m}-${day}`;
}

function fmtDate(iso) {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("es", {
    day: "2-digit",
    month: "2-digit",
    year: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

function flag(code) {
  if (!code || String(code).length !== 2) return "";
  return String(code)
    .toUpperCase()
    .replace(/./g, (ch) => String.fromCodePoint(127397 + ch.charCodeAt(0)));
}

function translateAuthError(err) {
  const msg = String((err && err.message) || err || "");
  if (/Invalid login credentials/i.test(msg)) return "Correo o contraseña incorrectos.";
  if (/Email not confirmed/i.test(msg)) return "La cuenta aún no confirma su correo.";
  if (/rate limit|too many/i.test(msg)) return "Demasiados intentos. Espera un momento.";
  return msg || "No se pudo iniciar sesión.";
}

function setGateError(message) {
  els.gateError.textContent = message || "";
}

/* --------------------------------------------------------------------------
   Sesión de administrador
   -------------------------------------------------------------------------- */

async function checkAdmin() {
  if (!state.client) return false;
  try {
    const { data, error } = await state.client.rpc("am_i_admin");
    if (error) {
      console.warn("[patos] am_i_admin:", error.message);
      return false;
    }
    return data === true;
  } catch (err) {
    console.warn(err);
    return false;
  }
}

function showGate(message) {
  els.panel.hidden = true;
  els.gate.hidden = false;
  if (message) setGateError(message);
  stopAuto();
}

function showPanel() {
  els.gate.hidden = true;
  els.panel.hidden = false;
  els.localNote.hidden = state.mode !== "local";
  loadData();
}

async function doLogout() {
  stopAuto();
  if (state.mode === "supabase" && state.client) {
    try {
      await state.client.auth.signOut();
    } catch {
      /* se ignora */
    }
  } else {
    sessionStorage.removeItem(LOCAL_ADMIN_KEY);
  }
  state.visits = [];
  state.scores = [];
  state.filtered = [];
  els.gatePass.value = "";
  showGate();
  setGateError("");
}

els.gateForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  setGateError("");

  const email = els.gateEmail.value.trim().toLowerCase();
  const password = els.gatePass.value;

  if (!email || !password) {
    setGateError("Escribe correo y contraseña.");
    return;
  }

  if (state.mode === "local") {
    const demo = CONFIG.DEMO_ADMIN;
    if (email === demo.email.toLowerCase() && password === demo.password) {
      sessionStorage.setItem(LOCAL_ADMIN_KEY, "1");
      showPanel();
    } else {
      setGateError("Correo o contraseña incorrectos.");
    }
    return;
  }

  els.gateSubmit.disabled = true;
  els.gateSubmit.textContent = "Comprobando…";
  try {
    const { error } = await state.client.auth.signInWithPassword({ email, password });
    if (error) throw error;

    const admin = await checkAdmin();
    if (!admin) {
      await state.client.auth.signOut();
      setGateError("Esa cuenta no tiene permisos de administrador.");
      return;
    }
    els.gatePass.value = "";
    showPanel();
  } catch (err) {
    setGateError(translateAuthError(err));
  } finally {
    els.gateSubmit.disabled = false;
    els.gateSubmit.textContent = "Entrar al panel";
  }
});

els.logoutBtn.addEventListener("click", doLogout);

/* --------------------------------------------------------------------------
   Datos
   -------------------------------------------------------------------------- */

async function loadData() {
  if (state.loading) return;
  state.loading = true;
  els.refreshBtn.disabled = true;

  try {
    const [visits, scores] = await Promise.all([fetchVisits(2000), fetchTopScores(50)]);
    state.visits = Array.isArray(visits) ? visits : [];
    state.scores = Array.isArray(scores) ? scores : [];
    render();
  } catch (err) {
    console.error("[patos] error al cargar datos:", err);
    const message = String((err && err.message) || err || "Error desconocido");
    state.visits = [];
    state.scores = [];
    render();
    els.visitsBody.innerHTML = `<tr><td colspan="10" class="empty">No se pudieron cargar las visitas.<br><span class="mono" style="font-size:12px">${esc(message)}</span></td></tr>`;
  } finally {
    state.loading = false;
    els.refreshBtn.disabled = false;
  }
}

function render() {
  renderStats();
  renderChart();
  applyFilters();
  renderScores();
}

function renderStats() {
  const visits = state.visits;
  const uniqueIps = new Set(visits.map((v) => v.ip).filter(Boolean));
  const today = dayKey(new Date());
  const todayCount = visits.filter((v) => v.created_at && dayKey(v.created_at) === today).length;
  const accounts = visits.filter((v) => !v.is_guest).length;
  const guests = visits.length - accounts;

  els.statTotal.textContent = String(visits.length);
  els.statTotalSub.textContent = visits.length >= 2000 ? "últimas 2000 visitas" : "registradas";
  els.statIps.textContent = String(uniqueIps.size);
  els.statToday.textContent = String(todayCount);
  els.statAccounts.textContent = String(accounts);
  els.statAccountsSub.textContent = `${guests} invitados`;
}

function renderChart() {
  const days = [];
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  for (let i = 13; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(today.getDate() - i);
    days.push({
      key: dayKey(d),
      label: `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}`,
      count: 0,
    });
  }

  const byDay = new Map(days.map((d) => [d.key, d]));
  for (const visit of state.visits) {
    if (!visit.created_at) continue;
    const bucket = byDay.get(dayKey(visit.created_at));
    if (bucket) bucket.count += 1;
  }

  const max = Math.max(1, ...days.map((d) => d.count));
  const total = days.reduce((sum, d) => sum + d.count, 0);

  els.chartTotal.textContent = `${total} ${total === 1 ? "visita" : "visitas"}`;
  els.chart.innerHTML = days
    .map((d) => {
      const height = d.count === 0 ? 3 : Math.max(6, Math.round((d.count / max) * 82));
      return `<div class="bar-col" title="${esc(d.label)}: ${d.count} ${d.count === 1 ? "visita" : "visitas"}">
        <div class="bar" style="height:${height}px"></div>
        <span>${esc(d.label.slice(0, 2))}</span>
      </div>`;
    })
    .join("");
}

/* --------------------------------------------------------------------------
   Tabla de visitas
   -------------------------------------------------------------------------- */

function applyFilters() {
  const query = state.search.trim().toLowerCase();
  const kind = state.kind;

  state.filtered = state.visits.filter((v) => {
    if (kind === "account" && v.is_guest) return false;
    if (kind === "guest" && !v.is_guest) return false;
    if (!query) return true;
    const haystack = [v.ip, v.city, v.country, v.region, v.nickname, v.isp, v.user_agent, v.page, v.referrer]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    return haystack.includes(query);
  });

  const pages = Math.max(1, Math.ceil(state.filtered.length / PAGE_SIZE));
  if (state.page > pages) state.page = pages;
  if (state.page < 1) state.page = 1;

  renderTable();
}

function renderTable() {
  const total = state.filtered.length;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const start = (state.page - 1) * PAGE_SIZE;
  const rows = state.filtered.slice(start, start + PAGE_SIZE);

  if (!rows.length) {
    els.visitsBody.innerHTML = `<tr><td colspan="10" class="empty">${
      state.visits.length ? "Ninguna visita coincide con el filtro." : "Todavía no hay visitas registradas."
    }</td></tr>`;
  } else {
    els.visitsBody.innerHTML = rows
      .map((v) => {
        const device = describeDevice(v.user_agent || "");
        const ip = v.ip || "";
        const location = [v.city, v.country].filter(Boolean).join(", ");
        return `<tr>
          <td class="mono">${esc(fmtDate(v.created_at))}</td>
          <td><span class="ip-cell" data-ip="${esc(ip)}" title="Clic para copiar">${esc(ip || "—")}</span></td>
          <td>${flag(v.country_code)} ${esc(location || "—")}</td>
          <td class="wrap" title="${esc(v.isp || "")}">${esc(v.isp || "—")}</td>
          <td>${esc(v.nickname || "—")}</td>
          <td><span class="tag ${v.is_guest ? "guest" : "user"}">${v.is_guest ? "Invitado" : "Cuenta"}</span></td>
          <td class="mono">${esc(v.page || "—")}</td>
          <td title="${esc(v.user_agent || "")}">${esc(`${device.browser} · ${device.os}${device.mobile ? " · móvil" : ""}`)}</td>
          <td class="mono">${esc(v.screen || "—")}</td>
          <td class="wrap" title="${esc(v.referrer || "")}">${esc(v.referrer || "—")}</td>
        </tr>`;
      })
      .join("");
  }

  els.tableInfo.textContent = total
    ? `Mostrando ${start + 1}–${Math.min(start + PAGE_SIZE, total)} de ${total} ${total === 1 ? "visita" : "visitas"}`
    : "Sin resultados";
  els.prevBtn.disabled = state.page <= 1;
  els.nextBtn.disabled = state.page >= pages;
}

els.prevBtn.addEventListener("click", () => {
  if (state.page > 1) {
    state.page -= 1;
    renderTable();
  }
});

els.nextBtn.addEventListener("click", () => {
  const pages = Math.max(1, Math.ceil(state.filtered.length / PAGE_SIZE));
  if (state.page < pages) {
    state.page += 1;
    renderTable();
  }
});

let searchTimer = null;
els.search.addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    state.search = els.search.value;
    state.page = 1;
    applyFilters();
  }, 140);
});

els.kindFilter.addEventListener("click", (event) => {
  const button = event.target.closest("button[data-kind]");
  if (!button) return;
  state.kind = button.dataset.kind;
  state.page = 1;
  els.kindFilter.querySelectorAll("button").forEach((b) => {
    b.setAttribute("aria-pressed", String(b === button));
  });
  applyFilters();
});

els.visitsBody.addEventListener("click", async (event) => {
  const cell = event.target.closest(".ip-cell");
  if (!cell) return;
  const ip = cell.dataset.ip;
  if (!ip) return;
  try {
    await navigator.clipboard.writeText(ip);
    const original = cell.textContent;
    cell.textContent = "¡Copiada!";
    setTimeout(() => {
      cell.textContent = original;
    }, 900);
  } catch {
    /* sin permiso de portapapeles */
  }
});

/* --------------------------------------------------------------------------
   Ranking
   -------------------------------------------------------------------------- */

function renderScores() {
  const rows = state.scores || [];
  els.scoresCount.textContent = `${rows.length} ${rows.length === 1 ? "puntaje" : "puntajes"}`;

  if (!rows.length) {
    els.scoresBody.innerHTML = '<tr><td colspan="7" class="empty">Aún no hay puntajes guardados.</td></tr>';
    return;
  }

  els.scoresBody.innerHTML = rows
    .map(
      (row, index) => `<tr>
        <td class="mono">${index + 1}</td>
        <td>${esc(row.nickname || "—")}</td>
        <td class="mono" style="color:var(--accent)">${Number(row.score) || 0}</td>
        <td class="mono">${Number(row.hits) || 0}</td>
        <td class="mono">${Number(row.accuracy) || 0}%</td>
        <td class="mono">${Number(row.level) || 1}</td>
        <td class="mono">${esc(fmtDate(row.created_at))}</td>
      </tr>`
    )
    .join("");
}

/* --------------------------------------------------------------------------
   Exportar CSV
   -------------------------------------------------------------------------- */

function csvCell(value) {
  const text = String(value ?? "").replace(/[\r\n]+/g, " ").trim();
  return `"${text.replace(/"/g, '""')}"`;
}

els.exportBtn.addEventListener("click", () => {
  const rows = state.filtered.length ? state.filtered : state.visits;
  if (!rows.length) return;

  const header = [
    "fecha_hora", "ip", "pais", "codigo_pais", "region", "ciudad", "proveedor",
    "latitud", "longitud", "jugador", "tipo_sesion", "pagina", "referencia",
    "navegador", "sistema", "movil", "idioma", "zona_horaria", "pantalla", "user_agent",
  ];

  const lines = [header.join(",")];
  for (const v of rows) {
    const device = describeDevice(v.user_agent || "");
    lines.push(
      [
        v.created_at || "",
        v.ip || "",
        v.country || "",
        v.country_code || "",
        v.region || "",
        v.city || "",
        v.isp || "",
        v.lat ?? "",
        v.lon ?? "",
        v.nickname || "",
        v.is_guest ? "invitado" : "cuenta",
        v.page || "",
        v.referrer || "",
        device.browser,
        device.os,
        device.mobile ? "si" : "no",
        v.language || "",
        v.timezone || "",
        v.screen || "",
        v.user_agent || "",
      ].map(csvCell).join(",")
    );
  }

  const blob = new Blob(["\uFEFF" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, "");
  a.href = url;
  a.download = `patos-visitas-${stamp}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
});

/* --------------------------------------------------------------------------
   Actualización
   -------------------------------------------------------------------------- */

els.refreshBtn.addEventListener("click", loadData);

function stopAuto() {
  if (state.timer) {
    clearInterval(state.timer);
    state.timer = null;
  }
  if (els.autoBtn) els.autoBtn.setAttribute("aria-pressed", "false");
}

els.autoBtn.addEventListener("click", () => {
  if (state.timer) {
    stopAuto();
    return;
  }
  state.timer = setInterval(() => {
    if (!document.hidden && !els.panel.hidden) loadData();
  }, 15000);
  els.autoBtn.setAttribute("aria-pressed", "true");
});

/* --------------------------------------------------------------------------
   Arranque
   -------------------------------------------------------------------------- */

async function init() {
  state.mode = hasBackend() ? "supabase" : "local";
  els.backendPill.textContent = state.mode === "supabase" ? "Conectado" : "Modo local";
  els.backendPill.classList.add(state.mode === "supabase" ? "is-online" : "is-local");

  if (state.mode === "supabase") {
    state.client = await getClient();
    if (!state.client) {
      state.mode = "local";
      els.backendPill.textContent = "Modo local";
      els.backendPill.classList.remove("is-online");
      els.backendPill.classList.add("is-local");
    }
  }

  if (state.mode === "local") {
    els.gateHint.textContent = `Modo local · usuario ${CONFIG.DEMO_ADMIN.email} · contraseña ${CONFIG.DEMO_ADMIN.password}`;
    if (sessionStorage.getItem(LOCAL_ADMIN_KEY) === "1") showPanel();
    return;
  }

  els.gateHint.textContent = "Usa la cuenta marcada como administradora en Supabase.";

  try {
    const { data } = await state.client.auth.getSession();
    if (data && data.session) {
      const admin = await checkAdmin();
      if (admin) {
        showPanel();
        return;
      }
      await state.client.auth.signOut();
    }
  } catch (err) {
    console.warn(err);
  }
  showGate();
}

init();
