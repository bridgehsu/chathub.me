import { useEffect, useRef, useState } from "react";

const DEFAULT_MS = 250;

/** 极短 loading 不刷顶栏 Badge，减轻协议号恢复 / reload 闪烁。 */
export function useDebouncedStatusState(state: string, ms = DEFAULT_MS): string {
  const lastStableRef = useRef(state !== "loading" ? state : "ready");
  const [display, setDisplay] = useState(state !== "loading" ? state : lastStableRef.current);

  useEffect(() => {
    if (state !== "loading") {
      lastStableRef.current = state;
      setDisplay(state);
      return;
    }
    let alive = true;
    const timer = window.setTimeout(() => {
      if (alive) setDisplay("loading");
    }, ms);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [state, ms]);

  return display;
}
