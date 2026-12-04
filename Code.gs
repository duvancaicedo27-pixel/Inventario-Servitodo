// =====================================================
// INVENTARIO SERVITODO - API
// =====================================================

// Color de fondo usado en la columna G (NOTAS) para proteger
// materiales represados. Coincide con el azul de la hoja del usuario.
const COLOR_PROTEGIDO_MOVIMIENTOS = "#4a86e8";

// =====================================================
// GET
// =====================================================

function doGet(e) {

  const accion =
    e && e.parameter
      ? e.parameter.accion
      : "";

  // Obtener inventario
  if (accion === "obtenerInventario") {

    return obtenerInventario(e);

  }

  // Obtener clientes y elementos
  if (accion === "obtenerCatalogos") {

    return obtenerCatalogos();

  }

  if (accion === "obtenerXCC") {

    return obtenerXCC();

  }

  // Diagnóstico
  if (accion === "diagnostico") {

    return diagnostico();

  }

  // Respuesta principal
  return ContentService
    .createTextOutput(
      "Inventario Servitodo API funcionando"
    )
    .setMimeType(
      ContentService.MimeType.TEXT
    );

}

// =====================================================
// POST
// GUARDAR INVENTARIO / ELIMINAR MOVIMIENTO
// =====================================================

function doPost(e) {
  try {
    if (!e || !e.postData || !e.postData.contents) {
      throw new Error("No se recibió contenido POST.");
    }

    const datos = JSON.parse(e.postData.contents);

    // =================================================
    // LIMPIEZA GENERAL: conservar movimientos marcados en azul
    // =================================================
    if (datos.accion === "limpiarInventarioCompleto") {
      return limpiarInventarioCompleto();
    }

    // =================================================
    // GUARDAR / ACTUALIZAR INVENTARIO XCC
    // =================================================
    if (datos.accion === "registrarInventarioXCC") {
      return registrarInventarioXCC(datos);
    }

    // =================================================
    // EDITAR MOVIMIENTO
    // =================================================
    if (datos.accion === "editarMovimiento") {
      return editarMovimiento(datos);
    }

    // =================================================
    // ELIMINAR MOVIMIENTO
    // =================================================
    if (datos.accion === "eliminarMovimiento") {
      return eliminarMovimiento(datos.fila, datos.id || datos.localId);
    }

    // =================================================
    // GUARDAR INVENTARIO
    // Se aceptan operaciones antiguas sin accion para
    // mantener compatibilidad, pero ahora se validan.
    // =================================================
    return guardarMovimiento(datos);

  } catch (error) {
    return respuestaJSON({
      ok: false,
      error: error.toString()
    });
  }
}

// =====================================================
// RESPUESTA JSON
// =====================================================
function respuestaJSON(objeto) {
  return ContentService
    .createTextOutput(JSON.stringify(objeto))
    .setMimeType(ContentService.MimeType.JSON);
}

// =====================================================
// CONFIGURACIÓN PERSISTENTE DE OBJETIVOS XCC
// Se guarda en una pestaña auxiliar oculta para que LIMPIAR
// pueda vaciar el historial sin perder los objetivos por cliente.
// =====================================================
function obtenerHojaObjetivosXCC(archivo, crear) {
  let hoja = archivo.getSheetByName("CONFIGURACION XCC");
  if (!hoja && crear) {
    hoja = archivo.insertSheet("CONFIGURACION XCC");
    hoja.getRange(1, 1, 1, 2).setValues([["CLIENTE", "OBJETIVO"]]);
    try { hoja.hideSheet(); } catch (error) {}
  }
  return hoja;
}

function claveClienteXCC(valor) {
  return String(valor || "").trim().toUpperCase();
}

function leerObjetivosXCC(archivo) {
  const hoja = obtenerHojaObjetivosXCC(archivo, false);
  const mapa = {};
  if (!hoja || hoja.getLastRow() < 2) return mapa;
  const filas = hoja.getRange(2, 1, hoja.getLastRow() - 1, 2).getValues();
  filas.forEach(fila => {
    const clave = claveClienteXCC(fila[0]);
    if (clave) mapa[clave] = Number(fila[1]) || 0;
  });
  return mapa;
}

