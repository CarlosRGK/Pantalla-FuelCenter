(() => {
  "use strict";

  var STORAGE_KEY = "rutarentable:data:v1";
  var DEFAULT_CONFIG = {
    costoDesgastePorKm: 100,
    metaMinimaPorHora: 3000
  };

  var CATEGORIAS = [
    { id: "combustible", label: "Combustible", icon: "⛽" },
    { id: "tag_peaje", label: "TAG / Peaje", icon: "🛣️" },
    { id: "estacionamiento", label: "Estacionamiento", icon: "🅿️" },
    { id: "lavado", label: "Lavado", icon: "🧽" },
    { id: "alimentacion", label: "Alimentación", icon: "🍔" },
    { id: "otro", label: "Otro", icon: "📦" }
  ];

  var CLP = new Intl.NumberFormat("es-CL", { style: "currency", currency: "CLP", maximumFractionDigits: 0 });

  var state = { data: loadData(), dashboardPeriod: "hoy" };
  var liveTimer = null;

  // ---------- Storage ----------

  function generateId() {
    return "j_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  }

  function toIsoGuess(fecha, hora) {
    try {
      var d = new Date((fecha || todayStr()) + "T" + (hora || "00:00") + ":00");
      if (isNaN(d.getTime())) throw new Error("invalid");
      return d.toISOString();
    } catch (e) {
      return new Date().toISOString();
    }
  }

  // Migra una jornada del modelo v1 (un solo registro con hora término, km
  // final e ingresos ya incluidos) al modelo v2 (abierta/cerrada + bitácora
  // de gastos). No se pierde ningún monto: cada gasto plano se convierte en
  // un movimiento individual de la bitácora.
  function migrateJornadaV1(j) {
    var gastos = [];
    function pushIfPositive(categoria, monto) {
      var m = Number(monto) || 0;
      if (m > 0) {
        gastos.push({
          id: generateId(),
          ts: toIsoGuess(j.fecha, j.horaInicio),
          categoria: categoria,
          monto: m,
          observacion: ""
        });
      }
    }
    pushIfPositive("combustible", j.combustible);
    pushIfPositive("tag_peaje", j.tagPeajes);
    pushIfPositive("otro", j.otrosGastos);

    return {
      id: j.id || generateId(),
      estado: "cerrada",
      fecha: j.fecha || todayStr(),
      horaInicio: j.horaInicio || "00:00",
      kmInicial: Number(j.kmInicial) || 0,
      gastos: gastos,
      horaFin: j.horaTermino || j.horaInicio || "00:00",
      kmFinal: Number(j.kmFinal) || 0,
      ingresoUber: Number(j.ingreso) || 0,
      propinasOtros: 0,
      observacionFinal: j.observaciones || ""
    };
  }

  function normalizeJornadas(list) {
    if (!Array.isArray(list)) return [];
    var seenAbierta = false;
    var result = [];
    list.forEach(function (raw) {
      if (!raw) return;
      var j = raw.estado ? raw : migrateJornadaV1(raw);
      if (!j.id) return;
      if (j.estado === "abierta") {
        if (seenAbierta) return; // salvaguarda: nunca más de una jornada abierta
        seenAbierta = true;
      }
      if (!Array.isArray(j.gastos)) j.gastos = [];
      result.push(j);
    });
    return result;
  }

  function loadData() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { jornadas: [], config: Object.assign({}, DEFAULT_CONFIG) };
      var parsed = JSON.parse(raw);
      var rawList = Array.isArray(parsed.jornadas) ? parsed.jornadas : [];
      var needsMigration = rawList.some(function (j) { return j && !j.estado; });
      var data = {
        jornadas: normalizeJornadas(rawList),
        config: Object.assign({}, DEFAULT_CONFIG, parsed.config || {})
      };
      if (needsMigration) localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
      return data;
    } catch (e) {
      return { jornadas: [], config: Object.assign({}, DEFAULT_CONFIG) };
    }
  }

  function saveData(data) {
    state.data = data;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  }

  // ---------- Date helpers ----------

  function localDateStr(d) {
    var y = d.getFullYear();
    var m = String(d.getMonth() + 1).padStart(2, "0");
    var day = String(d.getDate()).padStart(2, "0");
    return y + "-" + m + "-" + day;
  }

  function todayStr() {
    return localDateStr(new Date());
  }

  function nowTimeStr() {
    var d = new Date();
    return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
  }

  function weekRange(d) {
    d = d || new Date();
    var day = d.getDay(); // 0 = domingo .. 6 = sabado
    var diffToMonday = day === 0 ? -6 : 1 - day;
    var monday = new Date(d);
    monday.setDate(d.getDate() + diffToMonday);
    var sunday = new Date(monday);
    sunday.setDate(monday.getDate() + 6);
    return [localDateStr(monday), localDateStr(sunday)];
  }

  function fmtFecha(iso) {
    try {
      var d = new Date(iso + "T00:00:00");
      var s = d.toLocaleDateString("es-CL", { weekday: "short", day: "2-digit", month: "short" });
      return s.charAt(0).toUpperCase() + s.slice(1);
    } catch (e) {
      return iso;
    }
  }

  function fmtHoraTs(ts) {
    try {
      var d = new Date(ts);
      return String(d.getHours()).padStart(2, "0") + ":" + String(d.getMinutes()).padStart(2, "0");
    } catch (e) {
      return "";
    }
  }

  // ---------- Calculations ----------

  function parseTimeToMinutes(t) {
    var parts = (t || "0:0").split(":");
    return (Number(parts[0]) || 0) * 60 + (Number(parts[1]) || 0);
  }

  function computeHoras(horaInicio, horaTermino) {
    var start = parseTimeToMinutes(horaInicio);
    var end = parseTimeToMinutes(horaTermino);
    var diff = end - start;
    if (diff <= 0) diff += 24 * 60;
    return diff / 60;
  }

  function elapsedStr(fecha, horaInicio) {
    try {
      var start = new Date((fecha || todayStr()) + "T" + (horaInicio || "00:00") + ":00");
      var diffMs = Date.now() - start.getTime();
      if (isNaN(diffMs) || diffMs < 0) diffMs = 0;
      var totalMin = Math.floor(diffMs / 60000);
      var hh = Math.floor(totalMin / 60);
      var mm = totalMin % 60;
      return hh + "h " + mm + "m";
    } catch (e) {
      return "—";
    }
  }

  function semaforoFor(gananciaHora, config) {
    if (gananciaHora === null || gananciaHora === undefined) return "gris";
    if (gananciaHora < 0) return "rojo";
    if (gananciaHora < (Number(config.metaMinimaPorHora) || 0)) return "amarillo";
    return "verde";
  }

  function gastosTotal(j) {
    return (j.gastos || []).reduce(function (s, g) { return s + (Number(g.monto) || 0); }, 0);
  }

  // Solo se calcula rentabilidad para jornadas cerradas: recién ahí existen
  // km final, hora de término e ingresos.
  function computeJornadaCerrada(j, config) {
    var horas = computeHoras(j.horaInicio, j.horaFin);
    var km = Math.max(0, (Number(j.kmFinal) || 0) - (Number(j.kmInicial) || 0));
    var totalGastos = gastosTotal(j);
    var ingresoUber = Number(j.ingresoUber) || 0;
    var propinasOtros = Number(j.propinasOtros) || 0;
    var ingresoBruto = ingresoUber + propinasOtros;
    var costoDesgaste = km * (Number(config.costoDesgastePorKm) || 0);
    var costoTotal = totalGastos + costoDesgaste;
    var gananciaNeta = ingresoBruto - costoTotal;
    var gananciaHora = horas > 0 ? gananciaNeta / horas : null;
    var gananciaKm = km > 0 ? gananciaNeta / km : null;
    var margen = ingresoBruto > 0 ? (gananciaNeta / ingresoBruto) * 100 : null;
    return {
      horas: horas, km: km, totalGastos: totalGastos, ingresoUber: ingresoUber,
      propinasOtros: propinasOtros, ingresoBruto: ingresoBruto, costoDesgaste: costoDesgaste,
      costoTotal: costoTotal, gananciaNeta: gananciaNeta, gananciaHora: gananciaHora,
      gananciaKm: gananciaKm, margen: margen, semaforo: semaforoFor(gananciaHora, config)
    };
  }

  function aggregate(jornadasCerradasList, config) {
    var ingresos = 0, costos = 0, ganancia = 0, horas = 0, km = 0;
    jornadasCerradasList.forEach(function (j) {
      var c = computeJornadaCerrada(j, config);
      ingresos += c.ingresoBruto;
      costos += c.costoTotal;
      ganancia += c.gananciaNeta;
      horas += c.horas;
      km += c.km;
    });
    var gananciaHora = horas > 0 ? ganancia / horas : null;
    var gananciaKm = km > 0 ? ganancia / km : null;
    return {
      ingresos: ingresos, costos: costos, ganancia: ganancia, horas: horas, km: km,
      gananciaHora: gananciaHora, gananciaKm: gananciaKm, count: jornadasCerradasList.length,
      semaforo: semaforoFor(gananciaHora, config)
    };
  }

  // ---------- Formatting ----------

  function money(n) { return CLP.format(Math.round(n || 0)); }
  function fmtHoras(h) {
    if (h === null || h === undefined) return "—";
    var totalMin = Math.round(h * 60);
    var hh = Math.floor(totalMin / 60);
    var mm = totalMin % 60;
    return hh + "h " + mm + "m";
  }
  function fmtKm(km) {
    if (km === null || km === undefined) return "—";
    return Number(km).toFixed(1) + " km";
  }
  function fmtPerHora(n) { return n === null || n === undefined ? "—" : money(n) + "/h"; }
  function fmtPerKm(n) { return n === null || n === undefined ? "—" : money(n) + "/km"; }
  function fmtPct(p) { return p === null || p === undefined ? "—" : p.toFixed(0) + "%"; }
  function badgeText(s) {
    if (s === "verde") return "🟢 Rentable";
    if (s === "amarillo") return "🟡 Marginal";
    if (s === "rojo") return "🔴 No rentable";
    return "⚪ Sin datos";
  }
  function badgeClass(s) { return "badge badge-" + (s === "gris" ? "gris" : s); }
  function escapeHtml(str) {
    return String(str == null ? "" : str).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function errorBox(errors) {
    return '<div class="error-box">' + errors.map(escapeHtml).join("<br>") + "</div>";
  }
  function categoriaInfo(id) {
    for (var i = 0; i < CATEGORIAS.length; i++) {
      if (CATEGORIAS[i].id === id) return CATEGORIAS[i];
    }
    return { id: "otro", label: "Otro", icon: "📦" };
  }

  // ---------- Toast ----------

  var toastTimer;
  function toast(msg) {
    var el = document.getElementById("toast");
    el.textContent = msg;
    el.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove("show"); }, 2200);
  }

  // ---------- Data helpers ----------

  function jornadasCerradas() {
    return state.data.jornadas.filter(function (j) { return j.estado === "cerrada"; });
  }

  function getJornadaAbierta() {
    return state.data.jornadas.find(function (j) { return j.estado === "abierta"; });
  }

  function findJornada(id) {
    return state.data.jornadas.find(function (j) { return j.id === id; });
  }

  function sortedJornadasCerradas() {
    return jornadasCerradas().slice().sort(function (a, b) {
      var ka = (a.fecha || "") + (a.horaInicio || "");
      var kb = (b.fecha || "") + (b.horaInicio || "");
      return kb.localeCompare(ka);
    });
  }

  function filterForPeriod(period, list) {
    if (period === "hoy") {
      var t = todayStr();
      return list.filter(function (j) { return j.fecha === t; });
    }
    if (period === "semana") {
      var range = weekRange(new Date());
      return list.filter(function (j) { return j.fecha >= range[0] && j.fecha <= range[1]; });
    }
    return list;
  }

  // ---------- Views: Dashboard ----------

  function renderDashboard() {
    var abierta = getJornadaAbierta();
    var cerradas = jornadasCerradas();
    var period = state.dashboardPeriod;
    var filtered = filterForPeriod(period, cerradas);
    var agg = aggregate(filtered, state.data.config);
    var periods = [["hoy", "Hoy"], ["semana", "Semana"], ["total", "Total"]];

    var tabsHtml = periods.map(function (p) {
      return '<button data-action="period" data-period="' + p[0] + '" class="' + (p[0] === period ? "active" : "") + '">' + p[1] + "</button>";
    }).join("");

    var topHtml = abierta ? renderOpenCard(abierta) : renderStartCta();

    var statsHtml;
    if (cerradas.length === 0) {
      statsHtml = '<div class="card empty-state">Aún no hay jornadas cerradas.' +
        (abierta ? "" : "<br>Toca <strong>INICIAR JORNADA</strong> para comenzar. 🚗") + "</div>";
    } else {
      var gananciaClass = agg.ganancia >= 0 ? "positive" : "negative";
      statsHtml = (
        '<div class="period-tabs">' + tabsHtml + "</div>" +
        '<div class="card">' +
          '<div class="section-title">Resumen — ' + (period === "hoy" ? "Hoy" : period === "semana" ? "Esta semana" : "Total acumulado") + "</div>" +
          '<div class="stat-grid">' +
            stat("Ingresos", money(agg.ingresos)) +
            stat("Costos", money(agg.costos)) +
            stat("Ganancia neta", money(agg.ganancia), gananciaClass, true) +
            stat("Horas trabajadas", fmtHoras(agg.horas)) +
            stat("Kilómetros", fmtKm(agg.km)) +
            stat("Ganancia neta/hora", fmtPerHora(agg.gananciaHora)) +
            stat("Ganancia neta/km", fmtPerKm(agg.gananciaKm)) +
            stat("Jornadas cerradas", String(agg.count)) +
          "</div>" +
          (agg.gananciaHora !== null ?
            '<div style="margin-top:12px;text-align:center;"><span class="' + badgeClass(agg.semaforo) + '">' + badgeText(agg.semaforo) + "</span></div>"
            : "") +
        "</div>"
      );
    }

    return topHtml + statsHtml + '<div class="card"><a class="btn btn-secondary btn-block" href="#/uber">Conciliar captura Uber</a><a class="btn btn-secondary btn-block" href="#/mensual">Informe mensual</a></div>';
  }

  function renderOpenCard(j) {
    var total = gastosTotal(j);
    return (
      '<div class="card open-card">' +
        '<div class="open-badge">🟢 JORNADA EN CURSO</div>' +
        '<div class="stat-grid" style="margin-top:10px;">' +
          stat("Hora inicio", escapeHtml(j.horaInicio)) +
          stat("Km inicial", fmtKm(j.kmInicial)) +
          stat("Tiempo transcurrido", elapsedStr(j.fecha, j.horaInicio)) +
          stat("Gastos acumulados", money(total)) +
        "</div>" +
        '<button class="btn btn-primary btn-block" style="margin-top:12px;" data-action="ir-agregar-gasto">+ Agregar gasto</button>' +
        '<button class="btn btn-secondary btn-block" style="margin-top:10px;" data-action="ir-bitacora">Ver bitácora (' + (j.gastos || []).length + ')</button>' +
        '<button class="btn btn-cerrar btn-block" style="margin-top:10px;" data-action="ir-cerrar">CERRAR JORNADA</button>' +
      "</div>"
    );
  }

  function renderStartCta() {
    return (
      '<div class="card start-card">' +
        '<div class="section-title">¿Vas a empezar a trabajar?</div>' +
        '<button class="btn btn-primary" data-action="ir-iniciar">INICIAR JORNADA</button>' +
      "</div>"
    );
  }

  function stat(label, value, extraClass, wide) {
    return (
      '<div class="stat' + (wide ? " wide" : "") + '">' +
        '<div class="label">' + escapeHtml(label) + "</div>" +
        '<div class="value' + (extraClass ? " " + extraClass : "") + '">' + value + "</div>" +
      "</div>"
    );
  }

  function attachDashboardEvents(root) {
    root.querySelectorAll('[data-action="period"]').forEach(function (btn) {
      btn.addEventListener("click", function () {
        state.dashboardPeriod = btn.getAttribute("data-period");
        renderApp();
      });
    });
  }

  // ---------- Views: Iniciar jornada ----------

  function renderIniciar() {
    var lastClosed = sortedJornadasCerradas()[0];
    var prefillKm = lastClosed && lastClosed.kmFinal !== undefined ? lastClosed.kmFinal : "";
    return (
      '<form class="card" id="iniciar-form" novalidate>' +
        '<div class="section-title">Iniciar jornada</div>' +
        '<div id="iniciar-error"></div>' +
        '<div class="field"><label>Fecha</label><div style="padding:10px 0;font-weight:700;">' + fmtFecha(todayStr()) + "</div></div>" +
        '<div class="field"><label for="i-hora">Hora de inicio</label>' +
          '<input type="time" id="i-hora" value="' + escapeHtml(nowTimeStr()) + '" required></div>' +
        '<div class="field"><label for="i-km">Kilometraje inicial</label>' +
          '<input type="number" inputmode="decimal" min="0" step="0.1" id="i-km" placeholder="0" value="' + escapeHtml(prefillKm) + '" required></div>' +
        '<button type="submit" class="btn btn-primary">INICIAR JORNADA</button>' +
      "</form>"
    );
  }

  function attachIniciarEvents(root) {
    var form = root.querySelector("#iniciar-form");
    if (!form) return;
    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      if (getJornadaAbierta()) { toast("Ya existe una jornada en curso."); location.hash = "#/jornada"; return; }

      var errBox = document.getElementById("iniciar-error");
      errBox.innerHTML = "";
      var hora = document.getElementById("i-hora").value;
      var km = document.getElementById("i-km").value;

      var errors = [];
      if (!hora) errors.push("Indica la hora de inicio.");
      if (km === "" || Number(km) < 0) errors.push("Indica el kilometraje inicial.");
      if (errors.length) { errBox.innerHTML = errorBox(errors); return; }

      var data = state.data;
      var j = {
        id: generateId(), estado: "abierta", fecha: todayStr(),
        horaInicio: hora, kmInicial: Number(km), gastos: []
      };
      data.jornadas.push(j);
      saveData(data);
      toast("Jornada iniciada ✅");
      location.hash = "#/dashboard";
    });
  }

  // ---------- Views: Jornada abierta (bitácora) ----------

  function renderJornadaAbierta(j) {
    var gastos = (j.gastos || []).slice().sort(function (a, b) { return (b.ts || "").localeCompare(a.ts || ""); });
    var total = gastosTotal(j);
    var listHtml = gastos.length
      ? gastos.map(function (g) { return gastoItemHtml(g, true); }).join("")
      : '<div class="card empty-state">Sin gastos registrados todavía.</div>';

    return (
      '<div class="card open-card">' +
        '<div class="open-badge">🟢 JORNADA EN CURSO</div>' +
        '<div class="stat-grid" style="margin-top:10px;">' +
          stat("Hora inicio", escapeHtml(j.horaInicio)) +
          stat("Km inicial", fmtKm(j.kmInicial)) +
          stat("Tiempo transcurrido", elapsedStr(j.fecha, j.horaInicio)) +
          stat("Total gastos", money(total)) +
        "</div>" +
      "</div>" +
      '<button class="btn btn-primary btn-block" data-action="ir-agregar-gasto">+ Agregar gasto</button>' +
      '<button class="btn btn-cerrar btn-block" style="margin-top:10px;margin-bottom:16px;" data-action="ir-cerrar">CERRAR JORNADA</button>' +
      '<div class="section-title">Bitácora de gastos</div>' +
      listHtml
    );
  }

  function gastoItemHtml(g, editable) {
    var info = categoriaInfo(g.categoria);
    var action = editable ? ' data-action="editar-gasto" data-id="' + g.id + '"' : "";
    return (
      '<div class="jornada-item"' + action + '>' +
        '<div class="left">' +
          '<div class="fecha">' + info.icon + " " + escapeHtml(info.label) + "</div>" +
          '<div class="sub">' + fmtHoraTs(g.ts) + (g.observacion ? " · " + escapeHtml(g.observacion) : "") + "</div>" +
        "</div>" +
        '<div class="right"><div class="ganancia">' + money(g.monto) + "</div></div>" +
      "</div>"
    );
  }

  // ---------- Views: Formulario de gasto ----------

  function renderGastoForm(jornada, gastoId) {
    var editing = !!gastoId;
    var g = editing ? (jornada.gastos || []).find(function (x) { return x.id === gastoId; }) : null;
    var selectedCat = editing && g ? g.categoria : "combustible";

    var chipsHtml = CATEGORIAS.map(function (c) {
      return '<button type="button" class="chip' + (c.id === selectedCat ? " selected" : "") + '" data-cat="' + c.id + '">' + c.icon + " " + escapeHtml(c.label) + "</button>";
    }).join("");

    return (
      '<a class="back-link" data-action="volver-jornada">‹ Volver</a>' +
      '<form class="card" id="gasto-form" novalidate>' +
        '<div class="section-title">' + (editing ? "Editar gasto" : "Agregar gasto") + "</div>" +
        '<div id="gasto-error"></div>' +
        '<div class="field"><label>Categoría</label>' +
          '<div class="chip-group" id="chip-group">' + chipsHtml + "</div>" +
          '<input type="hidden" id="g-cat" value="' + escapeHtml(selectedCat) + '"></div>' +
        '<div class="field"><label for="g-monto">Monto (CLP)</label>' +
          '<input type="number" inputmode="numeric" min="0" step="1" id="g-monto" placeholder="0" value="' + (editing && g ? escapeHtml(g.monto) : "") + '" required></div>' +
        '<div class="field"><label for="g-obs">Observación (opcional)</label>' +
          '<input type="text" id="g-obs" placeholder="Ej: bencinera Shell" value="' + (editing && g ? escapeHtml(g.observacion || "") : "") + '"></div>' +
        '<button type="submit" class="btn btn-primary">' + (editing ? "Guardar cambios" : "Agregar gasto") + "</button>" +
        (editing ? '<button type="button" class="btn btn-danger btn-block" id="btn-eliminar-gasto" style="margin-top:10px;">Eliminar gasto</button>' : "") +
      "</form>"
    );
  }

  function attachGastoFormEvents(root, jornadaId, gastoId) {
    var form = root.querySelector("#gasto-form");
    if (!form) return;

    var chipGroup = root.querySelector("#chip-group");
    var catInput = root.querySelector("#g-cat");
    if (chipGroup) {
      chipGroup.addEventListener("click", function (ev) {
        var chip = ev.target.closest(".chip");
        if (!chip) return;
        chipGroup.querySelectorAll(".chip").forEach(function (c) { c.classList.remove("selected"); });
        chip.classList.add("selected");
        catInput.value = chip.getAttribute("data-cat");
      });
    }

    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var errBox = document.getElementById("gasto-error");
      errBox.innerHTML = "";

      var categoria = catInput.value;
      var monto = document.getElementById("g-monto").value;
      var obs = document.getElementById("g-obs").value.trim();

      var errors = [];
      if (!categoria) errors.push("Selecciona una categoría.");
      if (monto === "" || Number(monto) <= 0) errors.push("Indica un monto mayor a 0.");
      if (errors.length) { errBox.innerHTML = errorBox(errors); return; }

      var data = state.data;
      var jornada = data.jornadas.find(function (j) { return j.id === jornadaId; });
      if (!jornada || jornada.estado !== "abierta") {
        toast("La jornada ya no está abierta.");
        location.hash = "#/dashboard";
        return;
      }

      if (gastoId) {
        var existing = jornada.gastos.find(function (x) { return x.id === gastoId; });
        if (existing) {
          existing.categoria = categoria;
          existing.monto = Number(monto);
          existing.observacion = obs;
        }
      } else {
        jornada.gastos.push({
          id: generateId(), ts: new Date().toISOString(),
          categoria: categoria, monto: Number(monto), observacion: obs
        });
      }
      saveData(data);
      toast(gastoId ? "Gasto actualizado ✅" : "Gasto agregado ✅");
      location.hash = "#/jornada";
    });

    var delBtn = root.querySelector("#btn-eliminar-gasto");
    if (delBtn) {
      delBtn.addEventListener("click", function () {
        var ok = window.confirm("¿Eliminar este gasto?");
        if (!ok) return;
        var data = state.data;
        var jornada = data.jornadas.find(function (j) { return j.id === jornadaId; });
        if (jornada) {
          jornada.gastos = jornada.gastos.filter(function (x) { return x.id !== gastoId; });
          saveData(data);
          toast("Gasto eliminado");
        }
        location.hash = "#/jornada";
      });
    }
  }

  // ---------- Views: Cerrar jornada (y editar cierre) ----------

  function renderCerrarForm(j, editing) {
    var horaFinDefault = editing ? j.horaFin : nowTimeStr();
    var kmFinalDefault = editing ? j.kmFinal : "";
    var ingresoDefault = editing ? j.ingresoUber : "";
    var propinasDefault = editing ? (j.propinasOtros || 0) : "";
    var obsDefault = editing ? (j.observacionFinal || "") : "";

    var startFieldsHtml;
    if (editing) {
      startFieldsHtml =
        '<div class="field-row">' +
          '<div class="field"><label for="c-horaini">Hora inicio</label>' +
            '<input type="time" id="c-horaini" value="' + escapeHtml(j.horaInicio) + '" required></div>' +
          '<div class="field"><label for="c-kmini">Km inicial</label>' +
            '<input type="number" inputmode="decimal" min="0" step="0.1" id="c-kmini" value="' + escapeHtml(j.kmInicial) + '" required></div>' +
        "</div>";
    } else {
      startFieldsHtml =
        '<div class="stat-grid" style="margin-bottom:14px;">' +
          stat("Hora inicio", escapeHtml(j.horaInicio)) +
          stat("Km inicial", fmtKm(j.kmInicial)) +
        "</div>";
    }

    return (
      '<a class="back-link" data-action="' + (editing ? "volver-detalle" : "volver-jornada") + '" data-id="' + j.id + '">‹ Volver</a>' +
      '<form class="card" id="cerrar-form" novalidate>' +
        '<div class="section-title">' + (editing ? "Editar cierre de jornada" : "Cerrar jornada") + "</div>" +
        '<div id="cerrar-error"></div>' +
        startFieldsHtml +
        '<div class="field-row">' +
          '<div class="field"><label for="c-horafin">Hora de término</label>' +
            '<input type="time" id="c-horafin" value="' + escapeHtml(horaFinDefault) + '" required></div>' +
          '<div class="field"><label for="c-kmfin">Km final</label>' +
            '<input type="number" inputmode="decimal" min="0" step="0.1" id="c-kmfin" placeholder="0" value="' + escapeHtml(kmFinalDefault) + '" required></div>' +
        "</div>" +
        '<div class="field"><label for="c-ingreso">Ingreso Uber (CLP)</label>' +
          '<input type="number" inputmode="numeric" min="0" step="1" id="c-ingreso" placeholder="0" value="' + escapeHtml(ingresoDefault) + '" required></div>' +
        '<div class="field"><label for="c-propinas">Propinas / otros ingresos (CLP, opcional)</label>' +
          '<input type="number" inputmode="numeric" min="0" step="1" id="c-propinas" placeholder="0" value="' + escapeHtml(propinasDefault) + '"></div>' +
        '<div class="field"><label for="c-obs">Observación final (opcional)</label>' +
          '<textarea id="c-obs" placeholder="Ej: jornada tranquila, poco tráfico...">' + escapeHtml(obsDefault) + "</textarea></div>" +
        '<button type="submit" class="btn btn-cerrar btn-block">' + (editing ? "Guardar cambios" : "CONFIRMAR CIERRE") + "</button>" +
      "</form>"
    );
  }

  function attachCerrarFormEvents(root, jornadaId, editing) {
    var form = root.querySelector("#cerrar-form");
    if (!form) return;

    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var errBox = document.getElementById("cerrar-error");
      errBox.innerHTML = "";

      var data = state.data;
      var jornada = data.jornadas.find(function (j) { return j.id === jornadaId; });
      if (!jornada) { toast("Jornada no encontrada."); location.hash = "#/historial"; return; }

      var horaInicio = editing ? document.getElementById("c-horaini").value : jornada.horaInicio;
      var kmInicial = editing ? document.getElementById("c-kmini").value : jornada.kmInicial;
      var horaFin = document.getElementById("c-horafin").value;
      var kmFinal = document.getElementById("c-kmfin").value;
      var ingresoUber = document.getElementById("c-ingreso").value;
      var propinasOtros = document.getElementById("c-propinas").value || 0;
      var observacionFinal = document.getElementById("c-obs").value.trim();

      var errors = [];
      if (editing && !horaInicio) errors.push("Indica la hora de inicio.");
      if (editing && (kmInicial === "" || Number(kmInicial) < 0)) errors.push("Indica el kilometraje inicial.");
      if (!horaFin) errors.push("Indica la hora de término.");
      if (kmFinal === "" || Number(kmFinal) < 0) errors.push("Indica el kilometraje final.");
      if (ingresoUber === "" || Number(ingresoUber) < 0) errors.push("Indica el ingreso Uber (0 o más).");
      if (kmFinal !== "" && Number(kmFinal) < Number(kmInicial)) {
        errors.push("El kilometraje final no puede ser menor que el inicial.");
      }

      if (errors.length) {
        errBox.innerHTML = errorBox(errors);
        errBox.scrollIntoView({ behavior: "smooth", block: "center" });
        return;
      }

      if (!editing) {
        var ok = window.confirm("¿Confirmas cerrar la jornada? No podrás seguir agregando gastos después de esto.");
        if (!ok) return;
      }

      jornada.horaInicio = horaInicio;
      jornada.kmInicial = Number(kmInicial);
      jornada.horaFin = horaFin;
      jornada.kmFinal = Number(kmFinal);
      jornada.ingresoUber = Number(ingresoUber);
      jornada.propinasOtros = Number(propinasOtros);
      jornada.observacionFinal = observacionFinal;
      jornada.estado = "cerrada";

      saveData(data);
      toast(editing ? "Jornada actualizada ✅" : "Jornada cerrada ✅");
      location.hash = "#/detalle/" + jornada.id;
    });
  }

  // ---------- Views: Historial ----------

  function renderHistorial() {
    var list = sortedJornadasCerradas();
    if (list.length === 0) {
      return '<div class="card empty-state">Aún no hay jornadas cerradas.</div>';
    }
    var items = list.map(function (j) {
      var c = computeJornadaCerrada(j, state.data.config);
      var gananciaClass = c.gananciaNeta >= 0 ? "positive" : "negative";
      return (
        '<div class="jornada-item" data-action="ver-detalle" data-id="' + j.id + '">' +
          '<div class="left">' +
            '<div class="fecha">' + fmtFecha(j.fecha) + "</div>" +
            '<div class="sub">' + fmtHoras(c.horas) + " · " + fmtKm(c.km) + "</div>" +
          "</div>" +
          '<div class="right">' +
            '<div class="ganancia ' + gananciaClass + '">' + money(c.gananciaNeta) + "</div>" +
            '<div class="sub">' + badgeText(c.semaforo) + "</div>" +
          "</div>" +
        "</div>"
      );
    }).join("");
    return '<div class="section-title">Historial de jornadas</div>' + items;
  }

  // ---------- Views: Detalle ----------

  function renderDetalle(id) {
    var j = findJornada(id);
    if (!j) {
      return '<a class="back-link" data-action="volver-historial">‹ Volver al historial</a><div class="card empty-state">Jornada no encontrada.</div>';
    }
    if (j.estado === "abierta") {
      return (
        '<a class="back-link" data-action="volver-historial">‹ Volver al historial</a>' +
        '<div class="card empty-state">Esta jornada todavía está en curso.<br>' +
        '<button class="btn btn-primary" style="margin-top:14px;" data-action="ir-bitacora">Ver jornada en curso</button></div>'
      );
    }

    var c = computeJornadaCerrada(j, state.data.config);
    var gananciaClass = c.gananciaNeta >= 0 ? "positive" : "negative";
    var gastos = (j.gastos || []).slice().sort(function (a, b) { return (b.ts || "").localeCompare(a.ts || ""); });
    var bitacoraHtml = gastos.length
      ? gastos.map(function (g) { return gastoItemHtml(g, false); }).join("")
      : '<div class="card empty-state">Sin gastos registrados.</div>';

    return (
      '<a class="back-link" data-action="volver-historial">‹ Volver al historial</a>' +
      '<div class="card">' +
        '<div class="section-title">' + fmtFecha(j.fecha) + "</div>" +
        '<div style="text-align:center;margin-bottom:14px;">' +
          '<span class="' + badgeClass(c.semaforo) + '">' + badgeText(c.semaforo) + "</span>" +
        "</div>" +
        '<div class="stat-grid" style="margin-bottom:6px;">' +
          stat("Ganancia neta", money(c.gananciaNeta), gananciaClass, true) +
          stat("Ganancia neta/hora", fmtPerHora(c.gananciaHora)) +
          stat("Ganancia neta/km", fmtPerKm(c.gananciaKm)) +
          stat("Margen sobre ingresos", fmtPct(c.margen)) +
          stat("Horas trabajadas", fmtHoras(c.horas)) +
        "</div>" +
      "</div>" +
      '<div class="card">' +
        '<div class="section-title">Detalle</div>' +
        detailRow("Hora inicio", j.horaInicio) +
        detailRow("Hora término", j.horaFin) +
        detailRow("Km inicial", fmtKm(j.kmInicial)) +
        detailRow("Km final", fmtKm(j.kmFinal)) +
        detailRow("Km recorridos", fmtKm(c.km)) +
        detailRow("Ingreso Uber", money(c.ingresoUber)) +
        detailRow("Propinas / otros ingresos", money(c.propinasOtros)) +
        detailRow("Ingreso bruto total", money(c.ingresoBruto)) +
        detailRow("Total gastos (bitácora)", money(c.totalGastos)) +
        detailRow("Costo desgaste (" + money(state.data.config.costoDesgastePorKm) + "/km)", money(c.costoDesgaste)) +
        detailRow("Costo total", money(c.costoTotal)) +
        (j.observacionFinal ? detailRow("Observación", escapeHtml(j.observacionFinal)) : "") +
      "</div>" +
      '<div class="section-title">Bitácora de gastos (' + gastos.length + ")</div>" +
      bitacoraHtml +
      '<div class="btn-row" style="margin-top:14px;">' +
        '<button class="btn btn-secondary" data-action="editar" data-id="' + j.id + '">Editar</button>' +
        '<button class="btn btn-danger" data-action="eliminar" data-id="' + j.id + '">Eliminar</button>' +
      "</div>"
    );
  }

  function detailRow(k, v) {
    return '<div class="detail-row"><div class="k">' + escapeHtml(k) + '</div><div class="v">' + v + "</div></div>";
  }

  // ---------- Views: Config ----------

  function renderConfig() {
    var c = state.data.config;
    return (
      '<form class="card" id="config-form">' +
        '<div class="section-title">Parámetros</div>' +
        '<div class="field">' +
          '<label for="c-desgaste">Costo de desgaste por km (CLP)</label>' +
          '<input type="number" inputmode="numeric" min="0" step="1" id="c-desgaste" value="' + escapeHtml(c.costoDesgastePorKm) + '">' +
          '<div class="hint">Estimación de mantención, neumáticos y depreciación por km. Ajústalo cuando tengas mejores datos propios.</div>' +
        "</div>" +
        '<div class="field">' +
          '<label for="c-meta">Ganancia neta mínima deseada por hora (CLP)</label>' +
          '<input type="number" inputmode="numeric" min="0" step="1" id="c-meta" value="' + escapeHtml(c.metaMinimaPorHora) + '">' +
          '<div class="hint">Define el umbral del semáforo: 🟢 sobre esta meta, 🟡 entre 0 y la meta, 🔴 bajo 0.</div>' +
        "</div>" +
        '<button type="submit" class="btn btn-primary">Guardar configuración</button>' +
      "</form>" +
      '<div class="card">' +
        '<div class="section-title">Datos</div>' +
        '<div class="config-note">' + state.data.jornadas.length + " jornada(s) guardadas solo en este dispositivo (localStorage del navegador).</div>" +
        '<div style="height:12px;"></div>' +
        '<button type="button" class="btn btn-secondary btn-block" data-action="exportar">Exportar datos (JSON)</button>' +
        '<label class="btn btn-secondary btn-block file-btn">Importar / restaurar datos' +
          '<input type="file" id="import-file" accept="application/json,.json">' +
        "</label>" +
      "</div>"
    );
  }

  function attachConfigEvents(root) {
    var form = root.querySelector("#config-form");
    if (form) {
      form.addEventListener("submit", function (ev) {
        ev.preventDefault();
        var desgaste = Number(document.getElementById("c-desgaste").value) || 0;
        var meta = Number(document.getElementById("c-meta").value) || 0;
        var data = state.data;
        data.config.costoDesgastePorKm = desgaste;
        data.config.metaMinimaPorHora = meta;
        saveData(data);
        toast("Configuración guardada ✅");
      });
    }
    var exportBtn = root.querySelector('[data-action="exportar"]');
    if (exportBtn) exportBtn.addEventListener("click", exportData);

    var fileInput = root.querySelector("#import-file");
    if (fileInput) {
      fileInput.addEventListener("change", function (ev) {
        var file = ev.target.files && ev.target.files[0];
        if (file) importData(file);
        fileInput.value = "";
      });
    }
  }

  function exportData() {
    var payload = JSON.stringify(state.data, null, 2);
    var blob = new Blob([payload], { type: "application/json" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url;
    a.download = "rutarentable-backup-" + todayStr() + ".json";
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    toast("Datos exportados ✅");
  }

  function importData(file) {
    var reader = new FileReader();
    reader.onload = function (e) {
      try {
        var parsed = JSON.parse(e.target.result);
        if (!parsed || !Array.isArray(parsed.jornadas)) throw new Error("Formato inválido");
        var normalized = normalizeJornadas(parsed.jornadas);
        var ok = window.confirm(
          "Esto reemplazará tus datos actuales (" + state.data.jornadas.length + " jornadas) por " +
          normalized.length + " jornadas del archivo. ¿Continuar?"
        );
        if (!ok) return;
        var merged = {
          jornadas: normalized,
          config: Object.assign({}, DEFAULT_CONFIG, parsed.config || {})
        };
        saveData(merged);
        toast("Datos importados correctamente ✅");
        location.hash = "#/dashboard";
        renderApp();
      } catch (err) {
        toast("Archivo inválido. No se pudo importar.");
      }
    };
    reader.readAsText(file);
  }


  // Informe mensual: los subtotales Uber son informativos y nunca se suman dos veces.
  var reportMonth = todayStr().slice(0,7);
  function monthlyReport(month) {
    var list = jornadasCerradas().filter(function(j){return j.fecha.slice(0,7)===month;});
    var a = aggregate(list,state.data.config), categories={}, uber=0, extras=0, wear=0, breakdown={viajes:0,incentivos:0,propinas:0,otros:0}, classified=0, days={};
    list.forEach(function(j){
      var c=computeJornadaCerrada(j,state.data.config); uber+=c.ingresoUber; extras+=c.propinasOtros; wear+=c.costoDesgaste; days[j.fecha]=true;
      (j.gastos||[]).forEach(function(g){var k=g.categoria||"otro"; categories[k]=(categories[k]||0)+(Number(g.monto)||0);});
      var b=j.uberDetalle;
      if(b && ["viajes","incentivos","propinas","otros"].every(function(k){return Number.isFinite(b[k]);}) && Object.keys(breakdown).reduce(function(n,k){return n+b[k];},0)===c.ingresoUber){
        Object.keys(breakdown).forEach(function(k){breakdown[k]+=b[k];}); classified+=c.ingresoUber;
      }
    });
    var rows=[["Ingreso Uber registrado",uber],["Viajes identificados",breakdown.viajes],["Incentivos identificados",breakdown.incentivos],["Propinas incluidas en Uber",breakdown.propinas],["Otros ingresos incluidos en Uber",breakdown.otros],["Uber sin desglose",uber-classified],["Propinas / otros externos",extras],["Total ingresos",a.ingresos]];
    CATEGORIAS.forEach(function(k){rows.push([k.label,categories[k.id]||0]);});
    Object.keys(categories).filter(function(k){return !CATEGORIAS.some(function(c){return c.id===k;});}).forEach(function(k){rows.push([k,categories[k]]);});
    rows.push(["Gastos efectivos",a.costos-wear],["Resultado efectivo",a.ingresos-a.costos+wear],["Desgaste estimado (incluye mantención, neumáticos y depreciación)",wear],["Resultado neto estimado",a.ganancia]);
    return {rows:rows,a:a,days:Object.keys(days).length};
  }
  function renderMonthly(){
    var m=monthlyReport(reportMonth);
    return '<div class="card"><div class="section-title">Informe mensual</div><div class="field"><label for="rr-month">Mes</label><input type="month" id="rr-month" value="'+escapeHtml(reportMonth)+'"></div><p class="hint">Solo jornadas cerradas. Los subtotales Uber ya están incluidos en el total. Desgaste calculado con el parámetro actual.</p>'+m.rows.map(function(r){return detailRow(r[0],money(r[1]));}).join("")+detailRow("Días trabajados",String(m.days))+detailRow("Horas",fmtHoras(m.a.horas))+detailRow("Kilómetros",fmtKm(m.a.km))+detailRow("Neto por hora",fmtPerHora(m.a.gananciaHora))+detailRow("Neto por km",fmtPerKm(m.a.gananciaKm))+'<button class="btn btn-secondary btn-block" id="rr-csv">Exportar CSV (Excel)</button><button class="btn btn-secondary btn-block" id="rr-print">Imprimir / guardar PDF</button></div>';
  }
  function attachMonthly(root){
    root.querySelector("#rr-month").onchange=function(){if(this.value){reportMonth=this.value;renderApp();}};
    root.querySelector("#rr-csv").onclick=function(){
      var m=monthlyReport(reportMonth),rows=[["Concepto","CLP"],].concat(m.rows,[["Días",m.days],["Horas",m.a.horas],["Km",m.a.km],["Neto por hora",m.a.gananciaHora],["Neto por km",m.a.gananciaKm]]);
      var csv="\uFEFF"+rows.map(function(r){return r.map(function(v){return '"'+String(v==null?"":v).replace(/"/g,'""')+'"';}).join(";");}).join("\r\n");
      var url=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"})),a=document.createElement("a");a.href=url;a.download="RutaRentable-"+reportMonth+".csv";document.body.appendChild(a);a.click();a.remove();setTimeout(function(){URL.revokeObjectURL(url);},1000);
    };
    root.querySelector("#rr-print").onclick=function(){window.print();};
  }
  function renderUberImport(){
    var list=jornadasCerradas().slice().sort(function(a,b){return b.fecha.localeCompare(a.fecha);});
    return '<form class="card" id="rr-uber-form"><div class="section-title">Conciliar captura Uber</div><p class="hint">Selecciona una captura diaria y una jornada cerrada. Los importes reemplazan el ingreso Uber de esa jornada, nunca se agregan al total anterior. No uses capturas semanales como si fueran diarias.</p><div class="field"><label>Captura de pantalla</label><input id="rr-photo" type="file" accept="image/*"></div><img id="rr-preview" alt="Vista previa" style="display:none;max-width:100%;max-height:350px;object-fit:contain"><div class="field"><label>Jornada</label><select id="rr-jornada" required><option value="">Seleccionar</option>'+list.map(function(j){return '<option value="'+escapeHtml(j.id)+'">'+escapeHtml(j.fecha+" "+j.horaInicio+" · "+money(j.ingresoUber))+'</option>';}).join("")+'</select></div><p class="hint">Puedes reconocer el texto (requiere internet para descargar el motor OCR, la imagen se procesa en el navegador) o ingresar los montos manualmente. Verifica siempre los resultados. Si no hay desglose, registra el importe en Otros y no inventes conceptos.</p>'+[["viajes","Viajes"],["incentivos","Incentivos"],["propinas","Propinas incluidas en Uber"],["otros","Otros"]].map(function(k){return '<div class="field"><label for="rr-'+k[0]+'">'+k[1]+'</label><input id="rr-'+k[0]+'" type="number" inputmode="numeric" min="0" step="1" value="0" required></div>';}).join("")+'<div class="field"><label>Total informado por Uber (CLP)</label><input id="rr-total" type="number" inputmode="numeric" min="0" step="1" required></div><button class="btn btn-primary" type="submit">Validar y reemplazar ingreso</button></form>';
  }
  function attachUberImport(root){
    var form=root.querySelector("#rr-uber-form"),photo=root.querySelector("#rr-photo"),preview=root.querySelector("#rr-preview");
    var file=null, previewUrl=null;
    photo.onchange=function(){file=this.files[0]||null;if(previewUrl)URL.revokeObjectURL(previewUrl);if(file){previewUrl=URL.createObjectURL(file);preview.src=previewUrl;preview.style.display="block";}else{preview.removeAttribute("src");preview.style.display="none";}};
    var scan=document.createElement("button"), output=document.createElement("textarea");
    scan.type="button";scan.className="btn btn-secondary btn-block";scan.textContent="Reconocer texto de la captura";
    output.readOnly=true;output.rows=6;output.style.width="100%";output.style.display="none";output.setAttribute("aria-label","Texto reconocido");
    preview.insertAdjacentElement("afterend",scan);scan.insertAdjacentElement("afterend",output);
    scan.onclick=async function(){
      if(!file){toast("Selecciona una captura primero");return;}
      var chosen=file;scan.disabled=true;scan.textContent="Reconociendo texto…";
      try{
        if(!window.Tesseract){
          await new Promise(function(resolve,reject){
            var script=document.createElement("script");script.src="https://cdn.jsdelivr.net/npm/tesseract.js@6.0.1/dist/tesseract.min.js";script.onload=resolve;script.onerror=reject;document.head.appendChild(script);
          });
        }
        var result=await window.Tesseract.recognize(chosen,"spa+eng",{
          workerPath:"https://cdn.jsdelivr.net/npm/tesseract.js@6.0.1/dist/worker.min.js",
          corePath:"https://cdn.jsdelivr.net/npm/tesseract.js-core@6.0.0",
          langPath:"https://tessdata.projectnaptha.com/4.0.0"
        });
        if(chosen!==file)return;
        var txt=result.data.text;output.value=txt;output.style.display="block";
        var patterns={viajes:/^(?:ganancias (?:de|por) viajes|viajes|tarifa(?:s)? de viaje)\s*[: ]*\$?\s*([\d.]+)\s*$/i,incentivos:/^(?:incentivos|promociones|bonificaciones)\s*[: ]*\$?\s*([\d.]+)\s*$/i,propinas:/^propinas\s*[: ]*\$?\s*([\d.]+)\s*$/i,otros:/^otros ingresos\s*[: ]*\$?\s*([\d.]+)\s*$/i,total:/^(?:ganancias totales|total de ganancias|total)\s*[: ]*\$?\s*([\d.]+)\s*$/i};
        Object.keys(patterns).forEach(function(k){
          var matches=txt.split(/\r?\n/).map(function(l){return l.trim().match(patterns[k]);}).filter(Boolean);
          if(matches.length===1)root.querySelector("#rr-"+k).value=Number(matches[0][1].replace(/\./g,""));
        });
        toast("Texto reconocido. Verifica cada monto antes de guardar.");
      }catch(e){toast("OCR no disponible. Puedes ingresar los montos manualmente.");}
      finally{scan.disabled=false;scan.textContent="Reconocer texto de la captura";}
    };
    form.onsubmit=function(ev){
      ev.preventDefault();var j=findJornada(root.querySelector("#rr-jornada").value);if(!j||j.estado!=="cerrada"){toast("Selecciona una jornada cerrada");return;}
      var b={},total=Number(root.querySelector("#rr-total").value);
      ["viajes","incentivos","propinas","otros"].forEach(function(k){b[k]=Number(root.querySelector("#rr-"+k).value);});
      if(Object.keys(b).some(function(k){return !Number.isSafeInteger(b[k])||b[k]<0;})||!Number.isSafeInteger(total)||total<0||Object.keys(b).reduce(function(n,k){return n+b[k];},0)!==total){toast("El desglose debe coincidir con el total Uber");return;}
      if(!confirm("Reemplazar ingreso Uber de "+j.fecha+" de "+money(j.ingresoUber)+" a "+money(total)+"? Revisa que las propinas externas no estén duplicadas."))return;
      var old=j.ingresoUber,oldDetail=j.uberDetalle;
      j.ingresoUber=total;j.uberDetalle=b;
      try{saveData(state.data);}catch(e){j.ingresoUber=old;j.uberDetalle=oldDetail;toast("No se pudo guardar");return;}
      if(previewUrl)URL.revokeObjectURL(previewUrl);toast("Ingreso conciliado");location.hash="#/mensual";
    };
  }

  // ---------- Router ----------

  function currentView() {
    var hash = location.hash.replace(/^#\/?/, "");
    var parts = hash.split("/").filter(Boolean);
    return { view: parts[0] || "dashboard", param: parts[1], param2: parts[2] };
  }

  function updateTabbarActive(view) {
    var mapped =
      (view === "detalle" || view === "editar") ? "historial" :
      (view === "iniciar" || view === "jornada" || view === "gasto" || view === "cerrar") ? "action" :
      view;
    document.querySelectorAll(".tab-btn").forEach(function (btn) {
      var isAction = btn.id === "tab-action";
      var match = isAction ? mapped === "action" : btn.getAttribute("data-view") === mapped;
      btn.classList.toggle("active", match);
    });
  }

  function refreshActionTab() {
    var btn = document.getElementById("tab-action");
    if (!btn) return;
    if (getJornadaAbierta()) {
      btn.setAttribute("data-view", "gasto/nuevo");
      btn.innerHTML = '<span class="tab-icon">💸</span><span class="tab-label">Gasto</span>';
    } else {
      btn.setAttribute("data-view", "iniciar");
      btn.innerHTML = '<span class="tab-icon">▶️</span><span class="tab-label">Iniciar</span>';
    }
  }

  function renderApp(opts) {
    opts = opts || {};
    var r = currentView();
    var abierta = getJornadaAbierta();

    // Guards de navegación: mantienen el invariante "a lo más una jornada abierta"
    // y evitan pantallas huérfanas si el usuario llega por un hash desactualizado.
    if (r.view === "iniciar" && abierta) { location.hash = "#/jornada"; return; }
    if ((r.view === "jornada" || r.view === "cerrar") && !abierta) { location.hash = "#/dashboard"; return; }
    if (r.view === "gasto") {
      if (!abierta) { location.hash = "#/dashboard"; return; }
      if (r.param === "editar") {
        var exists = (abierta.gastos || []).some(function (x) { return x.id === r.param2; });
        if (!exists) { location.hash = "#/jornada"; return; }
      } else if (r.param !== "nuevo") {
        location.hash = "#/jornada"; return;
      }
    }

    updateTabbarActive(r.view);
    refreshActionTab();

    var app = document.getElementById("app");
    var html = "";
    switch (r.view) {
      case "dashboard": html = renderDashboard(); break;
      case "iniciar": html = renderIniciar(); break;
      case "jornada": html = renderJornadaAbierta(abierta); break;
      case "gasto": html = renderGastoForm(abierta, r.param === "editar" ? r.param2 : null); break;
      case "cerrar": html = renderCerrarForm(abierta, false); break;
      case "editar": {
        var jc = findJornada(r.param);
        html = (jc && jc.estado === "cerrada")
          ? renderCerrarForm(jc, true)
          : '<a class="back-link" data-action="volver-historial">‹ Volver al historial</a><div class="card empty-state">Jornada no encontrada.</div>';
        break;
      }
      case "historial": html = renderHistorial(); break;
      case "detalle": html = renderDetalle(r.param); break;
      case "config": html = renderConfig(); break;
      case "mensual": html = renderMonthly(); break;
      case "uber": html = renderUberImport(); break;
      default: html = renderDashboard();
    }
    app.innerHTML = html;

    if (r.view === "dashboard") attachDashboardEvents(app);
    if (r.view === "iniciar") attachIniciarEvents(app);
    if (r.view === "gasto") attachGastoFormEvents(app, abierta.id, r.param === "editar" ? r.param2 : null);
    if (r.view === "cerrar") attachCerrarFormEvents(app, abierta.id, false);
    if (r.view === "editar") {
      var jc2 = findJornada(r.param);
      if (jc2 && jc2.estado === "cerrada") attachCerrarFormEvents(app, jc2.id, true);
    }
    if (r.view === "config") attachConfigEvents(app);
    if (r.view === "mensual") attachMonthly(app);
    if (r.view === "uber") attachUberImport(app);

    if (!opts.preserveScroll) window.scrollTo(0, 0);
  }

  function attachGlobalEvents() {
    document.getElementById("tabbar").addEventListener("click", function (ev) {
      var btn = ev.target.closest(".tab-btn");
      if (!btn) return;
      location.hash = "#/" + btn.getAttribute("data-view");
    });

    document.getElementById("app").addEventListener("click", function (ev) {
      var el = ev.target.closest("[data-action]");
      if (!el) return;
      var action = el.getAttribute("data-action");
      var id = el.getAttribute("data-id");
      if (action === "ver-detalle") location.hash = "#/detalle/" + id;
      else if (action === "editar") location.hash = "#/editar/" + id;
      else if (action === "volver-historial") location.hash = "#/historial";
      else if (action === "ir-iniciar") location.hash = "#/iniciar";
      else if (action === "ir-agregar-gasto") location.hash = "#/gasto/nuevo";
      else if (action === "ir-bitacora") location.hash = "#/jornada";
      else if (action === "ir-cerrar") location.hash = "#/cerrar";
      else if (action === "volver-jornada") location.hash = "#/jornada";
      else if (action === "volver-detalle") location.hash = "#/detalle/" + id;
      else if (action === "editar-gasto") location.hash = "#/gasto/editar/" + id;
      else if (action === "eliminar") {
        var ok = window.confirm("¿Eliminar esta jornada? Esta acción no se puede deshacer.");
        if (ok) {
          var data = state.data;
          data.jornadas = data.jornadas.filter(function (j) { return j.id !== id; });
          saveData(data);
          toast("Jornada eliminada");
          location.hash = "#/historial";
        }
      }
    });

    window.addEventListener("hashchange", renderApp);
  }

  function ensureLiveTimer() {
    if (liveTimer) return;
    liveTimer = setInterval(function () {
      var v = currentView().view;
      if ((v === "dashboard" || v === "jornada") && getJornadaAbierta()) {
        renderApp({ preserveScroll: true });
      }
    }, 60000);
  }

  document.addEventListener("DOMContentLoaded", function () {
    attachGlobalEvents();
    if (!location.hash) location.hash = "#/dashboard";
    renderApp();
    ensureLiveTimer();

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("sw.js").catch(function () {});
    }
  });
})();
