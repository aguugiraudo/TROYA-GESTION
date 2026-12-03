'use client'
import { useEffect, useMemo, useState } from 'react'
import { createClient } from '@supabase/supabase-js'

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
)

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
function cuandoTexto(it: any) {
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
export default function HojasPanel({ canEdit }: { canEdit: boolean }) {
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
                        {!esTourSel && <td className="px-3 py-2 text-slate-500 text-xs">{cuandoTexto(it)}</td>}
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