function guardarObjetivoXCC(archivo, cliente, objetivo) {
  const hoja = obtenerHojaObjetivosXCC(archivo, true);
  if (hoja.getRange(1, 1).getValue() === "") {
    hoja.getRange(1, 1, 1, 2).setValues([["CLIENTE", "OBJETIVO"]]);
  }
  const clave = claveClienteXCC(cliente);
  const ultimaFila = hoja.getLastRow();
  if (ultimaFila >= 2) {
    const clientes = hoja.getRange(2, 1, ultimaFila - 1, 1).getValues();
    for (let i = 0; i < clientes.length; i++) {
      if (claveClienteXCC(clientes[i][0]) === clave) {
        hoja.getRange(i + 2, 2).setValue(Number(objetivo) || 0);
        try { if (!hoja.isSheetHidden()) hoja.hideSheet(); } catch (error) {}
        return;
      }
    }
  }
  hoja.appendRow([String(cliente || "").trim(), Number(objetivo) || 0]);
  try { if (!hoja.isSheetHidden()) hoja.hideSheet(); } catch (error) {}
}

function migrarObjetivosXCCDesdeHistorial(archivo, hojaInventario) {
  const objetivosActuales = leerObjetivosXCC(archivo);
  const ultimaFila = hojaInventario.getLastRow();
  if (ultimaFila < 2) return;

  const datos = hojaInventario.getRange(2, 1, ultimaFila - 1, Math.max(8, hojaInventario.getLastColumn())).getValues();
  const ultimos = {};
  datos.forEach(fila => {
    const cliente = String(fila[1] || "").trim();
    const clave = claveClienteXCC(cliente);
    if (!clave) return;
    const fechaOrden = convertirFechaOrden(fila[0]);
    if (!ultimos[clave] || fechaOrden >= ultimos[clave].fechaOrden) {
      ultimos[clave] = { cliente: cliente, objetivo: Number(fila[4]) || 0, fechaOrden: fechaOrden };
    }
  });

  Object.keys(ultimos).forEach(clave => {
    if (!Object.prototype.hasOwnProperty.call(objetivosActuales, clave)) {
      guardarObjetivoXCC(archivo, ultimos[clave].cliente, ultimos[clave].objetivo);
    }
  });
}

// =====================================================
// GUARDAR / ACTUALIZAR INVENTARIO XCC
// =====================================================
function registrarInventarioXCC(datos) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const archivo = SpreadsheetApp.getActiveSpreadsheet();
    const hojaXCC = archivo.getSheetByName("INVENTARIO XCC");
    if (!hojaXCC) throw new Error('No existe la pestaña "INVENTARIO XCC".');

    const cliente = String(datos.cliente || "").trim();
    const fecha = String(datos.fecha || "").trim();
    const estibasDia = Number(datos.estibasDia) || 0;
    const inventarioActual = Number(datos.inventarioActual) || 0;
    const objetivo = Number(datos.objetivo) || 0;
    const diasCubiertos = estibasDia > 0 ? inventarioActual / estibasDia : 0;
    const faltante = objetivo - inventarioActual;
    const id = String(
      datos.id ||
      ("xcc-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8))
    ).trim();

    if (!cliente) throw new Error("El cliente XCC es obligatorio.");
    if (!fecha) throw new Error("La fecha XCC es obligatoria.");

    // El objetivo se conserva aparte del historial para que un reinicio
    // diario no obligue a configurarlo nuevamente.
    guardarObjetivoXCC(archivo, cliente, objetivo);

    const ultimaFila = hojaXCC.getLastRow();
    let filaExistente = 0;

    if (ultimaFila >= 2) {
      const datosHoja = hojaXCC.getRange(2, 1, ultimaFila - 1, 8).getValues();
      const clienteBuscado = cliente.toUpperCase().trim();

      for (let i = datosHoja.length - 1; i >= 0; i--) {
        const fila = datosHoja[i];
        const fechaFila = convertirFecha(fila[0]);
        const clienteFila = String(fila[1] || "").trim().toUpperCase();
        if (fechaFila === fecha && clienteFila === clienteBuscado) {
          filaExistente = i + 2;
          break;
        }
      }
    }

    const valores = [
      fecha,
      cliente,
      estibasDia,
      inventarioActual,
      objetivo,
      diasCubiertos,
      faltante,
      id
    ];

    if (filaExistente) {
      hojaXCC.getRange(filaExistente, 1, 1, valores.length).setValues([valores]);
      return respuestaJSON({
        ok: true,
        fila: filaExistente,
        id,
        actualizado: true,
        mensaje: "Inventario XCC actualizado correctamente"
      });
    }

    hojaXCC.appendRow(valores);
    const filaCreada = hojaXCC.getLastRow();
    return respuestaJSON({
      ok: true,
      fila: filaCreada,
      id,
      actualizado: false,
      mensaje: "Inventario XCC guardado correctamente"
    });
  } finally {
    lock.releaseLock();
  }
}

