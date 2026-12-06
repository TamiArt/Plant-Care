import { normalizeWateringInterval, type WateringStatus } from "../model/watering";

function WaterDrop({
  filled,
  urgent,
  muted,
  warning,
}: {
  filled: boolean;
  urgent: boolean;
  muted: boolean;
  warning: boolean;
}) {
  const color = urgent
    ? "#ef4444"
    : muted
      ? "#9ca3af"
      : warning
        ? "#d97706"
        : "#2d5a27";

  return (
    <svg width="9" height="12" viewBox="0 0 9 12" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path
        d="M4.5 0 C4.5 0 0 5.2 0 7.8 C0 10.1 2.02 12 4.5 12 C6.98 12 9 10.1 9 7.8 C9 5.2 4.5 0 4.5 0Z"
        fill={filled || urgent ? color : "none"}
        stroke={color}
        strokeWidth="0.8"
        opacity={filled || urgent ? 1 : 0.35}
      />
    </svg>
  );
}

export function WateringIndicator({ status, interval }: { status: WateringStatus; interval: number }) {
  const maximumDrops = 10;
  const safeInterval = normalizeWateringInterval(interval);
  const total = Math.min(safeInterval, maximumDrops);
  const urgent = status.color === "red";
  const muted = status.color === "gray";
  const warning = status.color === "yellow";
  const filled = urgent
    ? 0
    : safeInterval <= maximumDrops
      ? Math.max(0, status.daysUntil)
      : Math.round((Math.max(0, status.daysUntil) / safeInterval) * maximumDrops);
  const labelColor = urgent
    ? "text-red-500"
    : status.color === "yellow"
      ? "text-amber-600"
      : "text-muted-foreground";

  let label: string;
  if (muted) label = "Полейте сегодня";
  else if (urgent) label = status.daysUntil < 0 ? `Просрочено на ${Math.abs(status.daysUntil)} дн.` : "Полить сегодня";
  else if (status.daysUntil === 1) label = "Полить завтра";
  else label = `До полива ${status.daysUntil} дн.`;

  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-0.5 flex-wrap" aria-label={label}>
        {Array.from({ length: total }).map((_, index) => (
          <WaterDrop
            key={index}
            filled={index < filled}
            urgent={urgent}
            muted={muted}
            warning={warning}
          />
        ))}
      </div>
      <p className={`text-[11px] font-medium leading-none ${labelColor}`}>{label}</p>
    </div>
  );
}
