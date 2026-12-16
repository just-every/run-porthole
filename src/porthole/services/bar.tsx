import { renderToStaticMarkup } from 'react-dom/server'
import { company } from '../../demo/scenario'
import { Lockup, Person, type View } from '../../ui/bar'
import { homeViews } from '../../ui/home'
import { isOwner, type Viewer } from '../../ui/viewer'

export interface ServiceHeader { viewer: Viewer; demo: boolean }

export function serviceBar(header?: ServiceHeader) {
  const viewer = header?.viewer
  const views: View[] = viewer ? homeViews(viewer, '/app/services') : [{ label: 'Traces', href: '/app/traces' }]
  views.splice(1, 0, { label: 'Services', href: '/app/services', current: true })
  if (viewer) views.splice(2, 0, { label: 'Dashboards', href: '/app/dashboards' })

  return renderToStaticMarkup(<header className="topbar">
    <Lockup home={viewer ? '/app' : '/'} />
    <nav className="views" aria-label="Views">
      {views.map(view => <a key={view.href} href={view.href} aria-current={view.current ? 'page' : undefined}>{view.label}</a>)}
    </nav>
    {header?.demo && isOwner(viewer) && <p className="range">{company}</p>}
    <nav className="views operations" aria-label="Operations">
      <button type="button" popoverTarget="more">More</button>
      <div popover="auto" id="more">
        <strong>Explore</strong>
        {viewer && <a href="/app/traces">Trace lookup</a>}
        <a href="/app/genai">GenAI</a>
        <a href="/app/database">Database</a>
        <a href="/app/events">Events</a>
        <strong>Operations</strong>
        <a href="/app/health">Pipeline health</a>
        <a href="/app/settings/fleet">Fleet coverage</a>
        <a href="/app/integrations">Integrations</a>
        <a href="/app/audit">Audit</a>
        <a href="/app/help">Help</a>
      </div>
    </nav>
    {viewer && <Person viewer={viewer} />}
  </header>)
}
