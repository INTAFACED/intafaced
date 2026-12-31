/** ⌘K: one window from which a trader does everything. The behaviour, without a look. How to use it: `use-command.ts`; how it can look: `ui/command/`. */
export { Command, type State } from './command.ts';
export type { Ask, Place, Row, Thing } from './rows.ts';
export { soundAlikeFor, type SoundAlike } from './sound-alike.ts';
export { useCommand, type Box } from './use-command.ts';
export { useVoice, type VoiceHook } from './use-voice.ts';
export { defaultVoiceLang, type VoiceDownloadPrompt, type VoiceLang, type VoiceState, type VoiceStatus } from './voice-support.ts';
