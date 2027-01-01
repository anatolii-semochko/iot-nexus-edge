import React from 'react'
import { CButton, CCloseButton } from '@coreui/react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { useTranslation } from 'react-i18next'
import { useCan, useCanOpen } from '../../access'
import { guideTarget, helpTopic, pathTo } from '../../guide'
import { useAiEntities } from '../ai/useAiEntities'
import { useAiPanel } from '../ai/AiPanel'
import { t } from 'src/i18n'

// The help's card and texts (Help.jsx) - loaded when first opened, with the guide and the Markdown renderer. The guide opens
// in a new tab: the page, the popup or the form the person is at keeps its state (the user, 2027-01-01).

const NEW_TAB = { target: '_blank', rel: 'noreferrer' }

const Text = ({ topic, links }) => (
  <div className="help-text">
    <ReactMarkdown
      remarkPlugins={[remarkGfm]}
      components={{
        // the pictures stay in the guide
        img: () => null,
        a: ({ node, href, children }) => {
          const target = guideTarget(href, topic.id)
          return target !== null && links ? (
            <a href={`#${pathTo(target)}`} {...NEW_TAB}>
              {children}
            </a>
          ) : (
            <span>{children}</span>
          )
        },
      }}
    >
      {topic.body}
    </ReactMarkdown>
  </div>
)

export const TopicText = ({ topic: key, none }) => {
  const { i18n } = useTranslation()
  const topic = helpTopic(key, i18n.resolvedLanguage)
  return topic ? <Text topic={topic} /> : none
}

const AskAi = ({ title, onClick }) => {
  const { data } = useAiEntities()
  const { open } = useAiPanel()
  if (!data?.entities?.length) return null
  return (
    <CButton
      size="sm"
      color="light"
      variant="ghost"
      onClick={() => {
        onClick()
        open({ type: 'page', page: title })
      }}
    >
      {t('Ask the AI')}
    </CButton>
  )
}

const HelpCard = ({ root, topic: key, side, onTopic, onClose }) => {
  const { i18n } = useTranslation()
  const can = useCan()
  const docs = useCanOpen('/docs')
  const lang = i18n.resolvedLanguage
  const topic = helpTopic(key, lang) ?? helpTopic(root, lang)
  if (!topic) return null
  return (
    <aside className={`help-card is-${side}`} aria-label={t('Help')}>
      <div className="help-card-head">
        {key !== root && (
          <button
            type="button"
            className="help-back"
            onClick={() => onTopic(root)}
            title={t('Back')}
            aria-label={t('Back')}
          >
            ‹
          </button>
        )}
        <div className="fw-semibold flex-grow-1">{topic.title}</div>
        <CCloseButton white onClick={onClose} aria-label={t('Close')} />
      </div>
      <div className="help-card-body" aria-live="polite">
        <Text topic={topic} links={docs} />
        {key === root && (
          <div className="help-hint">
            <span className="help-dot" /> {t('Click anything with a dot to see what it is.')}
          </div>
        )}
      </div>
      <div className="help-card-foot">
        {docs && (
          <CButton
            size="sm"
            color="light"
            variant="ghost"
            as="a"
            href={`#${pathTo(topic.more)}`}
            {...NEW_TAB}
          >
            {t('More in the guide')}
          </CButton>
        )}
        {can('ai.use') && <AskAi title={topic.title} onClick={onClose} />}
      </div>
    </aside>
  )
}

export default HelpCard
