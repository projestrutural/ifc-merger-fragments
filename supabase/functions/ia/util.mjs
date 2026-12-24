// O que ia.mjs usa de servidor/src/util.mjs.
export class Erro extends Error { constructor(status, msg, extra) { super(msg); this.status = status; this.extra = extra; } }
export const texto = (v, max) => (typeof v === "string" ? v.slice(0, max) : "");
