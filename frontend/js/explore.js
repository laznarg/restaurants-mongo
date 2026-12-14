// Vista Explorar: filtros, orden, lista paginada, búsqueda por cercanía y mapa.
import { api, errorMessage } from "./api.js";
import * as mapView from "./map.js";
import { EMPTY_FILTERS, filterParams, hasFilters, state } from "./state.js";
import { debounce, esc, fmtInt, fmtNum, gradeBadge, toast } from "./ui.js";

const form = document.getElementById("filters");
const resultsEl = document.getElementById("results");
const pagerEl = document.getElementById("pager");
const countEl = document.getElementById("result-count");
const sortSel = document.getElementById("sort-by");
const orderBtn = document.getElementById("sort-order");
const nearBtn = document.getElementById("near-toggle");
const nearRadius = document.getElementById("near-radius");
const mapStatus = document.getElementById("map-status");
const mapHelp = document.getElementById("map-help");

// Orden por defecto más útil para cada campo
const DEFAULT_ORDER = { name: "asc", borough: "asc", cuisine: "asc", avg_score: "asc", inspections: "desc", relevance: "desc" };

let listRequest = 0;
let mapRequest = 0;
let lastMapKey = null;

/* ---------- Lectura y escritura del formulario ---------- */
function readForm() {
  const f = state.filters;
  for (const key of ["name", "q", "street", "zipcode", "min_avg_score", "max_avg_score", "min_inspections",
    "grade", "inspected_from", "inspected_to", "min_score", "max_score"]) {
    f[key] = form.elements[key]?.value.trim() ?? "";
  }
}

function writeForm() {
  const f = state.filters;
  for (const [key, value] of Object.entries(f)) {
    if (!Array.isArray(value) && form.elements[key]) form.elements[key].value = value;
  }
  form.querySelectorAll("[data-multi] .chip").forEach((chip) => {
    const key = chip.parentElement.dataset.multi;
    chip.setAttribute("aria-pressed", String(f[key].includes(chip.dataset.value)));
  });
  renderTags();
  sortSel.value = state.sort_by;
  updateOrderButton();
  updateRelevanceOption();
}

function renderTags() {
  const wrap = form.querySelector('[data-tags="cuisine"]');
  wrap.querySelectorAll(".tag").forEach((t) => t.remove());
  const input = wrap.querySelector("input");
  for (const value of state.filters.cuisine) {
    const tag = document.createElement("span");
    tag.className = "tag";
    tag.innerHTML = `${esc(value)}<button type="button" aria-label="Quitar ${esc(value)}">×</button>`;
    tag.querySelector("button").onclick = () => {
      state.filters.cuisine = state.filters.cuisine.filter((c) => c !== value);
      renderTags();
      changed();
    };
    wrap.insertBefore(tag, input);
  }
}

function updateOrderButton() {
  const asc = state.order === "asc";
  orderBtn.textContent = asc ? "↑" : "↓";
  orderBtn.setAttribute("aria-label", asc ? "Orden ascendente. Cambiar a descendente" : "Orden descendente. Cambiar a ascendente");
}

function updateRelevanceOption() {
  const option = sortSel.querySelector('option[value="relevance"]');
  option.disabled = !state.filters.q;
  if (!state.filters.q && state.sort_by === "relevance") {
    state.sort_by = "name";
    state.order = "asc";
    sortSel.value = "name";
    updateOrderButton();
  }
}

/* ---------- Carga de datos ---------- */
function resultItem(r, { distance = false } = {}) {
  const grade = r.latest_inspection?.grade;
  const address = [r.address?.building, r.address?.street].filter(Boolean).join(" ");
  const right = distance
    ? `<strong>${fmtInt(Math.round(r.distance_m))} m</strong>`
    : `<strong>${fmtNum(r.avg_score)}</strong>media`;
  return `<li><button type="button" class="result" data-id="${esc(r._id)}">
    ${gradeBadge(grade)}
    <span>
      <span class="result-name">${esc(r.name || "Sin nombre")}</span>
      <span class="result-meta">${esc(r.cuisine)}, ${esc(r.borough)}</span><br>
      <span class="result-meta">${esc(address)}${r.address?.zipcode ? `, ${esc(r.address.zipcode)}` : ""}</span>
    </span>
    <span class="result-score">${right}</span>
  </button></li>`;
}

function renderEmpty(title, text) {
  resultsEl.innerHTML = `<li class="empty"><strong>${esc(title)}</strong>${esc(text)}</li>`;
  pagerEl.innerHTML = "";
}

