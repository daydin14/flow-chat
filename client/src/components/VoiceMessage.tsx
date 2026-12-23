import { useEffect, useRef, useState } from 'react';

interface VoiceMessageProps {
  url: string;
  durationSec?: number;
  peaks?: number[];
  isMine?: boolean;
}

function formatDuration(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, '0')}`;
}

/** Deterministic fallback bars when a message has no stored peaks. */
function fallbackPeaks(seed: string): number[] {
  let h = 0;
  for (let i = 0; i < seed.length; i++) h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  return Array.from({ length: 32 }, () => {
    h = (h * 1103515245 + 12345) >>> 0;
    return 0.25 + ((h >> 16) % 70) / 100;
  });
}

export function VoiceMessage({ url, durationSec, peaks, isMine }: VoiceMessageProps) {
  const audioRef = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [current, setCurrent] = useState(0);
  const [duration, setDuration] = useState(durationSec ?? 0);
  const bars = peaks && peaks.length > 0 ? peaks : fallbackPeaks(url);
  const progress = duration > 0 ? current / duration : 0;

  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const onTime = () => setCurrent(audio.currentTime);
    const onMeta = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) setDuration(audio.duration);
    };
    const onEnd = () => {
      setPlaying(false);
      setCurrent(0);
    };
    audio.addEventListener('timeupdate', onTime);
    audio.addEventListener('loadedmetadata', onMeta);
    audio.addEventListener('ended', onEnd);
    return () => {
      audio.removeEventListener('timeupdate', onTime);
      audio.removeEventListener('loadedmetadata', onMeta);
      audio.removeEventListener('ended', onEnd);
    };
  }, []);

  const toggle = () => {
    const audio = audioRef.current;
    if (!audio) return;
    if (playing) {
      audio.pause();
      setPlaying(false);
    } else {
      void audio.play().catch(() => setPlaying(false));
      setPlaying(true);
    }
  };

  const seek = (e: React.MouseEvent<HTMLDivElement>) => {
    const audio = audioRef.current;
    if (!audio || duration <= 0) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
    audio.currentTime = ratio * duration;
    setCurrent(audio.currentTime);
  };

  return (
    <div className="flex min-w-52 items-center gap-2" onClick={(e) => e.stopPropagation()}>
      <audio ref={audioRef} src={url} preload="metadata" />
      <button
        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-sm shadow-sm transition-transform hover:scale-105 active:scale-95 ${
          isMine ? 'bg-white text-indigo-600' : 'flow-gradient text-white'
        }`}
        onClick={toggle}
        aria-label={playing ? 'Pause voice message' : 'Play voice message'}
      >
        {playing ? '⏸' : '▶'}
      </button>
      <div
        className="flex h-8 flex-1 cursor-pointer items-center gap-[2px]"
        onClick={seek}
        role="progressbar"
        aria-valuenow={Math.round(progress * 100)}
        aria-valuemin={0}
        aria-valuemax={100}
      >
        {bars.map((peak, i) => (
          <span
            key={i}
            className={`w-[3px] rounded-full ${
              i / bars.length <= progress ? 'bg-current' : 'bg-current opacity-35'
            }`}
            style={{ height: `${Math.max(12, peak * 100)}%` }}
          />
        ))}
      </div>
      <span className="shrink-0 text-xs tabular-nums opacity-80">
        {formatDuration(playing || current > 0 ? current : duration)}
      </span>
    </div>
  );
}
