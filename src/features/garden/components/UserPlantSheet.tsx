import { useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import { Bell, CheckSquare, Droplets, FlaskConical, Home, Lightbulb, List, Pencil, Plus, Square, StickyNote, Trash2, Trees, Wind, X } from "lucide-react";
import { PlantImage, type PlantImageSource } from "../../../shared/components/PlantImage";
import { formatSupplementalLight, isMistingEnabled } from "../model/carePreferences";
import { isMistedToday } from "../model/misting";
import { getPrimaryPlantPhotoId, getPlantPhotoIds } from "../model/photos";
import { daysSince, getWateringAnalytics, getWateringHistoryNewestFirst, getWateringStatus, type WateringStatus } from "../model/watering";
import { insertNotePrefix } from "../noteUtils";
import type { PlantDisplay, PlantLocation, UserPlant } from "../types";
import { NoteContent } from "./NoteContent";
import { PlantPhotoGallery } from "./PlantPhotoGallery";

type PlantTab = "care" | "notes" | "reminders";
type Difficulty = "easy" | "medium" | "hard";

function todayStr(): string { return new Date().toISOString().split("T")[0]; }
function formatDate(dateStr: string): string { return new Date(dateStr).toLocaleDateString("ru-RU", { day: "numeric", month: "short" }); }
function StatusBadge({ s }: { s: WateringStatus }) { const cls = { green: "bg-emerald-100 text-emerald-700", yellow: "bg-amber-100 text-amber-700", red: "bg-red-100 text-red-700", gray: "bg-secondary text-secondary-foreground" }[s.color]; return <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${cls}`}>{s.label}</span>; }
function DifficultyBadge({ d }: { d: Difficulty }) { const map = { easy: { label: "Простой", cls: "bg-emerald-100 text-emerald-700" }, medium: { label: "Средний", cls: "bg-amber-100 text-amber-700" }, hard: { label: "Дива ⚠️", cls: "bg-red-100 text-red-700" } }; return <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${map[d].cls}`}>{map[d].label}</span>; }

