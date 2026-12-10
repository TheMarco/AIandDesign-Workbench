/// <reference types="vite/client" />
import React, { useLayoutEffect, useRef, useState } from 'react';
import { Lexer, Marked, Renderer } from 'marked';
import { BookOpen, MagnifyingGlass, X } from '@phosphor-icons/react';
import manual from '../../../docs/user-guide.md?raw';
import originalCup from '../../../docs/guide-images/flux3-original.png';
import editedCup from '../../../docs/guide-images/flux3-edit.png';
import { Empty } from './ui';
import './guide.css';

export const screenTopics = {
  workbench: 'get-your-first-local-reply',
  runs: 'find-results-and-recover-a-run',
  decisions: 'classify-notes-and-compare-models',
  media: 'make-a-second-colorway',
  workflows: 'build-a-workflow-with-a-decision',
  models: 'choose-a-model-and-fit-the-context',
  knowledge: 'ask-about-a-project-and-review-a-fix',
  evaluations: 'measure-a-model-on-your-own-examples',
  connections: 'connect-lm-studio-for-chat',
  settings: 'back-up-restore-and-move-your-library',
} as const;

export type StudioScreen = keyof typeof screenTopics;

const bundledImages: Record<string, string> = {
  'guide-images/flux3-original.png': originalCup,
  'guide-images/flux3-edit.png': editedCup,
};

const markdown = new Marked({
  renderer: {
    image(token) {
      return Renderer.prototype.image.call(this, {
        ...token,
        href: bundledImages[token.href] ?? token.href,
      });
    },
    link(token) {
      const html = Renderer.prototype.link.call(this, token);
      return token.href.startsWith('https://')
        ? html.replace('<a ', '<a target="_blank" rel="noreferrer" ')
        : html;
    },
  },
});

export type Topic = {
  id: string;
  title: string;
  group: string;
  body: string;
  html: string;
  searchable: string;
};

function terms(value: string) {
  return value
    .toLowerCase()
    .replace(/lm[\s-]*studio/g, 'lmstudio')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function readManual(): Topic[] {
  const list: Topic[] = [];
  let group = '';
  let current: Topic | undefined;
  for (const token of Lexer.lex(manual)) {
    if (token.type === 'heading' && token.depth <= 2) {
      current = undefined;
      group = token.text;
    } else if (token.type === 'heading' && token.depth === 3) {
      const title: string = token.text;
      current = {
        id: title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/-$/, ''),
        title,
        group,
        body: '',
        html: '',
        searchable: '',
      };
      list.push(current);
    } else if (current) {
      current.body += token.raw;
    }
  }
  for (const topic of list) {
    topic.html = markdown.parse(topic.body, { async: false });
    topic.searchable = terms([topic.title, topic.group, topic.body].join(' '));
  }
  return list;
}

export const guideTopics = readManual();
const groups = [...new Set(guideTopics.map((topic) => topic.group))];

export function UserGuide({
  topicId,
  onTopic,
  onScreen,
}: {
  topicId: string;
  onTopic: (id: string) => void;
  onScreen: (screen: StudioScreen) => void;
}) {
  const [query, setQuery] = useState('');
  const article = useRef<HTMLElement>(null);
  const words = terms(query).split(' ').filter(Boolean);
  const matches = guideTopics.filter((topic) =>
    words.every((word) => topic.searchable.includes(word)),
  );
  const selected = matches.find((topic) => topic.id === topicId) ?? matches[0];

  useLayoutEffect(() => {
    article.current?.scrollTo(0, 0);
  }, [selected?.id]);

  function followLink(event: React.MouseEvent<HTMLElement>) {
    const link = event.target instanceof Element ? event.target.closest('a') : null;
    const href = link?.getAttribute('href');
    if (!href?.startsWith('#')) return;
    event.preventDefault();
    const id = href.slice(1);
    if (id.startsWith('screen-')) {
      const screen = id.slice(7);
      if (Object.hasOwn(screenTopics, screen)) onScreen(screen as StudioScreen);
    } else if (guideTopics.some((topic) => topic.id === id)) {
      setQuery('');
      onTopic(id);
      article.current?.focus();
    }
  }

  return (
    <div className="guide-layout">
      <aside className="guide-index" aria-label="Guide contents">
        <div className="wb-field">
          <label className="wb-label" htmlFor="guide-search">
            <span>Search the guide</span>
            <span className="wb-muted wb-tabular">{matches.length}</span>
          </label>
          <div className="wb-search-wrap">
            <MagnifyingGlass size={14} className="wb-search-icon" aria-hidden="true" />
            <input
              id="guide-search"
              className="wb-input"
              type="search"
              placeholder="Try “LM Studio” or “patch”"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            {query && (
              <button
                type="button"
                className="wb-search-clear"
                aria-label="Clear guide search"
                onClick={() => setQuery('')}
              >
                <X size={12} weight="bold" />
              </button>
            )}
          </div>
        </div>
        <nav aria-label="Guide topics">
          {groups.map((group) => {
            const rows = matches.filter((topic) => topic.group === group);
            return (
              rows.length > 0 && (
                <section key={group}>
                  <h2>{group}</h2>
                  {rows.map((topic) => (
                    <button
                      key={topic.id}
                      type="button"
                      aria-current={selected?.id === topic.id ? 'page' : undefined}
                      onClick={() => {
                        onTopic(topic.id);
                        article.current?.focus();
                      }}
                    >
                      {topic.title}
                    </button>
                  ))}
                </section>
              )
            );
          })}
        </nav>
      </aside>
      {selected ? (
        <article
          className="guide-article"
          aria-labelledby="guide-topic-title"
          ref={article}
          tabIndex={-1}
          onClick={followLink}
        >
          <p className="guide-section-name">{selected.group}</p>
          <h2 id="guide-topic-title">{selected.title}</h2>
          <div className="guide-prose" dangerouslySetInnerHTML={{ __html: selected.html }} />
        </article>
      ) : (
        <Empty
          icon={<BookOpen size={20} />}
          title="No matching topics"
          text="Try a shorter search term, or clear the filter to browse all bundled recipes."
          action={
            <button
              type="button"
              className="wb-btn wb-btn-secondary wb-btn-sm"
              onClick={() => setQuery('')}
            >
              Clear search
            </button>
          }
        />
      )}
    </div>
  );
}
