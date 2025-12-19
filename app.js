import { firebaseConfig } from "./firebase.js";

const appEl = document.getElementById("app");
const subtitleEl = document.getElementById("subtitle");

function setActiveNav(){
  const hash = location.hash || "#/informes";
  const root = hash.split("?")[0];
  document.querySelectorAll("[data-nav]").forEach(a=>{
    a.classList.toggle("active", a.getAttribute("href") === root);
  });
}

function view(title){
  subtitleEl.textContent = title;
  appEl.innerHTML = `<div class="card"><h2>${title}</h2><p class="muted">Base lista.</p></div>`;
}

function router(){
  setActiveNav();
  const path = (location.hash || "#/informes").split("?")[0];
  if (path === "#/informes") return view("INFORMES");
  if (path === "#/rpc") return view("S-21 RPC");
  if (path === "#/totales") return view("TOTALES");
  if (path === "#/perfil") return view("Perfil");
  if (path === "#/ajustes") return view("Ajustes");
  location.hash = "#/informes";
}

window.addEventListener("hashchange", router);
router();
