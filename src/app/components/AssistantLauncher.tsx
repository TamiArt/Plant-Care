import type { Dispatch, SetStateAction } from "react";
import { Bot } from "lucide-react";
import type { AssistantContext } from "../../features/assistant";
import type { UserPlant } from "../../features/garden";
import { resolvePlantDisplay } from "../plantPresentation";

interface AssistantLauncherProps {
  isLoading: boolean;
  isOpen: boolean;
  plant: UserPlant | null;
  setIsOpen: Dispatch<SetStateAction<boolean>>;
  setContext: Dispatch<SetStateAction<AssistantContext | undefined>>;
}

export function AssistantLauncher({
  isLoading,
  isOpen,
  plant,
  setIsOpen,
  setContext,
}: AssistantLauncherProps) {
  if (isLoading || isOpen) return null;

  return (
    <button
      type="button"
      onClick={() => {
        if (plant) {
          const display = resolvePlantDisplay(plant);
          setContext({
            name: display.name,
            latinName: display.latinName,
            wateringInterval: plant.wateringInterval,
            description: plant.customDescription,
          });
        } else {
          setContext(undefined);
        }
        setIsOpen(true);
      }}
      aria-label="Открыть ИИ Садовода"
      title="ИИ Садовод"
      className="absolute bottom-20 right-4 z-[60] flex h-12 w-12 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-xl ring-4 ring-background/80 transition-transform active:scale-95"
      style={{ bottom: "calc(5rem + env(safe-area-inset-bottom))" }}
    >
      <Bot size={21} />
    </button>
  );
}
