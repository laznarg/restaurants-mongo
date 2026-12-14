// Rankings públicos: los mejores de cada distrito, cocinas y barrios (framework de agregación).
import { api, errorMessage } from "./api.js";
import * as explore from "./explore.js";
import { esc, fmtInt, fmtNum, gradeBadge } from "./ui.js";

const view = document.getElementById("view-rankings");
let built = false;

function errorBox(err) {
  return `<p class="empty"><strong>No se han podido cargar los datos</strong>${esc(errorMessage(err))}</p>`;
}

function build() {
  view.innerHTML = `
    <header class="page-head">
      <h1>Rankings</h1>
      <p class="muted">Calculados en directo con las inspecciones sanitarias.</p>
    </header>

    <section class="block" aria-labelledby="top-title">
      <div class="block-head">
        <div><h2 id="top-title">Los mejores de cada distrito</h2>
          <p>Restaurantes con la puntuación media más baja y al menos tres inspecciones.</p></div>
        <form class="block-controls" id="top-form">
          <label class="field">Tipo de cocina<input name="cuisine" list="cuisines" placeholder="Todas"></label>
          <label class="field">Cuántos por distrito
            <select name="n"><option>3</option><option selected>5</option><option>10</option></select></label>
        </form>
      </div>
      <div class="borough-grid" id="top-results"></div>
    </section>

    <section class="block" aria-labelledby="cuisine-title">
      <div class="block-head">
        <div><h2 id="cuisine-title">Cocinas</h2>
          <p>Pulsa una cocina para ver sus restaurantes en el mapa.</p></div>
        <form class="block-controls" id="cuisine-form">
          <label class="field">Ordenar por
            <select name="order_by"><option value="restaurants">Más restaurantes</option><option value="avg_score">Mejor puntuación media</option></select></label>
          <label class="field">Mínimo de restaurantes<input type="number" name="min_restaurants" value="20" min="1"></label>
        </form>
      </div>
      <div class="table-scroll" id="cuisine-results"></div>
    </section>

    <section class="block" aria-labelledby="hood-title">
      <div class="block-head">
        <div><h2 id="hood-title">Barrios</h2>
          <p>Restaurantes dentro de los límites de un barrio de Nueva York.</p></div>
        <form class="block-controls" id="hood-form">
          <label class="field">Barrio<input name="hood" list="hoods" placeholder="Chinatown, Harlem…" required></label>
          <datalist id="hoods"></datalist>
          <button class="btn btn-primary" type="submit">Ver barrio</button>
        </form>
      </div>
      <div id="hood-results"><p class="muted">Elige un barrio para ver sus cocinas más frecuentes y sus restaurantes mejor puntuados.</p></div>
    </section>`;

  const topForm = view.querySelector("#top-form");
  topForm.addEventListener("change", loadTop);
  const cuisineForm = view.querySelector("#cuisine-form");
  cuisineForm.addEventListener("change", loadCuisines);
  view.querySelector("#hood-form").addEventListener("submit", (e) => {
    e.preventDefault();
    loadHood(e.target.elements.hood.value.trim());
  });
  view.addEventListener("click", (e) => {
    const r = e.target.closest(".result[data-id]");
    if (r) location.hash = `#/r/${r.dataset.id}`;
    const c = e.target.closest("[data-cuisine]");
    if (c) {
      explore.setFilters({ cuisine: [c.dataset.cuisine] });
      location.hash = "#/";
    }
  });
  api("/neighborhoods/names").then((names) => {
    view.querySelector("#hoods").innerHTML = names.map((n) => `<option value="${esc(n)}">`).join("");
  }).catch(() => {});
  loadTop();
  loadCuisines();
}

