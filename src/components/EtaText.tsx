import { useEffect, useRef, useState } from 'react';
import { formatEtaMinutes, type EtaStatus } from '../types/transport';

interface EtaTextProps {
  minutes: number;
  isArriving?: boolean;
  status?: EtaStatus;
}

interface DigitTransition {
  current: string;
  prev: string | null;
  animKey: number;
  dir: 1 | -1;
}

function RollingDigit({ char, dir }: { char: string; dir: 1 | -1 }) {
  const [state, setState] = useState<DigitTransition>({
    current: char,
    prev: null,
    animKey: 0,
    dir,
  });

  useEffect(() => {
    setState((s) => {
      if (s.current === char) return s;
      return {
        current: char,
        prev: s.current,
        animKey: s.animKey + 1,
        dir,
      };
    });
  }, [char, dir]);

  if (state.prev === null) {
    return <span className="eta-digit-static">{state.current}</span>;
  }

  const dirClass = state.dir > 0 ? 'is-down' : 'is-up';

  return (
    <span className="eta-digit-slot">
      <span
        key={`out-${state.animKey}`}
        className={`eta-digit-layer eta-digit-out ${dirClass}`}
        aria-hidden="true"
      >
        {state.prev}
      </span>
      <span
        key={`in-${state.animKey}`}
        className={`eta-digit-layer eta-digit-in ${dirClass}`}
        onAnimationEnd={() =>
          setState((s) => (s.animKey === state.animKey ? { ...s, prev: null } : s))
        }
      >
        {state.current}
      </span>
    </span>
  );
}

/**
 * Splits a numeric ETA string (without leading '<') into right-aligned digit
 * positions inside each numeric run so only changing digits roll (e.g. '12 мин' -> '11 мин'
 * keeps '1' stationary and smoothly rolls '2' -> '1').
 */
function renderRollingTokens(body: string, dir: 1 | -1) {
  const tokens = body.match(/\d+|\D+/g) ?? [body];
  return tokens.map((tok, tokIdx) => {
    if (/^\d+$/.test(tok)) {
      const len = tok.length;
      return (
        <span key={`num-${tokIdx}`} className="eta-num-group">
          {Array.from(tok).map((ch, i) => {
            // Key by place value from right (ones=0, tens=1, ...) so 10 -> 9 rolls the ones place cleanly
            const placeFromRight = len - 1 - i;
            return <RollingDigit key={`p-${placeFromRight}`} char={ch} dir={dir} />;
          })}
        </span>
      );
    }
    return (
      <span key={`txt-${tokIdx}`} className="eta-unit">
        {tok}
      </span>
    );
  });
}

function etaRankValue(minutes: number, isArriving: boolean, status?: EtaStatus): number {
  if (status === 'arriving') return -2;
  if (status === 'under_min' || isArriving || !Number.isFinite(minutes) || minutes <= 0) return 0;
  return Math.round(minutes);
}

/**
 * Renders formatted ETA text with:
 * - Modern vertical rolling digit transitions (iOS numericText-style)
 * - Smooth fade/slide appearance & disappearance of the optically hanging '<' sign
 *   (keeping '1 мин' pixel-locked horizontally with zero shift)
 * - Smooth blur-fade swap for the 'прибывает' status
 */
export function EtaText({ minutes, isArriving = false, status }: EtaTextProps) {
  const text = formatEtaMinutes(minutes, isArriving, status);
  const rank = etaRankValue(minutes, isArriving, status);

  const prevRankRef = useRef(rank);
  const dirRef = useRef<1 | -1>(1);
  if (rank !== prevRankRef.current) {
    dirRef.current = rank < prevRankRef.current ? 1 : -1;
    prevRankRef.current = rank;
  }
  const dir = dirRef.current;

  const isWordStatus = status === 'arriving' || text === 'прибывает';
  const showLt = !isWordStatus && text.startsWith('<');
  const numericBody = showLt ? text.slice(1) : text;

  const prevModeRef = useRef<'word' | 'numeric'>(isWordStatus ? 'word' : 'numeric');
  const [modeAnimKey, setModeAnimKey] = useState(0);

  useEffect(() => {
    const nextMode = isWordStatus ? 'word' : 'numeric';
    if (prevModeRef.current !== nextMode) {
      prevModeRef.current = nextMode;
      setModeAnimKey((k) => k + 1);
    }
  }, [isWordStatus]);

  if (isWordStatus) {
    return (
      <span
        key={`word-${modeAnimKey}`}
        className={`eta-arriving-word ${modeAnimKey > 0 ? 'is-swapping' : ''}`}
      >
        прибывает
      </span>
    );
  }

  return (
    <span
      key={`num-${modeAnimKey}`}
      className={`eta-lt-wrap ${modeAnimKey > 0 ? 'is-swapping' : ''}`}
      aria-label={showLt ? `менее ${numericBody}` : numericBody}
    >
      <span className={`eta-lt ${showLt ? 'is-visible' : ''}`} aria-hidden="true">
        &lt;
      </span>
      <span className="eta-numeric-body">{renderRollingTokens(numericBody, dir)}</span>
    </span>
  );
}
