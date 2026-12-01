import { useCallback } from "react";
import type { PlantNote, PlantReminder, UserPlant } from "../types";

type MutationResult = { ok: boolean; error?: string };
type MutatePlant = (
  id: string,
  mutate: (plant: UserPlant) => UserPlant,
) => Promise<MutationResult>;

interface UseGardenNoteActionsOptions {
  mutatePlant: MutatePlant;
  createId: () => string;
  todayStr: () => string;
}

export function useGardenNoteActions({
  mutatePlant,
  createId,
  todayStr,
}: UseGardenNoteActionsOptions) {
  const addNote = useCallback(
    (id: string, content: string, eventDate: string = todayStr()) => {
      const note: PlantNote = {
        id: createId(),
        createdAt: /^\d{4}-\d{2}-\d{2}$/.test(eventDate)
          ? eventDate
          : todayStr(),
        content,
      };

      return mutatePlant(id, plant => ({
        ...plant,
        notes: [...plant.notes, note],
      }));
    },
    [mutatePlant, createId, todayStr],
  );

  const updateNote = useCallback(
    (plantId: string, noteId: string, content: string) =>
      mutatePlant(plantId, plant => ({
        ...plant,
        notes: plant.notes.map(note =>
          note.id === noteId ? { ...note, content } : note,
        ),
      })),
    [mutatePlant],
  );

  const deleteNote = useCallback(
    (plantId: string, noteId: string) =>
      mutatePlant(plantId, plant => ({
        ...plant,
        notes: plant.notes.filter(note => note.id !== noteId),
      })),
    [mutatePlant],
  );

  const addReminder = useCallback(
    (plantId: string, title: string, date: string) => {
      const reminder: PlantReminder = {
        id: createId(),
        title,
        date,
        done: false,
      };

      return mutatePlant(plantId, plant => ({
        ...plant,
        reminders: [...plant.reminders, reminder],
      }));
    },
    [mutatePlant, createId],
  );

  const toggleReminder = useCallback(
    (plantId: string, reminderId: string) =>
      mutatePlant(plantId, plant => ({
        ...plant,
        reminders: plant.reminders.map(reminder =>
          reminder.id === reminderId
            ? { ...reminder, done: !reminder.done }
            : reminder,
        ),
      })),
    [mutatePlant],
  );

  const deleteReminder = useCallback(
    (plantId: string, reminderId: string) =>
      mutatePlant(plantId, plant => ({
        ...plant,
        reminders: plant.reminders.filter(
          reminder => reminder.id !== reminderId,
        ),
      })),
    [mutatePlant],
  );

  return {
    addNote,
    updateNote,
    deleteNote,
    addReminder,
    toggleReminder,
    deleteReminder,
  };
}
