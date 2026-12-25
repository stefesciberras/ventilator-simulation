import { useMemo, useState, type ReactNode } from 'react'
import { loadPanelCollapsed, savePanelCollapsed } from '../../panelCollapse'
import type { SharedTeachingMemberRow, SharedTeachingRole } from './types'
import { candidatePresence } from './candidatePresence'
import { useRosterClock } from './useRosterClock'
import '../../instructor.css'

export interface SharedInstructorLiveRoomProps<TMember extends SharedTeachingMemberRow = SharedTeachingMemberRow> {
  role: SharedTeachingRole
  members: TMember[]
  renderTelemetry?: (member: TMember) => ReactNode
  title?: string
  storageKey?: string
  now?: number
}

export function SharedInstructorLiveRoom<TMember extends SharedTeachingMemberRow>({ role, members, now: panelNow, renderTelemetry, title = 'Candidates', storageKey = 'edusim-instructor-live-room' }: SharedInstructorLiveRoomProps<TMember>) {
  const ownClock = useRosterClock(role === 'instructor' && panelNow == null)
  const now = panelNow ?? ownClock
  const [collapsed, setCollapsed] = useState(() => loadPanelCollapsed(storageKey))

  const candidates = useMemo(() => members.filter((member) => member.role === 'candidate'), [members])
  const onlineCandidates = candidates.filter((member) => candidatePresence(member, now).online).length
  if (role !== 'instructor') return null

  const toggle = () => setCollapsed((current) => { const next = !current; savePanelCollapsed(storageKey, next); return next })

  return <section className={`candidate-roster instructor-live-room ${collapsed ? 'panel-collapsed' : ''}`} aria-label={title}>
    <div className="candidate-roster-heading">
      <div><span className="session-kicker">Live room</span><h3>{title}</h3></div>
      <div className="collapsible-heading-actions"><span>{onlineCandidates}/{candidates.length} online</span><button className="panel-collapse-button" type="button" onClick={toggle} aria-expanded={!collapsed}>{collapsed ? '▾' : '▴'}</button></div>
    </div>
    {candidates.length ? <div className="candidate-card-list">
      {candidates.map((member) => {
        const state = candidatePresence(member, now)
        return <article className={`candidate-card ${state.online ? 'online' : 'offline'}`} key={member.id}>
          <div className="candidate-card-heading">
            <div><strong>{member.display_name?.trim() || 'Candidate'}</strong><small>{state.online ? 'Online' : `Last seen ${Number.isFinite(state.ageSeconds) ? `${state.ageSeconds}s ago` : '—'}`}</small></div>
            <span className={`candidate-presence ${state.online ? 'online' : 'offline'}`}><i />{state.online ? 'LIVE' : 'OFFLINE'}</span>
          </div>
          {renderTelemetry ? renderTelemetry(member) : null}
        </article>
      })}
    </div> : <div className="candidate-empty-state">No candidates have joined yet. Keep this dashboard open while candidates enter the session key.</div>}
  </section>
}