async function loadList() {
  const id = ++listRequest;
  resultsEl.setAttribute("aria-busy", "true");
  try {
    if (state.near) {
      const params = { ...filterParams(), q: undefined, lng: state.near.lng, lat: state.near.lat, max_distance: state.near.radius, limit: 50 };
      const items = await api("/restaurants/near", { params });
      if (id !== listRequest) return;
      countEl.textContent = items.length === 50
        ? `Los 50 más cercanos (a menos de ${fmtInt(state.near.radius)} m)`
        : `${fmtInt(items.length)} a menos de ${fmtInt(state.near.radius)} m`;
      if (!items.length) renderEmpty("No hay restaurantes en esa zona", "Prueba con una distancia mayor o quita algún filtro.");
      else resultsEl.innerHTML = items.map((r) => resultItem(r, { distance: true })).join("");
      pagerEl.innerHTML = "";
      return;
    }
    const data = await api("/restaurants/search", {
      params: { ...filterParams(), sort_by: state.sort_by, order: state.order, page: state.page, page_size: state.pageSize },
    });
    if (id !== listRequest) return;
    countEl.textContent = `${fmtInt(data.total)} restaurantes`;
    if (!data.total) {
      renderEmpty("Ningún restaurante cumple estos filtros", "Quita alguno de los filtros o busca otro nombre.");
      return;
    }
    resultsEl.innerHTML = data.results.map((r) => resultItem(r)).join("");
    pagerEl.innerHTML = data.pages > 1
      ? `<button type="button" class="btn btn-small" data-page="${data.page - 1}" ${data.page <= 1 ? "disabled" : ""}>Anterior</button>
         <span>Página ${fmtInt(data.page)} de ${fmtInt(data.pages)}</span>
         <button type="button" class="btn btn-small" data-page="${data.page + 1}" ${data.page >= data.pages ? "disabled" : ""}>Siguiente</button>`
      : "";
    if (state.page > 1) document.getElementById("panel").scrollTop = 0;
  } catch (err) {
    if (id === listRequest) renderEmpty("No se han podido cargar los restaurantes", errorMessage(err));
  } finally {
    if (id === listRequest) resultsEl.removeAttribute("aria-busy");
  }
}

async function loadMap() {
  const params = filterParams();
  const key = JSON.stringify(params);
  if (key === lastMapKey) return;
  lastMapKey = key;
  const id = ++mapRequest;
  mapStatus.textContent = "Cargando el mapa…";
  try {
    const data = await api("/restaurants/map", { params });
    if (id !== mapRequest) return;
    mapView.setPoints(data.points, { fit: !state.near });
    mapStatus.textContent = data.count ? `${fmtInt(data.count)} restaurantes en el mapa` : "Ningún restaurante en el mapa";
    setTimeout(() => { if (id === mapRequest) mapStatus.textContent = ""; }, 4000);
  } catch (err) {
    if (id === mapRequest) {
      mapStatus.textContent = "";
      lastMapKey = null;
      toast(`El mapa no se ha podido cargar: ${errorMessage(err)}`, { error: true });
    }
  }
}

export function refresh({ map = true } = {}) {
  loadList();
  if (map) loadMap();
}

/** Fuerza a recargar el mapa aunque los filtros no hayan cambiado (tras escribir en la base de datos). */
export function invalidate() {
  lastMapKey = null;
}

const changed = debounce(() => {
  readForm();
  updateRelevanceOption();
  state.page = 1;
  refresh();
}, 350);

/* ---------- Búsqueda por cercanía ---------- */
function stopNear() {
  state.near = null;
  nearBtn.setAttribute("aria-pressed", "false");
  nearBtn.textContent = "Buscar cerca de un punto";
  mapView.setPicking(null);
  mapView.clearNearCircle();
  mapHelp.hidden = true;
}

function startPicking() {
  nearBtn.setAttribute("aria-pressed", "true");
  nearBtn.textContent = "Volver a la lista completa";
  mapHelp.hidden = false;
  mapView.setPicking(({ lng, lat }) => {
    state.near = { lng, lat, radius: Number(nearRadius.value) };
    mapHelp.hidden = true;
    mapView.showNearCircle(lng, lat, state.near.radius);
    loadList();
  });
}

