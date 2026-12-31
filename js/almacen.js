// SPDX-License-Identifier: GPL-3.0-only
// Las escenas, guardadas en el celular. Nada se pisa: cambiar una escena agrega una version y borrar la manda a la papelera.
(() => {
  const COLORES = ['#ff7847', '#ffc23d', '#5fd38a', '#3dc5e6', '#7c9cff', '#c78bff', '#ff7fb5', '#b9c2cc']
  const nuevoId = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random())
  class Almacen {
    static async abrir(nombre = 'fm1-elements') {
      const a = new Almacen()
      a.db = await new Promise((ok, mal) => {
        const p = indexedDB.open(nombre, 1)
        p.onupgradeneeded = () => p.result.createObjectStore('escenas', { keyPath: 'id' })
        p.onsuccess = () => ok(p.result)
        p.onerror = () => mal(p.error)
      })
      a.todas = await a.pedir('readonly', (s) => s.getAll())
      navigator.storage?.persist?.().catch(() => {})
      return a
    }
    pedir(modo, fn) {
      return new Promise((ok, mal) => {
        const t = this.db.transaction('escenas', modo), p = fn(t.objectStore('escenas'))
        t.oncomplete = () => ok(p?.result)
        t.onerror = t.onabort = () => mal(t.error || new Error('No se pudo guardar en el celular.'))
      })
    }
    guardar(e) { return this.pedir('readwrite', (s) => s.put(e)) }
    get visibles() { return this.todas.filter((e) => !e.borrada && !e.auto).sort((a, b) => a.orden - b.orden) }
    get autos() { return this.todas.filter((e) => e.auto && !e.borrada).sort((a, b) => b.creada - a.creada) }
    get papelera() { return this.todas.filter((e) => e.borrada).sort((a, b) => b.borrada - a.borrada) }
    actual(e) { return e.versiones.at(-1).datos }
    async crear(datos, { nombre, auto = false } = {}) {
      const v = this.visibles, t = Date.now()
      let k = v.length + 1
      while (!nombre && v.some((e) => e.nombre === 'Escena ' + k)) k++
      const e = {
        id: nuevoId(), nombre: nombre || 'Escena ' + k, color: COLORES[(k - 1) % COLORES.length], orden: (v.at(-1)?.orden ?? 0) + 1,
        creada: t, borrada: null, auto, versiones: [{ t, datos }]
      }
      await this.guardar(e)
      this.todas.push(e)
      return e
    }
    // copia automatica: solo si ese loop no esta ya guardado; quedan las ultimas 20
    async rescatar(datos, motivo) {
      if (!datos?.capas.length) return null
      const h = Elements.huella(datos)
      if (this.todas.some((e) => !e.borrada && e.versiones.some((v) => Elements.huella(v.datos) === h))) return null
      const e = await this.crear(datos, { nombre: motivo, auto: true })
      for (const vieja of this.autos.slice(20)) await this.eliminar(vieja)
      return e
    }
    // cambia y devuelve una funcion para deshacer
    async cambiar(e, cambios) {
      const antes = Object.fromEntries(Object.keys(cambios).map((k) => [k, e[k]]))
      await this.guardar({ ...e, ...cambios })
      Object.assign(e, cambios)
      return () => this.cambiar(e, antes)
    }
    nuevaVersion(e, datos) { return this.cambiar(e, { versiones: [...e.versiones, { t: Date.now(), datos }] }) }
    volverAVersion(e, v) { return this.nuevaVersion(e, v.datos) }
    async mover(e, paso) {
      const v = this.visibles, otra = v[v.indexOf(e) + paso]
      if (!otra) return
      const o = e.orden
      await this.cambiar(e, { orden: otra.orden })
      await this.cambiar(otra, { orden: o })
    }
    async eliminar(e) { // definitivo
      await this.pedir('readwrite', (s) => s.delete(e.id))
      this.todas.splice(this.todas.indexOf(e), 1)
    }
    exportar() {
      return JSON.stringify({ tipo: 'escenas-fm1-elements', formato: 1, fecha: new Date().toISOString(), escenas: this.todas })
    }
    // suma lo que falta; nunca pisa. Devuelve { nuevas, repetidas, malas }
    async importar(texto) {
      let d
      try { d = JSON.parse(texto) } catch { throw new Error('Ese archivo no es una copia de escenas.') }
      if (d?.tipo !== 'escenas-fm1-elements' || !Array.isArray(d.escenas)) throw new Error('Ese archivo no es una copia de escenas.')
      const r = { nuevas: 0, repetidas: 0, malas: 0 }
      for (const e of d.escenas) {
        const versiones = (Array.isArray(e?.versiones) ? e.versiones : [])
          .map((v) => ({ t: Number(v?.t) || Date.now(), datos: Elements.revisar(v?.datos) })).filter((v) => v.datos)
        if (!versiones.length) { r.malas++; continue }
        const propia = this.todas.find((x) => x.id === e.id)
        const firma = (vs) => vs.map((v) => Elements.huella(v.datos)).join()
        if (propia && firma(propia.versiones) === firma(versiones)) { r.repetidas++; continue }
        const limpia = {
          id: propia || typeof e.id !== 'string' ? nuevoId() : e.id,
          nombre: String(e.nombre || 'Escena').slice(0, 40) + (propia ? ' (importada)' : ''),
          color: COLORES.includes(e.color) ? e.color : COLORES[0],
          orden: (this.visibles.at(-1)?.orden ?? 0) + 1, creada: Number(e.creada) || Date.now(),
          borrada: Number(e.borrada) || null, auto: !!e.auto, versiones
        }
        await this.guardar(limpia)
        this.todas.push(limpia)
        r.nuevas++
      }
      return r
    }
  }
  Object.assign(globalThis, { Almacen, COLORES })
})()
