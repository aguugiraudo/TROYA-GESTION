'use client'
import { useEffect, useMemo, useState } from 'react'
import { createClient } from '@supabase/supabase-js'
import * as XLSX from 'xlsx'
import { useAuth } from '../components/AuthGate'

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
)

// ---------------------------------------------------------------------------
// Revisión de productos: solo mira, no modifica nada en la base.
// Marca los productos que conviene revisar (sectores repetidos, tiempos al producto
// entero en sectores que se trabajan por partes, doble carga, etc.)
// ---------------------------------------------------------------------------

// Sectores donde el encargado programa por partes (bases, ruedas, mangos, ejes...)
const SECTOR_POR_PARTES = /pintur|soldad|granall|limpie|pulid/i

// Orden en que vamos a revisar los productos (el resto va después, por nombre)
const ORDEN_REVISION = ['olimpo premium', 'chule fenix', 'ares', 'ecochule', 'iniciador', 'maletentiz', 'malentiz']

function normalizar(t: string) {
  return String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
}
function min(n: number) {
  return Number(n).toLocaleString('es-AR', { maximumFractionDigits: 2 })
}
function baseSector(nombre: string) {
  return String(nombre || '').replace(/\s*\d+\s*$/, '').trim().toLowerCase()
}

async function traerTodo(tabla: string, orden: string | string[]) {
  const out: any[] = []
  const paso = 1000
  const cols = Array.isArray(orden) ? orden : [orden]
  for (let desde = 0; ; desde += paso) {
    let q: any = supabase.from(tabla).select('*')
    cols.forEach((c) => (q = q.order(c)))
    const { data, error } = await q.range(desde, desde + paso - 1)
    if (error) throw new Error(tabla + ': ' + error.message)
    out.push(...(data || []))
    if (!data || data.length < paso) break
  }
  return out
}

type Aviso = { tipo: 'numerado' | 'entero' | 'doble' | 'sincomp' | 'sintiempo'; texto: string }

