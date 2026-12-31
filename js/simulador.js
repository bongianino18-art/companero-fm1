// SPDX-License-Identifier: GPL-3.0-only
// Un FM-1 de mentira para la demostracion y las pruebas: corre el Elements verdadero, en la version para navegador que
// publica su autor (necesita internet). Se carga en memoria; no se copia nada de ese archivo en este proyecto.
(() => {
  const URL_WASM = 'https://benwager.github.io/fm1-elements/firmware.wasm'
  const LLAMAR = 2, ACEPTAR = 3, CORTAR = 4
  let modulo
  class Simulador {
    static async crear(ctx) {
      modulo ??= await WebAssembly.compile(await (await fetch(URL_WASM)).arrayBuffer())
      const s = new Simulador()
      s.w = (await WebAssembly.instantiate(modulo, { env: new Proxy({}, { get: () => () => 0 }) })).exports
      s.w.web_master(700)
      s.w.web_boot()
      s.ctx = ctx
      s.perdida = 0 // de 0 a 1: mensajes que se pierden, para probar mala señal
      s.demora = 0  // ms de ida
      s.pico = 0
      s.muestras = 0
      s.t0 = performance.now()
      s.reloj = setInterval(() => s.avanzar(), 8)
      return s
    }
    avanzar() {
      const debe = Math.min(((performance.now() - this.t0) / 1000) * 44100, this.muestras + 22050)
      while (this.muestras < debe) this.bloque(512)
      this.repartir()
    }
    bloque(n) {
      this.w.web_render(n)
      this.muestras += n
      const de = (p) => new Float32Array(this.w.memory.buffer, p, n)
      const izq = de(this.w.web_out_l())
      for (const x of izq) this.pico = Math.max(this.pico, Math.abs(x))
      if (this.ctx?.state === 'running') {
        const b = this.ctx.createBuffer(2, n, 44100)
        b.copyToChannel(izq, 0)
        b.copyToChannel(de(this.w.web_out_r()), 1)
        const f = this.ctx.createBufferSource()
        f.buffer = b
        f.connect(this.ctx.destination)
        const t = this.ctx.currentTime
        if (!(this.sig > t + 0.01) || this.sig > t + 0.6) this.sig = t + 0.08
        f.start(this.sig)
        this.sig += n / 44100
      }
    }
    repartir() {
      for (let m; (m = this.w.web_air_out()); ) {
        if (m === ACEPTAR) { this.aceptado?.(); continue }
        if (m === CORTAR) { this.alCortar?.(); continue }
        if (m < 0x80 || (m >= 0xb0 && Math.random() < this.perdida)) continue
        const f = () => (this.porCable ? this.alCable : this.alRecibir)?.(m & 255, (m >> 8) & 127, (m >> 16) & 127)
        this.demora ? setTimeout(f, this.demora) : f()
      }
    }
    conectar() {
      return new Promise((ok, mal) => {
        const no = setTimeout(() => mal(new Error('El simulador no contestó.')), 3000)
        this.aceptado = () => { clearTimeout(no); ok() }
        this.w.web_air_in(LLAMAR)
      })
    }
    enviar(mensajes) {
      for (const [canal, cc, v] of mensajes) {
        if (Math.random() < this.perdida) continue
        const f = () => this.w.web_air_in(0xb0 | canal | (cc << 8) | (v << 16))
        this.demora ? setTimeout(f, this.demora) : f()
      }
    }
    desconectar() { this.w.web_air_in(CORTAR) }
    // Lo que entra por el cable. Con `preparado` imita al Elements con el cambio de elements-cable: acepta DUO por USB.
    // (Es una imitacion; el firmware de verdad se prueba con elements-cable/probar.py.)
    midi(st, a = 0, b = 0) {
      if (this.preparado && (st & 0xf0) === 0xb0) {
        if (!this.porCable && st === 0xbf && a === 80) { this.porCable = true; this.w.web_air_in(LLAMAR) }
        if (this.porCable) return this.enviar([[st & 15, a, b]])
      }
      this.w.web_midi_in(st, a, b)
    }
    soltarCable() { if (this.porCable) { this.porCable = false; this.w.web_air_in(CORTAR) } }
    boton(n, ms = 60) { this.w.web_buttons(1 << n); return this.pausa(ms).then(() => { this.w.web_buttons(0); return this.pausa(60) }) }
    tecla(mascara, ms = 90) { this.w.web_keys(mascara); return this.pausa(ms).then(() => { this.w.web_keys(0); return this.pausa(40) }) }
    girar(perilla, n) { this.w.web_encoder(perilla, n); return this.pausa(60) }
    luz(n) { return (this.w.web_led_buttons() >> n) & 1 }
    pausa(ms) { return new Promise((r) => setTimeout(r, ms)) }
    pantalla(lienzo) {
      const px = new Uint16Array(this.w.memory.buffer, this.w.web_fb(), 240 * 240)
      lienzo.width = lienzo.height = 240
      const c = lienzo.getContext('2d'), im = c.createImageData(240, 240)
      for (let i = 0; i < px.length; i++) {
        const v = ((px[i] & 255) << 8) | (px[i] >> 8)
        im.data.set([(v >> 8) & 248, (v >> 3) & 252, (v << 3) & 248, 255], i * 4)
      }
      c.putImageData(im, 0, 0)
    }
    // un loop chico para tener con que probar
    async grabar(capa, teclas) {
      if (capa) await this.girar(6, capa)
      const andaba = this.luz(12)
      await this.boton(13)
      await this.pausa(andaba ? 200 : 2300)
      for (const k of teclas) await this.tecla(1 << k, 200)
      await this.boton(13)
    }
    cerrar() { clearInterval(this.reloj); this.alRecibir = null }
  }
  Object.assign(Simulador, { SAVE: 9, PLAY: 12, REC: 13, GLO: 7 })
  globalThis.Simulador = Simulador
})()
