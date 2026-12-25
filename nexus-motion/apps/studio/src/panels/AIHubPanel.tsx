/**
 * AI Hub: scenes, animation, effects, code, pictures, sound and video from connected AI
 * services. The work happens in services/ai; this file is the frame around the views.
 */
import { BookOpen, Clapperboard, Code2, Film, History, Image as ImageIcon, MessageSquarePlus, Move3d, Palette, Settings2, WandSparkles, type LucideIcon } from 'lucide-react';
import { ui } from '../state/ui';
import { openDocs } from '../services/docs';
import { newChat, threadUsage } from '../services/ai/chat';
import { showTab, useHub, type HubTab } from '../services/ai/hub';
import { useMedia } from '../services/ai/media';
import { useChat, type ChatMode } from '../services/ai/threads';
import { ChatView } from './ai/ChatView';
import { HistoryView, StyleGuide } from './ai/HistoryView';
import { MediaView } from './ai/MediaView';

const TABS: Array<{ id: HubTab; label: string; icon: LucideIcon; about: string }> = [
  { id: 'scene', label: 'Scene', icon: Clapperboard, about: 'Animated scenes from a description' },
  { id: 'animation', label: 'Animate', icon: Move3d, about: 'Motion for the selected layers' },
  { id: 'effect', label: 'Effect', icon: WandSparkles, about: 'Shaders, looks and procedural systems' },
  { id: 'code', label: 'Code', icon: Code2, about: 'Write, explain, fix and optimize code' },
  { id: 'asset', label: 'Assets', icon: ImageIcon, about: 'Pictures, textures, drawings and sound' },
  { id: 'video', label: 'Video', icon: Film, about: 'Clips from text or a start frame' },
];

const isChat = (t: HubTab): t is ChatMode => t !== 'asset' && t !== 'video';

export function AIHubPanel() {
  const { tab, page } = useHub();
  const threads = useChat((s) => s.threads);
  const jobs = useMedia((s) => s.tasks);
  const busy = (t: HubTab) => (isChat(t) ? threads[t].running : jobs.some((j) => j.state === 'working' && (j.kind === 'video') === (t === 'video')));
  const t = isChat(tab) ? threads[tab] : null;
  const used = t ? threadUsage(t) : null;
  const toggle = (p: 'history' | 'style') => useHub.setState({ page: page === p ? 'work' : p });
  return (
    <div className="panel" data-panel="ai">
      <div className="hub-tabs" role="tablist">
        {TABS.map((x) => (
          <button key={x.id} role="tab" aria-selected={tab === x.id && page === 'work'} className={tab === x.id && page === 'work' ? 'on' : ''} onClick={() => showTab(x.id)} title={x.about} data-hub-tab={x.id}>
            <x.icon />
            <span>{x.label}</span>
            {busy(x.id) ? <i className="busy-dot" /> : null}
          </button>
        ))}
      </div>
      <div className="hub-bar">
        <span className="ellipsis grow faint">
          {page === 'history' ? 'History' : page === 'style' ? 'Style guide' : t?.entries.length ? (used && used.input + used.output ? `${Math.round((used.input + used.output) / 100) / 10}k tokens so far` : 'Conversation') : TABS.find((x) => x.id === tab)!.about}
        </span>
        {page === 'work' && t?.entries.length ? (
          <button className="btn small ghost" onClick={() => newChat(tab as ChatMode)} title="Start a new conversation" data-testid="new-chat">
            <MessageSquarePlus size={13} /> New
          </button>
        ) : null}
        <button className={`icon-btn${page === 'style' ? ' on' : ''}`} title="Style guide of this project" onClick={() => toggle('style')}>
          <Palette />
        </button>
        <button className={`icon-btn${page === 'history' ? ' on' : ''}`} title="Earlier requests" onClick={() => toggle('history')}>
          <History />
        </button>
        <button className="icon-btn" title="Guide to the AI Hub" onClick={() => openDocs('AI_HUB.md')}>
          <BookOpen />
        </button>
        <button className="icon-btn" title="AI services and keys" onClick={() => ui.open({ id: 'settings', tab: 'ai' })}>
          <Settings2 />
        </button>
      </div>
      {page === 'history' ? <HistoryView /> : page === 'style' ? <StyleGuide /> : isChat(tab) ? <ChatView key={tab} mode={tab} /> : <MediaView key={tab} which={tab} />}
    </div>
  );
}
