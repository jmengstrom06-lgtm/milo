// What the Mac's sync.ts does with its own dates, notes and voice file: nothing on the phone (core/sync.ts does it, with the same rules).
const nothing = async () => ({ state: "ok" as const, changed: false }), none = (): never[] => [];
export const makeDueSync = (_: unknown) => nothing, makeNoteSync = (_: unknown) => nothing, makeVoiceSync = (_: unknown) => nothing;
export const dueBook = {}, voiceBook = {}, followDates = () => {}, onDueChange = () => {}, onNotesChange = () => {}, onVoiceChange = () => {}, allNotes = none, takeNotes = () => true, cleanNote = () => null, nowThere = () => Date.now();
