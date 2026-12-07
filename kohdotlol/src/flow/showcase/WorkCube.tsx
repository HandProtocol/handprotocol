import {
  useEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { workItems, type WorkItem } from "./work";
import "./workCube.css";

/**
 * The work cube: a small stone cube on the side of the screen the booking slab
 * is not on. Each face is a piece of work; the face toward you plays its clip,
 * the others hold their first frame. It turns one face per booking step, and
 * by drag or the arrows. It never turns on its own (no idle spin: koH found
 * looping camera motion nauseating, 2026-12-04).
 *
 * The cube has four sides, but any number of items can ride on it: `turn`
 * counts quarter turns without wrapping, and each side shows whichever item
 * the nearest turn that lands on it points to. The back face is restocked
 * while out of sight.
 *
 * PROTOTYPE: mounted only in development and on deploy previews (see FlowPage).
 */

const SIDES = 4;
/** Matches the transform transition in workCube.css. */
const TURN_MS = 900;
/** Pixels of drag per degree of turn. */
const DRAG_PX_PER_DEG = 1.6;
/** Drag further than this and letting go turns the cube. */
const DRAG_COMMIT_PX = 36;

interface Props {
  visible: boolean;
  side: "left" | "right";
  /** Booking step index. A change turns the cube one face, in its direction. */
  step: number;
  reducedMotion: boolean;
}

const mod = (n: number, m: number) => ((n % m) + m) % m;

/** Which item sits on each side when the cube has made `turn` quarter turns. */
export function facesFor(
  turn: number,
  count: number,
): { side: number; item: number; turn: number }[] {
  const out = [];
  for (let t = turn - 1; t <= turn + 2; t++)
    out.push({ side: mod(t, SIDES), item: mod(t, count), turn: t });
  return out.sort((a, b) => a.side - b.side);
}

export default function WorkCube({
  visible,
  side,
  step,
  reducedMotion,
}: Props) {
  const [turn, setTurn] = useState(0);
  const [drag, setDrag] = useState(0);
  const [settled, setSettled] = useState(true);
  const lastStep = useRef(step);
  const dragFrom = useRef<number | null>(null);
  const videos = useRef(new Map<number, HTMLVideoElement>());

  const count = workItems.length;
  const current = workItems[mod(turn, count)];

  // One face per booking step, in the step's direction.
  useEffect(() => {
    const delta = step - lastStep.current;
    lastStep.current = step;
    if (delta !== 0) setTurn((t) => t + Math.sign(delta));
  }, [step]);

  // Wait for the turn to land before the front clip starts.
  useEffect(() => {
    setSettled(false);
    const id = window.setTimeout(
      () => setSettled(true),
      reducedMotion ? 0 : TURN_MS,
    );
    return () => window.clearTimeout(id);
  }, [turn, reducedMotion]);

  const frontSide = mod(turn, SIDES);
  const playing = visible && settled && drag === 0 && !reducedMotion;

  useEffect(() => {
    for (const [s, video] of videos.current) {
      if (s === frontSide && playing) {
        if (video.paused) {
          video.currentTime = 0;
          void video.play().catch(() => {});
        }
      } else if (!video.paused) {
        video.pause();
      }
    }
  }, [frontSide, playing, turn]);

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (reducedMotion) return;
    dragFrom.current = event.clientX;
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (dragFrom.current === null) return;
    setDrag(event.clientX - dragFrom.current);
  };
  const onPointerUp = () => {
    if (dragFrom.current === null) return;
    dragFrom.current = null;
    if (Math.abs(drag) > DRAG_COMMIT_PX)
      setTurn((t) => t + (drag < 0 ? 1 : -1));
    setDrag(0);
  };

  const angle = -90 * turn + drag / DRAG_PX_PER_DEG;

  return (
    <aside
      className="work-cube"
      data-open={visible ? "true" : "false"}
      data-side={side}
      data-dragging={drag !== 0 ? "true" : "false"}
      data-reduced-motion={reducedMotion ? "true" : "false"}
      aria-label="Work koh has built"
      aria-hidden={!visible}
    >
      <div
        className="work-cube__stage"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <div
          className="work-cube__body"
          style={{ ["--work-cube-angle" as string]: `${angle}deg` }}
        >
          {facesFor(turn, count).map(({ side: s, item }) => (
            <Face
              key={`${s}-${workItems[item].id}`}
              side={s}
              item={workItems[item]}
              front={s === frontSide}
              videoRef={(el) => {
                if (el) videos.current.set(s, el);
                else videos.current.delete(s);
              }}
            />
          ))}
          <div className="work-cube__cap work-cube__cap--top" />
          <div className="work-cube__cap work-cube__cap--bottom" />
        </div>
      </div>

      <div className="work-cube__plate">
        {current.kind === "project" && (
          <div className="work-cube__caption" key={current.id}>
            <p className="work-cube__name">{current.name}</p>
            <p className="work-cube__line">{current.line}</p>
          </div>
        )}

        <div className="work-cube__controls">
          <button
            type="button"
            aria-label="Previous piece of work"
            onClick={() => setTurn((t) => t - 1)}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="m14.5 6-6 6 6 6" />
            </svg>
          </button>
          <span className="work-cube__count" aria-live="polite">
            {mod(turn, count) + 1} / {count}
          </span>
          <button
            type="button"
            aria-label="Next piece of work"
            onClick={() => setTurn((t) => t + 1)}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path d="m9.5 6 6 6-6 6" />
            </svg>
          </button>
          {current.kind === "project" ? (
            <a
              className="work-cube__visit"
              href={current.href}
              target="_blank"
              rel="noopener"
            >
              Visit <span aria-hidden="true">↗</span>
            </a>
          ) : (
            <a className="work-cube__visit" href="/portfolio">
              All work <span aria-hidden="true">→</span>
            </a>
          )}
        </div>
      </div>
    </aside>
  );
}

function Face({
  side,
  item,
  front,
  videoRef,
}: {
  side: number;
  item: WorkItem;
  front: boolean;
  videoRef: (el: HTMLVideoElement | null) => void;
}) {
  return (
    <div
      className="work-cube__face"
      data-side={side}
      data-front={front ? "true" : "false"}
      data-kind={item.kind}
    >
      {item.kind === "project" ? (
        <video
          ref={videoRef}
          src={item.clip}
          poster={item.poster}
          muted
          loop
          playsInline
          preload={front ? "auto" : "metadata"}
          tabIndex={-1}
          aria-hidden="true"
        />
      ) : (
        <div className="work-cube__note">
          <p className="work-cube__note-title">{item.title}</p>
          <p className="work-cube__note-line">{item.line}</p>
        </div>
      )}
    </div>
  );
}
