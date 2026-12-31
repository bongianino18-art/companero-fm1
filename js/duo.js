// SPDX-License-Identifier: GPL-3.0-only
// Habla con un FM-1 que tenga Elements (1.0.3 o posterior) como si el celular fuera el "amigo" de su modo DUO.
// Traducido a JavaScript a partir de src/duo.h, src/core.h y src/play.h de Elements, de Ben Wager
// (https://github.com/benwager/fm1-elements, GPL-3.0-only).
//
// No sabe nada de Bluetooth: recibe mensajes MIDI y entrega mensajes MIDI. Nunca manda la orden SAVE,
// asi que nunca escribe la memoria permanente del equipo.
(() => {
  const PROTOCOLO = 43
  const CAPAS = 8, NOTAS = 2048, P = 32, INSTR = 12
  const P_BARS = 28, P_MUTE = 29, P_USED = 30, P_PULSE = 31
  const B_MANOS = CAPAS * P, B_SONG = B_MANOS + INSTR * P, G_SIZE = 16, BYTES = B_SONG + G_SIZE
  const CELDA = 32, BLOQUES = CAPAS + 1 + NOTAS / CELDA, VENTANA = 24
  const W_NOTE = 6, W_KEY = 10, W_TIME = 12, W_ORDER = 13, W_CHECK = 14, W_LINK = 15
  const E_PLAY = 4, E_COUNT = 5, E_STOP = 6, O_STATE = 10, O_AGAIN = 11, O_READY = 12, O_RESTART = 13
  const L_HELLO = 80, L_WELCOME = 81, L_BYE = 82, L_GOT = 83
  const NEGRA = 96, COMPAS = 384, VUELTA = 6144
  const G = { TEMPO: 0, SWING: 1, BARS: 2, CLICK: 7, KEY: 8, SCALE: 9 }
  const TOPE_G = [120, 16, 4, 2, 3, 122, 127, 2, 11, 6, 11, 2, 99, 16]
  const VIAJA_G = [0, 1, 2, 4, 5, 6, 7, 8, 9] // las demas son privadas de cada equipo
  const NOMBRES = ['THUNDER', 'EARTH', 'AIR', 'SPACE', 'RAIN', 'FIRE', 'SUN', 'SEA', 'WIND', 'ICE', 'MOON', 'SIGNAL']
  const TOPES = { 0: 11, 14: 3, 15: 7, 17: 8, 18: 8, 19: 5, 20: 4, 26: 4, 27: 4, 28: 4, 29: 1, 30: 1, 31: 9 }

  const capaDe = (e) => (e >>> 7) & 7
  const pasoDe = (e) => (e >>> 10) & 255
  const ocupada = (e) => e >>> 29
  const pasos = (bars) => 16 << bars
  const control = (i, e) => ((e ^ (e >>> 13) ^ (e >>> 26)) + i * 37) & 8191
  const esperar = (ms) => new Promise((r) => setTimeout(r, ms))

  // Revisa datos que vienen de un archivo o de la memoria antes de mandarlos al equipo. Devuelve una copia limpia o null.
  function revisar(d) {
    if (!d || !Array.isArray(d.g) || !Array.isArray(d.capas) || !Array.isArray(d.notas)) return null
    if (d.g.length !== G_SIZE || d.capas.length > CAPAS || d.notas.length > NOTAS) return null
    const entero = (v, max) => Number.isInteger(v) && v >= 0 && v <= max
    for (const i of VIAJA_G) if (!entero(d.g[i], TOPE_G[i])) return null
    const vistas = new Map()
    for (const c of d.capas) {
      if (!c || !entero(c.lugar, 7) || vistas.has(c.lugar) || !Array.isArray(c.p) || c.p.length !== P) return null
      for (let i = 0; i < P; i++) {
        const bajo = c.p[0] === 1 || c.p[0] === 5
        if (!entero(c.p[i], i === 26 && bajo ? 127 : TOPES[i] ?? 127)) return null
      }
      if (c.p[1] > (c.p[0] === 5 ? 10 : [8, 9, 11].includes(c.p[0]) ? 9 : 7)) return null
      if (c.p[P_USED] !== 1 || !c.p[P_PULSE] || !c.p[20]) return null
      vistas.set(c.lugar, c.p[P_BARS])
    }
    const notas = []
    for (const e of d.notas) {
      if (!entero(e, 0xffffffff)) return null
      if (!ocupada(e)) continue
      const campo = (e >>> 18) & 511
      if (e >>> 29 === 4 && e & (1 << 27) && !((campo >= 2 && campo < 10) || campo === 24 || campo === 18 || campo === 19)) return null
      if (!vistas.has(capaDe(e)) || pasoDe(e) >= pasos(vistas.get(capaDe(e)))) return null
      notas.push(e)
    }
    return { g: d.g.map((v) => v | 0), capas: d.capas.map((c) => ({ lugar: c.lugar, p: [...c.p] })), notas }
  }
  // Un numero que resume el loop: igual si suena igual, aunque las capas esten en otro casillero.
  const huella = (d) => {
    const sumar = (lista) => lista.reduce((h, v) => (Math.imul(h, 31) + v) | 0, 7)
    const ordenar = (l) => l.sort((x, y) => x - y)
    const capas = d.capas.map((c) => sumar([...c.p, ...ordenar(d.notas.filter((e) => capaDe(e) === c.lugar).map((e) => (e & ~(7 << 7)) >>> 0))]))
    return sumar([...VIAJA_G.map((i) => d.g[i]), ...ordenar(capas)])
  }

  class Duo extends EventTarget {
    // enviar(mensajes): lista de [canal, cc, valor]
    constructor(enviar, ahora = () => performance.now()) {
      super()
      this.enviarYa = enviar
      this.ahora = ahora
      this.unido = this.listo = this.cerrado = false
      this.corriendo = false
      this.saludo = -1e9
      this.reiniciar()
    }
    avisar(que, detalle) { this.dispatchEvent(new CustomEvent(que, { detail: detalle })) }

    reiniciar() {
      this.b = new Uint8Array(BYTES)
      this.llegando = new Uint8Array(CAPAS * P)
      this.n = new Uint32Array(NOTAS)
      const t = this.ahora()
      this.tocado = new Float64Array(BLOQUES).fill(t) // ultimo cambio de cada bloque
      this.bien = new Float64Array(BLOQUES).fill(-1)  // ultima vez que coincidio con el equipo
      this.vigilar = new Map()                        // bloques recien escritos: cuantas veces insistir si no coinciden
      this.cola = []
      this.enCola = new Uint16Array(BLOQUES)
      this.enviado = new Float64Array(BLOQUES)        // cuenta del ultimo mensaje mandado a cada bloque
      this.sordo = new Float64Array(BLOQUES)          // hasta cuando ignorar ecos despues de una perdida
      this.outCount = this.outSeen = this.inCount = this.inTold = 0
      this.outMoved = this.oido = this.latido = t
      this.perdidos = this.rendidos = 0
      this.parte = []
      this.revision = null
      this.ref = null
      this.alarma = null
      this.tempoPend = null
      this.tempoEn = -1e9
      this.ocupado = false
    }

    // ------------------------------------------------------------ lo que se sabe del equipo
    get bpm() { return 60 + this.b[B_SONG + G.TEMPO] }
    global(i) { return this.b[B_SONG + i] }
    usadas() { return [...Array(CAPAS).keys()].filter((l) => this.b[l * P + P_USED]) }
    // El equipo repite lo que recibe si ese bloque cambio hace poco. Mientras haya mensajes propios sin confirmar, lo que
    // llega de ese bloque es un eco viejo: tomarlo vaciaria la copia. Un cambio real se detecta despues con la suma.
    enVuelo(k) { return this.enCola[k] > 0 || this.enviado[k] > this.outSeen || this.ahora() < this.sordo[k] }
    bloqueDe(id) { return id < B_MANOS ? (id / P) | 0 : id >= B_SONG ? CAPAS : -1 }
    // posicion estimada del loop, en 1/96 de negra
    posicion(t = this.ahora()) {
      if (!this.corriendo || !this.ref) return null
      return this.ref.sub + ((t - this.ref.t) * this.bpm * NEGRA) / 60000
    }
    msHasta(multiplo) {
      const p = this.posicion()
      if (p === null) return null
      const m = (((-p % multiplo) + multiplo) % multiplo)
      return (m * 60000) / (this.bpm * NEGRA)
    }
    verificado() {
      for (let k = 0; k < BLOQUES; k++) {
        // Con reloj por cable (relojAjeno) el tempo medido oscila y el sinte casi no manda la suma de este bloque:
        // alcanza con que todo lo mandado este confirmado. Capas y notas se comprueban siempre.
        if (k === CAPAS && this.relojAjeno && !this.enVuelo(k) && this.ahora() - this.tocado[k] > 300) continue
        if (this.enCola[k] || this.bien[k] < this.tocado[k]) return false
      }
      return this.listo
    }
    progreso() {
      let k = 0
      for (let i = 0; i < BLOQUES; i++) k += this.bien[i] >= this.tocado[i]
      return k / BLOQUES
    }
    // foto del loop que tiene ahora el equipo
    foto() {
      const capas = this.usadas().map((l) => ({ lugar: l, p: [...this.b.subarray(l * P, l * P + P)] }))
      const largo = new Map(capas.map((c) => [c.lugar, pasos(c.p[P_BARS])]))
      const notas = [...this.n].filter((e) => ocupada(e) && pasoDe(e) < (largo.get(capaDe(e)) || 0))
      return { g: [...this.b.subarray(B_SONG)], capas, notas }
    }

    // ------------------------------------------------------------ envio con control de flujo
    mandar(canal, cc, v) { this.enviarYa([[canal, cc, v]]) }
    encolar(mensajes, bloque) {
      this.cola.push({ mensajes, bloque })
      if (bloque >= 0) this.enCola[bloque]++
    }
    urgente(ids) { // cambios que tienen que caer juntos (silenciar unas capas y abrir otras)
      const m = ids.map(([id, v]) => {
        this.b[id] = v
        const k = this.bloqueDe(id)
        this.tocado[k] = this.ahora()
        this.vigilar.set(k, 6)
        return [id >> 7, id & 127, v]
      })
      if (!m.length) return
      this.outCount += m.length
      for (const [id] of ids) this.enviado[this.bloqueDe(id)] = this.outCount
      this.enviarYa(m)
    }
    ponByte(id, v) {
      this.b[id] = v
      this.vigilar.set(this.bloqueDe(id), 6)
      this.encolar([[id >> 7, id & 127, v]], this.bloqueDe(id))
    }
    vaciarEspejo(l) {
      this.b.fill(0, l * P, l * P + P)
      this.llegando.fill(0, l * P, l * P + P)
      for (let i = 0; i < NOTAS; i++) if (this.n[i] && capaDe(this.n[i]) === l) {
        this.n[i] = 0
        this.tocado[CAPAS + 1 + ((i / CELDA) | 0)] = this.ahora()
      }
    }
    borrarCapa(l) {
      this.vaciarEspejo(l)
      const id = l * P + P_USED
      this.encolar([[id >> 7, id & 127, 0]], l)
    }
    ponNota(i, e) {
      this.n[i] = e
      const c = control(i, e)
      const partes = [i | ((c & 7) << 11), e & 16383, (e >>> 14) & 16383, (e >>> 28) | ((c >> 3) << 4)]
      const k = CAPAS + 1 + ((i / CELDA) | 0)
      this.vigilar.set(k, 6)
      this.encolar(partes.map((p, j) => [W_NOTE + j, p & 127, p >> 7]), k)
    }
    reenviarBloque(k) {
      if (k < CAPAS) {
        if (!this.b[k * P + P_USED]) return this.borrarCapa(k)
        for (let i = 0; i < P; i++) if (i !== P_USED) this.ponByte(k * P + i, this.b[k * P + i])
        this.ponByte(k * P + P_USED, 1) // siempre al final: habilita la capa completa
      } else if (k === CAPAS) for (const i of VIAJA_G) this.ponByte(B_SONG + i, this.b[B_SONG + i])
      else for (let i = 0; i < CELDA; i++) this.ponNota((k - CAPAS - 1) * CELDA + i, this.n[(k - CAPAS - 1) * CELDA + i])
    }

    // hay que llamarlo unas 80 veces por segundo
    tick() {
      if (this.cerrado) return
      const t = this.ahora()
      if (!this.unido) {
        if (t - this.saludo >= 100) { this.saludo = t; this.mandar(W_LINK, L_HELLO, PROTOCOLO) }
        return
      }
      if (t - this.oido > 1800) return this.soltar('silencio')
      const lleno = t - this.latido >= 300
      if (lleno) { this.latido = t; this.mandar(W_LINK, L_HELLO, PROTOCOLO) }
      if (lleno || this.inTold !== this.inCount) {
        this.inTold = this.inCount
        this.mandar(W_LINK, L_GOT, this.inCount & 127)
      }
      if (this.outSeen === this.outCount) this.outMoved = t
      else if (t - this.outMoved > 700) {
        for (let k = 0; k < BLOQUES; k++) if (this.enviado[k] > this.outSeen) this.sordo[k] = t + 400
        this.enviado.fill(0)
        this.outCount = this.outSeen = 0
        this.outMoved = t
        this.perdidos++
        this.mandar(W_ORDER, O_RESTART, 0)
      }
      if (this.alarma && t >= this.alarma.t) { const a = this.alarma; this.alarma = null; a.fn() }
      if (this.tempoPend !== null && t - this.tempoEn > 45) {
        this.tempoEn = t
        this.anclar(t)
        this.urgente([[B_SONG + G.TEMPO, this.tempoPend - 60]])
        this.tempoPend = null
      }
      const salen = []
      while (this.cola.length && this.outCount - this.outSeen + this.cola[0].mensajes.length <= VENTANA) {
        const { mensajes, bloque } = this.cola.shift()
        if (bloque >= 0) { this.enCola[bloque]--; this.tocado[bloque] = t }
        this.outCount += mensajes.length
        if (bloque >= 0) this.enviado[bloque] = this.outCount
        salen.push(...mensajes)
      }
      if (salen.length) this.enviarYa(salen)
    }

    // ------------------------------------------------------------ recepcion
    recibir(st, cc, v) {
      if ((st & 0xf0) !== 0xb0 || this.cerrado) return
      const canal = st & 15, t = this.ahora()
      if (canal === W_LINK && cc === L_WELCOME && !this.unido) {
        if (v !== PROTOCOLO) { this.cerrado = true; return this.avisar('version', v) }
        this.reiniciar()
        this.unido = true
        this.listo = false
        this.avisar('unido')
      }
      if (canal === W_LINK && cc === L_BYE) { if (this.unido) this.soltar('chau'); return }
      if (!this.unido) return
      this.oido = t
      if (canal < W_KEY) this.inCount++
      if (canal < W_NOTE) this.tomarByte((canal << 7) | cc, v)
      else if (canal < W_KEY) this.tomarNota(canal - W_NOTE, cc | (v << 7))
      else if (canal === W_TIME) this.tomarTiempo(cc | (v << 7), t)
      else if (canal === W_ORDER) this.tomarOrden(cc, v, t)
      else if (canal === W_CHECK) this.revision = { k: cc, bajo: v }
      else if (canal === W_LINK && cc < BLOQUES) this.comparar(cc, v, t)
      else if (canal === W_LINK && cc === L_GOT) {
        const n = (v - this.outSeen) & 127
        if (n && n <= this.outCount - this.outSeen) { this.outSeen += n; this.outMoved = t }
      }
    }
    tomarByte(id, v) {
      if (id >= BYTES || (id >= B_MANOS && id < B_SONG)) return // (las "manos" no forman parte del loop)
      const k = this.bloqueDe(id), antes = this.b[id]
      if (this.enVuelo(k)) return
      if (id >= B_SONG) {
        if (id === B_SONG) this.anclar()
        this.b[id] = v
      } else {
        const l = (id / P) | 0, i = id % P
        if (i === P_USED && !v) this.vaciarEspejo(l)
        else if (this.b[l * P + P_USED]) this.b[id] = v
        else {
          this.llegando[id] = v
          if (i === P_USED) {
            this.b.set(this.llegando.subarray(l * P, l * P + P), l * P)
            this.llegando.fill(0, l * P, l * P + P)
          }
        }
      }
      // Siguiendo un reloj por cable, el sinte vuelve a medir el tempo sin parar: eso solo no pone en duda la copia.
      if (id !== B_SONG + G.TEMPO) this.tocado[k] = this.ahora()
      if (antes !== this.b[id]) this.avisar('cambio')
    }
    tomarNota(parte, v) {
      if (parte === 0) this.parte = [v]
      else if (this.parte.length === parte) this.parte.push(v)
      else return void (this.parte = [])
      if (parte < 3) return
      const p = this.parte
      this.parte = []
      const i = p[0] & 2047, e = (p[1] | (p[2] << 14) | ((p[3] & 15) << 28)) >>> 0
      if (((p[0] >> 11) | ((p[3] >> 4) << 3)) !== control(i, e)) return
      this.n[i] = ocupada(e) ? e : 0
      this.tocado[CAPAS + 1 + ((i / CELDA) | 0)] = this.ahora()
      this.avisar('cambio')
    }
    anclar(t = this.ahora()) { // antes de cambiar el tempo: la posicion de ahora queda fija
      const p = this.posicion(t)
      if (p !== null) this.ref = { sub: p, t }
    }
    tomarTiempo(en, t) {
      const sub = en >= VUELTA ? en - VUELTA - COMPAS : en
      if (!this.corriendo) { this.corriendo = true; this.ref = null; this.avisar('marcha') }
      const p = this.posicion(t)
      if (p === null) return void (this.ref = { sub, t })
      let d = (sub - p) % VUELTA
      if (d > VUELTA / 2) d -= VUELTA
      if (d < -VUELTA / 2) d += VUELTA
      // Las demoras del aire solo atrasan: lo mas adelantado es lo cierto, y se afloja de a poco.
      if (Math.abs(d) > NEGRA / 2) this.ref = { sub, t }
      else this.ref = { sub: p + (d > 0 ? d : d * 0.04), t }
    }
    tomarOrden(que, v, t) {
      if (que === O_STATE) {
        if (!v && this.corriendo && t - (this.ordenEn ?? -1e9) > 400) this.parado()
      } else if (que === E_STOP) this.parado()
      else if (que === E_PLAY) this.arrancado(t - 15)
      else if (que === E_COUNT) this.arrancado(t - 15, -COMPAS)
      else if (que === O_READY) { this.listo = true; this.avisar('listo') }
      else if (que === O_RESTART) this.inCount = this.inTold = 0
    }
    parado() { if (this.corriendo) { this.corriendo = false; this.ref = null; this.avisar('marcha') } }
    arrancado(t, sub = 0) { this.corriendo = true; this.ref = { sub, t }; this.ordenEn = this.ahora(); this.avisar('marcha') }
    suma(k) {
      let h = k + 1
      if (k < CAPAS) for (let i = 0; i < P; i++) h = (Math.imul(h, 31) + this.b[k * P + i]) >>> 0
      else if (k === CAPAS) for (const i of VIAJA_G) h = (Math.imul(h, 31) + this.b[B_SONG + i]) >>> 0
      else for (let i = 0; i < CELDA; i++) h = (Math.imul(h, 16777619) ^ this.n[(k - CAPAS - 1) * CELDA + i]) >>> 0
      return (h ^ (h >>> 14) ^ (h >>> 28)) & 16383
    }
    comparar(k, alto, t) {
      const r = this.revision
      this.revision = null
      if (!r || r.k !== k || t - this.tocado[k] < 300 || this.enCola[k]) return
      if (this.suma(k) === (r.bajo | (alto << 7))) {
        this.bien[k] = t
        this.vigilar.delete(k)
      } else if (k > CAPAS && [...this.vigilar.keys()].some((j) => j < CAPAS)) {
        return // primero las capas: sin ellas el equipo descarta sus notas
      } else if (this.vigilar.get(k) > 0) {
        const quedan = this.vigilar.get(k) - 1
        this.reenviarBloque(k)
        this.vigilar.set(k, quedan) // al agotarse, manda lo que tenga el equipo
      } else {
        if (this.vigilar.delete(k)) this.rendidos++ // no hubo caso: vale lo que tenga el equipo
        this.bien[k] = -1
        this.mandar(W_ORDER, O_AGAIN, k)
      }
    }
    soltar(por) {
      if (this.cerrado) return
      const foto = this.listo ? this.foto() : null
      this.cerrado = true
      this.unido = this.listo = false
      this.corriendo = false
      this.avisar('corte', { por, foto })
    }

    // ------------------------------------------------------------ lo que pide la app
    pedirTempo(bpm) { this.tempoPend = Math.max(60, Math.min(180, Math.round(bpm))) }
    pedirGlobal(i, v) { this.urgente([[B_SONG + i, v]]) }
    tocar() { if (this.unido && !this.corriendo) { this.mandar(W_ORDER, E_PLAY, 0); this.arrancado(this.ahora() + 25) } }
    parar() { if (this.unido) { this.ordenEn = this.ahora(); this.mandar(W_ORDER, E_STOP, 0); this.parado() } }

    async hasta(condicion, ms, error) {
      const fin = this.ahora() + ms
      while (!condicion()) {
        if (this.cerrado) throw new Error('Se cortó la conexión con el sinte.')
        if (this.ahora() > fin) throw new Error(error)
        await esperar(8)
      }
    }
    entregado() { return this.hasta(() => !this.cola.length && this.outSeen === this.outCount, 30000, 'El sinte no terminó de recibir la escena.') }
    async fotoSegura(ms = 9000) {
      await this.hasta(() => this.verificado(), ms, 'No se pudo comprobar la copia. Soltá las teclas y perillas un momento y probá otra vez.')
      return this.foto()
    }
    // ejecuta fn justo antes de que empiece el proximo compas (o la proxima vuelta)
    alCompas(multiplo, fn, adelanto) {
      return new Promise((ok, mal) => {
        const programar = () => {
          let falta = this.msHasta(multiplo)
          if (falta === null) { fn(); return ok() }
          if (falta < adelanto + 60) falta += (multiplo * 60000) / (this.bpm * NEGRA)
          const cuando = this.ahora() + falta - adelanto
          this.avisar('espera', falta)
          this.alarma = {
            t: Math.min(cuando, this.ahora() + 250), // se recalcula seguido, por si cambia el tempo
            fn: () => {
              if (!this.corriendo) { fn(); return ok() }
              const queda = this.msHasta(multiplo)
              if (queda <= adelanto + 12) { fn(); ok() } else this.reprogramar(multiplo, adelanto, fn, ok)
            }
          }
        }
        const corte = () => mal(new Error('Se cortó la conexión con el sinte.'))
        this.addEventListener('corte', corte, { once: true })
        programar()
      })
    }
    reprogramar(multiplo, adelanto, fn, ok) {
      const t = this.ahora()
      this.alarma = {
        t: Math.min(t + this.msHasta(multiplo) - adelanto, t + 250),
        fn: () => {
          const queda = this.msHasta(multiplo)
          if (queda === null || queda <= adelanto + 12) { fn(); ok() } else this.reprogramar(multiplo, adelanto, fn, ok)
        }
      }
    }
    libres() {
      const r = []
      for (const par of [1, 0]) for (let i = par; i < NOTAS; i += 2) if (!this.n[i]) r.push(i) // impares: las del visitante
      return r
    }
    async subirCapas(lista, notas, callada) {
      const huecos = this.libres(), antes = this.perdidos, rendidos = this.rendidos
      for (const c of lista) {
        this.borrarCapa(c.en)
        const p = [...c.p]
        if (callada) p[P_MUTE] = 1
        for (let i = 0; i < P; i++) if (i !== P_USED) this.encolar([[(c.en * P + i) >> 7, (c.en * P + i) & 127, p[i]]], c.en)
        this.encolar([[(c.en * P + P_USED) >> 7, (c.en * P + P_USED) & 127, 1]], c.en)
        this.b.set(p, c.en * P)
        this.vigilar.set(c.en, 6)
      }
      let h = 0
      for (const c of lista) for (const e of notas)
        if (capaDe(e) === c.lugar) this.ponNota(huecos[h++], ((e & ~(7 << 7)) | (c.en << 7)) >>> 0)
      await this.entregado()
      // Si algo se perdio en el aire, esperar a que la comparacion con el equipo lo encuentre y lo repare.
      if (this.perdidos !== antes) {
        const debil = 'La señal es muy débil: acercá el celular al sinte y probá otra vez.'
        await this.hasta(() => this.verificado(), 25000, debil)
        if (this.rendidos !== rendidos) throw new Error(debil)
      }
    }
    // Pone una escena en el equipo. Con el loop andando no corta: carga las capas nuevas en silencio y cambia en el compas.
    async lanzar(datos, { vuelta = false, adelanto = 40 } = {}) {
      const d = revisar(datos)
      if (!d) throw new Error('Esta escena está dañada y no se puede usar.')
      if (!this.listo) throw new Error('El sinte todavía no está listo.')
      if (this.ocupado) throw new Error('Ya está entrando otra escena.')
      this.ocupado = true
      let mudas = [] // cargadas pero todavia sin abrir
      try {
        const globales = () => VIAJA_G.filter((i) => this.b[B_SONG + i] !== d.g[i]).map((i) => [B_SONG + i, d.g[i]])
        let viejas = this.usadas()
        if (!this.corriendo) {
          viejas.forEach((l) => this.borrarCapa(l))
          await this.subirCapas(d.capas.map((c) => ({ ...c, en: c.lugar })), d.notas, false)
          this.urgente(globales())
          await this.entregado()
          return
        }
        const largo = d.capas.reduce((m, c) => Math.max(m, c.p[P_BARS]), 0)
        const multiplo = vuelta ? pasos(largo) * 24 : COMPAS
        const callar = (ls) => ls.map((l) => [l * P + P_MUTE, 1])
        const quedan = [...d.capas]
        let cargadas = 0
        while (quedan.length) {
          let lugares = [...Array(CAPAS).keys()].filter((l) => !this.b[l * P + P_USED])
          if (!lugares.length || this.libres().length < d.notas.length) {
            const salen = viejas.splice(0, cargadas || lugares.length ? viejas.length : Math.ceil(viejas.length / 2))
            await this.alCompas(COMPAS, () => this.urgente(callar(salen)), adelanto)
            salen.forEach((l) => this.borrarCapa(l))
            lugares = [...Array(CAPAS).keys()].filter((l) => !this.b[l * P + P_USED])
          }
          const tanda = quedan.splice(0, lugares.length)
          // cada capa vuelve a su lugar si esta libre
          for (const c of tanda) if (lugares.includes(c.lugar)) { c.en = c.lugar; lugares.splice(lugares.indexOf(c.lugar), 1) }
          for (const c of tanda) c.en ??= lugares.shift()
          mudas = tanda.map((c) => c.en)
          await this.subirCapas(tanda, d.notas, true)
          cargadas += tanda.length
          const ultima = !quedan.length
          await this.alCompas(ultima ? multiplo : COMPAS, () => {
            const cambios = tanda.map((c) => [c.en * P + P_MUTE, c.p[P_MUTE]])
            if (ultima) { this.anclar(); cambios.push(...callar(viejas), ...globales()) }
            this.urgente(cambios)
          }, adelanto)
          mudas = []
        }
        if (d.capas.length) {
          await esperar(120)
          viejas.forEach((l) => this.borrarCapa(l))
        }
        await this.entregado()
      } catch (e) {
        if (!this.cerrado) mudas.forEach((l) => this.borrarCapa(l))
        throw e
      } finally {
        this.ocupado = false
      }
    }
  }

  globalThis.Elements = { Duo, revisar, huella, capaDe, pasoDe, NOMBRES, G, NEGRA, COMPAS, VUELTA, P_BARS, P_MUTE }
})()
