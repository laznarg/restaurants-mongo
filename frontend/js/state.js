// Estado compartido entre las vistas: los filtros de Explorar también los usan
// las acciones masivas y el explain del panel de administración.

export const EMPTY_FILTERS = {
  name: "", q: "", street: "", zipcode: "",
  borough: [], cuisine: [], last_grade: [],
  min_avg_score: "", max_avg_score: "", min_inspections: "",
  grade: "", inspected_from: "", inspected_to: "", min_score: "", max_score: "",
};

export const state = {
  filters: structuredClone(EMPTY_FILTERS),
  sort_by: "name",
  order: "asc",
  page: 1,
  pageSize: 20,
  near: null, // { lng, lat, radius } cuando se busca alrededor de un punto
};

export function hasFilters(f = state.filters) {
  return Object.values(f).some((v) => (Array.isArray(v) ? v.length : v !== "" && v !== null));
}

/** Filtros listos para enviar a la API (sin valores vacíos). */
export function filterParams(f = state.filters) {
  const out = {};
  for (const [k, v] of Object.entries(f)) {
    if (Array.isArray(v) ? v.length : v !== "" && v !== null) out[k] = v;
  }
  return out;
}
