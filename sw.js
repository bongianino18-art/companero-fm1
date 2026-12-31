// Guarda la app en el celular para que ande sin internet. Al cambiar algo, subir el numero.
const VERSION = 'fm1-1.0'
const PARTES = ['./', 'app.css', 'manifest.webmanifest', 'icono-192.png', 'icono-512.png',
  'js/duo.js', 'js/conexion.js', 'js/reloj.js', 'js/almacen.js', 'js/simulador.js', 'js/app.js']
self.addEventListener('install', (e) => e.waitUntil(caches.open(VERSION).then((c) => c.addAll(PARTES.map((p) => new Request(p, { cache: 'reload' })))).then(() => self.skipWaiting())))
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((x) => x.startsWith('fm1-') && x !== VERSION).map((x) => caches.delete(x)))).then(() => self.clients.claim())))
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return
  e.respondWith(caches.open(VERSION).then((c) => c.match(e.request, { ignoreSearch: true })).then((r) => r || fetch(e.request)))
})
