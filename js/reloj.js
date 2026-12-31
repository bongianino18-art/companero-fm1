// SPDX-License-Identifier: GPL-3.0-only
// El metronomo. Los pulsos se programan por adelantado en el reloj de audio; el temporizador solo mira cuales faltan.
// Cambiar el tempo cambia la velocidad desde el ultimo pulso ya programado: la cuenta sigue, sin saltos.
(() => {
  const ADELANTO = 0.12 // segundos ya programados
  // El temporizador vive aparte (Worker) para que no lo frene la pantalla.
  function latidos(ms, fn) {
    const w = new Worker(URL.createObjectURL(new Blob([`setInterval(()=>postMessage(0),${ms})`], { type: 'text/javascript' })))
    w.onmessage = fn
    return w
  }
  class Reloj extends EventTarget {
    constructor() {
      super()
      this.bpm = 120
      this.compas = 4
      this.volumen = 0.8
      this.mudo = false
      this.ajuste = 0      // ms: positivo = clic mas tarde
      this.sonando = false
      this.guia = null     // si el sinte manda: () => posicion en negras, o null
      this.cable = null    // salida MIDI, para mandar el pulso por USB
      this.pulsos = []     // { t (audio), n } todavia no mostrados
      this.demora = 0      // lo que tarda el celular en hacer sonar algo
      this.registro = null // para las pruebas
    }
    async despertar() {
      if (!this.ctx) {
        this.ctx = new AudioContext({ latencyHint: 'interactive' })
        this.salida = this.ctx.createGain()
        this.salida.connect(this.ctx.destination)
        this.aplicarVolumen()
      }
      if (this.ctx.state === 'running' && this.dif !== undefined) return this.emparejar()
      await this.ctx.resume()
      this.dif = undefined
      for (let i = 0; i < 12; i++) { // medir antes del primer pulso
        this.emparejar()
        await new Promise((r) => setTimeout(r, 8))
      }
    }
    aplicarVolumen() { if (this.salida) this.salida.gain.setTargetAtTime(this.mudo ? 0 : this.volumen ** 2, this.ctx.currentTime, 0.01) }
    // El reloj de audio avanza a escalones: lo cierto es la menor diferencia vista con el reloj de la pagina.
    emparejar() {
      const d = performance.now() - this.ctx.currentTime * 1000
      this.dif = this.dif === undefined || d - this.dif > 150 ? d : Math.min(this.dif + 0.004, d)
      const l = this.ctx.outputLatency || this.ctx.baseLatency || 0
      this.demora += (l - this.demora) * (Math.abs(l - this.demora) > 0.008 ? 1 : 0.02)
    }
    get ahoraFino() { return (performance.now() - this.dif) / 1000 }
    async arrancar() {
      await this.despertar()
      if (this.sonando) return
      this.sonando = true
      this.fase0 = 0                              // en negras
      this.t0 = this.ctx.currentTime + 0.06       // cuando vale fase0
      this.proximo = 0                            // proximo tic, en 1/24 de negra
      this.ultimoT = this.t0
      this.ultimaNegra = null
      this.siguiendo = false
      if (this.cable) this.aCable(0xfa, this.t0 - 0.002)
      this.dispatchEvent(new Event('estado'))
      this.programar()
    }
    parar() {
      if (!this.sonando) return
      this.sonando = false
      if (this.cable) this.aCable(0xfc, Math.max(this.ctx.currentTime, this.ultimoT) + 0.002)
      this.pulsos = []
      this.dispatchEvent(new Event('estado'))
    }
    fase(t) { return this.fase0 + ((t - this.t0) * this.bpm) / 60 }
    ponerTempo(bpm) {
      bpm = Math.max(30, Math.min(300, Math.round(bpm)))
      if (bpm === this.bpm) return
      if (this.sonando) {
        const t = Math.max(this.ctx.currentTime, this.ultimoT) // lo ya programado queda como estaba
        this.fase0 = this.fase(t)
        this.t0 = t
      }
      this.bpm = bpm
      this.dispatchEvent(new Event('tempo'))
      if (this.sonando) this.programar()
    }
    desdeArriba() { this.ultimaNegra = null } // el loop del sinte volvio a empezar
    // hora del reloj de audio -> hora de la pagina (la que usa el cable MIDI)
    aPagina(t) { return t * 1000 + this.dif }
    aCable(st, t) { try { this.cable.send([st], Math.max(performance.now(), this.aPagina(t))) } catch { this.cable = null } }
    programar() {
      if (!this.sonando) return
      this.emparejar()
      const ahora = this.guia ? this.ahoraFino : this.ctx.currentTime, hasta = ahora + ADELANTO
      if (this.guia) return this.seguir(ahora, hasta)
      if (this.siguiendo) { // venia siguiendo al sinte: continuar desde ahi
        this.fase0 = Math.ceil(this.fase(ahora))
        this.t0 = ahora + 0.05
        this.proximo = this.fase0 * 24
        this.siguiendo = false
      }
      for (;;) {
        const t = this.t0 + ((this.proximo / 24 - this.fase0) * 60) / this.bpm
        if (t > hasta) break
        if (t > ahora - 0.05) {
          if (this.cable) this.aCable(0xf8, t)
          if (this.proximo % 24 === 0) this.clic(t, this.proximo / 24)
        } else if (this.proximo % 24 === 0) { // el celular se durmio: retomar sin amontonar
          this.fase0 = this.proximo / 24
          this.t0 = ahora + 0.03
          continue
        }
        this.ultimoT = t
        this.proximo++
      }
    }
    seguir(ahora, hasta) {
      const p = this.guia()
      if (p === null) return
      this.siguiendo = true
      this.fase0 = p
      this.t0 = ahora
      if (this.ultimaNegra !== null && (this.ultimaNegra > p + 5 || this.ultimaNegra < p - 3)) this.ultimaNegra = null
      const corr = this.ajuste / 1000 - this.demora
      for (let n = Math.ceil(p - 0.02); ; n++) {
        const t = ahora + ((n - p) * 60) / this.bpm
        if (t + corr > hasta) break
        if (this.ultimaNegra !== null && n <= this.ultimaNegra) continue
        this.ultimaNegra = n
        if (n >= 0) this.clic(Math.max(ahora, t + corr), n, ahora - t - corr > 0.012) // tarde: se ve pero no suena
      }
    }
    clic(t, n, callado = false) {
      this.pulsos.push({ t: t + this.demora, n })
      this.registro?.push({ t, n, callado })
      if (callado) return
      const acento = n % this.compas === 0
      const o = this.ctx.createOscillator(), g = this.ctx.createGain()
      o.frequency.value = acento ? 1760 : 1100
      g.gain.setValueAtTime(0, t)
      g.gain.linearRampToValueAtTime(acento ? 1 : 0.6, t + 0.001)
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.05)
      o.connect(g).connect(this.salida)
      o.start(t)
      o.stop(t + 0.06)
    }
    // para dibujar: el ultimo pulso que ya se escucho
    visible() {
      if (!this.sonando) return null
      while (this.pulsos.length > 1 && this.pulsos[1].t <= this.ctx.currentTime) this.pulsos.shift()
      const p = this.pulsos[0]
      return p && p.t <= this.ctx.currentTime ? { n: p.n, hace: this.ctx.currentTime - p.t } : null
    }
  }
  // Tempo por toques: promedio de los ultimos; una pausa larga empieza de nuevo.
  class Toques {
    constructor() { this.t = [] }
    tocar(ahora = performance.now()) {
      if (this.t.length && ahora - this.t.at(-1) > 2200) this.t = []
      this.t.push(ahora)
      if (this.t.length > 6) this.t.shift()
      return this.t.length < 2 ? null : 60000 / ((this.t.at(-1) - this.t[0]) / (this.t.length - 1))
    }
  }
  Object.assign(globalThis, { Reloj, Toques, latidos })
})()
