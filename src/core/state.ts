import { fields, seedRecords } from '../domain/records'
import { controls } from '../domain/controls'
import { hydrateSession, migrateLegacyState, readState, writeState } from './storage'
import { validateFields } from './validation'
import { scopeOf } from '../domain/analysis'
import {
  createSession,
  isSessionComplete,
  nextEntryId,
  queueFor,
  reconcileSession,
  sameScanConfig,
  scanEntry,
  sessionResult,
} from '../domain/scanEngine'
import type { Item, Parameters, Role, ScanSession, Snapshot, State } from './types'

export function createWorkspace() {
  let current: State = hydrateSession(
    readState() ?? migrateLegacyState() ?? { items: structuredClone(seedRecords), runs: [], handoffs: [], role: 'operator' },
  )
  const observers = new Set<() => void>()
  // 每次开始/继续扫描递增；暂停、中止或检查点保存失败时令旧分块失效，迟到结论不再写入。
  let scanToken = 0

  function commit(next: State) {
    const error = writeState(next)
    if (!error) {
      current = next
      for (const refresh of observers) refresh()
    }
    return error
  }

  function notify() {
    for (const refresh of observers) refresh()
  }

  // 保存失败时存储里仍是上一版，只在内存标注错误并停下扫描，等待释放空间后续扫。
  function checkpointError(token: number, message: string) {
    if (token !== scanToken) return
    scanToken = 0
    const scan = current.scan
    current = { ...current, scan: scan ? { ...scan, status: 'error', error: message } : scan }
    notify()
  }

  // 词条在扫描外被改稿或移出批次时，让暂停态会话立即对账；进行中的会话由下一分块自行对账。
  function withReconciledScan(state: State): State {
    const scan = state.scan
    if (!scan || scan.status === 'scanning') return state
    return { ...state, scan: reconcileSession(scan, queueFor(scan, state.items)) }
  }

  function drive(token: number) {
    setTimeout(() => step(token), 0)
  }

  function step(token: number) {
    if (token !== scanToken) return
    const session = current.scan
    if (!session || session.status !== 'scanning') return
    // 每个分块都用当前词条对账：改稿产生新指纹、移出批次的条目直接离开队列。
    const queue = queueFor(session, current.items)
    const reconciled = reconcileSession(session, queue)
    const targetId = nextEntryId(reconciled)
    if (!targetId) {
      completeScan(token, reconciled, queue)
      return
    }
    const item = current.items.find(candidate => candidate.id === targetId)
    if (!item) {
      const error = commit({ ...current, scan: { ...reconciled, status: 'paused', error: '词条已离开当前批次，扫描已暂停。' } })
      if (error) checkpointError(token, error)
      else scanToken = 0
      return
    }
    const inFlight: ScanSession = {
      ...reconciled,
      entries: reconciled.entries.map(entry => entry.id === targetId ? { ...entry, status: 'scanning' } : entry),
    }
    let error = commit({ ...current, scan: inFlight })
    if (error) {
      checkpointError(token, error)
      return
    }
    const finishedEntry = scanEntry(inFlight, item)
    error = commit({
      ...current,
      scan: { ...inFlight, entries: inFlight.entries.map(entry => entry.id === targetId ? finishedEntry : entry) },
    })
    if (error) {
      checkpointError(token, error)
      return
    }
    drive(token)
  }

  function completeScan(token: number, session: ScanSession, queue: Item[]) {
    if (!isSessionComplete(session)) {
      const error = commit({ ...current, scan: { ...session, status: 'paused', error: '当前范围内没有可扫描的词条。' } })
      if (error) checkpointError(token, error)
      else scanToken = 0
      return
    }
    // 全部条目完成后才一次性替换上次完整结果；保存失败则旧 runs 与旧会话都保留。
    const at = new Date().toISOString()
    const run: Snapshot = {
      id: crypto.randomUUID(),
      at,
      scenario: session.scenario,
      parameters: { ...session.parameters },
      inputs: queue.map(item => item.name + ' · ' + item.id),
      result: sessionResult(session, queue),
    }
    const done: ScanSession = { ...session, status: 'done', completedAt: at, error: undefined }
    const error = commit({ ...current, runs: [run, ...current.runs], scan: done })
    if (error) {
      checkpointError(token, error)
      return
    }
    scanToken = 0
  }

  return {
    state: () => current,
    subscribe(refresh: () => void) {
      observers.add(refresh)
      return () => { observers.delete(refresh) }
    },
    role(role: Role) { return commit({ ...current, role }) },
    save(source: Item) {
      if (current.role !== 'operator') return '当前身份仅可查看原始记录。'
      const item = { ...source, name: source.name.trim(), group: source.group.trim(), values: { ...source.values } }
      if (!item.name || !item.group) return '请填写记录名称和分组。'
      const error = validateFields(fields, item.values)
      if (error) return error
      const next = !item.id
        ? { ...current, items: [...current.items, { ...item, id: crypto.randomUUID() }] }
        : { ...current, items: current.items.map(existing => existing.id === item.id ? item : existing) }
      return commit(withReconciledScan(next))
    },
    remove(id: string) {
      if (current.role !== 'operator') return '当前身份仅可查看原始记录。'
      return commit(withReconciledScan({ ...current, items: current.items.filter(item => item.id !== id) }))
    },
    startScan(parameters: Parameters, scenario: string, selected: string[]) {
      if (current.role === 'reader') return '访客仅可查看已有结论。'
      if (current.scan?.status === 'scanning') return '扫描进行中，可先暂停再调整方案。'
      const chosen = current.items.filter(item => selected.includes(item.id))
      if (!chosen.length) return '请至少选择一条记录。'
      const error = validateFields(controls, parameters)
      if (error) return error
      const scope = scopeOf(parameters)
      const queue = scope === '全批' ? chosen : chosen.filter(item => item.group === scope)
      if (!queue.length) return '当前检查范围内没有词条，请调整范围或输入记录。'
      const existing = current.scan
      const reuse = existing && existing.status !== 'scanning' &&
        sameScanConfig(existing, scenario, parameters, queue.map(item => item.id))
      const session: ScanSession = reuse ? reconcileSession(existing!, queue) : createSession(scenario, parameters, queue)
      if (existing?.status === 'done' && reuse && isSessionComplete(session)) {
        return '本批扫描已完成，可在右侧查看完整结果；改稿或调整方案后会自动重扫受影响词条。'
      }
      const launch: ScanSession = { ...session, status: 'scanning', error: undefined }
      const commitError = commit({ ...current, scan: launch })
      if (commitError) return commitError
      const token = ++scanToken
      drive(token)
      return ''
    },
    pauseScan() {
      const scan = current.scan
      if (!scan || scan.status !== 'scanning') return ''
      scanToken = 0
      return commit({ ...current, scan: { ...scan, status: 'paused' } })
    },
    resumeScan() {
      if (current.role === 'reader') return '访客仅可查看已有结论。'
      const scan = current.scan
      if (!scan) return '没有可继续的扫描。'
      if (scan.status === 'scanning') return ''
      if (scan.status === 'done') return '本批扫描已完成，请发起新的扫描。'
      const queue = queueFor(scan, current.items)
      if (!queue.length) return '当前范围内没有可扫描的词条。'
      const launch: ScanSession = { ...reconcileSession(scan, queue), status: 'scanning', error: undefined }
      const error = commit({ ...current, scan: launch })
      if (error) return error
      const token = ++scanToken
      drive(token)
      return ''
    },
    stopScan() {
      scanToken = 0
      if (!current.scan) return ''
      return commit({ ...current, scan: undefined })
    },
    sign(runId: string, note: string) {
      if (current.role !== 'reviewer') return '请切换到复核员后签发。'
      if (!note.trim()) return '请填写交接说明。'
      if (!current.runs.some(run => run.id === runId)) return '这份演算记录已经不存在。'
      if (current.handoffs.some(handoff => handoff.runId === runId)) return '这份记录已签发。'
      const handoffs = [{ runId, at: new Date().toISOString(), note: note.trim() }, ...current.handoffs]
      return commit({ ...current, handoffs })
    },
  }
}

export const workspace = createWorkspace()
