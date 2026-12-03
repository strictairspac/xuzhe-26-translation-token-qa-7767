import type { Item, Parameters, ScanEntry, ScanSession } from '../core/types'
import { assembleResult, evaluateItem, scopeOf, type ItemOutcome } from './analysis'

// 解析器、签名核对或扫描汇总规则变化时递增此版本，旧会话中的缓存结论会整体失配重算。
export const SCAN_RULE_VERSION = 1

const FNV_OFFSET = 0x811c9dc5
const FNV_PRIME = 0x01000193

function fnv1a(text: string) {
  let hash = FNV_OFFSET
  for (let index = 0; index < text.length; index++) {
    hash ^= text.charCodeAt(index)
    hash = Math.imul(hash, FNV_PRIME) >>> 0
  }
  return hash.toString(16).padStart(8, '0')
}

// 指纹覆盖适用规则（复数类处理）与词条自身的语法、名称、源译；任一项变化都会失配。
// 检查范围只是队列筛选条件，不改变单条结论，因此不纳入指纹。
export function entryFingerprint(item: Item, parameters: Parameters, ruleVersion = SCAN_RULE_VERSION) {
  const payload = [
    'rule=' + ruleVersion,
    'plural=' + String(parameters.plural ?? ''),
    'syntax=' + String(item.values.syntax ?? ''),
    'name=' + item.name,
    'source=' + String(item.values.source ?? ''),
    'target=' + String(item.values.target ?? ''),
  ].join('')
  return fnv1a(payload)
}

function pendingEntry(item: Item, parameters: Parameters): ScanEntry {
  return {
    id: item.id,
    fingerprint: entryFingerprint(item, parameters),
    status: 'pending',
    finding: { id: item.id, title: item.name, detail: '等待扫描。', value: '待扫', tone: 'neutral' },
    mark: { label: item.name, value: 0, group: '待扫' },
    invalid: false,
    differences: 0,
    signatures: 0,
  }
}

export function createSession(scenario: string, parameters: Parameters, queue: Item[]): ScanSession {
  return {
    id: crypto.randomUUID(),
    scenario,
    parameters: { ...parameters },
    selected: queue.map(item => item.id),
    ruleVersion: SCAN_RULE_VERSION,
    entries: queue.map(item => pendingEntry(item, parameters)),
    status: 'idle',
    at: new Date().toISOString(),
  }
}

// 用当前词条重新对账会话：移出批次的条目剔除，指纹失配或中断在半程的条目标记重扫，新条目入队。
export function reconcileSession(session: ScanSession, queue: Item[]): ScanSession {
  const cached = new Map(session.entries.map(entry => [entry.id, entry]))
  const entries: ScanEntry[] = queue.map(item => {
    const previous = cached.get(item.id)
    if (!previous) return pendingEntry(item, session.parameters)
    const fingerprint = entryFingerprint(item, session.parameters, session.ruleVersion)
    if (previous.fingerprint !== fingerprint || previous.status === 'scanning') {
      return { ...pendingEntry(item, session.parameters), status: 'stale' }
    }
    return previous
  })
  return { ...session, entries }
}

export function scanEntry(session: ScanSession, item: Item): ScanEntry {
  const outcome: ItemOutcome = evaluateItem(item, session.parameters)
  return {
    id: item.id,
    fingerprint: entryFingerprint(item, session.parameters, session.ruleVersion),
    status: 'done',
    ...outcome,
  }
}

export function nextEntryId(session: ScanSession) {
  return session.entries.find(entry => entry.status !== 'done')?.id
}

export function scanProgress(session: ScanSession) {
  const total = session.entries.length
  const done = session.entries.filter(entry => entry.status === 'done').length
  const stale = session.entries.filter(entry => entry.status === 'stale').length
  const scanning = session.entries.filter(entry => entry.status === 'scanning').length
  return { total, done, stale, scanning, remaining: total - done, percent: total ? Math.round(done / total * 100) : 0 }
}

export function isSessionComplete(session: ScanSession) {
  return session.entries.length > 0 && session.entries.every(entry => entry.status === 'done')
}

export function sessionResult(session: ScanSession, queue: Item[]) {
  const byId = new Map(session.entries.map(entry => [entry.id, entry]))
  const outcomes: ItemOutcome[] = queue
    .filter(item => byId.has(item.id))
    .map(item => {
      const entry = byId.get(item.id)!
      return {
        finding: entry.finding,
        mark: entry.mark,
        invalid: entry.invalid,
        differences: entry.differences,
        signatures: entry.signatures,
      }
    })
  return assembleResult(queue.filter(item => byId.has(item.id)), outcomes, session.parameters)
}

export function sameScanConfig(session: ScanSession, scenario: string, parameters: Parameters, selected: string[]) {
  if (session.scenario !== scenario) return false
  if (String(session.parameters.plural ?? '') !== String(parameters.plural ?? '')) return false
  if (String(session.parameters.group ?? '') !== String(parameters.group ?? '')) return false
  const left = [...session.selected].sort()
  const right = [...selected].sort()
  return left.length === right.length && left.every((id, index) => id === right[index])
}

export function queueFor(session: ScanSession, items: Item[]): Item[] {
  const scope = scopeOf(session.parameters)
  return items
    .filter(item => session.selected.includes(item.id))
    .filter(item => scope === '全批' || item.group === scope)
}
