// Arranque de la web: navegación por secciones e inicio de sesión del administrador.
import { showAdmin } from "./admin.js";
import { api, errorMessage, session } from "./api.js";
import { closeDetail, openDetail } from "./detail.js";
import { initExplore } from "./explore.js";
import { getMap } from "./map.js";
import { showRankings } from "./rankings.js";
import { toast } from "./ui.js";

const views = {
  explore: document.getElementById("view-explore"),
  rankings: document.getElementById("view-rankings"),
  admin: document.getElementById("view-admin"),
};

function show(name) {
  for (const [key, el] of Object.entries(views)) el.hidden = key !== name;
  document.querySelectorAll("[data-nav]").forEach((a) => {
    if (a.dataset.nav === name) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  });
  if (name === "explore") setTimeout(() => getMap()?.invalidateSize(), 0);
}

function route() {
  const hash = location.hash || "#/";
  const detail = hash.match(/^#\/r\/([0-9a-f]{24})$/i);
  if (detail) {
    show("explore");
    openDetail(detail[1]);
    document.title = "Restaurante · Sanitaurante";
    return;
  }
  if (hash === "#/rankings") {
    show("rankings");
    showRankings();
    document.title = "Rankings · Sanitaurante";
    return;
  }
  if (hash === "#/admin") {
    show("admin");
    showAdmin();
    document.title = "Administración · Sanitaurante";
    return;
  }
  show("explore");
  closeDetail();
  document.title = "Sanitaurante · Restaurantes de Nueva York";
}

/* ---------- Sesión ---------- */
function syncSession() {
  document.body.classList.toggle("is-admin", session.isAdmin);
  document.getElementById("session-user").textContent = session.user ? `Administrador: ${session.user}` : "";
}

function initLogin() {
  const dialog = document.getElementById("login-dialog");
  const form = document.getElementById("login-form");
  const error = document.getElementById("login-error");
  const submit = document.getElementById("login-submit");

  document.getElementById("login-open").onclick = () => {
    error.textContent = "";
    form.reset();
    dialog.showModal();
  };
  document.getElementById("login-cancel").onclick = () => dialog.close();
  form.onsubmit = async (e) => {
    e.preventDefault();
    error.textContent = "";
    submit.disabled = true;
    submit.textContent = "Comprobando…";
    try {
      const res = await api("/auth/login", {
        method: "POST",
        body: { username: form.elements.username.value.trim(), password: form.elements.password.value },
      });
      session.save(res.access_token, res.username);
      dialog.close();
      toast(`Sesión iniciada como ${res.username}`);
    } catch (err) {
      error.textContent = err.status === 401 ? "Usuario o contraseña incorrectos." : errorMessage(err);
    } finally {
      submit.disabled = false;
      submit.textContent = "Iniciar sesión";
    }
  };
  document.getElementById("logout").onclick = () => {
    session.clear();
    toast("Sesión cerrada");
  };

  window.addEventListener("session-change", () => {
    syncSession();
    route(); // vuelve a pintar la vista actual con o sin controles de administración
  });

  // Si el token guardado ha caducado, se cierra la sesión al arrancar
  if (session.token) {
    api("/auth/me").catch(() => {
      session.clear();
      toast("Tu sesión de administrador ha caducado.");
    });
  }
}

syncSession();
initLogin();
initExplore();
window.addEventListener("hashchange", route);
route();
