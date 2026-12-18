/* Captura de IP pública + geolocalización aproximada, sin backend propio.
   Varios proveedores gratuitos con CORS en cascada para que nunca falte la IP. */

const TIMEOUT = 6500;

function withTimeout(promise) {
  return Promise.race([
    promise,
    new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), TIMEOUT)),
  ]);
}

async function json(url) {
  const res = await withTimeout(fetch(url, { cache: "no-store" }));
  if (!res.ok) throw new Error("HTTP " + res.status);
  return res.json();
}

const num = (value) => (Number.isFinite(Number(value)) && value !== null && value !== "" ? Number(value) : null);

/* Proveedores en orden de preferencia. Cada uno devuelve el mismo formato. */
const providers = [
  {
    name: "geojs",
    async run() {
      const d = await json("https://get.geojs.io/v1/ip/geo.json");
      if (!d || !d.ip) throw new Error("sin ip");
      return {
        ip: d.ip,
        country: d.country || null,
        country_code: d.country_code || null,
        region: d.region || null,
        city: d.city || null,
        isp: d.organization || d.organization_name || null,
        lat: num(d.latitude),
        lon: num(d.longitude),
      };
    },
  },
  {
    name: "ipapi",
    async run() {
      const d = await json("https://ipapi.co/json/");
      if (!d || !d.ip) throw new Error("sin ip");
      return {
        ip: d.ip,
        country: d.country_name || d.country || null,
        country_code: d.country_code || null,
        region: d.region || null,
        city: d.city || null,
        isp: d.org || null,
        lat: num(d.latitude),
        lon: num(d.longitude),
      };
    },
  },
  {
    name: "freeipapi",
    async run() {
      const d = await json("https://freeipapi.com/api/json");
      if (!d || !d.ipAddress) throw new Error("sin ip");
      return {
        ip: d.ipAddress,
        country: d.countryName || null,
        country_code: d.countryCode || null,
        region: d.regionName || null,
        city: d.cityName || null,
        isp: null,
        lat: num(d.latitude),
        lon: num(d.longitude),
      };
    },
  },
  {
    name: "ipify",
    async run() {
      const d = await json("https://api.ipify.org?format=json");
      if (!d || !d.ip) throw new Error("sin ip");
      return { ip: d.ip, country: null, country_code: null, region: null, city: null, isp: null, lat: null, lon: null };
    },
  },
];

let cached = null;

export async function getVisitorInfo() {
  if (cached) return cached;

  let base = null;
  for (const provider of providers) {
    try {
      const data = await provider.run();
      if (data && data.ip) {
        base = { ...data, source: provider.name };
        break;
      }
    } catch {
      /* probamos el siguiente proveedor */
    }
  }

  const ua = navigator.userAgent || "";
  let timezone = null;
  try {
    timezone = Intl.DateTimeFormat().resolvedOptions().timeZone || null;
  } catch {
    timezone = null;
  }

  const info = {
    ip: base ? base.ip : null,
    country: base ? base.country : null,
    country_code: base ? base.country_code : null,
    region: base ? base.region : null,
    city: base ? base.city : null,
    isp: base ? base.isp : null,
    lat: base ? base.lat : null,
    lon: base ? base.lon : null,
    ip_source: base ? base.source : null,
    user_agent: ua.slice(0, 400),
    platform: navigator.platform || null,
    language: navigator.language || null,
    timezone,
    screen: `${window.screen.width}x${window.screen.height}`,
    referrer: document.referrer ? document.referrer.slice(0, 300) : null,
    page: location.pathname,
  };

  cached = info;
  return info;
}

/* Etiquetas legibles para el panel de admin. */
export function describeDevice(ua = "") {
  const browser =
    /Edg\//.test(ua) ? "Edge" :
    /OPR\/|Opera/.test(ua) ? "Opera" :
    /Firefox\//.test(ua) ? "Firefox" :
    /Chrome\//.test(ua) ? "Chrome" :
    /Safari\//.test(ua) ? "Safari" :
    "Desconocido";

  const os =
    /Windows NT 10/.test(ua) ? "Windows 10/11" :
    /Windows/.test(ua) ? "Windows" :
    /Android/.test(ua) ? "Android" :
    /iPhone|iPad|iPod/.test(ua) ? "iOS" :
    /Mac OS X/.test(ua) ? "macOS" :
    /Linux/.test(ua) ? "Linux" :
    "Desconocido";

  const mobile = /Mobi|Android|iPhone|iPad/.test(ua);
  return { browser, os, mobile };
}