// =====================================================
// BUSCAR FILA DE MOVIMIENTO POR ID O FILA
// =====================================================
function buscarFilaMovimiento(hoja, id, fila) {
  const idBuscado = String(id || "").trim();
  const filaNumero = Number(fila) || 0;

  // Primero intentar ID en columna H.
  if (idBuscado) {
    const ultimaFila = hoja.getLastRow();
    if (ultimaFila >= 2 && hoja.getLastColumn() >= 8) {
      const ids = hoja.getRange(2, 8, ultimaFila - 1, 1).getValues();
      for (let i = ids.length - 1; i >= 0; i--) {
        if (String(ids[i][0] || "").trim() === idBuscado) return i + 2;
      }
    }
  }

  // Compatibilidad con registros anteriores que solo tienen fila.
  if (filaNumero >= 2 && filaNumero <= hoja.getLastRow()) return filaNumero;

  return 0;
}

// =====================================================
// GUARDAR MOVIMIENTO
// =====================================================
function guardarMovimiento(datos) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const archivo = SpreadsheetApp.getActiveSpreadsheet();
    const hoja = archivo.getSheetByName("MOVIMIENTOS");
    if (!hoja) throw new Error('No existe la pestaña "MOVIMIENTOS".');

    const fecha = String(datos.fecha || "").trim();
    const cliente = String(datos.cliente || "").trim();
    const elemento = String(datos.elemento || "").trim();
    const cantidad = Number(datos.cantidad);
    const estado = String(datos.estado || "").trim();
    const notas = String(datos.notas || "").trim();
    const id = String(datos.id || datos.localId || "").trim();

    if (!fecha) throw new Error("El registro no tiene fecha.");
    if (!cliente) throw new Error("El registro no tiene cliente.");
    if (!elemento) throw new Error("El registro no tiene elemento.");
    if (!(cantidad > 0)) throw new Error("La cantidad del registro no es válida.");
    if (!["MOÑO", "MONO", "PROCESO"].includes(estado.toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""))) {
      throw new Error("El estado del registro no es válido.");
    }

    // Asegurar columna H para ID sin alterar las columnas actuales.
    if (hoja.getRange(1, 8).getValue() === "") hoja.getRange(1, 8).setValue("ID");

    // Idempotencia: si ya existe el ID, devolver la misma fila en vez de duplicar.
    if (id) {
      const filaExistente = buscarFilaMovimiento(hoja, id, null);
      if (filaExistente) {
        return respuestaJSON({
          ok: true,
          fila: filaExistente,
          id,
          duplicado: true,
          mensaje: "El movimiento ya estaba registrado"
        });
      }
    }

    const ahora = new Date();
    const hora = Utilities.formatDate(
      ahora,
      Session.getScriptTimeZone(),
      "HH:mm:ss"
    );

    hoja.appendRow([
      fecha,
      hora,
      cliente,
      elemento,
      cantidad,
      estado,
      notas,
      id || ("mov-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8))
    ]);

    const filaCreada = hoja.getLastRow();
    const idFinal = String(hoja.getRange(filaCreada, 8).getValue() || "").trim();

    return respuestaJSON({
      ok: true,
      fila: filaCreada,
      id: idFinal,
      mensaje: "Registro guardado correctamente"
    });
  } finally {
    lock.releaseLock();
  }
}