async function loadTop() {
  const out = view.querySelector("#top-results");
  const f = view.querySelector("#top-form").elements;
  out.innerHTML = `<p class="muted">Calculando…</p>`;
  const params = { n: f.n.value, min_inspections: 3 };
  if (f.cuisine.value.trim()) params.cuisine = f.cuisine.value.trim();
  try {
    const data = await api("/stats/top-by-borough", { params });
    out.innerHTML = data.length
      ? data.map((b) => `<article class="borough-card">
          <h3>${esc(b.borough === "Missing" ? "Sin distrito" : b.borough)}</h3>
          <ol>${b.top.map((r) => `<li><button type="button" class="result" data-id="${esc(r._id)}">
            ${gradeBadge(r.last_grade, true)}
            <span><span class="result-name">${esc(r.name)}</span><br><span class="result-meta">${esc(r.cuisine)}, ${fmtInt(r.inspections)} inspecciones</span></span>
            <span class="result-score"><strong>${fmtNum(r.avg_score)}</strong>media</span>
          </button></li>`).join("")}</ol>
        </article>`).join("")
      : `<p class="empty"><strong>Sin resultados</strong>No hay restaurantes de esa cocina con al menos tres inspecciones.</p>`;
  } catch (err) {
    out.innerHTML = errorBox(err);
  }
}

async function loadCuisines() {
  const out = view.querySelector("#cuisine-results");
  const f = view.querySelector("#cuisine-form").elements;
  out.innerHTML = `<p class="muted">Calculando…</p>`;
  try {
    const data = await api("/stats/cuisines", {
      params: { order_by: f.order_by.value, min_restaurants: f.min_restaurants.value || 1, limit: 25 },
    });
    out.innerHTML = `<table>
      <thead><tr><th>Cocina</th><th class="n">Restaurantes</th><th class="n">Puntuación media</th><th>Distritos</th></tr></thead>
      <tbody>${data.map((c) => `<tr>
        <td><button type="button" class="btn btn-ghost btn-small" data-cuisine="${esc(c.cuisine)}">${esc(c.cuisine)}</button></td>
        <td class="n">${fmtInt(c.restaurants)}</td>
        <td class="n">${fmtNum(c.avg_score)}</td>
        <td>${esc(c.boroughs.filter((b) => b !== "Missing").join(", "))}</td>
      </tr>`).join("")}</tbody></table>`;
  } catch (err) {
    out.innerHTML = errorBox(err);
  }
}

async function loadHood(name) {
  const out = view.querySelector("#hood-results");
  if (!name) return;
  out.innerHTML = `<p class="muted">Calculando…</p>`;
  try {
    const d = await api(`/stats/neighborhoods/${encodeURIComponent(name)}`);
    out.innerHTML = `<div class="hood-summary">
      <div>
        <p class="stat-line">${fmtInt(d.restaurants)}</p>
        <p class="stat-label">restaurantes en ${esc(d.neighborhood)} (${esc((d.boroughs ?? []).join(", "))}), con una media de ${fmtNum(d.avg_score)} puntos</p>
      </div>
      <div>
        <h3 class="section-title">Cocinas más frecuentes</h3>
        <table><tbody>${d.top_cuisines.map((c) => `<tr><td>${esc(c.cuisine)}</td><td class="n">${fmtInt(c.count)}</td></tr>`).join("")}</tbody></table>
      </div>
      <div>
        <h3 class="section-title">Mejor puntuados</h3>
        <ol class="nearby">${d.best_rated.map((r) => `<li><button type="button" class="result" data-id="${esc(r._id)}">
          <span class="rank">${fmtNum(r.avg_score)}</span>
          <span><span class="result-name">${esc(r.name)}</span><br><span class="result-meta">${esc(r.cuisine)}</span></span>
          <span></span></button></li>`).join("")}</ol>
      </div>
    </div>`;
  } catch (err) {
    const similar = err.detail?.similar;
    out.innerHTML = similar?.length
      ? `<p class="empty"><strong>No hay ningún barrio llamado "${esc(name)}"</strong>Quizá buscabas: ${similar.map((s) => esc(s)).join(", ")}.</p>`
      : errorBox(err);
  }
}

export function showRankings() {
  if (!built) {
    build();
    built = true;
  }
}