export function UserPlantSheet({
  up, display, catalogPlant, difficulty, onClose, onEdit, onRemove, onWater, onMist, onFertilize, onMoveLocation,
  onAddNote, onDeleteNote, onToggleNoteItem, onAddReminder, onToggleReminder, onDeleteReminder, onMakePrimaryPhoto,
}: {
  up: UserPlant;
  display: PlantDisplay;
  catalogPlant?: PlantImageSource | null;
  difficulty?: Difficulty;
  onClose: () => void;
  onEdit: () => void;
  onRemove: () => void;
  onWater: () => void;
  onMist: () => void;
  onFertilize: () => void;
  onMoveLocation: (loc: PlantLocation) => void;
  onAddNote: (content: string, eventDate: string) => void;
  onDeleteNote: (noteId: string) => void;
  onToggleNoteItem: (noteId: string, lineIndex: number) => void;
  onAddReminder: (title: string, date: string) => void;
  onToggleReminder: (reminderId: string) => void;
  onDeleteReminder: (reminderId: string) => void;
  onMakePrimaryPhoto: (photoId: string) => void;
}) {
  const wateringHistory = Array.isArray(up.wateringHistory) ? up.wateringHistory : [];
  const status = getWateringStatus({ ...up, wateringHistory });
  const wateringAnalytics = getWateringAnalytics(
    wateringHistory,
    up.wateringInterval,
  );
  const mistingHistory = Array.isArray(up.mistingHistory) ? up.mistingHistory : [];
  const fertilizingHistory = Array.isArray(up.fertilizingHistory) ? up.fertilizingHistory : [];
  const notes = Array.isArray(up.notes) ? up.notes : [];
  const reminders = Array.isArray(up.reminders) ? up.reminders : [];
  const [activeTab, setActiveTab] = useState<PlantTab>("care");
  const [noteText, setNoteText] = useState("");
  const [noteDate, setNoteDate] = useState(todayStr());
  const noteInputRef = useRef<HTMLTextAreaElement>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const previousFocus =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;
    const getFocusable = () =>
      Array.from(
        dialog.querySelectorAll<HTMLElement>(
          'button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter(element => element.getAttribute("aria-hidden") !== "true");

    (getFocusable()[0] ?? dialog).focus();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onCloseRef.current();
        return;
      }
      if (event.key !== "Tab") return;

      const focusable = getFocusable();
      if (focusable.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };

    dialog.addEventListener("keydown", handleKeyDown);
    return () => {
      dialog.removeEventListener("keydown", handleKeyDown);
      previousFocus?.focus();
    };
  }, []);

  const [reminderTitle, setReminderTitle] = useState("");
  const [reminderDate, setReminderDate] = useState(todayStr());
  const mistingEnabled = isMistingEnabled(up);
  const mistToday = isMistedToday(mistingHistory);
  const fertToday = fertilizingHistory[fertilizingHistory.length - 1] === todayStr();
  const lastFert = fertilizingHistory[fertilizingHistory.length - 1];
  const fertDaysUntil = up.fertilizingInterval > 0 && lastFert
    ? up.fertilizingInterval - daysSince(lastFert)
    : null;
  const fertOverdue = fertDaysUntil !== null && fertDaysUntil <= 0;

  const addNotePrefix = (prefix: "- " | "[ ] ") => {
    const input = noteInputRef.current;
    const result = insertNotePrefix(noteText, prefix, input?.selectionStart, input?.selectionEnd);
    setNoteText(result.value);
    window.requestAnimationFrame(() => {
      input?.focus();
      input?.setSelectionRange(result.cursor, result.cursor);
    });
  };

  return (
    <div className="fixed inset-0 z-40 flex flex-col">
      <div className="absolute inset-0 bg-foreground/40 backdrop-blur-sm" onClick={onClose} />
      <motion.div
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={`Карточка растения: ${up.nickname}`}
        initial={{ y: "100%" }} animate={{ y: 0 }} exit={{ y: "100%" }}
        transition={{ type: "spring", damping: 28, stiffness: 280 }}
        className="relative mt-auto bg-background rounded-t-3xl max-h-[93vh] flex flex-col w-full max-w-md mx-auto"
      >
        <div className="flex justify-center pt-3 pb-1 flex-shrink-0"><div className="w-10 h-1 rounded-full bg-border" /></div>

        <div className="flex-1 overflow-y-auto">
          <div className="relative">
            <PlantImage catalogPlant={catalogPlant} photoId={getPrimaryPlantPhotoId(up)} emoji={display.emoji} className="w-full h-48" />
            <button type="button" type="button" onClick={onClose} aria-label="Закрыть карточку" className="absolute top-3 right-3 w-9 h-9 rounded-full bg-background/80 backdrop-blur flex items-center justify-center"><X size={18} /></button>
          </div>

          <PlantPhotoGallery
            photoIds={getPlantPhotoIds(up)}
            primaryPhotoId={getPrimaryPlantPhotoId(up)}
            catalogPlant={catalogPlant}
            emoji={display.emoji}
            onMakePrimaryPhoto={onMakePrimaryPhoto}
          />

          <div className="px-5 pt-3">
            <div className="flex items-start justify-between mb-2">
              <div>
                <h2 className="text-xl font-bold text-foreground leading-tight">{up.nickname}</h2>
                {display.latinName && <p className="text-sm text-muted-foreground italic">{display.latinName}</p>}
              </div>
              <div className="flex gap-2">
                <button type="button" type="button" onClick={onEdit} aria-label="Редактировать растение" className="w-9 h-9 rounded-full bg-secondary flex items-center justify-center flex-shrink-0"><Pencil size={15} className="text-primary" /></button>
                <button type="button" type="button" onClick={onRemove} aria-label="Удалить растение" className="w-9 h-9 rounded-full bg-red-50 flex items-center justify-center flex-shrink-0"><Trash2 size={15} className="text-red-400" /></button>
              </div>
            </div>

            <div className="flex flex-wrap gap-2 mb-3">
              <StatusBadge s={status} />
              {difficulty && <DifficultyBadge d={difficulty} />}
              <span className={`text-xs font-medium px-2 py-0.5 rounded-full flex items-center gap-1 ${up.location === "home" ? "bg-sky-100 text-sky-700" : "bg-emerald-100 text-emerald-700"}`}>
                {up.location === "home" ? <><Home size={10} /> Дома</> : <><Trees size={10} /> Участок</>}
              </span>
              {fertOverdue && <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-amber-100 text-amber-700 flex items-center gap-1"><FlaskConical size={10} /> Удобрить</span>}
              {mistingEnabled && (
                <span className={`text-xs font-medium px-2 py-0.5 rounded-full flex items-center gap-1 ${mistToday ? "bg-sky-100 text-sky-700" : "bg-secondary text-muted-foreground"}`}>
                  <Wind size={10} /> {mistToday ? "Опрыснуто сегодня" : "Не опрыснуто сегодня"}
                </span>
              )}
              {up.supplementalLight && (
                <span className="text-xs font-medium px-2 py-0.5 rounded-full bg-amber-50 text-amber-700 flex items-center gap-1">
                  <Lightbulb size={10} /> {formatSupplementalLight(up.supplementalLight)}
                </span>
              )}
            </div>

            <div className="flex bg-muted rounded-2xl p-1 gap-1 mb-4">
              {(["home", "outdoor"] as const).map(loc => (
                <button type="button" key={loc} onClick={() => onMoveLocation(loc)}
                  className={`flex-1 flex items-center justify-center gap-1.5 py-2 rounded-xl text-xs font-medium transition-all ${up.location === loc ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"}`}>
                  {loc === "home" ? <><Home size={13} /> Дома</> : <><Trees size={13} /> На участке</>}
                </button>
              ))}
            </div>

            <div className="flex bg-muted rounded-2xl p-1 gap-1 mb-4">
              {([
                { id: "care" as PlantTab, icon: <Droplets size={13} />, label: "Уход" },
                { id: "notes" as PlantTab, icon: <StickyNote size={13} />, label: `Заметки${notes.length ? ` (${notes.length})` : ""}` },
                { id: "reminders" as PlantTab, icon: <Bell size={13} />, label: `Напомин.${reminders.filter(r => !r.done).length ? ` (${reminders.filter(r => !r.done).length})` : ""}` },
              ]).map(t => (
                <button type="button" key={t.id} onClick={() => setActiveTab(t.id)}
                  className={`flex-1 flex items-center justify-center gap-1 py-2 rounded-xl text-xs font-medium transition-all ${activeTab === t.id ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"}`}>
                  {t.icon}{t.label}
                </button>
              ))}
            </div>

            {activeTab === "care" && (
              <div className="space-y-4 pb-4">
                <div className="grid grid-cols-2 gap-3">
                  <div className="bg-secondary rounded-2xl p-3"><p className="text-xs text-muted-foreground mb-1">Поливов</p><p className="text-2xl font-bold text-foreground">{wateringHistory.length}</p></div>
                  <div className="bg-secondary rounded-2xl p-3"><p className="text-xs text-muted-foreground mb-1">Добавлено</p><p className="text-sm font-semibold text-foreground">{formatDate(up.addedAt)}</p></div>
                </div>

                <div className="bg-card border border-border rounded-2xl p-4">
                  <p className="text-[11px] font-bold text-muted-foreground uppercase tracking-widest mb-3">Аналитика полива</p>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <p className="text-xs text-muted-foreground">Средний интервал</p>
                      <p className="text-lg font-semibold text-foreground">
                        {wateringAnalytics.averageInterval === null
                          ? "Недостаточно данных"
                          : `${wateringAnalytics.averageInterval.toFixed(1)} дн.`}
                      </p>
                    </div>
                    <div>
                      <p className="text-xs text-muted-foreground">Типичный интервал</p>
                      <p className="text-lg font-semibold text-foreground">
                        {wateringAnalytics.medianInterval === null
                          ? "—"
                          : `${Math.round(wateringAnalytics.medianInterval)} дн.`}
                      </p>
                    </div>
                  </div>
                  <p className="mt-2 text-xs text-muted-foreground">
                    Учтено {wateringAnalytics.validWateringCount} отметок полива
                    {wateringAnalytics.intervalCount > 0
                      ? ` и ${wateringAnalytics.intervalCount} интервалов`
                      : ""}.
                    {wateringAnalytics.trend === "more-frequent"
                      ? " В последнее время поливы стали чаще."
                      : wateringAnalytics.trend === "less-frequent"
                        ? " В последнее время интервалы стали длиннее."
                        : wateringAnalytics.trend === "stable"
                          ? " Интервалы полива относительно стабильны."
                          : " Для оценки динамики нужны дополнительные отметки."}
                  </p>
                  {wateringAnalytics.intervals.length > 0 && (
                    <div className="mt-3">
                      <p className="mb-2 text-xs text-muted-foreground">Интервалы между последними поливами</p>
                      <div className="flex flex-wrap gap-1.5" aria-label="Интервалы между поливами в днях">
                        {wateringAnalytics.intervals.slice(-6).map((days, index) => (
                          <span key={`${index}-${days}`} className="rounded-full bg-secondary px-2.5 py-1 text-xs text-foreground">
                            {days} дн.
                          </span>
                        ))}
                      </div>
                    </div>
                  )}
                  {wateringAnalytics.suggestionReason && (
                    <div className="mt-3 rounded-xl bg-primary/5 p-3">
                      <p className="text-xs font-medium text-foreground">Можно рассмотреть изменение графика</p>
                      <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{wateringAnalytics.suggestionReason}</p>
                      <button type="button"
                        type="button"
                        onClick={onEdit}
                        className="mt-2 rounded-lg border border-border bg-card px-3 py-2 text-xs font-medium text-foreground"
                      >
                        Проверить настройки полива
                      </button>
                      <p className="mt-2 text-[10px] text-muted-foreground">
                        Интервал не меняется автоматически. Учитывайте сезон, освещение и влажность грунта.
                      </p>
                    </div>
                  )}
                </div>

                {up.supplementalLight && (
                  <div className="bg-card border border-border rounded-2xl p-4">
                    <p className="text-[11px] font-bold text-muted-foreground uppercase tracking-widest flex items-center gap-1"><Lightbulb size={11} /> Доп. освещение</p>
                    <p className="mt-2 text-sm font-semibold text-foreground">Ежедневно {formatSupplementalLight(up.supplementalLight)}</p>
                  </div>
                )}

                {mistingEnabled && (
                  <div className="bg-card border border-border rounded-2xl p-4">
                    <div className="flex items-center justify-between mb-2">
                      <p className="text-[11px] font-bold text-muted-foreground uppercase tracking-widest flex items-center gap-1"><Wind size={11} /> Опрыскивание</p>
                      <span className={`text-xs font-medium ${mistToday ? "text-sky-600" : "text-muted-foreground"}`}>{mistToday ? "Опрыснуто сегодня ✓" : "Сегодня ещё не опрыскивали"}</span>
                    </div>
                    <div className="flex flex-wrap gap-2 mb-3">
                      {mistingHistory.length === 0 ? <p className="text-xs text-muted-foreground">Опрыскиваний пока нет</p> : (
                        [...mistingHistory].reverse().slice(0, 6).map((date, index) => <span key={`${date}-${index}`} className="text-xs bg-sky-100 text-sky-700 px-2.5 py-1 rounded-full">💨 {formatDate(date)}</span>)
                      )}
                    </div>
                    <button type="button" onClick={onMist} disabled={mistToday}
                      className={`w-full py-2.5 rounded-xl text-xs font-medium flex items-center justify-center gap-1.5 transition-colors ${mistToday ? "bg-sky-50 text-sky-600" : "bg-sky-100 text-sky-700 hover:bg-sky-200"}`}>
                      <Wind size={13} /> {mistToday ? "Опрыснуто сегодня ✓" : "Отметить опрыскивание"}
                    </button>
                  </div>
                )}

                <div className="bg-card border border-border rounded-2xl p-4">
                  <div className="flex items-center justify-between mb-2">
                    <p className="text-[11px] font-bold text-muted-foreground uppercase tracking-widest flex items-center gap-1"><FlaskConical size={11} /> Удобрения</p>
                    {fertDaysUntil !== null && <span className={`text-xs font-medium ${fertOverdue ? "text-amber-600" : "text-muted-foreground"}`}>{fertOverdue ? `Просрочено ${Math.abs(fertDaysUntil)} дн.` : fertDaysUntil === 0 ? "Сегодня" : `Через ${fertDaysUntil} дн.`}</span>}
                  </div>
                  <div className="flex flex-wrap gap-2 mb-3">
                    {fertilizingHistory.length === 0 ? <p className="text-xs text-muted-foreground">Ещё не удобрялось</p> : (
                      [...fertilizingHistory].reverse().slice(0, 6).map((d, i) => <span key={`${d}-${i}`} className="text-xs bg-amber-50 text-amber-700 px-2.5 py-1 rounded-full">🌱 {formatDate(d)}</span>)
                    )}
                  </div>
                  <button type="button" onClick={onFertilize} disabled={fertToday}
                    className={`w-full py-2.5 rounded-xl text-xs font-medium flex items-center justify-center gap-1.5 transition-colors ${fertToday ? "bg-amber-50 text-amber-600" : "bg-amber-100 text-amber-700 hover:bg-amber-200"}`}>
                    <FlaskConical size={13} /> {fertToday ? "Удобрено сегодня ✓" : "Отметить удобрение"}
                  </button>
                </div>

                {wateringHistory.length > 0 && (
                  <div><p className="text-[11px] font-bold text-muted-foreground uppercase tracking-widest mb-2">История полива</p><div className="flex flex-wrap gap-2">
                    {getWateringHistoryNewestFirst(wateringHistory).slice(0, 8).map((d, i) => <span key={`${d}-${i}`} className="text-xs bg-primary/10 text-primary px-2.5 py-1 rounded-full">💧 {formatDate(d)}</span>)}
                  </div></div>
                )}

                {up.customDescription && <div className="bg-secondary rounded-2xl p-4"><p className="text-[11px] font-bold text-muted-foreground uppercase tracking-widest mb-2">Описание</p><p className="text-sm text-foreground leading-relaxed">{up.customDescription}</p></div>}
              </div>
            )}

            {activeTab === "notes" && (
              <div className="space-y-3 pb-4">
                <div className="bg-secondary rounded-2xl p-3">
                  <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest mb-2">Новая заметка</p>
                  <label className="mb-2 block text-xs font-medium text-muted-foreground">Дата события
                    <input type="date" value={noteDate} onChange={e => setNoteDate(e.target.value)} className="mt-1 w-full rounded-xl border border-border bg-card px-3 py-2.5 text-sm text-foreground outline-none" />
                  </label>
                  <div className="mb-2 flex gap-2">
                    <button type="button" type="button" onClick={() => addNotePrefix("- ")} className="flex items-center gap-1.5 rounded-lg bg-card px-2.5 py-1.5 text-[11px] font-medium text-foreground border border-border"><List size={13} /> Маркер</button>
                    <button type="button" type="button" onClick={() => addNotePrefix("[ ] ")} className="flex items-center gap-1.5 rounded-lg bg-card px-2.5 py-1.5 text-[11px] font-medium text-foreground border border-border"><CheckSquare size={13} /> Чекбокс</button>
                  </div>
                  <textarea ref={noteInputRef} value={noteText} onChange={e => setNoteText(e.target.value)} placeholder={"Например:\nОбработала от паутинного клеща, средство ...\nВнесла удобрение ...\nПересадила в грунт ..."} rows={4}
                    className="w-full bg-card rounded-xl px-3 py-2.5 text-sm outline-none placeholder:text-muted-foreground resize-none border border-border" />
                  <button type="button" onClick={() => { if (noteText.trim()) { onAddNote(noteText.trim(), noteDate); setNoteText(""); setNoteDate(todayStr()); } }} disabled={!noteText.trim()}
                    className="mt-2 w-full py-2.5 rounded-xl bg-primary text-primary-foreground text-xs font-medium disabled:opacity-40 flex items-center justify-center gap-1.5"><Plus size={13} /> Добавить заметку</button>
                </div>

                {notes.length === 0 ? (
                  <div className="text-center py-10"><StickyNote size={32} className="mx-auto text-muted-foreground mb-2 opacity-40" /><p className="text-sm text-muted-foreground">Нет заметок. Добавьте первую!</p></div>
                ) : (
                  [...notes].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).map(note => (
                    <div key={note.id} className="bg-card border border-border rounded-2xl p-3.5 relative group">
                      <div className="flex items-start justify-between gap-2 mb-1"><p className="text-[10px] text-muted-foreground">{formatDate(note.createdAt)}</p><button type="button" type="button" aria-label="Удалить заметку" onClick={() => onDeleteNote(note.id)} className="opacity-50 hover:opacity-100 transition-opacity"><Trash2 size={12} className="text-red-400" /></button></div>
                      <NoteContent content={note.content} onToggleChecklist={lineIndex => onToggleNoteItem(note.id, lineIndex)} />
                    </div>
                  ))
                )}
              </div>
            )}

            {activeTab === "reminders" && (
              <div className="space-y-3 pb-4">
                <div className="bg-secondary rounded-2xl p-3">
                  <p className="text-[11px] font-bold text-muted-foreground uppercase tracking-widest mb-2">Новое напоминание</p>
                  <input value={reminderTitle} onChange={e => setReminderTitle(e.target.value)} placeholder="Что нужно сделать?" className="w-full bg-card rounded-xl px-3 py-2.5 text-sm outline-none placeholder:text-muted-foreground border border-border mb-2" />
                  <input type="date" value={reminderDate} onChange={e => setReminderDate(e.target.value)} className="w-full bg-card rounded-xl px-3 py-2.5 text-sm outline-none border border-border mb-2" />
                  <button type="button" onClick={() => { if (reminderTitle.trim()) { onAddReminder(reminderTitle.trim(), reminderDate); setReminderTitle(""); setReminderDate(todayStr()); } }} disabled={!reminderTitle.trim()}
                    className="w-full py-2.5 rounded-xl bg-primary text-primary-foreground text-xs font-medium disabled:opacity-40 flex items-center justify-center gap-1.5"><Bell size={13} /> Добавить напоминание</button>
                </div>

                {reminders.length === 0 ? (
                  <div className="text-center py-10"><Bell size={32} className="mx-auto text-muted-foreground mb-2 opacity-40" /><p className="text-sm text-muted-foreground">Нет напоминаний</p></div>
                ) : (
                  [...reminders].sort((a, b) => a.date.localeCompare(b.date)).map(r => {
                    const isPast = r.date < todayStr();
                    return (
                      <div key={r.id} className={`bg-card border rounded-2xl p-3.5 flex items-start gap-3 ${r.done ? "border-border opacity-60" : isPast ? "border-red-200 bg-red-50/30" : "border-border"}`}>
                        <button type="button" onClick={() => onToggleReminder(r.id)} className="mt-0.5 flex-shrink-0">{r.done ? <CheckSquare size={18} className="text-primary" /> : <Square size={18} className="text-muted-foreground" />}</button>
                        <div className="flex-1 min-w-0"><p className={`text-sm font-medium leading-tight ${r.done ? "line-through text-muted-foreground" : "text-foreground"}`}>{r.title}</p><p className={`text-xs mt-0.5 ${isPast && !r.done ? "text-red-500" : "text-muted-foreground"}`}>{isPast && !r.done ? "⚠️ " : "📅 "}{formatDate(r.date)}</p></div>
                        <button type="button" onClick={() => onDeleteReminder(r.id)}><Trash2 size={13} className="text-muted-foreground hover:text-red-400 transition-colors" /></button>
                      </div>
                    );
                  })
                )}
              </div>
            )}
          </div>
        </div>

        <div className="px-5 pb-6 pt-3 border-t border-border bg-background flex gap-3 flex-shrink-0">
          <button type="button" onClick={onWater} className="flex-1 bg-primary text-primary-foreground py-3.5 rounded-2xl font-semibold flex items-center justify-center gap-2 text-sm"><Droplets size={16} /> Полить</button>
          {mistingEnabled && (
            <button type="button" onClick={onMist} disabled={mistToday}
              className={`flex-1 py-3.5 rounded-2xl font-semibold flex items-center justify-center gap-2 text-sm ${mistToday ? "bg-sky-50 text-sky-600" : "bg-sky-100 text-sky-700"}`}>
              <Wind size={16} /> {mistToday ? "Опрыснуто ✓" : "Опрыснуть"}
            </button>
          )}
        </div>
      </motion.div>
    </div>
  );
}
