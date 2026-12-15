import { formatEtaMinutes } from '../types/transport';

interface EtaTextProps {
  minutes: number;
  isArriving?: boolean;
}

/**
 * Renders formatted ETA text with an optically hanging '<' sign for '<1 мин'
 * so '1 мин' stays pixel-locked and never shifts horizontally when toggling
 * between '1 мин' and '<1 мин'.
 */
export function EtaText({ minutes, isArriving = false }: EtaTextProps) {
  const text = formatEtaMinutes(minutes, isArriving);
  if (text.startsWith('<')) {
    return (
      <span className="eta-lt-wrap" aria-label={`менее ${text.slice(1)}`}>
        <span className="eta-lt" aria-hidden="true">
          &lt;
        </span>
        {text.slice(1)}
      </span>
    );
  }
  return <>{text}</>;
}
