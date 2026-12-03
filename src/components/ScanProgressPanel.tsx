import type { ScanEntryStatus, ScanSession } from '../core/types'
import { scanProgress } from '../domain/scanEngine'
import { rowTime } from '../core/workspace'
import { Button, StatusPill } from '../library'

const statusLabel: Record<ScanEntryStatus, string> = {
  pending: '待扫',
  scanning: '扫描中',
  done: '已完成',
  stale: '待重扫',
}

const statusTone: Record<ScanEntryStatus, 'good' | 'warn' | 'neutral'> = {
  pending: 'neutral',
  scanning: 'neutral',
  done: 'good',
  stale: 'warn',
}

const sessionLabel: Record<ScanSession['status'], string> = {
  idle: '等待开始',
  scanning: '扫描中',
  paused: '已暂停 · 可继续',
  error: '保存失败 · 已暂停',
  done: '本批已扫完',
}

export default function ScanProgressPanel({
  session, role, onPause, onResume, onStop,
}: {
  session: ScanSession
  role: string
  onPause: () => void
  onResume: () => void
  onStop: () => void
}) {
  const progress = scanProgress(session)
  const busy = session.status === 'scanning'
  return <section className="panel scan-panel">
    <div className="actions">
      <h2>扫描进度</h2>
      <StatusPill tone={session.status === 'error' ? 'warn' : busy ? 'neutral' : session.status === 'done' ? 'good' : 'neutral'}>
        {sessionLabel[session.status]}
      </StatusPill>
    </div>
    <p className="scan-meta">{session.scenario} · 开始于 {rowTime(session.at)}</p>
    <div className="scan-bar" role="progressbar" aria-valuenow={progress.percent} aria-valuemin={0} aria-valuemax={100}>
      <span style={{ width: `${progress.percent}%` }} />
    </div>
    <p className="scan-meta">
      已完成 {progress.done} / {progress.total} 条（{progress.percent}%）
      {progress.stale > 0 && <> · {progress.stale} 条待重扫</>}
      {busy && progress.scanning > 0 && <> · 正在扫描 1 条</>}
    </p>
    <div className="actions action-row">
      {busy
        ? <Button onClick={onPause} disabled={role === 'reader'}>暂停扫描</Button>
        : <Button primary onClick={onResume} disabled={role === 'reader' || session.status === 'done'}>继续扫描</Button>}
      <Button onClick={onStop} disabled={role === 'reader'}>放弃会话</Button>
    </div>
    {session.status === 'done' && session.completedAt &&
      <p className="scan-meta">完整结果已于 {rowTime(session.completedAt)} 写入演算历史，并替换上次完整结果。</p>}
    {session.status === 'error' && <p className="feedback" role="alert">{session.error ?? '扫描进度无法保存，旧版结果仍然保留。'}</p>}
    {session.status === 'paused' && session.error && <p className="feedback" role="alert">{session.error}</p>}
    <ul className="scan-entries">
      {session.entries.map(entry => <li key={entry.id}>
        <div><strong>{entry.finding.title}</strong><small>{entry.finding.detail}</small></div>
        <StatusPill tone={statusTone[entry.status]}>{statusLabel[entry.status]}</StatusPill>
      </li>)}
    </ul>
  </section>
}
