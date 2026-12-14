// Acceso a la API REST. La web se sirve desde la propia API, así que las rutas son relativas.

const TOKEN_KEY = "nyc-restaurants-admin";

function readSession() {
  try {
    return JSON.parse(sessionStorage.getItem(TOKEN_KEY)) || null;
  } catch {
    return null;
  }
}

export const session = {
  get token() { return readSession()?.token ?? null; },
  get user() { return readSession()?.user ?? null; },
  get isAdmin() { return Boolean(this.token); },
  save(token, user) {
    try { sessionStorage.setItem(TOKEN_KEY, JSON.stringify({ token, user })); } catch { /* sin almacenamiento */ }
    window.dispatchEvent(new Event("session-change"));
  },
  clear() {
    try { sessionStorage.removeItem(TOKEN_KEY); } catch { /* sin almacenamiento */ }
    window.dispatchEvent(new Event("session-change"));
  },
};

export class ApiError extends Error {
  constructor(status, detail) {
    super(typeof detail === "string" ? detail : `Error ${status}`);
    this.status = status;
    this.detail = detail;
  }
}

/** Convierte un objeto de filtros en query string; los arrays se repiten (?borough=A&borough=B). */
export function toQuery(params = {}) {
  const qs = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null || value === "") continue;
    if (Array.isArray(value)) value.forEach((v) => qs.append(key, v));
    else qs.append(key, String(value));
  }
  return qs.toString();
}

export async function api(path, { method = "GET", params, body } = {}) {
  const query = params ? toQuery(params) : "";
  const url = query ? `${path}${path.includes("?") ? "&" : "?"}${query}` : path;
  const headers = {};
  if (body !== undefined) headers["Content-Type"] = "application/json";
  if (session.token) headers.Authorization = `Bearer ${session.token}`;

  let response;
  try {
    response = await fetch(url, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new ApiError(0, "No se puede conectar con el servidor. Inténtalo de nuevo en unos minutos.");
  }
  if (response.status === 204) return null;
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401 && session.token) session.clear();
    throw new ApiError(response.status, data?.detail ?? data);
  }
  return data;
}

const FIELD_NAMES = {
  name: "nombre", cuisine: "cocina", borough: "distrito", building: "número", street: "calle",
  zipcode: "código postal", coord: "coordenadas", date: "fecha", grade: "nota", score: "puntos",
};

/** Mensaje legible para mostrar al usuario. */
export function errorMessage(err) {
  if (!(err instanceof ApiError)) return "Algo ha fallado. Vuelve a intentarlo.";
  if (err.status === 0) return err.message;
  if (err.status === 401) return "Tu sesión ha caducado o no tienes permiso. Inicia sesión como administrador.";
  if (err.status === 404) return "Ese restaurante ya no existe.";
  if (err.status === 503) return "Ahora mismo no se pueden cargar los restaurantes. Inténtalo de nuevo en unos minutos.";
  if (Array.isArray(err.detail)) {
    return err.detail
      .map((d) => {
        const field = d.loc?.[d.loc.length - 1];
        return `${FIELD_NAMES[field] ?? field}: ${d.msg}`;
      })
      .join(". ");
  }
  if (typeof err.detail === "string") return err.detail;
  if (err.detail?.message) return err.detail.message;
  return `Error ${err.status}`;
}
