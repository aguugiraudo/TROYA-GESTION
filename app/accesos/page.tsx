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
  const [pestana, setPestana] = useState<'permisos' | 'usuarios'>('permisos')
  const [miId, setMiId] = useState('')
  const [todos, setTodos] = useState<any[]>([])
  const [mostrarNuevo, setMostrarNuevo] = useState(false)
  const [nNombre, setNNombre] = useState('')
  const [nEmail, setNEmail] = useState('')
  const [nPass, setNPass] = useState('')
  const [nPerfil, setNPerfil] = useState<Perfil>('perfil_3')
  const [creando, setCreando] = useState(false)

  async function cargar() {
    const [a, u, ses] = await Promise.all([
      supabase.from('acceso_modulos').select('modulo, perfil, nivel'),
      supabase.from('app_users').select('*').order('full_name'),
      supabase.auth.getSession(),
    ])
    setMiId(ses.data.session?.user.id || '')
    setTodos(u.data || [])
    setUsuarios((u.data || []).filter((x: any) => x.active))
    if (a.error) { setFaltaTabla(true); setCargando(false); return }
    setFaltaTabla(false)
    setFilas(a.data || [])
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

  async function cambiarPerfilUsuario(u: any, perfil: string) {
    const { error } = await supabase.from('app_users').update({ role: perfil }).eq('id', u.id)
    if (error) { alert('No se pudo cambiar el perfil: ' + error.message); return }
    cargar()
  }

  async function cambiarActivo(u: any, activo: boolean) {
    if (!activo && !window.confirm(`¿Desactivar a ${u.full_name}? Ya no va a poder entrar al sistema.`)) return
    const { error } = await supabase.from('app_users').update({ active: activo }).eq('id', u.id)
    if (error) { alert('No se pudo cambiar: ' + error.message); return }
    cargar()
  }

  async function crearUsuario() {
    if (!nNombre.trim() || !nEmail.trim() || !nPass) { alert('Completá nombre, mail y contraseña.'); return }
    setCreando(true)
    try {
      const { data: ses } = await supabase.auth.getSession()
      const res = await fetch('/api/usuarios', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (ses.session?.access_token || '') },
        body: JSON.stringify({ nombre: nNombre, email: nEmail, password: nPass, perfil: nPerfil }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        if (json.error === 'FALTA_CLAVE') {
          alert('Falta guardar la clave secreta de Supabase en Vercel (variable SUPABASE_SERVICE_ROLE_KEY). Seguí los pasos que te pasó Claude y volvé a intentar.')
        } else {
          alert(json.error || 'No se pudo crear el usuario.')
        }
        return
      }
      setNNombre(''); setNEmail(''); setNPass(''); setNPerfil('perfil_3'); setMostrarNuevo(false)
      cargar()
      alert('Usuario creado. Ya puede entrar con ese mail y esa contraseña.')
    } finally {
      setCreando(false)
    }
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
      <div className="flex gap-1 mb-4 border-b border-slate-200">
        {(['permisos', 'usuarios'] as const).map((t) => (
          <button
            key={t}
            onClick={() => setPestana(t)}
            className={`px-4 py-2 text-sm -mb-px border-b-2 ${pestana === t ? 'border-slate-800 text-slate-900 font-medium' : 'border-transparent text-slate-500 hover:text-slate-700'}`}
          >
            {t === 'permisos' ? 'Permisos por perfil' : 'Usuarios'}
          </button>
        ))}
      </div>

      {pestana === 'usuarios' ? (
        <div>
          <div className="flex items-center gap-3 mb-3">
            <p className="text-sm text-slate-500 max-w-2xl">Quién puede entrar al sistema y con qué perfil. Las contraseñas las ponés vos al crear el usuario, y nadie puede cambiarlas por su cuenta.</p>
            <button onClick={() => setMostrarNuevo(!mostrarNuevo)} className="ml-auto text-sm px-3 py-1.5 rounded-md border border-slate-300 text-slate-700 hover:bg-slate-100 whitespace-nowrap">
              + Nuevo usuario
            </button>
          </div>

          {mostrarNuevo && (
            <div className="mb-4 rounded-xl border border-slate-300 bg-white p-4 max-w-3xl">
              <p className="text-sm font-semibold text-slate-800 mb-3">Nuevo usuario</p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="text-xs text-slate-500">Nombre
                  <input value={nNombre} onChange={(e) => setNNombre(e.target.value)} className="block mt-1 w-full border border-slate-300 rounded-md px-3 py-1.5 text-sm text-slate-800" />
                </label>
                <label className="text-xs text-slate-500">Mail
                  <input type="email" value={nEmail} onChange={(e) => setNEmail(e.target.value)} className="block mt-1 w-full border border-slate-300 rounded-md px-3 py-1.5 text-sm text-slate-800" />
                </label>
                <label className="text-xs text-slate-500">Contraseña inicial (mínimo 6 caracteres)
                  <input value={nPass} onChange={(e) => setNPass(e.target.value)} autoComplete="off" className="block mt-1 w-full border border-slate-300 rounded-md px-3 py-1.5 text-sm text-slate-800" />
                </label>
                <label className="text-xs text-slate-500">Perfil
                  <select value={nPerfil} onChange={(e) => setNPerfil(e.target.value as Perfil)} className="block mt-1 w-full border border-slate-300 rounded-md px-3 py-1.5 text-sm text-slate-800">
                    <option value="perfil_1">Perfil 1</option>
                    <option value="perfil_2">Perfil 2</option>
                    <option value="perfil_3">Perfil 3</option>
                    <option value="perfil_4">Perfil 4</option>
                  </select>
                </label>
              </div>
              <div className="flex items-center gap-2 mt-4">
                <button onClick={crearUsuario} disabled={creando} className="bg-slate-800 text-white rounded-md px-4 py-1.5 text-sm font-medium hover:bg-slate-900 disabled:opacity-60">
                  {creando ? 'Creando…' : 'Crear usuario'}
                </button>
                <button onClick={() => setMostrarNuevo(false)} className="text-sm text-slate-500 hover:text-slate-700 px-2">Cancelar</button>
              </div>
            </div>
          )}

          <div className="rounded-xl border border-slate-200 bg-white overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-slate-500 border-b border-slate-200">
                  <th className="py-3 pl-4 font-medium">Nombre</th>
                  <th className="py-3 px-3 font-medium w-44">Perfil</th>
                  <th className="py-3 px-3 font-medium w-40">Estado</th>
                </tr>
              </thead>
              <tbody>
                {todos.map((u) => {
                  const yoMismo = u.id === miId
                  return (
                    <tr key={u.id} className={`border-b border-slate-100 last:border-0 ${u.active ? '' : 'opacity-60'}`}>
                      <td className="py-2 pl-4 text-slate-800">
                        {u.full_name}{yoMismo && <span className="text-xs text-slate-400"> (vos)</span>}
                        {u.email && <div className="text-xs text-slate-400">{u.email}</div>}
                      </td>
                      <td className="py-2 px-3">
                        <select
                          value={u.role}
                          disabled={yoMismo}
                          onChange={(e) => cambiarPerfilUsuario(u, e.target.value)}
                          className="w-full rounded-md border border-slate-300 py-1 px-2 text-sm disabled:bg-slate-50 disabled:text-slate-400"
                        >
                          <option value="perfil_1">Perfil 1</option>
                          <option value="perfil_2">Perfil 2</option>
                          <option value="perfil_3">Perfil 3</option>
                          <option value="perfil_4">Perfil 4</option>
                        </select>
                      </td>
                      <td className="py-2 px-3">
                        <select
                          value={u.active ? 'si' : 'no'}
                          disabled={yoMismo}
                          onChange={(e) => cambiarActivo(u, e.target.value === 'si')}
                          className="w-full rounded-md border border-slate-300 py-1 px-2 text-sm disabled:bg-slate-50 disabled:text-slate-400"
                        >
                          <option value="si">Activo</option>
                          <option value="no">Desactivado</option>
                        </select>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      ) : (
      <>
      <p className="text-sm text-slate-500 mb-4 max-w-3xl">
        Elegí qué puede hacer cada perfil en cada módulo: no entrar, solo ver o también editar. Los cambios se aplican la próxima vez que esa persona cambie de página o recargue. El perfil 1 siempre tiene acceso a todo.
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
                                <option value="ver">Ver</option>
                                {m.edicion && <option value="editar">Editar</option>}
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
      </>
      )}
    </main>
  )
}
