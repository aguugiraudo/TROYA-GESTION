'use client'
import { useEffect, useMemo, useRef, useState } from 'react'
import { createClient } from '@supabase/supabase-js'
import { useAuth } from '../components/AuthGate'

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
)

const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre']
const LETRAS = ['L', 'M', 'M', 'J', 'V', 'S', 'D']

// ---------- fechas (formato AAAA-MM-DD, hora local) ----------
function iso(d: Date) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
function ms(s: string) {
  const [y, m, d] = s.split('-').map(Number)
  return Date.UTC(y, m - 1, d)
}
function addDias(s: string, n: number) {
  return new Date(ms(s) + n * 86400000).toISOString().slice(0, 10)
}
// cantidad de días corridos entre dos fechas, ambas incluidas
function diasEntre(a: string, b: string) {
  return Math.round((ms(b) - ms(a)) / 86400000) + 1
}
// cuántos días de [desde, hasta] caen dentro de [ini, fin]
function solape(desde: string, hasta: string, ini: string, fin: string) {
  const a = desde > ini ? desde : ini
  const b = hasta < fin ? hasta : fin
  return a <= b ? diasEntre(a, b) : 0
}
function corta(s: string) {
  const [, m, d] = s.split('-')
  return `${Number(d)}/${Number(m)}`
}

type Panel =
  | { modo: 'nuevo'; personaId: string; desde: string; hasta: string; nota: string }
  | { modo: 'editar'; id: string; personaId: string; desde: string; hasta: string; nota: string }
  | null

