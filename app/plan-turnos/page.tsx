'use client'
import { useEffect, useState } from 'react'
import { createClient } from '@supabase/supabase-js'
import { useAuth } from '../components/AuthGate'

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
)

function today() {
  return new Date().toISOString().split('T')[0]
}

function formatDateShort(iso: string) {
  const [y, m, d] = iso.split('-')
  return `${d}/${m}`
}

function formatHoursMinutes(hoursDecimal: number) {
  const totalMinutes = Math.round(hoursDecimal * 60)
  const h = Math.floor(totalMinutes / 60)
  const m = totalMinutes % 60
  if (h === 0) return `${m}min`
  if (m === 0) return `${h}hs`
  return `${h}hs ${m}min`
}

function clienteLabel(clientName: string | null | undefined) {
  return !clientName || clientName === 'Troya' ? 'Troya (stock propio)' : `Cliente: ${clientName}`
}

function isLaserSectorName(name: string) {
  const n = name.toLowerCase()
  return n.includes('láser') || n.includes('laser')
}

// --- Integración con el sistema Servicios (schema "servicios", misma base) ---
// Cada servicio se programa y se completa SOLO acá: al asignarlo pasa a
// "En proceso" en Servicios, y al cargar el Real se completan solas las
// iniciales del operario en Seguimiento (corte, plegado o soldadura).
type Etapa = 'corte' | 'plegado' | 'soldadura'

function etapaDeSector(name: string): Etapa | null {
  const n = name.toLowerCase()
  if (n.includes('láser') || n.includes('laser')) return 'corte'
  if (n.includes('pleg')) return 'plegado'
  if (n.includes('sold')) return 'soldadura'
  return null
}

const TIPOS_POR_ETAPA: Record<Etapa, string[]> = {
  corte: ['Corte Laser', 'Corte + Plegado', 'Corte + Plegado + Soldadura'],
  plegado: ['Corte + Plegado', 'Plegado', 'Corte + Plegado + Soldadura'],
  soldadura: ['Corte + Plegado + Soldadura'],
}
const CAMPO_OPERARIO: Record<Etapa, 'operario_corto' | 'operario_plego' | 'operario_soldo'> = {
  corte: 'operario_corto',
  plegado: 'operario_plego',
  soldadura: 'operario_soldo',
}
const NOMBRE_ETAPA: Record<Etapa, string> = { corte: 'corte', plegado: 'plegado', soldadura: 'soldadura' }

// Iniciales como se usan en Seguimiento: MAURO CARDOZO -> MC
function inicialesDe(nombre: string | null | undefined) {
  return (nombre || '')
    .split(/\s+/)
    .filter((p) => /^[A-Za-zÁÉÍÓÚÑáéíóúñ]/.test(p))
    .slice(0, 2)
    .map((p) => p[0].toUpperCase())
    .join('')
}

type LaserServiceEntry = {
  cliente: string
  minutos: string
  cantidad: string
  renglonId?: string
  codigo?: string
  detalle?: string
  // Doble control del encargado al asignar (igual que en Seguimiento al pasar a En proceso)
  pideTrayectoria?: boolean
  pidePlano?: boolean
  tieneTrayectoria?: boolean
  tienePlano?: boolean
  // Corte láser: el encargado elige si suma puesta a punto (carga/descarga de chapa, parámetros).
  // Sin elegir por defecto: 'no' = solo tiempo de corte, 'si' = corte + puestaMin.
  puesta?: 'no' | 'si'
  puestaMin?: string
}

// Formato de minutos con coma: 5,5 min
function fmtMin(m: number) {
  return (Math.round(m * 10) / 10).toLocaleString('es-AR', { maximumFractionDigits: 1 })
}
function minutosCorte(e: LaserServiceEntry) {
  const m = parseFloat(e.minutos || '0')
  return m > 0 ? m : 0
}
function minutosPuesta(e: LaserServiceEntry) {
  if (e.puesta !== 'si') return 0
  const m = parseFloat(e.puestaMin || '0')
  return m > 0 ? m : 0
}
function minutosTotales(e: LaserServiceEntry) {
  return minutosCorte(e) + minutosPuesta(e)
}

function usaCorteTipo(t: string) { return TIPOS_POR_ETAPA.corte.includes(t) }
function usaPlegadoTipo(t: string) { return TIPOS_POR_ETAPA.plegado.includes(t) }

type ServicioAProgramar = {
  renglonId: string
  codigo: string
  cliente: string
  material: string
  tipoServicio: string
  minutos: number | null
  estadoCorte: 'cortado' | 'programado' | 'sin_programar' | 'no_lleva'
  pendienteDesde: string | null // dd/mm de la última vez que se programó y no se hizo
  programadoHoy: boolean
  // Igual que el "verde" de Seguimiento: solo se programa lo que tiene impreso
  // lo que necesita (trayectoria si lleva corte, plano si lleva plegado)
  listo: boolean
  falta: string
  estado: string
}

async function cargarServiciosAProgramar(etapa: Etapa, planDate: string): Promise<ServicioAProgramar[]> {
  // Renglones A Programar (Aprobado) o En proceso que llevan esta etapa y
  // todavía no la tienen completa (sin iniciales del operario).
  const { data, error } = await supabase
    .schema('servicios')
    .from('renglones')
    .select('id, estado, tipo_servicio, segundos_programa, cant_piezas, trayectoria_impresa, plano_impreso, operario_corto, operario_plego, operario_soldo, servicios(codigo, factu_cliente_ocasional_nombre, clientes(razon_social)), materiales(nombre)')
    .in('estado', ['Aprobado', 'En proceso'])
    .in('tipo_servicio', TIPOS_POR_ETAPA[etapa])
  if (error) throw new Error(error.message)
  const filas = ((data || []) as any[]).filter((f) => !f[CAMPO_OPERARIO[etapa]])

  // Tareas de Plan de turnos ya vinculadas a esos renglones
  const tareasPorRenglon: Record<string, any[]> = {}
  if (filas.length > 0) {
    const { data: tareas } = await supabase
      .from('service_tasks')
      .select('servicio_renglon_id, etapa, plan_date, actual_quantity')
      .in('servicio_renglon_id', filas.map((f) => f.id))
    ;(tareas || []).forEach((t: any) => {
      if (!t.servicio_renglon_id) return
      ;(tareasPorRenglon[t.servicio_renglon_id] ||= []).push(t)
    })
  }

  return filas
    // "En proceso" solo si entró por Plan de turnos (tiene alguna tarea vinculada):
    // así aparece lo que quedó sin hacer o lo que falta plegar/soldar, pero no lo que
    // se mandó a producción por fuera de Troya.
    // Excepción para Plegado: también entra lo En proceso que nunca pasó por Turnos
    // (lo que se mandó a producción antes de usar Turnos y quedó sin plegar).
    .filter((f) => f.estado === 'Aprobado' || etapa === 'plegado' || (tareasPorRenglon[f.id] || []).length > 0)
    .map((f): ServicioAProgramar => {
      const nidos = Number(f.cant_piezas) > 0 ? Number(f.cant_piezas) : 1
      const seg = f.segundos_programa == null ? null : Number(f.segundos_programa)
      const tareas = tareasPorRenglon[f.id] || []
      const deEstaEtapa = tareas.filter((t) => t.etapa === etapa)
      const noHechasAntes = deEstaEtapa
        .filter((t) => t.plan_date < planDate && !(Number(t.actual_quantity) >= 1))
        .map((t) => t.plan_date)
        .sort()
      let estadoCorte: ServicioAProgramar['estadoCorte'] = 'no_lleva'
      if (TIPOS_POR_ETAPA.corte.includes(f.tipo_servicio)) {
        if (f.operario_corto) estadoCorte = 'cortado'
        else if (tareas.some((t) => t.etapa === 'corte')) estadoCorte = 'programado'
        else estadoCorte = 'sin_programar'
      }
      const faltaTray = usaCorteTipo(f.tipo_servicio) && !f.trayectoria_impresa
      const faltaPlano = usaPlegadoTipo(f.tipo_servicio) && !f.plano_impreso
      return {
        listo: !faltaTray && !faltaPlano,
        falta: [faltaTray ? 'trayectoria' : '', faltaPlano ? 'plano' : ''].filter(Boolean).join(' y '),
        estado: f.estado,
        renglonId: f.id,
        codigo: f.servicios?.codigo || '—',
        cliente: f.servicios?.clientes?.razon_social || f.servicios?.factu_cliente_ocasional_nombre || 'Sin cliente',
        material: f.materiales?.nombre || '—',
        tipoServicio: f.tipo_servicio,
        minutos: etapa === 'corte' && seg != null ? Math.round(((seg * nidos) / 60) * 10) / 10 : null,
        estadoCorte,
        pendienteDesde: noHechasAntes.length > 0 ? formatDateShort(noHechasAntes[noHechasAntes.length - 1]) : null,
        programadoHoy: deEstaEtapa.some((t) => t.plan_date === planDate),
      }
    })
    // Mismo orden que la OP impresa de Servicios: por material (espesor);
    // dentro de cada material, primero lo que quedó sin hacer y después por código
    .sort((a, b) =>
      a.material.localeCompare(b.material, 'es', { numeric: true }) ||
      (a.pendienteDesde ? 0 : 1) - (b.pendienteDesde ? 0 : 1) ||
      a.codigo.localeCompare(b.codigo, 'es', { numeric: true })
    )
}

// Al cargar el Real de una tarea vinculada: completa (o saca) las iniciales
// del operario en el renglón de Servicios.
async function sincronizarRealConServicios(tarea: any, real: number | null) {
  const etapa = tarea?.etapa as Etapa | undefined
  if (!tarea?.servicio_renglon_id || !etapa || !CAMPO_OPERARIO[etapa]) return
  const ini = inicialesDe(tarea.operators?.full_name)
  if (!ini) return
  const campo = CAMPO_OPERARIO[etapa]
  const { data, error } = await supabase
    .schema('servicios').from('renglones')
    .select('tipo_servicio, estado, operario_corto, operario_plego, operario_soldo')
    .eq('id', tarea.servicio_renglon_id).single()
  if (error) { alert('No se pudo actualizar Servicios: ' + error.message); return }
  const fila = data as any
  const actual: string = (fila?.[campo] || '').trim()
  const partes = actual ? actual.split('/').map((x: string) => x.trim()).filter(Boolean) : []
  let nuevas = partes
  if (real != null && real >= 1) {
    if (!partes.includes(ini)) nuevas = [...partes, ini]
  } else {
    nuevas = partes.filter((x: string) => x !== ini)
  }
  const valor = nuevas.length > 0 ? nuevas.join('/') : null
  const cambios: Record<string, any> = {}
  if (valor !== (actual || null)) cambios[campo] = valor

  // Estado: cuando todas las etapas que lleva el servicio tienen quién las hizo, pasa solo
  // a Terminado (ej. "Corte Laser" con el Real del corte; "Corte + Plegado" recién con los dos).
  // Si se borra un Real y vuelve a faltar una etapa, vuelve a En proceso (solo si seguía en Terminado).
  const despues = { ...fila, ...cambios }
  const etapasDelTipo = (Object.keys(TIPOS_POR_ETAPA) as Etapa[]).filter((e) =>
    TIPOS_POR_ETAPA[e].includes(fila?.tipo_servicio)
  )
  const completo = etapasDelTipo.length > 0 && etapasDelTipo.every((e) => (despues[CAMPO_OPERARIO[e]] || '').trim())
  if (completo && fila?.estado === 'En proceso') cambios.estado = 'Terminado'
  if (!completo && fila?.estado === 'Terminado') cambios.estado = 'En proceso'

  if (Object.keys(cambios).length === 0) return
  const { error: e2 } = await supabase.schema('servicios').from('renglones').update(cambios).eq('id', tarea.servicio_renglon_id)
  if (e2) alert('No se pudo actualizar Servicios: ' + e2.message)
}

const SERVICE_VALUE = '__SERVICIO__'
const FIVE_S_VALUE = '__5S__'

