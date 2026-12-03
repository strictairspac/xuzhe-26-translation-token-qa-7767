import { useState } from 'react'
import { Link } from 'react-router-dom'
import { meta } from '../core/workspace'
import { controls, scenarios } from '../domain/controls'
import { queueFor, scanProgress } from '../domain/scanEngine'
import { useWorkspace, workspace } from '../store'
import { Button, StatusPill } from '../library'
import FieldInput from '../components/FieldInput'
import ResultPanel from '../components/ResultPanel'
import ScenarioPicker from '../components/ScenarioPicker'
import ScanProgressPanel from '../components/ScanProgressPanel'
import SectionHead from '../components/SectionHead'

export default function Workbench() {
  const { items, role, runs, scan } = useWorkspace()
  const [scenarioIndex, setScenario] = useState(0)
  const [values, setValues] = useState({ ...scenarios[0].values })
  const [excluded, setExcluded] = useState<string[]>([])
  const [error, setError] = useState('')
  const run = runs[0]
  function choose(index: number) {
    setScenario(index)
    setValues({ ...scenarios[index].values })
    setError('')
  }
  function toggle(id: string) {
    setExcluded(excluded.includes(id) ? excluded.filter(value => value !== id) : [...excluded, id])
  }
  const entryById = new Map(scan?.entries.map(entry => [entry.id, entry]) ?? [])
  const busy = scan?.status === 'scanning'
  const inScope = scan ? queueFor(scan, items) : []
  return <main>
    <SectionHead title={meta.modules[2]} hint="选择方案与输入记录，分条扫描并随时暂停；改稿或规则变化后只重扫受影响词条。" />
    <div className="work-grid">
      <form className="panel" noValidate onSubmit={event => {
        event.preventDefault()
        setError(workspace.startScan(values, scenarios[scenarioIndex].name,
          items.filter(item => !excluded.includes(item.id)).map(item => item.id)))
      }}>
        <h2>演算方案</h2><ScenarioPicker active={scenarioIndex} onChoose={choose} />
        <div className="form-grid compact">
          {controls.map(field => <FieldInput key={field.key} field={field} value={values[field.key] ?? ''}
            onValue={value => setValues({ ...values, [field.key]: value })} />)}
        </div>
        <fieldset className="checklist"><legend>输入记录</legend>
          {items.map(item => {
            const entry = entryById.get(item.id)
            return <label key={item.id}>
              <input type="checkbox" checked={!excluded.includes(item.id)} onChange={() => toggle(item.id)} disabled={busy} />
              {item.name}
              {entry && <StatusPill tone={entry.status === 'done' ? 'good' : entry.status === 'stale' ? 'warn' : 'neutral'}>
                {entry.status === 'done' ? entry.finding.value : entry.status === 'stale' ? '待重扫' : entry.status === 'scanning' ? '扫描中' : entry.status === 'pending' ? '待扫' : '已暂停'}
              </StatusPill>}
            </label>
          })}
        </fieldset>
        <div className="actions">
          <Button primary type="submit" disabled={role === 'reader' || busy}>
            {scan && scan.status !== 'done' && scanProgress(scan).done > 0 ? '开始 / 恢复扫描' : meta.action}
          </Button>
          {run && <Link className="app-link" to="/handoff">转到{meta.modules[3]}</Link>}
        </div>
        {busy && <p className="scan-meta">扫描进行中，可暂停后再改方案或调整批次；当前结果只在全部扫完后写入。</p>}
        {error && <p className="feedback" role="alert">{error}</p>}
      </form>
      {scan
        ? <div className="result-stack">
            <ScanProgressPanel session={scan} role={role}
              onPause={() => setError(workspace.pauseScan())}
              onResume={() => setError(workspace.resumeScan())}
              onStop={() => { workspace.stopScan(); setError('') }} />
            {scan.status === 'done' && run && inScope.length > 0 && <ResultPanel result={run.result} />}
          </div>
        : run
          ? <ResultPanel result={run.result} />
          : <section className="panel"><h2>等待扫描</h2><p>{meta.method}</p></section>}
    </div>
  </main>
}
