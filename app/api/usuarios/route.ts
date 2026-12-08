import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'

export const dynamic = 'force-dynamic'

// Crea un usuario nuevo (mail + contraseña inicial + perfil). Solo lo puede usar el perfil 1.
// Necesita la variable SUPABASE_SERVICE_ROLE_KEY guardada en Vercel (nunca en el código ni en el navegador).
export async function POST(req: Request) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const clave = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !clave) return NextResponse.json({ error: 'FALTA_CLAVE' }, { status: 500 })

  const admin = createClient(url, clave, { auth: { persistSession: false, autoRefreshToken: false } })

  // 1) Quién está pidiendo esto: tiene que ser un perfil 1 activo
  const token = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '')
  if (!token) return NextResponse.json({ error: 'Sesión no válida. Volvé a iniciar sesión.' }, { status: 401 })
  const { data: quien, error: errQuien } = await admin.auth.getUser(token)
  if (errQuien || !quien?.user) return NextResponse.json({ error: 'Sesión no válida. Volvé a iniciar sesión.' }, { status: 401 })
  const { data: yo } = await admin.from('app_users').select('role, active').eq('id', quien.user.id).maybeSingle()
  if (!yo || !yo.active || yo.role !== 'perfil_1') {
    return NextResponse.json({ error: 'Solo el perfil 1 puede crear usuarios.' }, { status: 403 })
  }

  // 2) Datos del usuario nuevo
  let body: any
  try { body = await req.json() } catch { return NextResponse.json({ error: 'Datos no válidos.' }, { status: 400 }) }
  const nombre = String(body?.nombre || '').trim()
  const email = String(body?.email || '').trim().toLowerCase()
  const password = String(body?.password || '')
  const perfil = String(body?.perfil || '')
  if (!nombre) return NextResponse.json({ error: 'Escribí el nombre.' }, { status: 400 })
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return NextResponse.json({ error: 'El mail no es válido.' }, { status: 400 })
  if (password.length < 6) return NextResponse.json({ error: 'La contraseña tiene que tener al menos 6 caracteres.' }, { status: 400 })
  if (!['perfil_1', 'perfil_2', 'perfil_3', 'perfil_4'].includes(perfil)) return NextResponse.json({ error: 'Elegí un perfil.' }, { status: 400 })

  // 3) Crear el acceso (mail + contraseña) ya confirmado, para que pueda entrar enseguida
  const { data: nuevo, error: errCrear } = await admin.auth.admin.createUser({ email, password, email_confirm: true })
  if (errCrear || !nuevo?.user) {
    const m = errCrear?.message || ''
    const yaExiste = /already|registered|exists/i.test(m)
    return NextResponse.json({ error: yaExiste ? 'Ese mail ya está registrado.' : 'No se pudo crear el usuario: ' + m }, { status: 400 })
  }

  // 4) Cargarle el nombre y el perfil
  let { error: errPerfil } = await admin.from('app_users').insert({ id: nuevo.user.id, full_name: nombre, role: perfil, active: true })
  if (errPerfil && /email/i.test(errPerfil.message)) {
    ;({ error: errPerfil } = await admin.from('app_users').insert({ id: nuevo.user.id, full_name: nombre, role: perfil, active: true, email }))
  }
  if (errPerfil) {
    await admin.auth.admin.deleteUser(nuevo.user.id) // si falla, no deja un usuario a medias
    return NextResponse.json({ error: 'No se pudo guardar el perfil: ' + errPerfil.message }, { status: 400 })
  }

  return NextResponse.json({ ok: true, id: nuevo.user.id })
}