// =====================================================
// EDITAR MOVIMIENTO
// =====================================================
function editarMovimiento(datos) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const archivo = SpreadsheetApp.getActiveSpreadsheet();
    const hoja = archivo.getSheetByName("MOVIMIENTOS");
    if (!hoja) throw new Error('No existe la pestaña "MOVIMIENTOS".');

    const cliente = String(datos.cliente || "").trim();
    const elemento = String(datos.elemento || "").trim();
    const cantidad = Number(datos.cantidad);
    const estado = String(datos.estado || "").trim();
    const notas = String(datos.notas || "").trim();
    const id = String(datos.id || datos.localId || "").trim();

    if (!cliente) throw new Error("Editar sin cliente.");
    if (!elemento) throw new Error("Editar sin elemento.");
    if (!(cantidad > 0)) throw new Error("Editar con cantidad inválida.");
    if (!["MOÑO", "MONO", "PROCESO"].includes(estado.toUpperCase().normalize("NFD").replace(/[\u0300-\u036f]/g, ""))) {
      throw new Error("Editar con estado inválido.");
    }

    if (hoja.getRange(1, 8).getValue() === "") hoja.getRange(1, 8).setValue("ID");

    const fila = buscarFilaMovimiento(hoja, id, datos.fila);
    if (!fila) throw new Error("El movimiento a editar ya no existe.");

    const idFinal = id || String(hoja.getRange(fila, 8).getValue() || ("mov-" + Date.now() + "-" + Math.random().toString(36).slice(2, 8))).trim();
    hoja.getRange(fila, 3, 1, 6).setValues([[cliente, elemento, cantidad, estado, notas, idFinal]]);

    return respuestaJSON({
      ok: true,
      fila,
      id: idFinal,
      mensaje: "Movimiento actualizado correctamente"
    });
  } finally {
    lock.releaseLock();
  }
}

// =====================================================
// MARCA DE PROTECCIÓN EN MOVIMIENTOS
// La celda G (NOTAS) debe tener el relleno azul #4a86e8.
// =====================================================
function esFilaMovimientoProtegida(hoja, fila) {
  if (!hoja || Number(fila) < 2) return false;
  const color = String(hoja.getRange(Number(fila), 7).getBackground() || "").toLowerCase();
  return color === COLOR_PROTEGIDO_MOVIMIENTOS;
}

// =====================================================
// ELIMINAR MOVIMIENTO
// =====================================================
function eliminarMovimiento(fila, id) {
  const lock = LockService.getScriptLock();
  lock.waitLock(15000);
  try {
    const archivo = SpreadsheetApp.getActiveSpreadsheet();
    const hoja = archivo.getSheetByName("MOVIMIENTOS");
    if (!hoja) throw new Error('No existe la pestaña "MOVIMIENTOS".');

    const filaReal = buscarFilaMovimiento(hoja, id, fila);

    // Los movimientos marcados en azul son permanentes y no se eliminan
    // ni siquiera desde la acción de borrar un movimiento individual.
    if (filaReal && esFilaMovimientoProtegida(hoja, filaReal)) {
      return respuestaJSON({
        ok: false,
        protegido: true,
        error: "Este movimiento está protegido porque su celda NOTAS está marcada en azul."
      });
    }

    // Si no existe, se considera éxito para que un reintento no quede bloqueado.
    if (!filaReal) {
      return respuestaJSON({
        ok: true,
        yaNoExiste: true,
        mensaje: "El movimiento ya no existe en el servidor"
      });
    }

    hoja.deleteRow(filaReal);

    return respuestaJSON({
      ok: true,
      fila: filaReal,
      mensaje: "Movimiento eliminado correctamente"
    });
  } finally {
    lock.releaseLock();
  }
}

// =====================================================
// OBTENER CLIENTES Y ELEMENTOS
// =====================================================

