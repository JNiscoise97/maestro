import { Eye, MessageCircle, Send } from "lucide-react"

import { PROSPECT_LISTS, guestList } from "@/lib/prospect"
import { cn } from "@/lib/utils"
import type { Guest } from "@/types/domain"
import { statusIn, type Coverage } from "./invitation-coverage"

/** Où en est un invité avec l'invitation : reçue, vue, réponse (et son message, en entier). */
export type Trail = {
  /** Date d'envoi de l'invitation (à lui ou à son inséparable), ou null. */
  sentAt: string | null
  /** Nom de la communication de l'invitation (M-6). */
  commName: string
  /** Dernière connexion ou visite de l'invitation (journal), ou null. */
  lastVisit: string | null
  coverage: Map<string, Coverage>
  nameById: Map<string, string>
}

const ANSWER = {
  yes: { label: "Oui", cls: "text-emerald-700 dark:text-emerald-400" },
  unsure: { label: "Ne sait pas encore", cls: "text-sky-700 dark:text-sky-400" },
  no: { label: "Non", cls: "text-muted-foreground" },
  pending: { label: "Pas de réponse", cls: "text-amber-700 dark:text-amber-400" },
} as const

const day = (iso: string) => new Date(iso).toLocaleDateString("fr-FR", { day: "numeric", month: "short" })

export function InvitationTrail({ guest, trail }: { guest: Guest; trail: Trail }) {
  const c = trail.coverage.get(guest.id)
  const status = statusIn(trail.coverage, guest.id)
  const answer = ANSWER[status]
  const r = c?.response
  // Réponse donnée par un proche : son nom (celui qui a rempli le formulaire).
  const by = c?.via === "party" && r ? (r.guestId ? trail.nameById.get(r.guestId) : null) ?? r.name : null
  const moments = c?.member ? Object.values(c.member.moments) : []
  const yesMoments = moments.filter((a) => a === "yes").length
  const list = PROSPECT_LISTS.find((l) => l.value === guestList(guest))

  return (
    <div className="space-y-1.5 rounded-lg bg-muted/40 px-3 py-2 text-xs">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
        {list && <span className={cn("rounded-full px-2 py-0.5 text-[11px] font-medium", list.color)}>{list.label}</span>}
        <Step icon={Send} ok={!!trail.sentAt} label={trail.sentAt ? `Invitation (${trail.commName}) reçue le ${day(trail.sentAt)}` : `Invitation (${trail.commName}) pas encore envoyée`} />
        <Step icon={Eye} ok={!!trail.lastVisit}
          label={trail.lastVisit ? `Vue · dernière visite le ${day(trail.lastVisit)}` : "Pas encore vue"} />
        <span className="inline-flex items-center gap-1.5">
          <MessageCircle className={cn("size-3.5 shrink-0", r ? "text-emerald-600" : "text-muted-foreground")} aria-hidden />
          {r ? <>Répondu le {day(r.createdAt)}{by && ` par ${by}`} : </> : null}
          <b className={answer.cls}>{answer.label}</b>
          {r?.attendance === "probably-not" && <span className="text-muted-foreground">(probablement pas)</span>}
          {status === "yes" && moments.length > 0 && (
            <span className="text-muted-foreground">· {yesMoments} moment{yesMoments > 1 ? "s" : ""} sur {moments.length}</span>
          )}
        </span>
      </div>
      {r?.message?.trim() && (
        <p className="whitespace-pre-wrap break-words border-l-2 border-primary/40 pl-2 italic text-foreground/80">
          {by && <span className="not-italic text-muted-foreground">Message de {by} : </span>}
          {r.message.trim()}
        </p>
      )}
    </div>
  )
}

function Step({ icon: Icon, ok, label }: { icon: typeof Send; ok: boolean; label: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5", !ok && "text-muted-foreground")}>
      <Icon className={cn("size-3.5 shrink-0", ok ? "text-emerald-600" : "text-muted-foreground")} aria-hidden />
      {label}
    </span>
  )
}