export default function PlanTurnosPage() {
  const { role, nivel } = useAuth()
  const canEdit = nivel === 'editar'

  const [operators, setOperators] = useState<any[]>([])
  const [newOperatorName, setNewOperatorName] = useState('')

  const [sectors, setSectors] = useState<any[]>([])
  const [orders, setOrders] = useState<any[]>([])
  const [progressRows, setProgressRows] = useState<any[]>([])

  const [planDate, setPlanDate] = useState(today())
  const [tasks, setTasks] = useState<any[]>([])
  const [serviceTasks, setServiceTasks] = useState<any[]>([])
  const [availability, setAvailability] = useState<Record<string, number>>({})

  const [fOperator, setFOperator] = useState('')
  const [fOperatorSearch, setFOperatorSearch] = useState('')
  const [showOperatorList, setShowOperatorList] = useState(false)
  const [fAvailableHours, setFAvailableHours] = useState('')
  const [fSector, setFSector] = useState('')
  const [fOrder, setFOrder] = useState('') // puede ser un id de OP, o SERVICE_VALUE / FIVE_S_VALUE
  const [fComponent, setFComponent] = useState('')
  const [fQuantity, setFQuantity] = useState('')

  const [fServiceHours, setFServiceHours] = useState('')
  const [fServiceQty, setFServiceQty] = useState('')
  const [fServiceNotes, setFServiceNotes] = useState('')

  // Servicios en Láser: se cargan de a varios (cliente + minutos + cantidad objetivo) antes de asignar todos juntos
  const [laserServiceCliente, setLaserServiceCliente] = useState('')
  const [laserServiceMinutos, setLaserServiceMinutos] = useState('')
  const [laserServiceCantidad, setLaserServiceCantidad] = useState('1')
  const [laserServiceEntries, setLaserServiceEntries] = useState<LaserServiceEntry[]>([])
  // Servicios aprobados (A Programar) que vienen del sistema Servicios
  const [serviciosAProgramar, setServiciosAProgramar] = useState<ServicioAProgramar[] | null>(null)
  const [errorServicios, setErrorServicios] = useState<string | null>(null)
  const [editingServiceTarget, setEditingServiceTarget] = useState<string | null>(null)

  // --- Desglose Láser: nidos disponibles para la OP/sector elegidos ---
  const [laserLoteInfo, setLaserLoteInfo] = useState<{
    loteId: string
    nidos: { id: string; numero: number; espesorMm: number; material: string | null; corte: number; carga: number }[]
    assignedNidoIds: Set<string>
    // Nidos programados un día anterior que nunca se hicieron: se pueden volver a programar (se mueve la misma tarea)
    pendientes: Record<string, { taskId: string; planDate: string }>
  } | null>(null)
  const [selectedNidoId, setSelectedNidoId] = useState('')

  const [clockTask, setClockTask] = useState<any | null>(null)
  const [clockStart, setClockStart] = useState('')
  const [clockEnd, setClockEnd] = useState('')
  const [clockResult, setClockResult] = useState<{ type: 'ok' | 'more' | 'less'; diffPerUnit: number; newMinutes: number } | null>(null)

  const [editingTarget, setEditingTarget] = useState<string | null>(null)
  const [reschedulingTask, setReschedulingTask] = useState<any | null>(null)
  const [rescheduleDate, setRescheduleDate] = useState('')
  const [rescheduleOperatorId, setRescheduleOperatorId] = useState('')

  const [loading, setLoading] = useState(true)

  async function fetchStatic() {
    const { data: opsData } = await supabase.from('operators').select('*').eq('active', true).order('full_name')
    setOperators(opsData || [])
    const { data: sectorsData } = await supabase.from('sectors').select('*').order('sequence_no')
    setSectors(sectorsData || [])
    const { data: ordersData } = await supabase
      .from('orders').select('id, order_number, product_id, lot_quantity, client_name, products(name)').in('status', ['pending', 'in_progress'])
    setOrders(ordersData || [])

    const orderIds = (ordersData || []).map((o: any) => o.id)
    if (orderIds.length > 0) {
      const { data: progressRaw } = await supabase.from('order_progress_detail').select('*').in('order_id', orderIds)
      // Orden de las piezas dentro del sector (columna components.orden; si todavía no existe, queda por nombre)
      const compIds = Array.from(new Set((progressRaw || []).map((r: any) => r.component_id).filter(Boolean)))
      const ordenPorComp: Record<string, number> = {}
      if (compIds.length > 0) {
        const { data: cs } = await supabase.from('components').select('id, orden').in('id', compIds as string[])
        ;(cs || []).forEach((c: any) => { ordenPorComp[c.id] = c.orden ?? 9999 })
      }
      const progressData = (progressRaw || []).map((r: any) => ({ ...r, component_orden: ordenPorComp[r.component_id] ?? 9999 }))
      setProgressRows(progressData || [])
    }
  }

  async function fetchTasksAndAvailability() {
    const { data: taskData } = await supabase
      .from('operator_daily_tasks')
      .select('*, operators(full_name), orders(order_number, client_name, products(name)), sectors(name), components(name), laser_nidos(numero, standard_time_minutes, carga_descarga_minutes, laser_espesores(espesor_mm, material))')
      .eq('plan_date', planDate)
      .order('created_at')
    setTasks(taskData || [])

    const { data: serviceData } = await supabase
      .from('service_tasks')
      .select('*, operators(full_name), sectors(name)')
      .eq('plan_date', planDate)
      .order('created_at')
    setServiceTasks(serviceData || [])

    const { data: availData } = await supabase
      .from('operator_daily_availability').select('*').eq('plan_date', planDate)
    const map: Record<string, number> = {}
    ;(availData || []).forEach((a: any) => { map[a.operator_id] = Number(a.hours_available) })
    setAvailability(map)
  }

  useEffect(() => {
    setLoading(true)
    fetchStatic().then(() => fetchTasksAndAvailability()).then(() => setLoading(false))
  }, [])

  useEffect(() => { fetchTasksAndAvailability() }, [planDate])

  // Carga el Desglose Láser (si existe) para la OP y sector elegidos en el formulario
  useEffect(() => {
    async function loadLaserInfo() {
      setLaserLoteInfo(null)
      setSelectedNidoId('')

      if (!fSector || !fOrder || fOrder === SERVICE_VALUE || fOrder === FIVE_S_VALUE) return
      const sector = sectors.find((s) => s.id === fSector)
      if (!sector || !isLaserSectorName(sector.name)) return
      const order = orders.find((o) => o.id === fOrder)
      if (!order) return

      const { data: lote } = await supabase
        .from('laser_lotes').select('id').eq('product_id', order.product_id).eq('lote_qty', order.lot_quantity).maybeSingle()
      if (!lote) return

      const { data: espesores } = await supabase.from('laser_espesores').select('*').eq('laser_lote_id', lote.id)
      const espIds = (espesores || []).map((e: any) => e.id)
      if (espIds.length === 0) return

      const { data: nidosData } = await supabase.from('laser_nidos').select('*').in('laser_espesor_id', espIds)
      const nidos = (nidosData || []).map((n: any) => {
        const esp = (espesores || []).find((e: any) => e.id === n.laser_espesor_id)
        return {
          id: n.id, numero: n.numero, espesorMm: esp ? Number(esp.espesor_mm) : 0,
          material: esp?.material || null,
          corte: Number(n.standard_time_minutes), carga: Number(n.carga_descarga_minutes || 0),
        }
      }).sort((a: any, b: any) => a.espesorMm - b.espesorMm || a.numero - b.numero)
      if (nidos.length === 0) return

      const { data: assignedTasks } = await supabase
        .from('operator_daily_tasks').select('id, laser_nido_id, plan_date, actual_quantity').eq('order_id', order.id).not('laser_nido_id', 'is', null)
      const pendientes: Record<string, { taskId: string; planDate: string }> = {}
      const assignedNidoIds = new Set<string>()
      ;(assignedTasks || []).forEach((t: any) => {
        const sinHacer = (t.actual_quantity == null || Number(t.actual_quantity) === 0) && t.plan_date < planDate
        if (sinHacer && !pendientes[t.laser_nido_id]) pendientes[t.laser_nido_id] = { taskId: t.id, planDate: t.plan_date }
        else assignedNidoIds.add(t.laser_nido_id)
      })
      // Si el nido tiene otra tarea que sí está vigente (hecha o de hoy en adelante), no es pendiente
      Object.keys(pendientes).forEach((id) => { if (assignedNidoIds.has(id)) delete pendientes[id] })

      setLaserLoteInfo({ loteId: lote.id, nidos, assignedNidoIds, pendientes })
    }
    loadLaserInfo()
  }, [fSector, fOrder, sectors, orders, planDate])

  async function addOperator() {
    if (!newOperatorName.trim()) return
    const { error } = await supabase.from('operators').insert({ full_name: newOperatorName.trim(), active: true })
    if (error) { alert('Error al agregar operario: ' + error.message); return }
    setNewOperatorName('')
    fetchStatic()
  }

  async function deactivateOperator(id: string) {
    if (!confirm('¿Dar de baja este operario?')) return
    await supabase.from('operators').update({ active: false }).eq('id', id)
    fetchStatic()
  }

  function selectOperator(op: any) {
    setFOperator(op.id); setFOperatorSearch(op.full_name); setShowOperatorList(false)
    setFAvailableHours(availability[op.id] != null ? String(availability[op.id]) : '')
  }

  async function saveAvailability() {
    if (!fOperator || !fAvailableHours) return
    const hrs = parseFloat(fAvailableHours)
    if (isNaN(hrs) || hrs <= 0) return
    await supabase.from('operator_daily_availability')
      .upsert({ operator_id: fOperator, plan_date: planDate, hours_available: hrs }, { onConflict: 'operator_id,plan_date' })
    fetchTasksAndAvailability()
  }

  const filteredOperators = fOperatorSearch.length > 0
    ? operators.filter((o) => o.full_name.toLowerCase().includes(fOperatorSearch.toLowerCase()))
    : operators

  const isService = fOrder === SERVICE_VALUE
  const isFiveS = fOrder === FIVE_S_VALUE
  const isSpecial = isService || isFiveS
  const isLaserNidoFlow = !isSpecial && !!laserLoteInfo
  const currentSectorObj = sectors.find((s) => s.id === fSector)
  const etapaSector: Etapa | null = currentSectorObj ? etapaDeSector(currentSectorObj.name) : null
  // Servicios en Láser, Plegado o Soldadura: se cargan de a varios y se vinculan con el sistema Servicios
  const isLaserService = isService && !!etapaSector
  const esCorte = etapaSector === 'corte'

  // La lista depende del sector (etapa) y del día que se está programando
  useEffect(() => { setServiciosAProgramar(null); setErrorServicios(null) }, [etapaSector, planDate])
  useEffect(() => {
    if (!isLaserService || !etapaSector || serviciosAProgramar !== null) return
    let cancelado = false
    cargarServiciosAProgramar(etapaSector, planDate)
      .then((l) => { if (!cancelado) { setServiciosAProgramar(l); setErrorServicios(null) } })
      .catch((e) => { if (!cancelado) { setServiciosAProgramar([]); setErrorServicios(e.message || 'No se pudieron leer los servicios') } })
    return () => { cancelado = true }
  }, [isLaserService, etapaSector, planDate, serviciosAProgramar])

  function agregarServicioDelSistema(sv: ServicioAProgramar) {
    // Ya programado este mismo día: no se puede cargar dos veces (en otro día sí)
    if (sv.programadoHoy) return
    setLaserServiceEntries((prev) => prev.some((e) => e.renglonId === sv.renglonId) ? prev : [...prev, {
      cliente: `${sv.codigo} · ${sv.cliente}`,
      minutos: sv.minutos != null ? String(sv.minutos) : '',
      cantidad: '1',
      renglonId: sv.renglonId,
      codigo: sv.codigo,
      detalle: sv.material,
      // Corte: trayectoria (y plano si después se pliega). Plegado/soldadura: plano.
      pideTrayectoria: esCorte && usaCorteTipo(sv.tipoServicio),
      pidePlano: usaPlegadoTipo(sv.tipoServicio),
      tieneTrayectoria: false,
      tienePlano: false,
    }])
  }

  function agregarGrupo(material: string) {
    ;(serviciosAProgramar || [])
      .filter((sv) => sv.listo && sv.material === material && !sv.programadoHoy)
      .forEach((sv) => agregarServicioDelSistema(sv))
  }

  // Una sola casilla por servicio: confirma todo lo que ese servicio necesita impreso
  function tildarImpresos(index: number, valor: boolean) {
    setLaserServiceEntries((prev) => prev.map((e, i) => (i === index
      ? { ...e, tieneTrayectoria: e.pideTrayectoria ? valor : e.tieneTrayectoria, tienePlano: e.pidePlano ? valor : e.tienePlano }
      : e)))
  }

  function cambiarPuesta(index: number, cambios: Partial<LaserServiceEntry>) {
    setLaserServiceEntries((prev) => prev.map((e, i) => (i === index ? { ...e, ...cambios } : e)))
  }

  // Completar jornada en cascada: llena las horas libres del operario respetando el orden
  // (primero lo que no se hizo, después espesores completos) y suma puesta a punto
  // solo cuando cambia el espesor.
  const [puestaCascada, setPuestaCascada] = useState('')
  function completarJornada() {
    if (!fOperator || availableForSelected == null) {
      alert('Elegí el operario y cargá sus horas disponibles antes de completar la jornada.')
      return
    }
    if (puestaCascada === '' || !(parseFloat(puestaCascada) >= 0)) {
      alert('Completá los minutos de puesta a punto por cambio de espesor (poné 0 si no querés sumar).')
      return
    }
    const pap = parseFloat(puestaCascada)
    let libres = (availableForSelected - hoursSoFar) * 60 - laserServiceEntries.reduce((a, e) => a + minutosTotales(e), 0)
    const ya = new Set(laserServiceEntries.map((e) => e.renglonId))
    const candidatos = (serviciosAProgramar || []).filter((sv) => sv.listo && !sv.programadoHoy && !ya.has(sv.renglonId) && sv.minutos != null)
    // Orden: lo que no se hizo antes; después seguir con el espesor del último agregado; después el resto en el orden de la lista
    const ultimoMaterial = laserServiceEntries.length > 0 ? laserServiceEntries[laserServiceEntries.length - 1].detalle : undefined
    const ordenMateriales = Array.from(new Set([...(ultimoMaterial ? [ultimoMaterial] : []), ...candidatos.map((sv) => sv.material)]))
    const ordenados = [
      ...candidatos.filter((sv) => sv.pendienteDesde),
      ...ordenMateriales.flatMap((m) => candidatos.filter((sv) => !sv.pendienteDesde && sv.material === m)),
    ]
    const nuevas: LaserServiceEntry[] = []
    let materialAnterior = ultimoMaterial
    for (const sv of ordenados) {
      const cambia = sv.material !== materialAnterior
      const total = (sv.minutos || 0) + (cambia ? pap : 0)
      if (total > libres) break
      libres -= total
      nuevas.push({
        cliente: `${sv.codigo} · ${sv.cliente}`,
        minutos: String(sv.minutos),
        cantidad: '1',
        renglonId: sv.renglonId,
        codigo: sv.codigo,
        detalle: sv.material,
        pideTrayectoria: usaCorteTipo(sv.tipoServicio),
        pidePlano: usaPlegadoTipo(sv.tipoServicio),
        tieneTrayectoria: false,
        tienePlano: false,
        puesta: cambia && pap > 0 ? 'si' : 'no',
        puestaMin: cambia && pap > 0 ? String(pap) : '',
      })
      materialAnterior = sv.material
    }
    if (nuevas.length === 0) { alert('No entra ningún servicio más en las horas libres de este operario.'); return }
    setLaserServiceEntries((prev) => [...prev, ...nuevas])
  }

  function cambiarMinutosEntrada(index: number, valor: string) {
    setLaserServiceEntries((prev) => prev.map((e, i) => (i === index ? { ...e, minutos: valor } : e)))
  }

  const ordersForSector = fSector
    ? orders.filter((o) => progressRows.some((r) => r.order_id === o.id && r.sector_id === fSector && r.quantity_completed < r.quantity_required))
    : []

  const rowsForOrderSector = (fSector && fOrder && !isSpecial)
    ? progressRows.filter((r) => r.order_id === fOrder && r.sector_id === fSector).sort((a: any, b: any) => (a.component_orden ?? 9999) - (b.component_orden ?? 9999) || String(a.component_name || '').localeCompare(String(b.component_name || '')))
    : []
  const needsComponent = !isLaserNidoFlow && (rowsForOrderSector.length > 1 || (rowsForOrderSector[0]?.target_type === 'component'))
  const selectedRow = needsComponent
    ? rowsForOrderSector.find((r) => r.component_id === fComponent)
    : rowsForOrderSector[0]

  const alreadyProgrammedForThisRow = selectedRow
    ? tasks
        .filter((t) => t.order_id === fOrder && t.sector_id === fSector && (t.component_id || null) === (fComponent || null))
        .reduce((sum, t) => sum + t.target_quantity, 0)
    : 0

  const pendingForSelectedRow = selectedRow
    ? Math.max(0, selectedRow.quantity_required - selectedRow.quantity_completed - alreadyProgrammedForThisRow)
    : null

  const taskHours = (() => {
    const qty = parseInt(fQuantity || '0', 10)
    if (!selectedRow || !qty || selectedRow.standard_time_minutes <= 0) return null
    return Math.round(((qty * selectedRow.standard_time_minutes) / 60) * 100) / 100
  })()

  // Nidos todavía no asignados (en NINGÚN día) para esta OP
  const availableNidos = laserLoteInfo
    ? laserLoteInfo.nidos.filter((n) => !laserLoteInfo.assignedNidoIds.has(n.id))
        .sort((a, b) => (laserLoteInfo.pendientes[a.id] ? 0 : 1) - (laserLoteInfo.pendientes[b.id] ? 0 : 1))
    : []
  const totalLoteMinutes = laserLoteInfo
    ? laserLoteInfo.nidos.reduce((s, n) => s + n.corte + n.carga, 0)
    : 0
  const selectedNido = availableNidos.find((n) => n.id === selectedNidoId) || null
  const selectedOrderForNido = orders.find((o) => o.id === fOrder)

  // Cantidad de producto que representa el nido elegido, proporcional a su peso en minutos sobre el total del lote
  function nidoQuantity(nido: { corte: number; carga: number }) {
    if (!selectedOrderForNido || totalLoteMinutes <= 0) return 0
    const nidoTotal = nido.corte + nido.carga
    return Math.round(selectedOrderForNido.lot_quantity * (nidoTotal / totalLoteMinutes))
  }

  function hoursProgrammedFor(operatorId: string) {
    const opHours = tasks.filter((t) => t.operator_id === operatorId)
      .reduce((sum, t) => sum + Number(t.hours_assigned || 0), 0)
    const svcHours = serviceTasks.filter((t) => t.operator_id === operatorId)
      .reduce((sum, t) => sum + Number(t.hours_assigned || 0), 0)
    return Math.round((opHours + svcHours) * 100) / 100
  }

  const hoursSoFar = fOperator ? hoursProgrammedFor(fOperator) : 0
  const availableForSelected = fOperator ? availability[fOperator] : undefined

  function resetForm() {
    setFSector(''); setFOrder(''); setFComponent(''); setFQuantity('')
    setFServiceHours(''); setFServiceQty(''); setFServiceNotes('')
    setLaserLoteInfo(null); setSelectedNidoId('')
    setLaserServiceEntries([]); setLaserServiceCliente(''); setLaserServiceMinutos(''); setLaserServiceCantidad('1')
  }

  function addLaserServiceEntry() {
    if (!laserServiceCliente.trim() || (esCorte && !laserServiceMinutos)) {
      alert(esCorte ? 'Completá cliente y minutos antes de agregar.' : 'Completá el cliente antes de agregar.')
      return
    }
    setLaserServiceEntries((prev) => [...prev, { cliente: laserServiceCliente.trim(), minutos: laserServiceMinutos, cantidad: laserServiceCantidad || '1' }])
    setLaserServiceCliente(''); setLaserServiceMinutos(''); setLaserServiceCantidad('1')
  }

  function removeLaserServiceEntry(index: number) {
    setLaserServiceEntries((prev) => prev.filter((_, i) => i !== index))
  }

  async function saveServiceQuantity(s: any, value: string) {
    const qty = Math.max(0, parseInt(value || '0', 10))
    if (qty === s.quantity_services) { setEditingServiceTarget(null); return }
    const { error } = await supabase.from('service_tasks').update({ quantity_services: qty }).eq('id', s.id)
    if (error) { alert('Error al editar la cantidad: ' + error.message); return }
    setEditingServiceTarget(null)
    fetchTasksAndAvailability()
  }

  async function saveServiceActual(id: string, value: string) {
    const parsed = value === '' ? null : Math.max(0, parseInt(value, 10))
    const tarea = serviceTasks.find((t) => t.id === id)
    if (tarea && (tarea.actual_quantity ?? null) === parsed) return
    const { error } = await supabase.from('service_tasks').update({ actual_quantity: parsed }).eq('id', id)
    if (error) { alert('Error al guardar el Real: ' + error.message); return }
    // Si está vinculada a Servicios, completa las iniciales del operario en Seguimiento
    await sincronizarRealConServicios(tarea, parsed)
    fetchTasksAndAvailability()
  }

  async function saveServiceNotes(id: string, value: string) {
    await supabase.from('service_tasks').update({ notes: value || null }).eq('id', id)
    fetchTasksAndAvailability()
  }

  async function handleAssign() {
    if (!fOperator || !fSector || !fOrder) {
      alert('Completá operario, sector y elegí una OP, Servicio o 5S.')
      return
    }
    if (availability[fOperator] == null) {
      alert('Primero cargá las horas disponibles de este operario para esta fecha.')
      return
    }

    if (isLaserService) {
      if (laserServiceEntries.length === 0) {
        alert('Agregá al menos un servicio (cliente + minutos) antes de asignar.')
        return
      }
      // Todas las etapas llevan minutos: la base no acepta una tarea de 0 horas
      if (laserServiceEntries.some((e) => !e.minutos || !(parseFloat(e.minutos) > 0))) {
        alert(esCorte
          ? 'Hay servicios sin minutos. Completalos antes de asignar.'
          : 'Poné cuántos minutos lleva cada servicio (columna Min) antes de asignar.')
        return
      }
      if (esCorte) {
        const sinElegir = laserServiceEntries.filter((e) => !e.puesta)
        if (sinElegir.length > 0) {
          alert('Elegí en cada servicio si va solo con tiempo de corte o con puesta a punto: ' +
            sinElegir.map((e) => e.codigo || e.cliente).join(', ') + '.')
          return
        }
        const sinMinutos = laserServiceEntries.filter((e) => e.puesta === 'si' && !(parseFloat(e.puestaMin || '0') > 0))
        if (sinMinutos.length > 0) {
          alert('Completá los minutos de puesta a punto en: ' + sinMinutos.map((e) => e.codigo || e.cliente).join(', ') + '.')
          return
        }
      }
      const sinTildar = laserServiceEntries.filter((e) =>
        e.renglonId && ((e.pideTrayectoria && !e.tieneTrayectoria) || (e.pidePlano && !e.tienePlano)))
      if (sinTildar.length > 0) {
        alert('Confirmá que tenés impreso lo que corresponde (trayectoria y/o plano) en: ' +
          sinTildar.map((e) => e.codigo).join(', ') + '.\n\nNo se programa nada que llegue a planta sin información.')
        return
      }
      // Mismo espesor al mismo tiempo: avisa si queda algo del mismo material sin programar
      if (esCorte && serviciosAProgramar) {
        const materiales = new Set(laserServiceEntries.map((e) => e.detalle).filter(Boolean))
        const quedan = serviciosAProgramar.filter((sv) =>
          sv.listo && materiales.has(sv.material) && !sv.programadoHoy &&
          !laserServiceEntries.some((e) => e.renglonId === sv.renglonId))
        if (quedan.length > 0 && !confirm(
          'Del mismo material/espesor quedan sin programar:\n' +
          quedan.map((sv) => `${sv.codigo} · ${sv.cliente} (${sv.material})`).join('\n') +
          '\n\nConviene cortarlos juntos. ¿Asignar igual sin ellos?')) return
      }
      const rows = laserServiceEntries.map((e) => ({
        operator_id: fOperator,
        plan_date: planDate,
        sector_id: fSector,
        category: 'servicio',
        // Tiempo programado = corte + puesta a punto (si el encargado la eligió)
        hours_assigned: Math.round((minutosTotales(e) / 60) * 1000) / 1000,
        quantity_services: Math.max(1, parseInt(e.cantidad || '1', 10)),
        cliente: e.cliente,
        notes: [e.detalle, minutosPuesta(e) > 0 ? `Puesta a punto ${fmtMin(minutosPuesta(e))} min` : ''].filter(Boolean).join(' · ') || null,
        ...(e.renglonId ? { servicio_renglon_id: e.renglonId, servicio_codigo: e.codigo || null, etapa: etapaSector } : {}),
      }))
      const { error } = await supabase.from('service_tasks').insert(rows)
      if (error) { alert('Error al asignar los servicios: ' + error.message); return }
      // Lo asignado pasa solo a "En proceso" en Servicios (lo que sigue en A Programar no entra hoy)
      const idsVinculados = laserServiceEntries.map((e) => e.renglonId).filter(Boolean) as string[]
      if (idsVinculados.length > 0) {
        // Lo que el encargado confirmó que tiene en la mano queda tildado en Servicios
        for (const e of laserServiceEntries) {
          if (!e.renglonId) continue
          const cambios: Record<string, boolean> = {}
          if (e.pideTrayectoria && e.tieneTrayectoria) cambios.trayectoria_impresa = true
          if (e.pidePlano && e.tienePlano) cambios.plano_impreso = true
          if (Object.keys(cambios).length > 0) {
            await supabase.schema('servicios').from('renglones').update(cambios).eq('id', e.renglonId)
          }
        }
        const { error: eEstado } = await supabase
          .schema('servicios').from('renglones')
          .update({ estado: 'En proceso' })
          .in('id', idsVinculados)
          .eq('estado', 'Aprobado')
        if (eEstado) alert('Se asignó, pero no se pudo pasar a En proceso en Servicios: ' + eEstado.message)
        setServiciosAProgramar(null)
      }
    } else if (isService || isFiveS) {
      if (!fServiceHours) {
        alert(isFiveS ? 'Completá las horas dedicadas a 5S.' : 'Completá las horas dedicadas al servicio.')
        return
      }
      const { error } = await supabase.from('service_tasks').insert({
        operator_id: fOperator,
        plan_date: planDate,
        sector_id: fSector,
        category: isFiveS ? '5s' : 'servicio',
        hours_assigned: parseFloat(fServiceHours),
        quantity_services: (!isFiveS && fServiceQty) ? parseInt(fServiceQty, 10) : null,
        notes: fServiceNotes || null,
      })
      if (error) { alert('Error al asignar: ' + error.message); return }
    } else if (isLaserNidoFlow) {
      if (!selectedNido) { alert('Elegí un nido para programar.'); return }
      const qty = nidoQuantity(selectedNido)
      const nidoStandardMinutes = qty > 0 ? (selectedNido.corte + selectedNido.carga) / qty : 0
      const pendiente = laserLoteInfo?.pendientes[selectedNido.id]
      if (pendiente) {
        // Nido que quedó sin hacer de un día anterior: se mueve esa misma tarea al día y operario elegidos (no se duplica)
        const { error: errMover } = await supabase.from('operator_daily_tasks')
          .update({ plan_date: planDate, operator_id: fOperator }).eq('id', pendiente.taskId)
        if (errMover) { alert('Error al reprogramar el nido: ' + errMover.message); return }
      } else {
      const { error } = await supabase.from('operator_daily_tasks').insert({
        operator_id: fOperator,
        plan_date: planDate,
        sector_id: fSector,
        order_id: fOrder,
        component_id: null,
        laser_nido_id: selectedNido.id,
        hours_assigned: Math.round(((selectedNido.corte + selectedNido.carga) / 60) * 100) / 100,
        target_quantity: qty,
        standard_time_minutes: nidoStandardMinutes,
        catalog_time_id: selectedRow?.catalog_time_id ?? null,
      })
      if (error) { alert('Error al asignar el nido: ' + error.message); return }
      }
    } else {
      if (!fQuantity) {
        alert('Completá la cantidad a programar.')
        return
      }
      if (needsComponent && !fComponent) {
        alert('Este sector tiene componentes — elegí cuál.')
        return
      }
      const qty = parseInt(fQuantity, 10)
      if (pendingForSelectedRow != null && qty > pendingForSelectedRow) {
        alert(`Esa OP solo tiene ${pendingForSelectedRow} unidades pendientes en este sector/componente (contando lo ya programado hoy). Si ese pendiente en 0 se debe a una tarea de otro operario que no la va a hacer, reasignale esa tarea al operario correcto en vez de crear una nueva.`)
        return
      }
      const { error } = await supabase.from('operator_daily_tasks').insert({
        operator_id: fOperator,
        plan_date: planDate,
        sector_id: fSector,
        order_id: fOrder,
        component_id: needsComponent ? fComponent : null,
        hours_assigned: taskHours ?? 0,
        target_quantity: qty,
        standard_time_minutes: selectedRow?.standard_time_minutes ?? null,
        catalog_time_id: selectedRow?.catalog_time_id ?? null,
      })
      if (error) { alert('Error al asignar la tarea: ' + error.message); return }
    }

    resetForm()
    fetchTasksAndAvailability(); fetchStatic()
  }

  async function deleteServiceTask(id: string) {
    if (!confirm('¿Eliminar este servicio asignado?')) return
    await supabase.from('service_tasks').delete().eq('id', id)
    fetchTasksAndAvailability()
  }

  async function saveActual(taskId: string, value: string) {
    const parsed = value === '' ? null : Math.max(0, parseInt(value, 10))
    const task = tasks.find((t) => t.id === taskId)
    const prevActual = task ? task.actual_quantity : null

    await supabase.from('operator_daily_tasks').update({ actual_quantity: parsed }).eq('id', taskId)

    if (task) await applyMaterialConsumption(task, prevActual, parsed)

    fetchTasksAndAvailability(); fetchStatic()
  }

  // Descuenta materia prima automáticamente al cerrar el Real de una tarea: solo los materiales cuyo
  // sector de consumo coincide con el sector de ESTA tarea puntual, y solo la diferencia (delta) contra
  // el Real anterior — así editar el Real más de una vez nunca duplica el descuento.
  async function applyMaterialConsumption(task: any, prevActual: number | null, newActual: number | null) {
    const delta = (newActual ?? 0) - (prevActual ?? 0)
    if (delta === 0) return

    const { data: orderRow } = await supabase.from('orders').select('product_id').eq('id', task.order_id).single()
    if (!orderRow) return

    const { data: mats } = await supabase
      .from('producto_materiales').select('*').eq('product_id', orderRow.product_id).eq('sector_id', task.sector_id)
    if (!mats || mats.length === 0) return

    const rows = mats.map((m: any) => ({
      material_id: m.material_id,
      tipo: delta > 0 ? 'egreso' : 'ingreso',
      cantidad: Math.abs(delta) * m.cantidad_por_unidad,
      origen: 'consumo_automatico',
      order_id: task.order_id,
      task_id: task.id,
    }))
    await supabase.from('material_movimientos').insert(rows)
  }

  async function saveNotes(taskId: string, value: string) {
    await supabase.from('operator_daily_tasks').update({ notes: value || null }).eq('id', taskId)
    fetchTasksAndAvailability()
  }

  async function deleteTask(taskId: string) {
    if (!confirm('¿Eliminar esta tarea asignada?')) return
    await supabase.from('operator_daily_tasks').delete().eq('id', taskId)
    fetchTasksAndAvailability(); fetchStatic()
  }

  // Edita la cantidad programada de una tarea ya asignada. Al bajarla (ej. de 10 a 8),
  // la diferencia queda automáticamente disponible para programar de nuevo: "lo ya programado"
  // se calcula siempre sumando el target_quantity ACTUAL de las tareas, no el original.
  // Además recalcula las horas de esa tarea, que son las que se muestran en la columna "Tiempo".
  async function saveTargetQuantity(task: any, value: string) {
    const qty = Math.max(0, parseInt(value || '0', 10))
    if (qty === task.target_quantity) { setEditingTarget(null); return }
    const newHours = task.standard_time_minutes
      ? Math.round(((qty * task.standard_time_minutes) / 60) * 100) / 100
      : task.hours_assigned
    const { error } = await supabase.from('operator_daily_tasks')
      .update({ target_quantity: qty, hours_assigned: newHours })
      .eq('id', task.id)
    if (error) { alert('Error al editar la cantidad: ' + error.message); return }
    setEditingTarget(null)
    fetchTasksAndAvailability(); fetchStatic()
  }

  // Horas ya programadas de un operario en una fecha puntual (tareas + servicios) y su disponibilidad
  // de ese día, para poder avisar si una tarea movida lo deja pasado de horas.
  async function loadDayLoad(operatorId: string, date: string) {
    const [{ data: opTasks }, { data: svcTasks }, { data: avail }] = await Promise.all([
      supabase.from('operator_daily_tasks').select('hours_assigned').eq('operator_id', operatorId).eq('plan_date', date),
      supabase.from('service_tasks').select('hours_assigned').eq('operator_id', operatorId).eq('plan_date', date),
      supabase.from('operator_daily_availability').select('hours_available').eq('operator_id', operatorId).eq('plan_date', date).maybeSingle(),
    ])
    const programadas = [...(opTasks || []), ...(svcTasks || [])].reduce((s: number, t: any) => s + Number(t.hours_assigned || 0), 0)
    return { programadas: Math.round(programadas * 100) / 100, disponibles: avail?.hours_available != null ? Number(avail.hours_available) : null }
  }

  // Reasigna una tarea YA CREADA: cambia el día, el operario, o las dos cosas, conservando cantidad,
  // tiempo estándar, nido y observaciones. Si ya tiene Real cargado, el día queda bloqueado (se perdería
  // el registro de lo que se hizo ese día) pero se puede corregir el operario.
  function openReschedule(task: any) {
    setReschedulingTask(task)
    setRescheduleDate(task.plan_date)
    setRescheduleOperatorId(task.operator_id)
  }

  async function confirmReschedule() {
    const task = reschedulingTask
    if (!task || !rescheduleDate || !rescheduleOperatorId) return
    const cambiaDia = rescheduleDate !== task.plan_date
    const cambiaOperario = rescheduleOperatorId !== task.operator_id
    if (!cambiaDia && !cambiaOperario) { setReschedulingTask(null); return }

    if (task.actual_quantity != null) {
      if (cambiaDia) {
        alert('Esta tarea ya tiene un Real cargado, no se puede mover de día porque se perdería el registro de lo que se hizo. Si hay que repetir el trabajo otro día, creá una tarea nueva.')
        return
      }
      const proceed = confirm('Esta tarea ya tiene un Real cargado a nombre del operario actual. Si la reasignás, ese Real y ese rendimiento van a pasar a figurar del nuevo operario. ¿Continuar igual?')
      if (!proceed) return
    }

    // Control de horas del operario de destino ese día
    const carga = await loadDayLoad(rescheduleOperatorId, rescheduleDate)
    const horasTarea = Number(task.hours_assigned || 0)
    if (carga.disponibles != null && carga.programadas + horasTarea > carga.disponibles) {
      const nombre = operators.find((o) => o.id === rescheduleOperatorId)?.full_name || 'Ese operario'
      const proceed = confirm(`${nombre} ya tiene ${carga.programadas} de ${carga.disponibles} hs programadas el ${rescheduleDate.split('-').reverse().join('/')}. Con esta tarea llegaría a ${Math.round((carga.programadas + horasTarea) * 100) / 100} hs. ¿Reasignar igual?`)
      if (!proceed) return
    }

    const { error } = await supabase.from('operator_daily_tasks')
      .update({ plan_date: rescheduleDate, operator_id: rescheduleOperatorId })
      .eq('id', task.id)
    if (error) { alert('Error al reasignar: ' + error.message); return }
    setReschedulingTask(null)
    fetchTasksAndAvailability(); fetchStatic()
    if (cambiaDia) alert(`Listo: la tarea pasó al ${rescheduleDate.split('-').reverse().join('/')}. Para verla, cambiá la fecha arriba.`)
  }

  function openClock(task: any) {
    setClockTask(task)
    setClockStart(task.actual_start_time ? task.actual_start_time.slice(0, 5) : '')
    setClockEnd(task.actual_end_time ? task.actual_end_time.slice(0, 5) : '')
    setClockResult(null)
  }

  function closeClock() {
    setClockTask(null)
    setClockResult(null)
  }

  async function computeClock() {
    if (!clockTask || !clockStart || !clockEnd) {
      alert('Completá hora de inicio y hora de fin.')
      return
    }
    if (clockTask.actual_quantity == null || clockTask.actual_quantity <= 0) {
      alert('Primero cargá la cantidad Real de esta tarea.')
      return
    }
    const [sh, sm] = clockStart.split(':').map(Number)
    const [eh, em] = clockEnd.split(':').map(Number)
    const startMin = sh * 60 + sm
    const endMin = eh * 60 + em
    const duration = endMin - startMin
    if (duration <= 0) {
      alert('La hora de fin debe ser posterior a la de inicio.')
      return
    }

    await supabase.from('operator_daily_tasks').update({
      actual_start_time: clockStart, actual_end_time: clockEnd,
    }).eq('id', clockTask.id)

    const perUnit = duration / clockTask.actual_quantity
    const standard = clockTask.standard_time_minutes || 0
    const diff = perUnit - standard
    const tolerance = Math.max(0.3, standard * 0.05)

    if (Math.abs(diff) <= tolerance) {
      setClockResult({ type: 'ok', diffPerUnit: 0, newMinutes: perUnit })
    } else if (diff > 0) {
      setClockResult({ type: 'more', diffPerUnit: Math.round(diff * 10) / 10, newMinutes: Math.round(perUnit * 10) / 10 })
    } else {
      setClockResult({ type: 'less', diffPerUnit: Math.round(Math.abs(diff) * 10) / 10, newMinutes: Math.round(perUnit * 10) / 10 })
    }

    fetchTasksAndAvailability()
  }

  async function confirmTimeUpdate() {
    if (!clockTask || !clockResult || !clockTask.catalog_time_id) {
      alert('No se pudo identificar el tiempo estándar a actualizar.')
      return
    }
    const oldMinutes = clockTask.standard_time_minutes
    const newMinutes = clockResult.newMinutes

    const { error: e1 } = await supabase.from('catalog_times')
      .update({ standard_time_minutes: newMinutes })
      .eq('id', clockTask.catalog_time_id)
    if (e1) { alert('Error al actualizar el tiempo: ' + e1.message); return }

    await supabase.from('standard_time_updates').insert({
      catalog_time_id: clockTask.catalog_time_id,
      task_id: clockTask.id,
      operator_id: clockTask.operator_id,
      old_minutes: oldMinutes,
      new_minutes: newMinutes,
    })

    closeClock()
    fetchStatic(); fetchTasksAndAvailability()
  }

  if (loading) return <main className="p-6 text-slate-500">Cargando...</main>

  const tasksByOperator: Record<string, { id: string; tasks: any[]; services: any[] }> = {}
  tasks.forEach((t) => {
    const name = t.operators?.full_name || 'Sin asignar'
    if (!tasksByOperator[name]) tasksByOperator[name] = { id: t.operator_id, tasks: [], services: [] }
    tasksByOperator[name].tasks.push(t)
  })
  serviceTasks.forEach((t) => {
    const name = t.operators?.full_name || 'Sin asignar'
    if (!tasksByOperator[name]) tasksByOperator[name] = { id: t.operator_id, tasks: [], services: [] }
    tasksByOperator[name].services.push(t)
  })

  function nidoLabel(t: any) {
    if (!t.laser_nidos) return null
    const total = Number(t.laser_nidos.standard_time_minutes) + Number(t.laser_nidos.carga_descarga_minutes || 0)
    const esp = t.laser_nidos.laser_espesores?.espesor_mm
    const material = t.laser_nidos.laser_espesores?.material
    return `Nido ${t.laser_nidos.numero}${esp ? ` (${esp}mm${material ? ` ${material}` : ''})` : ''} — ${Math.round(total)} min`
  }

  const ClockButton = ({ t }: { t: any }) => (
    canEdit ? (
      <button onClick={() => openClock(t)} title="Registrar hora de inicio/fin"
        className={`text-sm ${t.actual_start_time ? 'text-blue-600' : 'text-slate-300 hover:text-slate-500'}`}>
        🕐
      </button>
    ) : (
      <span title="Hora de inicio/fin" className={`text-sm ${t.actual_start_time ? 'text-blue-600' : 'text-slate-300'}`}>
        🕐
      </span>
    )
  )

  return (
    <main className="p-4 md:p-6 max-w-6xl mx-auto overflow-x-hidden">
      <h1 className="text-xl md:text-2xl font-semibold text-slate-800 mb-1">Turnos y Operarios</h1>
      <p className="text-sm text-slate-500 mb-6">Asigná tareas diarias por operario y registrá lo realmente producido.</p>

      {!canEdit && (
        <div className="mb-6 bg-amber-50 border border-amber-200 text-amber-700 text-xs rounded-md px-3 py-2">
          Modo solo lectura — no tenés permisos para editar este módulo.
        </div>
      )}

      {canEdit && (
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-4 md:p-5 mb-6">
          <h2 className="font-semibold text-slate-700 mb-3">Operarios</h2>
          <div className="flex flex-col sm:flex-row gap-2 mb-3">
            <input placeholder="Nombre y apellido" value={newOperatorName} onChange={(e) => setNewOperatorName(e.target.value)}
              className="border border-slate-300 rounded-md px-2 py-1.5 text-sm flex-1 min-w-0" />
            <button onClick={addOperator} className="bg-blue-600 text-white px-4 py-1.5 rounded-md text-sm font-medium hover:bg-blue-700 shrink-0">
              Agregar
            </button>
          </div>
          <div className="flex flex-wrap gap-2">
            {operators.map((op) => (
              <span key={op.id} className="inline-flex items-center gap-2 bg-slate-100 text-slate-700 rounded-full pl-3 pr-1 py-1 text-xs max-w-full sm:max-w-[220px]">
                <span className="truncate" title={op.full_name}>{op.full_name}</span>
                <button onClick={() => deactivateOperator(op.id)} className="text-slate-400 hover:text-rose-600 rounded-full w-4 h-4 flex items-center justify-center shrink-0">✕</button>
              </span>
            ))}
          </div>
        </div>
      )}

      <div className="flex items-center gap-3 mb-4">
        <label className="text-sm font-medium text-slate-700">Fecha</label>
        <input type="date" value={planDate} onChange={(e) => { setPlanDate(e.target.value); setFOperator(''); setFOperatorSearch('') }}
          className="border border-slate-300 rounded-md px-2 py-1.5 text-sm" />
      </div>

      {canEdit && (
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-4 md:p-5 mb-6">
          <h2 className="font-semibold text-slate-700 mb-3">Asignar tarea</h2>

          <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-3">
            <div className="relative min-w-0">
              <input
                placeholder="Buscar operario..."
                value={fOperatorSearch}
                onChange={(e) => { setFOperatorSearch(e.target.value); setFOperator(''); setShowOperatorList(true) }}
                onFocus={() => setShowOperatorList(true)}
                title={fOperatorSearch}
                className="border border-slate-300 rounded-md px-2 py-1.5 text-sm w-full min-w-0 truncate"
              />
              {showOperatorList && !fOperator && (
                <div className="absolute z-20 top-full mt-1 w-full max-h-48 overflow-y-auto bg-white border border-slate-200 rounded-md shadow-lg">
                  {filteredOperators.length === 0 ? (
                    <div className="p-2 text-xs text-slate-400">Sin resultados</div>
                  ) : filteredOperators.map((op) => (
                    <div key={op.id} onClick={() => selectOperator(op)} title={op.full_name}
                      className="px-3 py-1.5 text-sm hover:bg-slate-100 cursor-pointer truncate">
                      {op.full_name}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="flex gap-1 min-w-0">
              <input placeholder={`Hs disponibles el ${formatDateShort(planDate)}`} type="number" step={0.5} value={fAvailableHours}
                onChange={(e) => setFAvailableHours(e.target.value)}
                disabled={!fOperator}
                className="border border-slate-300 rounded-md px-2 py-1.5 text-sm flex-1 min-w-0 disabled:bg-slate-50" />
              <button onClick={saveAvailability} disabled={!fOperator}
                className="text-xs bg-slate-700 text-white px-3 rounded-md hover:bg-slate-800 disabled:opacity-40 shrink-0">
                Guardar
              </button>
            </div>

            {fOperator && (
              <div className="flex items-center text-sm min-w-0">
                <span className={`font-medium ${availableForSelected != null && hoursSoFar > availableForSelected ? 'text-rose-600' : 'text-slate-700'}`}>
                  {hoursSoFar} / {availableForSelected ?? '—'} hs programadas
                </span>
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 mb-2">
            <select value={fSector} onChange={(e) => { setFSector(e.target.value); setFOrder(''); setFComponent('') }}
              className="border border-slate-300 rounded-md px-2 py-1.5 text-sm min-w-0 truncate w-full">
              <option value="">Sector...</option>
              {sectors.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>

            <select
              value={fOrder}
              onChange={(e) => { setFOrder(e.target.value); setFComponent('') }}
              disabled={!fSector}
              className={`border rounded-md px-2 py-1.5 text-sm disabled:bg-slate-50 min-w-0 truncate w-full ${
                isService ? 'border-blue-400 bg-blue-50 text-blue-700 font-medium' :
                isFiveS ? 'border-emerald-400 bg-emerald-50 text-emerald-700 font-medium' :
                'border-slate-300'
              }`}
            >
              <option value="">OP / Servicio / 5S...</option>
              <option value={SERVICE_VALUE}>🔧 Servicio (sin OP)</option>
              <option value={FIVE_S_VALUE}>🧹 5S (mejora continua, sin OP)</option>
              {ordersForSector.length > 0 && (
                <optgroup label="Órdenes pendientes">
                  {ordersForSector.map((o) => <option key={o.id} value={o.id}>#{o.order_number} — {o.products?.name} — {clienteLabel(o.client_name)}</option>)}
                </optgroup>
              )}
            </select>

            {!isSpecial && needsComponent ? (
              <select value={fComponent} onChange={(e) => setFComponent(e.target.value)} className="border border-slate-300 rounded-md px-2 py-1.5 text-sm min-w-0 truncate w-full">
                <option value="">Componente...</option>
                {rowsForOrderSector.map((r) => <option key={r.component_id} value={r.component_id}>{r.component_name}</option>)}
              </select>
            ) : isLaserNidoFlow ? (
              <select value={selectedNidoId} onChange={(e) => setSelectedNidoId(e.target.value)}
                className="border border-emerald-400 bg-emerald-50 rounded-md px-2 py-1.5 text-sm min-w-0 truncate w-full">
                <option value="">Nido...</option>
                {availableNidos.length === 0 ? (
                  <option value="" disabled>Sin nidos disponibles (todos ya asignados)</option>
                ) : availableNidos.map((n) => (
                  <option key={n.id} value={n.id}>
                    {laserLoteInfo?.pendientes[n.id] ? `⚠ Pendiente del ${laserLoteInfo.pendientes[n.id].planDate.split('-').reverse().slice(0, 2).join('/')} · ` : ''}{n.espesorMm}mm{n.material ? ` (${n.material})` : ''} — Nido {n.numero} ({Math.round(n.corte + n.carga)} min)
                  </option>
                ))}
              </select>
            ) : isLaserService ? (
              <input placeholder="Cliente" value={laserServiceCliente} onChange={(e) => setLaserServiceCliente(e.target.value)}
                className="border border-blue-300 rounded-md px-2 py-1.5 text-sm w-full min-w-0" />
            ) : !isSpecial ? <div className="hidden md:block" /> : null}

            {isLaserService ? (
              <div className="flex gap-1 min-w-0">
                <input placeholder="Cant." type="number" value={laserServiceCantidad} onChange={(e) => setLaserServiceCantidad(e.target.value)}
                  className="border border-blue-300 rounded-md px-2 py-1.5 text-sm w-16 min-w-0" title="Cantidad (Objetivo)" />
                <input placeholder={esCorte ? 'Minutos' : 'Minutos (opc.)'} type="number" value={laserServiceMinutos} onChange={(e) => setLaserServiceMinutos(e.target.value)}
                  className="border border-blue-300 rounded-md px-2 py-1.5 text-sm flex-1 min-w-0" />
                <button onClick={addLaserServiceEntry} className="text-xs bg-blue-600 text-white px-3 rounded-md hover:bg-blue-700 shrink-0">
                  + Agregar
                </button>
              </div>
            ) : isSpecial ? (
              <input placeholder="Horas dedicadas" type="number" step={0.5} value={fServiceHours}
                onChange={(e) => setFServiceHours(e.target.value)}
                className={`rounded-md px-2 py-1.5 text-sm w-full min-w-0 border ${isFiveS ? 'border-emerald-300' : 'border-blue-300'}`} />
            ) : isLaserNidoFlow ? (
              <div className="min-w-0 flex items-center">
                {selectedNido ? (
                  <p className="text-xs text-slate-500">
                    Representa <strong className="text-slate-700">{nidoQuantity(selectedNido)} u.</strong> del lote de {selectedOrderForNido?.lot_quantity}
                  </p>
                ) : (
                  <p className="text-xs text-slate-400">Elegí un nido para ver la cantidad que representa</p>
                )}
              </div>
            ) : (
              <div className="min-w-0">
                <input placeholder="Cantidad a programar" type="number" value={fQuantity}
                  max={pendingForSelectedRow ?? undefined}
                  onChange={(e) => setFQuantity(e.target.value)} className="border border-slate-300 rounded-md px-2 py-1.5 text-sm w-full min-w-0" />
                {pendingForSelectedRow != null && (
                  <p className="text-xs text-slate-400 mt-0.5">
                    Pendiente: {pendingForSelectedRow} u.
                    {pendingForSelectedRow === 0 && (
                      <span className="text-amber-600"> — si es 0 por una tarea sin cerrar de otro operario, reasignala más abajo en vez de crear una nueva.</span>
                    )}
                  </p>
                )}
              </div>
            )}
          </div>

          {isSpecial && !isLaserService && (
            <div className={`grid gap-3 mb-2 ${isService ? 'grid-cols-1 sm:grid-cols-2' : 'grid-cols-1'}`}>
              {isService && (
                <input placeholder="Cantidad de servicios (opcional)" type="number" value={fServiceQty}
                  onChange={(e) => setFServiceQty(e.target.value)} className="border border-blue-200 rounded-md px-2 py-1.5 text-sm w-full min-w-0" />
              )}
              <input placeholder="Obs. (opcional)" value={fServiceNotes} onChange={(e) => setFServiceNotes(e.target.value)}
                className={`rounded-md px-2 py-1.5 text-sm w-full min-w-0 border ${isFiveS ? 'border-emerald-200' : 'border-blue-200'}`} />
            </div>
          )}

          {isLaserService && (
            <div className="mb-3 border border-blue-200 rounded-md bg-white">
              <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-blue-100">
                <p className="text-sm font-medium text-slate-700">Servicios para {etapaSector ? NOMBRE_ETAPA[etapaSector] : ''} (del sistema Servicios)</p>
                <button onClick={() => { setErrorServicios(null); setServiciosAProgramar(null) }} className="text-xs text-blue-600 hover:underline">Actualizar</button>
              </div>
              {errorServicios ? (
                <p className="px-3 py-2 text-xs text-rose-600">No se pudieron leer los servicios: {errorServicios}</p>
              ) : serviciosAProgramar === null ? (
                <p className="px-3 py-2 text-xs text-slate-400">Cargando servicios…</p>
              ) : serviciosAProgramar.length === 0 ? (
                <p className="px-3 py-2 text-xs text-slate-400">No hay servicios pendientes de {etapaSector ? NOMBRE_ETAPA[etapaSector] : ''}.</p>
              ) : (
                (() => {
                  const listos = serviciosAProgramar.filter((sv) => sv.listo)
                  const sinImprimir = serviciosAProgramar.filter((sv) => !sv.listo)
                  const grupos: { material: string; items: ServicioAProgramar[] }[] = []
                  listos.forEach((sv) => {
                    const g = grupos[grupos.length - 1]
                    if (g && g.material === sv.material) g.items.push(sv)
                    else grupos.push({ material: sv.material, items: [sv] })
                  })
                  return (
                    <>
                      {listos.length === 0 && (
                        <p className="px-3 py-2 text-xs text-slate-400">No hay servicios listos para programar (con trayectoria/plano impresos).</p>
                      )}
                      <div className="max-h-96 overflow-y-auto">
                        {grupos.map((g) => {
                          const minGrupo = g.items.reduce((acc, sv) => acc + (sv.minutos || 0), 0)
                          return (
                            <div key={g.material} className="border-b border-slate-100">
                              <div className="sticky top-0 z-10 flex items-center justify-between gap-2 px-3 py-1.5 bg-slate-100 border-y border-slate-200">
                                <p className="text-sm font-semibold text-slate-800">
                                  {g.material}
                                  <span className="ml-2 text-xs font-normal text-slate-500">
                                    {g.items.length} {g.items.length === 1 ? 'servicio' : 'servicios'}{esCorte && minGrupo > 0 ? ` · ${fmtMin(minGrupo)} min de corte` : ''}
                                  </span>
                                </p>
                                {g.items.length > 1 && (
                                  <button onClick={() => agregarGrupo(g.material)} className="text-xs font-medium text-blue-600 hover:underline">
                                    + Agregar todo este espesor
                                  </button>
                                )}
                              </div>
                              {g.items.map((sv) => {
                                const agregado = laserServiceEntries.some((e) => e.renglonId === sv.renglonId)
                                return (
                                  <div key={sv.renglonId} className={`flex items-center justify-between gap-3 px-3 py-2 text-sm border-t border-slate-100 first:border-t-0 ${agregado ? 'bg-blue-50/60' : 'hover:bg-slate-50'}`}>
                                    <div className="min-w-0 flex items-center flex-wrap gap-x-2 gap-y-0.5">
                                      {sv.estadoCorte !== 'no_lleva' && !esCorte && (
                                        <span
                                          className={`inline-block w-2.5 h-2.5 rounded-full mr-2 align-middle ${
                                            sv.estadoCorte === 'cortado' ? 'bg-emerald-500' : sv.estadoCorte === 'programado' ? 'bg-amber-400' : 'bg-slate-300'
                                          }`}
                                          title={sv.estadoCorte === 'cortado' ? 'Ya cortado' : sv.estadoCorte === 'programado' ? 'Corte programado, sin completar' : 'Corte sin programar'}
                                        />
                                      )}
                                      <span className="font-mono text-xs text-slate-500 w-14 shrink-0">{sv.codigo}</span>
                                      <span className="font-medium text-slate-800">{sv.cliente}</span>
                                      <span className="text-[11px] text-slate-500 border border-slate-200 rounded px-1.5 py-px whitespace-nowrap">{sv.tipoServicio}</span>
                                      {sv.pendienteDesde && (
                                        <span className="text-[11px] font-medium text-rose-700 bg-rose-50 border border-rose-200 rounded px-1.5 py-px whitespace-nowrap">no se hizo el {sv.pendienteDesde}</span>
                                      )}
                                      {sv.programadoHoy && (
                                        <span className="text-[11px] font-medium text-amber-700 bg-amber-50 border border-amber-200 rounded px-1.5 py-px whitespace-nowrap">ya programado este día</span>
                                      )}
                                    </div>
                                    <div className="flex items-center gap-3 shrink-0">
                                      {esCorte && (
                                        <span className="text-sm text-slate-700 tabular-nums w-20 text-right">{sv.minutos != null ? `${fmtMin(sv.minutos)} min` : <span className="text-xs text-slate-400">sin segundos</span>}</span>
                                      )}
                                      <button onClick={() => agregarServicioDelSistema(sv)} disabled={agregado || sv.programadoHoy}
                                        title={sv.programadoHoy ? 'Ya está programado este día. Para otro día se puede programar de nuevo.' : undefined}
                                        className={`text-xs font-medium w-20 py-1 rounded-md ${agregado ? 'bg-white border border-blue-200 text-blue-500' : sv.programadoHoy ? 'bg-slate-100 border border-slate-200 text-slate-400 cursor-not-allowed' : 'bg-blue-600 text-white hover:bg-blue-700'}`}>
                                        {agregado ? '✓ Agregado' : sv.programadoHoy ? 'Ya está' : '+ Agregar'}
                                      </button>
                                    </div>
                                  </div>
                                )
                              })}
                            </div>
                          )
                        })}
                      </div>
                      {sinImprimir.length > 0 && (
                        <details className="px-3 py-1.5 text-xs text-slate-500 border-t border-blue-100">
                          <summary className="cursor-pointer">
                            {sinImprimir.length} servicio(s) aprobados esperando que diseño imprima trayectoria/plano (no se pueden programar todavía)
                          </summary>
                          <ul className="mt-1 space-y-0.5">
                            {sinImprimir.map((sv) => (
                              <li key={sv.renglonId}>
                                <span className="font-mono">{sv.codigo}</span> · {sv.cliente} — {sv.material} · falta {sv.falta}
                              </li>
                            ))}
                          </ul>
                        </details>
                      )}
                    </>
                  )
                })()
              )}
              <p className="px-3 py-1.5 text-xs text-slate-400 border-t border-blue-100">
                {!esCorte && (
                  <>
                    <span className="inline-block w-2 h-2 rounded-full bg-emerald-500 align-middle mr-1" />cortado
                    <span className="inline-block w-2 h-2 rounded-full bg-amber-400 align-middle mx-1 ml-3" />corte programado sin completar
                    <span className="inline-block w-2 h-2 rounded-full bg-slate-300 align-middle mx-1 ml-3" />corte sin programar ·{' '}
                  </>
                )}
                Al cargar el Real (1) se completan solas las iniciales en Seguimiento. Si un servicio no está en la lista, cargalo a mano con los campos de arriba.
              </p>
            </div>
          )}

          {isLaserService && esCorte && serviciosAProgramar && serviciosAProgramar.some((sv) => sv.listo) && (
            <div className="mb-3 flex flex-wrap items-center gap-2 text-sm bg-slate-50 border border-slate-200 rounded-md px-3 py-2">
              <span className="text-slate-700 font-medium">Completar jornada</span>
              <span className="text-xs text-slate-500">con puesta a punto de</span>
              <input type="number" min={0} value={puestaCascada} onChange={(ev) => setPuestaCascada(ev.target.value)}
                placeholder="min" className="w-16 border border-slate-300 rounded px-1.5 py-0.5 text-sm" />
              <span className="text-xs text-slate-500">min por cada cambio de espesor</span>
              <button onClick={completarJornada} className="ml-auto text-xs font-medium px-3 py-1.5 rounded-md border border-blue-600 text-blue-700 hover:bg-blue-50">
                Completar hasta las horas libres
              </button>
            </div>
          )}

          {isLaserService && laserServiceEntries.length > 0 && (() => {
            const totCorte = laserServiceEntries.reduce((a, e) => a + minutosCorte(e), 0)
            const totPuesta = laserServiceEntries.reduce((a, e) => a + minutosPuesta(e), 0)
            const totHs = (totCorte + totPuesta) / 60
            const faltanElegir = esCorte ? laserServiceEntries.filter((e) => !e.puesta).length : 0
            const faltanTildar = laserServiceEntries.filter((e) => e.renglonId && ((e.pideTrayectoria && !e.tieneTrayectoria) || (e.pidePlano && !e.tienePlano))).length
            return (
              <div className="mb-3 border border-blue-200 rounded-md overflow-hidden">
                <div className="hidden md:grid grid-cols-[minmax(0,1fr)_70px_290px_70px_190px_52px] gap-3 px-3 py-1.5 bg-blue-50 text-[11px] font-semibold text-slate-500">
                  <span>A asignar</span>
                  <span className="text-right">{esCorte ? 'Corte' : 'Min'}</span>
                  <span>{esCorte ? 'Puesta a punto' : ''}</span>
                  <span className="text-right">{esCorte ? 'Total' : ''}</span>
                  <span>Impreso en la mano</span>
                  <span />
                </div>
                {laserServiceEntries.map((e, i) => {
                  const anterior = i > 0 ? laserServiceEntries[i - 1] : null
                  const mismoEspesor = !!anterior && !!e.detalle && anterior.detalle === e.detalle
                  const necesita = e.renglonId ? [e.pideTrayectoria ? 'trayectoria' : '', e.pidePlano ? 'plano' : ''].filter(Boolean).join(' y ') : ''
                  const impresoOk = !necesita || ((!e.pideTrayectoria || e.tieneTrayectoria) && (!e.pidePlano || e.tienePlano))
                  return (
                    <div key={i} className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_70px_290px_70px_190px_52px] gap-x-3 gap-y-1 items-center px-3 py-2 border-t border-blue-100 text-sm bg-white">
                      <div className="min-w-0">
                        <div className="font-medium text-slate-800 truncate">{e.cliente}</div>
                        {e.detalle && <div className="text-xs text-slate-500 truncate">{e.detalle}</div>}
                      </div>
                      <div className="md:text-right">
                        <span className="inline-flex items-center gap-1">
                          <input type="number" value={e.minutos} onChange={(ev) => cambiarMinutosEntrada(i, ev.target.value)}
                            placeholder="min"
                            className={`border rounded px-1 py-0.5 text-sm w-14 text-right tabular-nums ${parseFloat(e.minutos || '0') > 0 ? 'border-slate-300' : 'border-rose-300'}`}
                            title={esCorte ? 'Minutos de corte' : 'Minutos que lleva'} />
                        </span>
                      </div>
                      <div>
                        {esCorte && (
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <div className={`inline-flex rounded-md border text-xs overflow-hidden ${e.puesta ? 'border-slate-300' : 'border-rose-300'}`}>
                              <button type="button" onClick={() => cambiarPuesta(i, { puesta: 'no' })}
                                className={`px-2 py-1 ${e.puesta === 'no' ? 'bg-slate-700 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'}`}>
                                Solo corte
                              </button>
                              <button type="button" onClick={() => cambiarPuesta(i, { puesta: 'si' })}
                                className={`px-2 py-1 border-l border-slate-300 ${e.puesta === 'si' ? 'bg-slate-700 text-white' : 'bg-white text-slate-600 hover:bg-slate-50'}`}>
                                + Puesta a punto
                              </button>
                            </div>
                            {e.puesta === 'si' && (
                              <span className="inline-flex items-center gap-1 text-xs text-slate-500">
                                <input type="number" min={0} value={e.puestaMin || ''} onChange={(ev) => cambiarPuesta(i, { puestaMin: ev.target.value })}
                                  placeholder="min" className="border border-slate-300 rounded px-1 py-0.5 text-sm w-12 text-right" /> min
                              </span>
                            )}
                            {!e.puesta && mismoEspesor && <span className="text-[11px] text-slate-400">mismo espesor que el anterior</span>}
                            {!e.puesta && !mismoEspesor && <span className="text-[11px] text-rose-500">elegí</span>}
                          </div>
                        )}
                      </div>
                      <div className="md:text-right font-semibold text-slate-800 tabular-nums">
                        {esCorte ? `${fmtMin(minutosTotales(e))} min` : ''}
                      </div>
                      <div>
                        {necesita ? (
                          <label className={`inline-flex items-center gap-1.5 text-xs cursor-pointer ${impresoOk ? 'text-emerald-700' : 'text-rose-600'}`}>
                            <input type="checkbox" checked={impresoOk} onChange={(ev) => tildarImpresos(i, ev.target.checked)} className="w-4 h-4" />
                            Tengo {necesita}
                          </label>
                        ) : <span className="text-xs text-slate-400">—</span>}
                      </div>
                      <div className="md:text-right">
                        <button onClick={() => removeLaserServiceEntry(i)} className="text-xs text-rose-500 hover:underline">Quitar</button>
                      </div>
                    </div>
                  )
                })}
                <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-t border-blue-200 bg-blue-50 text-sm">
                  <span className="text-slate-700">
                    {laserServiceEntries.length} {laserServiceEntries.length === 1 ? 'servicio' : 'servicios'}
                    {esCorte && <> · <strong>{formatHoursMinutes(totHs)}</strong> (corte {fmtMin(totCorte)} min + puesta a punto {fmtMin(totPuesta)} min)</>}
                  </span>
                  <span className="text-xs">
                    {availableForSelected != null && esCorte && (
                      <span className={hoursSoFar + totHs > availableForSelected ? 'text-rose-600 font-medium' : 'text-slate-600'}>
                        Con esto: {formatHoursMinutes(hoursSoFar + totHs)} de {availableForSelected} hs
                        {hoursSoFar + totHs > availableForSelected ? ' — supera la disponibilidad' : ''}
                      </span>
                    )}
                    {(faltanElegir > 0 || faltanTildar > 0) && (
                      <span className="ml-3 text-rose-600">
                        {faltanElegir > 0 ? `Falta elegir puesta a punto en ${faltanElegir}` : ''}
                        {faltanElegir > 0 && faltanTildar > 0 ? ' · ' : ''}
                        {faltanTildar > 0 ? `Falta tildar impreso en ${faltanTildar}` : ''}
                      </span>
                    )}
                  </span>
                </div>
              </div>
            )
          })()}

          {!isSpecial && !isLaserNidoFlow && taskHours != null && (
            <p className="text-xs text-slate-500 mb-2">
              Esta tarea representa <strong className="text-slate-700">{taskHours} hs</strong>.
              {availableForSelected != null && (
                <> Total si la confirmás: <strong className={hoursSoFar + taskHours > availableForSelected ? 'text-rose-600' : 'text-slate-700'}>
                  {Math.round((hoursSoFar + taskHours) * 100) / 100} / {availableForSelected} hs
                </strong>{hoursSoFar + taskHours > availableForSelected ? ' — supera la disponibilidad' : ''}.</>
              )}
            </p>
          )}
          {isSpecial && fServiceHours && availableForSelected != null && (
            <p className="text-xs text-slate-500 mb-2">
              Total si confirmás: <strong className={hoursSoFar + parseFloat(fServiceHours || '0') > availableForSelected ? 'text-rose-600' : 'text-slate-700'}>
                {Math.round((hoursSoFar + parseFloat(fServiceHours || '0')) * 100) / 100} / {availableForSelected} hs
              </strong>
            </p>
          )}
          {isLaserNidoFlow && selectedNido && (
            <p className="text-xs text-slate-500 mb-2">
              Esta tarea representa <strong className="text-slate-700">{formatHoursMinutes((selectedNido.corte + selectedNido.carga) / 60)}</strong> (corte + carga/descarga).
            </p>
          )}

          <button onClick={handleAssign} className={`mt-2 w-full sm:w-auto text-white px-4 py-2 rounded-md text-sm font-medium ${
            isService && !isLaserService ? 'bg-blue-600 hover:bg-blue-700' : 'bg-emerald-600 hover:bg-emerald-700'
          }`}>
            {isLaserService ? `Asignar ${laserServiceEntries.length || ''} servicio(s)` : isService ? 'Asignar servicio' : isFiveS ? 'Asignar 5S' : isLaserNidoFlow ? 'Asignar nido' : 'Asignar tarea'}
          </button>
        </div>
      )}

      <h2 className="font-semibold text-slate-700 mb-3">Tareas del {planDate}</h2>
      {Object.keys(tasksByOperator).length === 0 ? (
        <p className="text-slate-400">Todavía no hay tareas asignadas para esta fecha.</p>
      ) : (
        <div className="space-y-4">
          {Object.entries(tasksByOperator).map(([name, group]) => {
            const totalHours = hoursProgrammedFor(group.id)
            const avail = availability[group.id]
            return (
              <div key={name} className="bg-white border border-slate-200 rounded-xl shadow-sm p-4">
                <div className="flex items-center justify-between mb-2 gap-2">
                  <p className="font-semibold text-slate-700 truncate min-w-0" title={name}>{name}</p>
                  <p className={`text-xs shrink-0 ${avail != null && totalHours > avail ? 'text-rose-600 font-medium' : 'text-slate-400'}`}>
                    {totalHours} / {avail ?? '—'} hs programadas
                  </p>
                </div>

                {(group.tasks.length > 0 || group.services.filter((s: any) => s.category !== '5s').length > 0) && (
                  <>
                    <table className="w-full text-sm table-fixed hidden md:table mb-2">
                      <thead>
                        <tr className="text-left text-slate-400 text-xs">
                          <th className="py-1 w-[110px]">Sector</th>
                          <th className="py-1">OP / Producto</th>
                          <th className="py-1 text-center w-[60px]">Objetivo</th>
                          <th className="py-1 text-center w-[65px]">Tiempo</th>
                          <th className="py-1 text-center w-[75px]">Real</th>
                          <th className="py-1 w-[110px]">Obs.</th>
                          <th className="py-1 w-[130px]"></th>
                        </tr>
                      </thead>
                      <tbody>
                        {group.tasks.map((t) => (
                          <tr key={t.id} className="border-t border-slate-100 align-top">
                            <td className="py-2">{t.sectors?.name}{t.components?.name ? ` — ${t.components.name}` : ''}</td>
                            <td className="py-2 leading-tight">
                              <div className="text-xs text-slate-400">#{t.orders?.order_number}</div>
                              <div className="text-slate-700">{t.orders?.products?.name}</div>
                              <div className="text-[10px] text-slate-400">{clienteLabel(t.orders?.client_name)}</div>
                              {nidoLabel(t) && (
                                <div className="text-[10px] text-emerald-700 bg-emerald-50 rounded px-1.5 py-0.5 inline-block mt-0.5">{nidoLabel(t)}</div>
                              )}
                            </td>
                            <td className="py-2 text-center font-medium">
                              {canEdit && editingTarget === t.id ? (
                                <input
                                  type="number"
                                  defaultValue={t.target_quantity}
                                  autoFocus
                                  min={0}
                                  onBlur={(e) => saveTargetQuantity(t, e.target.value)}
                                  onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
                                  className="w-14 text-center rounded-md border border-blue-300 py-1"
                                />
                              ) : (
                                <button
                                  onClick={() => canEdit && setEditingTarget(t.id)}
                                  disabled={!canEdit}
                                  title={canEdit ? 'Click para editar la cantidad programada' : undefined}
                                  className={canEdit ? 'hover:underline decoration-dotted' : ''}
                                >
                                  {t.target_quantity}
                                </button>
                              )}
                            </td>
                            <td className="py-2 text-center text-slate-600 font-medium whitespace-nowrap" title="Tiempo que representa esta tarea puntual — para armar la ventana horaria del operario">
                              {t.hours_assigned != null ? formatHoursMinutes(Number(t.hours_assigned)) : '—'}
                            </td>
                            <td className="py-2 text-center">
                              <div className="flex items-center justify-center gap-1">
                                <input
                                  type="number"
                                  defaultValue={t.actual_quantity ?? ''}
                                  placeholder="—"
                                  onBlur={(e) => saveActual(t.id, e.target.value)}
                                  onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
                                  disabled={!canEdit}
                                  className="w-14 text-center rounded-md border border-slate-300 py-1 disabled:bg-slate-50 disabled:text-slate-400"
                                />
                                <ClockButton t={t} />
                              </div>
                            </td>
                            <td className="py-2">
                              <input
                                type="text"
                                defaultValue={t.notes ?? ''}
                                placeholder="Ej: reunión 20 min"
                                onBlur={(e) => saveNotes(t.id, e.target.value)}
                                onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
                                disabled={!canEdit}
                                className="w-full rounded-md border border-slate-300 py-1 px-2 text-xs disabled:bg-slate-50 disabled:text-slate-400"
                              />
                            </td>
                            <td className="py-2 text-right">
                              {canEdit && (
                                <div className="flex items-center justify-end gap-2 flex-wrap">
                                  <button
                                    onClick={() => openReschedule(t)}
                                    title="Cambiar el día y/o el operario de esta tarea, sin tocar la cantidad"
                                    className="text-xs text-blue-600 hover:underline"
                                  >
                                    Reasignar
                                  </button>
                                  <button onClick={() => deleteTask(t.id)} className="text-xs text-rose-500 hover:underline">Eliminar</button>
                                </div>
                              )}
                            </td>
                          </tr>
                        ))}
                        {group.services.filter((s: any) => s.category !== '5s').map((s: any) => (
                          <tr key={s.id} className="border-t border-slate-100 align-top bg-blue-50/30">
                            <td className="py-2">{s.sectors?.name}</td>
                            <td className="py-2 leading-tight">
                              <div className="text-xs text-slate-400">{s.servicio_codigo ? `Servicio · ${s.etapa || ''} · vinculado a Servicios` : 'Servicio'}</div>
                              <div className="text-slate-700">{s.cliente || '—'}</div>
                            </td>
                            <td className="py-2 text-center font-medium">
                              {canEdit && editingServiceTarget === s.id ? (
                                <input
                                  type="number"
                                  defaultValue={s.quantity_services ?? 1}
                                  autoFocus
                                  min={0}
                                  onBlur={(e) => saveServiceQuantity(s, e.target.value)}
                                  onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
                                  className="w-14 text-center rounded-md border border-blue-300 py-1"
                                />
                              ) : (
                                <button
                                  onClick={() => canEdit && setEditingServiceTarget(s.id)}
                                  disabled={!canEdit}
                                  className={canEdit ? 'hover:underline decoration-dotted' : ''}
                                >
                                  {s.quantity_services ?? 1}
                                </button>
                              )}
                            </td>
                            <td className="py-2 text-center text-slate-600 font-medium whitespace-nowrap">
                              {formatHoursMinutes(Number(s.hours_assigned || 0))}
                            </td>
                            <td className="py-2 text-center">
                              <input
                                type="number"
                                defaultValue={s.actual_quantity ?? ''}
                                placeholder="—"
                                onBlur={(e) => saveServiceActual(s.id, e.target.value)}
                                onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
                                disabled={!canEdit}
                                className="w-14 text-center rounded-md border border-slate-300 py-1 disabled:bg-slate-50 disabled:text-slate-400"
                              />
                            </td>
                            <td className="py-2">
                              <input
                                type="text"
                                defaultValue={s.notes ?? ''}
                                placeholder="Obs."
                                onBlur={(e) => saveServiceNotes(s.id, e.target.value)}
                                onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
                                disabled={!canEdit}
                                className="w-full rounded-md border border-slate-300 py-1 px-2 text-xs disabled:bg-slate-50 disabled:text-slate-400"
                              />
                            </td>
                            <td className="py-2 text-right">
                              {canEdit && (
                                <button onClick={() => deleteServiceTask(s.id)} className="text-xs text-rose-500 hover:underline">Eliminar</button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>

                    <div className="md:hidden flex flex-col gap-3 mb-2">
                      {group.tasks.map((t) => (
                        <div key={t.id} className="border border-slate-200 rounded-lg p-3 min-w-0">
                          <div className="flex items-start justify-between gap-2 mb-2">
                            <div className="min-w-0 flex-1">
                              <p className="text-xs text-slate-400">{t.sectors?.name}{t.components?.name ? ` — ${t.components.name}` : ''}</p>
                              <p className="text-sm font-medium text-slate-700 break-words">
                                #{t.orders?.order_number} — {t.orders?.products?.name}
                              </p>
                              <p className="text-[10px] text-slate-400">{clienteLabel(t.orders?.client_name)}</p>
                              {nidoLabel(t) && (
                                <div className="text-[10px] text-emerald-700 bg-emerald-50 rounded px-1.5 py-0.5 inline-block mt-1">{nidoLabel(t)}</div>
                              )}
                            </div>
                            {canEdit && (
                              <button onClick={() => deleteTask(t.id)} className="text-xs text-rose-500 hover:underline shrink-0">Eliminar</button>
                            )}
                          </div>
                          <div className="flex items-center gap-4 mb-2">
                            <div>
                              <p className="text-[10px] text-slate-400">Objetivo</p>
                              {canEdit && editingTarget === t.id ? (
                                <input
                                  type="number"
                                  defaultValue={t.target_quantity}
                                  autoFocus
                                  min={0}
                                  onBlur={(e) => saveTargetQuantity(t, e.target.value)}
                                  onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
                                  className="w-14 text-center rounded-md border border-blue-300 py-1 text-sm"
                                />
                              ) : (
                                <button
                                  onClick={() => canEdit && setEditingTarget(t.id)}
                                  disabled={!canEdit}
                                  className={`text-sm font-semibold text-slate-700 ${canEdit ? 'hover:underline decoration-dotted' : ''}`}
                                >
                                  {t.target_quantity}
                                </button>
                              )}
                            </div>
                            <div>
                              <p className="text-[10px] text-slate-400">Tiempo</p>
                              <p className="text-sm font-semibold text-slate-600 whitespace-nowrap">
                                {t.hours_assigned != null ? formatHoursMinutes(Number(t.hours_assigned)) : '—'}
                              </p>
                            </div>
                            <div>
                              <p className="text-[10px] text-slate-400">Real</p>
                              <div className="flex items-center gap-1">
                                <input
                                  type="number"
                                  defaultValue={t.actual_quantity ?? ''}
                                  placeholder="—"
                                  onBlur={(e) => saveActual(t.id, e.target.value)}
                                  onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
                                  disabled={!canEdit}
                                  className="w-14 text-center rounded-md border border-slate-300 py-1 text-sm disabled:bg-slate-50 disabled:text-slate-400"
                                />
                                <ClockButton t={t} />
                              </div>
                            </div>
                          </div>
                          <input
                            type="text"
                            defaultValue={t.notes ?? ''}
                            placeholder="Obs. (ej: reunión 20 min)"
                            onBlur={(e) => saveNotes(t.id, e.target.value)}
                            onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
                            disabled={!canEdit}
                            className="w-full rounded-md border border-slate-300 py-1.5 px-2 text-xs min-w-0 disabled:bg-slate-50 disabled:text-slate-400"
                          />
                          {canEdit && (
                            <button
                              onClick={() => openReschedule(t)}
                              className="mt-2 text-xs text-blue-600 hover:underline"
                            >
                              Reasignar (día u operario)
                            </button>
                          )}
                        </div>
                      ))}
                      {group.services.filter((s: any) => s.category !== '5s').map((s: any) => (
                        <div key={s.id} className="border border-blue-100 bg-blue-50/30 rounded-lg p-3 min-w-0">
                          <div className="flex items-start justify-between gap-2 mb-2">
                            <div className="min-w-0 flex-1">
                              <p className="text-xs text-slate-400">{s.sectors?.name}</p>
                              <p className="text-sm font-medium text-slate-700 break-words">Servicio — {s.cliente || '—'}</p>
                            </div>
                            {canEdit && (
                              <button onClick={() => deleteServiceTask(s.id)} className="text-xs text-rose-500 hover:underline shrink-0">Eliminar</button>
                            )}
                          </div>
                          <div className="flex items-center gap-4 mb-2">
                            <div>
                              <p className="text-[10px] text-slate-400">Objetivo</p>
                              {canEdit && editingServiceTarget === s.id ? (
                                <input
                                  type="number"
                                  defaultValue={s.quantity_services ?? 1}
                                  autoFocus
                                  min={0}
                                  onBlur={(e) => saveServiceQuantity(s, e.target.value)}
                                  onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
                                  className="w-14 text-center rounded-md border border-blue-300 py-1 text-sm"
                                />
                              ) : (
                                <button
                                  onClick={() => canEdit && setEditingServiceTarget(s.id)}
                                  disabled={!canEdit}
                                  className={`text-sm font-semibold text-slate-700 ${canEdit ? 'hover:underline decoration-dotted' : ''}`}
                                >
                                  {s.quantity_services ?? 1}
                                </button>
                              )}
                            </div>
                            <div>
                              <p className="text-[10px] text-slate-400">Tiempo</p>
                              <p className="text-sm font-semibold text-slate-600 whitespace-nowrap">{formatHoursMinutes(Number(s.hours_assigned || 0))}</p>
                            </div>
                            <div>
                              <p className="text-[10px] text-slate-400">Real</p>
                              <input
                                type="number"
                                defaultValue={s.actual_quantity ?? ''}
                                placeholder="—"
                                onBlur={(e) => saveServiceActual(s.id, e.target.value)}
                                onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
                                disabled={!canEdit}
                                className="w-14 text-center rounded-md border border-slate-300 py-1 text-sm disabled:bg-slate-50 disabled:text-slate-400"
                              />
                            </div>
                          </div>
                          <input
                            type="text"
                            defaultValue={s.notes ?? ''}
                            placeholder="Obs."
                            onBlur={(e) => saveServiceNotes(s.id, e.target.value)}
                            onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
                            disabled={!canEdit}
                            className="w-full rounded-md border border-slate-300 py-1.5 px-2 text-xs min-w-0 disabled:bg-slate-50 disabled:text-slate-400"
                          />
                        </div>
                      ))}
                    </div>
                  </>
                )}


                {group.services.filter((s: any) => s.category === '5s').length > 0 && (
                  <div>
                    <p className="text-xs font-medium text-emerald-600 mb-1.5">5S</p>
                    <div className="flex flex-col gap-2">
                      {group.services.filter((s: any) => s.category === '5s').map((s: any) => (
                        <div key={s.id} className="flex items-center justify-between gap-2 bg-emerald-50 border border-emerald-100 rounded-lg px-3 py-2">
                          <div className="min-w-0">
                            <p className="text-sm text-slate-700">
                              {s.sectors?.name} — <strong>{s.hours_assigned} hs</strong>
                            </p>
                            {s.notes && <p className="text-xs text-slate-500 italic">"{s.notes}"</p>}
                          </div>
                          {canEdit && (
                            <button onClick={() => deleteServiceTask(s.id)} className="text-xs text-rose-500 hover:underline shrink-0">Eliminar</button>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {reschedulingTask && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4" onClick={() => setReschedulingTask(null)}>
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-6" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-semibold text-slate-800 text-lg mb-1">Reasignar tarea</h3>
            <p className="text-sm text-slate-500 mb-4">
              #{reschedulingTask.orders?.order_number} — {reschedulingTask.orders?.products?.name} — {reschedulingTask.sectors?.name}
              <span className="block text-xs text-slate-400 mt-0.5">
                Hoy está el {reschedulingTask.plan_date.split('-').reverse().join('/')}, con {reschedulingTask.operators?.full_name}, {reschedulingTask.target_quantity} u.
              </span>
            </p>

            {reschedulingTask.actual_quantity != null && (
              <p className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-3 mb-4">
                Esta tarea ya tiene Real cargado ({reschedulingTask.actual_quantity}): el día no se puede cambiar, pero sí el operario.
              </p>
            )}

            <div className="mb-3">
              <label className="text-xs text-slate-500">Día</label>
              <input type="date" value={rescheduleDate} onChange={(e) => setRescheduleDate(e.target.value)}
                disabled={reschedulingTask.actual_quantity != null}
                className="border border-slate-300 rounded-md px-2 py-1.5 text-sm w-full mt-1 disabled:bg-slate-50 disabled:text-slate-400" />
            </div>
            <div className="mb-4">
              <label className="text-xs text-slate-500">Operario</label>
              <select value={rescheduleOperatorId} onChange={(e) => setRescheduleOperatorId(e.target.value)}
                className="border border-slate-300 rounded-md px-2 py-1.5 text-sm w-full mt-1">
                {operators.map((o) => <option key={o.id} value={o.id}>{o.full_name}</option>)}
              </select>
            </div>
            <p className="text-xs text-blue-600 bg-blue-50 rounded px-2 py-1.5 mb-4">
              Se mantiene la cantidad, el tiempo, el nido (si tiene) y las observaciones. Si cambiás el día, el objetivo pasa al día nuevo.
            </p>

            <div className="flex gap-2">
              <button onClick={() => setReschedulingTask(null)} className="flex-1 border border-slate-300 rounded-md py-2 text-sm text-slate-600 hover:bg-slate-50">
                Cancelar
              </button>
              <button onClick={confirmReschedule} className="flex-1 bg-blue-600 text-white rounded-md py-2 text-sm font-medium hover:bg-blue-700">
                Reasignar
              </button>
            </div>
          </div>
        </div>
      )}

      {clockTask && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4" onClick={closeClock}>
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-6" onClick={(e) => e.stopPropagation()}>
            <div className="flex justify-between items-start mb-4">
              <div>
                <h3 className="font-semibold text-slate-800">Registrar horario</h3>
                <p className="text-xs text-slate-500">{clockTask.sectors?.name}{clockTask.components?.name ? ` — ${clockTask.components.name}` : ''}</p>
              </div>
              <button onClick={closeClock} className="text-slate-400 hover:text-slate-600 text-lg leading-none">✕</button>
            </div>

            {!clockResult ? (
              <>
                <div className="grid grid-cols-2 gap-3 mb-4">
                  <div>
                    <label className="text-xs text-slate-500">Hora inicio</label>
                    <input type="time" value={clockStart} onChange={(e) => setClockStart(e.target.value)}
                      className="border border-slate-300 rounded-md px-2 py-1.5 text-sm w-full" />
                  </div>
                  <div>
                    <label className="text-xs text-slate-500">Hora fin</label>
                    <input type="time" value={clockEnd} onChange={(e) => setClockEnd(e.target.value)}
                      className="border border-slate-300 rounded-md px-2 py-1.5 text-sm w-full" />
                  </div>
                </div>
                <button onClick={computeClock} className="w-full bg-blue-600 text-white rounded-md py-2 text-sm font-medium hover:bg-blue-700">
                  Calcular
                </button>
              </>
            ) : clockResult.type === 'ok' ? (
              <div className="text-center">
                <p className="text-sm text-slate-600 mb-4">El tiempo real está en línea con el tiempo estándar. Sin novedad.</p>
                <button onClick={closeClock} className="w-full bg-slate-800 text-white rounded-md py-2 text-sm font-medium hover:bg-slate-900">
                  Cerrar
                </button>
              </div>
            ) : clockResult.type === 'more' ? (
              <div>
                <div className="bg-amber-50 border border-amber-200 rounded-lg p-3 mb-4 text-sm text-amber-800">
                  Tardó <strong>{clockResult.diffPerUnit} min más</strong> por pieza de lo estimado.
                </div>
                <button onClick={closeClock} className="w-full bg-slate-800 text-white rounded-md py-2 text-sm font-medium hover:bg-slate-900">
                  Cerrar
                </button>
              </div>
            ) : (
              <div>
                <div className="bg-emerald-50 border border-emerald-200 rounded-lg p-3 mb-4 text-sm text-emerald-800">
                  {clockTask.operators?.full_name} tardó <strong>{clockResult.diffPerUnit} min menos</strong> por pieza de lo registrado.
                  ¿Actualizar el tiempo estándar a {clockResult.newMinutes} min?
                </div>
                <div className="flex gap-2">
                  <button onClick={closeClock} className="flex-1 border border-slate-300 rounded-md py-2 text-sm text-slate-600 hover:bg-slate-50">
                    No, dejar igual
                  </button>
                  <button onClick={confirmTimeUpdate} className="flex-1 bg-emerald-600 text-white rounded-md py-2 text-sm font-medium hover:bg-emerald-700">
                    Sí, actualizar
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </main>
  )
}