function obtenerCatalogos() {

  try {

    const archivo =
      SpreadsheetApp
        .getActiveSpreadsheet();

    const hojaClientes =
      archivo.getSheetByName(
        "CLIENTES"
      );

    const hojaElementos =
      archivo.getSheetByName(
        "ELEMENTOS"
      );

    if (!hojaClientes) {

      throw new Error(
        'No existe la pestaña "CLIENTES".'
      );

    }

    if (!hojaElementos) {

      throw new Error(
        'No existe la pestaña "ELEMENTOS".'
      );

    }

    const clientesData =
      hojaClientes
        .getDataRange()
        .getValues();

    const elementosData =
      hojaElementos
        .getDataRange()
        .getValues();

    const clientes = [];

    // =================================================
    // CLIENTES
    //
    // A = CLIENTE
    // =================================================

    for (
      let i = 1;
      i < clientesData.length;
      i++
    ) {

      const cliente =
        String(
          clientesData[i][0] || ""
        ).trim();

      if (cliente) {

        clientes.push(
          cliente
        );

      }

    }

    // =================================================
    // ELEMENTOS
    //
    // A = ELEMENTO
    // B = CLIENTE
    // =================================================

    const elementos = [];

    for (
      let i = 1;
      i < elementosData.length;
      i++
    ) {

      const elemento =
        String(
          elementosData[i][0] || ""
        ).trim();

      const cliente =
        String(
          elementosData[i][1] || ""
        ).trim();

      if (elemento) {

        elementos.push({

          elemento:
            elemento,

          cliente:
            cliente

        });

      }

    }

    return ContentService
      .createTextOutput(
        JSON.stringify({

          ok: true,

          clientes:
            clientes,

          elementos:
            elementos

        })
      )
      .setMimeType(
        ContentService.MimeType.JSON
      );

  }

  catch (error) {

    return ContentService
      .createTextOutput(
        JSON.stringify({

          ok: false,

          error:
            error.toString()

        })
      )
      .setMimeType(
        ContentService.MimeType.JSON
      );

  }

}

// =====================================================
// LIMPIAR INVENTARIO Y REINICIAR XCC
// Conserva movimientos cuyo fondo de G (NOTAS) sea #4a86e8.
// Mantiene encabezados, catálogo y configuración ESTIBAS XCC.
// =====================================================
function limpiarInventarioCompleto() {
  const lock = LockService.getScriptLock();
  lock.waitLock(30000);
  try {
    const archivo = SpreadsheetApp.getActiveSpreadsheet();
    const hojaMovimientos = archivo.getSheetByName("MOVIMIENTOS");
    const hojaInventarioXCC = archivo.getSheetByName("INVENTARIO XCC");

    // Validar ambas pestañas antes de realizar cualquier borrado.
    if (!hojaMovimientos) throw new Error('No existe la pestaña "MOVIMIENTOS".');
    if (!hojaInventarioXCC) throw new Error('No existe la pestaña "INVENTARIO XCC".');

    const ultimaFila = hojaMovimientos.getLastRow();
    const filasEliminar = [];
    const movimientosProtegidos = [];

    if (ultimaFila >= 2) {
      const cantidadFilas = ultimaFila - 1;
      const datos = hojaMovimientos.getRange(2, 1, cantidadFilas, 8).getValues();
      const fondosNotas = hojaMovimientos.getRange(2, 7, cantidadFilas, 1).getBackgrounds();
      let eliminadasAntes = 0;

      for (let i = 0; i < datos.length; i++) {
        const fila = datos[i];
        const tieneDatos = fila.some(valor => valor !== "" && valor !== null);
        const color = String(fondosNotas[i][0] || "").toLowerCase();
        const protegida = tieneDatos && color === COLOR_PROTEGIDO_MOVIMIENTOS;
        const numeroFilaOriginal = i + 2;

        if (protegida) {
          let id = String(fila[7] || "").trim();
          if (!id) {
            id = "mov-protegido-" + Date.now() + "-" + numeroFilaOriginal;
            hojaMovimientos.getRange(numeroFilaOriginal, 8).setValue(id);
          }
          movimientosProtegidos.push({
            id: id,
            fila: numeroFilaOriginal - eliminadasAntes,
            fecha: convertirFecha(fila[0]),
            hora: convertirHora(fila[1]),
            cliente: String(fila[2] || "").trim(),
            elemento: String(fila[3] || "").trim(),
            cantidad: convertirNumero(fila[4]),
            estado: String(fila[5] || "").trim(),
            notas: String(fila[6] || "").trim(),
            protegido: true,
            sincronizado: true
          });
        } else {
          filasEliminar.push(numeroFilaOriginal);
          eliminadasAntes++;
        }
      }
    }

    // Borrar desde abajo hacia arriba para no desplazar las filas pendientes.
    for (let i = filasEliminar.length - 1; i >= 0; i--) {
      hojaMovimientos.deleteRow(filasEliminar[i]);
    }

    // Reiniciar todo el historial de inventario XCC, conservando encabezados
    // y su formato. La pestaña ESTIBAS XCC (configuración) no se toca.
    // Antes de vaciar el historial, guardar los objetivos más recientes
    // que todavía solo existan en INVENTARIO XCC.
    migrarObjetivosXCCDesdeHistorial(archivo, hojaInventarioXCC);

    const ultimaFilaXCC = hojaInventarioXCC.getLastRow();
    const ultimaColumnaXCC = Math.max(hojaInventarioXCC.getLastColumn(), 8);
    const filasXCCEliminadas = Math.max(0, ultimaFilaXCC - 1);
    if (filasXCCEliminadas > 0) {
      hojaInventarioXCC.getRange(2, 1, filasXCCEliminadas, ultimaColumnaXCC).clearContent();
    }

    SpreadsheetApp.flush();
    return respuestaJSON({
      ok: true,
      movimientosEliminados: filasEliminar.length,
      movimientosProtegidos: movimientosProtegidos,
      cantidadProtegidos: movimientosProtegidos.length,
      registrosXCCEliminados: filasXCCEliminadas,
      mensaje: "Limpieza completada. Los movimientos azules se conservaron."
    });
  } finally {
    lock.releaseLock();
  }
}

