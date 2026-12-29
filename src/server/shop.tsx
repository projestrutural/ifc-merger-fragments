import { useServer } from "./context";

/** The shop (public/loja): in another tab, so the models that are open stay here. Back on this tab, the numbers of the account are read again. */
export function openShop(refresh?: () => Promise<void>) {
  window.open(new URL("loja/index.html", new URL(".", document.baseURI)), "ifm-loja");
  if (refresh) window.addEventListener("focus", () => void refresh(), { once: true });
}
/** The account has no links left to make. */
export function NoLinks({ text }: { text: string }) {
  const { info, refresh } = useServer();
  return <p className="warn-box small">{info?.loja ? <>Sua conta já criou os links permitidos. <button type="button" className="ghost-btn" onClick={() => openShop(refresh)}>🛒 Comprar mais links</button></> : text}</p>;
}