export default function RevisionProductos() {
  const { role, nivel } = useAuth()
  const puedeVer = nivel !== 'ninguno'

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [sectores, setSectores] = useState<any[]>([])
  const [productos, setProductos] = useState<any[]>([])
  const [componentes, setComponentes] = useState<any[]>([])
  const [tiempos, setTiempos] = useState<any[]>([])
  const [lineas, setLineas] = useState<any[]>([])
  const [lineaSec, setLineaSec] = useState<any[]>([])
  const [grupoSec, setGrupoSec] = useState<any[]>([])
  const [prodSec, setProdSec] = useState<any[]>([])
  const [sectorFiltro, setSectorFiltro] = useState('')
  const [busca, setBusca] = useState('')
  const [soloAvisos, setSoloAvisos] = useState(false)

  useEffect(() => {
    async function cargar() {
      try {
        const [s, p, c, t, dl, dls, dgs, dps] = await Promise.all([
          traerTodo('sectors', ['sequence_no', 'id']),
          traerTodo('products', ['name', 'id']),
          traerTodo('components', ['name', 'id']),
          traerTodo('catalog_times', 'id'),
          traerTodo('despiece_lineas', 'id'),
          traerTodo('despiece_linea_sectores', ['linea_id', 'sector_id']),
          traerTodo('despiece_grupo_sectores', ['product_id', 'grupo', 'sector_id']),
          traerTodo('despiece_producto_sectores', ['product_id', 'sector_id']),
        ])
        setLineas(dl)
        setLineaSec(dls)
        setGrupoSec(dgs)
        setProdSec(dps)
        setSectores(s)
        setProductos(p)
        setComponentes(c)
        setTiempos(t)
      } catch (e: any) {
        setError(e.message || 'No se pudo cargar')
      }
      setLoading(false)
    }
    cargar()
  }, [])

  const analisis = useMemo(() => {
    const secPorId: Record<string, any> = {}
    sectores.forEach((s) => (secPorId[s.id] = s))
    const compsPorProd: Record<string, any[]> = {}
    componentes.forEach((c) => {
      ;(compsPorProd[c.product_id] = compsPorProd[c.product_id] || []).push(c)
    })
    const tProd: Record<string, any[]> = {}
    const tComp: Record<string, any[]> = {}
    tiempos.forEach((t) => {
      if (t.target_type === 'product' && t.product_id) (tProd[t.product_id] = tProd[t.product_id] || []).push(t)
      if (t.target_type === 'component' && t.component_id) (tComp[t.component_id] = tComp[t.component_id] || []).push(t)
    })

    // Despiece: lo que sale en la OP, por sector
    const lineasPorProd: Record<string, any[]> = {}
    lineas.forEach((l) => {
      ;(lineasPorProd[l.product_id] = lineasPorProd[l.product_id] || []).push(l)
    })
    const secDeLinea: Record<string, string[]> = {}
    lineaSec.forEach((r) => {
      ;(secDeLinea[r.linea_id] = secDeLinea[r.linea_id] || []).push(r.sector_id)
    })
    const nombrePieza = (l: any) => String(l.nombre || '(sin nombre)') + (l.cantidad != null && Number(l.cantidad) !== 1 ? ' ×' + l.cantidad : '')

    return productos.map((p) => {
      const comps = (compsPorProd[p.id] || []).slice()
      const dl = lineasPorProd[p.id] || []
      const despBySector: Record<string, string[]> = {}
      const addDesp = (sid: string, txt: string) => {
        despBySector[sid] = despBySector[sid] || []
        despBySector[sid].push(txt)
      }
      dl.forEach((l) => (secDeLinea[l.id] || []).forEach((sid) => addDesp(sid, 'Pieza: ' + nombrePieza(l))))
      grupoSec
        .filter((r) => r.product_id === p.id)
        .forEach((r) => {
          const piezas = dl.filter((l) => l.grupo === r.grupo).map(nombrePieza)
          addDesp(r.sector_id, 'Grupo ' + r.grupo + (piezas.length ? ': ' + piezas.join(', ') : ''))
        })
      prodSec.filter((r) => r.product_id === p.id).forEach((r) => addDesp(r.sector_id, 'Producto entero'))
      const despiece = Object.keys(despBySector)
        .map((sid) => ({ sector: secPorId[sid] || { id: sid, name: '(sector borrado)', sequence_no: 999 }, items: despBySector[sid] }))
        .sort((a, b) => Number(a.sector.sequence_no ?? 999) - Number(b.sector.sequence_no ?? 999))
      // por sector: tiempo del producto entero y tiempos de componentes
      const filas: Record<string, { sector: any; entero: number | null; partes: { comp: any; min: number }[] }> = {}
      const fila = (sid: string) => (filas[sid] = filas[sid] || { sector: secPorId[sid] || { id: sid, name: '(sector borrado)', sequence_no: 999 }, entero: null, partes: [] })
      ;(tProd[p.id] || []).forEach((t) => {
        // Un tiempo de producto entero en 0,01 min es uno ya retirado (no se pudo borrar por tener historial): no se cuenta
        if (Number(t.standard_time_minutes || 0) <= 0.01) return
        const f = fila(t.sector_id)
        f.entero = (f.entero || 0) + Number(t.standard_time_minutes || 0)
      })
      comps.forEach((c) => {
        ;(tComp[c.id] || []).forEach((t) => {
          fila(t.sector_id).partes.push({ comp: c, min: Number(t.standard_time_minutes || 0) })
        })
      })
      const lista = Object.values(filas).sort((a, b) => Number(a.sector.sequence_no ?? 999) - Number(b.sector.sequence_no ?? 999))

      const avisos: Aviso[] = []
      // 1) sectores numerados (Soldadura 1, Soldadura 2): en realidad es el mismo sector, dos operaciones
      const porBase: Record<string, string[]> = {}
      lista.forEach((f) => {
        const b = baseSector(f.sector.name)
        porBase[b] = porBase[b] || []
        if (!porBase[b].includes(f.sector.name)) porBase[b].push(f.sector.name)
      })
      Object.values(porBase).forEach((nombres) => {
        if (nombres.length > 1)
          avisos.push({ tipo: 'numerado', texto: 'Sectores numerados: ' + nombres.join(' y ') + '. Pasar a un solo sector con dos operaciones.' })
      })
      // 2) tiempo del producto entero en un sector que se trabaja por partes
      lista.forEach((f) => {
        if (f.entero != null && f.partes.length === 0 && comps.length >= 2 && SECTOR_POR_PARTES.test(f.sector.name))
          avisos.push({ tipo: 'entero', texto: f.sector.name + ': el tiempo está cargado al producto entero (' + min(f.entero) + ' min). No se puede programar por partes.' })
      })
      // 3) doble carga: producto entero y componentes en el mismo sector
      lista.forEach((f) => {
        if (f.entero != null && f.partes.length > 0)
          avisos.push({ tipo: 'doble', texto: f.sector.name + ': tiene tiempo del producto entero y también de componentes. Revisar que no se cuente dos veces.' })
      })
      // 4) sin componentes
      if (comps.length === 0) avisos.push({ tipo: 'sincomp', texto: 'El producto no tiene componentes cargados.' })
      // 5) componentes sin ningún tiempo
      const sinTiempo = comps.filter((c) => !(tComp[c.id] || []).length)
      if (sinTiempo.length > 0)
        avisos.push({ tipo: 'sintiempo', texto: 'Componentes sin tiempo en ningún sector: ' + sinTiempo.map((c) => c.name).join(', ') + '.' })

      return { producto: p, comps, lista, avisos, despiece }
    })
  }, [productos, componentes, tiempos, sectores, lineas, lineaSec, grupoSec, prodSec])

  const ordenados = useMemo(() => {
    const idx = (nombre: string) => {
      const n = normalizar(nombre)
      const i = ORDEN_REVISION.findIndex((k) => n.includes(k))
      return i === -1 ? 99 : i
    }
    return analisis.slice().sort((a, b) => idx(a.producto.name) - idx(b.producto.name) || String(a.producto.name).localeCompare(String(b.producto.name)))
  }, [analisis])

  const visibles = ordenados.filter((a) => {
    if (soloAvisos && a.avisos.length === 0) return false
    if (sectorFiltro && !a.lista.some((f) => f.sector.id === sectorFiltro) && !a.despiece.some((d) => d.sector.id === sectorFiltro)) return false
    if (!busca.trim()) return true
    const q = normalizar(busca)
    return normalizar(a.producto.name).includes(q) || normalizar(a.producto.code).includes(q)
  })
  const conAvisos = analisis.filter((a) => a.avisos.length > 0).length
  const cuenta = (tipo: string) => analisis.filter((a) => a.avisos.some((x) => x.tipo === tipo)).length

  function exportar() {
    const filas: any[] = []
    ordenados.forEach((a) => {
      const obs = a.avisos.map((x) => x.texto).join(' | ')
      if (a.lista.length === 0) filas.push({ Código: a.producto.code, Producto: a.producto.name, Sector: '', Nivel: '', Componente: '', 'Cant. por producto': '', Minutos: '', 'Observaciones del producto': obs })
      a.lista.forEach((f) => {
        if (f.entero != null)
          filas.push({ Código: a.producto.code, Producto: a.producto.name, Sector: f.sector.name, Nivel: 'Producto entero', Componente: '', 'Cant. por producto': '', Minutos: f.entero, 'Observaciones del producto': obs })
        f.partes.forEach((x) =>
          filas.push({ Código: a.producto.code, Producto: a.producto.name, Sector: f.sector.name, Nivel: 'Componente', Componente: x.comp.name, 'Cant. por producto': x.comp.qty_per_product, Minutos: x.min, 'Observaciones del producto': obs })
        )
      })
    })
    const ws = XLSX.utils.json_to_sheet(filas)
    ws['!cols'] = [{ wch: 10 }, { wch: 34 }, { wch: 18 }, { wch: 16 }, { wch: 30 }, { wch: 12 }, { wch: 10 }, { wch: 80 }]
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'Productos')
    XLSX.writeFile(wb, 'revision_productos.xlsx')
  }

  if (!puedeVer) return <main className="p-6 text-slate-500">No tenés permiso para ver esta pantalla.</main>
  if (loading) return <main className="p-6 text-slate-500">Cargando productos...</main>
  if (error) return <main className="p-6 text-red-600">No se pudo cargar: {error}</main>

  const chip = (tipo: string) =>
    tipo === 'entero' ? 'bg-rose-100 text-rose-700' : tipo === 'doble' ? 'bg-amber-100 text-amber-700' : tipo === 'numerado' ? 'bg-violet-100 text-violet-700' : 'bg-slate-100 text-slate-600'
  const etiqueta = (tipo: string) =>
    tipo === 'entero' ? 'Producto entero' : tipo === 'doble' ? 'Doble carga' : tipo === 'numerado' ? 'Sector numerado' : tipo === 'sincomp' ? 'Sin componentes' : 'Sin tiempo'

  return (
    <main className="p-6 w-full">
      <h1 className="text-2xl font-semibold text-slate-800 mb-1">Revisión de productos</h1>
      <p className="text-sm text-slate-500 mb-4">
        Cómo está cargado hoy cada producto: sectores, tiempos y componentes. Solo se mira, no se modifica nada. Los avisos marcan lo que conviene revisar.
      </p>

      <div className="grid grid-cols-2 md:grid-cols-5 gap-3 mb-5">
        <div className="rounded-xl border bg-white border-slate-200 p-3">
          <p className="text-xs text-slate-500">Productos</p>
          <p className="text-2xl font-semibold text-slate-700">{analisis.length}</p>
        </div>
        <div className="rounded-xl border bg-white border-slate-200 p-3">
          <p className="text-xs text-slate-500">Con avisos</p>
          <p className="text-2xl font-semibold text-amber-600">{conAvisos}</p>
        </div>
        <div className="rounded-xl border bg-white border-slate-200 p-3">
          <p className="text-xs text-slate-500">Tiempo al producto entero</p>
          <p className="text-2xl font-semibold text-rose-600">{cuenta('entero')}</p>
        </div>
        <div className="rounded-xl border bg-white border-slate-200 p-3">
          <p className="text-xs text-slate-500">Sectores numerados</p>
          <p className="text-2xl font-semibold text-violet-600">{cuenta('numerado')}</p>
        </div>
        <div className="rounded-xl border bg-white border-slate-200 p-3">
          <p className="text-xs text-slate-500">Doble carga</p>
          <p className="text-2xl font-semibold text-amber-600">{cuenta('doble')}</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 mb-4">
        <input
          value={busca}
          onChange={(e) => setBusca(e.target.value)}
          placeholder="Buscar por nombre o código..."
          className="border border-slate-300 rounded-md px-3 py-1.5 text-sm w-72"
        />
        <select value={sectorFiltro} onChange={(e) => setSectorFiltro(e.target.value)} className="border border-slate-300 rounded-md px-2 py-1.5 text-sm">
          <option value="">Todos los sectores</option>
          {sectores.map((s) => (
            <option key={s.id} value={s.id}>
              Solo {s.name}
            </option>
          ))}
        </select>
        <label className="flex items-center gap-2 text-sm text-slate-600">
          <input type="checkbox" checked={soloAvisos} onChange={(e) => setSoloAvisos(e.target.checked)} />
          Solo los que tienen avisos
        </label>
        <button onClick={exportar} className="ml-auto text-sm border border-slate-300 text-slate-600 px-4 py-1.5 rounded-md hover:bg-slate-50">
          Exportar a Excel
        </button>
      </div>

      <div className="space-y-2">
        {visibles.length === 0 && <p className="text-sm text-slate-400">No hay productos para mostrar.</p>}
        {visibles.map((a) => (
          <details key={a.producto.id} className="bg-white border border-slate-200 rounded-xl" open={visibles.length <= 3 || !!sectorFiltro}>
            <summary className="cursor-pointer px-4 py-3 flex flex-wrap items-center gap-2">
              <span className="text-xs text-slate-400">{a.producto.code}</span>
              <span className="font-medium text-slate-800">{a.producto.name}</span>
              <span className="text-xs text-slate-400">
                {a.comps.length} {a.comps.length === 1 ? 'componente' : 'componentes'} · {a.lista.length} {a.lista.length === 1 ? 'sector' : 'sectores'}
              </span>
              {Array.from(new Set(a.avisos.map((x) => x.tipo))).map((t) => (
                <span key={t} className={`text-xs rounded px-2 py-0.5 ${chip(t)}`}>
                  {etiqueta(t)}
                </span>
              ))}
              {a.avisos.length === 0 && <span className="text-xs rounded px-2 py-0.5 bg-emerald-100 text-emerald-700">Sin avisos</span>}
            </summary>

            <div className="px-4 pb-4">
              {a.avisos.length > 0 && (
                <ul className="mb-3 space-y-1">
                  {a.avisos.map((x, i) => (
                    <li key={i} className="text-sm text-slate-700 flex gap-2">
                      <span className={`text-xs rounded px-2 py-0.5 h-fit whitespace-nowrap ${chip(x.tipo)}`}>{etiqueta(x.tipo)}</span>
                      <span>{x.texto}</span>
                    </li>
                  ))}
                </ul>
              )}

              {a.lista.length === 0 ? (
                <p className="text-sm text-slate-400">Este producto no tiene ningún tiempo cargado.</p>
              ) : (
                <table className="w-full text-sm">
                  <thead className="text-xs text-slate-400 text-left">
                    <tr>
                      <th className="py-1 pr-3 w-44">Sector</th>
                      <th className="py-1 pr-3 w-40 text-right">Producto entero (min)</th>
                      <th className="py-1 pr-3">Por componente (min)</th>
                      <th className="py-1 w-32 text-right">Total (min)</th>
                    </tr>
                  </thead>
                  <tbody>
                    {a.lista.filter((f) => !sectorFiltro || f.sector.id === sectorFiltro).map((f) => {
                      const total = (f.entero || 0) + f.partes.reduce((s, x) => s + x.min * Number(x.comp.qty_per_product || 1), 0)
                      return (
                        <tr key={f.sector.id} className="border-t border-slate-100 align-top">
                          <td className="py-1.5 pr-3 text-slate-700">{f.sector.name}</td>
                          <td className="py-1.5 pr-3 text-right text-slate-700">{f.entero != null ? min(f.entero) : <span className="text-slate-300">—</span>}</td>
                          <td className="py-1.5 pr-3 text-slate-600">
                            {f.partes.length === 0 ? (
                              <span className="text-slate-300">—</span>
                            ) : (
                              <span>
                                {f.partes.map((x, i) => (
                                  <span key={i} className="inline-block mr-3">
                                    {x.comp.name}
                                    {Number(x.comp.qty_per_product || 1) !== 1 ? ' ×' + x.comp.qty_per_product : ''}: <b className="text-slate-700">{min(x.min)}</b>
                                  </span>
                                ))}
                              </span>
                            )}
                          </td>
                          <td className="py-1.5 text-right font-medium text-slate-700">{min(total)}</td>
                        </tr>
                      )
                    })}
                  </tbody>
                </table>
              )}

              <p className="text-xs font-semibold text-slate-500 mt-4 mb-1">En Despiece (lo que sale en la orden de producción)</p>
              {a.despiece.filter((d) => !sectorFiltro || d.sector.id === sectorFiltro).length === 0 ? (
                <p className="text-sm text-slate-400">Nada asignado en Despiece{sectorFiltro ? ' para este sector' : ''}.</p>
              ) : (
                <table className="w-full text-sm">
                  <tbody>
                    {a.despiece
                      .filter((d) => !sectorFiltro || d.sector.id === sectorFiltro)
                      .map((d) => (
                        <tr key={d.sector.id} className="border-t border-slate-100 align-top">
                          <td className="py-1.5 pr-3 w-44 text-slate-700">{d.sector.name}</td>
                          <td className="py-1.5 text-slate-600">
                            {d.items.map((t, i) => (
                              <div key={i}>{t}</div>
                            ))}
                          </td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              )}
            </div>
          </details>
        ))}
      </div>
    </main>
  )
}
