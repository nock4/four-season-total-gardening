import type { FunctionComponent } from 'preact';
import { useLayoutEffect, useState } from 'preact/hooks';

// preact/compat changes native change events into input events across the app.
// Inspector fields need the native commit boundary for single-step undo.
export function deferred(load: () => Promise<FunctionComponent>, label = 'Loading garden…') {
  let loaded: FunctionComponent | undefined;
  function Deferred() {
    const [View, setView] = useState(() => loaded);
    const [failed, setFailed] = useState(false);
    useLayoutEffect(() => {
      if (View) return;
      let active = true;
      load().then(
        (component) => {
          loaded = component;
          if (active) setView(() => component);
        },
        () => {
          if (active) setFailed(true);
        },
      );
      return () => {
        active = false;
      };
    }, [View]);
    if (failed) return <p role="alert">Couldn’t load this view. Reload the page to try again.</p>;
    return View ? <View /> : <p role="status">{label}</p>;
  }
  return Object.assign(Deferred, {
    async preload() {
      loaded ??= await load();
    },
  });
}
