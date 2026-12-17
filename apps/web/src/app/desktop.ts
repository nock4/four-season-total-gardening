/** Desktop or phone layout. The split matches the stylesheet's phone breakpoint (820px). */
import { useEffect, useState } from 'preact/hooks';

export const DESKTOP_QUERY = '(min-width: 821px)';

export const isDesktop = (): boolean => globalThis.matchMedia?.(DESKTOP_QUERY).matches ?? false;

export function useDesktop(): boolean {
  const [desk, setDesk] = useState(isDesktop);
  useEffect(() => {
    const m = globalThis.matchMedia?.(DESKTOP_QUERY);
    if (!m) return;
    const f = () => setDesk(m.matches);
    f();
    m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, []);
  return desk;
}
