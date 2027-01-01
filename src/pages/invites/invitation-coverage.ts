import type { Guest } from "@/types/domain"
import type { MomentAnswer, PartyMember, RsvpResponse } from "@/services/rsvp.service"

/**
 * Réponses à l'invitation en ligne : quelle réponse vaut pour quel invité. Partagé par l'onglet Invitations
 * (suivi, statistiques) et le suivi des communications, pour qu'ils disent toujours la même chose.
 */

/** unsure : « je ne sais pas encore ». */
export type Status = "yes" | "no" | "unsure" | "pending"
/** member : la personne correspondante dans la réponse (formulaire par étapes), avec sa réponse par moment. */
export type Coverage = { response: RsvpResponse; via: "self" | "party"; member?: PartyMember }

export const normalizeName = (s: string | null | undefined) =>
  (s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z]/g, "")

export const isNo = (r: RsvpResponse) => r.attendance === "no" || r.attendance === "probably-not"

export const isUnsure = (r: RsvpResponse) => r.attendance === "probably"
const ANSWER_STATUS: Record<MomentAnswer, Status> = { yes: "yes", no: "no", unsure: "unsure" }

/** État d'un invité pour un moment donné (ou pour l'invitation, sans moment). */
export function statusIn(coverage: Map<string, Coverage>, guestId: string, momentId?: string): Status {
  const c = coverage.get(guestId)
  if (!c) return "pending"
  if (isNo(c.response)) return "no"
  // Formulaire par étapes : réponse de la personne pour ce moment (absente = moment non proposé).
  if (c.member) {
    if (!momentId) return isUnsure(c.response) ? "unsure" : "yes"
    const a = c.member.moments[momentId]
    return a ? ANSWER_STATUS[a] : "pending"
  }
  if (isUnsure(c.response)) return "unsure"
  if (momentId && c.response.sequencesAttending && !c.response.sequencesAttending.includes(momentId)) return "no"
  return "yes"
}

/**
 * Réponse retenue pour chaque invité : la plus récente qui le concerne. `invitationResponses` : réponses
 * de l'invitation (wave « invitation »), la plus récente d'abord.
 */
export function invitationCoverage(guests: Guest[], invitationResponses: RsvpResponse[]) {
  const guestById = new Map(guests.map((g) => [g.id, g]))
  const byName = new Map<string, Guest[]>()
  for (const g of guests) {
    const k = normalizeName(`${g.firstName}${g.lastName}`)
    byName.set(k, [...(byName.get(k) ?? []), g])
  }
  // Invité de la liste correspondant à une personne d'une réponse : par sa fiche, sinon par nom unique.
  const memberGuestId = (m: PartyMember): string | null => {
    if (m.guestId && guestById.has(m.guestId)) return m.guestId
    const found = byName.get(normalizeName(`${m.firstName}${m.lastName}`))
    return found?.length === 1 ? found[0].id : null
  }
  const coverage = new Map<string, Coverage>()
  const cover = (id: string | null | undefined, c: Coverage) => { if (id && !coverage.has(id)) coverage.set(id, c) }
  for (const r of invitationResponses) {
    const self = r.guestId ? guestById.get(r.guestId) : undefined
    if (r.party?.length) {
      // Formulaire par étapes : la première personne est celle qui répond ; les autres, par leur fiche
      // (membres du foyer proposés), sinon par prénom + nom.
      cover(self?.id, { response: r, via: "self", member: r.party[0] })
      for (const m of r.party.slice(self ? 1 : 0)) {
        const id = memberGuestId(m)
        if (id) cover(id, { response: r, via: "party", member: m })
      }
      continue
    }
    // « Non » du formulaire par étapes : aucune personne enregistrée, la réponse ne vaut que pour celui
    // qui répond (son conjoint n'a pas répondu pour autant).
    cover(self?.id, { response: r, via: "self" })
    if (r.partySize == null && !r.partyNames) continue
    // Anciennes réponses : la personne, son conjoint et les noms de la liste.
    cover(self?.pairedWithId, { response: r, via: "party" })
    for (const line of (r.partyNames ?? "").split("\n")) {
      const found = byName.get(normalizeName(line))
      if (found?.length === 1) cover(found[0].id, { response: r, via: "party" })
    }
  }
  return { coverage, memberGuestId }
}
