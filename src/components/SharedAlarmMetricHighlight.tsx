import { useEffect } from 'react'

export type SharedAlarmMetricHighlightLevel = 'yellow' | 'red'

export interface SharedAlarmMetricHighlightRule {
  selector: string
  yellowKeys?: readonly string[]
  redKeys?: readonly string[]
}

function existingEduventLevel(element: Element): SharedAlarmMetricHighlightLevel | null {
  if (element.classList.contains('metric-alarm-red')) return 'red'
  if (element.classList.contains('metric-alarm-yellow')) return 'yellow'
  return null
}

export function SharedAlarmMetricHighlight({ rules = [] }: { rules?: readonly SharedAlarmMetricHighlightRule[] }) {
  useEffect(() => {
    const root = document.getElementById('root')
    if (!root) return

    let animationFrame = 0

    const applyHighlights = () => {
      animationFrame = 0
      const desired = new Map<Element, SharedAlarmMetricHighlightLevel>()

      // EDUVENT already computes alarm state per metric. Promote those product
      // classes into the shared EDUSIM presentation layer so both products use
      // the same visual treatment from this point onward.
      root.querySelectorAll('.metric-alarm-yellow, .metric-alarm-red').forEach((element) => {
        const level = existingEduventLevel(element)
        if (level) desired.set(element, level)
      })

      // The banner shows one message, possibly retained. Use all live keys
      // from the owning monitor, including when its banner text is unchanged.
      for (const monitor of root.querySelectorAll('[data-active-alarm-keys]')) {
        const keys = new Set(monitor.getAttribute('data-active-alarm-keys')?.split(' '))
        for (const rule of rules) {
          const level = rule.redKeys?.some(key => keys.has(key)) ? 'red'
            : rule.yellowKeys?.some(key => keys.has(key)) ? 'yellow' : null
          if (level) monitor.querySelectorAll(rule.selector).forEach(element => desired.set(element, level))
        }
      }

      root.querySelectorAll('[data-edusim-alarm-highlight="managed"]').forEach((element) => {
        if (desired.has(element)) return
        element.removeAttribute('data-edusim-alarm-highlight')
        element.classList.remove('edusim-alarm-value-active', 'edusim-alarm-value-yellow', 'edusim-alarm-value-red')
      })

      desired.forEach((level, element) => {
        const levelClass = `edusim-alarm-value-${level}`
        const oppositeClass = level === 'red' ? 'edusim-alarm-value-yellow' : 'edusim-alarm-value-red'
        if (element.getAttribute('data-edusim-alarm-highlight') !== 'managed') {
          element.setAttribute('data-edusim-alarm-highlight', 'managed')
        }
        element.classList.add('edusim-alarm-value-active', levelClass)
        element.classList.remove(oppositeClass)
      })
    }

    const scheduleApply = () => {
      if (animationFrame) return
      animationFrame = requestAnimationFrame(applyHighlights)
    }

    const observer = new MutationObserver(scheduleApply)
    observer.observe(root, {
      subtree: true,
      childList: true,
      characterData: true,
      attributes: true,
      attributeFilter: ['class', 'data-active-alarm-keys'],
    })

    applyHighlights()
    return () => {
      observer.disconnect()
      if (animationFrame) cancelAnimationFrame(animationFrame)
    }
  }, [rules])

  return null
}
