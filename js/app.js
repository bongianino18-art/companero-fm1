// SPDX-License-Identifier: GPL-3.0-only
(async () => {
  const $ = (id) => document.getElementById(id)
  const { Duo, NOMBRES, G, NEGRA, huella, revisar } = Elements
  const reloj = new Reloj(), toques = new Toques()
  const guardado = JSON.parse(localStorage.getItem('ajustes') || '{}')
  const aj = { bpm: 120, compas: 4, volumen: 80, mudo: false, ajuste: 0, vuelta: false, permiso: false, ...guardado }
  const recordar = () => localStorage.setItem('ajustes', JSON.stringify(aj))
  let almacen, radio = null, duo = null, cable = null, activa = null, entrando = null, reintentos = 0, despierto = null
  const listo = () => !!duo?.listo
  const conCable = () => !!cable?.salida
  const hora = (t) => new Date(t).toLocaleString('es-AR', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })

  // ------------------------------------------------------------ avisos y ventanas
  let borrarAviso
  function aviso(texto, boton, fn) {
    const a = $('aviso'), b = a.querySelector('button')
    a.querySelector('span').textContent = texto
    b.hidden = !boton
    b.textContent = boton || ''
    b.onclick = () => { a.hidden = true; intentar(fn) }
    a.hidden = false
    clearTimeout(borrarAviso)
    borrarAviso = setTimeout(() => (a.hidden = true), boton ? 9000 : 5000)
  }
  async function intentar(fn) { try { return await fn() } catch (e) { aviso(e.message || 'Algo falló. Probá otra vez.') } }
  const crear = (tag, props = {}, ...hijos) => {
    const n = Object.assign(document.createElement(tag), props)
    n.append(...hijos.filter((h) => h !== null && h !== undefined))
    return n
  }
  const boton = (texto, fn, clase = '') => crear('button', { type: 'button', textContent: texto, className: clase, onclick: () => intentar(fn) })
  const pila = (...h) => crear('div', { className: 'pila' }, ...h)
  const fila = (...h) => crear('div', { className: 'fila' }, ...h)
  const v = $('ventana')
  function abrir(titulo, ...h) {
    v.replaceChildren(crear('h2', { textContent: titulo }), ...h)
    if (!v.open) v.showModal()
  }
  const cerrar = () => v.close()
  v.addEventListener('click', (e) => { if (e.target === v) cerrar() })
  function confirmar(titulo, texto, si) {
    return new Promise((ok) => {
      let r = false
      abrir(titulo, crear('p', { textContent: texto }), pila(boton(si, () => { r = true; cerrar() }, 'fuerte'), boton('Cancelar', cerrar)))
      v.addEventListener('close', () => ok(r), { once: true })
    })
  }

  // ------------------------------------------------------------ metronomo
  const minimo = () => (listo() && !conCable() ? 60 : 30), maximo = () => (listo() && !conCable() ? 180 : 300)
  function tempo(bpm) {
    const pedido = Math.round(bpm)
    bpm = Math.max(minimo(), Math.min(maximo(), pedido))
    if (pedido !== bpm && listo()) aviso('Con el sinte conectado, el tempo va de 60 a 180.')
    reloj.ponerTempo(bpm)
    if (listo() && !conCable()) duo.pedirTempo(bpm)
    aj.bpm = bpm
    recordar()
    verTempo()
  }
  function verTempo() {
    $('tempo').firstChild.textContent = reloj.bpm
    const b = $('barra')
    b.min = minimo(); b.max = maximo(); b.value = reloj.bpm
  }
  function verMetronomo() {
    $('compas').textContent = aj.compas
    $('pulsos').replaceChildren(...Array.from({ length: aj.compas }, () => crear('i')))
    $('mudo').textContent = aj.mudo ? 'Clic: no' : 'Clic: sí'
    $('mudo').setAttribute('aria-pressed', aj.mudo)
    $('volumen').value = aj.volumen
    Object.assign(reloj, { compas: aj.compas, volumen: aj.volumen / 100, mudo: aj.mudo, ajuste: aj.ajuste })
    reloj.aplicarVolumen()
    recordar()
  }
  function verMarcha() {
    const anda = reloj.sonando
    $('play').textContent = anda ? 'Stop' : 'Play'
    $('play').toggleAttribute('data-anda', anda)
    mantenerPantalla()
  }
  function guiar() { // quien lleva el pulso: el sinte (por Bluetooth) o el celular
    reloj.cable = conCable() ? cable.salida : null
    const d = duo
    if (d) d.relojAjeno = conCable()
    reloj.guia = listo() && !conCable() && d.corriendo ? () => { const p = d.posicion(); return p === null ? null : p / NEGRA } : null
  }
  for (const b of document.querySelectorAll('[data-paso]')) {
    let rep
    const paso = +b.dataset.paso, soltar = () => clearTimeout(rep)
    const seguir = () => { tempo(reloj.bpm + paso); rep = setTimeout(seguir, 110) }
    b.onpointerdown = () => { tempo(reloj.bpm + paso); rep = setTimeout(seguir, 450) }
    b.onpointerup = b.onpointerleave = b.onpointercancel = soltar
    b.oncontextmenu = (e) => e.preventDefault()
    b.onclick = (e) => { if (e.detail === 0) tempo(reloj.bpm + paso) } // teclado o lector de pantalla
  }
  $('barra').oninput = (e) => tempo(+e.target.value)
  $('toque').onpointerdown = () => { const t = toques.tocar(); if (t) tempo(t) }
  $('compas-menos').onclick = () => { aj.compas = Math.max(1, aj.compas - 1); verMetronomo() }
  $('compas-mas').onclick = () => { aj.compas = Math.min(12, aj.compas + 1); verMetronomo() }
  $('mudo').onclick = () => { aj.mudo = !aj.mudo; verMetronomo() }
  $('volumen').oninput = (e) => { aj.volumen = +e.target.value; verMetronomo() }
  $('play').onclick = () => intentar(async () => {
    await reloj.despertar()
    const porAire = listo() && !conCable()
    if (reloj.sonando) { if (porAire) duo.parar(); reloj.parar() }
    else { if (porAire) duo.tocar(); guiar(); await reloj.arrancar() }
  })
  reloj.addEventListener('estado', verMarcha)
  reloj.addEventListener('tempo', verTempo)
  latidos(12, () => { duo?.tick(); reloj.programar() })
  const dibujar = () => {
    const p = reloj.visible(), n = p ? ((p.n % aj.compas) + aj.compas) % aj.compas : -1
    const largo = Math.min(0.16, 24 / reloj.bpm)
    ;[...$('pulsos').children].forEach((x, i) => x.classList.toggle('ya', i === n && p.hace < largo))
    requestAnimationFrame(dibujar)
  }
  requestAnimationFrame(dibujar)

  async function mantenerPantalla() {
    const hace = reloj.sonando || !!duo
    if (hace && !despierto && document.visibilityState === 'visible') {
      despierto = 'pidiendo'
      despierto = await navigator.wakeLock?.request('screen').catch(() => null) || null
      despierto?.addEventListener('release', () => (despierto = null))
    } else if (!hace && despierto?.release) despierto.release()
  }
  document.addEventListener('visibilitychange', mantenerPantalla)

  // ------------------------------------------------------------ conexion
  function verEstado(texto, e) {
    $('conexion').querySelector('span').textContent = texto
    $('conexion').dataset.e = e || ''
    const falta = !listo()
    $('guardar').disabled = falta || !!entrando
  }
  function estadoActual() {
    const c = conCable() ? ' + cable' : ''
    if (duo && !duo.listo) return verEstado('Conectando…', 'medio')
    if (listo()) return verEstado(radio.usb ? 'Cable: todo' : (radio.demo ? 'Demostración' : 'Bluetooth') + c, 'bien')
    if (conCable()) return verEstado('Cable: tempo', 'bien')
    verEstado('Desconectado')
  }
  async function unir() {
    verEstado('Conectando…', 'medio')
    await radio.conectar()
    const d = (duo = new Duo((m) => radio.enviar(m)))
    radio.alRecibir = (a, b, c) => d.recibir(a, b, c)
    radio.alCortar = () => d.soltar('radio')
    d.addEventListener('version', () => {
      const r = radio
      duo = null; radio = null; r.desconectar(); estadoActual()
      abrir('Hay que actualizar Elements', crear('p', { textContent: 'Esta app funciona con Elements 1.0.3 o 1.0.4. El sinte tiene otra versión.' }), pila(boton('Entendido', cerrar)))
    })
    d.addEventListener('listo', () => {
      reintentos = 0
      if (!conCable()) reloj.ponerTempo(d.bpm)
      guiar(); verTempo(); estadoActual()
      if (d.corriendo && !conCable()) reloj.arrancar()
      aviso('Conectado. Ya podés guardar lo que suena.')
    })
    d.addEventListener('marcha', () => {
      if (!d.listo || conCable()) return
      reloj.desdeArriba(); guiar()
      d.corriendo ? intentar(() => reloj.arrancar()) : reloj.parar()
    })
    d.addEventListener('cambio', () => {
      if (!d.listo) return
      if (!conCable() && d.tempoPend === null) reloj.ponerTempo(d.bpm)
      if (!d.ocupado) { cuidarPronto(); if (activa && !entrando) verEscenas() }
    })
    d.addEventListener('corte', (e) => intentar(() => cortado(d, e.detail)))
    setTimeout(() => {
      if (duo === d && !d.listo && !d.cerrado && (!d.unido || radio.usb)) {
        const usb = radio.usb
        d.cerrado = true
        radio.desconectar(); duo = radio = null; guiar(); estadoActual(); verTempo()
        if (usb) return aviso('Cable listo para tempo, Play y Stop. Para las escenas, este Elements necesita Bluetooth.', 'Sumarlo', porBluetooth)
        aviso('El sinte no contestó. Revisá que esté en Elements y sin otro FM-1 conectado.')
      }
    }, radio.usb ? 5000 : 8000)
    mantenerPantalla()
  }
  async function cortado(d, { por, foto }) {
    if (duo !== d) return
    duo = null
    const r = radio
    try { r.desconectar() } catch {}
    entrando = null
    guiar() // el metronomo sigue solo, sin saltar
    estadoActual(); verTempo(); verEscenas()
    if (foto && revisar(foto)) await almacen.rescatar(foto, 'Antes del corte')
    if (r.usb) { radio = null; return aviso(conCable() ? 'El sinte cerró la conexión. No se perdió nada.' : 'Se soltó el cable. Tu loop sigue en el sinte y tenés copia.') }
    if (por === 'chau') { radio = null; return aviso('El sinte cerró la conexión. No se perdió nada.') }
    if (reintentos >= 8) { radio = null; return aviso('No pude volver a conectar. No se perdió nada.', 'Conectar', conectar) }
    if (!reintentos) aviso('Se cortó la conexión. Tu loop sigue en el sinte; intento volver.')
    reintentos++
    verEstado('Reconectando…', 'medio')
    setTimeout(() => {
      if (radio !== r || duo) return
      unir().catch(() => { duo = null; cortado2(r) })
    }, 3500)
  }
  function cortado2(r) { // no se pudo: probar de nuevo
    if (radio !== r) return
    duo = { cerrado: true, tick() {} }
    const falso = duo
    intentar(() => cortado(falso, { por: 'radio', foto: null }))
  }
  function soltarTodo() {
    const d = duo, r = radio
    const foto = d?.listo ? d.foto() : null
    duo = radio = null
    if (d) d.cerrado = true
    r?.desconectar()
    r?.apagar?.()
    guiar(); estadoActual(); verTempo(); verEscenas(); mantenerPantalla()
    if (foto && revisar(foto)) almacen.rescatar(foto, 'Al desconectar')
  }
  async function porBluetooth() {
    cerrar()
    if (!Bluetooth.hay()) throw new Error('Este navegador no permite Bluetooth. Abrí la app con Chrome en Android.')
    await reloj.despertar()
    try { radio = await Bluetooth.elegir() } catch (e) {
      if (e.name === 'NotFoundError') return aviso('No elegiste ningún equipo.')
      throw new Error('No pude usar el Bluetooth. Fijate que esté encendido y que Chrome tenga permiso de «Dispositivos cercanos».')
    }
    reintentos = 0
    try { await unir() } catch { radio = duo = null; estadoActual(); throw new Error('No pude conectar con el sinte. Acercalo, apagalo y prendelo, y probá otra vez.') }
  }
  async function porCable() {
    cerrar()
    if (!Cable.hay()) throw new Error('Este navegador no permite el cable. Abrí la app con Chrome en Android.')
    await reloj.despertar()
    let habia = false
    const revisarCable = () => {
      const hay = conCable()
      if (habia && !hay) { radio?.usb ? duo?.soltar('radio') : aviso('Se soltó el cable. El metrónomo sigue en el celular.') }
      const nuevo = hay && !habia
      habia = hay
      guiar(); estadoActual(); verTempo()
      if (nuevo) duo ? aviso('Cable listo: el celular lleva el pulso.') : intentar(todoPorCable)
    }
    try { cable = await Cable.abrir(revisarCable) } catch { throw new Error('Chrome no dio permiso para usar el cable.') }
    revisarCable()
    if (!conCable()) aviso('No encuentro el sinte en el cable. Usá un cable USB de datos y enchufalo directo al celular.')
  }
  // Con el Elements preparado, el cable lleva tambien las escenas. Con el original no contesta, y queda solo el pulso.
  async function todoPorCable() {
    if (!cable.entrada || duo) return
    radio = {
      usb: true,
      conectar: async () => { cable.entrada.onmidimessage = (e) => e.data.length === 3 && radio?.alRecibir?.(e.data[0], e.data[1], e.data[2]) },
      enviar: (m) => { try { for (const [canal, cc, v] of m) cable.salida.send([0xb0 | canal, cc, v]) } catch { duo?.soltar('radio') } },
      desconectar: () => { if (cable.entrada) cable.entrada.onmidimessage = null }
    }
    await unir()
  }
  async function demostracion() {
    cerrar()
    await reloj.despertar()
    verEstado('Preparando demostración…', 'medio')
    let s
    try { s = await Simulador.crear(reloj.ctx) } catch { estadoActual(); throw new Error('La demostración necesita internet.') }
    radio = { demo: true, s, conectar: () => s.conectar(), enviar: (m) => s.enviar(m), desconectar: () => s.desconectar(), apagar: () => s.cerrar() }
    s.alRecibir = (a, b, c) => radio?.alRecibir(a, b, c)
    s.alCortar = () => radio?.alCortar()
    await s.pausa(2600)
    await s.grabar(0, [0, 2, 4, 2])
    await s.grabar(2, [0, 3])
    await unir()
    globalThis.demo = { s, get duo() { return duo }, reloj, almacen, corte: () => { const d = duo; s.desconectar(); d.soltar('radio') } }
  }
  function conectar() {
    if (duo || radio) return abrir('Conexión', pila(boton('Desconectar', () => { cerrar(); soltarTodo() }), conCable() ? null : boton('Sumar el cable: lleva el pulso', porCable), boton('Cerrar', cerrar)))
    abrir('Conectar el sinte',
      crear('p', { textContent: 'Para tocar en vivo, usá el cable: lleva el pulso, Play y Stop. Las escenas van por cable solo si el sinte tiene el Elements preparado para eso; si no, sumá el Bluetooth.' }),
      pila(boton('Por cable', porCable, 'fuerte'), boton('Por Bluetooth', porBluetooth), boton('Demostración, sin sinte', demostracion), boton('Cerrar', cerrar)))
  }
  $('conexion').onclick = conectar

  // ------------------------------------------------------------ copias automaticas
  let cuidando, ultimaCopia = 0
  function cuidarPronto() {
    clearTimeout(cuidando)
    cuidando = setTimeout(async () => {
      if (!listo() || duo.ocupado || !duo.verificado() || Date.now() - ultimaCopia < 60000) return listo() && cuidarPronto()
      ultimaCopia = Date.now()
      const f = duo.foto()
      if (revisar(f)) await almacen.rescatar(f, 'Copia automática')
    }, 8000)
  }

  // ------------------------------------------------------------ escenas
  const resumen = (e) => {
    const d = almacen.actual(e)
    return `${60 + d.g[G.TEMPO]} · ${d.capas.length} ${d.capas.length === 1 ? 'capa' : 'capas'}`
  }
  function verEscenas() {
    const lista = almacen.visibles
    $('vacio').hidden = !!lista.length
    const sigue = activa && listo() ? huella(duo.foto()) : null
    $('grilla').replaceChildren(...lista.map((e) => {
      const n = crear('div', { className: 'escena' },
        crear('button', { className: 'tocar', onclick: () => intentar(() => tocar(e)) }, crear('b', { textContent: e.nombre }),
          crear('small', { textContent: entrando === e.id ? 'Entrando…' : resumen(e) + (activa === e.id && sigue !== null && sigue !== huella(almacen.actual(e)) ? ' · cambiada' : '') })),
        crear('button', { className: 'mas', textContent: '⋯', ariaLabel: 'Opciones de ' + e.nombre, onclick: () => opciones(e) }))
      n.style.setProperty('--c', e.color)
      n.classList.toggle('activa', activa === e.id && listo())
      n.classList.toggle('entrando', entrando === e.id)
      return n
    }))
    estadoActual()
  }
  async function guardar() {
    const f = await tomarFoto()
    const e = await almacen.crear(f)
    activa = e.id
    verEscenas()
    aviso(`Guardada: ${e.nombre}.`, 'Cambiar nombre', () => opciones(e))
  }
  async function tomarFoto() {
    if (!listo()) throw new Error('Primero conectá el sinte.')
    if (duo.ocupado) throw new Error('Esperá a que termine de entrar la escena.')
    if (!duo.usadas().length) throw new Error('Todavía no hay nada grabado en el sinte.')
    if (!duo.verificado()) aviso('Comprobando la copia…')
    const f = revisar(await duo.fotoSegura())
    if (!f) throw new Error('La copia no salió bien. Probá otra vez.')
    if (conCable()) f.g[G.TEMPO] = Math.max(0, Math.min(120, reloj.bpm - 60)) // el sinte lo mide y puede errar en 1
    return f
  }
  $('guardar').onclick = () => intentar(guardar)
  async function tocar(e) {
    if (!listo()) return aviso('Conectá el sinte para tocar esta escena.', 'Conectar', conectar)
    if (entrando) return aviso('Esperá: está entrando otra escena.')
    if (!aj.permiso) {
      if (!(await confirmar('Cambiar el loop del sinte', 'La escena reemplaza el loop que está sonando. Antes guardo una copia automática. Lo que tengas grabado con SAVE en el sinte no se toca.', 'Sí, usar escenas'))) return
      aj.permiso = true
      recordar()
    }
    let antes
    if (duo.usadas().length) {
      try { antes = await tomarFoto() } catch (err) {
        if (!(await confirmar('No pude copiar el loop actual', err.message + ' Si seguís, lo que suena ahora se pierde.', 'Seguir igual'))) return
      }
      if (antes) await almacen.rescatar(antes, 'Antes de ' + e.nombre)
    }
    const previa = activa
    try { await poner(almacen.actual(e), e.id) } catch (err) {
      if (!antes || !listo()) throw err
      return aviso(err.message, 'Volver al loop anterior', () => poner(antes, previa))
    }
    aviso(`Suena ${e.nombre}.`, antes ? 'Volver atrás' : null, () => poner(antes, previa))
  }
  async function poner(datos, id) {
    const d = duo
    if (!d) throw new Error('Primero conectá el sinte.')
    entrando = id ?? 'otra'
    verEscenas()
    try {
      await d.lanzar(datos, { vuelta: aj.vuelta })
      if (conCable()) tempo(60 + datos.g[G.TEMPO])
      activa = id
    } finally {
      entrando = null
      if (!conCable() && listo()) reloj.ponerTempo(duo.bpm)
      verEscenas()
    }
  }
  function opciones(e) {
    const nombre = crear('input', { type: 'text', value: e.nombre, maxLength: 40, ariaLabel: 'Nombre' })
    nombre.onchange = () => intentar(async () => { await almacen.cambiar(e, { nombre: nombre.value.trim() || e.nombre }); verEscenas() })
    const colores = crear('div', { className: 'colores' }, ...COLORES.map((c, i) => {
      const b = boton('', async () => { await almacen.cambiar(e, { color: c }); verEscenas(); opciones(e) })
      b.ariaLabel = 'Color ' + (i + 1)
      b.setAttribute('aria-pressed', c === e.color)
      b.style.setProperty('--c', c)
      return b
    }))
    abrir('Escena', nombre, colores, pila(
      boton('Guardar acá lo que suena', async () => {
        if (!(await confirmar('¿Cambiar «' + e.nombre + '»?', 'Pasa a tener lo que suena ahora. La versión anterior queda guardada y podés volver a ella.', 'Cambiarla'))) return
        const deshacer = await almacen.nuevaVersion(e, await tomarFoto())
        activa = e.id
        verEscenas()
        aviso(`${e.nombre}: versión nueva guardada.`, 'Deshacer', async () => { await deshacer(); verEscenas() })
      }),
      e.versiones.length > 1 ? boton(`Versiones anteriores (${e.versiones.length - 1})`, () => versiones(e)) : null,
      boton('Duplicar', async () => { await almacen.crear(almacen.actual(e), { nombre: e.nombre + ' (copia)' }); cerrar(); verEscenas() }),
      fila(boton('◀ Mover antes', async () => { await almacen.mover(e, -1); verEscenas() }), boton('Mover después ▶', async () => { await almacen.mover(e, 1); verEscenas() })),
      boton('Borrar', async () => {
        if (!(await confirmar('¿Borrar «' + e.nombre + '»?', 'Queda en Copias, en la papelera, por si la querés recuperar.', 'Borrar'))) return
        const deshacer = await almacen.cambiar(e, { borrada: Date.now() })
        verEscenas()
        aviso(`${e.nombre} borrada.`, 'Deshacer', async () => { await deshacer(); verEscenas() })
      }, 'peligro'),
      boton('Listo', cerrar, 'fuerte')))
  }
  function versiones(e) {
    abrir('Versiones de ' + e.nombre, ...e.versiones.slice(0, -1).reverse().map((x) => crear('div', { className: 'item' },
      crear('span', { textContent: hora(x.t) }, crear('small', { textContent: x.datos.capas.map((c) => NOMBRES[c.p[0]]).join(', ') })),
      boton('Volver a esta', async () => { await almacen.volverAVersion(e, x); cerrar(); verEscenas(); aviso('Listo. La versión que estaba también queda guardada.') }))),
    pila(boton('Cerrar', cerrar)))
  }
  function verEntrada() {
    $('entrada').textContent = aj.vuelta ? 'Entra: al empezar la vuelta' : 'Entra: próximo compás'
    $('entrada').setAttribute('aria-pressed', aj.vuelta)
    recordar()
  }
  $('entrada').onclick = () => { aj.vuelta = !aj.vuelta; verEntrada() }

  // ------------------------------------------------------------ copias
  function copias() {
    const linea = (e, texto, fn, extra) => crear('div', { className: 'item' },
      crear('span', { textContent: e.nombre }, crear('small', { textContent: `${hora(e.borrada || e.creada)} · ${resumen(e)}` })), boton(texto, fn), extra)
    const autos = almacen.autos, basura = almacen.papelera
    abrir('Copias',
      crear('p', { textContent: 'Las escenas viven en este celular. Cada tanto, sacá una copia a un archivo.' }),
      pila(boton('Sacar copia a un archivo', exportar, 'fuerte'), boton('Traer copia de un archivo', () => $('archivo').click())),
      crear('h3', { textContent: 'Copias automáticas' }),
      ...(autos.length ? autos.map((e) => linea(e, 'Pasar a escenas', async () => {
        await almacen.cambiar(e, { auto: false, orden: (almacen.visibles.at(-1)?.orden ?? 0) + 1 }); verEscenas(); copias()
      })) : [crear('p', { textContent: 'Ninguna por ahora. Se hacen solas mientras tocás.' })]),
      crear('h3', { textContent: 'Papelera' }),
      ...(basura.length ? basura.map((e) => linea(e, 'Recuperar', async () => { await almacen.cambiar(e, { borrada: null }); verEscenas(); copias() })) : [crear('p', { textContent: 'Vacía.' })]),
      pila(basura.length ? boton('Vaciar la papelera', async () => {
        if (await confirmar('¿Vaciar la papelera?', `Se borran ${basura.length} para siempre. Esto no se puede deshacer.`, 'Vaciar')) for (const e of basura) await almacen.eliminar(e)
      }, 'peligro') : null, boton('Cerrar', cerrar)))
  }
  $('copias').onclick = copias
  async function exportar() {
    const f = new File([almacen.exportar()], `escenas-fm1-${new Date().toISOString().slice(0, 10)}.json`, { type: 'application/json' })
    const a = crear('a', { href: URL.createObjectURL(f), download: f.name })
    a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 60000)
    aviso(`Copia guardada en Descargas: ${f.name}`)
  }
  $('archivo').onchange = (ev) => intentar(async () => {
    const f = ev.target.files[0]
    ev.target.value = ''
    if (!f) return
    const r = await almacen.importar(await f.text())
    cerrar(); verEscenas()
    aviso(`Copia leída: ${r.nuevas} nuevas, ${r.repetidas} ya estaban` + (r.malas ? `, ${r.malas} dañadas` : '') + '.')
  })

  // ------------------------------------------------------------ ajustes
  function ajustes() {
    const n = crear('output', { textContent: aj.ajuste + ' ms' })
    const b = crear('input', { type: 'range', min: -150, max: 150, step: 5, value: aj.ajuste, ariaLabel: 'Correr el clic' })
    b.oninput = () => { aj.ajuste = +b.value; n.textContent = aj.ajuste + ' ms'; verMetronomo() }
    const nombres = ['nunca', 'al grabar', 'siempre'], c = listo() ? duo.global(G.CLICK) : 1
    abrir('Ajustes',
      crear('h3', { textContent: 'Emparejar el clic con el sinte' }),
      crear('p', { textContent: 'Si el clic del celular suena antes que el sinte, corré a la derecha. Si suena después, a la izquierda.' }), fila(b, n),
      crear('h3', { textContent: 'Clic dentro del sinte' }),
      crear('p', { textContent: listo() ? 'El propio FM-1 puede marcar el pulso: es lo más exacto.' : 'Conectá el sinte para cambiarlo.' }),
      fila(...nombres.map((t, i) => {
        const x = boton(t[0].toUpperCase() + t.slice(1), () => { duo.pedirGlobal(G.CLICK, i); ajustes() })
        x.disabled = !listo()
        x.setAttribute('aria-pressed', listo() && c === i)
        return x
      })),
      crear('h3', { textContent: 'Sobre esta app' }),
      crear('p', { textContent: 'Versión 1.0. Hecha para Elements 1.0.3 y 1.0.4, de Ben Wager. No es una app oficial. Software libre (GPL-3.0). Nada sale de este celular.' }),
      pila(boton('Cerrar', cerrar)))
  }
  $('ajustes').onclick = ajustes

  // ------------------------------------------------------------ arranque
  reloj.bpm = aj.bpm
  verMetronomo(); verTempo(); verMarcha(); verEntrada()
  if (!isSecureContext) aviso('Abierta así, la app no puede usar Bluetooth ni cable. Mirá la guía.')
  try { almacen = await Almacen.abrir() } catch { return abrir('No puedo guardar', crear('p', { textContent: 'Chrome no deja guardar datos acá. ¿Está en modo incógnito? Abrila en una pestaña común.' })) }
  verEscenas()
  addEventListener('pagehide', () => { if (listo()) radio.desconectar() })
  navigator.serviceWorker?.register('sw.js').catch(() => {})
})()
