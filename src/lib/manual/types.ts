/** User manual content model (copied from IFC Merger Online): one source for the Ajuda page and its printed PDF. Text accepts **bold**. */
export type Block =
  | { t: "p"; text: string }
  | { t: "steps"; items: string[] }
  | { t: "list"; items: string[] }
  | { t: "tip"; text: string }
  | { t: "warn"; text: string }
  | { t: "img"; id: string; caption: string }
  | { t: "table"; head: string[]; rows: string[][] };
export type Section = { id: string; title: string; blocks: Block[] };
export type Chapter = { id: string; title: string; intro: string; sections: Section[] };

export const p = (text: string): Block => ({ t: "p", text });
export const steps = (...items: string[]): Block => ({ t: "steps", items });
export const list = (...items: string[]): Block => ({ t: "list", items });
export const tip = (text: string): Block => ({ t: "tip", text });
export const warn = (text: string): Block => ({ t: "warn", text });
export const img = (id: string, caption: string): Block => ({ t: "img", id, caption });
export const table = (head: string[], rows: string[][]): Block => ({ t: "table", head, rows });
export const sec = (id: string, title: string, ...blocks: Block[]): Section => ({ id, title, blocks });
