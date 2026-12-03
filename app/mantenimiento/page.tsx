'use client'
import { useEffect, useMemo, useState } from 'react'
import { createClient } from '@supabase/supabase-js'
import { useAuth } from '../components/AuthGate'

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
)

type Tab = 'semana' | 'maquinas' | 'historial' | 'hojas'
type Bucket = 'atrasada' | 'semana' | 'proxima' | 'mes' | 'despues'

// ---------- fechas (todas en formato AAAA-MM-DD, hora local) ----------
function iso(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
function today() {
  return iso(new Date())
}
function parse(s: string) {
  const [y, m, d] = s.split('-').map(Number)
  return new Date(y, m - 1, d)
}
function addDays(s: string, n: number) {
  const d = parse(s)
  d.setDate(d.getDate() + n)
  return iso(d)
}
function diffDays(a: string, b: string) {
  return Math.round((parse(a).getTime() - parse(b).getTime()) / 86400000)
}
function shortDate(s: string | null) {
  if (!s) return '—'
  return s.split('T')[0].split('-').reverse().join('/')
}
// Domingo de la semana de una fecha (la semana va de lunes a domingo)
function sundayOf(s: string) {
  const d = parse(s)
  const dow = d.getDay() // 0 = domingo
  return addDays(s, dow === 0 ? 0 : 7 - dow)
}
function endOfMonth(s: string) {
  const d = parse(s)
  return iso(new Date(d.getFullYear(), d.getMonth() + 1, 0))
}
function fmtN(n: number) {
  return new Intl.NumberFormat('es-AR', { maximumFractionDigits: 2 }).format(n)
}

function bucketOf(proximo: string | null): Bucket | null {
  if (!proximo) return null
  const t = today()
  if (proximo < t) return 'atrasada'
  const dom = sundayOf(t)
  if (proximo <= dom) return 'semana'
  if (proximo <= addDays(dom, 7)) return 'proxima'
  if (proximo <= endOfMonth(t)) return 'mes'
  return 'despues'
}

function cuandoTexto(proximo: string | null) {
  if (!proximo) return 'Sin fecha'
  const d = diffDays(proximo, today())
  if (d < 0) return d === -1 ? 'Atrasada desde ayer' : `Atrasada hace ${-d} días`
  if (d === 0) return 'Toca hoy'
  if (d === 1) return 'Toca mañana'
  return `En ${d} días (${shortDate(proximo)})`
}

function frecuenciaTexto(t: any) {
  const v = Number(t.frecuencia_valor)
  const u = t.frecuencia_unidad
  if (u === 'dias') return v === 1 ? 'Todos los días' : `Cada ${v} días`
  if (u === 'semanas') return v === 1 ? 'Cada semana' : `Cada ${v} semanas`
  return v === 1 ? 'Cada mes' : `Cada ${v} meses`
}

function durTexto(min: number | null) {
  if (!min) return ''
  if (min < 60) return `${min} min`
  const h = Math.floor(min / 60)
  const m = min % 60
  return m ? `${h} h ${m} min` : `${h} h`
}

const BUCKET_INFO: Record<Bucket, { label: string; head: string; badge: string }> = {
  atrasada: { label: 'Atrasadas', head: 'text-rose-700', badge: 'bg-rose-100 text-rose-700' },
  semana: { label: 'Esta semana', head: 'text-amber-700', badge: 'bg-amber-100 text-amber-700' },
  proxima: { label: 'Semana próxima', head: 'text-blue-700', badge: 'bg-blue-100 text-blue-700' },
  mes: { label: 'Más adelante este mes', head: 'text-slate-600', badge: 'bg-slate-100 text-slate-600' },
  despues: { label: 'Al día', head: 'text-emerald-700', badge: 'bg-emerald-100 text-emerald-700' },
}

// Máquinas críticas para arrancar con un toque (el sector se busca por nombre; si no coincide queda sin sector)
const SUGERIDAS: { nombre: string; re: RegExp | null }[] = [
  { nombre: 'Máquina láser', re: /l[aá]ser|corte/i },
  { nombre: 'Compresor', re: null },
  { nombre: 'Plegadora', re: /plegad/i },
  { nombre: 'Cabina de pintura', re: /pintur/i },
  { nombre: 'Soldadora', re: /soldad/i },
]

export default function MantenimientoPage() {
  const { role } = useAuth()
  // El encargado (y el dueño) cargan, programan y marcan "Hecho"; el resto solo mira
  const canEdit = role === 'perfil_1' || role === 'perfil_2'
  const esDueno = role === 'perfil_1'

  const [tab, setTab] = useState<Tab>('semana')
  const [loading, setLoading] = useState(true)
  const [setupError, setSetupError] = useState<string | null>(null)

  const [sectors, setSectors] = useState<any[]>([])
  const [maquinas, setMaquinas] = useState<any[]>([])
  const [tareas, setTareas] = useState<any[]>([])
  const [tareaInsumos, setTareaInsumos] = useState<any[]>([])
  const [insumos, setInsumos] = useState<any[]>([])
  const [stockByItem, setStockByItem] = useState<Record<string, number>>({})
  const [operators, setOperators] = useState<any[]>([])
  const [registros, setRegistros] = useState<any[]>([])
  const [histFiltro, setHistFiltro] = useState('')

  // --- modal Hecho ---
  const [hechoTarea, setHechoTarea] = useState<any | null>(null)
  const [hFecha, setHFecha] = useState(today())
  const [hQuien, setHQuien] = useState('')
  const [hExterno, setHExterno] = useState('')
  const [hNota, setHNota] = useState('')
  const [hInsumos, setHInsumos] = useState<Record<string, { usar: boolean; cant: string }>>({})
  const [saving, setSaving] = useState(false)

  // --- modal Máquina ---
  const [maqModal, setMaqModal] = useState<{ id: string | null } | null>(null)
  const [mNombre, setMNombre] = useState('')
  const [mSector, setMSector] = useState('')
  const [mMarca, setMMarca] = useState('')
  const [mCritica, setMCritica] = useState(false)
  const [mNotas, setMNotas] = useState('')

  // --- modal Tarea ---
  const [tareaModal, setTareaModal] = useState<{ id: string | null; maquinaId: string } | null>(null)
  const [tNombre, setTNombre] = useState('')
  const [tValor, setTValor] = useState('3')
  const [tUnidad, setTUnidad] = useState('meses')
  const [tUltima, setTUltima] = useState('')
  const [tInicio, setTInicio] = useState(today())
  const [tDuracion, setTDuracion] = useState('')
  const [tParada, setTParada] = useState(false)
  const [tResponsable, setTResponsable] = useState('interno')
  const [tInstrucciones, setTInstrucciones] = useState('')
  const [tInsumos, setTInsumos] = useState<{ insumo_id: string; cantidad: string }[]>([])
  const [tInsSearch, setTInsSearch] = useState('')

  // --- modal Reprogramar ---
  const [reprog, setReprog] = useState<any | null>(null)
  const [reprogFecha, setReprogFecha] = useState(today())

  async function fetchAll() {
    const [secR, maqR, tarR, tiR, insR, stR, opR, regR] = await Promise.all([
      supabase.from('sectors').select('id, name, sequence_no').order('sequence_no'),
      supabase.from('mant_maquinas').select('*').order('nombre'),
      supabase.from('mant_tareas').select('*').order('proximo', { ascending: true }),
      supabase.from('mant_tarea_insumos').select('*'),
      supabase.from('insumos').select('id, nombre, codigo, unidad_medida').order('nombre'),
      supabase.from('insumo_stock').select('*'),
      supabase.from('operators').select('id, full_name').eq('active', true).order('full_name'),
      supabase
        .from('mant_registros')
        .select('*, operators(full_name)')
        .order('fecha', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(300),
    ])
    if (maqR.error || tarR.error) {
      setSetupError((maqR.error || tarR.error)!.message)
      setLoading(false)
      return
    }
    setSetupError(null)
    setSectors(secR.data || [])
    setMaquinas(maqR.data || [])
    setTareas(tarR.data || [])
    setTareaInsumos(tiR.data || [])
    setInsumos(insR.data || [])
    const stockMap: Record<string, number> = {}
    ;(stR.data || []).forEach((r: any) => { stockMap[r.insumo_id] = Number(r.stock_actual) })
    setStockByItem(stockMap)
    setOperators(opR.data || [])
    setRegistros(regR.data || [])
    setLoading(false)
  }

  useEffect(() => { fetchAll() }, [])

  // ---------- datos derivados ----------
  const maqById: Record<string, any> = {}
  maquinas.forEach((m) => { maqById[m.id] = m })
  const secById: Record<string, any> = {}
  sectors.forEach((s) => { secById[s.id] = s })
  const insById: Record<string, any> = {}
  insumos.forEach((i) => { insById[i.id] = i })
  const tareaById: Record<string, any> = {}
  tareas.forEach((t) => { tareaById[t.id] = t })

  function sectorNombre(maq: any) {
    return (maq?.sector_id && secById[maq.sector_id]?.name) || 'Sin sector'
  }
  function insumosDe(tareaId: string) {
    return tareaInsumos.filter((x) => x.tarea_id === tareaId)
  }
  function ultimoRegistro(tareaId: string) {
    return registros.find((r) => r.tarea_id === tareaId) || null
  }
  function quienTexto(r: any) {
    if (!r) return ''
    if (r.operators?.full_name) return r.operators.full_name
    return r.externo || 'Externo'
  }

  const tareasConBucket = tareas
    .filter((t) => maqById[t.maquina_id])
    .map((t) => ({ t, b: bucketOf(t.proximo) }))

  const cntAtrasadas = tareasConBucket.filter((x) => x.b === 'atrasada').length
  const cntSemana = tareasConBucket.filter((x) => x.b === 'semana').length
  const cntMes = tareasConBucket.filter((x) => x.b && x.b !== 'atrasada' && x.b !== 'despues' && (x.t.proximo as string) <= endOfMonth(today())).length

  // ---------- Hecho ----------
  function abrirHecho(t: any) {
    setHechoTarea(t)
    setHFecha(today())
    setHQuien('')
    setHExterno('')
    setHNota('')
    const m: Record<string, { usar: boolean; cant: string }> = {}
    insumosDe(t.id).forEach((x) => { m[x.insumo_id] = { usar: true, cant: String(x.cantidad) } })
    setHInsumos(m)
  }

  async function guardarHecho() {
    if (!hechoTarea) return
    if (!hQuien) { alert('Elegí quién lo hizo (o "Proveedor externo").'); return }
    if (!hFecha) { alert('Falta la fecha.'); return }
    if (hFecha > today()) { alert('La fecha no puede ser futura.'); return }
    const maq = maqById[hechoTarea.maquina_id]
    const externo = hQuien === 'externo'
    setSaving(true)
    const { error } = await supabase.from('mant_registros').insert({
      tarea_id: hechoTarea.id,
      fecha: hFecha,
      operator_id: externo ? null : hQuien,
      externo: externo ? (hExterno.trim() || 'Proveedor externo') : null,
      nota: hNota.trim() || null,
    })
    if (error) { setSaving(false); alert('No se pudo guardar: ' + error.message); return }

    // Descuenta del stock de Insumos lo que se usó (si quedó tildado)
    const egresos = Object.entries(hInsumos)
      .filter(([, v]) => v.usar && parseFloat((v.cant || '').replace(',', '.')) > 0)
      .map(([insumoId, v]) => ({
        insumo_id: insumoId,
        tipo: 'egreso',
        cantidad: parseFloat(v.cant.replace(',', '.')),
        operator_id: externo ? null : hQuien,
        motivo: `Mantenimiento: ${maq?.nombre || ''} — ${hechoTarea.nombre}`,
        fecha: hFecha,
      }))
    if (egresos.length > 0) {
      const { error: e2 } = await supabase.from('insumo_movimientos').insert(egresos)
      if (e2) alert('El mantenimiento quedó registrado, pero no se pudo descontar el stock de insumos: ' + e2.message)
    }
    setSaving(false)
    setHechoTarea(null)
    fetchAll()
  }

  async function borrarRegistro(id: string) {
    if (!confirm('¿Eliminar este registro? El próximo vencimiento se recalcula con el registro anterior. (El stock de insumos descontado no se devuelve solo.)')) return
    await supabase.from('mant_registros').delete().eq('id', id)
    fetchAll()
  }

  // ---------- Máquinas ----------
  function abrirMaquina(m: any | null, preset?: { nombre: string; sector_id: string; critica: boolean }) {
    setMaqModal({ id: m ? m.id : null })
    setMNombre(m ? m.nombre : preset?.nombre || '')
    setMSector(m ? m.sector_id || '' : preset?.sector_id || '')
    setMMarca(m ? m.marca_modelo || '' : '')
    setMCritica(m ? !!m.critica : preset?.critica || false)
    setMNotas(m ? m.notas || '' : '')
  }

  async function guardarMaquina() {
    if (!maqModal) return
    if (!mNombre.trim()) { alert('Poné el nombre de la máquina.'); return }
    const payload = {
      nombre: mNombre.trim(),
      sector_id: mSector || null,
      marca_modelo: mMarca.trim() || null,
      critica: mCritica,
      notas: mNotas.trim() || null,
    }
    const res = maqModal.id
      ? await supabase.from('mant_maquinas').update(payload).eq('id', maqModal.id)
      : await supabase.from('mant_maquinas').insert(payload)
    if (res.error) { alert('No se pudo guardar: ' + res.error.message); return }
    setMaqModal(null)
    fetchAll()
  }

  async function borrarMaquina(m: any) {
    const n = tareas.filter((t) => t.maquina_id === m.id).length
    if (!confirm(`¿Eliminar "${m.nombre}"${n > 0 ? ` junto con sus ${n} tarea(s) y todo su historial` : ''}? No se puede deshacer.`)) return
    await supabase.from('mant_maquinas').delete().eq('id', m.id)
    fetchAll()
  }

  async function agregarSugerida(s: { nombre: string; re: RegExp | null }) {
    const sec = s.re ? sectors.find((x) => s.re!.test(x.name || '')) : null
    const { error } = await supabase.from('mant_maquinas').insert({ nombre: s.nombre, sector_id: sec?.id || null, critica: true })
    if (error) { alert('No se pudo crear: ' + error.message); return }
    fetchAll()
  }

  // ---------- Tareas ----------
  function abrirTarea(maquinaId: string, t: any | null) {
    setTareaModal({ id: t ? t.id : null, maquinaId })
    setTNombre(t ? t.nombre : '')
    setTValor(t ? String(t.frecuencia_valor) : '3')
    setTUnidad(t ? t.frecuencia_unidad : 'meses')
    setTUltima('')
    setTInicio(t ? t.fecha_inicio : today())
    setTDuracion(t && t.duracion_min ? String(t.duracion_min) : '')
    setTParada(t ? !!t.requiere_parada : false)
    setTResponsable(t ? t.responsable : 'interno')
    setTInstrucciones(t ? t.instrucciones || '' : '')
    setTInsumos(t ? insumosDe(t.id).map((x) => ({ insumo_id: x.insumo_id, cantidad: String(x.cantidad) })) : [])
    setTInsSearch('')
  }

  async function guardarTarea() {
    if (!tareaModal) return
    if (!tNombre.trim()) { alert('Poné el nombre de la tarea (ej: Cambio de aceite).'); return }
    const valor = parseInt(tValor, 10)
    if (!valor || valor <= 0) { alert('Poné cada cuánto se repite (un número mayor a 0).'); return }
    if (!tareaModal.id && !tUltima && !tInicio) { alert('Poné cuándo se hizo la última vez o cuándo toca la primera.'); return }
    if (tUltima && tUltima > today()) { alert('La última vez no puede ser una fecha futura.'); return }
    const dur = tDuracion ? parseInt(tDuracion, 10) : null

    const payload: any = {
      maquina_id: tareaModal.maquinaId,
      nombre: tNombre.trim(),
      frecuencia_valor: valor,
      frecuencia_unidad: tUnidad,
      duracion_min: dur && dur > 0 ? dur : null,
      requiere_parada: tParada,
      responsable: tResponsable,
      instrucciones: tInstrucciones.trim() || null,
    }
    if (tInicio) payload.fecha_inicio = tInicio

    let tareaId = tareaModal.id
    if (tareaId) {
      const { error } = await supabase.from('mant_tareas').update(payload).eq('id', tareaId)
      if (error) { alert('No se pudo guardar: ' + error.message); return }
    } else {
      const { data, error } = await supabase.from('mant_tareas').insert(payload).select().single()
      if (error || !data) { alert('No se pudo guardar: ' + (error?.message || 'error desconocido')); return }
      tareaId = data.id
      if (tUltima) {
        const { error: e2 } = await supabase.from('mant_registros').insert({ tarea_id: tareaId, fecha: tUltima, nota: 'Carga inicial' })
        if (e2) alert('La tarea se creó, pero no se pudo guardar la última vez: ' + e2.message)
      }
    }

    // Insumos de la tarea: se reemplaza la lista completa
    await supabase.from('mant_tarea_insumos').delete().eq('tarea_id', tareaId)
    const filas = tInsumos
      .map((x) => ({ tarea_id: tareaId, insumo_id: x.insumo_id, cantidad: parseFloat((x.cantidad || '').replace(',', '.')) }))
      .filter((x) => x.cantidad > 0)
    if (filas.length > 0) await supabase.from('mant_tarea_insumos').insert(filas)

    setTareaModal(null)
    fetchAll()
  }

  async function borrarTarea(t: any) {
    if (!confirm(`¿Eliminar la tarea "${t.nombre}" y todo su historial? No se puede deshacer.`)) return
    await supabase.from('mant_tareas').delete().eq('id', t.id)
    fetchAll()
  }

  async function guardarReprog() {
    if (!reprog || !reprogFecha) return
    const { error } = await supabase.from('mant_tareas').update({ proximo: reprogFecha }).eq('id', reprog.id)
    if (error) { alert('No se pudo reprogramar: ' + error.message); return }
    setReprog(null)
    fetchAll()
  }

  // ---------- Reporte semanal ----------
  function agruparPorSector(items: { t: any; b: Bucket | null }[]) {
    const g: Record<string, { sector: string; seq: number; items: any[] }> = {}
    items.forEach(({ t }) => {
      const maq = maqById[t.maquina_id]
      const sec = maq?.sector_id ? secById[maq.sector_id] : null
      const key = sec?.id || 'none'
      if (!g[key]) g[key] = { sector: sec?.name || 'Sin sector', seq: sec?.sequence_no ?? 999, items: [] }
      g[key].items.push(t)
    })
    return Object.values(g).sort((a, b) => a.seq - b.seq)
  }

  function resumenTexto() {
    const L: string[] = [`MANTENIMIENTO PREVENTIVO — semana del ${shortDate(today())}`]
    ;(['atrasada', 'semana', 'proxima', 'mes'] as Bucket[]).forEach((b) => {
      const items = tareasConBucket.filter((x) => x.b === b)
      if (items.length === 0) return
      L.push('', BUCKET_INFO[b].label.toUpperCase())
      items.forEach(({ t }) => {
        const maq = maqById[t.maquina_id]
        L.push(`• ${maq?.nombre} (${sectorNombre(maq)}): ${t.nombre} — ${cuandoTexto(t.proximo)}${t.requiere_parada ? ' — hay que parar la máquina' : ''}`)
      })
    })
    if (L.length === 1) L.push('', 'No hay mantenimientos atrasados ni programados para este mes.')
    return L.join('\n')
  }

  async function copiarResumen() {
    try {
      await navigator.clipboard.writeText(resumenTexto())
      alert('Copiado. Pegalo donde quieras (WhatsApp, mail).')
    } catch {
      alert('No se pudo copiar automáticamente.')
    }
  }

  // ---------- tarjeta de una tarea (reporte) ----------
  function TareaCard({ t }: { t: any }) {
    const maq = maqById[t.maquina_id]
    const ult = ultimoRegistro(t.id)
    const ins = insumosDe(t.id)
    const b = bucketOf(t.proximo) as Bucket
    return (
      <div className="bg-white border border-slate-200 rounded-lg px-3 py-2.5 flex flex-col sm:flex-row sm:items-start sm:justify-between gap-2">
        <div className="min-w-0">
          <p className="text-sm font-medium text-slate-800">
            {maq?.nombre} <span className="text-slate-400 font-normal">·</span> {t.nombre}
            {maq?.critica && <span className="ml-1.5 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-rose-50 text-rose-600 align-middle">Crítica</span>}
          </p>
          <p className="text-xs text-slate-500 mt-0.5">
            <span className={`font-semibold ${b === 'atrasada' ? 'text-rose-600' : 'text-slate-600'}`}>{cuandoTexto(t.proximo)}</span>
            {' · '}{frecuenciaTexto(t)}
            {' · '}Última vez: {t.ultima_fecha ? `${shortDate(t.ultima_fecha)}${ult && ult.fecha === t.ultima_fecha ? ` (${quienTexto(ult)})` : ''}` : 'sin registro'}
          </p>
          <div className="flex flex-wrap gap-1.5 mt-1.5">
            {t.requiere_parada && <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 border border-amber-200">Hay que parar la máquina</span>}
            {t.duracion_min && <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">{durTexto(t.duracion_min)}</span>}
            {t.responsable === 'externo' && <span className="text-[11px] px-2 py-0.5 rounded-full bg-slate-100 text-slate-600">Lo hace un proveedor</span>}
            {ins.map((x) => {
              const it = insById[x.insumo_id]
              const stock = stockByItem[x.insumo_id] || 0
              const ok = stock >= Number(x.cantidad)
              return (
                <span key={x.id} className={`text-[11px] px-2 py-0.5 rounded-full border ${ok ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : 'bg-rose-50 text-rose-700 border-rose-200'}`}>
                  {it?.nombre || 'Insumo'} ×{fmtN(Number(x.cantidad))}{' '}
                  {ok ? '· hay stock' : `· stock ${fmtN(stock)}, faltan ${fmtN(Number(x.cantidad) - stock)}`}
                </span>
              )
            })}
          </div>
          {t.instrucciones && <p className="text-xs text-slate-400 italic mt-1.5 whitespace-pre-line">{t.instrucciones}</p>}
        </div>
        {canEdit && (
          <div className="flex gap-2 shrink-0 print:hidden">
            <button onClick={() => abrirHecho(t)} className="bg-emerald-600 text-white text-sm font-medium px-4 py-1.5 rounded-md hover:bg-emerald-700">
              Hecho
            </button>
          </div>
        )}
      </div>
    )
  }

  if (loading) return <main className="p-6 text-slate-500">Cargando...</main>

  if (setupError) {
    return (
      <main className="p-6 max-w-3xl mx-auto">
        <h1 className="text-2xl font-semibold text-slate-800 mb-3">Mantenimiento</h1>
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 text-sm text-amber-800">
          Falta crear las tablas de este módulo en la base de datos. Corré el SQL <strong>mantenimiento_tablas.sql</strong> en el SQL Editor de Supabase y recargá la página.
          <p className="text-xs text-amber-600 mt-2">Detalle técnico: {setupError}</p>
        </div>
      </main>
    )
  }

  // agrupación Máquinas por sector
  const maquinasPorSector: Record<string, { sector: string; seq: number; items: any[] }> = {}
  maquinas.forEach((m) => {
    const sec = m.sector_id ? secById[m.sector_id] : null
    const key = sec?.id || 'none'
    if (!maquinasPorSector[key]) maquinasPorSector[key] = { sector: sec?.name || 'Sin sector', seq: sec?.sequence_no ?? 999, items: [] }
    maquinasPorSector[key].items.push(m)
  })
  const sectoresOrdenados = Object.values(maquinasPorSector).sort((a, b) => a.seq - b.seq)

  const hechoMaq = hechoTarea ? maqById[hechoTarea.maquina_id] : null
  const insFiltrados = tInsSearch.trim().length > 0
    ? insumos.filter((i) => `${i.nombre} ${i.codigo || ''}`.toLowerCase().includes(tInsSearch.toLowerCase()) && !tInsumos.some((x) => x.insumo_id === i.id)).slice(0, 8)
    : []

  const historialFiltrado = registros.filter((r) => {
    if (!histFiltro) return true
    const t = tareaById[r.tarea_id]
    return t && t.maquina_id === histFiltro
  })

  const SEMANA_BUCKETS: Bucket[] = ['atrasada', 'semana', 'proxima', 'mes']

  return (
    <main className="p-6 w-full">
      {/* Título, tarjetas y aviso: se ocultan en la pestaña de Hojas TPM y Tour */}
      {tab !== 'hojas' && (
        <>
      <h1 className="text-2xl font-semibold text-slate-800 mb-1">Mantenimiento preventivo</h1>
      <p className="text-sm text-slate-500 mb-5">
        Máquinas por sector, sus tareas programadas y el registro de lo que se hizo. Cada vez que se marca "Hecho", el próximo vencimiento se calcula solo.
      </p>

      {/* Resumen */}
      <div className="grid grid-cols-3 gap-3 mb-5">
        <div className={`rounded-xl border p-3 ${cntAtrasadas > 0 ? 'bg-rose-50 border-rose-200' : 'bg-white border-slate-200'}`}>
          <p className="text-xs text-slate-500">Atrasadas</p>
          <p className={`text-2xl font-semibold ${cntAtrasadas > 0 ? 'text-rose-700' : 'text-slate-700'}`}>{cntAtrasadas}</p>
        </div>
        <div className="rounded-xl border bg-white border-slate-200 p-3">
          <p className="text-xs text-slate-500">Esta semana</p>
          <p className="text-2xl font-semibold text-slate-700">{cntSemana}</p>
        </div>
        <div className="rounded-xl border bg-white border-slate-200 p-3">
          <p className="text-xs text-slate-500">Este mes</p>
          <p className="text-2xl font-semibold text-slate-700">{cntMes}</p>
        </div>
      </div>

      {!canEdit && (
        <div className="mb-4 bg-amber-50 border border-amber-200 text-amber-700 text-xs rounded-md px-3 py-2 print:hidden">
          Modo solo lectura — solo el encargado puede cargar y marcar mantenimientos.
        </div>
      )}
        </>
      )}

      {/* Pestañas */}
      <div className="flex gap-1 border-b border-slate-200 mb-6 print:hidden">
        {([
          ['semana', 'Esta semana'],
          ['maquinas', 'Máquinas'],
          ['historial', 'Historial'],
          ['hojas', 'Hojas TPM y Tour'],
        ] as [Tab, string][]).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={`px-4 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${
              tab === key ? 'border-slate-800 text-slate-800' : 'border-transparent text-slate-400 hover:text-slate-600'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* ===================== HOJAS TPM Y TOUR ===================== */}
      {tab === 'hojas' && <HojasPanel canEdit={canEdit} />}

      {/* ===================== ESTA SEMANA ===================== */}
      {tab === 'semana' && (
        <>
          <div className="flex justify-end gap-2 mb-4 print:hidden">
            <button onClick={copiarResumen} className="text-xs border border-slate-300 text-slate-600 px-3 py-1.5 rounded-md hover:bg-slate-50">Copiar resumen</button>
            <button onClick={() => window.print()} className="text-xs border border-slate-300 text-slate-600 px-3 py-1.5 rounded-md hover:bg-slate-50">Imprimir</button>
          </div>

          {maquinas.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-5 text-sm text-slate-600">
              Todavía no hay máquinas cargadas. Andá a la pestaña <strong>Máquinas</strong> para empezar.
            </div>
          ) : tareas.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-5 text-sm text-slate-600">
              Ya hay máquinas, pero ninguna tiene tareas programadas. En <strong>Máquinas</strong>, tocá "+ Tarea" en cada una.
            </div>
          ) : tareasConBucket.every((x) => !x.b || x.b === 'despues') ? (
            <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-5 text-sm text-emerald-700">
              Todo al día: no hay mantenimientos atrasados ni programados para lo que queda del mes.
            </div>
          ) : (
            <div className="space-y-6">
              {SEMANA_BUCKETS.map((b) => {
                const items = tareasConBucket.filter((x) => x.b === b)
                if (items.length === 0) return null
                return (
                  <section key={b}>
                    <h2 className={`text-sm font-bold uppercase tracking-wide mb-2 ${BUCKET_INFO[b].head}`}>
                      {BUCKET_INFO[b].label} ({items.length})
                    </h2>
                    <div className="space-y-4">
                      {agruparPorSector(items).map((g) => (
                        <div key={g.sector}>
                          <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1.5">{g.sector}</p>
                          <div className="space-y-2">
                            {g.items.map((t: any) => <TareaCard key={t.id} t={t} />)}
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>
                )
              })}
            </div>
          )}
        </>
      )}

      {/* ===================== MÁQUINAS ===================== */}
      {tab === 'maquinas' && (
        <>
          <div className="flex items-center justify-between mb-4">
            <p className="text-xs text-slate-400">
              {maquinas.length} máquina(s) · {tareas.length} tarea(s) cargadas
            </p>
            {canEdit && (
              <button onClick={() => abrirMaquina(null)} className="text-xs bg-blue-600 text-white px-3 py-1.5 rounded-md hover:bg-blue-700">
                + Nueva máquina
              </button>
            )}
          </div>

          {maquinas.length === 0 && canEdit && (
            <div className="bg-white border border-slate-200 rounded-xl p-5 mb-6">
              <p className="text-sm font-semibold text-slate-700 mb-1">Empecemos por las máquinas críticas</p>
              <p className="text-xs text-slate-500 mb-3">Tocá cada una para crearla (después le cambiás el nombre o el sector si hace falta):</p>
              <div className="flex flex-wrap gap-2">
                {SUGERIDAS.map((s) => (
                  <button key={s.nombre} onClick={() => agregarSugerida(s)} className="text-sm border border-slate-300 rounded-full px-3 py-1.5 hover:bg-slate-50">
                    + {s.nombre}
                  </button>
                ))}
              </div>
            </div>
          )}

          <div className="space-y-6">
            {sectoresOrdenados.map((g) => (
              <section key={g.sector}>
                <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-2">{g.sector}</p>
                <div className="space-y-3">
                  {g.items.map((m) => {
                    const ts = tareas.filter((t) => t.maquina_id === m.id)
                    return (
                      <div key={m.id} className="bg-white border border-slate-200 rounded-xl shadow-sm overflow-hidden">
                        <div className="px-4 py-3 flex items-center justify-between gap-3 flex-wrap bg-slate-50 border-b border-slate-100">
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-slate-800">
                              {m.nombre}
                              {m.critica && <span className="ml-1.5 text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-rose-50 text-rose-600 align-middle">Crítica</span>}
                            </p>
                            {(m.marca_modelo || m.notas) && (
                              <p className="text-xs text-slate-400">{[m.marca_modelo, m.notas].filter(Boolean).join(' — ')}</p>
                            )}
                          </div>
                          {canEdit && (
                            <div className="flex items-center gap-3 text-xs">
                              <button onClick={() => abrirTarea(m.id, null)} className="text-blue-600 hover:underline font-medium">+ Tarea</button>
                              <button onClick={() => abrirMaquina(m)} className="text-slate-500 hover:underline">Editar</button>
                              {esDueno && <button onClick={() => borrarMaquina(m)} className="text-rose-500 hover:underline">Eliminar</button>}
                            </div>
                          )}
                        </div>

                        {ts.length === 0 ? (
                          <p className="px-4 py-3 text-xs text-amber-600">Sin tareas cargadas todavía.</p>
                        ) : (
                          <div className="overflow-x-auto">
                            <table className="w-full text-sm border-collapse">
                              <thead>
                                <tr className="text-left text-xs text-slate-400">
                                  <th className="px-4 py-2 font-medium">Tarea</th>
                                  <th className="px-2 py-2 font-medium">Frecuencia</th>
                                  <th className="px-2 py-2 font-medium">Última vez</th>
                                  <th className="px-2 py-2 font-medium">Próxima</th>
                                  <th className="px-2 py-2"></th>
                                </tr>
                              </thead>
                              <tbody>
                                {ts.map((t) => {
                                  const b = bucketOf(t.proximo) as Bucket
                                  const ult = ultimoRegistro(t.id)
                                  return (
                                    <tr key={t.id} className="border-t border-slate-100">
                                      <td className="px-4 py-2.5 text-slate-700 font-medium">{t.nombre}</td>
                                      <td className="px-2 py-2.5 text-slate-500 whitespace-nowrap">{frecuenciaTexto(t)}</td>
                                      <td className="px-2 py-2.5 text-slate-500 whitespace-nowrap">
                                        {t.ultima_fecha ? `${shortDate(t.ultima_fecha)}${ult && ult.fecha === t.ultima_fecha ? ` · ${quienTexto(ult)}` : ''}` : '—'}
                                      </td>
                                      <td className="px-2 py-2.5 whitespace-nowrap">
                                        <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${BUCKET_INFO[b].badge}`}>
                                          {b === 'despues' ? shortDate(t.proximo) : cuandoTexto(t.proximo)}
                                        </span>
                                      </td>
                                      <td className="px-2 py-2.5 text-right whitespace-nowrap">
                                        {canEdit && (
                                          <div className="flex items-center justify-end gap-3 text-xs pr-2">
                                            <button onClick={() => abrirHecho(t)} className="text-emerald-600 hover:underline font-medium">Hecho</button>
                                            <button onClick={() => { setReprog(t); setReprogFecha(t.proximo || today()) }} className="text-slate-500 hover:underline">Reprogramar</button>
                                            <button onClick={() => abrirTarea(m.id, t)} className="text-slate-500 hover:underline">Editar</button>
                                            {esDueno && <button onClick={() => borrarTarea(t)} className="text-rose-500 hover:underline">Eliminar</button>}
                                          </div>
                                        )}
                                      </td>
                                    </tr>
                                  )
                                })}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              </section>
            ))}
          </div>
        </>
      )}

      {/* ===================== HISTORIAL ===================== */}
      {tab === 'historial' && (
        <>
          <div className="mb-4">
            <select value={histFiltro} onChange={(e) => setHistFiltro(e.target.value)} className="border border-slate-300 rounded-md px-2 py-1.5 text-sm">
              <option value="">Todas las máquinas</option>
              {maquinas.map((m) => <option key={m.id} value={m.id}>{m.nombre}</option>)}
            </select>
          </div>
          {historialFiltrado.length === 0 ? (
            <p className="text-slate-400 text-sm">Todavía no hay mantenimientos registrados.</p>
          ) : (
            <div className="overflow-x-auto rounded-xl border border-slate-200 shadow-sm bg-white">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="bg-slate-900 text-white text-left">
                    <th className="p-3 font-medium">Fecha</th>
                    <th className="p-3 font-medium">Máquina</th>
                    <th className="p-3 font-medium">Tarea</th>
                    <th className="p-3 font-medium">Quién</th>
                    <th className="p-3 font-medium">Nota</th>
                    <th className="p-3 font-medium"></th>
                  </tr>
                </thead>
                <tbody>
                  {historialFiltrado.map((r) => {
                    const t = tareaById[r.tarea_id]
                    const maq = t ? maqById[t.maquina_id] : null
                    return (
                      <tr key={r.id} className="border-t border-slate-100">
                        <td className="p-3 text-slate-500 whitespace-nowrap">{shortDate(r.fecha)}</td>
                        <td className="p-3 text-slate-700">{maq?.nombre || '—'}</td>
                        <td className="p-3 text-slate-700">{t?.nombre || '—'}</td>
                        <td className="p-3 text-slate-600">{quienTexto(r)}</td>
                        <td className="p-3 text-slate-500 italic">{r.nota || '—'}</td>
                        <td className="p-3 text-right">
                          {esDueno && <button onClick={() => borrarRegistro(r.id)} className="text-xs text-rose-500 hover:underline">Eliminar</button>}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}

      {/* ===================== MODAL: HECHO ===================== */}
      {hechoTarea && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4" onClick={() => setHechoTarea(null)}>
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md max-h-[90vh] overflow-y-auto p-6" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-semibold text-slate-800 text-lg">Marcar como hecho</h3>
            <p className="text-sm text-slate-500 mb-4">{hechoMaq?.nombre} — {hechoTarea.nombre}</p>
            <div className="space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-slate-500">Fecha en que se hizo</label>
                  <input type="date" value={hFecha} max={today()} onChange={(e) => setHFecha(e.target.value)} className="border border-slate-300 rounded-md px-2 py-1.5 text-sm w-full mt-1" />
                </div>
                <div>
                  <label className="text-xs text-slate-500">Quién lo hizo</label>
                  <select value={hQuien} onChange={(e) => setHQuien(e.target.value)} className="border border-slate-300 rounded-md px-2 py-1.5 text-sm w-full mt-1">
                    <option value="">Elegí...</option>
                    {operators.map((o) => <option key={o.id} value={o.id}>{o.full_name}</option>)}
                    <option value="externo">Proveedor externo</option>
                  </select>
                </div>
              </div>
              {hQuien === 'externo' && (
                <div>
                  <label className="text-xs text-slate-500">¿Qué proveedor o técnico?</label>
                  <input value={hExterno} onChange={(e) => setHExterno(e.target.value)} placeholder="Ej: servicio técnico del láser" className="border border-slate-300 rounded-md px-2 py-1.5 text-sm w-full mt-1" />
                </div>
              )}
              <div>
                <label className="text-xs text-slate-500">Nota (opcional)</label>
                <input value={hNota} onChange={(e) => setHNota(e.target.value)} placeholder="Ej: se cambió también la correa" className="border border-slate-300 rounded-md px-2 py-1.5 text-sm w-full mt-1" />
              </div>

              {insumosDe(hechoTarea.id).length > 0 && (
                <div className="border border-slate-200 rounded-lg p-3 bg-slate-50">
                  <p className="text-xs font-semibold text-slate-600 mb-2">Insumos usados (se descuentan del stock)</p>
                  <div className="space-y-1.5">
                    {insumosDe(hechoTarea.id).map((x) => {
                      const it = insById[x.insumo_id]
                      const v = hInsumos[x.insumo_id] || { usar: false, cant: String(x.cantidad) }
                      return (
                        <div key={x.id} className="flex items-center gap-2 text-sm">
                          <input type="checkbox" checked={v.usar} onChange={(e) => setHInsumos((p) => ({ ...p, [x.insumo_id]: { ...v, usar: e.target.checked } }))} className="w-4 h-4" />
                          <span className="flex-1 text-slate-700 truncate">{it?.nombre}</span>
                          <input type="number" value={v.cant} onChange={(e) => setHInsumos((p) => ({ ...p, [x.insumo_id]: { ...v, cant: e.target.value } }))} className="w-16 text-center rounded-md border border-slate-300 py-0.5 text-sm" />
                          <span className="text-xs text-slate-400 w-8">{it?.unidad_medida}</span>
                        </div>
                      )
                    })}
                  </div>
                </div>
              )}
            </div>
            <div className="flex gap-2 mt-5">
              <button onClick={() => setHechoTarea(null)} className="flex-1 border border-slate-300 rounded-md py-2 text-sm text-slate-600 hover:bg-slate-50">Cancelar</button>
              <button onClick={guardarHecho} disabled={saving} className="flex-1 bg-emerald-600 text-white rounded-md py-2 text-sm font-medium hover:bg-emerald-700 disabled:opacity-50">
                {saving ? 'Guardando...' : 'Guardar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ===================== MODAL: MÁQUINA ===================== */}
      {maqModal && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4" onClick={() => setMaqModal(null)}>
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-6" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-semibold text-slate-800 text-lg mb-4">{maqModal.id ? 'Editar máquina' : 'Nueva máquina'}</h3>
            <div className="space-y-3">
              <div>
                <label className="text-xs text-slate-500">Nombre</label>
                <input value={mNombre} onChange={(e) => setMNombre(e.target.value)} className="border border-slate-300 rounded-md px-2 py-1.5 text-sm w-full mt-1" />
              </div>
              <div>
                <label className="text-xs text-slate-500">Sector</label>
                <select value={mSector} onChange={(e) => setMSector(e.target.value)} className="border border-slate-300 rounded-md px-2 py-1.5 text-sm w-full mt-1">
                  <option value="">Sin sector (general)</option>
                  {sectors.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                </select>
              </div>
              <div>
                <label className="text-xs text-slate-500">Marca y modelo (opcional)</label>
                <input value={mMarca} onChange={(e) => setMMarca(e.target.value)} className="border border-slate-300 rounded-md px-2 py-1.5 text-sm w-full mt-1" />
              </div>
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" checked={mCritica} onChange={(e) => setMCritica(e.target.checked)} className="w-4 h-4" />
                Máquina crítica (si se rompe, frena la producción)
              </label>
              <div>
                <label className="text-xs text-slate-500">Notas (opcional)</label>
                <input value={mNotas} onChange={(e) => setMNotas(e.target.value)} className="border border-slate-300 rounded-md px-2 py-1.5 text-sm w-full mt-1" />
              </div>
            </div>
            <div className="flex gap-2 mt-5">
              <button onClick={() => setMaqModal(null)} className="flex-1 border border-slate-300 rounded-md py-2 text-sm text-slate-600 hover:bg-slate-50">Cancelar</button>
              <button onClick={guardarMaquina} className="flex-1 bg-blue-600 text-white rounded-md py-2 text-sm font-medium hover:bg-blue-700">Guardar</button>
            </div>
          </div>
        </div>
      )}

      {/* ===================== MODAL: TAREA ===================== */}
      {tareaModal && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4" onClick={() => setTareaModal(null)}>
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md max-h-[90vh] overflow-y-auto p-6" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-semibold text-slate-800 text-lg">{tareaModal.id ? 'Editar tarea' : 'Nueva tarea'}</h3>
            <p className="text-sm text-slate-500 mb-4">{maqById[tareaModal.maquinaId]?.nombre}</p>
            <div className="space-y-3">
              <div>
                <label className="text-xs text-slate-500">Qué hay que hacer</label>
                <input value={tNombre} onChange={(e) => setTNombre(e.target.value)} placeholder="Ej: Cambio de aceite" className="border border-slate-300 rounded-md px-2 py-1.5 text-sm w-full mt-1" />
              </div>
              <div>
                <label className="text-xs text-slate-500">Cada cuánto se repite</label>
                <div className="flex gap-2 mt-1">
                  <input type="number" min={1} value={tValor} onChange={(e) => setTValor(e.target.value)} className="w-20 border border-slate-300 rounded-md px-2 py-1.5 text-sm text-center" />
                  <select value={tUnidad} onChange={(e) => setTUnidad(e.target.value)} className="flex-1 border border-slate-300 rounded-md px-2 py-1.5 text-sm">
                    <option value="dias">días</option>
                    <option value="semanas">semanas</option>
                    <option value="meses">meses</option>
                  </select>
                </div>
              </div>

              {!tareaModal.id ? (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="text-xs text-slate-500">Última vez que se hizo</label>
                    <input type="date" value={tUltima} max={today()} onChange={(e) => setTUltima(e.target.value)} className="border border-slate-300 rounded-md px-2 py-1.5 text-sm w-full mt-1" />
                  </div>
                  <div>
                    <label className="text-xs text-slate-500">Si no se sabe: primera vez</label>
                    <input type="date" value={tInicio} onChange={(e) => setTInicio(e.target.value)} disabled={!!tUltima} className="border border-slate-300 rounded-md px-2 py-1.5 text-sm w-full mt-1 disabled:bg-slate-100 disabled:text-slate-400" />
                  </div>
                  <p className="col-span-2 text-[11px] text-slate-400 -mt-1">
                    Si cargás la última vez, el próximo vencimiento se calcula solo. Si no se sabe, poné cuándo querés que toque la primera.
                  </p>
                </div>
              ) : (
                <p className="text-[11px] text-slate-400">
                  Próximo vencimiento actual: <strong>{shortDate(tareaById[tareaModal.id]?.proximo)}</strong>. Para moverlo usá "Reprogramar".
                </p>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-slate-500">Cuánto tarda (minutos, opcional)</label>
                  <input type="number" min={1} value={tDuracion} onChange={(e) => setTDuracion(e.target.value)} className="border border-slate-300 rounded-md px-2 py-1.5 text-sm w-full mt-1" />
                </div>
                <div>
                  <label className="text-xs text-slate-500">Quién lo hace</label>
                  <select value={tResponsable} onChange={(e) => setTResponsable(e.target.value)} className="border border-slate-300 rounded-md px-2 py-1.5 text-sm w-full mt-1">
                    <option value="interno">Personal propio</option>
                    <option value="externo">Proveedor externo</option>
                  </select>
                </div>
              </div>
              <label className="flex items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" checked={tParada} onChange={(e) => setTParada(e.target.checked)} className="w-4 h-4" />
                Hay que parar la máquina para hacerlo
              </label>
              <div>
                <label className="text-xs text-slate-500">Instrucciones o aclaraciones (opcional)</label>
                <textarea value={tInstrucciones} onChange={(e) => setTInstrucciones(e.target.value)} rows={2} className="border border-slate-300 rounded-md px-2 py-1.5 text-sm w-full mt-1" />
              </div>

              <div className="border border-slate-200 rounded-lg p-3 bg-slate-50">
                <p className="text-xs font-semibold text-slate-600 mb-2">Insumos que necesita (avisa si hay stock)</p>
                {tInsumos.length > 0 && (
                  <div className="space-y-1.5 mb-2">
                    {tInsumos.map((x, idx) => {
                      const it = insById[x.insumo_id]
                      return (
                        <div key={x.insumo_id} className="flex items-center gap-2 text-sm">
                          <span className="flex-1 text-slate-700 truncate">{it?.nombre}</span>
                          <input type="number" value={x.cantidad} onChange={(e) => setTInsumos((p) => p.map((y, j) => (j === idx ? { ...y, cantidad: e.target.value } : y)))} className="w-16 text-center rounded-md border border-slate-300 py-0.5 text-sm" />
                          <span className="text-xs text-slate-400 w-8">{it?.unidad_medida}</span>
                          <button onClick={() => setTInsumos((p) => p.filter((_, j) => j !== idx))} className="text-slate-400 hover:text-rose-600 text-xs">✕</button>
                        </div>
                      )
                    })}
                  </div>
                )}
                <input value={tInsSearch} onChange={(e) => setTInsSearch(e.target.value)} placeholder="Buscar insumo para agregar..." className="border border-slate-300 rounded-md px-2 py-1.5 text-sm w-full bg-white" />
                {insFiltrados.length > 0 && (
                  <div className="mt-1 bg-white border border-slate-200 rounded-md max-h-40 overflow-y-auto">
                    {insFiltrados.map((i) => (
                      <div key={i.id} onClick={() => { setTInsumos((p) => [...p, { insumo_id: i.id, cantidad: '1' }]); setTInsSearch('') }}
                        className="px-3 py-1.5 text-sm hover:bg-slate-100 cursor-pointer flex justify-between gap-2">
                        <span>{i.nombre}</span>
                        {i.codigo && <span className="text-xs text-slate-400">{i.codigo}</span>}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
            <div className="flex gap-2 mt-5">
              <button onClick={() => setTareaModal(null)} className="flex-1 border border-slate-300 rounded-md py-2 text-sm text-slate-600 hover:bg-slate-50">Cancelar</button>
              <button onClick={guardarTarea} className="flex-1 bg-blue-600 text-white rounded-md py-2 text-sm font-medium hover:bg-blue-700">Guardar</button>
            </div>
          </div>
        </div>
      )}

      {/* ===================== MODAL: REPROGRAMAR ===================== */}
      {reprog && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4" onClick={() => setReprog(null)}>
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-6" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-semibold text-slate-800 text-lg">Reprogramar</h3>
            <p className="text-sm text-slate-500 mb-4">{maqById[reprog.maquina_id]?.nombre} — {reprog.nombre}</p>
            <label className="text-xs text-slate-500">Nueva fecha de vencimiento</label>
            <input type="date" value={reprogFecha} onChange={(e) => setReprogFecha(e.target.value)} className="border border-slate-300 rounded-md px-2 py-1.5 text-sm w-full mt-1" />
            <p className="text-[11px] text-slate-400 mt-2">Cuando se marque como hecho, el siguiente vencimiento vuelve a calcularse desde esa fecha.</p>
            <div className="flex gap-2 mt-5">
              <button onClick={() => setReprog(null)} className="flex-1 border border-slate-300 rounded-md py-2 text-sm text-slate-600 hover:bg-slate-50">Cancelar</button>
              <button onClick={guardarReprog} className="flex-1 bg-blue-600 text-white rounded-md py-2 text-sm font-medium hover:bg-blue-700">Guardar</button>
            </div>
          </div>
        </div>
      )}
    </main>
  )
}

// ---------------------------------------------------------------------------
// Hojas TPM (RG-20) y Tour de terreno (RG-19): se editan acá y se imprimen cada mes
// ---------------------------------------------------------------------------

const MESES = ['', 'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre']
const DIAS_CORTO = ['lun.', 'mar.', 'mié.', 'jue.', 'vie.', 'sáb.', 'dom.']
const DIAS_LARGO = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo']
const TURNOS: { id: string; label: string }[] = [
  { id: 'TM', label: 'TM (mañana)' },
  { id: 'TT', label: 'TT (tarde)' },
  { id: 'TN', label: 'TN (noche)' },
]
const FREC_LABEL: Record<string, string> = {
  diaria: 'Todos los días',
  semanal: 'Una vez por semana',
  quincenal: 'Dos veces por mes',
  mensual: 'Una vez por mes',
  horas: 'Por horas de marcha (sin fecha fija)',
  meses: 'Por meses del año (hoja anual)',
}
const GRUPOS_5M = ['Mano de obra', 'Máquina', 'Materia prima', 'Método', 'Medio Ambiente']

function esc(s: any) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
}
// Lo que está entre [[ ]] sale en rojo (pendiente de completar)
function conRojo(t: string) {
  const partes = String(t ?? '').split('[[')
  let out = esc(partes[0])
  for (let i = 1; i < partes.length; i++) {
    const idx = partes[i].indexOf(']]')
    if (idx === -1) {
      out += esc(partes[i])
    } else {
      out += '<span class="pend">' + esc(partes[i].slice(0, idx)) + '</span>' + esc(partes[i].slice(idx + 2))
    }
  }
  return out
}
function tieneRojo(t: string) {
  return /\[\[[^\]]*\]\]/.test(String(t ?? ''))
}
function listaNum(s: string, min: number, max: number): number[] | null {
  const n = String(s || '')
    .split(/[\s,;]+/)
    .map((x) => parseInt(x, 10))
    .filter((x) => !isNaN(x) && x >= min && x <= max)
  return n.length ? Array.from(new Set(n)).sort((a, b) => a - b) : null
}
function mesActualPorDefecto() {
  // Si ya estamos a fin de mes, sugiere el mes que viene
  const d = new Date()
  if (d.getDate() >= 22) d.setMonth(d.getMonth() + 1, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}
function cuandoSeAbre(it: any) {
  if (it.frec === 'semanal') return DIAS_LARGO[it.dia_semana ?? 3] + 's'
  if (it.frec === 'quincenal' || it.frec === 'mensual') {
    const d = it.dias_mes && it.dias_mes.length ? it.dias_mes : it.frec === 'quincenal' ? [1, 15] : [15]
    return 'día ' + d.join(' y ')
  }
  if (it.frec === 'meses') return it.meses && it.meses.length ? it.meses.map((m: number) => MESES[m].slice(0, 3)).join(' y ') : '—'
  if (it.frec === 'horas') return 'sin fecha fija'
  return 'todos los días'
}

// ---------------------------------------------------------------------------
// Armado de la hoja impresa (mismo formato que las planillas de Excel)
// ---------------------------------------------------------------------------
const CSS_IMPRESION = `
@page{size:A4 landscape;margin:7mm}
*{box-sizing:border-box}
body{font-family:"Times New Roman",Times,"Liberation Serif",serif;font-size:7.5pt;color:#000;margin:0}
.page{page-break-after:always;border:1.4pt solid #000;padding:4mm 4mm 3mm 4mm;height:196mm;position:relative}
.page:last-child{page-break-after:auto}
table{border-collapse:collapse;table-layout:fixed}
.hdr{width:100%}
.hdr td{border:.7pt solid #000;height:15mm;text-align:center;vertical-align:middle}
.hdr td.logo{width:62mm;font-weight:bold;font-size:11pt}
.hdr img{height:12mm}
.hdr td.ttl{font-size:13pt}
.sector{text-align:center;margin:2mm 0 1.5mm;font-size:8pt}
.g{width:calc(100% - 11mm)}
.g th,.g td{border:.6pt solid #000;padding:.6mm 1mm;font-size:7.3pt;vertical-align:middle}
.g th{font-weight:bold;text-align:left}
.g td.c{text-align:center}
.g td.k{background:#000}
.g td.h{background:#e4e4e4;border-style:dotted}
.g td.d{padding:0}
.g tr td{height:7.4mm}
.tr tr td{height:5.1mm}
th.dh{position:relative;height:17mm;padding:0;border:none;border-left:.6pt solid #000;border-bottom:.6pt solid #000;overflow:visible}
.dg{position:absolute;left:0;bottom:0;width:100%;height:100%}
.dg span{position:absolute;left:35%;bottom:.8mm;transform-origin:0 100%;transform:rotate(-58deg);white-space:nowrap;font-size:6.2pt;font-weight:bold}
.dia{text-align:center!important;font-weight:bold}
tr.sp td{border:none!important;height:2.2mm!important;padding:0}
.pend{color:#d00;font-weight:bold;border-bottom:1px dashed #d00}
.ref{display:flex;align-items:center;gap:4mm;border:.7pt solid #000;padding:2mm 4mm;font-size:7pt;position:absolute;left:4mm;right:4mm;bottom:3mm}
.ref .rl{width:62mm;font-style:italic;font-size:6.5pt}
.ref .sym{display:flex;align-items:center;gap:1.5mm;margin-left:6mm}
.bx{display:inline-flex;width:6mm;height:8mm;border:.7pt solid #000;align-items:center;justify-content:center;font-size:8pt}
.bx.ci{border-radius:50%;width:6mm;height:6mm;border:.9pt solid #000}
.tt{margin-left:auto}
.box td{height:9mm!important}
`

function armarHtmlImpresion(opts: {
  hojas: any[]
  items: any[]
  feriados: string[]
  anio: number
  mes: number
  turnos: string[]
  logoUrl: string
}) {
  const { hojas, items, feriados, anio, mes, logoUrl } = opts
  const turnos = opts.turnos.length ? opts.turnos : ['TM']
  const nd = new Date(anio, mes, 0).getDate()
  const fer = new Set<number>()
  feriados.forEach((f) => {
    const [y, m, d] = f.split('-').map(Number)
    if (y === anio && m === mes) fer.add(d)
  })
  const wd = (d: number) => (new Date(anio, mes - 1, d).getDay() + 6) % 7 // 0 = lunes
  const hab = (d: number): number | null => {
    if (d > nd) d = nd
    while (d <= nd && (wd(d) >= 5 || fer.has(d))) d++
    return d <= nd ? d : null
  }
  const abiertos = (it: any): Set<number> | null => {
    const s = new Set<number>()
    if (it.frec === 'horas') return null
    if (it.frec === 'diaria') {
      for (let d = 1; d <= nd; d++) s.add(d)
      return s
    }
    if (it.frec === 'semanal') {
      const w = it.dia_semana ?? 3
      for (let d = 1; d <= nd; d++) {
        if (wd(d) === w) {
          const h = hab(d)
          if (h) s.add(h)
        }
      }
      return s
    }
    const base = it.frec === 'quincenal' ? [1, 15] : [15]
    const dias: number[] = it.dias_mes && it.dias_mes.length ? it.dias_mes : base
    dias.forEach((d) => {
      const h = hab(d)
      if (h) s.add(h)
    })
    return s
  }

  const cabecera = (titulo: string, sector: string) =>
    `<table class="hdr"><tr><td class="logo"><img src="${esc(logoUrl)}" onerror="this.style.display='none';this.parentNode.appendChild(document.createTextNode('CARRETELES RAFAELA'))"></td><td class="ttl">${esc(titulo)}</td></tr></table>` +
    `<div class="sector"><b>SECTOR:</b> <u>${esc(sector)}</u></div>`

  const diasHead = () => {
    let h = ''
    for (let d = 1; d <= nd; d++) h += `<th class="dh"><div class="dg"><span>${DIAS_CORTO[wd(d)]} ${d}</span></div></th>`
    return h
  }
  const leyenda = () =>
    `<div class="ref"><div class="rl">Si la fecha prevista recae en día inhábil (sábado, domingo o feriado), se considerará automáticamente prorrogada al primer día hábil inmediato siguiente</div>` +
    `<div><u>REFERENCIAS:</u></div><div class="sym"><b class="bx">✓</b> = sin anomalía</div><div class="sym"><b class="bx">x</b> = anomalía<br>identificada</div><div class="sym"><b class="bx ci">x</b> = anomalía<br>reparada</div>` +
    `<div class="tt">TM = turno mañana<br>TT = turno tarde<br>TN = turno noche</div></div>`

  const paginaTpmDias = (h: any, its: any[], sector: string) => {
    let o = `<div class="page">${cabecera('TPM Checklist', sector)}`
    o += '<table class="g"><colgroup><col style="width:6mm"><col style="width:64mm"><col style="width:20mm"><col style="width:7mm"><col style="width:23mm">' + '<col>'.repeat(nd) + '</colgroup>'
    o += `<tr><th rowspan="2" style="vertical-align:bottom">#</th><th rowspan="2" style="vertical-align:bottom">Actividad</th><th rowspan="2" style="vertical-align:bottom">Frecuencia</th><th rowspan="2"></th><th rowspan="2" style="vertical-align:bottom">Responsable</th><th colspan="${nd}" class="dia">Día · ${MESES[mes]} ${anio}</th></tr><tr>${diasHead()}</tr>`
    let n = 0
    its.forEach((it) => {
      if (it.linea_antes && n > 0) o += `<tr class="sp"><td colspan="${5 + nd}"></td></tr>`
      n++
      const ab = abiertos(it)
      const celdas = () => {
        let c = ''
        for (let d = 1; d <= nd; d++) c += ab === null ? '<td class="d h"></td>' : ab.has(d) ? '<td class="d"></td>' : '<td class="d k"></td>'
        return c
      }
      if (it.por_turno) {
        const k = turnos.length
        turnos.forEach((t, i) => {
          if (i === 0)
            o += `<tr><td class="c" rowspan="${k}">${n}</td><td rowspan="${k}">${conRojo(it.texto)}</td><td rowspan="${k}">${esc(it.frecuencia_txt)}</td><td class="c">${t}</td><td rowspan="${k}">${esc(it.responsable)}</td>${celdas()}</tr>`
          else o += `<tr><td class="c">${t}</td>${celdas()}</tr>`
        })
      } else {
        o += `<tr><td class="c">${n}</td><td>${conRojo(it.texto)}</td><td>${esc(it.frecuencia_txt)}</td><td class="c">-</td><td>${esc(it.responsable)}</td>${celdas()}</tr>`
      }
    })
    o += '</table>' + leyenda() + '</div>'
    return o
  }

  const paginaTpmAnual = (h: any, its: any[], sector: string) => {
    let o = `<div class="page">${cabecera('TPM Checklist', sector)}`
    o += '<table class="g"><colgroup><col style="width:6mm"><col style="width:72mm"><col style="width:22mm"><col style="width:7mm"><col style="width:26mm">' + '<col>'.repeat(12) + '</colgroup>'
    o += `<tr><th rowspan="2" style="vertical-align:bottom">#</th><th rowspan="2" style="vertical-align:bottom">Actividad</th><th rowspan="2" style="vertical-align:bottom">Frecuencia</th><th rowspan="2"></th><th rowspan="2" style="vertical-align:bottom">Responsable</th><th colspan="12" class="dia">Mes · ${anio}</th></tr><tr>`
    for (let m = 1; m <= 12; m++) o += `<th class="dia" style="height:6mm">${MESES[m].slice(0, 3).toUpperCase()}</th>`
    o += '</tr>'
    its.forEach((it, i) => {
      const ms: number[] = it.meses || []
      o += `<tr style="height:20mm"><td class="c">${i + 1}</td><td>${conRojo(it.texto)}</td><td>${esc(it.frecuencia_txt)}</td><td class="c">-</td><td>${esc(it.responsable)}</td>`
      for (let m = 1; m <= 12; m++)
        o += ms.includes(m) ? '<td class="d" style="font-size:5pt;vertical-align:top;padding:.5mm">FECHA:<br><br><br>FIRMA:</td>' : '<td class="d k"></td>'
      o += '</tr>'
    })
    o += '</table>' + leyenda() + '</div>'
    return o
  }

  const paginaTour = (h: any, its: any[], sector: string) => {
    // agrupa por "M" respetando el orden
    const grupos: { nombre: string; items: any[] }[] = []
    its.forEach((it) => {
      const g = it.grupo || ''
      let last = grupos[grupos.length - 1]
      if (!last || last.nombre !== g) {
        last = { nombre: g, items: [] }
        grupos.push(last)
      }
      last.items.push(it)
    })
    let o = `<div class="page">${cabecera('Tour de terreno', sector)}`
    o += '<table class="g tr"><colgroup><col style="width:6mm"><col style="width:26mm"><col style="width:86mm">' + '<col>'.repeat(nd) + '</colgroup>'
    o += `<tr><th rowspan="2" style="vertical-align:bottom">#</th><th rowspan="2" style="vertical-align:bottom">M</th><th rowspan="2" style="vertical-align:bottom">Concepto</th><th colspan="${nd}" class="dia">Día · ${MESES[mes]} ${anio}</th></tr><tr>${diasHead()}</tr>`
    const vacias = '<td class="d"></td>'.repeat(nd)
    grupos.forEach((g, gi) => {
      g.items.forEach((it, i) => {
        if (i === 0)
          o += `<tr><td class="c" rowspan="${g.items.length}">${gi + 1}</td><td rowspan="${g.items.length}">${esc(g.nombre)}</td><td>${gi + 1}.${i + 1} ${conRojo(it.texto)}</td>${vacias}</tr>`
        else o += `<tr><td>${gi + 1}.${i + 1} ${conRojo(it.texto)}</td>${vacias}</tr>`
      })
    })
    o += '</table>'
    o += '<table class="g box" style="margin-top:3mm"><colgroup><col style="width:26mm"><col style="width:105mm"><col></colgroup><tr><th>M</th><th>Problema identificado</th><th>Acción</th></tr>' + '<tr><td></td><td></td><td></td></tr>'.repeat(3) + '</table></div>'
    return o
  }

  let body = ''
  hojas.forEach((h) => {
    const its = items.filter((x) => x.hoja_id === h.id).sort((a, b) => a.orden - b.orden)
    const variantes: (string | null)[] = h.puestos && h.puestos.length ? h.puestos : [null]
    variantes.forEach((p) => {
      const sector = p ? `${h.sector_label} · ${p}` : h.sector_label
      if (h.tipo === 'tour') body += paginaTour(h, its, sector)
      else if (h.modo === 'meses') body += paginaTpmAnual(h, its, sector)
      else body += paginaTpmDias(h, its, sector)
    })
  })
  return `<!doctype html><html><head><meta charset="utf-8"><title>Hojas ${MESES[mes]} ${anio}</title><style>${CSS_IMPRESION}</style></head><body>${body}</body></html>`
}

function imprimirHtml(html: string) {
  const f = document.createElement('iframe')
  f.style.position = 'fixed'
  f.style.right = '0'
  f.style.bottom = '0'
  f.style.width = '0'
  f.style.height = '0'
  f.style.border = '0'
  document.body.appendChild(f)
  const w = f.contentWindow
  if (!w) return
  w.document.open()
  w.document.write(html)
  w.document.close()
  setTimeout(() => {
    w.focus()
    w.print()
    setTimeout(() => {
      try {
        document.body.removeChild(f)
      } catch {}
    }, 60000)
  }, 800)
}

// ---------------------------------------------------------------------------
// Panel
// ---------------------------------------------------------------------------
function HojasPanel({ canEdit }: { canEdit: boolean }) {
  const [loading, setLoading] = useState(true)
  const [setupError, setSetupError] = useState<string | null>(null)
  const [hojas, setHojas] = useState<any[]>([])
  const [items, setItems] = useState<any[]>([])
  const [feriados, setFeriados] = useState<any[]>([])
  const [sel, setSel] = useState<string | null>(null)

  // impresión
  const [mesSel, setMesSel] = useState(mesActualPorDefecto())
  const [turnosSel, setTurnosSel] = useState<Record<string, boolean>>({ TM: true, TT: false, TN: false })
  const [hojasSel, setHojasSel] = useState<Record<string, boolean>>({})
  const [hojasInit, setHojasInit] = useState(false)

  // modal renglón
  const [itModal, setItModal] = useState<{ id: string | null } | null>(null)
  const [iTexto, setITexto] = useState('')
  const [iFrecTxt, setIFrecTxt] = useState('')
  const [iFrec, setIFrec] = useState('diaria')
  const [iDiaSem, setIDiaSem] = useState(3)
  const [iDiasMes, setIDiasMes] = useState('')
  const [iMeses, setIMeses] = useState('')
  const [iResp, setIResp] = useState('')
  const [iTurno, setITurno] = useState(false)
  const [iLinea, setILinea] = useState(false)
  const [iGrupo, setIGrupo] = useState('')

  // modal hoja
  const [hModal, setHModal] = useState<{ id: string | null } | null>(null)
  const [hTipo, setHTipo] = useState('tpm')
  const [hNombre, setHNombre] = useState('')
  const [hLabel, setHLabel] = useState('')
  const [hModo, setHModo] = useState('dias')
  const [hPuestos, setHPuestos] = useState('')

  // feriados
  const [fFecha, setFFecha] = useState('')
  const [fNombre, setFNombre] = useState('')
  const [saving, setSaving] = useState(false)

  async function cargar() {
    const [h, i, f] = await Promise.all([
      supabase.from('mant_hojas').select('*').order('orden'),
      supabase.from('mant_hoja_items').select('*').order('orden'),
      supabase.from('mant_feriados').select('*').order('fecha'),
    ])
    if (h.error || i.error || f.error) {
      setSetupError((h.error || i.error || f.error)!.message)
      setLoading(false)
      return
    }
    setSetupError(null)
    setHojas(h.data || [])
    setItems(i.data || [])
    setFeriados(f.data || [])
    setLoading(false)
  }
  useEffect(() => {
    cargar()
  }, [])

  // por defecto: todas las hojas activas marcadas para imprimir
  useEffect(() => {
    if (!hojasInit && hojas.length) {
      const o: Record<string, boolean> = {}
      hojas.forEach((h) => (o[h.id] = !!h.activa))
      setHojasSel(o)
      setHojasInit(true)
    }
    if (!sel && hojas.length) setSel(hojas[0].id)
  }, [hojas, hojasInit, sel])

  const hojaSel = hojas.find((h) => h.id === sel) || null
  const itemsHoja = useMemo(
    () => items.filter((x) => x.hoja_id === sel).sort((a, b) => a.orden - b.orden),
    [items, sel]
  )
  const pendientesDe = (hojaId: string) => items.filter((x) => x.hoja_id === hojaId && tieneRojo(x.texto)).length
  const totalPendientes = items.filter((x) => tieneRojo(x.texto)).length

  const paginasAImprimir = hojas
    .filter((h) => hojasSel[h.id])
    .reduce((acc, h) => acc + (h.puestos && h.puestos.length ? h.puestos.length : 1), 0)

  function imprimir() {
    const [y, m] = mesSel.split('-').map(Number)
    if (!y || !m) {
      alert('Elegí el mes que querés imprimir.')
      return
    }
    const elegidas = hojas.filter((h) => hojasSel[h.id])
    if (!elegidas.length) {
      alert('Marcá al menos una hoja para imprimir.')
      return
    }
    const turnos = TURNOS.filter((t) => turnosSel[t.id]).map((t) => t.id)
    const html = armarHtmlImpresion({
      hojas: elegidas,
      items,
      feriados: feriados.map((f) => f.fecha),
      anio: y,
      mes: m,
      turnos,
      logoUrl: window.location.origin + '/logo-carreteles.png',
    })
    imprimirHtml(html)
  }

  // ---------- renglones ----------
  function abrirItem(it: any | null) {
    setItModal({ id: it ? it.id : null })
    setITexto(it?.texto || '')
    setIFrecTxt(it?.frecuencia_txt || '')
    setIFrec(it?.frec || 'diaria')
    setIDiaSem(it?.dia_semana ?? 3)
    setIDiasMes(it?.dias_mes ? it.dias_mes.join(', ') : '')
    setIMeses(it?.meses ? it.meses.join(', ') : '')
    setIResp(it?.responsable || (hojaSel?.tipo === 'tour' ? 'Encargado de producción' : 'Operario'))
    setITurno(!!it?.por_turno)
    setILinea(!!it?.linea_antes)
    setIGrupo(it?.grupo || '')
  }
  async function guardarItem() {
    if (!hojaSel || !itModal) return
    if (!iTexto.trim()) {
      alert('Escribí el texto del renglón.')
      return
    }
    setSaving(true)
    const esTour = hojaSel.tipo === 'tour'
    const payload: any = {
      texto: iTexto.trim(),
      grupo: esTour ? iGrupo.trim() || null : null,
      frecuencia_txt: esTour ? null : iFrecTxt.trim() || null,
      frec: esTour ? 'diaria' : iFrec,
      dia_semana: !esTour && iFrec === 'semanal' ? iDiaSem : null,
      dias_mes: !esTour && (iFrec === 'mensual' || iFrec === 'quincenal') ? listaNum(iDiasMes, 1, 31) : null,
      meses: !esTour && iFrec === 'meses' ? listaNum(iMeses, 1, 12) : null,
      responsable: iResp.trim() || null,
      por_turno: esTour ? false : iTurno,
      linea_antes: esTour ? false : iLinea,
    }
    let error: any = null
    if (itModal.id) {
      const r = await supabase.from('mant_hoja_items').update(payload).eq('id', itModal.id)
      error = r.error
    } else {
      const max = itemsHoja.reduce((a, x) => Math.max(a, x.orden), 0)
      const r = await supabase.from('mant_hoja_items').insert({ ...payload, hoja_id: hojaSel.id, orden: max + 1 })
      error = r.error
    }
    setSaving(false)
    if (error) {
      alert('No se pudo guardar: ' + error.message)
      return
    }
    setItModal(null)
    cargar()
  }
  async function borrarItem(it: any) {
    if (!confirm('¿Borrar este renglón de la hoja?')) return
    const { error } = await supabase.from('mant_hoja_items').delete().eq('id', it.id)
    if (error) alert('No se pudo borrar: ' + error.message)
    cargar()
  }
  async function mover(it: any, dir: -1 | 1) {
    const idx = itemsHoja.findIndex((x) => x.id === it.id)
    const otro = itemsHoja[idx + dir]
    if (!otro) return
    const a = await supabase.from('mant_hoja_items').update({ orden: otro.orden }).eq('id', it.id)
    const b = await supabase.from('mant_hoja_items').update({ orden: it.orden }).eq('id', otro.id)
    if (a.error || b.error) alert('No se pudo mover el renglón.')
    cargar()
  }

  // ---------- hojas ----------
  function abrirHoja(h: any | null) {
    setHModal({ id: h ? h.id : null })
    setHTipo(h?.tipo || 'tpm')
    setHNombre(h?.nombre || '')
    setHLabel(h?.sector_label || 'METALÚRGICA, ')
    setHModo(h?.modo || 'dias')
    setHPuestos(h?.puestos ? h.puestos.join(', ') : '')
  }
  async function guardarHoja() {
    if (!hModal) return
    if (!hNombre.trim() || !hLabel.trim()) {
      alert('Completá el nombre y el sector que sale impreso.')
      return
    }
    setSaving(true)
    const puestos = hPuestos
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean)
    const payload: any = {
      nombre: hNombre.trim(),
      sector_label: hLabel.trim(),
      modo: hTipo === 'tpm' ? hModo : 'dias',
      puestos: puestos.length ? puestos : null,
    }
    let error: any = null
    if (hModal.id) {
      const r = await supabase.from('mant_hojas').update(payload).eq('id', hModal.id)
      error = r.error
    } else {
      const max = hojas.reduce((a, x) => Math.max(a, x.orden), 0)
      const r = await supabase
        .from('mant_hojas')
        .insert({ ...payload, tipo: hTipo, orden: max + 1 })
        .select()
        .single()
      error = r.error
      if (!error && r.data) {
        setSel(r.data.id)
        setHojasSel((p) => ({ ...p, [r.data.id]: true }))
      }
    }
    setSaving(false)
    if (error) {
      alert('No se pudo guardar: ' + error.message)
      return
    }
    setHModal(null)
    cargar()
  }
  async function borrarHoja(h: any) {
    if (!confirm('¿Borrar la hoja "' + h.nombre + '" con todos sus renglones? No se puede deshacer.')) return
    const { error } = await supabase.from('mant_hojas').delete().eq('id', h.id)
    if (error) alert('No se pudo borrar: ' + error.message)
    setSel(null)
    cargar()
  }

  // ---------- feriados ----------
  async function agregarFeriado() {
    if (!fFecha) return
    const { error } = await supabase.from('mant_feriados').upsert({ fecha: fFecha, nombre: fNombre.trim() || null })
    if (error) alert('No se pudo guardar: ' + error.message)
    setFFecha('')
    setFNombre('')
    cargar()
  }
  async function borrarFeriado(f: string) {
    const { error } = await supabase.from('mant_feriados').delete().eq('fecha', f)
    if (error) alert('No se pudo borrar: ' + error.message)
    cargar()
  }

  if (loading) return <p className="text-sm text-slate-400">Cargando hojas...</p>
  if (setupError)
    return (
      <div className="bg-amber-50 border border-amber-200 text-amber-800 text-sm rounded-lg p-4">
        <p className="font-medium mb-1">Falta crear las tablas de las hojas.</p>
        <p>
          Corré el archivo <b>mantenimiento_hojas.sql</b> una sola vez en el SQL Editor de Supabase y recargá esta página.
        </p>
        <p className="text-xs mt-2 text-amber-600">Detalle técnico: {setupError}</p>
      </div>
    )

  const tpm = hojas.filter((h) => h.tipo === 'tpm')
  const tour = hojas.filter((h) => h.tipo === 'tour')
  const esTourSel = hojaSel?.tipo === 'tour'

  const listaHojas = (titulo: string, lista: any[]) => (
    <div className="mb-3">
      <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1">{titulo}</p>
      {lista.map((h) => {
        const pend = pendientesDe(h.id)
        return (
          <button
            key={h.id}
            onClick={() => setSel(h.id)}
            className={`w-full text-left px-3 py-2 rounded-md text-sm mb-1 border ${
              sel === h.id ? 'bg-slate-800 text-white border-slate-800' : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
            }`}
          >
            <span className="block">{h.nombre}</span>
            {pend > 0 && <span className={`text-xs ${sel === h.id ? 'text-rose-200' : 'text-rose-600'}`}>{pend} por completar</span>}
          </button>
        )
      })}
    </div>
  )

  return (
    <div>
      {/* ---------- Imprimir ---------- */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 mb-6">
        <h2 className="text-base font-semibold text-slate-800 mb-1">Imprimir las hojas del mes</h2>
        <p className="text-xs text-slate-500 mb-3">
          Elegí el mes, los turnos y las hojas. Sale en A4 apaisado, con los días reales del mes, y los casilleros negros son los días en que no corresponde hacer la tarea.
        </p>
        <div className="grid md:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs text-slate-500 mb-1">Mes</label>
            <input type="month" value={mesSel} onChange={(e) => setMesSel(e.target.value)} className="border border-slate-300 rounded-md px-2 py-1.5 text-sm w-full" />
            <p className="text-xs text-slate-500 mt-3 mb-1">Turnos que se imprimen</p>
            {TURNOS.map((t) => (
              <label key={t.id} className="flex items-center gap-2 text-sm text-slate-700 mb-0.5">
                <input type="checkbox" checked={!!turnosSel[t.id]} onChange={(e) => setTurnosSel((p) => ({ ...p, [t.id]: e.target.checked }))} />
                {t.label}
              </label>
            ))}
            <p className="text-xs text-slate-400 mt-1">Solo afecta a las tareas que se hacen cada turno. Si no marcás ninguno sale TM.</p>
          </div>
          <div className="md:col-span-2">
            <div className="flex items-center justify-between mb-1">
              <p className="text-xs text-slate-500">Hojas</p>
              <div className="text-xs space-x-3">
                <button className="text-blue-600 hover:underline" onClick={() => setHojasSel(Object.fromEntries(hojas.map((h) => [h.id, true])))}>
                  Marcar todas
                </button>
                <button className="text-blue-600 hover:underline" onClick={() => setHojasSel({})}>
                  Ninguna
                </button>
              </div>
            </div>
            <div className="grid sm:grid-cols-2 gap-x-4">
              {[
                ['TPM (operario)', tpm],
                ['Tour de terreno (encargado)', tour],
              ].map(([tit, lista]: any) => (
                <div key={tit} className="mb-2">
                  <p className="text-xs font-semibold text-slate-500 mb-1">{tit}</p>
                  {lista.map((h: any) => (
                    <label key={h.id} className="flex items-center gap-2 text-sm text-slate-700 mb-0.5">
                      <input type="checkbox" checked={!!hojasSel[h.id]} onChange={(e) => setHojasSel((p) => ({ ...p, [h.id]: e.target.checked }))} />
                      {h.nombre}
                      {h.puestos && h.puestos.length > 1 && <span className="text-xs text-slate-400">({h.puestos.length} hojas)</span>}
                    </label>
                  ))}
                </div>
              ))}
            </div>
          </div>
        </div>
        <div className="mt-3 flex items-center gap-3">
          <button onClick={imprimir} className="bg-slate-800 text-white text-sm px-4 py-2 rounded-md hover:bg-slate-700">
            Imprimir {paginasAImprimir} {paginasAImprimir === 1 ? 'hoja' : 'hojas'}
          </button>
          <span className="text-xs text-slate-400">Se abre la ventana de impresión. Elegí orientación horizontal si no viene sola.</span>
        </div>
      </div>

      {totalPendientes > 0 && (
        <div className="mb-4 bg-rose-50 border border-rose-200 text-rose-700 text-xs rounded-md px-3 py-2">
          Hay {totalPendientes} {totalPendientes === 1 ? 'dato' : 'datos'} por completar. Salen en rojo; editá el renglón y borrá los corchetes cuando lo tengas.
        </div>
      )}

      {/* ---------- Editor de hojas ---------- */}
      <div className="grid md:grid-cols-[240px_1fr] gap-6">
        <div>
          {listaHojas('TPM', tpm)}
          {listaHojas('Tour de terreno', tour)}
          {canEdit && (
            <button onClick={() => abrirHoja(null)} className="w-full text-sm border border-dashed border-slate-300 text-slate-500 rounded-md py-2 hover:bg-slate-50">
              + Nueva hoja
            </button>
          )}

          <div className="mt-6">
            <p className="text-xs font-semibold text-slate-500 uppercase tracking-wide mb-1">Feriados</p>
            <p className="text-xs text-slate-400 mb-2">Si la tarea cae en feriado, se corre al siguiente día hábil.</p>
            {feriados.map((f) => (
              <div key={f.fecha} className="flex items-center justify-between text-xs text-slate-600 py-0.5">
                <span>
                  {f.fecha.split('-').reverse().join('/')} {f.nombre ? '· ' + f.nombre : ''}
                </span>
                {canEdit && (
                  <button onClick={() => borrarFeriado(f.fecha)} className="text-rose-500 hover:underline">
                    quitar
                  </button>
                )}
              </div>
            ))}
            {canEdit && (
              <div className="mt-2 space-y-1">
                <input type="date" value={fFecha} onChange={(e) => setFFecha(e.target.value)} className="border border-slate-300 rounded-md px-2 py-1 text-xs w-full" />
                <input value={fNombre} onChange={(e) => setFNombre(e.target.value)} placeholder="Nombre (opcional)" className="border border-slate-300 rounded-md px-2 py-1 text-xs w-full" />
                <button onClick={agregarFeriado} className="text-xs border border-slate-300 rounded-md px-2 py-1 hover:bg-slate-50 w-full">
                  Agregar feriado
                </button>
              </div>
            )}
          </div>
        </div>

        <div>
          {!hojaSel ? (
            <p className="text-sm text-slate-400">Elegí una hoja para ver y editar sus renglones.</p>
          ) : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-2 mb-3">
                <div>
                  <h3 className="text-lg font-semibold text-slate-800">
                    {esTourSel ? 'Tour de terreno · ' : 'TPM · '}
                    {hojaSel.nombre}
                  </h3>
                  <p className="text-xs text-slate-500">
                    Sale impreso como: {hojaSel.sector_label}
                    {hojaSel.puestos && hojaSel.puestos.length ? ' · ' + hojaSel.puestos.join(' / ') : ''}
                  </p>
                </div>
                {canEdit && (
                  <div className="flex gap-2">
                    <button onClick={() => abrirHoja(hojaSel)} className="text-xs border border-slate-300 text-slate-600 px-3 py-1.5 rounded-md hover:bg-slate-50">
                      Editar hoja
                    </button>
                    <button onClick={() => borrarHoja(hojaSel)} className="text-xs border border-rose-200 text-rose-600 px-3 py-1.5 rounded-md hover:bg-rose-50">
                      Borrar hoja
                    </button>
                    <button onClick={() => abrirItem(null)} className="text-xs bg-slate-800 text-white px-3 py-1.5 rounded-md hover:bg-slate-700">
                      + Renglón
                    </button>
                  </div>
                )}
              </div>

              <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
                <table className="w-full text-sm">
                  <thead className="bg-slate-50 text-xs text-slate-500">
                    <tr>
                      <th className="text-left px-3 py-2 w-8">#</th>
                      {esTourSel && <th className="text-left px-3 py-2 w-32">M</th>}
                      <th className="text-left px-3 py-2">{esTourSel ? 'Concepto' : 'Actividad'}</th>
                      {!esTourSel && <th className="text-left px-3 py-2 w-40">Frecuencia</th>}
                      {!esTourSel && <th className="text-left px-3 py-2 w-36">Cuándo se abre</th>}
                      {!esTourSel && <th className="text-left px-3 py-2 w-32">Responsable</th>}
                      {canEdit && <th className="px-3 py-2 w-28"></th>}
                    </tr>
                  </thead>
                  <tbody>
                    {itemsHoja.length === 0 && (
                      <tr>
                        <td colSpan={7} className="px-3 py-6 text-center text-slate-400 text-sm">
                          Esta hoja no tiene renglones todavía.
                        </td>
                      </tr>
                    )}
                    {itemsHoja.map((it, idx) => (
                      <tr key={it.id} className="border-t border-slate-100 align-top">
                        <td className="px-3 py-2 text-slate-400">{idx + 1}</td>
                        {esTourSel && <td className="px-3 py-2 text-slate-500 text-xs">{it.grupo}</td>}
                        <td className="px-3 py-2 text-slate-700">
                          {String(it.texto)
                            .split(/(\[\[[^\]]*\]\])/)
                            .map((p: string, k: number) =>
                              p.startsWith('[[') ? (
                                <span key={k} className="text-rose-600 font-semibold underline decoration-dashed">
                                  {p.slice(2, -2)}
                                </span>
                              ) : (
                                <span key={k}>{p}</span>
                              )
                            )}
                          {it.por_turno && <span className="ml-2 text-xs bg-slate-100 text-slate-500 rounded px-1.5 py-0.5">por turno</span>}
                        </td>
                        {!esTourSel && <td className="px-3 py-2 text-slate-600 text-xs">{it.frecuencia_txt || FREC_LABEL[it.frec]}</td>}
                        {!esTourSel && <td className="px-3 py-2 text-slate-500 text-xs">{cuandoSeAbre(it)}</td>}
                        {!esTourSel && <td className="px-3 py-2 text-slate-500 text-xs">{it.responsable}</td>}
                        {canEdit && (
                          <td className="px-3 py-2 text-right whitespace-nowrap">
                            <button onClick={() => mover(it, -1)} disabled={idx === 0} className="px-1.5 text-slate-400 hover:text-slate-700 disabled:opacity-20" aria-label="Subir">
                              ▲
                            </button>
                            <button onClick={() => mover(it, 1)} disabled={idx === itemsHoja.length - 1} className="px-1.5 text-slate-400 hover:text-slate-700 disabled:opacity-20" aria-label="Bajar">
                              ▼
                            </button>
                            <button onClick={() => abrirItem(it)} className="text-xs text-blue-600 hover:underline ml-1">
                              Editar
                            </button>
                            <button onClick={() => borrarItem(it)} className="text-xs text-rose-500 hover:underline ml-2">
                              Borrar
                            </button>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
        </div>
      </div>

      {/* ---------- Modal renglón ---------- */}
      {itModal && hojaSel && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-lg max-h-[90vh] overflow-y-auto p-5">
            <h3 className="text-base font-semibold text-slate-800 mb-3">{itModal.id ? 'Editar renglón' : 'Nuevo renglón'}</h3>
            <label className="block text-xs text-slate-500 mb-1">{esTourSel ? 'Concepto' : 'Actividad'}</label>
            <textarea value={iTexto} onChange={(e) => setITexto(e.target.value)} rows={3} className="border border-slate-300 rounded-md px-2 py-1.5 text-sm w-full" />
            <p className="text-xs text-slate-400 mb-3">{'Lo que escribas entre [[ y ]] sale en rojo en la hoja, para marcar lo que falta completar. Para sacar el rojo, borrá los corchetes.'}</p>

            {esTourSel ? (
              <>
                <label className="block text-xs text-slate-500 mb-1">Grupo (la M)</label>
                <input value={iGrupo} onChange={(e) => setIGrupo(e.target.value)} list="grupos5m" className="border border-slate-300 rounded-md px-2 py-1.5 text-sm w-full mb-3" />
                <datalist id="grupos5m">
                  {GRUPOS_5M.map((g) => (
                    <option key={g} value={g} />
                  ))}
                </datalist>
                <p className="text-xs text-slate-400 mb-3">Los renglones con el mismo grupo, uno debajo del otro, salen agrupados en la misma M.</p>
              </>
            ) : (
              <>
                <label className="block text-xs text-slate-500 mb-1">Frecuencia (lo que sale impreso)</label>
                <input value={iFrecTxt} onChange={(e) => setIFrecTxt(e.target.value)} placeholder="Ej: Diario, al arranque" className="border border-slate-300 rounded-md px-2 py-1.5 text-sm w-full mb-3" />

                <label className="block text-xs text-slate-500 mb-1">Cuándo se abre el casillero</label>
                <select value={iFrec} onChange={(e) => setIFrec(e.target.value)} className="border border-slate-300 rounded-md px-2 py-1.5 text-sm w-full mb-3">
                  {Object.keys(FREC_LABEL)
                    .filter((k) => (hojaSel.modo === 'meses' ? k === 'meses' : k !== 'meses'))
                    .map((k) => (
                      <option key={k} value={k}>
                        {FREC_LABEL[k]}
                      </option>
                    ))}
                </select>
                {iFrec === 'semanal' && (
                  <>
                    <label className="block text-xs text-slate-500 mb-1">Día de la semana</label>
                    <select value={iDiaSem} onChange={(e) => setIDiaSem(Number(e.target.value))} className="border border-slate-300 rounded-md px-2 py-1.5 text-sm w-full mb-3">
                      {DIAS_LARGO.map((d, i) => (
                        <option key={d} value={i}>
                          {d}
                        </option>
                      ))}
                    </select>
                  </>
                )}
                {(iFrec === 'mensual' || iFrec === 'quincenal') && (
                  <>
                    <label className="block text-xs text-slate-500 mb-1">Día(s) del mes</label>
                    <input value={iDiasMes} onChange={(e) => setIDiasMes(e.target.value)} placeholder={iFrec === 'quincenal' ? '1, 15' : '15'} className="border border-slate-300 rounded-md px-2 py-1.5 text-sm w-full mb-1" />
                    <p className="text-xs text-slate-400 mb-3">Si cae sábado, domingo o feriado, se corre al siguiente día hábil.</p>
                  </>
                )}
                {iFrec === 'meses' && (
                  <>
                    <label className="block text-xs text-slate-500 mb-1">Meses del año (números)</label>
                    <input value={iMeses} onChange={(e) => setIMeses(e.target.value)} placeholder="1, 7" className="border border-slate-300 rounded-md px-2 py-1.5 text-sm w-full mb-3" />
                  </>
                )}

                <label className="block text-xs text-slate-500 mb-1">Responsable</label>
                <input value={iResp} onChange={(e) => setIResp(e.target.value)} list="resps" className="border border-slate-300 rounded-md px-2 py-1.5 text-sm w-full mb-3" />
                <datalist id="resps">
                  <option value="Operario" />
                  <option value="Encargado de producción" />
                </datalist>

                <label className="flex items-center gap-2 text-sm text-slate-700 mb-1">
                  <input type="checkbox" checked={iTurno} onChange={(e) => setITurno(e.target.checked)} />
                  Se hace en cada turno (una fila por turno elegido al imprimir)
                </label>
                <label className="flex items-center gap-2 text-sm text-slate-700 mb-3">
                  <input type="checkbox" checked={iLinea} onChange={(e) => setILinea(e.target.checked)} />
                  Dejar un espacio en blanco antes de este renglón
                </label>
              </>
            )}

            <div className="flex justify-end gap-2 mt-2">
              <button onClick={() => setItModal(null)} className="text-sm border border-slate-300 text-slate-600 px-4 py-1.5 rounded-md hover:bg-slate-50">
                Cancelar
              </button>
              <button onClick={guardarItem} disabled={saving} className="text-sm bg-slate-800 text-white px-4 py-1.5 rounded-md hover:bg-slate-700 disabled:opacity-50">
                {saving ? 'Guardando...' : 'Guardar'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ---------- Modal hoja ---------- */}
      {hModal && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-md p-5">
            <h3 className="text-base font-semibold text-slate-800 mb-3">{hModal.id ? 'Editar hoja' : 'Nueva hoja'}</h3>
            {!hModal.id && (
              <>
                <label className="block text-xs text-slate-500 mb-1">Tipo</label>
                <select value={hTipo} onChange={(e) => setHTipo(e.target.value)} className="border border-slate-300 rounded-md px-2 py-1.5 text-sm w-full mb-3">
                  <option value="tpm">TPM (lo hace el operario)</option>
                  <option value="tour">Tour de terreno (lo hace el encargado)</option>
                </select>
              </>
            )}
            <label className="block text-xs text-slate-500 mb-1">Nombre corto</label>
            <input value={hNombre} onChange={(e) => setHNombre(e.target.value)} placeholder="Ej: Cabina de pintura" className="border border-slate-300 rounded-md px-2 py-1.5 text-sm w-full mb-3" />
            <label className="block text-xs text-slate-500 mb-1">SECTOR que sale impreso</label>
            <input value={hLabel} onChange={(e) => setHLabel(e.target.value)} className="border border-slate-300 rounded-md px-2 py-1.5 text-sm w-full mb-3" />
            {(hModal.id ? hojaSel?.tipo === 'tpm' : hTipo === 'tpm') && (
              <>
                <label className="block text-xs text-slate-500 mb-1">Formato</label>
                <select value={hModo} onChange={(e) => setHModo(e.target.value)} className="border border-slate-300 rounded-md px-2 py-1.5 text-sm w-full mb-3">
                  <option value="dias">Por días del mes</option>
                  <option value="meses">Anual (columnas ENE a DIC con fecha y firma)</option>
                </select>
              </>
            )}
            <label className="block text-xs text-slate-500 mb-1">Puestos (opcional)</label>
            <input value={hPuestos} onChange={(e) => setHPuestos(e.target.value)} placeholder="Ej: Puesto 1, Puesto 2" className="border border-slate-300 rounded-md px-2 py-1.5 text-sm w-full mb-1" />
            <p className="text-xs text-slate-400 mb-3">Si lo completás, se imprime una hoja por cada puesto con el mismo contenido.</p>
            <div className="flex justify-end gap-2">
              <button onClick={() => setHModal(null)} className="text-sm border border-slate-300 text-slate-600 px-4 py-1.5 rounded-md hover:bg-slate-50">
                Cancelar
              </button>
              <button onClick={guardarHoja} disabled={saving} className="text-sm bg-slate-800 text-white px-4 py-1.5 rounded-md hover:bg-slate-700 disabled:opacity-50">
                {saving ? 'Guardando...' : 'Guardar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
