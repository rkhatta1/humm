import type { AppSettingsSnapshot } from '../app-contract';

export type DraftSettings = Pick<
  AppSettingsSnapshot,
  | 'shortcut'
  | 'autoPaste'
  | 'transcriptRefinementEnabled'
  | 'transcriptRefinementModel'
>;

export const mergeSettingsDraft = (
  current: DraftSettings | undefined,
  incoming: DraftSettings,
  dirty: boolean,
) => (dirty && current ? current : incoming);
