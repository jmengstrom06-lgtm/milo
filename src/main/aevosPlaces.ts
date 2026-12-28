/** Where Milo can go in Aevos for the student. "not_mine": something to change there, which stays the student's own click. */
export const AEVOS_PLACES = ["home", "class", "new_chat", "chat", "screen", "friends", "library", "week", "tools", "voice", "did", "settings", "not_mine"] as const;
export type AevosPlace = (typeof AEVOS_PLACES)[number];
