// SPDX-License-Identifier: GPL-3.0-only
// Bluetooth (MIDI estandar sobre Web Bluetooth) y cable USB (Web MIDI).
(() => {
  const SERVICIO = '03b80e5a-ede8-4b33-a751-6ce34ec4c700', DATOS = '7772e5db-3868-4112-a1a9-f2669d106bf3'
  const LARGO = 20 // entra en cualquier enlace

  // [canal, cc, valor]... -> paquetes de hasta 20 bytes
  function empaquetar(mensajes, ms) {
    const alto = 0x80 | ((ms >> 7) & 63), bajo = 0x80 | (ms & 127), paquetes = []
    let p = [], st = 0
    for (const [canal, cc, v] of mensajes) {
      const s = 0xb0 | canal, trozo = p.length && s === st ? [bajo, cc, v] : [bajo, s, cc, v]
      if (p.length + trozo.length > LARGO) { paquetes.push(p); p = [] }
      if (!p.length) p.push(alto, bajo, s, cc, v)
      else p.push(...trozo)
      st = s
    }
    if (p.length) paquetes.push(p)
    return paquetes.map((x) => new Uint8Array(x))
  }
  // Lector: solo mensajes de canal; el tiempo real y el SysEx se saltean.
  function desempaquetar(vista, recibir) {
    let st = 0, d = [], marca = false
    for (let i = 1; i < vista.byteLength; i++) {
      const b = vista.getUint8(i)
      if (b & 0x80) {
        if (!marca) { marca = true; continue }
        marca = false
        if (b < 0xf8) { st = b < 0xf0 ? b : 0; d = [] }
        continue
      }
      marca = false
      if (!st) continue
      d.push(b)
      if (d.length === ((st & 0xe0) === 0xc0 ? 1 : 2)) { recibir(st, d[0], d[1] ?? 0); d = [] }
    }
  }

  class Bluetooth {
    static hay() { return !!navigator.bluetooth }
    static async elegir() {
      const b = new Bluetooth()
      b.equipo = await navigator.bluetooth.requestDevice({
        filters: [{ namePrefix: 'ELEMENTS' }, { services: [SERVICIO] }], optionalServices: [SERVICIO]
      })
      b.equipo.addEventListener('gattserverdisconnected', () => b.alCortar?.())
      return b
    }
    get nombre() { return this.equipo.name || 'FM-1' }
    async conectar() {
      const s = await this.equipo.gatt.connect()
      this.c = await (await s.getPrimaryService(SERVICIO)).getCharacteristic(DATOS)
      this.c.oncharacteristicvaluechanged = (e) => desempaquetar(e.target.value, (a, b, c) => this.alRecibir?.(a, b, c))
      await this.c.startNotifications()
      this.fila = []
      this.saliendo = false
    }
    enviar(mensajes) {
      this.fila.push(...mensajes)
      this.sacar()
    }
    async sacar() { // de a un paquete: Android no acepta dos a la vez
      if (this.saliendo) return
      this.saliendo = true
      try {
        while (this.fila.length) {
          const lote = this.fila.splice(0, 24)
          for (const p of empaquetar(lote, Math.round(performance.now()))) await this.c.writeValueWithoutResponse(p)
        }
      } catch {
        if (!this.equipo.gatt.connected) { this.fila = []; this.alCortar?.() }
      }
      this.saliendo = false
    }
    desconectar() { this.equipo.gatt.disconnect() }
  }

  class Cable {
    static hay() { return !!navigator.requestMIDIAccess }
    static async abrir(alCambiar) {
      const c = new Cable()
      c.acceso = await navigator.requestMIDIAccess()
      c.acceso.onstatechange = () => { c.buscar(); alCambiar() }
      c.buscar()
      return c
    }
    buscar() {
      const todas = [...this.acceso.outputs.values()].filter((o) => o.state === 'connected')
      this.salida = todas.find((o) => /elements|fm-?1/i.test(o.name || '')) || null
      this.entrada = [...this.acceso.inputs.values()].find((i) => i.state === 'connected' && i.name === this.salida?.name) ||
        [...this.acceso.inputs.values()].find((i) => i.state === 'connected' && /elements|fm-?1/i.test(i.name || '')) || null
    }
  }
  Object.assign(globalThis, { Bluetooth, Cable, BleMidi: { empaquetar, desempaquetar } })
})()
