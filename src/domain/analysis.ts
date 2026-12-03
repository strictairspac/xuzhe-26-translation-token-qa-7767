import type { Item, Mark, Parameters, Result, Finding } from '../core/types'
import { checkArgs, countArgs, parseMessage } from './parser'

export type ItemOutcome = { finding: Finding; mark: Mark; invalid: boolean; differences: number; signatures: number }

export function scopeOf(parameters: Parameters) {
  return String(parameters.group || '全批')
}

export function preservePluralOf(parameters: Parameters) {
  return parameters.plural === '逐项核对源分支'
}

export function evaluateItem(item: Item, parameters: Parameters): ItemOutcome {
  const syntax = String(item.values.syntax)
  const source = parseMessage(String(item.values.source ?? ''), syntax)
  const target = parseMessage(String(item.values.target ?? ''), syntax)
  if (source.error || target.error) {
    const detail = [source.error && `源文 ${source.error}`, target.error && `译文 ${target.error}`].filter(Boolean).join('；')
    return {
      finding: { id: item.id, title: item.name, detail, value: '语法待修', tone: 'warn' },
      mark: { label: item.name, value: 1, limit: 0, group: '语法' },
      invalid: true,
      differences: 1,
      signatures: 0,
    }
  }
  const preserve = preservePluralOf(parameters)
  const differences = checkArgs(source.args, target.args, preserve)
  const count = countArgs(source.args)
  return {
    finding: {
      id: item.id, title: item.name,
      detail: differences.length ? differences.join('；') : `${syntax} · 已逐分支比对 ${count} 处源词槽。`,
      value: differences.length ? `${differences.length} 处差异` : '已通过',
      tone: differences.length ? 'warn' : 'good',
    },
    mark: { label: item.name, value: differences.length, limit: 0, group: differences.length ? '签名差异' : '通过' },
    invalid: false,
    differences: differences.length,
    signatures: count,
  }
}

export function assembleResult(items: Item[], outcomes: ItemOutcome[], parameters: Parameters): Result {
  const scope = scopeOf(parameters)
  const preserve = preservePluralOf(parameters)
  const scopeAdvice = preserve ? '保留所有源分支' : '允许简中复数字类归并'
  const findings = outcomes.map(outcome => outcome.finding)
  const marks = outcomes.map(outcome => outcome.mark)
  const invalid = outcomes.filter(outcome => outcome.invalid).length
  const revisions = outcomes.filter(outcome => outcome.differences > 0).length
  const signatures = outcomes.reduce((sum, outcome) => sum + outcome.signatures, 0)
  return {
    headline: !items.length ? '当前范围内没有词条' : revisions ? `${revisions} 条译文待修` : '本批词槽均通过',
    summary: `${scope} · ${scopeAdvice}。先修语法，再核对丢失、重复、改型和移位的词槽。`,
    metrics: [
      { label: '通过词条', value: `${items.length - revisions} / ${items.length}`, detail: '语法和参数签名均通过' },
      { label: '语法待修', value: `${invalid} 条`, detail: '修复后可解析分支' },
      { label: '源文词槽', value: `${signatures} 处`, detail: '有效源译对中已逐分支比对' },
    ],
    findings,
    plot: { title: '各条的语法阻断或签名差异', unit: '处', variant: 'bars', marks },
  }
}

export function evaluate(items: Item[], parameters: Parameters): Result {
  const outcomes = items.map(item => evaluateItem(item, parameters))
  return assembleResult(items, outcomes, parameters)
}
