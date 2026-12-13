import { mkdirSync } from 'node:fs'

// Keep generated reports and captures out of the public test fixtures.
mkdirSync('test-results', { recursive: true })
