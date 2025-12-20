import { firebaseConfig, COLLECTIONS } from "./firebase.js";

import { initializeApp } from "https://www.gstatic.com/firebasejs/12.7.0/firebase-app.js";
import {
  initializeFirestore,
  getFirestore,
  collection,
  addDoc,
  setDoc,
  getDoc,
  getDocs,
  doc,
  deleteDoc,
  query,
  where,
  orderBy,
  serverTimestamp,
  updateDoc,
  limit
} from "https://www.gstatic.com/firebasejs/12.7.0/firebase-firestore.js";

/* Firestore (long polling) */
const app = initializeApp(firebaseConfig);
const db = initializeFirestore(app, { experimentalForceLongPolling: true, useFetchStreams: false });

const appEl = document.getElementById("app");
const subtitleEl = document.getElementById("subtitle");

/* Helpers */
const esc = (s)=>String(s??"")
  .replaceAll("&","&amp;").replaceAll("<","&lt;").replaceAll(">","&gt;")
  .replaceAll('"',"&quot;").replaceAll("'","&#039;");

const ymRe = /^\d{4}-\d{2}$/;
function monthLabel(ym){
  const [y,m] = ym.split("-").map(Number);
  const d = new Date(y, m-1, 1);
  return d.toLocaleDateString("es-AR", { month:"long", year:"numeric" });
}
function currentYM(){
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}`;
}
function serviceYearFromYM(ym){
  const [y,m] = ym.split("-").map(Number);
  return (m >= 9) ? (y + 1) : y;
}
function serviceYearMonths(serviceYear){
  const startYear = serviceYear - 1;
  const out = [];
  for (let i=0;i<12;i++){
    const mIndex = (8 + i) % 12; // Sep..Ago
    const y = (i < 4) ? startYear : serviceYear;
    out.push(`${y}-${String(mIndex+1).padStart(2,"0")}`);
  }
  return out;
}
function view(html){ appEl.innerHTML = html; }
function loading(title="Cargando..."){ view(`<div><h2>${esc(title)}</h2><p class="muted">Un momento…</p></div>`); }

function setActiveNav(){
  const hash = location.hash || "#/informes";
  const root = hash.split("?")[0];
  document.querySelectorAll("[data-nav]").forEach(a=>{
    a.classList.toggle("active", a.getAttribute("href") === root);
  });
}
function getQueryParam(name){
  const hash = location.hash;
  const idx = hash.indexOf("?");
  if (idx === -1) return null;
  const qs = new URLSearchParams(hash.slice(idx+1));
  return qs.get(name);
}
function setHash(path, params={}){
  const qs = new URLSearchParams(params);
  const q = qs.toString();
  location.hash = q ? `${path}?${q}` : path;
}

/* Permisos (modo secretario por ahora) */
async function ensureLogin(){
  const user = { id:"admin", name:"Secretario", role:"SECRETARIO", group:null, active:true };
  return user;
}
function canSeeGroup(user){ return !!user; }
function canEditGroup(user){ return user?.role === "SECRETARIO"; }
function canEditAttendance(user){ return user?.role === "SECRETARIO"; }
function canEditRPC(user){ return user?.role === "SECRETARIO"; }

/* Data */
async function fetchPeopleByGroup(group){
  const g = String(group);
  const qy = query(collection(db, COLLECTIONS.PEOPLE), where("group","==", g), orderBy("fullName","asc"));
  const snap = await getDocs(qy);
  return snap.docs.map(d=>({ id:d.id, ...d.data() }));
}
async function fetchPeopleAll(){
  const qy = query(collection(db, COLLECTIONS.PEOPLE), orderBy("fullName","asc"));
  const snap = await getDocs(qy);
  return snap.docs.map(d=>({ id:d.id, ...d.data() }));
}
async function fetchReportsForMonth(ym){
  const qy = query(collection(db, COLLECTIONS.REPORTS), where("month","==", ym));
  const snap = await getDocs(qy);
  const m = new Map();
  snap.docs.forEach(d=>m.set(d.data().personId, { id:d.id, ...d.data() }));
  return m;
}
async function fetchReportsForPersonServiceYear(personId, serviceYear){
  try{
    const qy = query(
      collection(db, COLLECTIONS.REPORTS),
      where("personId","==", personId),
      where("serviceYear","==", Number(serviceYear)),
      orderBy("month","asc"),
      limit(24)
    );
    const snap = await getDocs(qy);
    const m = new Map();
    snap.docs.forEach(d=>m.set(d.data().month, { id:d.id, ...d.data() }));
    return m;
  }catch(e){
    console.warn("Falta índice, uso fallback.", e);
    return null;
  }
}
function reportDocId(personId, ym){ return `${personId}_${ym}`; }
function displayTipo(person, report){
  if (person.roles?.pr) return "PR";
  const since = person.paContinuoSince || null;
  if (person.paContinuo && since && report?.month >= since) return "PA-C";
  return report?.paTemporal || "PB";
}

/* Modal */
function ensureModal(){
  let back = document.getElementById("modalBack");
  if (!back){
    back = document.createElement("div");
    back.id = "modalBack";
    back.className = "modalBack";
    back.innerHTML = `<div class="modal" id="modal"></div>`;
    document.body.appendChild(back);
    back.addEventListener("click", (e)=>{ if (e.target === back) hideModal(); });
  }
  return { back, modal: document.getElementById("modal") };
}
function showModal(html){
  const { back, modal } = ensureModal();
  modal.innerHTML = html;
  back.style.display = "flex";
}
function hideModal(){
  const back = document.getElementById("modalBack");
  if (back) back.style.display = "none";
}

/* INFORMES */
async function renderInformes(user){
  const month = getQueryParam("month") || currentYM();
  const group = getQueryParam("group") || "1";
  loading("INFORMES");

  let peopleGroup = [];
  try{
    peopleGroup = await fetchPeopleByGroup(group);
  }catch(e){
    console.warn("No pude traer por grupo, traigo todo.", e);
    const all = await fetchPeopleAll();
    peopleGroup = all.filter(p=>String(p.group||"")===String(group));
  }
  peopleGroup = peopleGroup.filter(p=>canSeeGroup(user, p.group) && !p.inactive);

  const reportsMap = await fetchReportsForMonth(month);
  const allDone = peopleGroup.length > 0 && peopleGroup.every(p=>reportsMap.has(p.id));
  subtitleEl.textContent = "Carga por grupo · " + monthLabel(month);

  view(`
    <div class="row" style="justify-content:space-between; gap:12px;">
      <div>
        <h2>INFORMES · ${esc(monthLabel(month))}</h2>
        <p class="muted">Elegí un grupo y cargá los informes de ese grupo.</p>
      </div>
      <div class="row">
        <label style="min-width:220px;">Mes (YYYY-MM)
          <input id="m" value="${esc(month)}" />
        </label>
        <label style="min-width:180px;">Grupo
          <select id="g">
            ${[1,2,3,4,5,6,7].map(n=>`<option value="${n}" ${String(n)===String(group)?"selected":""}>Grupo ${n}</option>`).join("")}
          </select>
        </label>
        <button id="go" class="secondary">Ver</button>
      </div>
    </div>

    ${allDone ? `<div class="notice" style="margin-top:10px;"><b>Grupo completado con éxito</b> ✅</div>` : ""}

    <hr />

    <div class="tableWrap">
      <table>
        <thead>
          <tr>
            <th>Nombre</th><th>Tipo</th><th>Participó</th><th>Cursos</th><th>Horas</th><th>PA continuo</th><th>Notas</th><th></th>
          </tr>
        </thead>
        <tbody>
          ${peopleGroup.map(p=>{
            const r = reportsMap.get(p.id);
            const tipo = displayTipo(p, r||{month});
            const ok = !!r;
            const canEdit = canEditGroup(user, p.group);
            return `
              <tr>
                <td>${esc(p.fullName)}</td>
                <td><span class="chip">${esc(tipo)}</span></td>
                <td>${ok ? (r.participated ? "Sí" : "No") : "<span class='muted'>—</span>"}</td>
                <td>${ok ? esc(r.courses ?? 0) : "<span class='muted'>—</span>"}</td>
                <td>${ok ? esc(r.hours ?? 0) : "<span class='muted'>—</span>"}</td>
                <td>${p.roles?.pr ? "<span class='muted'>—</span>" : (p.paContinuo ? `Desde ${esc(p.paContinuoSince||"")}` : "")}</td>
                <td>${ok ? esc(r.notes ?? "") : "<span class='muted'>—</span>"}</td>
                <td style="text-align:right;">
                  <button ${canEdit?"":"disabled"} data-edit="${esc(p.id)}">${ok?"Modificar":"Cargar"}</button>
                </td>
              </tr>
            `;
          }).join("")}
        </tbody>
      </table>
    </div>
  `);

  document.getElementById("go").onclick = ()=>{
    const m = document.getElementById("m").value.trim();
    const g = document.getElementById("g").value;
    if (!ymRe.test(m)) return alert("Mes inválido (2026-02).");
    setHash("#/informes", { month:m, group:g });
  };

  appEl.onclick = (e)=>{
    const btn = e.target.closest("button[data-edit]");
    if (!btn) return;
    const pid = btn.getAttribute("data-edit");
    const person = peopleGroup.find(x=>x.id===pid);
    const r = reportsMap.get(pid) || { personId: pid, month, participated:true, courses:0, hours:0, notes:"", paTemporal:"PB" };
    openReportEditor(user, person, r);
  };
}

function openReportEditor(user, person, report){
  const canEdit = canEditGroup(user, person.group);
  const isPR = !!person.roles?.pr;
  const isLockedByContinuo = !isPR && person.paContinuo && person.paContinuoSince && report.month >= person.paContinuoSince;

  const tipoOptions = [
    {v:"PB", t:"PB"},
    {v:"PA15", t:"PA 15"},
    {v:"PA30", t:"PA 30"},
  ];

  showModal(`
    <div class="row" style="justify-content:space-between;">
      <div>
        <h2 style="margin:0;">Informe mensual</h2>
        <p class="muted" style="margin:6px 0 0;"><b>${esc(person.fullName)}</b> · Grupo ${esc(person.group||"")} · ${esc(monthLabel(report.month))}</p>
      </div>
      <button class="secondary" id="close">Cerrar</button>
    </div>

    <hr />

    <div class="grid two">
      <div>
        <label>Participación en el ministerio
          <select id="participated" ${canEdit?"":"disabled"}>
            <option value="yes" ${report.participated?"selected":""}>Sí</option>
            <option value="no" ${!report.participated?"selected":""}>No</option>
          </select>
        </label>
      </div>

      <div>
        <label>Tipo del mes
          <select id="tipo" ${(canEdit && !isPR && !isLockedByContinuo)?"":"disabled"}>
            ${tipoOptions.map(o=>`<option value="${o.v}" ${(report.paTemporal||"PB")===o.v?"selected":""}>${o.t}</option>`).join("")}
          </select>
        </label>
      </div>

      <div>
        <label>Horas
          <input id="hours" type="number" min="0" step="1" value="${esc(report.hours ?? 0)}" ${canEdit?"":"disabled"} />
        </label>
      </div>

      <div>
        <label>Cursos bíblicos
          <input id="courses" type="number" min="0" step="1" value="${esc(report.courses ?? 0)}" ${canEdit?"":"disabled"} />
        </label>
      </div>

      <div class="row" style="align-items:flex-end;">
        <label class="chip"><input type="checkbox" id="paContinuo" ${person.paContinuo ? "checked":""} ${(!canEdit || isPR)?"disabled":""} /> PA de continuo</label>
        <div class="muted small">Si tildás, bloquea este mes y los siguientes.</div>
      </div>

      <div>
        <label>Notas
          <textarea id="notes" rows="3" ${canEdit?"":"disabled"}>${esc(report.notes ?? "")}</textarea>
        </label>
      </div>
    </div>

    <div class="actions" style="margin-top:12px;">
      <button id="save" ${canEdit?"":"disabled"}>Guardar</button>
      <button id="del" class="danger" ${canEdit?"":"disabled"}>Borrar mes</button>
      <span id="st" class="muted small"></span>
    </div>
  `);

  document.getElementById("close").onclick = hideModal;

  document.getElementById("save").onclick = async ()=>{
    const st = document.getElementById("st");
    st.textContent = "Guardando...";
    try{
      const participated = document.getElementById("participated").value === "yes";
      const paTemporal = isPR ? "PR" : document.getElementById("tipo").value;
      const hours = Number(document.getElementById("hours").value || 0);
      const courses = Number(document.getElementById("courses").value || 0);
      const notes = document.getElementById("notes").value.trim();
      const paContinuoChecked = document.getElementById("paContinuo").checked;

      if (!isPR){
        await updateDoc(doc(db, COLLECTIONS.PEOPLE, person.id), {
          paContinuo: paContinuoChecked,
          paContinuoSince: paContinuoChecked ? (person.paContinuoSince || report.month) : null
        });
      }

      await setDoc(doc(db, COLLECTIONS.REPORTS, reportDocId(person.id, report.month)), {
        personId: person.id,
        month: report.month,
        serviceYear: serviceYearFromYM(report.month),
        participated,
        paTemporal: isPR ? "PR" : paTemporal,
        hours,
        courses,
        notes,
        updatedAt: serverTimestamp()
      }, { merge:true });

      st.textContent = "Guardado ✅";
      setTimeout(()=>location.reload(), 350);
    }catch(e){
      console.error(e);
      st.textContent = "Error guardando. Revisá reglas.";
    }
  };

  document.getElementById("del").onclick = async ()=>{
    const ok = confirm("¿Borrar el informe de este mes?");
    if (!ok) return;
    const st = document.getElementById("st");
    st.textContent = "Borrando...";
    try{
      await deleteDoc(doc(db, COLLECTIONS.REPORTS, reportDocId(person.id, report.month)));
      st.textContent = "Borrado ✅";
      setTimeout(()=>location.reload(), 350);
    }catch(e){
      console.error(e);
      st.textContent = "Error borrando.";
    }
  };
}

/* RPC (listado) */
function personSectionKey(p){
  const isElderOrMS = !!(p.roles?.elder || p.roles?.ms);
  if (p.roles?.pr) return isElderOrMS ? "ANC_SM" : "PR";
  return isElderOrMS ? "ANC_SM" : "OTROS";
}
async function renderRPC(user){
  loading("S-21 RPC");
  subtitleEl.textContent = "Registros de publicador de la congregación";

  const people = await fetchPeopleAll();
  const activos = people.filter(p=>!p.inactive);
  const inactivos = people.filter(p=>p.inactive);

  const prs = activos.filter(p=>personSectionKey(p)==="PR").sort((a,b)=>a.fullName.localeCompare(b.fullName));
  const anc = activos.filter(p=>personSectionKey(p)==="ANC_SM").sort((a,b)=>a.fullName.localeCompare(b.fullName));
  const otros = activos.filter(p=>personSectionKey(p)==="OTROS").sort((a,b)=>a.fullName.localeCompare(b.fullName));

  const otrosByGroup = new Map();
  for (const p of otros){
    const g = String(p.group||"");
    if (!otrosByGroup.has(g)) otrosByGroup.set(g, []);
    otrosByGroup.get(g).push(p);
  }
  for (const [g, arr] of otrosByGroup) arr.sort((a,b)=>a.fullName.localeCompare(b.fullName));

  view(`
    <div class="row" style="justify-content:space-between;">
      <div>
        <h2>Registro de publicador de la congregación</h2>
        <p class="muted">Formularios S-21 archivados en Activos e Inactivos.</p>
      </div>
      ${canEditRPC(user) ? `<button id="addPerson">Agregar persona</button>` : ""}
    </div>

    <div class="grid two" style="margin-top:12px;">
      <div class="card" style="padding:14px;">
        <h3 style="margin:0 0 10px;">Activos</h3>

        <hr />
        <h3 style="margin:0 0 8px;">1) Precursores regulares</h3>
        ${prs.length ? `<ul>${prs.map(p=>`<li><a href="#/registro?id=${esc(p.id)}">${esc(p.fullName)}</a> <span class="muted">(G${esc(p.group||"")})</span></li>`).join("")}</ul>` : `<p class="muted">—</p>`}

        <hr />
        <h3 style="margin:0 0 8px;">2) Ancianos y Siervos ministeriales</h3>
        ${anc.length ? `<ul>${anc.map(p=>`<li><a href="#/registro?id=${esc(p.id)}">${esc(p.fullName)}</a> <span class="muted">(G${esc(p.group||"")})</span></li>`).join("")}</ul>` : `<p class="muted">—</p>`}

        <hr />
        <h3 style="margin:0 0 8px;">3) Demás publicadores (por grupo 1–7)</h3>
        ${[1,2,3,4,5,6,7].map(n=>{
          const g = String(n);
          const arr = otrosByGroup.get(g) || [];
          return `
            <div style="margin-top:10px;">
              <div class="row" style="justify-content:space-between;">
                <b>Grupo ${n}</b>
                <span class="muted small">${arr.length} personas</span>
              </div>
              ${arr.length ? `<ul>${arr.map(p=>`<li><a href="#/registro?id=${esc(p.id)}">${esc(p.fullName)}</a></li>`).join("")}</ul>` : `<p class="muted small">—</p>`}
            </div>
          `;
        }).join("")}
      </div>

      <div class="card" style="padding:14px;">
        <h3 style="margin:0 0 10px;">Inactivos</h3>
        <p class="muted small">Se mueven aquí al marcar “inactivo” en el registro del hermano.</p>
        <hr />
        ${inactivos.length ? `<ul>${inactivos.sort((a,b)=>a.fullName.localeCompare(b.fullName)).map(p=>`
          <li><a href="#/registro?id=${esc(p.id)}">${esc(p.fullName)}</a> <span class="muted">(G${esc(p.group||"")})</span></li>
        `).join("")}</ul>` : `<p class="muted">No hay inactivos.</p>`}
      </div>
    </div>
  `);

  if (canEditRPC(user)){
    document.getElementById("addPerson").onclick = ()=> openPersonEditor(null);
  }
}

async function openPersonEditor(existing){
  const p = existing || {
    id: null,
    fullName: "",
    group: "1",
    inactive: false,
    sex: "Hombre",
    birthDate: "",
    baptismDate: "",
    hope: "Otras ovejas",
    roles: { elder:false, ms:false, pr:false }
  };

  showModal(`
    <div class="row" style="justify-content:space-between;">
      <div>
        <h2 style="margin:0;">${p.id ? "Editar registro" : "Nueva persona"}</h2>
        <p class="muted" style="margin:6px 0 0;">Datos fijos (se cargan una sola vez).</p>
      </div>
      <button class="secondary" id="close">Cerrar</button>
    </div>
    <hr />

    <div class="grid three">
      <div>
        <label>Nombre y apellido
          <input id="fullName" value="${esc(p.fullName)}" placeholder="Ej: APELLIDO Nombre" />
        </label>
      </div>
      <div>
        <label>Grupo (1–7)
          <select id="group">
            ${[1,2,3,4,5,6,7].map(n=>`<option value="${n}" ${String(n)===String(p.group)?"selected":""}>${n}</option>`).join("")}
          </select>
        </label>
      </div>
      <div>
        <label>Sexo
          <select id="sex">
            <option ${p.sex==="Hombre"?"selected":""}>Hombre</option>
            <option ${p.sex==="Mujer"?"selected":""}>Mujer</option>
          </select>
        </label>
      </div>

      <div>
        <label>Fecha de nacimiento
          <input id="birthDate" value="${esc(p.birthDate||"")}" placeholder="DD/MM/AAAA" />
        </label>
      </div>

      <div>
        <label>Fecha de bautismo
          <input id="baptismDate" value="${esc(p.baptismDate||"")}" placeholder="DD/MM/AAAA" />
        </label>
      </div>

      <div>
        <label>Esperanza
          <select id="hope">
            <option ${p.hope==="Otras ovejas"?"selected":""}>Otras ovejas</option>
            <option ${p.hope==="Ungido"?"selected":""}>Ungido</option>
          </select>
        </label>
      </div>
    </div>

    <div class="row" style="margin-top:8px;">
      <label class="chip"><input type="checkbox" id="rElder" ${p.roles?.elder?"checked":""}/> Anciano</label>
      <label class="chip"><input type="checkbox" id="rMS" ${p.roles?.ms?"checked":""}/> Siervo ministerial</label>
      <label class="chip"><input type="checkbox" id="rPR" ${p.roles?.pr?"checked":""}/> Precursor regular (PR)</label>

      <label class="chip" style="margin-left:auto;"><input type="checkbox" id="inactive" ${p.inactive?"checked":""}/> Marcar como inactivo</label>
    </div>

    <div class="actions" style="margin-top:12px;">
      <button id="save">Guardar</button>
      ${p.id ? `<button id="del" class="danger">Borrar persona</button>` : ""}
      <span id="st" class="muted small"></span>
    </div>
  `);

  document.getElementById("close").onclick = hideModal;

  document.getElementById("save").onclick = async ()=>{
    const st = document.getElementById("st");
    const fullName = document.getElementById("fullName").value.trim();
    const group = document.getElementById("group").value;
    if (!fullName) return alert("Poné el nombre.");
    const payload = {
      fullName,
      group,
      sex: document.getElementById("sex").value,
      birthDate: document.getElementById("birthDate").value.trim(),
      baptismDate: document.getElementById("baptismDate").value.trim(),
      hope: document.getElementById("hope").value,
      inactive: document.getElementById("inactive").checked,
      roles: {
        elder: document.getElementById("rElder").checked,
        ms: document.getElementById("rMS").checked,
        pr: document.getElementById("rPR").checked
      },
      updatedAt: serverTimestamp()
    };
    st.textContent = "Guardando...";
    try{
      if (p.id){
        await updateDoc(doc(db, COLLECTIONS.PEOPLE, p.id), payload);
      }else{
        await addDoc(collection(db, COLLECTIONS.PEOPLE), { ...payload, createdAt: serverTimestamp(), paContinuo:false, paContinuoSince:null });
      }
      st.textContent = "Guardado ✅";
      setTimeout(()=>location.reload(), 400);
    }catch(e){
      console.error(e);
      st.textContent = "Error guardando.";
    }
  };

  if (p.id){
    document.getElementById("del").onclick = async ()=>{
      const ok = confirm("¿Borrar esta persona?");
      if (!ok) return;
      const st = document.getElementById("st");
      st.textContent = "Borrando...";
      try{
        await deleteDoc(doc(db, COLLECTIONS.PEOPLE, p.id));
        st.textContent = "Borrado ✅";
        setTimeout(()=>location.reload(), 400);
      }catch(e){
        console.error(e);
        st.textContent = "Error borrando.";
      }
    };
  }
}

/* Registro individual (sin PDF en este starter) */
async function renderRegistro(user){
  const id = getQueryParam("id");
  if (!id) return setHash("#/rpc");
  loading("Registro");

  const psnap = await getDoc(doc(db, COLLECTIONS.PEOPLE, id));
  if (!psnap.exists()) return view("<h2>No encontré la persona</h2>");
  const person = { id: psnap.id, ...psnap.data() };

  const currentSY = serviceYearFromYM(currentYM());
  const sy = Number(getQueryParam("sy") || currentSY);
  const months = serviceYearMonths(sy);

  let reports = await fetchReportsForPersonServiceYear(person.id, sy);
  if (!reports){
    const snaps = await Promise.all(months.map(ym=>getDoc(doc(db, COLLECTIONS.REPORTS, reportDocId(person.id, ym)))));
    reports = new Map();
    snaps.forEach((s,i)=>{ if (s.exists()) reports.set(months[i], s.data()); });
  }

  subtitleEl.textContent = "Registro individual";
  view(`
    <div class="row" style="justify-content:space-between;">
      <div>
        <h2>Registro individual S-21</h2>
        <p class="muted"><b>${esc(person.fullName)}</b> · Grupo ${esc(person.group||"")}</p>
      </div>
      <div class="row">
        <label style="min-width:220px;">Año de servicio
          <select id="sy">
            ${[currentSY, currentSY-1].map(y=>`<option value="${y}" ${y===sy?"selected":""}>${y}</option>`).join("")}
          </select>
        </label>
        <button id="goSy" class="secondary">Ver</button>
      </div>
    </div>

    <hr />

    <div class="tableWrap">
      <table>
        <thead>
          <tr><th>Mes</th><th>Participó</th><th>Tipo</th><th>Cursos</th><th>Horas</th><th>Notas</th></tr>
        </thead>
        <tbody>
          ${months.map(ym=>{
            const r = reports.get(ym);
            const ok = !!r;
            const tipo = ok ? displayTipo(person, {...r, month:ym}) : "—";
            return `
              <tr>
                <td>${esc(monthLabel(ym))}</td>
                <td>${ok ? (r.participated ? "Sí" : "No") : "<span class='muted'>—</span>"}</td>
                <td>${ok ? `<span class="chip">${esc(tipo)}</span>` : "<span class='muted'>—</span>"}</td>
                <td>${ok ? esc(r.courses ?? 0) : "<span class='muted'>—</span>"}</td>
                <td>${ok ? esc(r.hours ?? 0) : "<span class='muted'>—</span>"}</td>
                <td>${ok ? esc(r.notes ?? "") : "<span class='muted'>—</span>"}</td>
              </tr>
            `;
          }).join("")}
        </tbody>
      </table>
    </div>
  `);

  document.getElementById("goSy").onclick = ()=>{
    const v = Number(document.getElementById("sy").value);
    setHash("#/registro", { id: person.id, sy: v });
  };
}

/* Totales (simple) */
async function renderTotales(user){
  const month = getQueryParam("month") || currentYM();
  loading("TOTALES");
  subtitleEl.textContent = "Totales mensuales";

  const snap = await getDoc(doc(db, COLLECTIONS.TOTALS, month));
  const t = snap.exists() ? snap.data() : {};
  const canEdit = canEditAttendance(user);

  view(`
    <div class="row" style="justify-content:space-between;">
      <div>
        <h2>TOTALES · ${esc(monthLabel(month))}</h2>
        <p class="muted">Totales combinados por categoría y asistencia.</p>
      </div>
      <div class="row">
        <label style="min-width:220px;">Mes (YYYY-MM)
          <input id="m" value="${esc(month)}" />
        </label>
        <button id="go" class="secondary">Ver</button>
      </div>
    </div>

    <hr />

    <div class="grid two">
      <div class="card" style="padding:14px;">
        <h3 style="margin:0 0 10px;">Totales</h3>
        <div class="grid two">
          <label>Publicadores
            <input id="pub_count" type="number" min="0" value="${esc(t.pub_count ?? "")}" ${canEdit?"":"disabled"} />
          </label>
          <label>Horas
            <input id="pub_hours" type="number" min="0" value="${esc(t.pub_hours ?? "")}" ${canEdit?"":"disabled"} />
          </label>
        </div>
      </div>
    </div>

    <div class="actions" style="margin-top:12px;">
      <button id="save" ${canEdit?"":"disabled"}>Guardar</button>
      <span id="st" class="muted small"></span>
    </div>
  `);

  document.getElementById("go").onclick = ()=>{
    const m = document.getElementById("m").value.trim();
    if (!ymRe.test(m)) return alert("Mes inválido.");
    setHash("#/totales", { month:m });
  };

  document.getElementById("save").onclick = async ()=>{
    const st = document.getElementById("st");
    st.textContent = "Guardando...";
    try{
      const payload = {
        month,
        pub_count: Number(document.getElementById("pub_count").value || 0),
        pub_hours: Number(document.getElementById("pub_hours").value || 0),
        updatedAt: serverTimestamp()
      };
      await setDoc(doc(db, COLLECTIONS.TOTALS, month), payload, { merge:true });
      st.textContent = "Guardado ✅";
      setTimeout(()=>st.textContent="", 1200);
    }catch(e){
      console.error(e);
      st.textContent = "Error guardando.";
    }
  };
}

async function renderPerfil(user){
  subtitleEl.textContent = "Perfil";
  view(`
    <div class="card" style="padding:14px;">
      <h2>Perfil</h2>
      <p class="muted">Modo secretario (sin login).</p>
      <div class="row"><span class="chip">${esc(user.role)}</span><span class="muted">${esc(user.name)}</span></div>
    </div>
  `);
}

async function renderAjustes(user){
  subtitleEl.textContent = "Ajustes";
  view(`
    <div class="card" style="padding:14px;">
      <h2>Ajustes</h2>
      <p class="muted">En este starter dejamos ajustes para el próximo paso.</p>
    </div>
  `);
}

/* Router */
async function router(){
  setActiveNav();
  const path = (location.hash || "#/informes").split("?")[0];
  const user = await ensureLogin();

  try{
    if (path === "#/informes") return await renderInformes(user);
    if (path === "#/rpc") return await renderRPC(user);
    if (path === "#/registro") return await renderRegistro(user);
    if (path === "#/totales") return await renderTotales(user);
    if (path === "#/perfil") return await renderPerfil(user);
    if (path === "#/ajustes") return await renderAjustes(user);
    return setHash("#/informes");
  }catch(e){
    console.error(e);
    view(`<div class="card" style="padding:14px;"><h2>Error</h2><p class="muted">${esc(e?.message || e)}</p></div>`);
  }
}

window.addEventListener("hashchange", router);
router();
