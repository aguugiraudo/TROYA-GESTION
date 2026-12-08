'use client'
import { useEffect, useState, createContext, useContext } from 'react'
import { useRouter, usePathname } from 'next/navigation'
import { createClient } from '@supabase/supabase-js'
import { moduloDe, nivelPara, Nivel } from './accesos'

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
)

type Role = 'perfil_1' | 'perfil_2' | 'perfil_3' | 'perfil_4'

const AuthContext = createContext<{
  role: Role | null
  fullName: string
  logout: () => void
  nivel: Nivel // permiso de este perfil en la página actual: ninguno / ver / editar
  nivelDe: (href: string) => Nivel // permiso en otra página (lo usa el menú)
}>({
  role: null, fullName: '', logout: () => {}, nivel: 'ninguno', nivelDe: () => 'ninguno',
})

export function useAuth() {
  return useContext(AuthContext)
}

export default function AuthGate({ children }: { children: React.ReactNode }) {
  const [role, setRole] = useState<Role | null>(null)
  const [fullName, setFullName] = useState('')
  const [accesos, setAccesos] = useState<{ modulo: string; perfil: string; nivel: string }[]>([])
  const [loading, setLoading] = useState(true)
  const router = useRouter()
  const pathname = usePathname()

  async function checkSession() {
    const { data: { session } } = await supabase.auth.getSession()
    if (!session) {
      if (pathname !== '/login') router.push('/login')
      setLoading(false)
      return
    }
    const { data: userData } = await supabase
      .from('app_users').select('*').eq('id', session.user.id).eq('active', true).maybeSingle()

    if (!userData) {
      await supabase.auth.signOut()
      router.push('/login')
      setLoading(false)
      return
    }
    // Permisos elegidos en la pantalla Accesos. Si la tabla todavía no existe, se usan los permisos de siempre.
    const { data: acc, error: accError } = await supabase.from('acceso_modulos').select('modulo, perfil, nivel')
    setAccesos(accError ? [] : acc || [])
    setRole(userData.role)
    setFullName(userData.full_name)
    setLoading(false)
  }

  useEffect(() => { checkSession() }, [pathname])

  async function logout() {
    await supabase.auth.signOut()
    router.push('/login')
  }

  if (pathname === '/login') return <>{children}</>
  if (loading) return <main className="min-h-screen flex items-center justify-center text-slate-400">Cargando...</main>
  if (!role) return null

  const nivelDe = (href: string): Nivel => nivelPara(href, role, accesos)
  const mod = moduloDe(pathname)
  // La pantalla Accesos es solo del perfil 1. Una dirección que no es un módulo conocido no se bloquea.
  const nivel: Nivel = mod ? nivelDe(mod.href) : pathname.startsWith('/accesos') ? (role === 'perfil_1' ? 'editar' : 'ninguno') : 'editar'

  return (
    <AuthContext.Provider value={{ role, fullName, logout, nivel, nivelDe }}>
      {children}
    </AuthContext.Provider>
  )
}

// Envuelve el contenido de cada página: si el perfil no tiene acceso, muestra un aviso (el menú de arriba queda a la vista)
export function Proteger({ children }: { children: React.ReactNode }) {
  const { nivel } = useAuth()
  const pathname = usePathname()
  if (pathname === '/login') return <>{children}</>
  return nivel === 'ninguno' ? <SinAcceso /> : <>{children}</>
}

function SinAcceso() {
  return (
    <main className="p-6 w-full">
      <div className="max-w-md rounded-xl border border-slate-200 bg-white p-5 mt-6">
        <p className="font-semibold text-slate-800 mb-1">No tenés acceso a esta página</p>
        <p className="text-sm text-slate-500">Si la necesitás, pedile acceso al responsable.</p>
      </div>
    </main>
  )
}
