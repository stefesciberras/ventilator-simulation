import { build } from 'esbuild'
import { JSDOM } from 'jsdom'

const { outputFiles } = await build({
  entryPoints: ['scripts/alarm-display-priority-regression.ts'],
  bundle: true, write: false, platform: 'browser', format: 'iife', jsx: 'automatic',
  loader: { '.css': 'empty' },
  define: { 'import.meta.env': '{}', 'process.env.NODE_ENV': '"development"' },
})

const { window } = new JSDOM('<div id="root"></div>', {
  url: 'https://test.invalid/', runScripts: 'outside-only', pretendToBeVisual: true,
})
window.IS_REACT_ACT_ENVIRONMENT = true
window.fetch = async () => { throw new Error('No network in the alarm display regression') }
window.MessageChannel = class {
  port1 = {}
  port2 = { postMessage: () => queueMicrotask(() => this.port1.onmessage()) }
}
try {
  window.eval(outputFiles[0].text)
  await window.checkAlarmDisplay()
} finally {
  window.close()
}
