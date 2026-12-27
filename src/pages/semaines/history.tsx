import { useState } from "react"
import { format, parseISO } from "date-fns"
import { fr } from "date-fns/locale"
import { ChevronDown, NotebookText, Search, Trophy } from "lucide-react"

import { Input } from "@/components/ui/input"

import { cn } from "@/lib/utils"
import type { Sprint, SprintTask } from "@/services/supabase/sprints"
import type { Pole } from "@/types/domain"
import { Stat } from "./backlog"
import { TaskLine } from "./components"
import { loadOf, rangeLabel, type Fiance } from "./lib"

/**
 * Historique : tout ce qui a été terminé, semaine par semaine (la plus récente en haut),
 * avec le total depuis le début — pour voir le chemin parcouru. Chaque tâche se déplie (lecture seule)
 * pour relire sa description ; la recherche porte sur les titres et les notes.
 */
export function History({ sprints, tasks, fiances, poles }: { sprints: Sprint[]; tasks: SprintTask[]; fiances: Fiance[]; poles: Pole[] }) {
  const done = tasks.filter((t) => t.status === "done" && t.sprintId)
  const weeks = sprints.map((s, i) => ({ s, n: i + 1, done: done.filter((t) => t.sprintId === s.id) }))
    .filter((w) => w.done.length > 0 || w.s.closedAt).reverse()
  const points = (list: SprintTask[]) => list.reduce((n, t) => n + (t.points ?? 0), 0)
  const [query, setQuery] = useState("")
  const q = normalize(query.trim())
  const matches = (t: SprintTask) => !q || normalize(`${t.title} ${t.notes ?? ""}`).includes(q)
  const shown = q ? weeks.map((w) => ({ ...w, done: w.done.filter(matches) })).filter((w) => w.done.length > 0) : weeks

  if (!weeks.length) return <p className="rounded-xl border p-8 text-center text-sm text-muted-foreground">Rien de terminé pour l'instant : l'historique se remplit au fil des semaines.</p>

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label="Tâches terminées" value={String(done.length)} sub={`en ${weeks.length} semaine${weeks.length > 1 ? "s" : ""}`} />
        <Stat label="Points terminés" value={String(points(done))} />
        <Stat label="Par personne" value={fiances.map((f) => `${f.name} ${loadOf(done, f.id)}`).join(" · ")} sub="une tâche à deux compte pour chacun" />
      </div>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
        <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Rechercher dans les tâches terminées et leurs notes"
          aria-label="Rechercher dans l'historique" className="pl-9" />
      </div>
      <div className="space-y-3">
        {shown.length === 0 && <p className="rounded-xl border p-6 text-center text-sm text-muted-foreground">Aucune tâche terminée ne correspond.</p>}
        {shown.map((w, i) => (
          <Week key={`${w.s.id}-${q ? "q" : ""}`} n={w.n} sprint={w.s} done={w.done} fiances={fiances} poles={poles} defaultOpen={q ? true : i === 0} />
        ))}
      </div>
    </div>
  )
}

function Week({ n, sprint, done, fiances, poles, defaultOpen }: {
  n: number; sprint: Sprint; done: SprintTask[]; fiances: Fiance[]; poles: Pole[]; defaultOpen: boolean
}) {
  const [open, setOpen] = useState(defaultOpen)
  const pts = done.reduce((x, t) => x + (t.points ?? 0), 0)
  return (
    <section className="overflow-hidden rounded-xl border bg-card">
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}
        className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-left hover:bg-muted/30">
        <Trophy className="size-4 text-amber-500" aria-hidden />
        <span className="text-sm font-semibold">Semaine {n}</span>
        <span className="text-xs text-muted-foreground">{rangeLabel(sprint)}{!sprint.closedAt && " · en cours"}</span>
        <span className="ml-auto text-xs tabular-nums text-muted-foreground">
          {done.length} tâche{done.length > 1 ? "s" : ""} · {pts} pts · {fiances.map((f) => `${f.name} ${loadOf(done, f.id)}/${sprint.capacity[f.id] ?? 0}`).join(" · ")}
        </span>
        <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")} />
      </button>
      {open && (
        <ul className="divide-y border-t">
          {done.length === 0 && <li className="p-3 text-sm text-muted-foreground">Rien de terminé cette semaine-là.</li>}
          {done.map((t) => <DoneTask key={t.id} task={t} fiances={fiances} poles={poles} />)}
        </ul>
      )}
    </section>
  )
}

/** Tâche terminée, en lecture seule : un clic déplie sa description et qui l'a validée. */
function DoneTask({ task, fiances, poles }: { task: SprintTask; fiances: Fiance[]; poles: Pole[] }) {
  const [open, setOpen] = useState(false)
  const notes = task.notes?.trim()
  const validator = fiances.find((f) => f.id === task.validatedBy)?.name
  return (
    <li>
      <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open}
        className="flex w-full items-start gap-2 p-3 text-left hover:bg-muted/30">
        <TaskLine task={task} fiances={fiances} poles={poles} />
        <span className="ml-auto flex shrink-0 items-center gap-1 pt-0.5 text-muted-foreground">
          {notes && <NotebookText className="size-3.5" aria-label="A une description" />}
          <ChevronDown className={cn("size-4 transition-transform", open && "rotate-180")} aria-hidden />
        </span>
      </button>
      {open && (
        <div className="space-y-2 px-3 pb-3">
          {notes
            ? <p className="whitespace-pre-wrap break-words rounded-lg bg-muted/40 p-3 text-sm">{notes}</p>
            : <p className="text-sm text-muted-foreground">Pas de description.</p>}
          <p className="text-xs text-muted-foreground">
            {task.doneAt && `Terminée le ${format(parseISO(task.doneAt), "EEEE d MMMM", { locale: fr })}`}
            {validator && ` · validée par ${validator}`}
            {task.parentTitle && ` · découpée depuis « ${task.parentTitle} »`}
          </p>
        </div>
      )}
    </li>
  )
}

const normalize = (s: string) => s.normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase()
