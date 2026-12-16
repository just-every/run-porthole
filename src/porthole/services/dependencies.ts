import { escape as e } from '../document'
import type { ServiceView } from './read'

export const count = (value: number, singular: string) => `${value} ${singular}${value === 1 ? '' : 's'}`

export function dependencies(view: ServiceView, query: string, id?: string) {
  const edges = view.edges.filter(edge => !id || edge.from === id || edge.to === id)
  if (!edges.length) return '<h2>Observed dependencies</h2><p>No dependency evidence in this window.</p>'

  const services = new Map(view.services.map(service => [service.id, service]))
  const groups = new Map<string, typeof edges>()
  const environments = new Set<string>()
  let total = 0
  for (const edge of edges) {
    if (!groups.has(edge.from)) groups.set(edge.from, [])
    groups.get(edge.from)!.push(edge)
    total += edge.observations
    for (const key of [edge.from, edge.to]) {
      const service = key && services.get(key)
      if (service) environments.add(service.environment)
    }
  }
  const common = environments.size === 1 ? [...environments][0] : undefined
  function node(key: string) {
    const service = services.get(key)
    if (!service) return 'Unresolved'
    return `<span class="node"><a href="/app/services/${service.id}${query}">${e(service.service)}</a>
      <span class="tag team"><span class="sr">Team </span>${e(service.team)}</span>
      ${common ? '' : `<small>${e(service.environment)}</small>`}</span>`
  }
  const rows = [...groups].map(([key, group]) => `
    <li class="source">${node(key)}<ul>${group.map(edge => {
      // For an unresolved parent, the known service is the child.
      const incoming = edge.kind === 'unresolved-parent'
      const unknown = `<span>Unknown ${incoming ? 'parent' : 'target'} <small>Missing or outside scope</small></span>`
      return `<li class="connection"><span class="arrow" aria-hidden="true">${incoming ? '←' : '→'}</span>
        <span class="sr">${incoming ? 'From' : 'To'}</span>${edge.to ? node(edge.to) : unknown}
        <span class="quantity">${count(edge.observations, 'link')}</span></li>`
    }).join('')}</ul></li>`).join('')
  return `<div class="dependency-heading"><h2>Observed dependencies</h2>
    <span>${count(total, 'link')}${common ? ' · ' + e(common) : ''}</span></div>
    <ul class="connections">${rows}</ul>`
}
