import { meta } from './workspace'
import { SCAN_RULE_VERSION } from '../domain/scanEngine'
import type { ScanSession, State } from './types'

const key = meta.slug + ':workspace:v2'
const legacyKey = meta.slug + ':workspace:v1'
const roles = ['operator', 'reviewer', 'reader']
const sessionStatuses = ['idle', 'scanning', 'paused', 'error', 'done']

function readScan(raw: unknown): ScanSession | undefined {
  if (!raw || typeof raw !== 'object') return undefined
  const scan = raw as ScanSession
  if (typeof scan.id !== 'string' || typeof scan.scenario !== 'string') return undefined
  if (!scan.parameters || typeof scan.parameters !== 'object') return undefined
  if (!sessionStatuses.includes(scan.status) || typeof scan.at !== 'string') return undefined
  if (typeof scan.ruleVersion !== 'number' || !Array.isArray(scan.selected) || !Array.isArray(scan.entries)) return undefined
  if (!scan.selected.every(value => typeof value === 'string')) return undefined
  return scan
}

export function readState(): State | undefined {
  try {
    const data = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (!data || !Array.isArray(data.items) || !Array.isArray(data.runs) || !Array.isArray(data.handoffs)) return
    if (!roles.includes(data.role)) return
    const scan = readScan(data.scan)
    return scan ? { ...data, scan } : { ...data, scan: undefined }
  } catch {
    return undefined
  }
}

export function writeState(state: State) {
  try {
    localStorage.setItem(key, JSON.stringify(state))
    return ''
  } catch {
    return '浏览器无法保存本次更改，请释放存储空间后重试，或先导出交接凭证。'
  }
}

// 首次升级到可恢复扫描版本时，沿用旧版已保存的词条与演算，只是没有进行中的扫描会话。
export function migrateLegacyState(): State | undefined {
  try {
    const data = JSON.parse(localStorage.getItem(legacyKey) ?? 'null')
    if (!data || !Array.isArray(data.items) || !Array.isArray(data.runs) || !Array.isArray(data.handoffs)) return
    if (!roles.includes(data.role)) return
    const migrated: State = { items: data.items, runs: data.runs, handoffs: data.handoffs, role: data.role }
    writeState(migrated)
    return migrated
  } catch {
    return undefined
  }
}

// 刷新或重开页面后重建会话：进行中的扫描一律转为已暂停，规则版本过旧时由后续对账让缓存整体失效。
export function hydrateSession(state: State): State {
  const scan = state.scan
  if (!scan) return state
  if (scan.ruleVersion !== SCAN_RULE_VERSION) return { ...state, scan: { ...scan, ruleVersion: SCAN_RULE_VERSION } }
  if (scan.status === 'scanning') return { ...state, scan: { ...scan, status: 'paused' } }
  return state
}
