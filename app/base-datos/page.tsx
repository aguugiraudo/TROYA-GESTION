'use client'
import { useEffect, useState } from 'react'
import { createClient } from '@supabase/supabase-js'
import { useAuth } from '../components/AuthGate'

const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
)

export default function CatalogoProductosPage() {
  const { role, nivel } = useAuth()
  const canEdit = nivel === 'editar'

  const [products, setProducts] = useState<any[]>([])
  const [sectors, setSectors] = useState<any[]>([])
  const [matrix, setMatrix] = useState<any[]>([])

  const [search, setSearch] = useState('')
  const [selectedProduct, setSelectedProduct] = useState<any | null>(null)

  const [productTimes, setProductTimes] = useState<any[]>([])
  const [components, setComponents] = useState<any[]>([])
  const [componentTimes, setComponentTimes] = useState<any[]>([])

  const [newProductCode, setNewProductCode] = useState('')
  const [newProductName, setNewProductName] = useState('')
  const [showNewProduct, setShowNewProduct] = useState(false)

  const [emptySectorInput, setEmptySectorInput] = useState<Record<string, string>>({})
  const [modalSector, setModalSector] = useState<{ id: string; name: string } | null>(null)
  const [newComponentName, setNewComponentName] = useState('')
  const [newComponentQty, setNewComponentQty] = useState('1')
  const [newComponentTime, setNewComponentTime] = useState('')

  const [showDeleteModal, setShowDeleteModal] = useState(false)
  const [deleteConfirmText, setDeleteConfirmText] = useState('')

  const [timeHistoryModal, setTimeHistoryModal] = useState<{ catalogTimeId: string; entries: any[] } | null>(null)

  const [laserLotes, setLaserLotes] = useState<any[]>([])
  const [laserModalOpen, setLaserModalOpen] = useState(false)
  const [laserModalLoteId, setLaserModalLoteId] = useState<string | null>(null)
  const [laserModalQty, setLaserModalQty] = useState<number>(0)
  const [laserEspesores, setLaserEspesores] = useState<{ id: string | null; espesor_mm: string; material: string; nidos: { id: string | null; minutos: string; cargaDescarga: string }[] }[]>([])
  const [laserLoading, setLaserLoading] = useState(false)
  const [laserReport, setLaserReport] = useState<{ rows: any[]; loading: boolean } | null>(null)

  // Aviso de descuadre entre el tiempo unitario que da el desglose y el tiempo cargado en el Catálogo
  const [laserMismatch, setLaserMismatch] = useState<{ computed: number; catalogValue: number | null; catalogRowId: string | null; catalogSectorId: string } | null>(null)

  const [loading, setLoading] = useState(true)
  const [editingProductName, setEditingProductName] = useState(false)
  const [editingProductCode, setEditingProductCode] = useState(false)

  async function fetchOverview() {
    const { data: productsData } = await supabase.from('products').select('*').order('name')
    setProducts(productsData || [])
    const { data: sectorsData } = await supabase.from('sectors').select('*').order('sequence_no')
    setSectors(sectorsData || [])
    const { data: matrixData } = await supabase.from('product_sector_times').select('*')
    setMatrix(matrixData || [])
  }

  async function fetchProductDetail(productId: string) {
    const { data: timesData } = await supabase
      .from('catalog_times').select('*').eq('target_type', 'product').eq('product_id', productId)
    setProductTimes(timesData || [])

    const { data: compsData } = await supabase
      .from('components').select('*').eq('product_id', productId).order('name')
    setComponents(((compsData || []) as any[]).slice().sort((a: any, b: any) => (a.orden ?? 9999) - (b.orden ?? 9999) || String(a.name).localeCompare(String(b.name))))

    const compIds = (compsData || []).map((c: any) => c.id)
    if (compIds.length > 0) {
      const { data: compTimesData } = await supabase
        .from('catalog_times').select('*').eq('target_type', 'component').in('component_id', compIds)
      setComponentTimes(compTimesData || [])
    } else {
      setComponentTimes([])
    }
  }

  useEffect(() => {
    setLoading(true)
    fetchOverview().then(() => setLoading(false))
  }, [])

  async function selectProduct(p: any) {
    setSelectedProduct(p)
    setLoading(true)
    await fetchProductDetail(p.id)
    await fetchLaserLotes(p.id)
    setLoading(false)
  }

  function backToMatrix() {
    setSelectedProduct(null)
    setLaserLotes([])
    fetchOverview()
  }

  async function fetchLaserLotes(productId: string) {
    const { data } = await supabase.from('laser_lotes').select('*').eq('product_id', productId).order('lote_qty')
    setLaserLotes(data || [])
  }

  // Ubica el sector "Corte Láser" (por nombre) y el catalog_time de tipo producto para el producto actual en ese sector
  function findLaserSector() {
    return sectors.find((s) => s.name.toLowerCase().includes('láser') || s.name.toLowerCase().includes('laser'))
  }
  function findLaserCatalogRow() {
    const laserSector = findLaserSector()
    if (!laserSector) return { sector: null, row: null }
    const row = productTimes.find((t) => t.sector_id === laserSector.id)
    return { sector: laserSector, row }
  }

  function openNewLaserLote() {
    const input = prompt('Cantidad del lote (ej: 8)')
    if (!input) return
    const qty = parseInt(input, 10)
    if (!qty || qty <= 0) { alert('Ingresá una cantidad válida.'); return }

    const existing = laserLotes.find((l) => l.lote_qty === qty)
    if (existing) { openExistingLaserLote(existing); return }

    setLaserModalLoteId(null)
    setLaserModalQty(qty)
    setLaserEspesores([{ id: null, espesor_mm: '', material: '', nidos: [{ id: null, minutos: '', cargaDescarga: '' }] }])
    setLaserModalOpen(true)
  }

  async function openExistingLaserLote(lote: any) {
    setLaserLoading(true)
    setLaserModalLoteId(lote.id)
    setLaserModalQty(lote.lote_qty)
    setLaserModalOpen(true)

    const { data: espesores } = await supabase
      .from('laser_espesores').select('*').eq('laser_lote_id', lote.id).order('espesor_mm')
    const loaded = []
    for (const esp of espesores || []) {
      const { data: nidos } = await supabase
        .from('laser_nidos').select('*').eq('laser_espesor_id', esp.id).order('numero')
      loaded.push({
        id: esp.id,
        espesor_mm: String(esp.espesor_mm),
        material: esp.material || '',
        nidos: (nidos || []).map((n: any) => ({ id: n.id, minutos: String(n.standard_time_minutes), cargaDescarga: String(n.carga_descarga_minutes ?? 0) })),
      })
    }
    setLaserEspesores(loaded.length > 0 ? loaded : [{ id: null, espesor_mm: '', material: '', nidos: [{ id: null, minutos: '', cargaDescarga: '' }] }])
    setLaserLoading(false)
  }

  function addEspesorRow() {
    setLaserEspesores((prev) => [...prev, { id: null, espesor_mm: '', material: '', nidos: [{ id: null, minutos: '', cargaDescarga: '' }] }])
  }

  function removeEspesorRow(index: number) {
    setLaserEspesores((prev) => prev.filter((_, i) => i !== index))
  }

  function updateEspesorMm(index: number, value: string) {
    setLaserEspesores((prev) => prev.map((e, i) => (i === index ? { ...e, espesor_mm: value } : e)))
  }

  function updateEspesorMaterial(index: number, value: string) {
    setLaserEspesores((prev) => prev.map((e, i) => (i === index ? { ...e, material: value } : e)))
  }

  function addNidoRow(espesorIndex: number) {
    setLaserEspesores((prev) => prev.map((e, i) =>
      i === espesorIndex ? { ...e, nidos: [...e.nidos, { id: null, minutos: '', cargaDescarga: '' }] } : e
    ))
  }

  function removeNidoRow(espesorIndex: number, nidoIndex: number) {
    setLaserEspesores((prev) => prev.map((e, i) =>
      i === espesorIndex ? { ...e, nidos: e.nidos.filter((_, ni) => ni !== nidoIndex) } : e
    ))
  }

  function updateNidoMinutos(espesorIndex: number, nidoIndex: number, value: string) {
    setLaserEspesores((prev) => prev.map((e, i) =>
      i === espesorIndex ? { ...e, nidos: e.nidos.map((n, ni) => (ni === nidoIndex ? { ...n, minutos: value } : n)) } : e
    ))
  }

  function updateNidoCargaDescarga(espesorIndex: number, nidoIndex: number, value: string) {
    setLaserEspesores((prev) => prev.map((e, i) =>
      i === espesorIndex ? { ...e, nidos: e.nidos.map((n, ni) => (ni === nidoIndex ? { ...n, cargaDescarga: value } : n)) } : e
    ))
  }

  // Suma minutos de corte + carga/descarga de TODOS los nidos cargados, / cantidad del lote = tiempo unitario de Láser
  function computeUnitTime() {
    let totalMin = 0
    laserEspesores.forEach((esp) => {
      esp.nidos.forEach((n) => {
        if (!n.minutos) return
        totalMin += parseFloat(n.minutos) + parseFloat(n.cargaDescarga || '0')
      })
    })
    if (laserModalQty <= 0) return 0
    return Math.round((totalMin / laserModalQty) * 100) / 100
  }

  // Los nidos que se quitan pueden estar vinculados a tareas del plan: se desvinculan (la tarea se conserva) antes de borrar
  async function liberarNidos(ids: string[]) {
    if (ids.length === 0) return null
    const { error } = await supabase.from('operator_daily_tasks').update({ laser_nido_id: null }).in('laser_nido_id', ids)
    return error ? error.message : null
  }

  async function saveLaserLote() {
    if (!selectedProduct) return
    setLaserLoading(true)

    let loteId = laserModalLoteId
    if (!loteId) {
      // upsert: si por algún motivo ya existía un lote con este producto+cantidad, lo reusa en vez de fallar
      const { data, error } = await supabase.from('laser_lotes')
        .upsert({ product_id: selectedProduct.id, lote_qty: laserModalQty }, { onConflict: 'product_id,lote_qty' })
        .select().single()
      if (error) { alert('Error al guardar el lote: ' + error.message); setLaserLoading(false); return }
      loteId = data.id
    }

    // Guarda "en el lugar" (update/insert) sin borrar todo antes: así nunca se pierden datos si algo falla
    // y se conservan los ids (las tareas del plan que apuntan a un nido no se rompen).
    const errores: string[] = []
    const { data: espBD } = await supabase.from('laser_espesores').select('id').eq('laser_lote_id', loteId)
    const espIdsBD: string[] = (espBD || []).map((e: any) => e.id)
    const espIdsKeep: string[] = []

    for (const esp of laserEspesores) {
      if (!esp.espesor_mm) continue
      const espPayload = { laser_lote_id: loteId, espesor_mm: parseFloat(esp.espesor_mm), material: esp.material.trim() || null }
      let espId: string | null = esp.id
      if (espId) {
        const { error } = await supabase.from('laser_espesores').update(espPayload).eq('id', espId)
        if (error) { errores.push('Espesor ' + esp.espesor_mm + ' mm: ' + error.message); continue }
      } else {
        const { data: espData, error } = await supabase.from('laser_espesores').insert(espPayload).select().single()
        if (error || !espData) { errores.push('Espesor ' + esp.espesor_mm + ' mm: ' + (error?.message || 'no se pudo crear')); continue }
        espId = espData.id
      }
      espIdsKeep.push(espId as string)

      const { data: nidosBD } = await supabase.from('laser_nidos').select('id').eq('laser_espesor_id', espId)
      const nidoIdsBD: string[] = (nidosBD || []).map((n: any) => n.id)
      const nidoIdsKeep: string[] = []
      let numero = 0
      for (const n of esp.nidos) {
        if (!n.minutos) continue
        numero++
        const nPayload = {
          laser_espesor_id: espId, numero,
          standard_time_minutes: parseFloat(n.minutos),
          carga_descarga_minutes: parseFloat(n.cargaDescarga || '0') || 0,
        }
        if (n.id) {
          const { error } = await supabase.from('laser_nidos').update(nPayload).eq('id', n.id)
          if (error) errores.push('Nido ' + numero + ' (' + esp.espesor_mm + ' mm): ' + error.message)
          else nidoIdsKeep.push(n.id)
        } else {
          const { data: nd, error } = await supabase.from('laser_nidos').insert(nPayload).select().single()
          if (error || !nd) errores.push('Nido ' + numero + ' (' + esp.espesor_mm + ' mm): ' + (error?.message || 'no se pudo crear'))
          else nidoIdsKeep.push(nd.id)
        }
      }
      const nidosABorrar = nidoIdsBD.filter((id) => !nidoIdsKeep.includes(id))
      if (nidosABorrar.length > 0) {
        const libErr = await liberarNidos(nidosABorrar)
        if (libErr) errores.push('No se pudieron desvincular tareas de nidos eliminados: ' + libErr)
        const { error } = await supabase.from('laser_nidos').delete().in('id', nidosABorrar)
        if (error) errores.push('No se pudieron quitar nidos eliminados: ' + error.message)
      }
    }

    const espABorrar = espIdsBD.filter((id) => !espIdsKeep.includes(id))
    if (espABorrar.length > 0) {
      const { data: nidosDeEsp } = await supabase.from('laser_nidos').select('id').in('laser_espesor_id', espABorrar)
      const libErr = await liberarNidos((nidosDeEsp || []).map((n: any) => n.id))
      if (libErr) errores.push('No se pudieron desvincular tareas de nidos eliminados: ' + libErr)
      const { error } = await supabase.from('laser_espesores').delete().in('id', espABorrar)
      if (error) errores.push('No se pudieron quitar espesores eliminados: ' + error.message)
    }

    if (errores.length > 0) {
      alert('Hubo errores al guardar el desglose (lo que sí se pudo guardar quedó guardado):\n\n' + errores.join('\n'))
      setLaserLoading(false)
      openExistingLaserLote({ id: loteId, lote_qty: laserModalQty })
      fetchLaserLotes(selectedProduct.id)
      return
    }

    setLaserLoading(false)
    fetchLaserLotes(selectedProduct.id)

    // Validar contra el Catálogo
    const computed = computeUnitTime()
    const { sector, row } = findLaserCatalogRow()
    if (sector) {
      const catalogValue = row ? Number(row.standard_time_minutes) : null
      if (catalogValue == null || Math.abs(catalogValue - computed) > 0.05) {
        setLaserMismatch({ computed, catalogValue, catalogRowId: row?.id ?? null, catalogSectorId: sector.id })
        return // no cierra el modal todavía — primero se resuelve el aviso
      }
    }

    setLaserModalOpen(false)
  }

  async function resolveLaserMismatchUpdateCatalog() {
    if (!laserMismatch || !selectedProduct) return
    if (laserMismatch.catalogRowId) {
      const { error } = await supabase.from('catalog_times').update({ standard_time_minutes: laserMismatch.computed }).eq('id', laserMismatch.catalogRowId)
      if (error) { alert('No se pudo actualizar el tiempo en el Catálogo: ' + error.message); return }
      await logTimeHistory(laserMismatch.catalogRowId, laserMismatch.catalogValue, laserMismatch.computed)
    } else {
      const { error } = await supabase.from('catalog_times').insert({
        sector_id: laserMismatch.catalogSectorId, target_type: 'product', product_id: selectedProduct.id,
        standard_time_minutes: laserMismatch.computed,
      })
      if (error) { alert('No se pudo crear el tiempo en el Catálogo: ' + error.message); return }
    }
    setLaserMismatch(null)
    setLaserModalOpen(false)
    fetchProductDetail(selectedProduct.id)
  }

  function resolveLaserMismatchKeepEditing() {
    setLaserMismatch(null)
    // el modal del desglose queda abierto para que sigan ajustando los nidos
  }

  async function deleteLaserLote() {
    if (!laserModalLoteId) return
    if (!confirm('¿Eliminar este lote completo, con todos sus espesores y nidos?')) return
    setLaserLoading(true)
    // Desvincula las tareas del plan que apunten a nidos de este lote (la tarea se conserva)
    const { data: esps } = await supabase.from('laser_espesores').select('id').eq('laser_lote_id', laserModalLoteId)
    const espIds = (esps || []).map((e: any) => e.id)
    if (espIds.length > 0) {
      const { data: nids } = await supabase.from('laser_nidos').select('id').in('laser_espesor_id', espIds)
      const libErr = await liberarNidos((nids || []).map((n: any) => n.id))
      if (libErr) { alert('No se pudieron desvincular las tareas del plan: ' + libErr); setLaserLoading(false); return }
    }
    const { error } = await supabase.from('laser_lotes').delete().eq('id', laserModalLoteId)
    setLaserLoading(false)
    if (error) { alert('No se pudo eliminar el lote: ' + error.message); return }
    setLaserModalOpen(false)
    if (selectedProduct) fetchLaserLotes(selectedProduct.id)
  }

  // ---------- Reporte: tiempo de corte vs carga/descarga ----------
  async function openLaserReport() {
    setLaserReport({ rows: [], loading: true })
    const { data, error } = await supabase
      .from('laser_lotes')
      .select('id, lote_qty, products(code, name), laser_espesores(id, espesor_mm, material, laser_nidos(standard_time_minutes, carga_descarga_minutes))')
    if (error) { alert('No se pudo armar el reporte: ' + error.message); setLaserReport(null); return }
    const rows = (data || []).map((l: any) => {
      let corte = 0, carga = 0, nidos = 0
      const keys: Record<string, number> = {}
      let duplicado = false
      for (const e of l.laser_espesores || []) {
        const k = String(e.espesor_mm) + '|' + (e.material || '')
        keys[k] = (keys[k] || 0) + 1
        if (keys[k] > 1) duplicado = true
        for (const n of e.laser_nidos || []) {
          corte += Number(n.standard_time_minutes) || 0
          carga += Number(n.carga_descarga_minutes) || 0
          nidos++
        }
      }
      const total = corte + carga
      const qty = Number(l.lote_qty) || 1
      return {
        codigo: l.products?.code || '', producto: l.products?.name || '(sin producto)', lote: qty, nidos,
        corte, carga, total, pct: total > 0 ? (carga / total) * 100 : 0,
        corteUnit: corte / qty, cargaUnit: carga / qty, duplicado,
      }
    }).sort((a: any, b: any) => b.pct - a.pct)
    setLaserReport({ rows, loading: false })
  }

  async function exportLaserReport() {
    if (!laserReport) return
    const XLSX = await import('xlsx')
    const header = ['C\u00F3digo', 'Producto', 'Lote (u.)', 'Nidos', 'Corte (min)', 'Carga/descarga (min)', 'Total (min)', '% carga/descarga', 'Corte por unidad (min)', 'Carga/descarga por unidad (min)', 'Aviso']
    const r2 = (n: number) => Math.round(n * 100) / 100
    const body = laserReport.rows.map((r: any) => [r.codigo, r.producto, r.lote, r.nidos, r2(r.corte), r2(r.carga), r2(r.total), r2(r.pct), r2(r.corteUnit), r2(r.cargaUnit), r.duplicado ? 'Posible espesor duplicado' : ''])
    const t = laserReport.rows.reduce((a: any, r: any) => ({ corte: a.corte + r.corte, carga: a.carga + r.carga }), { corte: 0, carga: 0 })
    const tot = t.corte + t.carga
    body.push([], ['', 'TOTAL GENERAL', '', '', r2(t.corte), r2(t.carga), r2(tot), tot > 0 ? r2((t.carga / tot) * 100) : 0, '', '', ''])
    const ws = XLSX.utils.aoa_to_sheet([header, ...body])
    ws['!cols'] = [{ wch: 10 }, { wch: 38 }, { wch: 10 }, { wch: 8 }, { wch: 14 }, { wch: 22 }, { wch: 12 }, { wch: 18 }, { wch: 22 }, { wch: 30 }, { wch: 26 }]
    const wb = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(wb, ws, 'Corte vs carga-descarga')
    XLSX.writeFile(wb, 'laser_corte_vs_carga_descarga.xlsx')
  }

  const filteredProducts = search.length > 0
    ? products.filter((p) => p.name.toLowerCase().includes(search.toLowerCase()) || p.code.includes(search))
    : products

  async function createProduct() {
    if (!newProductCode.trim() || !newProductName.trim()) {
      alert('Completá código y nombre.')
      return
    }
    const { error } = await supabase.from('products').insert({ code: newProductCode.trim(), name: newProductName.trim() })
    if (error) { alert('Error al crear el producto: ' + error.message); return }
    setNewProductCode(''); setNewProductName(''); setShowNewProduct(false)
    fetchOverview()
  }

  function openDeleteModal() {
    setDeleteConfirmText('')
    setShowDeleteModal(true)
  }

  async function confirmDeleteProduct() {
    if (!selectedProduct) return
    if (deleteConfirmText.trim() !== selectedProduct.name) return
    const { error } = await supabase.from('products').delete().eq('id', selectedProduct.id)
    if (error) {
      alert('No se pudo eliminar: probablemente ya tiene Órdenes de Producción creadas. Detalle: ' + error.message)
      return
    }
    setShowDeleteModal(false)
    setSelectedProduct(null)
    fetchOverview()
  }

  async function saveCategory(value: string) {
    if (!selectedProduct) return
    await supabase.from('products').update({ category: value || 'OTROS' }).eq('id', selectedProduct.id)
    setSelectedProduct({ ...selectedProduct, category: value || 'OTROS' })
  }

  async function savePrice(value: string) {
    if (!selectedProduct) return
    const val = value ? parseFloat(value) : null
    await supabase.from('products').update({ price: val }).eq('id', selectedProduct.id)
    setSelectedProduct({ ...selectedProduct, price: val })
  }

  async function saveProductName(value: string) {
    if (!selectedProduct || !value.trim()) return
    const { error } = await supabase.from('products').update({ name: value.trim() }).eq('id', selectedProduct.id)
    if (error) { alert('Error al renombrar el producto: ' + error.message); return }
    setSelectedProduct({ ...selectedProduct, name: value.trim() })
    setEditingProductName(false)
  }

  async function saveProductCode(value: string) {
    if (!selectedProduct || !value.trim()) return
    const { error } = await supabase.from('products').update({ code: value.trim() }).eq('id', selectedProduct.id)
    if (error) { alert('Error al cambiar el código (puede que ya exista otro producto con ese código): ' + error.message); return }
    setSelectedProduct({ ...selectedProduct, code: value.trim() })
    setEditingProductCode(false)
  }

  function sectorInfo(sectorId: string) {
    const productRow = productTimes.find((t) => t.sector_id === sectorId)
    const compRows = componentTimes.filter((t) => t.sector_id === sectorId)
    return { productRow, compRows }
  }

  // Registra en el historial (standard_time_updates) cada cambio de un tiempo del Catálogo hecho desde esta pantalla
  async function logTimeHistory(catalogTimeId: string, oldMinutes: number | null, newMinutes: number) {
    if (oldMinutes == null || Math.abs(Number(oldMinutes) - newMinutes) < 0.005) return
    const { error } = await supabase.from('standard_time_updates').insert({
      catalog_time_id: catalogTimeId, old_minutes: Number(oldMinutes), new_minutes: newMinutes,
    })
    if (error) alert('El tiempo se guardó, pero no se pudo registrar en el historial: ' + error.message)
  }

  // Quita del todo el tiempo del producto en un sector (la base no admite 0 minutos, por eso se borra)
  async function quitarTiempoProducto(rowId: string) {
    if (!selectedProduct) return
    if (!window.confirm('¿Quitar el tiempo de este sector para este producto?\n\nSe borra el tiempo y su historial de cambios.')) {
      fetchProductDetail(selectedProduct.id)
      return
    }
    await supabase.from('standard_time_updates').delete().eq('catalog_time_id', rowId)
    const { error } = await supabase.from('catalog_times').delete().eq('id', rowId)
    if (error) {
      // Si tiene tareas del día asociadas no se puede borrar: queda en un valor mínimo que el sistema ignora
      const { error: e2 } = await supabase.from('catalog_times').update({ standard_time_minutes: 0.01 }).eq('id', rowId)
      if (e2) alert('No se pudo quitar el tiempo: ' + error.message)
      else alert('Este tiempo tiene tareas del día asociadas en Turnos y Operarios, así que no se pudo borrar del todo. Quedó en 0,01 minutos, que el sistema ignora.')
    }
    fetchProductDetail(selectedProduct.id)
  }

  async function saveProductTime(sectorId: string, existingId: string | null, minutes: number) {
    if (!selectedProduct) return
    if (existingId && !(minutes > 0)) { quitarTiempoProducto(existingId); return }
    if (!existingId && !(minutes > 0)) { alert('Ingresá un tiempo mayor a 0.'); return }
    if (existingId) {
      const oldMin = productTimes.find((t) => t.id === existingId)?.standard_time_minutes ?? null
      const { error } = await supabase.from('catalog_times').update({ standard_time_minutes: minutes }).eq('id', existingId)
      if (error) { alert('No se pudo guardar el tiempo: ' + error.message); return }
      await logTimeHistory(existingId, oldMin, minutes)
    } else {
      await supabase.from('catalog_times').insert({
        sector_id: sectorId, target_type: 'product', product_id: selectedProduct.id, standard_time_minutes: minutes,
      })
    }
    fetchProductDetail(selectedProduct.id)
  }

  async function saveComponentTime(rowId: string, minutes: number) {
    if (!(minutes > 0)) {
      alert('El tiempo tiene que ser mayor a 0. Para sacar una pieza usá el botón Eliminar.')
      if (selectedProduct) fetchProductDetail(selectedProduct.id)
      return
    }
    const oldMin = componentTimes.find((t) => t.id === rowId)?.standard_time_minutes ?? null
    const { error } = await supabase.from('catalog_times').update({ standard_time_minutes: minutes }).eq('id', rowId)
    if (error) { alert('No se pudo guardar el tiempo: ' + error.message); return }
    await logTimeHistory(rowId, oldMin, minutes)
    if (selectedProduct) fetchProductDetail(selectedProduct.id)
  }

  async function saveComponentQty(componentId: string, qty: number) {
    await supabase.from('components').update({ qty_per_product: qty }).eq('id', componentId)
    if (selectedProduct) fetchProductDetail(selectedProduct.id)
  }

  async function renameComponent(componentId: string, nombre: string, actual: string) {
    const n = nombre.trim()
    if (!n || n === actual) return
    const { error } = await supabase.from('components').update({ name: n }).eq('id', componentId)
    if (error) { alert('No se pudo cambiar el nombre: ' + error.message); return }
    if (selectedProduct) fetchProductDetail(selectedProduct.id)
  }

  async function deleteComponentFromSector(catalogTimeId: string, componentId: string, nombre: string, sectorName: string) {
    const otrosSectores = componentTimes.filter((t) => t.component_id === componentId && t.id !== catalogTimeId).length
    const msg = otrosSectores > 0
      ? `¿Quitar "${nombre}" del sector ${sectorName}?\n\nEl componente sigue existiendo en otros sectores.`
      : `¿Eliminar "${nombre}"?\n\nSolo estaba en ${sectorName}, así que el componente se borra por completo.`
    if (!window.confirm(msg)) return
    const { error } = await supabase.from('catalog_times').delete().eq('id', catalogTimeId)
    if (error) {
      alert('No se pudo eliminar: ' + error.message + '\n\nSi ya tiene órdenes o tareas cargadas, no se puede borrar. En ese caso ponele 0 minutos o cambiale el nombre.')
      return
    }
    if (otrosSectores === 0) {
      const { error: e2 } = await supabase.from('components').delete().eq('id', componentId)
      if (e2) alert('Se quitó el tiempo, pero el componente no se pudo borrar: ' + e2.message)
    }
    if (selectedProduct) fetchProductDetail(selectedProduct.id)
  }

  // Cambia de lugar dos piezas (la que se toca y su vecina): se intercambia su número de orden.
  async function moverComponente(idA: string, idB?: string) {
    if (!idB || !selectedProduct) return
    // se numeran todas las piezas del producto en el orden actual, así no hay números repetidos ni vacíos
    const nuevo = components.map((c, i) => ({ id: c.id, orden: i + 1 }))
    const a = nuevo.find((x) => x.id === idA); const b = nuevo.find((x) => x.id === idB)
    if (!a || !b) return
    const tmp = a.orden; a.orden = b.orden; b.orden = tmp
    for (const x of nuevo) {
      const { error } = await supabase.from('components').update({ orden: x.orden }).eq('id', x.id)
      if (error) { alert('No se pudo guardar el orden. ¿Corriste el SQL de orden de piezas? ' + error.message); return }
    }
    fetchProductDetail(selectedProduct.id)
  }

  async function addComponent() {
    if (!selectedProduct || !modalSector) return
    if (!newComponentName.trim() || !newComponentTime) {
      alert('Completá nombre y tiempo del componente.')
      return
    }
    const codeSlug = newComponentName.trim().toUpperCase().replace(/\s+/g, '-') + '-' + Date.now().toString().slice(-4)
    const { data: comp, error: e1 } = await supabase.from('components').insert({
      product_id: selectedProduct.id, code: codeSlug, name: newComponentName.trim(),
      qty_per_product: parseFloat(newComponentQty || '1'),
      ...(components.some((c: any) => 'orden' in c) ? { orden: components.length + 1 } : {}),
    }).select().single()
    if (e1) { alert('Error al crear el componente: ' + e1.message); return }

    await supabase.from('catalog_times').insert({
      sector_id: modalSector.id, target_type: 'component', component_id: comp.id,
      standard_time_minutes: parseFloat(newComponentTime),
    })

    setNewComponentName(''); setNewComponentQty('1'); setNewComponentTime('')
    fetchProductDetail(selectedProduct.id)
  }

  async function openTimeHistory(catalogTimeId: string) {
    const { data } = await supabase
      .from('standard_time_updates')
      .select('*, operators(full_name)')
      .eq('catalog_time_id', catalogTimeId)
      .order('created_at', { ascending: false })
    setTimeHistoryModal({ catalogTimeId, entries: data || [] })
  }

  const matrixByProduct: Record<string, Record<string, number | null>> = {}
  matrix.forEach((row) => {
    if (!matrixByProduct[row.product_id]) matrixByProduct[row.product_id] = {}
    matrixByProduct[row.product_id][row.sector_id] = row.total_minutes
  })

  function totalHoursFor(productId: string) {
    const bySector = matrixByProduct[productId] || {}
    const totalMin = Object.values(bySector).reduce((sum: number, v) => sum + (v || 0), 0)
    return Math.round((totalMin / 60) * 100) / 100
  }

  if (loading && !selectedProduct && products.length === 0) return <main className="p-6 text-slate-500">Cargando...</main>

  return (
    <main className="p-6 max-w-6xl mx-auto">
      <h1 className="text-2xl font-semibold text-slate-800 mb-1">Catálogo de Productos</h1>
      <p className="text-sm text-slate-500 mb-6">Tiempos estándar por producto y sector. Click en un producto para editar el detalle.</p>

      {!canEdit && (
        <div className="mb-4 bg-amber-50 border border-amber-200 text-amber-700 text-xs rounded-md px-3 py-2">
          Modo solo lectura — no tenés permisos para editar este módulo.
        </div>
      )}

      {!selectedProduct ? (
        <>
          <div className="flex items-center justify-between mb-3">
            <input
              placeholder="Buscar por nombre o código..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="border border-slate-300 rounded-md px-3 py-2 text-sm w-80"
            />
            <button onClick={openLaserReport} className="text-xs border border-slate-300 text-slate-700 px-3 py-1.5 rounded-md hover:bg-slate-50 ml-auto mr-2">
              Reporte Láser: corte vs carga/descarga
            </button>
            {canEdit && (
              <button onClick={() => setShowNewProduct(true)} className="text-xs bg-blue-600 text-white px-3 py-1.5 rounded-md hover:bg-blue-700">
                + Nuevo producto
              </button>
            )}
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-200 shadow-sm bg-white">
            <table className="w-full text-sm border-collapse">
              <thead>
                <tr className="bg-slate-900 text-white text-left">
                  <th className="p-3 font-medium min-w-[180px]">Producto</th>
                  <th className="p-3 font-medium text-center w-[80px]">Total (hs)</th>
                  {sectors.map((s) => (
                    <th key={s.id} className="p-3 font-medium text-center w-[90px]">{s.name}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {filteredProducts.map((p) => {
                  const bySector = matrixByProduct[p.id] || {}
                  return (
                    <tr key={p.id} onClick={() => selectProduct(p)}
                      className="border-t border-slate-100 hover:bg-slate-50 cursor-pointer">
                      <td className="p-3 text-slate-700">
                        <span className="text-xs text-slate-400 mr-2">{p.code}</span>{p.name}
                      </td>
                      <td className="p-3 text-center font-semibold text-slate-700">{totalHoursFor(p.id)}</td>
                      {sectors.map((s) => (
                        <td key={s.id} className="p-3 text-center text-slate-600">
                          {bySector[s.id] != null ? Math.round(bySector[s.id]! * 100) / 100 : '—'}
                        </td>
                      ))}
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-5">
          <div className="flex items-center justify-between mb-1">
            <button onClick={backToMatrix} className="text-xs font-medium text-slate-500 hover:text-slate-700 transition-colors">
              ← Volver al listado
            </button>
          </div>
          {canEdit && editingProductName ? (
            <input
              autoFocus defaultValue={selectedProduct.name}
              onBlur={(e) => saveProductName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
              className="font-semibold text-slate-700 mt-2 mb-1 border border-blue-300 rounded-md px-2 py-1 text-base w-full max-w-md"
            />
          ) : (
            <h2
              onClick={() => canEdit && setEditingProductName(true)}
              title={canEdit ? 'Click para renombrar' : undefined}
              className={`font-semibold text-slate-700 mt-2 mb-1 ${canEdit ? 'hover:underline decoration-dotted cursor-pointer' : ''}`}
            >
              {selectedProduct.name}
            </h2>
          )}
          {canEdit && editingProductCode ? (
            <input
              autoFocus defaultValue={selectedProduct.code}
              onBlur={(e) => saveProductCode(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }}
              className="text-xs border border-blue-300 rounded-md px-2 py-1 mb-4 w-32"
            />
          ) : (
            <p
              onClick={() => canEdit && setEditingProductCode(true)}
              title={canEdit ? 'Click para editar' : undefined}
              className={`text-xs text-slate-400 mb-4 ${canEdit ? 'hover:underline decoration-dotted cursor-pointer inline-block' : ''}`}
            >
              Código: {selectedProduct.code}
            </p>
          )}

          <div className="grid grid-cols-2 gap-3 mb-4">
            <div>
              <label className="text-xs text-slate-500">Categoría</label>
              <input
                defaultValue={selectedProduct.category || ''}
                onBlur={(e) => saveCategory(e.target.value)}
                placeholder="Ej: FOGONEROS"
                disabled={!canEdit}
                className="border border-slate-300 rounded-md px-2 py-1.5 text-sm w-full disabled:bg-slate-50 disabled:text-slate-400"
              />
            </div>
            <div>
              <label className="text-xs text-slate-500">Precio</label>
              <input
                type="number"
                defaultValue={selectedProduct.price ?? ''}
                onBlur={(e) => savePrice(e.target.value)}
                placeholder="Sin definir"
                disabled={!canEdit}
                className="border border-slate-300 rounded-md px-2 py-1.5 text-sm w-full disabled:bg-slate-50 disabled:text-slate-400"
              />
            </div>
          </div>

          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-slate-400 text-xs border-b border-slate-200">
                <th className="py-2">Sector</th>
                <th className="py-2 text-center">Tiempo estándar</th>
                <th className="py-2"></th>
              </tr>
            </thead>
            <tbody>
              {sectors.map((sector) => {
                const { productRow, compRows } = sectorInfo(sector.id)
                const hasComponents = compRows.length > 0
                const componentTotal = compRows.reduce((sum, r) => {
                  const comp = components.find((c) => c.id === r.component_id)
                  const qty = comp?.qty_per_product ?? 1
                  return sum + r.standard_time_minutes * qty
                }, 0)

                return (
                  <tr key={sector.id} className="border-b border-slate-100">
                    <td className="py-3 font-medium text-slate-700">{sector.name}</td>
                    <td className="py-3 text-center">
                      {hasComponents ? (
                        <span className="text-slate-700 text-sm font-medium">
                          {Math.round(componentTotal * 100) / 100} min
                          <span className="text-slate-400 font-normal"> ({compRows.length} componentes)</span>
                        </span>
                      ) : productRow ? (
                        <div className="flex flex-col items-center gap-0.5">
                          <div className="flex items-center justify-center gap-1">
                            <input
                              type="number"
                              defaultValue={productRow.standard_time_minutes}
                              onBlur={(e) => saveProductTime(sector.id, productRow.id, parseFloat(e.target.value || '0'))}
                              disabled={!canEdit}
                              className="w-20 text-center rounded-md border border-slate-300 py-1 disabled:bg-slate-50 disabled:text-slate-400"
                            />
                            <span className="text-xs text-slate-400">min</span>
                          </div>
                          <button onClick={() => openTimeHistory(productRow.id)} className="text-[10px] font-medium uppercase tracking-wide text-slate-400 hover:text-slate-600 transition-colors">
                            Ver historial
                          </button>
                          {canEdit && (
                            <button onClick={() => quitarTiempoProducto(productRow.id)} className="text-[10px] font-medium uppercase tracking-wide text-red-400 hover:text-red-600 transition-colors">
                              Quitar tiempo
                            </button>
                          )}
                        </div>
                      ) : canEdit ? (
                        <div className="flex items-center justify-center gap-1">
                          <input
                            type="number"
                            placeholder="Sin configurar"
                            value={emptySectorInput[sector.id] || ''}
                            onChange={(e) => setEmptySectorInput((prev) => ({ ...prev, [sector.id]: e.target.value }))}
                            className="w-28 text-center rounded-md border border-dashed border-slate-300 py-1 text-slate-400"
                          />
                          <button
                            onClick={() => saveProductTime(sector.id, null, parseFloat(emptySectorInput[sector.id] || '0'))}
                            className="text-xs bg-slate-700 text-white px-2 py-1 rounded-md hover:bg-slate-800"
                          >
                            Guardar
                          </button>
                        </div>
                      ) : (
                        <span className="text-slate-300 text-xs">Sin configurar</span>
                      )}
                    </td>
                    <td className="py-3 text-right">
                      {hasComponents ? (
                        <button onClick={() => setModalSector({ id: sector.id, name: sector.name })} className="text-xs font-medium text-slate-500 hover:text-slate-700 transition-colors px-2 py-1 rounded-md border border-slate-200 hover:bg-slate-50">
                          Ver detalle
                        </button>
                      ) : canEdit ? (
                        <button onClick={() => setModalSector({ id: sector.id, name: sector.name })} className="text-xs font-medium text-slate-400 hover:text-slate-600 transition-colors px-2 py-1 rounded-md border border-dashed border-slate-300 hover:bg-slate-50">
                          + Desglosar en componentes
                        </button>
                      ) : null}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>

          <div className="mt-8 pt-4 border-t border-slate-100">
            <div className="flex items-center justify-between mb-3">
              <h3 className="font-semibold text-slate-700 text-sm">Desglose Láser</h3>
              {canEdit && (
                <button onClick={openNewLaserLote} className="text-xs bg-blue-600 text-white px-3 py-1.5 rounded-md hover:bg-blue-700">
                  + Nuevo lote
                </button>
              )}
            </div>
            {laserLotes.length === 0 ? (
              <p className="text-xs text-slate-400">Todavía no hay desgloses de Láser cargados para este producto.</p>
            ) : (
              <div className="space-y-2">
                {laserLotes.map((lote) => (
                  <button
                    key={lote.id}
                    onClick={() => openExistingLaserLote(lote)}
                    className="w-full text-left flex items-center justify-between bg-slate-50 hover:bg-slate-100 rounded-lg px-3 py-2 text-sm transition-colors"
                  >
                    <span className="text-slate-700 font-medium">Lote de {lote.lote_qty} u.</span>
                    <span className="text-xs text-slate-400">{canEdit ? 'Ver / editar →' : 'Ver →'}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {canEdit && (
            <div className="mt-8 pt-4 border-t border-dashed border-rose-200">
              <p className="text-xs text-rose-400 mb-2">Zona de peligro</p>
              <button onClick={openDeleteModal} className="text-xs text-rose-500 border border-rose-200 px-3 py-1.5 rounded-md hover:bg-rose-50">
                Eliminar este producto...
              </button>
            </div>
          )}
        </div>
      )}

      {showNewProduct && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50" onClick={() => setShowNewProduct(false)}>
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-6" onClick={(e) => e.stopPropagation()}>
            <h3 className="font-semibold text-slate-800 mb-4">Nuevo producto</h3>
            <div className="space-y-3">
              <div>
                <label className="text-xs text-slate-500">Código</label>
                <input value={newProductCode} onChange={(e) => setNewProductCode(e.target.value)}
                  className="border border-slate-300 rounded-md px-2 py-1.5 text-sm w-full" />
              </div>
              <div>
                <label className="text-xs text-slate-500">Nombre</label>
                <input value={newProductName} onChange={(e) => setNewProductName(e.target.value)}
                  className="border border-slate-300 rounded-md px-2 py-1.5 text-sm w-full" />
              </div>
            </div>
            <div className="flex gap-2 mt-5">
              <button onClick={() => setShowNewProduct(false)} className="flex-1 border border-slate-300 rounded-md py-2 text-sm text-slate-600 hover:bg-slate-50">
                Cancelar
              </button>
              <button onClick={createProduct} className="flex-1 bg-blue-600 text-white rounded-md py-2 text-sm font-medium hover:bg-blue-700">
                Crear
              </button>
            </div>
          </div>
        </div>
      )}

      {modalSector && selectedProduct && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50" onClick={() => setModalSector(null)}>
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-6" onClick={(e) => e.stopPropagation()}>
            <div className="flex justify-between items-start mb-1">
              <div>
                <h3 className="font-semibold text-slate-800">{modalSector.name}</h3>
                <p className="text-sm text-slate-500">{selectedProduct.name}</p>
              </div>
              <button onClick={() => setModalSector(null)} className="text-slate-400 hover:text-slate-600 text-lg leading-none">✕</button>
            </div>

            <div className="mt-4 space-y-2 max-h-64 overflow-y-auto">
              {componentTimes.filter((t) => t.sector_id === modalSector.id).slice().sort((x: any, y: any) => components.findIndex((c) => c.id === x.component_id) - components.findIndex((c) => c.id === y.component_id)).map((t, idx, lista) => {
                const comp = components.find((c) => c.id === t.component_id)
                if (!comp) return null
                return (
                  <div key={t.id} className="flex items-center justify-between gap-3 border-b border-slate-100 pb-2">
                    {canEdit && lista.length > 1 && (
                      <div className="flex flex-col -my-1">
                        <button onClick={() => moverComponente(comp.id, lista[idx - 1]?.component_id)} disabled={idx === 0} title="Subir (va antes)" className="text-[10px] leading-none text-slate-400 hover:text-slate-700 disabled:opacity-20 disabled:cursor-not-allowed">▲</button>
                        <button onClick={() => moverComponente(comp.id, lista[idx + 1]?.component_id)} disabled={idx === lista.length - 1} title="Bajar (va después)" className="text-[10px] leading-none text-slate-400 hover:text-slate-700 disabled:opacity-20 disabled:cursor-not-allowed">▼</button>
                      </div>
                    )}
                    <div className="flex-1">
                      {canEdit ? (
                        <input
                          type="text"
                          defaultValue={comp.name}
                          onBlur={(e) => renameComponent(comp.id, e.target.value, comp.name)}
                          title="Click para cambiar el nombre"
                          className="text-sm text-slate-700 w-full rounded border border-transparent hover:border-slate-300 focus:border-slate-400 px-1 -ml-1 py-0.5 bg-transparent"
                        />
                      ) : (
                        <p className="text-sm text-slate-700">{comp.name}</p>
                      )}
                      <div className="flex items-center gap-1 text-xs text-slate-400 mt-0.5">
                        <span>Cantidad por producto:</span>
                        <input
                          type="number"
                          defaultValue={comp.qty_per_product}
                          onBlur={(e) => saveComponentQty(comp.id, parseFloat(e.target.value || '1'))}
                          disabled={!canEdit}
                          className="w-14 text-center rounded border border-slate-300 py-0.5 disabled:bg-slate-50 disabled:text-slate-400"
                        />
                      </div>
                    </div>
                    <div className="flex flex-col items-end gap-0.5">
                      <div className="flex items-center gap-1">
                        <input
                          type="number"
                          defaultValue={t.standard_time_minutes}
                          onBlur={(e) => saveComponentTime(t.id, parseFloat(e.target.value || '0'))}
                          disabled={!canEdit}
                          className="w-16 text-center rounded-md border border-slate-300 py-1 text-sm disabled:bg-slate-50 disabled:text-slate-400"
                        />
                        <span className="text-xs text-slate-400">min</span>
                      </div>
                      <button onClick={() => openTimeHistory(t.id)} className="text-[10px] font-medium uppercase tracking-wide text-slate-400 hover:text-slate-600 transition-colors">
                        Ver historial
                      </button>
                      {canEdit && (
                        <button
                          onClick={() => deleteComponentFromSector(t.id, comp.id, comp.name, modalSector.name)}
                          className="text-[10px] font-medium uppercase tracking-wide text-red-400 hover:text-red-600 transition-colors"
                        >
                          Eliminar
                        </button>
                      )}
                    </div>
                  </div>
                )
              })}
            </div>

            {canEdit && (
              <div className="mt-4 pt-4 border-t border-slate-200">
                <p className="text-xs font-medium text-slate-600 mb-2">Agregar componente nuevo</p>
                <div className="grid grid-cols-3 gap-2 mb-2">
                  <input placeholder="Nombre" value={newComponentName} onChange={(e) => setNewComponentName(e.target.value)}
                    className="col-span-1 border border-slate-300 rounded-md px-2 py-1.5 text-xs" />
                  <input placeholder="Cant./prod" type="number" value={newComponentQty} onChange={(e) => setNewComponentQty(e.target.value)}
                    className="border border-slate-300 rounded-md px-2 py-1.5 text-xs" />
                  <input placeholder="Minutos" type="number" value={newComponentTime} onChange={(e) => setNewComponentTime(e.target.value)}
                    className="border border-slate-300 rounded-md px-2 py-1.5 text-xs" />
                </div>
                <button onClick={addComponent} className="w-full bg-emerald-600 text-white rounded-md py-1.5 text-xs font-medium hover:bg-emerald-700">
                  Agregar
                </button>
              </div>
            )}

            <button onClick={() => setModalSector(null)} className="mt-4 w-full bg-slate-800 text-white rounded-md py-2 text-sm font-medium hover:bg-slate-900">
              Cerrar
            </button>
          </div>
        </div>
      )}

      {showDeleteModal && selectedProduct && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-6 border-2 border-rose-200">
            <h3 className="font-semibold text-rose-700 text-lg mb-2">Eliminar producto</h3>
            <p className="text-sm text-slate-600 mb-1">
              Esto borra <strong>{selectedProduct.name}</strong>, todos sus componentes y tiempos estándar. No se puede deshacer.
            </p>
            <p className="text-sm text-slate-500 mb-3">
              Para confirmar, escribí el nombre exacto del producto:
            </p>
            <p className="text-xs bg-slate-100 rounded px-2 py-1 mb-2 font-mono text-slate-700">{selectedProduct.name}</p>
            <input
              value={deleteConfirmText}
              onChange={(e) => setDeleteConfirmText(e.target.value)}
              className="border border-slate-300 rounded-md px-2 py-1.5 text-sm w-full mb-4"
              placeholder="Escribí el nombre acá"
            />
            <div className="flex gap-2">
              <button onClick={() => setShowDeleteModal(false)} className="flex-1 border border-slate-300 rounded-md py-2 text-sm text-slate-600 hover:bg-slate-50">
                Cancelar
              </button>
              <button
                onClick={confirmDeleteProduct}
                disabled={deleteConfirmText.trim() !== selectedProduct.name}
                className="flex-1 bg-rose-600 text-white rounded-md py-2 text-sm font-medium hover:bg-rose-700 disabled:opacity-30 disabled:cursor-not-allowed"
              >
                Eliminar definitivamente
              </button>
            </div>
          </div>
        </div>
      )}

      {laserReport && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4" onClick={() => setLaserReport(null)}>
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-5xl max-h-[90vh] overflow-y-auto p-6" onClick={(e) => e.stopPropagation()}>
            <div className="flex justify-between items-start mb-1">
              <h3 className="font-semibold text-slate-800">Láser: tiempo de corte vs carga/descarga</h3>
              <button onClick={() => setLaserReport(null)} className="text-slate-400 hover:text-slate-600 text-lg leading-none">✕</button>
            </div>
            <p className="text-xs text-slate-500 mb-4">Calculado con los desgloses de lote cargados en el Catálogo (cada lote cuenta una vez). Ordenado de mayor a menor % de carga/descarga.</p>
            {laserReport.loading ? (
              <p className="text-sm text-slate-400">Calculando...</p>
            ) : laserReport.rows.length === 0 ? (
              <p className="text-sm text-slate-400">Todavía no hay lotes con desglose cargado.</p>
            ) : (() => {
              const t = laserReport.rows.reduce((a: any, r: any) => ({ corte: a.corte + r.corte, carga: a.carga + r.carga }), { corte: 0, carga: 0 })
              const tot = t.corte + t.carga
              const pct = tot > 0 ? (t.carga / tot) * 100 : 0
              const hs = (m: number) => (m / 60).toLocaleString('es-AR', { maximumFractionDigits: 1 })
              const f = (n: number) => n.toLocaleString('es-AR', { maximumFractionDigits: 1 })
              const hayDup = laserReport.rows.some((r: any) => r.duplicado)
              return (
                <>
                  <div className="grid grid-cols-3 gap-3 mb-4">
                    <div className="border border-slate-200 rounded-lg p-3"><p className="text-xs text-slate-500">Corte</p><p className="text-lg font-semibold text-slate-800">{hs(t.corte)} hs</p></div>
                    <div className="border border-slate-200 rounded-lg p-3"><p className="text-xs text-slate-500">Carga/descarga</p><p className="text-lg font-semibold text-slate-800">{hs(t.carga)} hs</p></div>
                    <div className="border border-amber-200 bg-amber-50 rounded-lg p-3"><p className="text-xs text-amber-700">% del tiempo que es carga/descarga</p><p className="text-lg font-semibold text-amber-800">{f(pct)}%</p></div>
                  </div>
                  {hayDup && (
                    <div className="mb-3 bg-amber-50 border border-amber-200 text-amber-700 text-xs rounded-md px-3 py-2">
                      ⚠ Hay lotes con espesores repetidos (marcados abajo). Abrilos y eliminá la fila repetida: mientras tanto el reporte los cuenta de más.
                    </div>
                  )}
                  <div className="overflow-x-auto rounded-xl border border-slate-200">
                    <table className="w-full text-sm border-collapse">
                      <thead>
                        <tr className="bg-slate-900 text-white text-left text-xs">
                          <th className="p-2 font-medium">Producto</th>
                          <th className="p-2 font-medium text-right">Lote</th>
                          <th className="p-2 font-medium text-right">Nidos</th>
                          <th className="p-2 font-medium text-right">Corte (min)</th>
                          <th className="p-2 font-medium text-right">Carga/desc. (min)</th>
                          <th className="p-2 font-medium text-right">% carga/desc.</th>
                          <th className="p-2 font-medium text-right">Corte x u.</th>
                          <th className="p-2 font-medium text-right">Carga x u.</th>
                        </tr>
                      </thead>
                      <tbody>
                        {laserReport.rows.map((r: any, i: number) => (
                          <tr key={i} className="border-t border-slate-100">
                            <td className="p-2 text-slate-700">{r.producto}{r.duplicado ? ' ⚠' : ''}</td>
                            <td className="p-2 text-right">{r.lote} u.</td>
                            <td className="p-2 text-right">{r.nidos}</td>
                            <td className="p-2 text-right">{f(r.corte)}</td>
                            <td className="p-2 text-right">{f(r.carga)}</td>
                            <td className="p-2 text-right font-semibold text-amber-700">{f(r.pct)}%</td>
                            <td className="p-2 text-right">{f(r.corteUnit)}</td>
                            <td className="p-2 text-right">{f(r.cargaUnit)}</td>
                          </tr>
                        ))}
                        <tr className="border-t-2 border-slate-300 bg-slate-50 font-semibold">
                          <td className="p-2">TOTAL GENERAL</td><td className="p-2" /><td className="p-2" />
                          <td className="p-2 text-right">{f(t.corte)}</td>
                          <td className="p-2 text-right">{f(t.carga)}</td>
                          <td className="p-2 text-right text-amber-700">{f(pct)}%</td>
                          <td className="p-2" /><td className="p-2" />
                        </tr>
                      </tbody>
                    </table>
                  </div>
                  <div className="mt-4 flex justify-end">
                    <button onClick={exportLaserReport} className="text-xs bg-blue-600 text-white px-3 py-1.5 rounded-md hover:bg-blue-700">Exportar a Excel</button>
                  </div>
                </>
              )
            })()}
          </div>
        </div>
      )}

      {timeHistoryModal && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50" onClick={() => setTimeHistoryModal(null)}>
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md p-6" onClick={(e) => e.stopPropagation()}>
            <div className="flex justify-between items-start mb-4">
              <h3 className="font-semibold text-slate-800">Historial de este tiempo</h3>
              <button onClick={() => setTimeHistoryModal(null)} className="text-slate-400 hover:text-slate-600 text-lg leading-none">✕</button>
            </div>
            {timeHistoryModal.entries.length === 0 ? (
              <p className="text-sm text-slate-400">Todavía no hubo actualizaciones para este tiempo.</p>
            ) : (
              <div className="space-y-2 max-h-72 overflow-y-auto">
                {timeHistoryModal.entries.map((e: any) => (
                  <div key={e.id} className="border-b border-slate-100 pb-2 text-sm">
                    <p className="text-slate-700">
                      {e.old_minutes} min → <strong className="text-emerald-700">{e.new_minutes} min</strong>
                    </p>
                    <p className="text-xs text-slate-400">
                      {e.operators?.full_name || 'Edición manual en Catálogo'} — {new Date(e.created_at).toLocaleDateString()}
                    </p>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODAL: editar el desglose Láser de un lote (producto + cantidad) */}
      {laserModalOpen && selectedProduct && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center z-50 p-4" onClick={() => setLaserModalOpen(false)}>
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-lg max-h-[85vh] overflow-y-auto p-6" onClick={(e) => e.stopPropagation()}>
            <div className="flex justify-between items-start mb-4">
              <div>
                <h3 className="font-semibold text-slate-800 text-lg">Desglose Láser</h3>
                <p className="text-sm text-slate-500">{selectedProduct.name} — lote de {laserModalQty} u.</p>
              </div>
              <button onClick={() => setLaserModalOpen(false)} className="text-slate-400 hover:text-slate-600 text-lg leading-none">✕</button>
            </div>

            {laserLoading ? (
              <p className="text-sm text-slate-400">Cargando...</p>
            ) : (
              <>
                <div className="bg-slate-50 rounded-lg p-3 mb-4">
                  <p className="text-xs text-slate-500">
                    Tiempo unitario resultante: <strong className="text-slate-700">{computeUnitTime()} min/u.</strong>
                    {' '}(suma de Corte + Carga/descarga de todos los nidos, dividido {laserModalQty})
                  </p>
                </div>

                <div className="space-y-4">
                  {laserEspesores.map((esp, espIndex) => (
                    <div key={espIndex} className="border border-slate-200 rounded-lg p-3">
                      <div className="flex items-center gap-2 mb-3 flex-wrap">
                        <label className="text-xs text-slate-500 shrink-0">Espesor</label>
                        <input
                          type="number" step={0.1} placeholder="Ej: 3.2"
                          value={esp.espesor_mm}
                          onChange={(e) => updateEspesorMm(espIndex, e.target.value)}
                          disabled={!canEdit}
                          className="border border-slate-300 rounded-md px-2 py-1.5 text-sm w-24 disabled:bg-slate-50 disabled:text-slate-400"
                        />
                        <span className="text-xs text-slate-400">mm</span>
                        <input
                          type="text" placeholder="Detalle (opcional, ej: Inox)"
                          value={esp.material}
                          onChange={(e) => updateEspesorMaterial(espIndex, e.target.value)}
                          disabled={!canEdit}
                          className="border border-slate-300 rounded-md px-2 py-1.5 text-sm w-40 disabled:bg-slate-50 disabled:text-slate-400"
                        />
                        {canEdit && (
                          <button onClick={() => removeEspesorRow(espIndex)} className="ml-auto text-xs text-rose-500 hover:underline">
                            Quitar espesor
                          </button>
                        )}
                      </div>

                      <p className="text-xs text-slate-500 mb-2">Nidos (una chapa por nido — cada uno con su tiempo de corte y de carga/descarga)</p>
                      <div className="space-y-2">
                        {esp.nidos.map((nido, nidoIndex) => {
                          const nidoTotal = (parseFloat(nido.minutos || '0') + parseFloat(nido.cargaDescarga || '0'))
                          return (
                            <div key={nidoIndex} className="flex items-center gap-2 flex-wrap">
                              <span className="text-xs text-slate-400 w-14 shrink-0">Nido {nidoIndex + 1}</span>
                              <div className="flex items-center gap-1">
                                <input
                                  type="number" placeholder="Corte"
                                  value={nido.minutos}
                                  onChange={(e) => updateNidoMinutos(espIndex, nidoIndex, e.target.value)}
                                  disabled={!canEdit}
                                  className="border border-slate-300 rounded-md px-2 py-1.5 text-sm w-20 disabled:bg-slate-50 disabled:text-slate-400"
                                />
                                <span className="text-[10px] text-slate-400">corte</span>
                              </div>
                              <span className="text-slate-300">+</span>
                              <div className="flex items-center gap-1">
                                <input
                                  type="number" placeholder="Carga"
                                  value={nido.cargaDescarga}
                                  onChange={(e) => updateNidoCargaDescarga(espIndex, nidoIndex, e.target.value)}
                                  disabled={!canEdit}
                                  className="border border-slate-300 rounded-md px-2 py-1.5 text-sm w-20 disabled:bg-slate-50 disabled:text-slate-400"
                                />
                                <span className="text-[10px] text-slate-400">carga/desc.</span>
                              </div>
                              {(nido.minutos || nido.cargaDescarga) && (
                                <span className="text-xs text-slate-500 italic">
                                  → "Nido {nidoIndex + 1} ({Math.round(nidoTotal * 10) / 10} min)"
                                </span>
                              )}
                              {canEdit && (
                                <button onClick={() => removeNidoRow(espIndex, nidoIndex)} className="ml-auto text-xs text-rose-500 hover:underline shrink-0">
                                  Quitar
                                </button>
                              )}
                            </div>
                          )
                        })}
                      </div>
                      {canEdit && (
                        <button onClick={() => addNidoRow(espIndex)} className="mt-2 text-xs text-blue-600 hover:underline">
                          + Agregar nido (otra chapa) a este espesor
                        </button>
                      )}
                    </div>
                  ))}

                  {canEdit && (
                    <button onClick={addEspesorRow} className="w-full text-sm text-slate-600 border border-dashed border-slate-300 rounded-md py-2 hover:bg-slate-50">
                      + Agregar otro espesor
                    </button>
                  )}
                </div>
              </>
            )}

            {canEdit && (
              <div className="flex gap-2 mt-6">
                {laserModalLoteId && (
                  <button onClick={deleteLaserLote} className="text-xs text-rose-500 border border-rose-200 px-3 py-2 rounded-md hover:bg-rose-50">
                    Eliminar lote
                  </button>
                )}
                <button onClick={() => setLaserModalOpen(false)} className="flex-1 border border-slate-300 rounded-md py-2 text-sm text-slate-600 hover:bg-slate-50">
                  Cancelar
                </button>
                <button onClick={saveLaserLote} disabled={laserLoading} className="flex-1 bg-blue-600 text-white rounded-md py-2 text-sm font-medium hover:bg-blue-700 disabled:opacity-50">
                  Guardar desglose
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODAL: aviso de descuadre entre el desglose y el Catálogo */}
      {laserMismatch && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-[60] p-4">
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-sm p-6">
            <div className="flex items-start gap-3 mb-3">
              <span className="text-amber-500 text-2xl leading-none">⚠️</span>
              <div>
                <h3 className="font-semibold text-slate-800 text-lg">Los tiempos no coinciden</h3>
                <p className="text-sm text-slate-500 mt-1">
                  El desglose de nidos da un tiempo unitario de Láser distinto al que está cargado en el Catálogo para este producto. No pueden convivir dos tiempos diferentes.
                </p>
              </div>
            </div>

            <div className="bg-slate-50 rounded-lg p-3 mb-4 text-sm space-y-1">
              <p className="text-slate-500">Según el desglose de nidos: <strong className="text-slate-700">{laserMismatch.computed} min/u.</strong></p>
              <p className="text-slate-500">Cargado en el Catálogo: <strong className="text-slate-700">{laserMismatch.catalogValue != null ? `${laserMismatch.catalogValue} min/u.` : 'sin configurar'}</strong></p>
            </div>

            <div className="flex flex-col gap-2">
              <button onClick={resolveLaserMismatchUpdateCatalog} className="w-full bg-blue-600 text-white rounded-md py-2 text-sm font-medium hover:bg-blue-700">
                Actualizar el Catálogo a {laserMismatch.computed} min/u.
              </button>
              <button onClick={resolveLaserMismatchKeepEditing} className="w-full border border-slate-300 rounded-md py-2 text-sm text-slate-600 hover:bg-slate-50">
                Dejarlo así, voy a revisar el desglose
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  )
}
