# PATOS — tiro al pato con registro de visitas

Sitio estático (HTML + CSS + JS, sin build) con:

- **Acceso como invitado** (solo apodo) o **creando una cuenta** con correo/contraseña (no se envía ningún correo).
- **Minijuego**: tiro al pato en rondas de 60 segundos, con combos, patos dorados y ranking global.
- **Registro de visitas**: en cada página se guarda IP pública, país/ciudad/proveedor (geolocalización aproximada), navegador, sistema, idioma, zona horaria, pantalla, página y referencia.
- **Panel de administración** en `/admin.html`: estadísticas, gráfico de 14 días, tabla filtrable/buscable, copiar IP con un clic, ranking y exportación a CSV.
- **Privacidad**: el aviso está enlazado en el pie de página (`Privacidad y datos`).

## Enlace publicado

- GitHub Pages: **https://marceloaliaga102-bot.github.io/patos-arcade/**

## Acceso de administrador

| | |
|---|---|
| URL del panel | `/admin.html` |
| Correo | `admin@patos.app` |
| Contraseña | se entrega por privado (no está en este repo, que es público) |

> La contraseña real **no** se versiona: en `supabase/schema.sql` aparece como
> `CAMBIA-ESTA-CONTRASEÑA` y se sustituye al ejecutarlo (o se crea el usuario
> desde el panel de Supabase y se inserta su id en `public.admins`).
>
> En **modo local** (sin Supabase) el panel acepta el usuario de demo
> `admin@patos.app` / `Pato-Bravo-2026-7Qk9` y muestra solo los registros de ese
> navegador. Esa contraseña es pública y no sirve contra Supabase.

## Cómo funciona la base de datos

El sitio usa **Supabase** (Postgres + Auth + RLS) como backend. La configuración
está en `assets/js/config.js`:

```js
export const CONFIG = {
  SUPABASE_URL: "https://TU-PROYECTO.supabase.co",
  SUPABASE_ANON_KEY: "TU_ANON_KEY",
  ...
};
```

Si esos dos campos están vacíos, el sitio entra en **modo local**: todo
(visitas, cuentas y puntajes) se guarda en `localStorage` del navegador. Sirve
para probar, pero cada visitante solo ve sus propios datos en el panel.

### Puesta en marcha de Supabase (5 minutos)

1. Crear un proyecto en [supabase.com](https://supabase.com) (plan gratis).
2. Abrir **SQL Editor → New query**, pegar todo `supabase/schema.sql`, sustituir
   `CAMBIA-ESTA-CONTRASEÑA` por la contraseña real del administrador y pulsar **Run**.
   Eso crea tablas, políticas RLS, el trigger de perfiles y la cuenta `admin@patos.app`.
3. En **Project Settings → API** copiar `Project URL` y `anon public key` en
   `assets/js/config.js` (`SUPABASE_URL` y `SUPABASE_ANON_KEY`).
4. Para que las cuentas entren al instante: **Authentication → Providers → Email**
   → desactivar **Confirm email**. (Si queda activado, el registro pedirá confirmar
   el correo; el sitio ya muestra el aviso correspondiente.)
5. Volver a desplegar. Al entrar en `/admin.html` con `admin@patos.app` y la
   contraseña real el panel ya muestra las visitas reales de todos.

Si el paso 2 fallara al crear el usuario admin (por diferencias de versión de
Supabase), basta con crearlo a mano: **Authentication → Users → Add user**
(correo `admin@patos.app`, la contraseña real, *Auto Confirm User*)
y ejecutar:

```sql
insert into public.admins (user_id)
select id from auth.users where email = 'admin@patos.app'
on conflict do nothing;
```

### Seguridad (RLS)

- `visits`: cualquiera puede **insertar**, solo el administrador (`public.is_admin()`) puede **leer**.
- `scores`: cualquiera puede insertar y leer (es el ranking público).
- `admins`: tabla privada sin políticas; solo se gestiona por SQL.
- `profiles`: cada usuario solo ve/edita su propio perfil.

## Desplegar en Vercel

[![Deploy with Vercel](https://vercel.com/button)](https://vercel.com/new/clone?repository-url=https://github.com/marceloaliaga102-bot/patos-arcade)

El repo es 100 % estático, así que Vercel lo sirve sin configuración:

1. [vercel.com/new](https://vercel.com/new) → importar el repositorio `patos-arcade`.
2. Framework preset: **Other**. Build command: vacío. Output directory: vacío (raíz).
3. Deploy.

También funciona con la CLI: `npx vercel --prod`.

## Desarrollar en local

No requiere build. Cualquier servidor estático sirve:

```bash
npx serve .
# o
python -m http.server 4173
```

## Estructura

```
index.html              Entrada / invitado / cuenta
juego.html              Minijuego + ranking
admin.html              Panel de administración
assets/css/app.css      Estilos
assets/js/config.js     Credenciales de Supabase y ajustes
assets/js/supabase.js   Carga del SDK por CDN
assets/js/ip.js         Captura de IP + geolocalización (varios proveedores en cascada)
assets/js/auth.js       Sesión local del jugador
assets/js/db.js         Capa de datos (Supabase o localStorage)
assets/js/landing.js    Lógica de la entrada
assets/js/game.js       Motor del minijuego (canvas)
assets/js/admin.js      Lógica del panel
supabase/schema.sql     Esquema completo + cuenta admin
vercel.json             Cabeceras de seguridad para Vercel
```
