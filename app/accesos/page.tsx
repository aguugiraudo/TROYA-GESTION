'use client'
import { Fragment, useEffect, useState } from 'react'
import { createClient } from '@supabase/supabase-js'
import { useAuth } from '../components/AuthGate'
import { MODULOS, Nivel, Perfil, nivelPara } from '../components/accesos'

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
)

const COLUMNAS: { perfil: Perfil; titulo: string }[] = [
  { perfil: 'perfil_2', titulo: 'Perfil 2' },
  { perfil: 'perfil_3', titulo: 'Perfil 3' },
  { perfil: 'perfil_4', titulo: 'Perfil 4' },
]

export default function AccesosPage() {
  const { role } = useAuth()
  const [filas, setFilas] = useState<{ modulo: string; perfil: string; nivel: string }[]>([])
  const [usuarios, setUsuarios] = useState<any[]>([])
  const [cargando, setCargando] = useState(true)
  const [faltaTabla, setFaltaTabla] = useState(false)
  const [guardando, setGuardando] = useState<string | null>(null)

  async function cargar() {
    const [a, u] = await Promise.all([
      supabase.from('acceso_modulos').select('modulo, perfil, nivel'),
      supabase.from('app_users').select('full_name, role, active').eq('active', true).order('full_name'),
    ])
    if (a.error) { setFaltaTabla(true); setCargando(false); return }
    setFaltaTabla(false)
    setFilas(a.data || [])
    setUsuarios(u.data || [])
    setCargando(false)
  }
  useEffect(() => { cargar() }, [])

  async function cambiar(href: string, perfil: Perfil, nivel: Nivel) {
    setGuardando(href + perfil)
    const { error } = await supabase.from('acceso_modulos').upsert({ modulo: href, perfil, nivel }, { onConflict: 'modulo,perfil' })
    setGuardando(null)
    if (error) { alert('No se pudo guardar: ' + error.message); return }
    setFilas((prev) => [...prev.filter((f) => !(f.modulo === href && f.perfil === perfil)), { modulo: href, perfil, nivel }])
  }

  async function restablecer() {
    if (!window.confirm('¿Volver todos los permisos a como estaban al empezar?')) return
    const { error } = await supabase.from('acceso_modulos').delete().neq('modulo', '')
    if (error) { alert('No se pudo restablecer: ' + error.message); return }
    setFilas([])
  }

  if (role !== 'perfil_1') return <main className="p-6 text-slate-500">Esta pantalla es solo para el responsable.</main>
  if (cargando) return <main className="p-6 w-full text-sm text-slate-500">Cargando…</main>
  if (faltaTabla) {
    return (
      <main className="p-6 w-full">
        <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900 max-w-2xl">
          <p className="font-semibold mb-1">Falta crear la tabla de accesos</p>
          <p>Corré el archivo accesos.sql una vez en el SQL Editor de Supabase y recargá esta página.</p>
        </div>
      </main>
    )
  }

  const nombres = (perfil: string) => usuarios.filter((u) => u.role === perfil).map((u) => u.full_name)
  const grupos = Array.from(new Set(MODULOS.map((m) => m.grupo)))

  return (
    <main className="p-6 w-full">
      <div className="flex flex-wrap items-center gap-3 mb-1">
        <h1 className="text-xl font-semibold text-slate-800">Accesos</h1>
        {filas.length > 0 && (
          <button onClick={restablecer} className="ml-auto text-xs text-slate-500 hover:text-slate-700 underline decoration-dotted">
            Volver a los permisos originales
          </button>
        )}
      </div>
      <p className="text-sm text-slate-500 mb-4 max-w-3xl">
        Elegí qué puede hacer cada perfil en cada módulo. Los cambios se aplican la próxima vez que esa persona cambie de página o recargue. El perfil 1 siempre tiene acceso a todo.
      </p>

      <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-slate-500 border-b border-slate-200">
              <th className="py-3 pl-4 font-medium">Módulo</th>
              <th className="py-3 px-3 font-medium w-44">
                Perfil 1
                <div className="font-normal text-[11px] text-slate-400">{nombres('perfil_1').join(', ') || '—'}</div>
              </th>
              {COLUMNAS.map((c) => (
                <th key={c.perfil} className="py-3 px-3 font-medium w-44">
                  {c.titulo}
                  <div className="font-normal text-[11px] text-slate-400">{nombres(c.perfil).join(', ') || 'Nadie todavía'}</div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {grupos.map((g) => (
              <Fragment key={g}>
                <tr className="bg-slate-50">
                  <td colSpan={5} className="py-1.5 pl-4 text-xs font-semibold uppercase tracking-wide text-slate-500">{g}</td>
                </tr>
                {MODULOS.filter((m) => m.grupo === g).map((m) => (
                  <tr key={m.href} className="border-b border-slate-100 last:border-0">
                    <td className="py-2 pl-4 text-slate-800">{m.label}</td>
                    <td className="py-2 px-3 text-xs text-slate-400">Todo</td>
                    {COLUMNAS.map((c) => {
                      const actual = nivelPara(m.href, c.perfil, filas)
                      const original = m.defecto[c.perfil as 'perfil_2' | 'perfil_3' | 'perfil_4']
                      const cambiado = !m.fijo && actual !== (!m.edicion && original === 'editar' ? 'ver' : original)
                      return (
                        <td key={c.perfil} className="py-2 px-3">
                          {m.fijo ? (
                            <span className="text-xs text-slate-400">Solo perfil 1</span>
                          ) : (
                            <div className="flex items-center gap-1.5">
                              <select
                                value={actual}
                                disabled={guardando === m.href + c.perfil}
                                onChange={(e) => cambiar(m.href, c.perfil, e.target.value as Nivel)}
                                className={`w-full rounded-md border py-1 px-2 text-sm ${
                                  actual === 'ninguno' ? 'border-slate-300 bg-slate-50 text-slate-400' : actual === 'editar' ? 'border-emerald-300 bg-emerald-50 text-emerald-800' : 'border-sky-300 bg-sky-50 text-sky-800'
                                }`}
                              >
                                <option value="ninguno">Sin acceso</option>
                                <option value="ver">{m.edicion ? 'Solo ver' : 'Con acceso'}</option>
                                {m.edicion && <option value="editar">Ver y editar</option>}
                              </select>
                              {cambiado && <span title="Distinto al original" className="w-1.5 h-1.5 rounded-full bg-amber-500 shrink-0"></span>}
                            </div>
                          )}
                        </td>
                      )
                    })}
                  </tr>
                ))}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-slate-400 mt-3">
        El punto naranja marca lo que cambiaste respecto a los permisos originales. Algunas acciones delicadas siguen siendo solo del perfil 1 (por ejemplo, eliminar registros de mantenimiento, pedir insumos o ver los valores de terciarización).
      </p>
    </main>
  )
}
