/** What the AI Hub panel shows, so commands and other panels can open it at the right place. */
import { create } from 'zustand';
import { layout } from '../layout';
import { ask } from './chat';
import type { ChatMode } from './threads';

export type HubTab = ChatMode | 'asset' | 'video';

interface HubState {
  tab: HubTab;
  page: 'work' | 'history' | 'style';
  /** Changes when the text field should take the focus. */
  focus: number;
}

export const useHub = create<HubState>(() => ({ tab: 'scene', page: 'work', focus: 0 }));

export const showTab = (tab: HubTab): void => useHub.setState({ tab, page: 'work' });

/** Open the hub, optionally with a request that is sent straight away. */
export function openHub(tab: HubTab = useHub.getState().tab, opts: { text?: string; send?: boolean } = {}): void {
  layout.show('ai');
  useHub.setState((s) => ({ tab, page: 'work', focus: s.focus + 1 }));
  if (opts.text !== undefined && tab !== 'asset' && tab !== 'video') void ask(tab, opts.text, { send: opts.send });
}
