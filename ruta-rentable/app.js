(() => {
  "use strict";

  var STORAGE_KEY = "rutarentable:data:v1";
  var DEFAULT_CONFIG = {
    costoDesgastePorKm: 100,
    metaMinimaPorHora: 3000
  };

  var CLP = new Intl.NumberFormat("es-CL", { style: "currency", currency: "CLP", maximumFractionDigits: 0 });

  var state = { data: loadData(), dashboardPeriod: "hoy" };

  // ---------- Storage ----------

  function loadData() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { jornadas: [], config: Object.assign({}, DEFAULT_CONFIG) };
      var parsed = JSON.parse(raw);
      return {
        jornadas: Array.isArray(parsed.jornadas) ? parsed.jornadas : [],
        config: Object.assign({}, DEFAULT_CONFIG, parsed.config || {})
      };
    } catch (e) {
      return { jornadas: [], config: Object.assign({}, DEFAULT_CONFIG) };
    }
  }

  function saveData(data) {
    state.data = data;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  }

  function generateId() {
    return "j_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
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

  function semaforoFor(gananciaHora, config) {
    if (gananciaHora === null || gananciaHora === undefined) return "gris";
    if (gananciaHora < 0) return "rojo";
    if (gananciaHora < (Number(config.metaMinimaPorHora) || 0)) return "amarillo";
    return "verde";
  }

  function computeJornada(j, config) {
    var horas = computeHoras(j.horaInicio, j.horaTermino);
    var km = Math.max(0, (Number(j.kmFinal) || 0) - (Number(j.kmInicial) || 0));
    var combustible = Number(j.combustible) || 0;
    var tagPeajes = Number(j.tagPeajes) || 0;
    var otrosGastos = Number(j.otrosGastos) || 0;
    var ingreso = Number(j.ingreso) || 0;
    var costosDirectos = combustible + tagPeajes + otrosGastos;
    var costoDesgaste = km * (Number(config.costoDesgastePorKm) || 0);
    var costoTotal = costosDirectos + costoDesgaste;
    var gananciaNeta = ingreso - costoTotal;
    var gananciaHora = horas > 0 ? gananciaNeta / horas : null;
    var gananciaKm = km > 0 ? gananciaNeta / km : null;
    var margen = ingreso > 0 ? (gananciaNeta / ingreso) * 100 : null;
    return {
      horas: horas, km: km, costosDirectos: costosDirectos, costoDesgaste: costoDesgaste,
      costoTotal: costoTotal, gananciaNeta: gananciaNeta, gananciaHora: gananciaHora,
      gananciaKm: gananciaKm, margen: margen, semaforo: semaforoFor(gananciaHora, config)
    };
  }

  function aggregate(jornadas, config) {
    var ingresos = 0, costos = 0, ganancia = 0, horas = 0, km = 0;
    jornadas.forEach(function (j) {
      var c = computeJornada(j, config);
      ingresos += Number(j.ingreso) || 0;
      costos += c.costoTotal;
      ganancia += c.gananciaNeta;
      horas += c.horas;
      km += c.km;
    });
    var gananciaHora = horas > 0 ? ganancia / horas : null;
    var gananciaKm = km > 0 ? ganancia / km : null;
    return {
      ingresos: ingresos, costos: costos, ganancia: ganancia, horas: horas, km: km,
      gananciaHora: gananciaHora, gananciaKm: gananciaKm, count: jornadas.length,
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
    return km.toFixed(1) + " km";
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

  function sortedJornadas() {
    return state.data.jornadas.slice().sort(function (a, b) {
      var ka = (a.fecha || "") + (a.horaInicio || "");
      var kb = (b.fecha || "") + (b.horaInicio || "");
      return kb.localeCompare(ka);
    });
  }

  function findJornada(id) {
    return state.data.jornadas.find(function (j) { return j.id === id; });
  }

  // ---------- Views: Dashboard ----------

  function filterForPeriod(period) {
    var all = state.data.jornadas;
    if (period === "hoy") {
      var t = todayStr();
      return all.filter(function (j) { return j.fecha === t; });
    }
    if (period === "semana") {
      var range = weekRange(new Date());
      return all.filter(function (j) { return j.fecha >= range[0] && j.fecha <= range[1]; });
    }
    return all;
  }

  function renderDashboard() {
    var period = state.dashboardPeriod;
    var filtered = filterForPeriod(period);
    var agg = aggregate(filtered, state.data.config);
    var periods = [["hoy", "Hoy"], ["semana", "Semana"], ["total", "Total"]];

    var tabsHtml = periods.map(function (p) {
      return '<button data-action="period" data-period="' + p[0] + '" class="' + (p[0] === period ? "active" : "") + '">' + p[1] + "</button>";
    }).join("");

    if (state.data.jornadas.length === 0) {
      return (
        '<div class="period-tabs">' + tabsHtml + "</div>" +
        '<div class="card empty-state">Aún no has registrado jornadas.<br>Toca <strong>Registrar</strong> para agregar la primera. 🚗</div>'
      );
    }

    var gananciaClass = agg.ganancia >= 0 ? "positive" : "negative";

    return (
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
          stat("Jornadas", String(agg.count)) +
        "</div>" +
        (agg.gananciaHora !== null ?
          '<div style="margin-top:12px;text-align:center;"><span class="' + badgeClass(agg.semaforo) + '">' + badgeText(agg.semaforo) + "</span></div>"
          : "") +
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

  // ---------- Views: Historial ----------

  function renderHistorial() {
    var list = sortedJornadas();
    if (list.length === 0) {
      return '<div class="card empty-state">Aún no hay jornadas registradas.</div>';
    }
    var items = list.map(function (j) {
      var c = computeJornada(j, state.data.config);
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
    var c = computeJornada(j, state.data.config);
    var gananciaClass = c.gananciaNeta >= 0 ? "positive" : "negative";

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
        detailRow("Hora término", j.horaTermino) +
        detailRow("Ingreso Uber", money(j.ingreso)) +
        detailRow("Km inicial", j.kmInicial) +
        detailRow("Km final", j.kmFinal) +
        detailRow("Km recorridos", fmtKm(c.km)) +
        detailRow("Combustible", money(j.combustible)) +
        detailRow("TAG / peajes", money(j.tagPeajes)) +
        detailRow("Otros gastos", money(j.otrosGastos)) +
        detailRow("Costos directos", money(c.costosDirectos)) +
        detailRow("Costo desgaste (" + money(state.data.config.costoDesgastePorKm) + "/km)", money(c.costoDesgaste)) +
        detailRow("Costo total", money(c.costoTotal)) +
        (j.observaciones ? detailRow("Observaciones", escapeHtml(j.observaciones)) : "") +
      "</div>" +
      '<div class="btn-row">' +
        '<button class="btn btn-secondary" data-action="editar" data-id="' + j.id + '">Editar</button>' +
        '<button class="btn btn-danger" data-action="eliminar" data-id="' + j.id + '">Eliminar</button>' +
      "</div>"
    );
  }

  function detailRow(k, v) {
    return '<div class="detail-row"><div class="k">' + escapeHtml(k) + '</div><div class="v">' + v + "</div></div>";
  }

  // ---------- Views: Form (nueva / editar) ----------

  function renderForm(editId) {
    var editing = !!editId;
    var j = editing ? findJornada(editId) : null;
    if (editing && !j) {
      return '<a class="back-link" data-action="volver-historial">‹ Volver al historial</a><div class="card empty-state">Jornada no encontrada.</div>';
    }

    var defaults = {
      fecha: todayStr(),
      horaInicio: "",
      horaTermino: "",
      ingreso: "",
      kmInicial: "",
      kmFinal: "",
      combustible: "",
      tagPeajes: "",
      otrosGastos: "",
      observaciones: ""
    };

    if (!editing) {
      var prev = sortedJornadas()[0];
      if (prev && prev.kmFinal !== undefined && prev.kmFinal !== "") {
        defaults.kmInicial = prev.kmFinal;
      }
    }

    var v = editing ? Object.assign({}, defaults, j) : defaults;

    return (
      '<a class="back-link" data-action="volver-historial">‹ Volver</a>' +
      '<form class="card" id="jornada-form" novalidate>' +
        '<div class="section-title">' + (editing ? "Editar jornada" : "Nueva jornada") + "</div>" +
        '<div id="form-error"></div>' +
        '<div class="field"><label for="f-fecha">Fecha</label>' +
          '<input type="date" id="f-fecha" value="' + escapeHtml(v.fecha) + '" required></div>' +
        '<div class="field-row">' +
          '<div class="field"><label for="f-inicio">Hora inicio</label>' +
            '<input type="time" id="f-inicio" value="' + escapeHtml(v.horaInicio) + '" required></div>' +
          '<div class="field"><label for="f-termino">Hora término</label>' +
            '<input type="time" id="f-termino" value="' + escapeHtml(v.horaTermino) + '" required></div>' +
        "</div>" +
        '<div class="field"><label for="f-ingreso">Ingreso recibido en Uber (CLP)</label>' +
          '<input type="number" inputmode="numeric" min="0" step="1" id="f-ingreso" placeholder="0" value="' + escapeHtml(v.ingreso) + '" required></div>' +
        '<div class="field-row">' +
          '<div class="field"><label for="f-kmini">Km inicial</label>' +
            '<input type="number" inputmode="decimal" min="0" step="0.1" id="f-kmini" placeholder="0" value="' + escapeHtml(v.kmInicial) + '" required></div>' +
          '<div class="field"><label for="f-kmfin">Km final</label>' +
            '<input type="number" inputmode="decimal" min="0" step="0.1" id="f-kmfin" placeholder="0" value="' + escapeHtml(v.kmFinal) + '" required></div>' +
        "</div>" +
        '<div class="field"><label for="f-combustible">Combustible (CLP)</label>' +
          '<input type="number" inputmode="numeric" min="0" step="1" id="f-combustible" placeholder="0" value="' + escapeHtml(v.combustible) + '"></div>' +
        '<div class="field"><label for="f-tag">TAG / peajes (CLP)</label>' +
          '<input type="number" inputmode="numeric" min="0" step="1" id="f-tag" placeholder="0" value="' + escapeHtml(v.tagPeajes) + '"></div>' +
        '<div class="field"><label for="f-otros">Otros gastos (CLP)</label>' +
          '<input type="number" inputmode="numeric" min="0" step="1" id="f-otros" placeholder="0" value="' + escapeHtml(v.otrosGastos) + '"></div>' +
        '<div class="field"><label for="f-obs">Observaciones (opcional)</label>' +
          '<textarea id="f-obs" placeholder="Ej: mucho tráfico, evento en el centro...">' + escapeHtml(v.observaciones) + "</textarea></div>" +
        '<button type="submit" class="btn btn-primary">' + (editing ? "Guardar cambios" : "Guardar jornada") + "</button>" +
      "</form>"
    );
  }

  function attachFormEvents(root, editId) {
    var form = root.querySelector("#jornada-form");
    if (!form) return;
    form.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var errBox = document.getElementById("form-error");
      errBox.innerHTML = "";

      var val = {
        fecha: document.getElementById("f-fecha").value,
        horaInicio: document.getElementById("f-inicio").value,
        horaTermino: document.getElementById("f-termino").value,
        ingreso: document.getElementById("f-ingreso").value,
        kmInicial: document.getElementById("f-kmini").value,
        kmFinal: document.getElementById("f-kmfin").value,
        combustible: document.getElementById("f-combustible").value || 0,
        tagPeajes: document.getElementById("f-tag").value || 0,
        otrosGastos: document.getElementById("f-otros").value || 0,
        observaciones: document.getElementById("f-obs").value.trim()
      };

      var errors = [];
      if (!val.fecha) errors.push("La fecha es obligatoria.");
      if (!val.horaInicio || !val.horaTermino) errors.push("Indica la hora de inicio y término.");
      if (val.ingreso === "" || Number(val.ingreso) < 0) errors.push("Indica el ingreso recibido (0 o más).");
      if (val.kmInicial === "" || Number(val.kmInicial) < 0) errors.push("Indica el kilometraje inicial.");
      if (val.kmFinal === "" || Number(val.kmFinal) < 0) errors.push("Indica el kilometraje final.");
      if (val.kmFinal !== "" && val.kmInicial !== "" && Number(val.kmFinal) < Number(val.kmInicial)) {
        errors.push("El kilometraje final no puede ser menor que el inicial.");
      }

      if (errors.length) {
        errBox.innerHTML = '<div class="card" style="border:1px solid #fecaca;background:#fef2f2;color:#991b1b;margin-bottom:14px;padding:12px;font-size:0.85rem;">' +
          errors.map(escapeHtml).join("<br>") + "</div>";
        errBox.scrollIntoView({ behavior: "smooth", block: "center" });
        return;
      }

      val.ingreso = Number(val.ingreso);
      val.kmInicial = Number(val.kmInicial);
      val.kmFinal = Number(val.kmFinal);
      val.combustible = Number(val.combustible);
      val.tagPeajes = Number(val.tagPeajes);
      val.otrosGastos = Number(val.otrosGastos);

      var data = state.data;
      var id;
      if (editId) {
        id = editId;
        var idx = data.jornadas.findIndex(function (x) { return x.id === editId; });
        val.id = id;
        data.jornadas[idx] = val;
      } else {
        id = generateId();
        val.id = id;
        data.jornadas.push(val);
      }
      saveData(data);
      toast(editId ? "Jornada actualizada ✅" : "Jornada guardada ✅");
      location.hash = "#/detalle/" + id;
    });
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
        var ok = window.confirm(
          "Esto reemplazará tus datos actuales (" + state.data.jornadas.length + " jornadas) por " +
          parsed.jornadas.length + " jornadas del archivo. ¿Continuar?"
        );
        if (!ok) return;
        var merged = {
          jornadas: parsed.jornadas,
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

  // ---------- Router ----------

  function currentView() {
    var hash = location.hash.replace(/^#\/?/, "");
    var parts = hash.split("/").filter(Boolean);
    return { view: parts[0] || "dashboard", param: parts[1] };
  }

  function updateTabbarActive(view) {
    var mapped = (view === "detalle" || view === "editar") ? "historial" : view;
    document.querySelectorAll(".tab-btn").forEach(function (btn) {
      btn.classList.toggle("active", btn.getAttribute("data-view") === mapped);
    });
  }

  function renderApp() {
    var r = currentView();
    updateTabbarActive(r.view);
    var app = document.getElementById("app");
    var html = "";
    switch (r.view) {
      case "dashboard": html = renderDashboard(); break;
      case "nueva": html = renderForm(null); break;
      case "editar": html = renderForm(r.param); break;
      case "historial": html = renderHistorial(); break;
      case "detalle": html = renderDetalle(r.param); break;
      case "config": html = renderConfig(); break;
      default: html = renderDashboard();
    }
    app.innerHTML = html;

    if (r.view === "dashboard") attachDashboardEvents(app);
    if (r.view === "nueva") attachFormEvents(app, null);
    if (r.view === "editar") attachFormEvents(app, r.param);
    if (r.view === "config") attachConfigEvents(app);

    window.scrollTo(0, 0);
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

  document.addEventListener("DOMContentLoaded", function () {
    attachGlobalEvents();
    if (!location.hash) location.hash = "#/dashboard";
    renderApp();

    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("sw.js").catch(function () {});
    }
  });
})();