// =====================================================
// OBTENER INVENTARIO DEL DÍA
// =====================================================

function obtenerInventario(e) {
  try {
    const fechaSolicitada = String(e && e.parameter ? e.parameter.fecha || "" : "").trim();
    const archivo = SpreadsheetApp.getActiveSpreadsheet();
    const hoja = archivo.getSheetByName("MOVIMIENTOS");
    if (!hoja) throw new Error('No existe la pestaña "MOVIMIENTOS".');

    const ultimaFila = Math.max(hoja.getLastRow(), 1);
    const ultimaColumna = Math.max(7, Math.min(hoja.getLastColumn(), 8));
    const datos = hoja.getRange(1, 1, ultimaFila, ultimaColumna).getValues();
    const fondosNotas = hoja.getRange(1, 7, ultimaFila, 1).getBackgrounds();
    const registros = [];

    for (let i = 1; i < datos.length; i++) {
      const fila = datos[i];
      const fechaFila = convertirFecha(fila[0]);
      const tieneDatos = fila.some(valor => valor !== "" && valor !== null);
      const protegido = tieneDatos && String(fondosNotas[i][0] || "").toLowerCase() === COLOR_PROTEGIDO_MOVIMIENTOS;

      // Los registros normales son solo del día solicitado.
      // Los materiales marcados en azul se muestran todos los días.
      if (fechaFila !== fechaSolicitada && !protegido) continue;
      if (!tieneDatos) continue;

      registros.push({
        fila: i + 1,
        id: String(fila[7] || "").trim(),
        fecha: fechaFila,
        hora: convertirHora(fila[1]),
        cliente: String(fila[2] || "").trim(),
        elemento: String(fila[3] || "").trim(),
        cantidad: convertirNumero(fila[4]),
        estado: String(fila[5] || "").trim(),
        notas: String(fila[6] || "").trim(),
        protegido: protegido,
        sincronizado: true
      });
    }

    return respuestaJSON({ok: true, registros});
  } catch (error) {
    return respuestaJSON({ok: false, error: error.toString()});
  }
}

// =====================================================
// CONVERTIR FECHA
// =====================================================

function convertirFecha(
  valor
) {

  // Si Google Sheets entrega una fecha real

  if (
    valor instanceof Date &&
    !isNaN(
      valor.getTime()
    )
  ) {

    return Utilities.formatDate(

      valor,

      Session.getScriptTimeZone(),

      "dd/MM/yyyy"

    );

  }

  // Si entrega número serial de Sheets

  if (
    typeof valor === "number"
  ) {

    try {

      const fecha =
        new Date(

          Math.round(

            (
              valor -
              25569
            ) *
            86400 *
            1000

          )

        );

      return Utilities.formatDate(

        fecha,

        Session.getScriptTimeZone(),

        "dd/MM/yyyy"

      );

    }

    catch (error) {

      return String(
        valor
      );

    }

  }

  // Texto

  const texto =
    String(
      valor || ""
    ).trim();

  if (!texto) {

    return "";

  }

  // Formato dd/MM/yyyy

  const patron =
    /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;

  const coincidencia =
    texto.match(
      patron
    );

  if (coincidencia) {

    const dia =
      coincidencia[1]
        .padStart(
          2,
          "0"
        );

    const mes =
      coincidencia[2]
        .padStart(
          2,
          "0"
        );

    const año =
      coincidencia[3];

    return (

      dia +
      "/" +
      mes +
      "/" +
      año

    );

  }

  // Intentar convertir cualquier
  // otro formato de fecha

  const fecha =
    new Date(
      texto
    );

  if (
    !isNaN(
      fecha.getTime()
    )
  ) {

    return Utilities.formatDate(

      fecha,

      Session.getScriptTimeZone(),

      "dd/MM/yyyy"

    );

  }

  return texto;

}

