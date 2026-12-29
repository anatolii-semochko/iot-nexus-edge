import React, { useEffect, useState } from 'react'
import { api } from '../../api/client'
import { formatDateTime } from '../../utils/format'
import { t } from 'src/i18n'

// The breaks in a node's sample numbers (the API's nodeSamples.ts): samples the node took and nobody
// received, and its restarts - the last day's totals and the last breaks, newest first.
const NodeSampleGaps = ({ node }) => {
  const { missed, restarts } = node.samples
  const [gaps, setGaps] = useState([])

  // read again as the totals change - a new break
  useEffect(() => {
    let current = true
    api
      .getNodeSampleGaps(node.id)
      .then((r) => current && setGaps(r.gaps))
      .catch(() => {})
    return () => {
      current = false
    }
  }, [node.id, missed, restarts])

  return (
    <div className="mb-3">
      <div>
        {t('Lost samples in 24 h:')} <strong>{missed}</strong>
        <span className="ms-3">
          {t('Restarts in 24 h:')} <strong>{restarts}</strong>
        </span>
      </div>
      {gaps.length > 0 && (
        <ul className="mb-0 mt-1 small list-unstyled">
          {gaps.map((g) => (
            <li key={`${g.kind}-${g.from}-${g.to}`}>
              {formatDateTime(g.from)} - {formatDateTime(g.to)}:{' '}
              {g.kind === 'restart'
                ? t('the node restarted, samples lost after its start: {{n}}', { n: g.missed })
                : t('samples lost: {{n}}', { n: g.missed })}
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

export default NodeSampleGaps
