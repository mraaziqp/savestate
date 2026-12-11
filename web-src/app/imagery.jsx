// One way to show a picture everywhere: a shimmer while it loads, a soft fade
// when it arrives, one quiet retry, and then a designed stand-in for its kind
// (a game cover, a film poster, an avatar, a collection) instead of a broken
// icon or an empty box. boot.js applies the same rules to the older pages.
import React, { useState, useEffect, useRef } from "react";

import { standIn } from "./standin.js";
export { standIn };

/** <img> with loading, one retry and a designed stand-in. */
export function Img({ src, kind = "game", title, system, alt = "", className, style, lazy = true, onFail }) {
  const [state, setState] = useState(src ? "loading" : "failed");
  const [url, setUrl] = useState(src);
  const tries = useRef(0);
  useEffect(() => { tries.current = 0; setUrl(src); setState(src ? "loading" : "failed"); }, [src]);
  const failed = () => {
    if (tries.current === 0 && url && !url.startsWith("data:")) {
      tries.current = 1;
      // A slow drive or a dropped request: once more, a moment later.
      setTimeout(() => setUrl(url + (url.includes("?") ? "&" : "?") + "retry=1"), 1200);
      return;
    }
    setState("failed"); onFail?.();
  };
  if (state === "failed") return <img src={standIn(kind, { title, system })} alt={alt} className={`${className ?? ""} nx-fallback`} style={style} />;
  return <img src={url} alt={alt} className={`${className ?? ""} ${state === "loading" ? "nx-loading" : "nx-ready"}`} style={style} loading={lazy ? "lazy" : "eager"} decoding="async" onLoad={() => setState("ok")} onError={failed} />;
}