// =====================================================
// CONVERTIR HORA
// =====================================================

function convertirHora(
  valor
) {

  // Hora como objeto Date

  if (
    valor instanceof Date &&
    !isNaN(
      valor.getTime()
    )
  ) {

    return Utilities.formatDate(

      valor,

      Session.getScriptTimeZone(),

      "HH:mm:ss"

    );

  }

  // Hora como número decimal

  if (
    typeof valor === "number"
  ) {

    const totalSegundos =
      Math.round(

        valor *
        24 *
        60 *
        60

      );

    const horas =
      Math.floor(

        totalSegundos /
        3600

      );

    const minutos =
      Math.floor(

        (
          totalSegundos %
          3600
        ) /
        60

      );

    const segundos =
      totalSegundos %
      60;

    return (

      String(
        horas
      ).padStart(
        2,
        "0"
      )

      +

      ":" +

      String(
        minutos
      ).padStart(
        2,
        "0"
      )

      +

      ":" +

      String(
        segundos
      ).padStart(
        2,
        "0"
      )

    );

  }

  return String(
    valor || ""
  ).trim();

}

// =====================================================
// CONVERTIR CANTIDAD
// =====================================================

function convertirNumero(
  valor
) {

  if (
    typeof valor === "number"
  ) {

    return valor;

  }

  let texto =
    String(
      valor || ""
    ).trim();

  if (!texto) {

    return 0;

  }

  /*
    Permite:

    1800
    18.000
    18,000
    18.000,50
  */

  if (
    texto.includes(".") &&
    texto.includes(",")
  ) {

    texto =
      texto

        .replace(
          /\./g,
          ""
        )

        .replace(
          ",",
          "."
        );

  }

  else {

    texto =
      texto.replace(
        ",",
        "."
      );

  }

  const numero =
    Number(
      texto
    );

  return isNaN(
    numero
  )

    ? 0

    : numero;

}

