import { readFileSync } from 'node:fs'
import { verifyLaunch } from './launch-checks.mjs'

const { GITHUB_SHA: sha, NUT_EVIDENCE_KEYS: keys, NUT_SIGNED_EVIDENCE: signed } = process.env
if (!keys || !signed || !/^[0-9a-f]{40}$/.test(sha)) throw new Error('MISSING_LAUNCH_EVIDENCE')
console.log(
  verifyLaunch({
    registry: JSON.parse(readFileSync('compliance/launch.json', 'utf8')),
    keys: JSON.parse(keys),
    envelope: JSON.parse(signed),
    sha,
    artifact: readFileSync('release-artifacts/nut04-extension-' + sha + '.zip'),
  }),
)
