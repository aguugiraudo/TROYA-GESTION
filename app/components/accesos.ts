// Catálogo de módulos y permisos por defecto.
// Lo que se cambia desde la pantalla Accesos se guarda en la tabla acceso_modulos y pisa estos valores.
export type Perfil = 'perfil_1' | 'perfil_2' | 'perfil_3' | 'perfil_4'
export type Nivel = 'ninguno' | 'ver' | 'editar'

export const PERFILES: Perfil[] = ['perfil_1', 'perfil_2', 'perfil_3', 'perfil_4']

export type Modulo = {
  href: string
  label: string
  grupo: string
  edicion: boolean // true = el módulo distingue entre "Ver" y "Editar"; false = solo sin acceso / con acceso
  fijo?: boolean // true = solo el perfil 1, no se puede cambiar
  defecto: { perfil_2: Nivel; perfil_3: Nivel; perfil_4: Nivel }
}

const N: Nivel = 'ninguno'
const V: Nivel = 'ver'
const E: Nivel = 'editar'

export const MODULOS: Modulo[] = [
  { href: '/pedidos', label: 'Pedidos', grupo: 'Producción', edicion: true, defecto: { perfil_2: V, perfil_3: V, perfil_4: N } },
  { href: '/', label: 'Cola de Producción', grupo: 'Producción', edicion: true, defecto: { perfil_2: E, perfil_3: V, perfil_4: V } },
  { href: '/plan-turnos', label: 'Turnos y Operarios', grupo: 'Producción', edicion: true, defecto: { perfil_2: E, perfil_3: V, perfil_4: N } },
  { href: '/vacaciones', label: 'Vacaciones', grupo: 'Producción', edicion: true, defecto: { perfil_2: N, perfil_3: N, perfil_4: N } },
  { href: '/control-general', label: 'Avance de Producción', grupo: 'Producción', edicion: true, defecto: { perfil_2: E, perfil_3: V, perfil_4: V } },
  { href: '/plan-diario', label: 'Plan Diario', grupo: 'Producción', edicion: false, defecto: { perfil_2: V, perfil_3: V, perfil_4: N } },
  { href: '/balance-mensual', label: 'Capacidad Mensual', grupo: 'Producción', edicion: true, defecto: { perfil_2: E, perfil_3: V, perfil_4: N } },
  { href: '/terciarizacion', label: 'Terciarización', grupo: 'Producción', edicion: true, defecto: { perfil_2: E, perfil_3: V, perfil_4: N } },
  { href: '/materia-prima', label: 'Stock MP', grupo: 'Inventario', edicion: true, defecto: { perfil_2: E, perfil_3: V, perfil_4: N } },
  { href: '/insumos', label: 'Insumos', grupo: 'Inventario', edicion: true, defecto: { perfil_2: E, perfil_3: V, perfil_4: N } },
  { href: '/base-datos', label: 'Catálogo de Productos', grupo: 'Ingeniería', edicion: true, defecto: { perfil_2: V, perfil_3: V, perfil_4: N } },
  { href: '/despiece', label: 'Despiece', grupo: 'Ingeniería', edicion: true, defecto: { perfil_2: V, perfil_3: V, perfil_4: N } },
  { href: '/revision-productos', label: 'Revisión de Productos', grupo: 'Ingeniería', edicion: false, defecto: { perfil_2: V, perfil_3: N, perfil_4: N } },
  { href: '/mantenimiento', label: 'Mantenimiento', grupo: 'Mejora continua', edicion: true, defecto: { perfil_2: E, perfil_3: V, perfil_4: N } },
  { href: '/mejora-continua', label: 'Proyectos de mejora', grupo: 'Mejora continua', edicion: true, defecto: { perfil_2: E, perfil_3: V, perfil_4: N } },
  { href: '/historial', label: 'Historial de Órdenes', grupo: 'Reportes', edicion: false, defecto: { perfil_2: V, perfil_3: V, perfil_4: N } },
  { href: '/rendimiento', label: 'Rendimiento de Operarios', grupo: 'Reportes', edicion: true, defecto: { perfil_2: V, perfil_3: V, perfil_4: N } },
  { href: '/caja', label: 'Caja y Chatarra', grupo: 'Reportes', edicion: true, fijo: true, defecto: { perfil_2: N, perfil_3: N, perfil_4: N } },
  { href: '/dashboard', label: 'Dashboard', grupo: 'Reportes', edicion: false, defecto: { perfil_2: N, perfil_3: V, perfil_4: N } },
]

// Qué módulo corresponde a una dirección (por ejemplo /plan-diario/algo -> /plan-diario)
export function moduloDe(pathname: string): Modulo | null {
  return (
    MODULOS.find((m) => (m.href === '/' ? pathname === '/' : pathname === m.href || pathname.startsWith(m.href + '/'))) || null
  )
}

// overrides: filas de la tabla acceso_modulos ({ modulo, perfil, nivel })
export function nivelPara(href: string, perfil: Perfil | null, overrides: { modulo: string; perfil: string; nivel: string }[]): Nivel {
  if (!perfil) return 'ninguno'
  if (perfil === 'perfil_1') return 'editar'
  const m = MODULOS.find((x) => x.href === href)
  if (!m) return 'ninguno'
  if (m.fijo) return 'ninguno'
  const fila = overrides.find((o) => o.modulo === href && o.perfil === perfil)
  let n: Nivel = fila && ['ninguno', 'ver', 'editar'].includes(fila.nivel) ? (fila.nivel as Nivel) : m.defecto[perfil]
  if (!m.edicion && n === 'editar') n = 'ver'
  return n
}