// =====================================================
// OBTENER ESTIBAS XCC + ÚLTIMO REGISTRO
// =====================================================
function obtenerXCC() {
  try {
    const archivo = SpreadsheetApp.getActiveSpreadsheet();
    const hojaConfig = archivo.getSheetByName("ESTIBAS XCC");
    const hojaInventario = archivo.getSheetByName("INVENTARIO XCC");
    if (!hojaConfig) throw new Error('No existe la pestaña "ESTIBAS XCC".');
    if (!hojaInventario) throw new Error('No existe la pestaña "INVENTARIO XCC".');
    const datosConfig = hojaConfig.getDataRange().getValues();
    const datosInventario = hojaInventario.getDataRange().getValues();
    const objetivosConfigurados = leerObjetivosXCC(archivo);
    const configuracion = [];
    for (let i = 1; i < datosConfig.length; i++) {
      const cliente = String(datosConfig[i][0] || "").trim();
      const estibasDia = Number(datosConfig[i][1]) || 0;
      if (cliente && estibasDia > 0) configuracion.push({ cliente, estibasDia });
    }
    const ultimos = {};
    for (let i = 1; i < datosInventario.length; i++) {
      const fila = datosInventario[i];
      const fecha = convertirFecha(fila[0]);
      const cliente = String(fila[1] || "").trim();
      if (!cliente) continue;
      const inventarioActual = Number(fila[3]) || 0;
      const objetivo = Number(fila[4]) || 0;
      const diasCubiertos = Number(fila[5]) || (Number(fila[2]) > 0 ? inventarioActual / Number(fila[2]) : 0);
      const faltante = Number(fila[6]) || (objetivo - inventarioActual);
      const id = String(fila[7] || "").trim();
      const fechaOrden = convertirFechaOrden(fila[0]);
      if (!ultimos[cliente] || fechaOrden > ultimos[cliente].fechaOrden) {
        ultimos[cliente] = { fecha, fechaOrden, inventarioActual, objetivo, diasCubiertos, faltante, id, fila: i + 1 };
      }
    }
    const resultado = configuracion.map(item => {
      const ultimo = ultimos[item.cliente];
      const clave = claveClienteXCC(item.cliente);
      const tieneObjetivoGuardado = Object.prototype.hasOwnProperty.call(objetivosConfigurados, clave);
      const objetivo = tieneObjetivoGuardado ? objetivosConfigurados[clave] : (ultimo ? ultimo.objetivo : 0);
      return {
        cliente: item.cliente,
        estibasDia: item.estibasDia,
        ultimo: ultimo
          ? { fecha: ultimo.fecha, inventarioActual: ultimo.inventarioActual, objetivo: objetivo, diasCubiertos: ultimo.diasCubiertos, faltante: objetivo - ultimo.inventarioActual, id: ultimo.id, fila: ultimo.fila }
          : (tieneObjetivoGuardado ? { fecha: "", inventarioActual: 0, objetivo: objetivo, diasCubiertos: 0, faltante: objetivo, id: "", fila: 0 } : null)
      };
    });
    return ContentService.createTextOutput(JSON.stringify({ ok: true, configuracion: resultado })).setMimeType(ContentService.MimeType.JSON);
  } catch (error) {
    return ContentService.createTextOutput(JSON.stringify({ ok: false, error: error.toString() })).setMimeType(ContentService.MimeType.JSON);
  }
}

// =====================================================
// CONVERTIR FECHA PARA ORDENAR
// =====================================================
function convertirFechaOrden(valor) {
  if (valor instanceof Date && !isNaN(valor.getTime())) return valor.getTime();
  const texto = String(valor || "").trim();
  const partes = texto.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (partes) return new Date(Number(partes[3]), Number(partes[2]) - 1, Number(partes[1])).getTime();
  const fecha = new Date(texto);
  return !isNaN(fecha.getTime()) ? fecha.getTime() : 0;
}

// =====================================================
// DIAGNÓSTICO
// =====================================================

function diagnostico() {

  try {

    const archivo =
      SpreadsheetApp
        .getActiveSpreadsheet();

    const hoja =
      archivo.getSheetByName(
        "MOVIMIENTOS"
      );

    if (!hoja) {

      throw new Error(
        'No existe la pestaña "MOVIMIENTOS".'
      );

    }

    const datos =
      hoja
        .getDataRange()
        .getValues();

    const resultado = {

      ok:
        true,

      nombreHoja:
        hoja.getName(),

      cantidadFilas:
        datos.length,

      cantidadColumnas:
        hoja.getLastColumn(),

      encabezados:
        datos.length > 0
          ? datos[0]
          : [],

      registros:
        datos
          .slice(
            1,
            11
          )

          .map(

            (
              fila,
              indice
            ) => {

              return {

                fila:
                  indice + 2,

                fechaOriginal:
                  String(
                    fila[0]
                  ),

                fechaTipo:
                  Object
                    .prototype
                    .toString
                    .call(
                      fila[0]
                    ),

                fechaConvertida:
                  convertirFecha(
                    fila[0]
                  ),

                hora:
                  convertirHora(
                    fila[1]
                  ),

                cliente:
                  String(
                    fila[2] || ""
                  ),

                elemento:
                  String(
                    fila[3] || ""
                  ),

                cantidad:
                  fila[4],

                estado:
                  String(
                    fila[5] || ""
                  ),

                notas:
                  String(
                    fila[6] || ""
                  )

              };

            }

          )

    };

    return ContentService
      .createTextOutput(
        JSON.stringify(
          resultado,
          null,
          2
        )
      )
      .setMimeType(
        ContentService.MimeType.JSON
      );

  }

  catch (error) {

    return ContentService
      .createTextOutput(
        JSON.stringify({

          ok:
            false,

          error:
            error.toString()

        }, null, 2)
      )
      .setMimeType(
        ContentService.MimeType.JSON
      );

  }

}



