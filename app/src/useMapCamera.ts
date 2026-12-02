import { useCallback, useEffect, useRef, useState } from 'react';
import { animate } from 'animejs';
import { cameraFrame, type Camera } from './camera';

/** One cancellable camera owner. Refs always contain the newest frame, even before React paints. */
export function useMapCamera(initial: Camera, motion: boolean) {
  const [view, setView] = useState(initial),
    [ready, setReady] = useState(false),
    [animating, setAnimating] = useState(false);
  const current = useRef(initial),
    initialized = useRef(false),
    generation = useRef(0);
  const animation = useRef<ReturnType<typeof animate> | null>(null),
    target = useRef<Camera | null>(null);
  const commit = useCallback((pose: Camera) => {
    current.current = pose;
    setView(pose);
  }, []);
  const interrupt = useCallback(() => {
    generation.current++;
    animation.current?.cancel();
    animation.current = null;
    target.current = null;
    setAnimating(false);
  }, []);
  const initialize = useCallback(
    (pose: Camera) => {
      if (initialized.current) return;
      initialized.current = true;
      commit(pose);
      setReady(true);
    },
    [commit],
  );
  const moveTo = useCallback(
    (pose: Camera) => {
      interrupt();
      const from = { ...current.current };
      if (
        !motion ||
        (Math.hypot(from.cx - pose.cx, from.cy - pose.cy) < 1e-10 &&
          Math.abs(from.z - pose.z) < 1e-10)
      ) {
        commit(pose);
        return;
      }
      const run = generation.current,
        progress = { value: 0 };
      target.current = pose;
      setAnimating(true);
      animation.current = animate(progress, {
        value: 1,
        duration: 520,
        ease: 'out(3)',
        onUpdate: () => {
          if (generation.current === run) commit(cameraFrame(from, pose, progress.value));
        },
        onComplete: () => {
          if (generation.current !== run) return;
          commit({ ...pose });
          animation.current = null;
          target.current = null;
          setAnimating(false);
        },
      });
    },
    [motion, interrupt, commit],
  );
  const manual = useCallback(
    (update: (pose: Camera) => Camera) => {
      interrupt();
      commit(update(current.current));
    },
    [interrupt, commit],
  );
  useEffect(() => {
    if (!motion && target.current) {
      const end = target.current;
      interrupt();
      commit(end);
    }
  }, [motion, interrupt, commit]);
  useEffect(
    () => () => {
      generation.current++;
      animation.current?.cancel();
      animation.current = null;
      target.current = null;
    },
    [],
  );
  return { view, current, ready, animating, initialize, moveTo, manual, interrupt };
}