/* ---------- Opciones de los filtros ---------- */
async function loadOptions() {
  try {
    const [boroughs, cuisines, zips] = await Promise.all([
      api("/stats/values/borough"),
      api("/stats/values/cuisine", { params: { limit: 500 } }),
      api("/stats/values/zipcode", { params: { limit: 500 } }),
    ]);
    const row = form.querySelector('[data-multi="borough"]');
    row.innerHTML = boroughs
      .filter((b) => b.value && b.value !== "Missing")
      .map((b) => `<button type="button" class="chip" data-value="${esc(b.value)}" aria-pressed="false">${esc(b.value)}</button>`)
      .join("");
    const cuisineOptions = cuisines.map((c) => `<option value="${esc(c.value)}">${fmtInt(c.count)} restaurantes</option>`).join("");
    document.getElementById("cuisines").innerHTML = cuisineOptions;
    document.getElementById("zipcodes").innerHTML = zips.filter((z) => z.value).map((z) => `<option value="${esc(z.value)}">`).join("");
    writeForm();
    return cuisines.map((c) => c.value);
  } catch (err) {
    toast(`No se han podido cargar las opciones de los filtros: ${errorMessage(err)}`, { error: true });
    return [];
  }
}

export function setFilters(partial) {
  state.filters = { ...structuredClone(EMPTY_FILTERS), ...partial };
  state.page = 1;
  stopNear();
  writeForm();
  refresh();
}

export function initExplore() {
  mapView.initMap();
  let knownCuisines = [];
  loadOptions().then((list) => (knownCuisines = list));

  form.addEventListener("input", (e) => {
    if (e.target.id === "cuisine-input" || e.target === sortSel) return;
    changed();
  });
  form.addEventListener("submit", (e) => e.preventDefault());
  form.addEventListener("click", (e) => {
    const chip = e.target.closest("[data-multi] .chip");
    if (!chip) return;
    const key = chip.parentElement.dataset.multi;
    const list = state.filters[key];
    const value = chip.dataset.value;
    state.filters[key] = list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
    chip.setAttribute("aria-pressed", String(state.filters[key].includes(value)));
    changed();
  });

  const cuisineInput = document.getElementById("cuisine-input");
  const addCuisine = () => {
    const value = cuisineInput.value.trim();
    if (!value) return;
    const match = knownCuisines.find((c) => c.toLowerCase() === value.toLowerCase()) ?? value;
    if (!state.filters.cuisine.includes(match)) state.filters.cuisine = [...state.filters.cuisine, match];
    cuisineInput.value = "";
    renderTags();
    changed();
  };
  cuisineInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); addCuisine(); }
    if (e.key === "Backspace" && !cuisineInput.value && state.filters.cuisine.length) {
      state.filters.cuisine = state.filters.cuisine.slice(0, -1);
      renderTags();
      changed();
    }
  });
  // Al elegir una opción de la lista desplegable
  cuisineInput.addEventListener("change", addCuisine);

  sortSel.addEventListener("change", () => {
    state.sort_by = sortSel.value;
    state.order = DEFAULT_ORDER[state.sort_by] ?? "asc";
    state.page = 1;
    updateOrderButton();
    refresh({ map: false });
  });
  orderBtn.addEventListener("click", () => {
    state.order = state.order === "asc" ? "desc" : "asc";
    state.page = 1;
    updateOrderButton();
    refresh({ map: false });
  });
  pagerEl.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-page]");
    if (!btn || btn.disabled) return;
    state.page = Number(btn.dataset.page);
    loadList();
  });
  resultsEl.addEventListener("click", (e) => {
    const item = e.target.closest(".result[data-id]");
    if (item) location.hash = `#/r/${item.dataset.id}`;
  });
  form.addEventListener("reset", (e) => {
    e.preventDefault();
    setFilters({});
  });

  nearBtn.addEventListener("click", () => {
    if (nearBtn.getAttribute("aria-pressed") === "true") {
      stopNear();
      refresh({ map: false });
    } else {
      startPicking();
    }
  });
  nearRadius.addEventListener("change", () => {
    if (!state.near) return;
    state.near.radius = Number(nearRadius.value);
    mapView.showNearCircle(state.near.lng, state.near.lat, state.near.radius);
    loadList();
  });

  writeForm();
  refresh();
}

/** Para que la lista marque el restaurante abierto. */
export function markActive(id) {
  resultsEl.querySelectorAll(".result").forEach((el) => el.classList.toggle("is-active", el.dataset.id === id));
}

export { hasFilters };
