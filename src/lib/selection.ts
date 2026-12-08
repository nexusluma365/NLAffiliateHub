// Remembers which product a visitor chose to promote across signup / verification / login.
const KEY = 'nl_selected_product';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function rememberProduct(id: string | null | undefined) {
  if (id && UUID.test(id)) {
    try { localStorage.setItem(KEY, id); } catch { /* storage unavailable */ }
  }
}
export function recallProduct(): string | null {
  try {
    const v = localStorage.getItem(KEY);
    return v && UUID.test(v) ? v : null;
  } catch {
    return null;
  }
}
export function forgetProduct() {
  try { localStorage.removeItem(KEY); } catch { /* ignore */ }
}
export function validProductParam(v: string | null): string | null {
  return v && UUID.test(v) ? v : null;
}