export default function VacacionesPage() {
  const { role, nivel } = useAuth()
  const canEdit = nivel === 'editar'
  const hoy = iso(new Date())

  const [personas, setPersonas] = useState<any[]>([])
  const [dias, setDias] = useState<any[]>([])
  const [periodos, setPeriodos] = useState<any[]>([])
  const [minPresentes, setMinPresentes] = useState('0')
  const [cargando, setCargando] = useState(true)
  const [faltanTablas, setFaltanTablas] = useState(false)
  const [anio, setAnio] = useState(new Date().getFullYear())
  const [mes, setMes] = useState(new Date().getMonth())
  const [ancla, setAncla] = useState<{ personaId: string; fecha: string } | null>(null)
  const [panel, setPanel] = useState<Panel>(null)
  const [nuevoNombre, setNuevoNombre] = useState('')
  const [mostrarAlta, setMostrarAlta] = useState(false)
  const sincronizado = useRef(false)

  async function cargar() {
    const [p, d, v, c] = await Promise.all([
      supabase.from('vac_personas').select('*').eq('activa', true).order('nombre'),
      supabase.from('vac_dias').select('*'),
      supabase.from('vac_periodos').select('*').order('desde'),
      supabase.from('vac_config').select('*'),
    ])
    if (p.error || d.error || v.error || c.error) {
      setFaltanTablas(true)
      setCargando(false)
      return
    }
    setFaltanTablas(false)
    setPersonas(p.data || [])
    setDias(d.data || [])
    setPeriodos(v.data || [])
    const cfg = (c.data || []).find((x: any) => x.clave === 'min_presentes')
    if (cfg) setMinPresentes(String(cfg.valor))
    setCargando(false)

    // Trae a los operarios activos que todavía no están en la lista (solo lo hace el perfil que edita)
    if (canEdit && !sincronizado.current) {
      sincronizado.current = true
      const { data: ops } = await supabase.from('operators').select('id, full_name').eq('active', true)
      const vinculados = new Set((p.data || []).map((x: any) => x.operator_id).filter(Boolean))
      const faltan = (ops || []).filter((o: any) => !vinculados.has(o.id))
      if (faltan.length > 0) {
        await supabase.from('vac_personas').insert(faltan.map((o: any) => ({ nombre: o.full_name, operator_id: o.id })))
        const { data: p2 } = await supabase.from('vac_personas').select('*').eq('activa', true).order('nombre')
        setPersonas(p2 || [])
      }
    }
  }

  useEffect(() => { cargar() }, [role]) // eslint-disable-line react-hooks/exhaustive-deps

  // ---------- cálculos ----------
  const periodosDe = useMemo(() => {
    const m: Record<string, any[]> = {}
    periodos.forEach((p) => { (m[p.persona_id] = m[p.persona_id] || []).push(p) })
    return m
  }, [periodos])

  function diasCorresponden(personaId: string, y: number): number | null {
    const r = dias.find((x) => x.persona_id === personaId && x.anio === y)
    return r ? Number(r.dias) : null
  }
  function usadosEnAnio(personaId: string, y: number, hasta?: string) {
    const ini = `${y}-01-01`
    const fin = hasta && hasta < `${y}-12-31` ? hasta : `${y}-12-31`
    return (periodosDe[personaId] || []).reduce((s, p) => s + solape(p.desde, p.hasta, ini, fin), 0)
  }
  function periodoEn(personaId: string, fecha: string) {
    return (periodosDe[personaId] || []).find((p) => fecha >= p.desde && fecha <= p.hasta) || null
  }

  const cantDias = new Date(anio, mes + 1, 0).getDate()
  const fechasMes = Array.from({ length: cantDias }, (_, i) => `${anio}-${String(mes + 1).padStart(2, '0')}-${String(i + 1).padStart(2, '0')}`)
  const minimo = Number(minPresentes) || 0

  // ---------- acciones ----------
  function cambiarMes(delta: number) {
    let m = mes + delta
    let y = anio
    if (m < 0) { m = 11; y -= 1 }
    if (m > 11) { m = 0; y += 1 }
    setMes(m); setAnio(y); setAncla(null)
  }

  function tocarDia(personaId: string, fecha: string) {
    if (!canEdit) return
    const existente = periodoEn(personaId, fecha)
    if (existente) {
      setAncla(null)
      setPanel({ modo: 'editar', id: existente.id, personaId, desde: existente.desde, hasta: existente.hasta, nota: existente.nota || '' })
      return
    }
    if (ancla && ancla.personaId === personaId) {
      const desde = ancla.fecha <= fecha ? ancla.fecha : fecha
      const hasta = ancla.fecha <= fecha ? fecha : ancla.fecha
      setAncla(null)
      setPanel({ modo: 'nuevo', personaId, desde, hasta, nota: '' })
      return
    }
    setPanel(null)
    setAncla({ personaId, fecha })
  }

  function haySolape(personaId: string, desde: string, hasta: string, ignorarId?: string) {
    return (periodosDe[personaId] || []).some((p) => p.id !== ignorarId && solape(p.desde, p.hasta, desde, hasta) > 0)
  }

  async function guardarPanel() {
    if (!panel) return
    if (!panel.desde || !panel.hasta) { alert('Completá las dos fechas.'); return }
    if (panel.hasta < panel.desde) { alert('La fecha "hasta" no puede ser anterior a "desde".'); return }
    const ignorar = panel.modo === 'editar' ? panel.id : undefined
    if (haySolape(panel.personaId, panel.desde, panel.hasta, ignorar)) {
      alert('Esas fechas se pisan con otro período de la misma persona.')
      return
    }
    const datos = { persona_id: panel.personaId, desde: panel.desde, hasta: panel.hasta, nota: panel.nota.trim() || null }
    const { error } = panel.modo === 'editar'
      ? await supabase.from('vac_periodos').update(datos).eq('id', panel.id)
      : await supabase.from('vac_periodos').insert(datos)
    if (error) { alert('No se pudo guardar: ' + error.message); return }
    setPanel(null)
    cargar()
  }

  async function borrarPeriodo() {
    if (!panel || panel.modo !== 'editar') return
    if (!window.confirm('¿Eliminar este período de vacaciones?')) return
    const { error } = await supabase.from('vac_periodos').delete().eq('id', panel.id)
    if (error) { alert('No se pudo eliminar: ' + error.message); return }
    setPanel(null)
    cargar()
  }

  async function guardarCorresponden(personaId: string, valor: string) {
    const n = valor.trim() === '' ? null : Number(valor)
    if (n === null) {
      await supabase.from('vac_dias').delete().eq('persona_id', personaId).eq('anio', anio)
    } else {
      if (isNaN(n) || n < 0) { alert('Ingresá un número de días válido.'); return }
      const { error } = await supabase.from('vac_dias').upsert({ persona_id: personaId, anio, dias: n }, { onConflict: 'persona_id,anio' })
      if (error) { alert('No se pudo guardar: ' + error.message); return }
    }
    cargar()
  }

  async function guardarMinimo(valor: string) {
    const n = Number(valor)
    if (isNaN(n) || n < 0) return
    await supabase.from('vac_config').upsert({ clave: 'min_presentes', valor: String(n) }, { onConflict: 'clave' })
  }

  async function agregarPersona() {
    const nombre = nuevoNombre.trim()
    if (!nombre) { alert('Escribí el nombre.'); return }
    const { error } = await supabase.from('vac_personas').insert({ nombre })
    if (error) { alert('No se pudo agregar: ' + error.message); return }
    setNuevoNombre(''); setMostrarAlta(false)
    cargar()
  }

  async function quitarPersona(p: any) {
    if (!window.confirm(`¿Sacar a ${p.nombre} de la lista de vacaciones?\n\nSus períodos cargados se conservan.`)) return
    const { error } = await supabase.from('vac_personas').update({ activa: false }).eq('id', p.id)
    if (error) { alert('No se pudo quitar: ' + error.message); return }
    cargar()
  }

  // ---------- pantalla ----------
  if (cargando) return <main className="p-6 w-full text-sm text-slate-500">Cargando…</main>

  if (faltanTablas) {
    return (
      <main className="p-6 w-full">
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 max-w-2xl">
          <p className="font-semibold mb-1">Falta crear las tablas de Vacaciones</p>
          <p>Corré el archivo vacaciones.sql una vez en el SQL Editor de Supabase y recargá esta página.</p>
        </div>
      </main>
    )
  }

  const panelPersona = panel ? personas.find((p) => p.id === panel.personaId) : null
  const panelSolapa = panel ? haySolape(panel.personaId, panel.desde, panel.hasta, panel.modo === 'editar' ? panel.id : undefined) : false

  return (
    <main className="p-6 w-full">
      <div className="flex flex-wrap items-center gap-3 mb-4">
        <h1 className="text-xl font-semibold text-slate-800">Vacaciones</h1>
        <div className="flex items-center gap-1 ml-2">
          <button onClick={() => cambiarMes(-1)} className="px-2.5 py-1 rounded-md border border-slate-300 text-slate-600 hover:bg-slate-100" aria-label="Mes anterior">‹</button>
          <span className="px-3 text-sm font-medium text-slate-700 min-w-[130px] text-center">{MESES[mes]} {anio}</span>
          <button onClick={() => cambiarMes(1)} className="px-2.5 py-1 rounded-md border border-slate-300 text-slate-600 hover:bg-slate-100" aria-label="Mes siguiente">›</button>
        </div>
        <button
          onClick={() => { setAnio(new Date().getFullYear()); setMes(new Date().getMonth()); setAncla(null) }}
          className="text-xs text-slate-500 hover:text-slate-700 underline decoration-dotted"
        >
          Ir a hoy
        </button>
        {canEdit && (
          <button onClick={() => setMostrarAlta(!mostrarAlta)} className="ml-auto text-sm px-3 py-1.5 rounded-md border border-slate-300 text-slate-700 hover:bg-slate-100">
            + Agregar persona
          </button>
        )}
      </div>

      {!canEdit && (
        <div className="mb-4 rounded-lg bg-slate-100 text-slate-600 text-sm px-3 py-2">Solo lectura: las vacaciones las carga el responsable.</div>
      )}

      {canEdit && mostrarAlta && (
        <div className="mb-4 flex flex-wrap items-center gap-2 rounded-xl border border-slate-200 bg-white p-3">
          <input
            value={nuevoNombre}
            onChange={(e) => setNuevoNombre(e.target.value)}
            placeholder="Nombre (por ejemplo, alguien de administración)"
            className="border border-slate-300 rounded-md px-3 py-1.5 text-sm w-72"
          />
          <button onClick={agregarPersona} className="bg-slate-800 text-white rounded-md px-3 py-1.5 text-sm font-medium hover:bg-slate-900">Agregar</button>
          <button onClick={() => setMostrarAlta(false)} className="text-sm text-slate-500 hover:text-slate-700">Cancelar</button>
          <span className="text-xs text-slate-400">Los operarios activos se suman solos.</span>
        </div>
      )}

      <p className="text-sm text-slate-500 mb-3 min-h-[20px]">
        {!canEdit
          ? 'Mirá quién está de vacaciones cada día.'
          : ancla
            ? <>Ahora tocá el <b>último día</b> del período de {personas.find((p) => p.id === ancla.personaId)?.nombre}. Para un solo día, tocalo otra vez. <button onClick={() => setAncla(null)} className="underline decoration-dotted ml-1">Cancelar</button></>
            : 'Tocá el primer día de un período vacío y después el último. Tocá un período ya cargado para editarlo o eliminarlo.'}
      </p>

      {canEdit && panel && panelPersona && (
        <div className="mb-4 rounded-xl border border-slate-300 bg-white p-4 max-w-3xl">
          <p className="text-sm font-semibold text-slate-800 mb-3">
            {panel.modo === 'nuevo' ? 'Nuevo período' : 'Editar período'} · {panelPersona.nombre}
          </p>
          <div className="flex flex-wrap items-end gap-3">
            <label className="text-xs text-slate-500">Desde
              <input type="date" value={panel.desde} onChange={(e) => setPanel({ ...panel, desde: e.target.value })} className="block mt-1 border border-slate-300 rounded-md px-2 py-1.5 text-sm text-slate-800" />
            </label>
            <label className="text-xs text-slate-500">Hasta
              <input type="date" value={panel.hasta} onChange={(e) => setPanel({ ...panel, hasta: e.target.value })} className="block mt-1 border border-slate-300 rounded-md px-2 py-1.5 text-sm text-slate-800" />
            </label>
            <div className="text-sm text-slate-700 pb-2">
              {panel.desde && panel.hasta && panel.hasta >= panel.desde
                ? <b>{diasEntre(panel.desde, panel.hasta)} {diasEntre(panel.desde, panel.hasta) === 1 ? 'día' : 'días'}</b>
                : ''}
            </div>
            <label className="text-xs text-slate-500 flex-1 min-w-[200px]">Nota (opcional)
              <input value={panel.nota} onChange={(e) => setPanel({ ...panel, nota: e.target.value })} placeholder="Por ejemplo, acordado con el encargado" className="block mt-1 w-full border border-slate-300 rounded-md px-3 py-1.5 text-sm text-slate-800" />
            </label>
          </div>
          {panelSolapa && <p className="text-xs text-red-600 mt-2">Esas fechas se pisan con otro período de esta persona.</p>}
          <div className="flex items-center gap-2 mt-3">
            <button onClick={guardarPanel} className="bg-slate-800 text-white rounded-md px-4 py-1.5 text-sm font-medium hover:bg-slate-900">Guardar</button>
            <button onClick={() => setPanel(null)} className="text-sm text-slate-500 hover:text-slate-700 px-2">Cancelar</button>
            {panel.modo === 'editar' && (
              <button onClick={borrarPeriodo} className="ml-auto text-sm text-red-500 hover:text-red-700">Eliminar período</button>
            )}
          </div>
        </div>
      )}

      <div className="rounded-xl border border-slate-200 bg-white p-3 overflow-x-auto">
        <table className="border-separate text-center" style={{ borderSpacing: 1, minWidth: 980 }}>
          <thead>
            <tr className="text-[11px] text-slate-400">
              <th className="text-left font-normal w-[170px]"></th>
              <th className="font-normal w-[84px]">Corresponden {anio}</th>
              {fechasMes.map((f, i) => (
                <th key={f} className="font-normal w-7">{LETRAS[(new Date(anio, mes, i + 1).getDay() + 6) % 7]}</th>
              ))}
              <th className="font-normal w-[56px]">Quedan</th>
            </tr>
            <tr className="text-[11px] text-slate-500">
              <th></th>
              <th></th>
              {fechasMes.map((f, i) => (
                <th key={f} className={`font-normal rounded ${f === hoy ? 'bg-amber-100 text-amber-800 font-semibold' : ''}`}>{i + 1}</th>
              ))}
              <th></th>
            </tr>
          </thead>
          <tbody>
            {personas.length === 0 && (
              <tr><td colSpan={cantDias + 3} className="py-6 text-sm text-slate-400">Todavía no hay personas cargadas.</td></tr>
            )}
            {personas.map((p) => {
              const corresponden = diasCorresponden(p.id, anio)
              const usados = usadosEnAnio(p.id, anio)
              const tomados = usadosEnAnio(p.id, anio, addDias(hoy, -1))
              const quedan = corresponden === null ? null : corresponden - usados
              return (
                <tr key={p.id}>
                  <td className="text-left align-middle pr-2">
                    <div className="flex items-center gap-1">
                      <span className="text-sm text-slate-800 truncate">{p.nombre}</span>
                      {!p.operator_id && <span className="text-[10px] bg-slate-100 text-slate-500 rounded px-1.5 py-0.5">no operario</span>}
                      {canEdit && (
                        <button onClick={() => quitarPersona(p)} className="ml-auto text-slate-300 hover:text-red-500 text-sm leading-none" title="Sacar de la lista" aria-label="Sacar de la lista">×</button>
                      )}
                    </div>
                    <div className="text-[10px] text-slate-400">tomó {tomados} · planificados {usados - tomados}</div>
                  </td>
                  <td>
                    <input
                      key={`${p.id}-${anio}-${corresponden}`}
                      type="number"
                      min={0}
                      defaultValue={corresponden === null ? '' : corresponden}
                      disabled={!canEdit}
                      onBlur={(e) => { if (canEdit && e.target.value !== String(corresponden ?? '')) guardarCorresponden(p.id, e.target.value) }}
                      placeholder="—"
                      className="w-14 text-center rounded-md border border-slate-300 py-1 text-sm disabled:bg-slate-50 disabled:text-slate-500"
                    />
                  </td>
                  {fechasMes.map((f) => {
                    const per = periodoEn(p.id, f)
                    const finde = [0, 6].includes(new Date(ms(f) + 12 * 3600000).getUTCDay())
                    const esAncla = ancla && ancla.personaId === p.id && ancla.fecha === f
                    const color = per
                      ? (f < hoy ? 'bg-emerald-300' : 'bg-sky-300')
                      : finde ? 'bg-slate-200' : 'bg-slate-100'
                    return (
                      <td
                        key={f}
                        onClick={() => tocarDia(p.id, f)}
                        title={per ? `${corta(per.desde)} al ${corta(per.hasta)} · ${diasEntre(per.desde, per.hasta)} días${per.nota ? ' · ' + per.nota : ''}` : ''}
                        className={`h-7 rounded ${color} ${canEdit ? 'cursor-pointer hover:brightness-95' : ''} ${esAncla ? 'ring-2 ring-slate-800' : ''}`}
                      />
                    )
                  })}
                  <td className={`text-sm font-medium ${quedan === null ? 'text-slate-300' : quedan < 0 ? 'text-red-600' : 'text-slate-700'}`}>
                    {quedan === null ? '—' : quedan}
                  </td>
                </tr>
              )
            })}
            <tr>
              <td className="text-left text-xs text-slate-500 pt-2">Presentes</td>
              <td></td>
              {fechasMes.map((f) => {
                const presentes = personas.filter((p) => !periodoEn(p.id, f)).length
                const bajo = minimo > 0 && presentes < minimo
                return (
                  <td key={f} className={`pt-2 text-[11px] ${bajo ? 'text-red-600 font-semibold' : 'text-slate-500'}`}>{presentes}</td>
                )
              })}
              <td></td>
            </tr>
          </tbody>
        </table>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 mt-4 text-xs text-slate-500">
          <span><span className="inline-block w-2.5 h-2.5 rounded-sm bg-emerald-300 mr-1.5 align-middle"></span>Tomada</span>
          <span><span className="inline-block w-2.5 h-2.5 rounded-sm bg-sky-300 mr-1.5 align-middle"></span>Planificada</span>
          <span><span className="inline-block w-2.5 h-2.5 rounded-sm bg-slate-200 mr-1.5 align-middle"></span>Fin de semana</span>
          <label className="flex items-center gap-2 ml-auto">
            Avisar en rojo si hay menos de
            <input
              type="number"
              min={0}
              value={minPresentes}
              disabled={!canEdit}
              onChange={(e) => setMinPresentes(e.target.value)}
              onBlur={(e) => canEdit && guardarMinimo(e.target.value)}
              className="w-14 text-center rounded-md border border-slate-300 py-1 text-sm disabled:bg-slate-50"
            />
            personas presentes (0 = sin aviso)
          </label>
        </div>
      </div>
    </main>
  )
}
